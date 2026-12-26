import AVFoundation

private final class RenderBus {
    let handle: OpaquePointer
    init?(_ rate: Int, _ channels: Int) {
        guard let ptr = eps_create(Int32(rate), Int32(channels)) else { return nil }
        handle = ptr
    }
    deinit { eps_destroy(handle) }
}

// The source node retains its bus until the last render callback returns.
final class AudioStream {
    enum Failure: LocalizedError {
        case invalid(String)
        var errorDescription: String? {
            switch self { case .invalid(let description): return description }
        }
    }
    private var engine: AVAudioEngine?
    private let session = AVAudioSession.sharedInstance()
    private var bus: RenderBus?
    private var previousChannels: Int?
    private var started = false
    private(set) var voices = Set<Int32>()
    private var route: [String] = []
    private var format: [Int] = []

    static func probe() -> [Int] {
        let session = AVAudioSession.sharedInstance()
        let usb = session.currentRoute.outputs.first?.portType == .usbAudio
        let channels = usb ? session.maximumOutputNumberOfChannels : min(2, session.outputNumberOfChannels)
        return [Int(session.sampleRate), min(32, max(1, channels)), usb ? 1 : 0]
    }

    var valid: Bool {
        route == session.currentRoute.outputs.map(\.uid) &&
            Int(session.sampleRate) == format.first && (!started || engine?.isRunning == true)
    }

    private func prepare(_ requested: [Int]) throws {
        route = session.currentRoute.outputs.map(\.uid)
        try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try session.setActive(true)
        format = Self.probe()
        guard requested == format, valid else {
            throw Failure.invalid("Route changed during activation (\(format[1]) ch, \(format[0]) Hz)")
        }
        if session.outputNumberOfChannels != format[1] {
            previousChannels = session.preferredOutputNumberOfChannels
            try session.setPreferredOutputNumberOfChannels(format[1])
        }
        // Create the graph only after the session has negotiated the USB channels.
        // Use the same node format as the working USB test-tone path.
        let audio = AVAudioEngine()
        engine = audio
        let hardware = audio.outputNode.outputFormat(forBus: 0)
        let pcm = audio.outputNode.inputFormat(forBus: 0)
        guard valid, Int(hardware.channelCount) == format[1], Int(hardware.sampleRate) == format[0],
              pcm.channelCount == hardware.channelCount, pcm.sampleRate == hardware.sampleRate,
              !pcm.isInterleaved, pcm.commonFormat == .pcmFormatFloat32 else {
            throw Failure.invalid("Output format mismatch (\(pcm.channelCount) → \(hardware.channelCount) ch, \(hardware.sampleRate) Hz)")
        }
        guard let render = RenderBus(format[0], format[1]) else {
            throw Failure.invalid("Mixer allocation failed")
        }
        bus = render
        let channels = pcm.channelCount
        let source = AVAudioSourceNode(format: pcm) { _, _, frames, buffers in
            EPSPull(render.handle, buffers, frames, channels)
        }
        audio.attach(source)
        audio.connect(source, to: audio.outputNode, format: pcm)
        audio.prepare()
    }

    func command(_ body: [String: Any]) throws -> [Double] {
        guard let command = StreamCommand(body) else { throw Failure.invalid("Invalid audio command") }
        let op = command.op, id = command.voice, args = command.args
        if op == EPS_CREATE {
            guard let rate = body["rate"] as? Int, let outputs = body["outputs"] as? Int,
                  let device = body["device"] as? Int else { throw Failure.invalid("Invalid device parameters") }
            let requested = [rate, outputs, device]
            if bus == nil { try prepare(requested) }
            guard format == requested else { throw Failure.invalid("Output configuration changed") }
        }
        guard let bus, valid else { throw Failure.invalid("Output disconnected") }
        var data = Data()
        if op == EPS_APPEND {
            guard let text = body["pcm"] as? String, text.utf8.count <= 524288,
                  let decoded = Data(base64Encoded: text) else { throw Failure.invalid("Invalid PCM packet") }
            data = decoded
        }
        var reply = [Double](repeating: 0, count: 36)
        let count = data.withUnsafeBytes { raw in
            eps_control(bus.handle, id, op, args, Int32(args.count),
                        raw.bindMemory(to: UInt8.self).baseAddress, Int32(raw.count), &reply)
        }
        guard count >= 0 else { throw Failure.invalid("Mixer rejected command") }
        if op == EPS_CREATE { voices.insert(id) }
        if op == EPS_REMOVE { voices.remove(id) }
        if op == EPS_START && !started {
            guard let engine else { throw Failure.invalid("Missing audio engine") }
            try engine.start()
            started = true
            guard valid else { throw Failure.invalid("Engine stopped during startup") }
        }
        return Array(reply.prefix(Int(count)))
    }

    func close() {
        engine?.stop()
        engine = nil
        if let previousChannels, route == session.currentRoute.outputs.map(\.uid) {
            try? session.setPreferredOutputNumberOfChannels(previousChannels)
        }
        previousChannels = nil
    }
}
