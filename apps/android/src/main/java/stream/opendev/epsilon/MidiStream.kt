package stream.opendev.epsilon

// Android can split one MIDI message over callbacks, or deliver several at once.
class MidiStream(private val emit: (Int, Int, Int) -> Unit) {
    private var status = 0
    private var first = -1

    @Synchronized
    fun read(data: ByteArray, offset: Int, count: Int) {
        for (i in offset until offset + count) {
            val value = data[i].toInt() and 255
            when {
                value >= 0xf8 -> continue // Realtime messages preserve running status.
                value >= 0x80 -> {
                    first = -1
                    status = if (value < 0xf0) value else 0
                }
                status == 0 -> continue
                status shr 4 == 12 -> emit(status, value, 0)
                first == -1 -> first = value
                else -> {
                    when (status shr 4) {
                        8, 9, 11 -> emit(status, first, value)
                    }
                    first = -1
                }
            }
        }
    }
}
