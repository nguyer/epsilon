import Foundation
import Network

// Bonjour introduces two foreground Slides windows. Each socket transports
// one bounded WebRTC description per direction, never commands or media.
final class LocalSlides {
    private let type = "_epsilon-slides._tcp"
    private var listener: NWListener?
    private var browser: NWBrowser?
    private var hosts: [String: NWEndpoint] = [:]
    private var connections: [String: NWConnection] = [:]
    private var sent = Set<String>()
    private let emit: ([String: Any]) -> Void

    init(emit: @escaping ([String: Any]) -> Void) { self.emit = emit }

    func stop() {
        for id in Array(connections.keys) { drop(id) }
        listener?.cancel()
        browser?.cancel()
        listener = nil
        browser = nil
        hosts = [:]
    }

    private func fail() {
        stop()
        emit(["action": "failed"])
    }

    private func drop(_ id: String) {
        sent.remove(id)
        connections.removeValue(forKey: id)?.cancel()
    }

    func handle(_ body: [String: Any]) {
        let value = body["value"] as? String ?? ""
        let peer = body["peer"] as? String ?? (connections.count == 1 ? connections.keys.first : nil)
        switch body["action"] as? String {
        case "stop": stop()
        case "drop": if let peer { drop(peer) }
        case "host":
            stop()
            do {
                let server = try NWListener(using: .tcp)
                listener = server
                let id = (UUID(uuidString: value) ?? UUID()).uuidString.lowercased()
                var labels: [String: String] = [:]
                for key in ["device", "username", "kind", "title"] {
                    if let text = body[key] as? String {
                        labels[key] = text.utf8.count <= 240 ? text : String(text.unicodeScalars.prefix(60))
                    }
                }
                server.service = NWListener.Service(name: id, type: type, txtRecord: NetService.data(fromTXTRecord: labels.mapValues { Data($0.utf8) }))
                server.stateUpdateHandler = { [weak self, weak server] state in
                    guard let self, let server, self.listener === server else { return }
                    switch state {
                    case .ready: self.emit(["action": "hosting", "value": id])
                    case .failed, .waiting: self.fail()
                    default: break
                    }
                }
                server.newConnectionHandler = { [weak self, weak server] socket in
                    guard let self, let server, self.listener === server, self.connections.count < 8 else {
                        socket.cancel()
                        return
                    }
                    self.attach(socket)
                }
                server.start(queue: .main)
            } catch { fail() }
        case "search":
            stop()
            let search = NWBrowser(for: .bonjourWithTXTRecord(type: type, domain: nil), using: .tcp)
            browser = search
            search.stateUpdateHandler = { [weak self, weak search] state in
                guard let self, let search, self.browser === search else { return }
                switch state {
                case .failed, .waiting: self.fail()
                default: break
                }
            }
            search.browseResultsChangedHandler = { [weak self, weak search] results, _ in
                guard let self, let search, self.browser === search else { return }
                self.hosts = [:]
                var details: [String: [String: String]] = [:]
                for result in results.prefix(32) {
                    if case .service(let name, _, _, _) = result.endpoint, UUID(uuidString: name) != nil {
                        self.hosts[name] = result.endpoint
                        if case .bonjour(let record) = result.metadata,
                           let device = record.dictionary["device"], let username = record.dictionary["username"] {
                            details[name] = ["device": device, "username": username]
                            details[name]?["kind"] = record.dictionary["kind"]
                            details[name]?["title"] = record.dictionary["title"]
                        }
                    }
                }
                self.emit(["action": "hosts", "value": self.hosts.keys.sorted(), "details": details])
            }
            search.start(queue: .main)
        case "join":
            guard browser != nil, let endpoint = hosts[value] else { fail(); return }
            browser?.cancel()
            browser = nil
            attach(NWConnection(to: endpoint, using: .tcp))
        case "signal":
            guard let peer, let socket = connections[peer], !sent.contains(peer), value.hasPrefix("v=0"), value.utf8.count <= 32768,
                  var data = try? JSONEncoder().encode(value) else { return }
            sent.insert(peer)
            data.append(10)
            socket.send(content: data, completion: .contentProcessed { [weak self, weak socket] error in
                if error != nil, let socket { self?.lost(peer, socket) }
            })
        default: break
        }
    }

    private func lost(_ id: String, _ socket: NWConnection) {
        guard connections[id] === socket else { return }
        drop(id)
        emit(["action": "lost", "peer": id])
    }

    private func attach(_ socket: NWConnection) {
        let id = UUID().uuidString
        connections[id] = socket
        socket.stateUpdateHandler = { [weak self, weak socket] state in
            guard let self, let socket, self.connections[id] === socket else { return }
            switch state {
            case .ready:
                self.emit(["action": "connected", "peer": id])
                self.receive(id, socket, Data(), false)
            case .failed, .cancelled: self.lost(id, socket)
            default: break
            }
        }
        socket.start(queue: .main)
    }

    private func receive(_ id: String, _ socket: NWConnection, _ buffer: Data, _ done: Bool) {
        socket.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self, weak socket] data, _, end, error in
            guard let self, let socket, self.connections[id] === socket else { return }
            guard !done, error == nil, !end, let data, buffer.count + data.count <= 65536 else {
                self.lost(id, socket)
                return
            }
            let bytes = buffer + data
            if bytes.contains(10) {
                guard let sdp = try? JSONDecoder().decode(String.self, from: bytes), sdp.hasPrefix("v=0") else {
                    self.lost(id, socket)
                    return
                }
                self.emit(["action": "signal", "value": sdp, "peer": id])
                self.receive(id, socket, Data(), true)
            } else {
                self.receive(id, socket, bytes, false)
            }
        }
    }
}