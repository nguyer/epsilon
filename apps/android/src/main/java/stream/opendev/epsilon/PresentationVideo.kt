package stream.opendev.epsilon

import android.graphics.Canvas
import android.graphics.RectF
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.view.Surface
import android.view.TextureView
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.math.roundToInt
import kotlin.math.roundToLong

// The web layer owns cues, transitions and touch input. Android composites
// the original cached movie over the same viewport, including the exit control.
internal class PresentationVideo(private val page: WebView, private val files: LocalFiles) {
    private val ui = Handler(Looper.getMainLooper())
    private val thread = HandlerThread("PresentationVideo", android.os.Process.THREAD_PRIORITY_DISPLAY).apply { start() }
    private val decoder = Handler(thread.looper)
    private val timing = VideoTiming()
    private val movies = mutableMapOf<String, Movie>()

    fun clear() = movies.keys.toList().forEach { movies.remove(it)?.release() }

    fun close() {
        clear()
        thread.quitSafely()
    }

    fun command(data: JSONObject, reply: JavaScriptReplyProxy): Boolean {
        val token = data.getString("token")
        val action = data.getString("action")
        if (action == "stop") {
            movies.remove(token)?.release()
            return true
        }
        if (action == "prepare") {
            require(movies.size < 2 && token.length in 1..64 && token !in movies)
            val movie = Movie(token, files.movie(data.getString("key")), reply)
            movies[token] = movie
            movie.attach()
            return true
        }
        val movie = movies[token] ?: return false
        when (action) {
            "layout" -> movie.layout(data.getJSONArray("rect"), data.getJSONArray("cutout"))
            "mute" -> movie.run { volume(data.getBoolean("muted")) }
            "start", "transport" -> {
                // Convert the shared wall clock to Android uptime once, before
                // crossing threads. Later wall-clock changes cannot move the cue.
                val delta = data.getLong("at") - System.currentTimeMillis()
                require(delta in -5000L..5000L)
                val received = SystemClock.uptimeMillis()
                val at = received + delta
                if (action == "start") movie.run {
                    start(at, received, data.getBoolean("muted"), data.optBoolean("shared"))
                } else {
                    val seconds = data.getDouble("seconds")
                    require(seconds in 0.0..864000.0)
                    movie.run {
                        move(at, (seconds * 1000).roundToLong(), data.getBoolean("playing"),
                            data.optLong("prepare"), data.optBoolean("resume"))
                    }
                }
            }
            else -> return false
        }
        return true
    }

    private inner class Movie(val token: String, val file: File, val reply: JavaScriptReplyProxy) :
        TextureView.SurfaceTextureListener {
        private val texture = TextureView(page.context)
        private val hole = RectF()
        private val overlay = object : FrameLayout(page.context) {
            override fun dispatchDraw(canvas: Canvas) {
                val count = canvas.save()
                if (!hole.isEmpty) canvas.clipOutRect(hole)
                super.dispatchDraw(canvas)
                canvas.restoreToCount(count)
            }
        }
        private var bounds = RectF(0f, 0f, 1f, 1f)
        private var cutout = RectF()
        private var aspect = 0f
        private var visible = 0f
        private val resize = android.view.View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> place() }
        @Volatile private var disposed = false

        fun attach() {
            texture.surfaceTextureListener = this
            overlay.addView(texture)
            texture.alpha = 0.001f // Keep the surface attached during preroll.
            page.addOnLayoutChangeListener(resize)
            val parent = page.parent as ViewGroup
            parent.addView(overlay, parent.indexOfChild(page) + 1)
        }

        private fun rect(a: JSONArray): RectF {
            val v = FloatArray(4) { a.getDouble(it).also { x -> require(x in -4.0..4.0) }.toFloat() }
            return RectF(v[0], v[1], v[0]+v[2], v[1]+v[3])
        }

        fun layout(box: JSONArray, button: JSONArray) {
            bounds = rect(box)
            cutout = if (button.length() == 0) RectF() else rect(button)
            visible = box.getDouble(4).toFloat().coerceIn(0f, 1f)
            place()
        }

        private fun place() {
            val w = page.width
            val h = page.height
            if (w == 0 || h == 0 || aspect <= 0) return
            val width = minOf(bounds.width()*w, bounds.height()*h*aspect)
            val height = width/aspect
            texture.x = bounds.centerX()*w - width/2
            texture.y = bounds.centerY()*h - height/2
            val params = texture.layoutParams
            val pw = width.roundToInt().coerceAtLeast(1)
            val ph = height.roundToInt().coerceAtLeast(1)
            if (params.width != pw || params.height != ph) {
                params.width = pw
                params.height = ph
                texture.layoutParams = params
            }
            texture.alpha = visible
            hole.set((bounds.left+cutout.left)*w, (bounds.top+cutout.top)*h,
                (bounds.left+cutout.right)*w, (bounds.top+cutout.bottom)*h)
            overlay.invalidate()
        }

