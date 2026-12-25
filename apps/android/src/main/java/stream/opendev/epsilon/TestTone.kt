package stream.opendev.epsilon

import kotlin.math.PI
import kotlin.math.sin

object TestTone {
    // Channel numbers in the bridge and mixer start at one.
    fun samples(rate: Int, channels: Int, output: Int): ShortArray {
        require(rate in 8000..192000 && channels in 1..32 && output in 1..channels)
        val frames = rate * 3 / 4
        val data = ShortArray(frames * channels)
        val ramp = rate / 40
        for (i in 0 until frames) {
            val envelope = minOf(i, frames - 1 - i, ramp).toDouble() / ramp
            data[i * channels + output - 1] =
                (1638 * envelope * sin(2 * PI * 440 * i / rate)).toInt().toShort()
        }
        return data
    }
}
