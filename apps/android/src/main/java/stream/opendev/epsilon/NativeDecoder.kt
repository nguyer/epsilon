package stream.opendev.epsilon

import android.media.*
import android.os.Handler
import android.os.Looper
import android.util.Base64
import org.json.JSONObject
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.roundToLong

// Only the authenticated page supplies bytes. The decoder cannot open a URL or a path.
internal class DecoderBank {
    private val main = Handler(Looper.getMainLooper())
    private val files = mutableMapOf<String, DecoderFile>()
    private val workers = Executors.newFixedThreadPool(4)

    fun clear() {
        files.values.forEach { it.cancel() }
        files.clear()
    }

    fun destroy() { clear(); workers.shutdown() }

    fun command(body: JSONObject, reply: (Any?) -> Unit) {
        val id = body.getString("session")
        val op = body.getString("operation")
        if (op == "supported") { reply(true); return }
        if (op == "close") {
            files.remove(id)?.cancel()
            reply(true)
            return
        }
        if (op == "open") {
            require(files.size < 128 && id !in files)
            val bytes = body.getLong("bytes")
            require(bytes in 1..(1L shl 40))
            files[id] = DecoderFile(bytes, main, workers)
        }
        val file = checkNotNull(files[id])
        file.request(op, body, reply)
    }
}

private class DecoderFile(private val length: Long, private val main: Handler,
                          private val workers: java.util.concurrent.ExecutorService) : MediaDataSource() {
    private val input = ArrayBlockingQueue<ByteArray>(1)
    private var reply: ((Any?) -> Unit)? = null
    private var waiting = 0
    @Volatile private var cancelled = false
    private var previousPage = ByteArray(0)
    private var previousBase = 0L
    private var page = ByteArray(0)
    private var base = 0L
    private val decoder = PacketDecoder()

    fun request(op: String, body: JSONObject, callback: (Any?) -> Unit) {
        check(reply == null && !cancelled)
        if (op == "data") {
            val text = body.getString("data")
            check(waiting > 0 && text.length <= 90000)
            val data = Base64.decode(text, Base64.NO_WRAP)
            check(data.size == waiting)
            reply = callback
            waiting = 0
            check(input.offer(data))
            return
        }
        check(waiting == 0 && (op == "open" || op == "read"))
        reply = callback
        workers.execute {
            val result = runCatching {
                synchronized(decoder) {
                    check(!cancelled)
                    if (op == "open") decoder.open(this)
                    else decoder.read(body.getLong("first"), body.getInt("count"))
                }
            }.getOrNull()
            main.post { finish(result) }
        }
    }

    private fun finish(value: Any?) {
        val callback = reply
        reply = null
        callback?.invoke(value)
    }

    fun cancel() {
        cancelled = true
        input.offer(ByteArray(0))
        finish(null)
        workers.execute { synchronized(decoder) { decoder.release() } }
    }

    override fun close() {}
    override fun getSize() = length
    @Synchronized override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (position < 0 || position >= length || cancelled) return -1
        if (size == 0) return 0
        if (position < base || position >= base + page.size) {
            val next = position / 65536 * 65536
            val cached = if (next == previousBase && previousPage.isNotEmpty()) previousPage else null
            previousPage = page
            previousBase = base
            base = next
            if (cached != null) {
                page = cached
            } else {
                val n = minOf(65536L, length - base).toInt()
                main.post {
                    if (!cancelled) {
                        waiting = n
                        finish(JSONObject().put("start", base).put("size", n))
                    }
                }
                page = input.poll(30, TimeUnit.SECONDS) ?: return -1
                if (cancelled || page.size != n) return -1
            }
        }
        val from = (position - base).toInt()
        val n = minOf(size, page.size - from)
        page.copyInto(buffer, offset, from, from + n)
        return n
    }
}

// Preserve the codec and leftover samples across adjacent windows. Only a
// discontinuity (seek or loop) needs to flush and prime the decoder again.
private class PacketDecoder {
    private var extractor = MediaExtractor()
    private lateinit var source: MediaDataSource
    private var initialTime = 0L
    private var index = 0
    private lateinit var format: MediaFormat
    private var codec: MediaCodec? = null
    private var rate = 0
    private var stride = 0
    private var delay = 0
    private var frames = 0L
    private var position = 0L
    private var leftover = ByteArray(0)
    private var inputEnded = false
    private var ended = false

