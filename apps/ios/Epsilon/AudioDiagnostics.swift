import AVFoundation
import UIKit

// The user selects the active USB device in iPadOS. Never substitute a speaker.
final class AudioDiagnostics: NSObject {
    private let session = AVAudioSession.sharedInstance()
    private var stream: AudioStream?
    private let decoders = DecoderBank()
    private var engine: AVAudioEngine?
    private var pending: NativeMix?
    private var player: AVAudioPlayerNode?
    private var finish: ((Any?, String?) -> Void)?
    private var previousChannels: Int?
    private var outputID: String?

    override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(routeChanged),
            name: AVAudioSession.routeChangeNotification, object: session)
        NotificationCenter.default.addObserver(self, selector: #selector(stop),
            name: UIApplication.willResignActiveNotification, object: nil)
    }

    private var usb: AVAudioSessionPortDescription? {
        let outputs = session.currentRoute.outputs
        guard outputs.count == 1, outputs.first?.portType == .usbAudio else { return nil }
        return outputs.first
    }

    private var count: Int { min(32, session.maximumOutputNumberOfChannels) }

    func command(_ body: [String: Any], active: Bool, reply: @escaping (Any?, String?) -> Void) {
        let action = body["action"] as? String
        if action == "decode" { decoders.command(body, reply: reply); return }
        // A multitasking gesture must not interrupt an existing voice's PCM supply.
        if !active && action != "list" && action != "stop" {
            guard action == "stream", let op = body["op"] as? Int,
                  op == 0 || (op != EPS_CREATE && stream != nil) else {
                reply(nil, "Inactive window")
                return
            }
        }
        switch action {
        case "stream":
            let op = body["op"] as? Int
            if op == 0 {
                let paced = (body["args"] as? [Int]) == [1]
                reply(AudioStream.probe() + (paced ? [1] : []), nil)
                return
            }
            if op == EPS_CREATE {
                guard finish == nil else { reply(nil, "USB test in progress"); return }
                if stream?.valid == false { stream?.close(); stream = nil }
                if stream == nil { stream = AudioStream() }
            }
            guard let current = stream else { reply(nil, "No active audio stream"); return }
            let execute = { [weak self, weak current] in
                guard let self, let current, self.stream === current else {
                    reply(nil, "Audio stream closed")
                    return
                }
                defer {
                    if current.voices.isEmpty || !current.valid {
                        current.close()
                        self.stream = nil
                    }
                }
                do { reply(try current.command(body), nil) }
                catch { reply(nil, error.localizedDescription) }
            }
            // Pace refills on the native queue even when WebKit throttles timers.
            if op == EPS_STATUS && body["nativePolling"] as? Bool == true {
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(50)) { execute() }
            } else {
                execute()
            }
        case "list":
            guard let device = usb else { reply([], nil); return }
            let info: [String: Any] = ["id": device.uid, "name": device.portName,
                "preview": (8000...96000).contains(Int(session.sampleRate)), "channels": count, "rate": Int(session.sampleRate)]
            reply([info], nil)
        case "stop":
            stop()
            reply(true, nil)
        case "mix":
            let rate = Int(session.sampleRate)
            guard stream == nil, finish == nil, let device = usb, device.uid == body["device"] as? String,
                  let token = body["session"] as? String, UUID(uuidString: token) != nil,
                  count > 0, (8000...96000).contains(rate) else { reply(nil, "Invalid mix"); return }
            if body["start"] as? Bool == true {
                pending = NativeMix(device: device.uid, session: token, rate: rate, outputs: count, frames: rate * 3)
            }
            guard pending?.append(body) == true else { pending = nil; reply(nil, "Invalid stem"); return }
            reply(true, nil)
        case "test", "preview":
            let preview = body["action"] as? String == "preview"
            let channel = body["channel"] as? Int ?? 0
            let mix = pending
            pending = nil
            guard stream == nil, finish == nil, let device = usb, device.uid == body["device"] as? String,
                  count > 0, preview ? (mix != nil && mix?.session == body["session"] as? String &&
                    mix?.device == device.uid) : (1...count).contains(channel) else {
                reply(nil, "USB output unavailable")
                return
            }
            finish = reply
            outputID = device.uid
            do {
                // The default session can silently play through an entire buffer
                // in Silent Mode. Keep WebKit audio mixable during diagnostics.
                try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
                try session.setActive(true)
                guard usb?.uid == device.uid, count > 0 else { stop(); return }
                if session.outputNumberOfChannels != count {
                    previousChannels = session.preferredOutputNumberOfChannels
                    try session.setPreferredOutputNumberOfChannels(count)
                }
                let audio = AVAudioEngine()
                engine = audio
                let hardware = audio.outputNode.outputFormat(forBus: 0)
                let format = audio.outputNode.inputFormat(forBus: 0)
                let rate = format.sampleRate
                guard usb?.uid == device.uid, rate >= 8000, rate <= 192000,
                      hardware.channelCount == format.channelCount, hardware.sampleRate == rate,
                      format.channelCount > 0, format.channelCount <= 32, !format.isInterleaved,
                      preview ? (mix?.rate == Int(rate) && mix?.outputs == Int(format.channelCount)) :
                        Int(format.channelCount) >= channel,
                      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(rate * (preview ? 3 : 0.75))),
                      let samples = buffer.floatChannelData else { stop(); return }
                buffer.frameLength = buffer.frameCapacity
                let frames = Int(buffer.frameLength)
                let renderer = preview ? mix : NativeMix(device: device.uid, session: "tone",
                    rate: Int(rate), outputs: Int(format.channelCount), frames: frames)
                guard let peaks = renderer?.render(samples, tone: preview ? nil : channel) else { stop(); return }
                let node = AVAudioPlayerNode()
                player = node
                audio.attach(node)
                audio.connect(node, to: audio.outputNode, format: format)
                try audio.start()
                guard usb?.uid == device.uid else { stop(); return }
                node.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self, weak node] _ in
                    DispatchQueue.main.async {
                        guard let self, let node, self.player === node else { return }
                        guard self.usb?.uid == device.uid, self.engine?.isRunning == true else {
                            self.stop()
                            return
                        }
                        self.complete(["peaks": peaks, "volume": self.session.outputVolume])
                    }
                }
                node.play()
                DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self, weak node] in
                    if let node, self?.player === node { self?.stop() }
                }
            } catch { stop() }
        default: reply(nil, "Unknown audio command")
        }
    }

    @objc private func routeChanged() {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if self.stream?.valid == false { self.close() }
            guard self.outputID != nil, self.usb?.uid != self.outputID else { return }
            self.stop()
        }
    }

    @objc func close() {
        decoders.clear()
        stream?.close()
        stream = nil
        stop()
    }

    @objc func stop() { pending = nil; complete(nil) }

    private func complete(_ report: [String: Any]?) {
        guard let reply = finish else { return }
        finish = nil
        player?.stop()
        player = nil
        engine?.stop()
        engine = nil
        if let previousChannels, usb?.uid == outputID {
            try? session.setPreferredOutputNumberOfChannels(previousChannels)
        }
        previousChannels = nil
        outputID = nil
        reply(report, report == nil ? "USB output unavailable" : nil)
    }
}
