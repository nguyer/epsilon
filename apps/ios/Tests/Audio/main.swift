import Foundation

// Exercise the same Swift-to-C bridge and planar buffers as the iPad.
for tone in [true, false] {
    let frames = tone ? 36000 : 144000
    let mix = NativeMix(device: "USB", session: "test", rate: 48000, outputs: 4, frames: frames)
    if !tone {
        let pcm = Data(repeating: 64, count: frames * 2)
        let message: [String: Any] = [
            "device": "USB", "session": "test", "rate": 48000, "gain": 1,
            "first": 3, "width": 1, "inputs": 1, "pcm": pcm.base64EncodedString()
        ]
        precondition(mix.append(message))
    }
    let channels = (0..<4).map { _ in UnsafeMutablePointer<Float>.allocate(capacity: frames) }
    defer { channels.forEach { $0.deallocate() } }
    let peaks = mix.render(channels, tone: tone ? 4 : nil)!
    precondition(peaks.count == 4 && peaks.prefix(3).allSatisfy { $0 == 0 })
    precondition(peaks[3] > (tone ? 0.049 : 0.49))
    for i in channels.indices {
        let samples = UnsafeBufferPointer(start: channels[i], count: frames)
        precondition(samples.map { abs($0) }.max() == peaks[i])
        precondition(samples.first == 0 && samples.last == 0)
    }
}

// Both plain Swift numbers and boxed WebKit numbers must work.
let create = StreamCommand(["op": 1, "voice": 3, "args": [12]])
precondition(create?.op == 1 && create?.voice == 3 && create?.args == [12.0])
let boxed: [String: Any] = ["op": NSNumber(value: 3.0), "voice": NSNumber(value: 4),
                             "args": [NSNumber(value: 0.5), NSNumber(value: 1)]]
precondition(StreamCommand(boxed)?.args == [0.5, 1])
precondition(StreamCommand(["op": 1, "voice": 3.5, "args": []]) == nil)
precondition(StreamCommand(["op": 1, "voice": Int.max, "args": []]) == nil)