    fun open(source: MediaDataSource): JSONObject {
        extractor.setDataSource(source)
        this.source = source
        index = (0 until extractor.trackCount).first {
            extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME) in
                listOf(MediaFormat.MIMETYPE_AUDIO_MPEG, MediaFormat.MIMETYPE_AUDIO_AAC)
        }
        extractor.selectTrack(index)
        initialTime = extractor.sampleTime
        format = extractor.getTrackFormat(index)
        rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
        val channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
        require(rate in 8000..192000 && channels in 1..2)
        stride = channels * 2
        frames = (format.getLong(MediaFormat.KEY_DURATION) * (rate / 1e6)).roundToLong()
        delay = format.getInteger(MediaFormat.KEY_ENCODER_DELAY, 0)
        frames -= delay + format.getInteger(MediaFormat.KEY_ENCODER_PADDING, 0)
        require(frames > 0)
        return JSONObject().put("sampleRate", rate).put("channels", channels).put("frames", frames)
    }

    fun read(first: Long, count: Int): String {
        require(count in 1..384002 && first >= 0 && first + count <= frames)
        if (codec == null || first != position) {
            codec?.release()
            codec = null
            val seekUs = maxOf(0L, first * 1000000 / rate - 250000)
            // An AAC edit list can put the priming packet before timestamp zero.
            // seekTo(0) skips that packet. Reopen at a repeat to retain it.
            if (seekUs == 0L && initialTime < 0) {
                if (extractor.sampleTime != initialTime || ended) {
                    extractor.release()
                    extractor = MediaExtractor()
                    extractor.setDataSource(source)
                    extractor.selectTrack(index)
                }
            } else extractor.seekTo(seekUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            position = if (seekUs == 0L) 0L else maxOf(0L,
                ((extractor.sampleTime - initialTime) * (rate / 1e6)).roundToLong() - delay)
            leftover = ByteArray(0)
            inputEnded = false
            ended = false
            val decoder = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
            codec = decoder
            format.setInteger(MediaFormat.KEY_ENCODER_DELAY, if (seekUs > 0) 0 else delay)
            decoder.configure(format, null, null, 0)
            decoder.start()
        }
        val decoder = checkNotNull(codec)
        val result = ByteArray(count * stride)
        val info = MediaCodec.BufferInfo()
        var stalls = 0
        while (position < first + count) {
            if (leftover.isNotEmpty()) {
                val skip = maxOf(0L, first - position).coerceAtMost((leftover.size / stride).toLong()).toInt()
                val take = minOf(leftover.size / stride, (first + count - position).toInt())
                if (take > skip) leftover.copyInto(result, ((position + skip - first) * stride).toInt(),
                    skip * stride, take * stride)
                position += take
                leftover = leftover.copyOfRange(take * stride, leftover.size)
                continue
            }
            if (ended) {
                check(first + count >= frames - rate / 4)
                break
            }
            if (!inputEnded) {
                val index = decoder.dequeueInputBuffer(1000)
                if (index >= 0) {
                    val data = decoder.getInputBuffer(index)!!
                    val n = extractor.readSampleData(data, 0)
                    inputEnded = n < 0
                    decoder.queueInputBuffer(index, 0, maxOf(0, n), maxOf(0L, extractor.sampleTime - initialTime),
                        if (inputEnded) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
                    if (!inputEnded) extractor.advance()
                }
            }
            val out = decoder.dequeueOutputBuffer(info, 1000)
            if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                val pcm = decoder.outputFormat
                check(pcm.getInteger(MediaFormat.KEY_CHANNEL_COUNT) * 2 == stride &&
                    pcm.getInteger(MediaFormat.KEY_SAMPLE_RATE) == rate &&
                    pcm.getInteger(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT) == AudioFormat.ENCODING_PCM_16BIT)
            }
            if (out < 0) { check(++stalls < 1500); continue }
            stalls = 0
            if (info.size > 0) {
                check(info.size % stride == 0)
                leftover = ByteArray(info.size)
                decoder.getOutputBuffer(out)!!.get(leftover)
            }
            ended = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
            decoder.releaseOutputBuffer(out, false)
        }
        return Base64.encodeToString(result, Base64.NO_WRAP)
    }

    fun release() { codec?.release(); extractor.release() }
}
