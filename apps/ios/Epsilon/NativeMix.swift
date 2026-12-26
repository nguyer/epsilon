import Foundation

// One bounded diagnostic clip per window. Audio is mixed before device playback.
final class NativeMix {
    let device: String
    let session: String
    let rate: Int
    let outputs: Int
    private var bus: [Float]
    private var stems = 0

    init(device: String, session: String, rate: Int, outputs: Int, frames: Int) {
        self.device = device
        self.session = session
        self.rate = rate
        self.outputs = outputs
        bus = Array(repeating: 0, count: frames * outputs)
    }

    func append(_ body: [String: Any]) -> Bool {
        guard stems < 128, body["session"] as? String == session,
              body["device"] as? String == device, body["rate"] as? Int == rate,
              let first = body["first"] as? Int, (0..<outputs).contains(first),
              let width = body["width"] as? Int, (1...2).contains(width),
              let inputs = body["inputs"] as? Int, (1...2).contains(inputs),
              let gain = body["gain"] as? NSNumber,
              let encoded = body["pcm"] as? String, encoded.utf8.count <= rate * 16,
              let pcm = Data(base64Encoded: encoded) else { return false }
        let ok = pcm.withUnsafeBytes { bytes in
            eps_mix(&bus, Int32(rate * 3), Int32(outputs), Int32(first), Int32(width),
                    bytes.bindMemory(to: UInt8.self).baseAddress, Int32(bytes.count),
                    Int32(inputs), gain.floatValue)
        }
        if ok { stems += 1 }
        return ok
    }

    func render(_ samples: UnsafePointer<UnsafeMutablePointer<Float>>, tone: Int?) -> [Float]? {
        let frames = bus.count / outputs
        if let tone {
            guard eps_tone(&bus, Int32(frames), Int32(outputs), Int32(tone - 1), Int32(rate)) else { return nil }
        } else if stems == 0 { return nil }
        eps_finish(&bus, Int32(frames), Int32(outputs), Int32(rate))
        // Report the peak of each prepared PCM channel, before system volume.
        var peaks = Array(repeating: Float.zero, count: outputs)
        for channel in 0..<outputs {
            var peak: Float = 0
            for frame in 0..<frames {
                let value = bus[frame * outputs + channel]
                samples[channel][frame] = value
                peak = max(peak, abs(value))
            }
            peaks[channel] = peak
        }
        return peaks
    }
}
