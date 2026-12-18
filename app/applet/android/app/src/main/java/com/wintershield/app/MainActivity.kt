package com.wintershield.app

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var bleManager: BleManager
    private lateinit var logTextView: TextView
    private lateinit var scrollView: ScrollView

    private val PERMISSION_REQUEST_CODE = 1001

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        logTextView = findViewById(R.id.logTextView)
        scrollView = findViewById(R.id.scrollView)

        bleManager = BleManager(this) { logMessage ->
            runOnUiThread {
                logTextView.append("\n$logMessage")
                scrollView.fullScroll(ScrollView.FOCUS_DOWN)
            }
        }

        findViewById<Button>(R.id.btnStartServer).setOnClickListener {
            if (checkBluetoothPermissions()) {
                bleManager.startAdvertising()
            } else {
                requestBluetoothPermissions()
            }
        }

        findViewById<Button>(R.id.btnStopServer).setOnClickListener {
            bleManager.stopAdvertising()
        }

        findViewById<Button>(R.id.btnStartScan).setOnClickListener {
            if (checkBluetoothPermissions()) {
                bleManager.startScanning()
            } else {
                requestBluetoothPermissions()
            }
        }

        findViewById<Button>(R.id.btnSendTest).setOnClickListener {
            bleManager.sendHarmlessTestMessage("WINTERSHIELD TEST: Harmless connectivity check")
        }

        findViewById<Button>(R.id.btnDisconnect).setOnClickListener {
            bleManager.disconnect()
        }

        log("WinterShield Android BLE Initialized. Target: Android 13/14 compatible.")
        checkAndEnableBluetooth()
    }

    private fun log(msg: String) {
        runOnUiThread {
            logTextView.append("\n$msg")
            scrollView.fullScroll(ScrollView.FOCUS_DOWN)
        }
    }

    private fun checkBluetoothPermissions(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED &&
                    ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED &&
                    ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_ADVERTISE) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun requestBluetoothPermissions() {
        val permissions = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_ADVERTISE
            )
        } else {
            arrayOf(
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.BLUETOOTH,
                Manifest.permission.BLUETOOTH_ADMIN
            )
        }
        ActivityCompat.requestPermissions(this, permissions, PERMISSION_REQUEST_CODE)
    }

    private fun checkAndEnableBluetooth() {
        val bluetoothManager = getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        val adapter = bluetoothManager.adapter
        if (adapter == null) {
            log("Error: Device does not support Bluetooth.")
            return
        }
        if (!adapter.isEnabled) {
            log("Prompting user to enable Bluetooth...")
            val enableBtIntent = Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)
            try {
                if (checkBluetoothPermissions()) {
                    startActivityForResult(enableBtIntent, 100)
                } else {
                    requestBluetoothPermissions()
                }
            } catch (e: SecurityException) {
                log("SecurityException requesting Bluetooth enable: ${e.message}")
            }
        } else {
            log("Bluetooth is enabled and ready.")
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == PERMISSION_REQUEST_CODE) {
            if (grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED }) {
                log("Bluetooth permissions granted by user.")
                Toast.makeText(this, "Permissions granted", Toast.LENGTH_SHORT).show()
            } else {
                log("WARNING: Bluetooth permissions denied by user.")
                Toast.makeText(this, "Bluetooth permissions are required for BLE communication", Toast.LENGTH_LONG).show()
            }
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        bleManager.disconnect()
    }
}
