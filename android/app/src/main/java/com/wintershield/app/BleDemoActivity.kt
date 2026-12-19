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

class BleDemoActivity : AppCompatActivity() {

    private lateinit var bleManager: BleManager
    private lateinit var logTextView: TextView
    private lateinit var scrollView: ScrollView
    private var pendingBluetoothAction: (() -> Unit)? = null

    companion object {
        private const val REQUEST_BLUETOOTH_PERMISSIONS = 1001
        private const val REQUEST_ENABLE_BLUETOOTH = 1002
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        logTextView = findViewById(R.id.logTextView)
        scrollView = findViewById(R.id.scrollView)

        bleManager = BleManager(this) { message ->
            runOnUiThread {
                logTextView.append("\n$message")
                scrollView.post {
                    scrollView.fullScroll(ScrollView.FOCUS_DOWN)
                }
            }
        }

        findViewById<Button>(R.id.btnStartServer).setOnClickListener {
            runWhenBluetoothReady { bleManager.startAdvertising() }
        }

        findViewById<Button>(R.id.btnStopServer).setOnClickListener {
            bleManager.stopAdvertising()
        }

        findViewById<Button>(R.id.btnStartScan).setOnClickListener {
            runWhenBluetoothReady { bleManager.startScanning() }
        }

        findViewById<Button>(R.id.btnSendTest).setOnClickListener {
            runWhenBluetoothReady {
                bleManager.sendHarmlessTestMessage(
                    "WINTERSHIELD TEST: Harmless connectivity check"
                )
            }
        }

        findViewById<Button>(R.id.btnDisconnect).setOnClickListener {
            bleManager.disconnect()
        }

        if (!hasBluetoothPermissions()) {
            requestBluetoothPermissions()
        }
        val adapter = (getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter
        if (adapter == null) {
            Toast.makeText(this, "Bluetooth is unsupported", Toast.LENGTH_LONG).show()
        } else if (!adapter.isEnabled) {
            logTextView.append("\nBluetooth is currently disabled")
        }
    }

    private fun hasBluetoothPermissions(): Boolean {
        val permissions = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_ADVERTISE
            )
        } else {
            arrayOf(
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            )
        }

        return permissions.all {
            ContextCompat.checkSelfPermission(this, it) ==
                PackageManager.PERMISSION_GRANTED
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
                Manifest.permission.ACCESS_COARSE_LOCATION
            )
        }

        ActivityCompat.requestPermissions(
            this,
            permissions,
            REQUEST_BLUETOOTH_PERMISSIONS
        )
    }

    private fun runWhenBluetoothReady(action: () -> Unit) {
        if (!hasBluetoothPermissions()) {
            pendingBluetoothAction = action
            requestBluetoothPermissions()
            return
        }
        val manager = getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        val adapter: BluetoothAdapter? = manager.adapter

        if (adapter == null) {
            Toast.makeText(this, "Bluetooth is unavailable", Toast.LENGTH_LONG).show()
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.BLUETOOTH_CONNECT
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            pendingBluetoothAction = action
            requestBluetoothPermissions()
            return
        }

        if (!adapter.isEnabled) {
            pendingBluetoothAction = action
            startActivityForResult(
                Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE),
                REQUEST_ENABLE_BLUETOOTH
            )
        } else {
            action()
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQUEST_BLUETOOTH_PERMISSIONS) return
        val granted = grantResults.isNotEmpty() &&
            grantResults.all { it == PackageManager.PERMISSION_GRANTED }
        val action = pendingBluetoothAction
        pendingBluetoothAction = null
        if (granted && action != null) {
            runWhenBluetoothReady(action)
            return
        }
        Toast.makeText(
            this,
            if (granted) "Bluetooth permissions granted" else "Bluetooth permissions denied",
            Toast.LENGTH_LONG
        ).show()
    }

    @Deprecated("Use the Activity Result API for enable-broadcast flows")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_ENABLE_BLUETOOTH) {
            val action = pendingBluetoothAction
            pendingBluetoothAction = null
            if (resultCode == RESULT_OK && action != null && hasBluetoothPermissions()) {
                action()
            } else {
                Toast.makeText(this, "Bluetooth remains disabled", Toast.LENGTH_LONG).show()
            }
        }
    }

    override fun onDestroy() {
        if (::bleManager.isInitialized) {
            bleManager.disconnect()
        }
        super.onDestroy()
    }
}
