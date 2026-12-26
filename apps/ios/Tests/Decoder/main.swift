import Foundation

// Pass an 80-second 44.1 kHz stereo MP3 or M4A tone. The test source only
// provides ranges explicitly requested through the production bridge.
let path = CommandLine.arguments[1]
let bytes = try Data(contentsOf: URL(fileURLWithPath: path))
let bank = DecoderBank()
var transferred = 0
func peakDifference(_ a: Data, _ b: Data) -> Int {
    var peak = 0
    for i in stride(from: 0, to: a.count, by: 2) {
        func sample(_ bytes: Data) -> Int {
            Int(Int16(bitPattern: UInt16(bytes[i]) | UInt16(bytes[i + 1]) << 8))
        }
        peak = max(peak, abs(sample(a) - sample(b)))
    }
    return peak
}
var firstWindow: Data?
var step = 0
func ask(_ operation: String, _ first: Int = 0, _ data: String = "") {
    let body: [String: Any] = ["session": "test", "operation": operation, "kind": path.hasSuffix("mp3") ? "mp3" : "m4a",
                               "bytes": bytes.count, "first": first, "count": 88200, "data": data]
    bank.command(body) { result, error in
        guard let result else { print(error ?? "Error", step); exit(1) }
        if let meta = result as? [String: Int], let start = meta["start"], let size = meta["size"] {
            transferred += size
            ask("data", 0, bytes.subdata(in: start..<(start + size)).base64EncodedString())
            return
        }
        print(path, step, transferred, bytes.count)
        if step > 0 {
            guard let pcm = result as? String, let decoded = Data(base64Encoded: pcm),
                  decoded.count == 88200 * 4, decoded.contains(where: { $0 != 0 }) else { exit(1) }
            if step == 1 {
                guard transferred < bytes.count else { exit(1) }
                firstWindow = decoded
            }
            if step == 5 {
                let peak = peakDifference(firstWindow!, decoded)
                print("Peak sample difference", peak)
                guard peak == 0 else { print("Loop mismatch"); exit(1) }
                bank.clear()
                exit(0)
            }
        }
        let offsets = [0, 88200, 44100 * 44, 44100 * 78, 0]
        let offset = offsets[step]
        step += 1
        ask("read", offset)
    }
}
ask("open")
dispatchMain()
