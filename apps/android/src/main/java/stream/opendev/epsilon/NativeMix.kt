package stream.opendev.epsilon

import android.util.Base64
import org.json.JSONObject

class NativeMix(val device: String, val rate: Int, val outputs: Int, val session: String) {
    companion object { init { System.loadLibrary("epsilon_audio") } }

    private external fun add(bus: FloatArray, outputs: Int, first: Int, width: Int,
                             pcm: ByteArray, inputs: Int, gain: Float): Boolean
    private external fun render(bus: FloatArray, outputs: Int, rate: Int, tone: Int): ShortArray?

    init { require(rate in 8000..192000 && outputs in 1..32 && session.length in 1..64) }
    private val bus by lazy { FloatArray(rate * 3 * outputs) }
    private var stems = 0

    fun append(body: JSONObject) {
        require(stems < 128 && body.getString("session") == session &&
            body.getString("device") == device && body.getInt("rate") == rate)
        val encoded = body.getString("pcm")
        require(encoded.length <= rate * 16)
        check(add(bus, outputs, body.getInt("first"), body.getInt("width"),
            Base64.decode(encoded, Base64.NO_WRAP), body.getInt("inputs"), body.getDouble("gain").toFloat()))
        stems++
    }

    fun preview(): ShortArray {
        check(stems > 0)
        return checkNotNull(render(bus, outputs, rate, 0))
    }

    fun tone(channel: Int): ShortArray {
        require(channel in 1..outputs)
        return checkNotNull(render(FloatArray(rate * 3 / 4 * outputs), outputs, rate, channel))
    }
}