        private fun event(name: String, values: JSONObject = JSONObject()) {
            ui.post {
                if (!disposed && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))
                    reply.postMessage(values.put("token", token).put("event", name).toString())
            }
        }

        // MediaPlayer and all its callbacks stay on the same looper.
        private lateinit var player: MediaPlayer
        private var ready = false
        private var muted = true
        private var initial: VideoTiming.Start? = null
        private var generation = 0

        fun run(task: Movie.() -> Unit) {
            decoder.post { if (!disposed) runCatching { task() }.onFailure { event("error") } }
        }

        override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
            run {
                player = MediaPlayer()
                player.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build())
                val target = Surface(surface)
                try { player.setSurface(target) } finally { target.release() }
                player.setVolume(0f, 0f)
                player.setOnErrorListener { _, _, _ -> event("error"); true }
                player.setOnCompletionListener { generation++; event("ended") }
                player.setOnVideoSizeChangedListener { _, w, h ->
                    if (w > 0 && h > 0) ui.post {
                        if (!disposed) { aspect = w.toFloat()/h; place() }
                    }
                }
                player.setOnPreparedListener { p ->
                    // Seek while paused so the decoder has a frame queued before
                    // reporting readiness to the host.
                    run { p.seekTo(0L, MediaPlayer.SEEK_CLOSEST) }
                }
                player.setOnSeekCompleteListener {
                    if (!ready && !disposed) {
                        ready = true
                        event("ready")
                    } else if (!disposed) {
                        val next = queuedSeek
                        queuedSeek = null
                        seeking = false
                        if (next != null) runCatching { next() }.onFailure { event("error") }
                        else if (seekId > 0) event("seeked:$seekId")
                    }
                }
                player.setDataSource(file.absolutePath)
                player.prepareAsync()
            }
        }

        override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) {}
        override fun onSurfaceTextureUpdated(surface: SurfaceTexture) {}
        override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
            if (!disposed) event("error")
            return true
        }

        fun volume(silent: Boolean) {
            muted = silent
            val gain = if (silent) 0f else 1f
            player.setVolume(gain, gain)
        }

        fun start(at: Long, received: Long, silent: Boolean, shared: Boolean) {
            check(ready && initial == null)
            volume(silent)
            val start = timing.Start(silent, shared, timing.initialKind(received))
            initial = start
            schedule(at, start.lead, start)
        }

        // MediaPlayer may coalesce overlapping seeks. Keep a single in-flight
        // seek and only acknowledge the latest requested destination.
        private var pausedAt: Long? = null
        private var pausedSince: Long? = null
        private var seeking = false
        private var seekId = 0L
        private var queuedSeek: (() -> Unit)? = null

        fun move(at: Long, millis: Long, playing: Boolean, prepare: Long, resume: Boolean) {
            check(initial != null)
            generation++
            if (player.isPlaying) player.pause()
            // A second seek during preparation must not restart the pause clock.
            if (!playing && pausedSince == null) pausedSince = SystemClock.uptimeMillis()
            if (!playing && prepare == 0L) pausedAt = millis
            val execute = {
                if (!resume) {
                    seeking = true
                    seekId = prepare
                    player.seekTo(millis, MediaPlayer.SEEK_CLOSEST)
                }
                if (playing) {
                    val kind = timing.transportKind(pausedAt, millis, at - (pausedSince ?: at))
                    val start = timing.Start(muted, true, kind, millis)
                    pausedAt = null
                    schedule(at, start.lead, if (resume) start else null)
                }
            }
            if (seeking) queuedSeek = execute else execute()
        }

        private fun schedule(at: Long, lead: Int, measurement: VideoTiming.Start?) {
            val ticket = ++generation
            decoder.postAtTime({
                if (disposed || ticket != generation) return@postAtTime
                runCatching {
                    val issued = SystemClock.uptimeMillis()
                    player.start()
                    pausedSince = null
                    if (measurement != null) {
                        for (delay in listOf(300, 600, 900, 1200)) {
                            decoder.postAtTime({
                                if (!disposed && ticket == generation) {
                                    sample(measurement, at, issued)
                                }
                            }, at + delay)
                        }
                    }
                }.onFailure { event("error") }
            }, at - lead)
        }

        private fun sample(start: VideoTiming.Start, at: Long, issued: Long) {
            // Read the player directly. Extrapolating an old timestamp through
            // a decoder stall can make the reported playhead run backwards.
            val before = SystemClock.uptimeMillis()
            val position = runCatching { player.currentPosition.toLong() }.getOrNull() ?: return
            val elapsed = (before + SystemClock.uptimeMillis()) / 2 - at
            start.observe(position, elapsed, at - issued)
        }

        fun release() {
            disposed = true
            page.removeOnLayoutChangeListener(resize)
            (overlay.parent as? ViewGroup)?.removeView(overlay)
            val stopped = SystemClock.uptimeMillis()
            decoder.post {
                if (initial != null) timing.stopped(stopped)
                if (::player.isInitialized) player.release()
            }
        }
    }
}
