import CoreMIDI
import Foundation

// All state is main-thread confined. CoreMIDI callbacks only enqueue work.
final class PedalInput {
    private var client = MIDIClientRef()
    private var port = MIDIPortRef()
    private var sources: [MIDIEndpointRef: [String: String]] = [:]
    private var generation = 0
    private(set) var session: String?
    var emit: (([String: Any]) -> Void)?

    func start(_ token: String) -> Bool {
        stop()
        let epoch = generation
        session = token
        let status = MIDIClientCreateWithBlock("Epsilon" as CFString, &client) { [weak self] _ in
            DispatchQueue.main.async { self?.refresh() }
        }
        guard status == noErr, EPSCreateInput(client, &port, { [weak self] source, word in
            DispatchQueue.main.async {
                guard let self, self.generation == epoch, let id = self.sources[source]?["id"] else { return }
                let bytes = [Int(word >> 16 & 255), Int(word >> 8 & 127), Int(word & 127)]
                self.emit?(["session": token, "id": id, "bytes": bytes])
            }
        }) == noErr else {
            stop()
            return false
        }
        refresh(force: true)
        return true
    }

    func refresh(force: Bool = false) {
        guard let session, port != 0 else { return }
        var next: [MIDIEndpointRef: [String: String]] = [:]
        for index in 0..<MIDIGetNumberOfSources() {
            let source = MIDIGetSource(index)
            guard source != 0 else { continue }
            var offline: Int32 = 0
            MIDIObjectGetIntegerProperty(source, kMIDIPropertyOffline, &offline)
            guard offline == 0 else { continue }
            if sources[source] == nil {
                let context = UnsafeMutableRawPointer(bitPattern: UInt(source))
                guard MIDIPortConnectSource(port, source, context) == noErr else { continue }
            }
            var uid: Int32 = 0
            var display: Unmanaged<CFString>?
            MIDIObjectGetStringProperty(source, kMIDIPropertyDisplayName, &display)
            let name = display.map { $0.takeRetainedValue() as String } ?? "MIDI \(index + 1)"
            let hasID = MIDIObjectGetIntegerProperty(source, kMIDIPropertyUniqueID, &uid) == noErr
            let id = hasID && uid != 0 ? "coremidi:\(uid)" : "endpoint:\(source)"
            next[source] = ["name": name, "id": id]
        }
        for source in sources.keys where next[source] == nil {
            MIDIPortDisconnectSource(port, source)
        }
        guard force || next != sources else { return }
        sources = next
        let ports = next.values.sorted { ($0["name"] ?? "") < ($1["name"] ?? "") }
        emit?(["session": session, "ports": ports])
    }

    func stop() {
        generation += 1
        session = nil
        sources.removeAll()
        if port != 0 { MIDIPortDispose(port); port = 0 }
        if client != 0 { MIDIClientDispose(client); client = 0 }
    }

    deinit { stop() }
}
