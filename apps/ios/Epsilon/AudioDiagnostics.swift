import AVFoundation
import UIKit

// The user selects the active USB device in iPadOS. Never substitute a speaker.
final class AudioDiagnostics: NSObject {
    private let session = AVAudioSession.sharedInstance()
    private var engine: AVAudioEngine?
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

    func command(_ body: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        switch body["action"] as? String {
        case "list":
            guard let device = usb else { reply([], nil); return }
            let info: [String: Any] = ["id": device.uid, "name": device.portName,
                "channels": count, "rate": Int(session.sampleRate)]
            reply([info], nil)
        case "stop":
            stop()
            reply(true, nil)
        case "test":
            guard finish == nil, let device = usb, device.uid == body["device"] as? String,
                  let channel = body["channel"] as? Int, channel > 0, channel <= count else {
                reply(nil, "USB output unavailable")
                return
            }
            finish = reply
            outputID = device.uid
            do {
                try session.setActive(true)
                if session.outputNumberOfChannels != count {
                    previousChannels = session.preferredOutputNumberOfChannels
                    try session.setPreferredOutputNumberOfChannels(count)
                }
                let audio = AVAudioEngine()
                engine = audio
                let format = audio.outputNode.inputFormat(forBus: 0)
                let rate = format.sampleRate
                guard usb?.uid == device.uid, rate >= 8000, rate <= 192000,
                      Int(format.channelCount) >= channel, !format.isInterleaved,
                      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(rate * 0.75)),
                      let samples = buffer.floatChannelData else { stop(); return }
                buffer.frameLength = buffer.frameCapacity
                let frames = Int(buffer.frameLength)
                for index in 0..<Int(format.channelCount) {
                    samples[index].update(repeating: 0, count: frames)
                }
                for frame in 0..<frames {
                    let gain = min(1, Double(min(frame, frames - frame - 1)) / (rate * 0.025))
                    samples[channel - 1][frame] = Float(0.05 * gain * sin(880 * Double.pi * Double(frame) / rate))
                }
                let node = AVAudioPlayerNode()
                player = node
                audio.attach(node)
                audio.connect(node, to: audio.outputNode, format: format)
                try audio.start()
                guard usb?.uid == device.uid else { stop(); return }
                node.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self, weak node] _ in
                    DispatchQueue.main.async {
                        guard let self, let node, self.player === node else { return }
                        self.complete(self.usb?.uid == device.uid)
                    }
                }
                node.play()
                DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self, weak node] in
                    if let node, self?.player === node { self?.stop() }
                }
            } catch { stop() }
        default: reply(nil, "Unknown audio command")
        }
    }

    @objc private func routeChanged() {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.outputID != nil, self.usb?.uid != self.outputID else { return }
            self.stop()
        }
    }

    @objc func stop() { complete(false) }

    private func complete(_ success: Bool) {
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
        reply(success ? true : nil, success ? nil : "USB output unavailable")
    }
}
