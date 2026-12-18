package com.wintershield.app

import android.bluetooth.*
import android.bluetooth.le.*
import android.content.Context
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.util.Log
import java.nio.charset.StandardCharsets
import java.security.*
import java.security.spec.X509EncodedKeySpec
import java.util.*
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

object WinterShieldBleConstants {
    val SERVICE_UUID: UUID = UUID.fromString("0000FE50-0000-1000-8000-00805F9B34FB")
    val CHARACTERISTIC_UUID: UUID = UUID.fromString("0000FE51-0000-1000-8000-00805F9B34FB")
}

class BleManager(
    private val context: Context,
    private val onLog: (String) -> Unit
) {
    private val bluetoothManager: BluetoothManager =
        context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
    private val bluetoothAdapter: BluetoothAdapter? = bluetoothManager.adapter
    private val bluetoothLeScanner: BluetoothLeScanner? = bluetoothAdapter?.bluetoothLeScanner
    private val bluetoothLeAdvertiser: BluetoothLeAdvertiser? = bluetoothAdapter?.bluetoothLeAdvertiser

    private var bluetoothGattServer: BluetoothGattServer? = null
    private var bluetoothGatt: BluetoothGatt? = null
    private var isAdvertising = false
    private var isScanning = false

    // Ephemeral ECDH key pair for session establishment (No hardcoded shared secrets)
    private val localKeyPair: KeyPair = generateEcKeyPair()
    private var sessionAesKey: SecretKey? = null
    private var sessionEstablished = false

    private val handler = Handler(Looper.getMainLooper())

    companion object {
        private fun generateEcKeyPair(): KeyPair {
            val kpg = KeyPairGenerator.getInstance("EC")
            kpg.initialize(256, SecureRandom())
            return kpg.generateKey()
        }
    }

    private val gattServerCallback = object : BluetoothGattServerCallback() {
        override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
            super.onConnectionStateChange(device, status, newState)
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                onLog("GATT Server: Connected to device ${device.address}")
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                onLog("GATT Server: Disconnected from device ${device.address}")
                sessionEstablished = false
                sessionAesKey = null
            }
        }

        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            characteristic: BluetoothGattCharacteristic,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray?
        ) {
            super.onCharacteristicWriteRequest(device, requestId, characteristic, preparedWrite, responseNeeded, offset, value)
            if (characteristic.uuid == WinterShieldBleConstants.CHARACTERISTIC_UUID && value != null) {
                processIncomingData(value)
                if (responseNeeded) {
                    bluetoothGattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value)
                }
            }
        }
    }

    private val gattCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
            super.onConnectionStateChange(gatt, status, newState)
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                onLog("GATT Client: Connected to server. Discovering services...")
                gatt.discoverServices()
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                onLog("GATT Client: Disconnected from server.")
                sessionEstablished = false
                sessionAesKey = null
                bluetoothGatt?.close()
                bluetoothGatt = null
            }
        }

        override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
            super.onServicesDiscovered(gatt, status)
            if (status == BluetoothGatt.GATT_SUCCESS) {
                val service = gatt.getService(WinterShieldBleConstants.SERVICE_UUID)
                val characteristic = service?.getCharacteristic(WinterShieldBleConstants.CHARACTERISTIC_UUID)
                if (characteristic != null) {
                    onLog("GATT Client: Found WinterShield characteristic. Initiating ECDH key exchange...")
                    sendPublicKeyClient(gatt, characteristic)
                } else {
                    onLog("GATT Client Error: WinterShield characteristic not found on server.")
                }
            } else {
                onLog("GATT Client Error: Service discovery failed status=$status")
            }
        }

        override fun onCharacteristicWrite(gatt: BluetoothGatt?, characteristic: BluetoothGattCharacteristic?, status: Int) {
            super.onCharacteristicWrite(gatt, characteristic, status)
            if (status == BluetoothGatt.GATT_SUCCESS) {
                onLog("GATT Client: Data transmission successful.")
            } else {
                onLog("GATT Client Error: Write failed with status=$status")
            }
        }
    }

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            super.onScanResult(callbackType, result)
            val device = result.device
            onLog("Found BLE Device: ${device.address}")
            stopScan()
            connectToDevice(device)
        }

        override fun onScanFailed(errorCode: Int) {
            super.onScanFailed(errorCode)
            onLog("BLE Scan Failed with error code: $errorCode")
            isScanning = false
        }
    }

    fun startAdvertising() {
        if (isAdvertising) return
        try {
            val bluetoothManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
            bluetoothGattServer = bluetoothManager.openGattServer(context, gattServerCallback)
            
            val service = BluetoothGattService(
                WinterShieldBleConstants.SERVICE_UUID,
                BluetoothGattService.SERVICE_TYPE_PRIMARY
            )
            val characteristic = BluetoothGattCharacteristic(
                WinterShieldBleConstants.CHARACTERISTIC_UUID,
                BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_READ,
                BluetoothGattCharacteristic.PERMISSION_WRITE or BluetoothGattCharacteristic.PERMISSION_READ
            )
            service.addCharacteristic(characteristic)
            bluetoothGattServer?.addService(service)

            val settings = AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED)
                .setConnectable(true)
                .setTimeout(0)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
                .build()

            val data = AdvertiseData.Builder()
                .setIncludeDeviceName(true)
                .addServiceUuid(ParcelUuid(WinterShieldBleConstants.SERVICE_UUID))
                .build()

            bluetoothLeAdvertiser?.startAdvertising(settings, data, object : AdvertiseCallback() {
                override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
                    super.onStartSuccess(settingsInEffect)
                    isAdvertising = true
                    onLog("BLE Server: Advertising started successfully as WinterShield node.")
                }

                override fun onStartFailure(errorCode: Int) {
                    super.onStartFailure(errorCode)
                    isAdvertising = false
                    onLog("BLE Server: Advertising failed with code $errorCode")
                }
            })
        } catch (e: SecurityException) {
            onLog("SecurityException during advertising: ${e.message}")
        }
    }

    fun stopAdvertising() {
        if (!isAdvertising) return
        try {
            bluetoothLeAdvertiser?.stopAdvertising(object : AdvertiseCallback() {})
            bluetoothGattServer?.close()
            bluetoothGattServer = null
            isAdvertising = false
            onLog("BLE Server: Stopped advertising.")
        } catch (e: SecurityException) {
            onLog("SecurityException stopping advertising: ${e.message}")
        }
    }

    fun startScanning() {
        if (isScanning) return
        try {
            val settings = ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_BALANCED)
                .build()
            val filters = listOf(
                ScanFilter.Builder()
                    .setServiceUuid(ParcelUuid(WinterShieldBleConstants.SERVICE_UUID))
                    .build()
            )
            bluetoothLeScanner?.startScan(filters, settings, scanCallback)
            isScanning = true
            onLog("BLE Scanner: Scanning for WinterShield emergency nodes...")

            handler.postDelayed({
                if (isScanning) {
                    stopScan()
                    onLog("BLE Scanner: Scan timeout reached.")
                }
            }, 10000)
        } catch (e: SecurityException) {
            onLog("SecurityException starting scan: ${e.message}")
        }
    }

    fun stopScan() {
        if (!isScanning) return
        try {
            bluetoothLeScanner?.stopScan(scanCallback)
            isScanning = false
            onLog("BLE Scanner: Stopped scanning.")
        } catch (e: SecurityException) {
            onLog("SecurityException stopping scan: ${e.message}")
        }
    }

    private fun connectToDevice(device: BluetoothDevice) {
        try {
            onLog("Connecting to GATT server on ${device.address}...")
            bluetoothGatt = device.connectGatt(context, false, gattCallback, BluetoothDevice.TRANSPORT_LE)
        } catch (e: SecurityException) {
            onLog("SecurityException connecting to device: ${e.message}")
        }
    }

    private fun sendPublicKeyClient(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
        val pubKeyBytes = localKeyPair.public.encoded
        val payload = byteArrayOf(0x01) + pubKeyBytes // 0x01 = ECDH public key exchange
        characteristic.value = payload
        gatt.writeCharacteristic(characteristic)
        onLog("ECDH Key Exchange: Client sent ephemeral public key.")
    }

    private fun processIncomingData(data: ByteArray) {
        if (data.isEmpty()) return
        when (data[0]) {
            0x01.toByte() -> {
                // ECDH Public Key received from peer
                try {
                    val pubKeyBytes = data.copyOfRange(1, data.size)
                    val kf = KeyFactory.getInstance("EC")
                    val remotePubKey = kf.generatePublic(X509EncodedKeySpec(pubKeyBytes))
                    
                    val ka = KeyAgreement.getInstance("ECDH")
                    ka.init(localKeyPair.private)
                    ka.doPhase(remotePubKey, true)
                    val secret = ka.generateSecret()

                    // Derive AES session key via SHA-256
                    val sha = MessageDigest.getInstance("SHA-256")
                    val keyBytes = sha.digest(secret)
                    sessionAesKey = SecretKeySpec(keyBytes, "AES")
                    sessionEstablished = true

                    onLog("SECURE SESSION ESTABLISHED: Ephemeral ECDH key agreement completed.")
                    onLog("AUTHENTICATED ENCRYPTION: Active using AES-256-GCM (Provides both Confidentiality and Integrity).")
                } catch (e: Exception) {
                    onLog("ECDH Error: Failed to establish session key: ${e.message}")
                }
            }
            0x02.toByte() -> {
                // Authenticated Encryption message payload (AES-GCM: IV[12] + Ciphertext)
                if (!sessionEstablished || sessionAesKey == null) {
                    onLog("SECURITY ERROR: Received encrypted message before session establishment.")
                    return
                }
                try {
                    val iv = data.copyOfRange(1, 13)
                    val ciphertext = data.copyOfRange(13, data.size)

                    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                    val gcmSpec = GCMParameterSpec(128, iv)
                    cipher.init(Cipher.DECRYPT_MODE, sessionAesKey, gcmSpec)
                    val decryptedBytes = cipher.doFinal(ciphertext)
                    val message = String(decryptedBytes, StandardCharsets.UTF_8)

                    onLog("DECRYPTED MESSAGE (Authenticated Encryption Verified): '$message'")
                } catch (e: Exception) {
                    onLog("SECURITY ERROR: Decryption or authentication failed: ${e.message}")
                }
            }
        }
    }

    fun sendHarmlessTestMessage(customText: String = "WINTERSHIELD TEST: Harmless connectivity check") {
        if (!sessionEstablished || sessionAesKey == null) {
            onLog("Error: Secure session not yet established via ECDH key agreement.")
            return
        }
        val targetGatt = bluetoothGatt
        val service = targetGatt?.getService(WinterShieldBleConstants.SERVICE_UUID)
        val characteristic = service?.getCharacteristic(WinterShieldBleConstants.CHARACTERISTIC_UUID)
        
        if (targetGatt != null && characteristic != null) {
            try {
                val iv = ByteArray(12)
                SecureRandom().nextBytes(iv)

                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                val gcmSpec = GCMParameterSpec(128, iv)
                cipher.init(Cipher.ENCRYPT_MODE, sessionAesKey, gcmSpec)
                val ciphertext = cipher.doFinal(customText.toByteArray(StandardCharsets.UTF_8))

                val payload = byteArrayOf(0x02) + iv + ciphertext
                characteristic.value = payload
                targetGatt.writeCharacteristic(characteristic)
                onLog("TRANSMITTING ENCRYPTED MESSAGE (AES-256-GCM): '$customText'")
            } catch (e: Exception) {
                onLog("Encryption Error: ${e.message}")
            }
        } else {
            onLog("Error: Not connected or characteristic unavailable.")
        }
    }

    fun disconnect() {
        try {
            bluetoothGatt?.disconnect()
            bluetoothGatt?.close()
            bluetoothGatt = null
            sessionEstablished = false
            sessionAesKey = null
            stopScan()
            stopAdvertising()
            onLog("Disconnected and cleaned up secure session resources.")
        } catch (e: SecurityException) {
            onLog("SecurityException disconnecting: ${e.message}")
        }
    }
}
