package stream.opendev.epsilon

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.*
import android.os.ParcelUuid
import android.widget.ArrayAdapter
import android.widget.Toast

// Called only after the user grants Nearby devices.
@SuppressLint("MissingPermission")
class BluetoothPicker(private val activity: Activity, private val select: (BluetoothDevice) -> Unit, private val dismissed: () -> Unit) : ScanCallback() {
    private val devices = mutableListOf<BluetoothDevice>()
    private val labels = ArrayAdapter<String>(activity, android.R.layout.simple_list_item_1)
    private var scanner: BluetoothLeScanner? = null
    private val dialog = AlertDialog.Builder(activity)
        .setTitle(R.string.scanning)
        .setNegativeButton(android.R.string.cancel, null)
        .setAdapter(labels) { _, index -> select(devices[index]) }
        .setOnDismissListener { stop(); dismissed() }
        .create()
    private val timeout = Runnable {
        stop()
        if (devices.isEmpty()) dialog.setTitle(R.string.empty)
    }

    fun show() {
        val filter = ScanFilter.Builder().setServiceUuid(
            ParcelUuid.fromString("03b80e5a-ede8-4b33-a751-6ce34ec4c700")
        ).build()
        dialog.show()
        runCatching {
            scanner = checkNotNull(activity.getSystemService(BluetoothManager::class.java)?.adapter?.bluetoothLeScanner)
            scanner!!.startScan(listOf(filter), ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), this)
            activity.window.decorView.postDelayed(timeout, 20000)
        }.onFailure { onScanFailed(SCAN_FAILED_INTERNAL_ERROR) }
    }

    override fun onScanResult(callbackType: Int, result: ScanResult) {
        if (scanner == null || result.device in devices) return
        devices.add(result.device)
        labels.add(result.scanRecord?.deviceName ?: runCatching { result.device.name }.getOrNull() ?: "MIDI ${devices.size}")
        dialog.setTitle(R.string.scan)
    }

    override fun onScanFailed(errorCode: Int) {
        if (!dialog.isShowing) return
        close()
        Toast.makeText(activity, R.string.bluetooth, Toast.LENGTH_LONG).show()
    }

    private fun stop() {
        activity.window.decorView.removeCallbacks(timeout)
        runCatching { scanner?.stopScan(this) }
        scanner = null
    }

    fun close() {
        stop()
        dialog.dismiss()
    }
}
