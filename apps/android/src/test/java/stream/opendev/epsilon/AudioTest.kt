package stream.opendev.epsilon

import org.junit.Assert.*
import org.junit.Test

class AudioTest {
    @Test fun onlyTheRequestedOutputHasSignal() {
        for (outputs in listOf(1, 2, 4, 8, 16, 32)) {
            for (channel in listOf(1, outputs)) {
                val samples = TestTone.samples(48000, outputs, channel)
                assertEquals(36000 * outputs, samples.size)
                assertTrue(samples.any { it > 1500 })
                assertTrue(samples.indices.all { samples[it].toInt() == 0 ||
                    (it % outputs == channel - 1 && samples[it].toInt() in -1638..1638) })
                assertEquals(0, samples[channel - 1].toInt())
                assertEquals(0, samples[samples.size - outputs + channel - 1].toInt())
            }
        }
    }
    @Test(expected = IllegalArgumentException::class)
    fun invalidChannelIsNeverRedirectedToStereo() {
        TestTone.samples(44100, 2, 3)
    }
}
