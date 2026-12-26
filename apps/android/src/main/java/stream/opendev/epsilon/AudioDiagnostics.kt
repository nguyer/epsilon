package stream.opendev.epsilon

import android.content.Context
import android.content.Intent
import android.media.*
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

// Probe and maintain existing voices while hidden. Only create voices in the foreground.
internal fun allowStreamCommand(active: Boolean, op: Int) = active || op == 0 || op in 2..7

class AudioDiagnostics(private val context: Context) {
    private val audio = context.getSystemService(AudioManager::class.java)!!
    private val playback = Intent(context, PlaybackService::class.java)
    private var foreground = false
    private val main = Handler(Looper.getMainLooper())
    private val generation = AtomicInteger()
    private var busy = false
    private var pending: NativeMix? = null

    private fun outputs() = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).filter {
        it.type == AudioDeviceInfo.TYPE_USB_DEVICE || it.type == AudioDeviceInfo.TYPE_USB_HEADSET ||
            it.type == AudioDeviceInfo.TYPE_USB_ACCESSORY
    }

    private fun channels(device: AudioDeviceInfo): Int =
        (device.channelCounts.toList() + device.channelIndexMasks.map { it.countOneBits() })
            .maxOrNull()?.coerceIn(0, 32) ?: 0

    private fun rate(device: AudioDeviceInfo) = when {
        device.sampleRates.isEmpty() || 48000 in device.sampleRates -> 48000
        44100 in device.sampleRates -> 44100
        else -> device.sampleRates.firstOrNull { it in 8000..192000 } ?: 0
    }

    fun list(): JSONArray = JSONArray().apply {
        outputs().forEach { device ->
            put(JSONObject().put("id", device.id.toString()).put("name", device.productName.toString())
                .put("preview", rate(device) in 8000..96000).put("channels", channels(device)).put("rate", rate(device)))
        }
    }

    private var stream: AudioStream? = null

    // Retire a silent writer if WebView is suspended or stops requesting PCM.
    private val idle = Runnable { closeStream() }

    private fun closeStream() {
        main.removeCallbacks(idle)
        if (foreground) context.stopService(playback)
        foreground = false
        stream?.close()
        stream = null
    }

    fun poll(body: JSONObject, reply: (Any?) -> Unit) {
        val owner = stream
        main.postDelayed({
            val status = if (owner != null && stream === owner)
                runCatching { streamCommand(body) }.getOrNull() else null
            reply(status)
        }, 50)
    }

    fun close() {
        closeStream()
        stop()
    }

    fun streamCommand(body: JSONObject): Any {
        val op = body.getInt("op")
        if (op == 0 || op == 1) {
            val device = outputs().firstOrNull { channels(it) > 0 && rate(it) > 0 }
            val id = device?.id ?: 0
            val hz = device?.let { rate(it) } ?: 48000
            val count = device?.let { channels(it) } ?: 2
            if (op == 0) return JSONArray(listOf(hz, count, id)).apply {
                if (body.optJSONArray("args")?.optInt(0) == 1) put(1)
            }
            check(!busy && body.getInt("device") == id && body.getInt("rate") == hz && body.getInt("outputs") == count)
            if (stream?.available != true) {
                closeStream()
                stream = AudioStream(device, hz, count)
            }
            check(stream?.deviceId == id && stream?.rate == hz && stream?.outputs == count)
        }
        val active = checkNotNull(stream)
        try {
            val result = active.command(body)
            if (op == 4 && !foreground) {
                // Android can deny promotion if the app was minimized during buffering.
                // Don't discard a working audio route in that case.
                foreground = runCatching { context.startForegroundService(playback) != null }.getOrDefault(false)
            }
            if (op == 4 || op == 6) {
                main.removeCallbacks(idle)
                main.postDelayed(idle, 15000)
            }
            return result
        } finally {
            if (active.empty || !active.available) closeStream()
        }
    }

    fun stop() {
        pending = null
        generation.incrementAndGet()
    }

    fun mix(body: JSONObject) {
        check(!busy && stream?.available != true)
        if (body.getBoolean("start")) {
            val device = outputs().single { it.id.toString() == body.getString("device") }
            require(rate(device) in 8000..96000)
            pending = NativeMix(device.id.toString(), rate(device), channels(device), body.getString("session"))
        }
        checkNotNull(pending).append(body)
    }

    fun play(id: String, output: Int, session: String?, done: (Boolean) -> Unit) {
        check(!busy && stream?.available != true)
        val device = outputs().single { it.id.toString() == id }
        val count = channels(device)
        val frequency = rate(device)
        val preview = if (session == null) {
            require(output in 1..count && frequency > 0)
            null
        } else checkNotNull(pending).also {
            check(it.device == id && it.rate == frequency && it.outputs == count && it.session == session)
        }
        pending = null
        val token = generation.incrementAndGet()
        busy = true
        thread(name = "USB output test") {
            val ok = runCatching {
                val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(frequency).setChannelIndexMask(-1 ushr (32 - count)).build()
                val track = AudioTrack.Builder().setAudioFormat(format)
                    .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                    .setBufferSizeInBytes(frequency / 12 * count * 2)
                    .setTransferMode(AudioTrack.MODE_STREAM).build()
                try {
                    check(track.channelCount == count && track.setPreferredDevice(device))
                    val tone = preview?.preview() ?: NativeMix(id, frequency, count, "tone").tone(output)
                    val silence = ShortArray(track.bufferSizeInFrames * count)
                    check(track.write(silence, 0, silence.size, AudioTrack.WRITE_NON_BLOCKING) == silence.size)
                    track.play()
                    // A preferred device is only a request. Prime with silence and
                    // check Android's active route before submitting any nonzero PCM.
                    val deadline = SystemClock.elapsedRealtime() + 6000
                    fun checkActive() {
                        check(generation.get() == token && SystemClock.elapsedRealtime() < deadline)
                    }
                    while (track.routedDevice?.id != device.id) {
                        checkActive()
                        Thread.sleep(10)
                    }
                    var offset = 0
                    while (offset < tone.size || track.playbackHeadPosition < (silence.size + tone.size) / count) {
                        checkActive()
                        check(track.routedDevice?.id == device.id)
                        if (offset < tone.size) {
                            val n = track.write(tone, offset, tone.size - offset, AudioTrack.WRITE_NON_BLOCKING)
                            check(n >= 0)
                            offset += n
                        }
                        Thread.sleep(5)
                    }
                } finally {
                    track.release()
                }
            }.isSuccess
            main.post {
                busy = false
                done(ok && token == generation.get())
            }
        }
    }
}
