package stream.opendev.epsilon

import org.junit.Assert.assertEquals
import stream.opendev.epsilon.VideoTiming.Kind
import org.junit.Test

class VideoTimingTest {
    @Test fun stableStartupChangesOnlySubsequentStartsOnSameOutput() {
        val timing = VideoTiming()
        val first = timing.Start(false, true)
        for (t in listOf(300L,600L,900L)) first.observe(t-20, t, 52)
        assertEquals(52, first.lead)
        assertEquals(65, timing.Start(false, true).lead)
        assertEquals(38, timing.Start(true, true).lead)
        assertEquals(0, timing.Start(false, false).lead)
    }

    @Test fun sharedResumesMeasureFromTheRequestedPositionAndKeepFreshStartsIndependent() {
        val timing = VideoTiming()
        val resume = timing.Start(false, true, Kind.RESUME, 43210L)
        for (t in listOf(300L,600L,900L)) resume.observe(43210L+t-20, t, 100)
        assertEquals(113, timing.Start(false, true, Kind.RESUME, 0L).lead)
        assertEquals(52, timing.Start(false, true).lead)
        assertEquals(38, timing.Start(true, true, Kind.RESUME, 43210L).lead)
        val early = timing.Start(false, true, Kind.RESUME, 10000L)
        for (t in listOf(300L,600L,900L)) early.observe(10000L+t+15, t, 113)
        assertEquals(103, timing.Start(false, true, Kind.RESUME, 4000L).lead)
    }

    @Test fun classificationUsesActualPausePositionAndTimeSinceStop() {
        val timing = VideoTiming()
        assertEquals(Kind.INITIAL, timing.initialKind(100))
        timing.stopped(1000)
        assertEquals(Kind.RAPID, timing.initialKind(2999))
        assertEquals(Kind.INITIAL, timing.initialKind(3000))
        assertEquals(Kind.RESUME, timing.transportKind(1600, 1601, 2049))
        assertEquals(Kind.SEEK, timing.transportKind(1600, 3457, 3000))
        assertEquals(Kind.SEEK, timing.transportKind(null, 0, 0))
    }

    @Test fun highLatencySamplesAdjustOnlyTheirOwnKindAndIgnoreStalls() {
        val timing = VideoTiming()
        for (kind in listOf(Kind.RAPID, Kind.SEEK)) {
            val start = timing.Start(false, true, kind)
            for (t in listOf(300L,600L,900L)) start.observe(t-72, t, 52)
            assertEquals(84, timing.Start(false, true, kind).lead)
            val stalled = timing.Start(false, true, kind)
            for (t in listOf(300L,600L,900L)) stalled.observe(t-100, t, 84)
            assertEquals(84, timing.Start(false, true, kind).lead)
        }
        assertEquals(100, timing.Start(false, true, Kind.RESUME).lead)
        assertEquals(52, timing.Start(false, true, Kind.INITIAL).lead)
    }

    @Test fun decoderCanSettleAfterFirstSampleAndOnlyTeachOnce() {
        val timing = VideoTiming()
        val start = timing.Start(false, true)
        start.observe(260, 300, 52)
        for (t in listOf(600L, 900L)) start.observe(t-20, t, 52)
        assertEquals(52, timing.Start(false, true).lead)
        start.observe(1180, 1200, 52)
        assertEquals(65, timing.Start(false, true).lead)
        start.observe(1300, 1300, 52)
        assertEquals(65, timing.Start(false, true).lead)
    }

    @Test fun longPauseLearnsSeparatelyFromQuickResumesAndSeeks() {
        val timing = VideoTiming()
        val kind = timing.transportKind(4300, 4300, 2050)
        assertEquals(Kind.IDLE_RESUME, kind)
        val idle = timing.Start(false, true, kind, 4300)
        assertEquals(40, idle.lead)
        for (t in listOf(300L,600L,900L)) idle.observe(4300+t+10, t, 40)
        assertEquals(34, timing.Start(false, true, kind).lead)
        assertEquals(100, timing.Start(false, true, Kind.RESUME).lead)
        assertEquals(52, timing.Start(false, true, Kind.SEEK).lead)
        assertEquals(0, timing.Start(false, false, kind).lead)
    }

    @Test fun lateOrUnstableStartsAreIgnored() {
        val timing = VideoTiming()
        val late = timing.Start(true, true)
        for (t in listOf(300L,600L,900L)) late.observe(t-20, t, -12)
        val unstable = timing.Start(true, true)
        unstable.observe(281, 300, 38)
        unstable.observe(545, 600, 38)
        unstable.observe(881, 900, 38)
        assertEquals(38, timing.Start(true, true).lead)
    }
}
