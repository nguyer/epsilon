package stream.opendev.epsilon

import kotlin.math.abs
import kotlin.math.roundToInt

// All access is on the video looper. Learn only from stable startup samples,
// never from an unfinished seek, a late cue or a stalled decoder.
internal class VideoTiming {
    enum class Kind { INITIAL, RAPID, RESUME, IDLE_RESUME, SEEK }

    private val estimates = mutableMapOf<Pair<Kind, Boolean>, Int>()
    private var stoppedAt: Long? = null

    fun stopped(now: Long) { stoppedAt = now }

    fun initialKind(received: Long): Kind =
        if (stoppedAt?.let { received - it in 0L until 2000L } == true) Kind.RAPID else Kind.INITIAL

    // Preparing a shared start also seeks, even when the operator simply
    // pressed Play. Compare with the explicit pause before that preparation.
    fun transportKind(pausedAt: Long?, destination: Long, pauseToCueMs: Long): Kind = when {
        pausedAt == null || abs(pausedAt - destination) > 1L -> Kind.SEEK
        // Use the scheduled cue, including the shared preparation window.
        // Longer pauses showed a distinct startup latency on Android.
        pauseToCueMs >= 2050L -> Kind.IDLE_RESUME
        else -> Kind.RESUME
    }

    inner class Start(
        muted: Boolean,
        private val shared: Boolean,
        val kind: Kind = Kind.INITIAL,
        val origin: Long = 0L
    ) {
        private val key = kind to muted
        val lead = when {
            !shared -> 0
            key in estimates -> estimates.getValue(key)
            !muted && kind == Kind.RESUME -> 100
            !muted && kind == Kind.IDLE_RESUME -> 40
            else -> estimates[Kind.INITIAL to muted] ?: if (muted) 38 else 52
        }
        private val offsets = mutableListOf<Long>()

        fun observe(position: Long, elapsed: Long, actualLead: Long) {
            if (!shared || offsets.size >= 3 || elapsed !in 200L..1400L ||
                abs(actualLead - lead) > 5 || position <= origin) return
            offsets.add(position - origin - elapsed)
            if (offsets.size != 3) return
            // The first frame may still be settling. Allow the 1200 ms
            // sample to complete a stable window without accepting a stall.
            if (offsets.max() - offsets.min() > 8) {
                offsets.removeAt(0)
                return
            }
            offsets.sort()
            val latency = actualLead - offsets[1]
            // A stable 4K decoder startup can exceed 120 ms. Bound the
            // adjustment and retain headroom within the 200 ms shared cue.
            if (latency !in 0L..160L) return
            estimates[key] = lead + ((latency - lead) * 0.65).roundToInt().coerceIn(-32, 32)
        }
    }
}
