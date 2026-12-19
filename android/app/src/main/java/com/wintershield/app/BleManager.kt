
package com.wintershield.app

import android.annotation.SuppressLint
import android.bluetooth.*
import android.bluetooth.le.*
import android.content.Context
import android.os.ParcelUuid
import java.util.UUID

@SuppressLint("MissingPermission")
class BleManager(
    private val context: Context,
    private val onLog: (String) -> Unit
) {
    companion object {
        private val SERVICE_UUID =
            UUID.fromString("7d2a1000-8b6e-4f21-9c31-123456789abc")

        private val CHARACTERISTIC_UUID =
            UUID.fromString("7d2a1001-8b6e-4f21-9c31-123456789abc")
    }

    private val manager =
        context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager

    private val adapter: BluetoothAdapter?
        get() = manager.adapter

    private var advertiser: BluetoothLeAdvertiser? = null
    private var scanner: BluetoothLeScanner? = null
    private var server: BluetoothGattServer? = null
    private var clientGatt: BluetoothGatt? = null
    private var characteristic: BluetoothGattCharacteristic? = null

    private val received = StringBuilder()
    private var pendingChunks: List<ByteArray> = emptyList()
    private var chunkIndex = 0

    private val serverCallback = object : BluetoothGattServerCallback() {
        override fun onConnectionStateChange(
            device: BluetoothDevice,
            status: Int,
            newState: Int
        ) {
            onLog(if (newState == BluetoothProfile.STATE_CONNECTED)
                "Phone connected to BLE server"
            else
                "BLE client disconnected")
        }

        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            char: BluetoothGattCharacteristic,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray
        ) {
            if (responseNeeded) {
                server?.sendResponse(
                    device,
                    requestId,
                    BluetoothGatt.GATT_SUCCESS,
                    offset,
                    null
                )
            }

            val part = value.toString(Charsets.UTF_8)
            received.append(part)

            if (received.contains("\n")) {
                onLog("Received test message: ${received.toString().trim()}")
                received.clear()
            }
        }
    }

    private val clientCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(
            gatt: BluetoothGatt,
            status: Int,
            newState: Int
        ) {
            if (status == BluetoothGatt.GATT_SUCCESS &&
                newState == BluetoothProfile.STATE_CONNECTED
            ) {
                onLog("Connected. Discovering BLE service...")
                gatt.discoverServices()
            } else {
                onLog("BLE connection ended. Status: $status")
                gatt.close()
                clientGatt = null
            }
        }

        override fun onServicesDiscovered(
            gatt: BluetoothGatt,
            status: Int
        ) {
            if (status == BluetoothGatt.GATT_SUCCESS) {
                characteristic = gatt
                    .getService(SERVICE_UUID)
                    ?.getCharacteristic(CHARACTERISTIC_UUID)

                onLog(
                    if (characteristic != null)
                        "BLE service ready"
                    else
                        "WinterShield BLE service not found"
                )
            }
        }

        override fun onMtuChanged(
            gatt: BluetoothGatt,
            mtu: Int,
            status: Int
        ) {
            onLog("BLE MTU negotiated: $mtu")
        }

        override fun onCharacteristicWrite(
            gatt: BluetoothGatt,
            char: BluetoothGattCharacteristic,
            status: Int
        ) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                onLog("Message transfer failed")
                pendingChunks = emptyList()
                return
            }

            chunkIndex++
            writeNextChunk()
        }
    }

    fun startAdvertising() {
        val bluetoothAdapter = adapter
        if (bluetoothAdapter == null) {
            onLog("Bluetooth is unsupported on this device")
            return
        }
        if (!bluetoothAdapter.isEnabled) {
            onLog("Bluetooth is disabled")
            return
        }
        val bluetoothAdvertiser = bluetoothAdapter.bluetoothLeAdvertiser
        if (bluetoothAdvertiser == null) {
            onLog("BLE advertising is unavailable")
            return
        }

        advertiser = bluetoothAdvertiser
        server = manager.openGattServer(context, serverCallback)

        val service = BluetoothGattService(
            SERVICE_UUID,
            BluetoothGattService.SERVICE_TYPE_PRIMARY
        )

        val characteristic = BluetoothGattCharacteristic(
            CHARACTERISTIC_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE,
            BluetoothGattCharacteristic.PERMISSION_WRITE
        )

        service.addCharacteristic(characteristic)
        server?.addService(service)

        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
            .setConnectable(true)
            .setTimeout(0)
            .build()

        val data = AdvertiseData.Builder()
            .addServiceUuid(ParcelUuid(SERVICE_UUID))
            .build()

        advertiser?.startAdvertising(settings, data, advertiseCallback)
    }

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings) {
            onLog("BLE server advertising started")
        }

        override fun onStartFailure(errorCode: Int) {
            onLog("BLE advertising failed: $errorCode")
        }
    }

    fun stopAdvertising() {
        advertiser?.stopAdvertising(advertiseCallback)
        server?.close()
        server = null
        onLog("BLE server stopped")
    }

    fun startScanning() {
        val bluetoothAdapter = adapter
        if (bluetoothAdapter == null) {
            onLog("Bluetooth is unsupported on this device")
            return
        }
        if (!bluetoothAdapter.isEnabled) {
            onLog("Bluetooth is disabled")
            return
        }
        scanner = bluetoothAdapter.bluetoothLeScanner

        val filter = ScanFilter.Builder()
            .setServiceUuid(ParcelUuid(SERVICE_UUID))
            .build()

        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()

        scanner?.startScan(listOf(filter), settings, scanCallback)
        onLog("Scanning for WinterShield devices...")
    }

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(
            callbackType: Int,
            result: ScanResult
        ) {
            scanner?.stopScan(this)
            onLog("WinterShield device found. Connecting...")
            clientGatt = result.device.connectGatt(
                context,
                false,
                clientCallback,
                BluetoothDevice.TRANSPORT_LE
            )
        }

        override fun onScanFailed(errorCode: Int) {
            onLog("BLE scan failed: $errorCode")
        }
    }

    fun sendHarmlessTestMessage(message: String) {
        val gatt = clientGatt
        val char = characteristic

        if (gatt == null || char == null) {
            onLog("Connect to a WinterShield server first")
            return
        }

        val bytes = (message + "\n").toByteArray(Charsets.UTF_8)
        val chunkSize = 20

        pendingChunks = bytes.toList().chunked(chunkSize)
            .map { it.toByteArray() }

        chunkIndex = 0
        writeNextChunk()
    }

    private fun writeNextChunk() {
        if (chunkIndex >= pendingChunks.size) {
            pendingChunks = emptyList()
            onLog("Test message sent")
            return
        }

        val gatt = clientGatt ?: return
        val char = characteristic ?: return
        val chunk = pendingChunks[chunkIndex]

        val accepted = if (android.os.Build.VERSION.SDK_INT >= 33) {
            gatt.writeCharacteristic(
                char,
                chunk,
                BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
            ) == BluetoothStatusCodes.SUCCESS
        } else {
            @Suppress("DEPRECATION")
            run {
                char.value = chunk
                char.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                gatt.writeCharacteristic(char)
            }
        }

        if (!accepted) {
            onLog("Could not send BLE data chunk")
            pendingChunks = emptyList()
        }
    }

    fun disconnect() {
        scanner?.stopScan(scanCallback)
        clientGatt?.disconnect()
        clientGatt?.close()
        clientGatt = null
        characteristic = null
        stopAdvertising()
        onLog("BLE disconnected")
    }
}
