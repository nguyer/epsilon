package stream.opendev.epsilon

import android.media.*
import android.os.Process
import android.os.SystemClock
import android.util.Base64
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject

// The UI thread owns commands. The writer owns AudioTrack and releases the
// native allocation only after both the writer and the command path retire.
class AudioStream(private val device: AudioDeviceInfo?, val rate: Int, val outputs: Int) {
    companion object { init { System.loadLibrary("epsilon_audio") } }
    private external fun create(rate: Int, outputs: Int): Long
    private external fun destroy(ptr: Long)
    private external fun control(ptr: Long, id: Int, op: Int, args: DoubleArray, pcm: ByteArray?): DoubleArray?
    private external fun pull(ptr: Long, output: ShortArray, channels: Int)
    private val voices = mutableSetOf<Int>()
    private val ptr = create(rate, outputs)
    @Volatile private var closed = false
    private var started = false
    val deviceId get() = device?.id ?: 0
    val available get() = !closed
    val empty get() = voices.isEmpty()

    init { check(ptr != 0L) }

    @Synchronized fun close() {
        if (closed) return
        closed = true
        if (!started) destroy(ptr)
    }

    @Synchronized fun command(body: JSONObject): JSONArray {
        check(!closed)
        val op = body.getInt("op")
        val id = body.getInt("voice")
        val values = body.getJSONArray("args")
        require(values.length() <= 132)
        val args = DoubleArray(values.length()) { values.getDouble(it) }
        val pcm = if (op == 2) {
            val encoded = body.getString("pcm")
            require(encoded.length <= 524288)
            Base64.decode(encoded, Base64.NO_WRAP)
        } else null
        val result = checkNotNull(control(ptr, id, op, args, pcm))
        if (op == 1) voices.add(id)
        if (op == 7) voices.remove(id)
        if (op == 4 && !started) {
            started = true
            thread(name = "Epsilon audio") {
                try {
                    Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
                    play()
                } catch (_: Exception) {
                    // A failed or lost device invalidates every pending voice.
                } finally {
                    synchronized(this) {
                        closed = true
                        destroy(ptr)
                    }
                }
            }
        }
        return JSONArray(result)
    }

    private fun play() {
        val format = AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
        if (device == null) format.setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
        else format.setChannelIndexMask(-1 ushr (32 - outputs))
        val track = AudioTrack.Builder().setAudioFormat(format.build())
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setBufferSizeInBytes(rate / 30 * outputs * 2)
            .setTransferMode(AudioTrack.MODE_STREAM).build()
        try {
            check(track.channelCount == outputs && (device == null || track.setPreferredDevice(device)))
            val block = ShortArray(256 * outputs)
            track.play()
            val deadline = SystemClock.elapsedRealtime() + 3000
            while (!closed && device != null && track.routedDevice?.id != device.id) {
                check(SystemClock.elapsedRealtime() < deadline)
                check(track.write(block, 0, block.size) > 0)
            }
            while (!closed) {
                pull(ptr, block, outputs)
                var offset = 0
                while (!closed && offset < block.size) {
                    check(device == null || track.routedDevice?.id == device.id)
                    val written = track.write(block, offset, block.size - offset)
                    check(written > 0)
                    offset += written
                }
            }
        } finally {
            track.pause()
            track.flush()
            track.release()
        }
    }
}
