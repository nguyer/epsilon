package stream.opendev.epsilon

import android.media.*
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

class AudioDiagnostics(private val audio: AudioManager) {
    private val main = Handler(Looper.getMainLooper())
    private val generation = AtomicInteger()
    private var busy = false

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
                .put("channels", channels(device)).put("rate", rate(device)))
        }
    }

    fun stop() { generation.incrementAndGet() }

    fun play(id: String, output: Int, done: (Boolean) -> Unit) {
        check(!busy)
        val device = outputs().single { it.id.toString() == id }
        val count = channels(device)
        val frequency = rate(device)
        require(output in 1..count && frequency > 0)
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
                    val tone = TestTone.samples(frequency, count, output)
                    val silence = ShortArray(track.bufferSizeInFrames * count)
                    check(track.write(silence, 0, silence.size, AudioTrack.WRITE_NON_BLOCKING) == silence.size)
                    track.play()
                    // A preferred device is only a request. Prime with silence and
                    // check Android's active route before submitting any nonzero PCM.
                    val deadline = SystemClock.elapsedRealtime() + 3000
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
