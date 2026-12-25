@file:Suppress("DEPRECATION")

package stream.opendev.epsilon

import android.bluetooth.BluetoothDevice
import android.media.midi.*
import android.os.Handler
import android.os.Looper
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

// One instance per Charts session. Keep the Bluetooth device open for the
// lifetime of its ports, including while the system pairing UI is dismissed.
class MidiInputs(
    private val manager: MidiManager,
    private val send: (JSONObject) -> Unit,
    private val failed: () -> Unit
) : MidiManager.DeviceCallback() {
    private val handler = Handler(Looper.getMainLooper())
    private val devices = mutableMapOf<Int, MidiDevice>()
    private val identities = mutableMapOf<Int, String>()
    private val ports = mutableMapOf<String, MidiOutputPort>()
    private val names = mutableMapOf<String, String>()
    private val opening = mutableSetOf<Int>()
    private var closed = false

    fun start() {
        // The legacy API selects MIDI byte streams on both Android 12 and newer.
        manager.registerDeviceCallback(this, handler)
        manager.devices.forEach(::onDeviceAdded)
        refresh()
    }

    override fun onDeviceAdded(info: MidiDeviceInfo) {
        if (closed || info.outputPortCount == 0 || info.id in devices || !opening.add(info.id)) return
        runCatching {
            manager.openDevice(info, { device ->
                if (opening.remove(info.id)) attach(device) else device?.close()
            }, handler)
        }.onFailure { opening.remove(info.id); failed() }
    }

    fun pair(device: BluetoothDevice) {
        if (closed) return
        runCatching {
            manager.openBluetoothDevice(device, ::attach, handler)
        }.onFailure { failed() }
    }

    private fun attach(device: MidiDevice?) {
        if (device == null) {
            if (!closed) failed()
            return
        }
        val info = device.info
        if (closed || info.id in devices) {
            device.close()
            return
        }
        devices[info.id] = device
        val name = info.properties.getString(MidiDeviceInfo.PROPERTY_NAME) ?: "MIDI ${info.id}"
        // Android assigns a fresh device ID after reconnection. Keep learned
        // mappings stable without exposing serial numbers or addresses to the page.
        val properties = info.properties
        val bluetooth = properties.getParcelable<BluetoothDevice>(MidiDeviceInfo.PROPERTY_BLUETOOTH_DEVICE)
        val identity = listOf(info.type, name, properties.getString(MidiDeviceInfo.PROPERTY_MANUFACTURER),
            properties.getString(MidiDeviceInfo.PROPERTY_PRODUCT),
            properties.getString(MidiDeviceInfo.PROPERTY_SERIAL_NUMBER),
            runCatching { bluetooth?.address }.getOrNull()).joinToString("|")
        val base = UUID.nameUUIDFromBytes(identity.toByteArray()).toString()
        val key = if (base in identities.values) "$base-${info.id}" else base
        identities[info.id] = key
        for (index in 0 until info.outputPortCount) {
            val port = device.openOutputPort(index) ?: continue
            val id = "android:$key:$index"
            val decoder = MidiStream { status, a, b ->
                handler.post {
                    if (!closed && ports[id] === port) {
                        send(JSONObject().put("id", id).put("bytes", JSONArray(listOf(status, a, b))))
                    }
                }
            }
            port.connect(object : MidiReceiver() {
                override fun onSend(data: ByteArray, offset: Int, count: Int, timestamp: Long) {
                    decoder.read(data, offset, count)
                }
            })
            ports[id] = port
            names[id] = if (info.outputPortCount == 1) name else "$name ${index + 1}"
        }
        refresh()
    }

    fun refresh() {
        val list = JSONArray()
        names.forEach { (id, name) -> list.put(JSONObject().put("id", id).put("name", name)) }
        if (!closed) send(JSONObject().put("ports", list))
    }

    override fun onDeviceRemoved(info: MidiDeviceInfo) {
        opening.remove(info.id)
        val device = devices.remove(info.id) ?: return
        val key = identities.remove(info.id)
        for (i in 0 until info.outputPortCount) {
            val id = "android:$key:$i"
            names.remove(id)
            runCatching { ports.remove(id)?.close() }
        }
        runCatching { device.close() }
        refresh()
    }

    fun close() {
        closed = true
        manager.unregisterDeviceCallback(this)
        devices.values.toList().forEach { onDeviceRemoved(it.info) }
    }
}
