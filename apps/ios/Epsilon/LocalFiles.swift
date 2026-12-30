import Foundation
import CryptoKit

final class LocalFiles {
    private static let queue = DispatchQueue(label: "epsilon.storage", qos: .utility)
    private static let chunk = 384 * 1024
    private let root: URL

    init(_ account: SavedAccount) {
        let digest = SHA256.hash(data: Data((account.address + "|" + account.id).utf8))
        let key = digest.map { String(format: "%02x", $0) }.joined()
        root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("offline-v1").appendingPathComponent(key)
    }

    // Restrict playback to opaque asset keys belonging to this account.
    func movie(_ key: String, ext: String) -> URL? {
        guard key.count == 32, valid(key), ["mp4","mov","m4v"].contains(ext) else {return nil}
        let source = root.appendingPathComponent("assets").appendingPathComponent(key)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
        do { try FileManager.default.linkItem(at: source, to: url); return url }
        catch { return nil }
    }

    var hasSavedIdentity: Bool {
        FileManager.default.fileExists(atPath: root.appendingPathComponent("prefs/identity").path)
    }

    func forget() {
        Self.queue.async { try? FileManager.default.removeItem(at: self.root.appendingPathComponent("prefs/identity")) }
    }

    func execute(_ body: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        Self.queue.async {
            do {
                let result = try self.command(body)
                DispatchQueue.main.async { reply(result, nil) }
            } catch {
                DispatchQueue.main.async { reply(nil, "Local storage unavailable") }
            }
        }
    }

    private func valid(_ key: String) -> Bool {
        key == "index" || key == "identity" ||
            ((32...64).contains(key.utf8.count) && key.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) })
    }

    private func command(_ body: [String: Any]) throws -> Any {
        let fm = FileManager.default
        let invalid = CocoaError(.fileReadCorruptFile)
        guard let action = body["action"] as? String, let store = body["store"] as? String,
              ["prefs","audio","services","practice","slides","assets"].contains(store) else { throw invalid }
        var dir = root.appendingPathComponent(store, isDirectory: true)
        if !fm.fileExists(atPath: dir.path) {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
            var flags = URLResourceValues()
            flags.isExcludedFromBackup = true
            try dir.setResourceValues(flags)
        }
        if action == "list" { return try fm.contentsOfDirectory(atPath: dir.path).filter(valid) }
        if action == "available" {
            return try dir.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity ?? 0
        }
        if action == "usage" {
            let files = try fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.fileSizeKey])
            return try files.reduce(0) { try $0 + ($1.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0) }
        }
        guard let key = body["key"] as? String, valid(key) else { throw invalid }
        let file = dir.appendingPathComponent(key)
        let offset = (body["offset"] as? NSNumber)?.uint64Value ?? 0
        switch action {
        case "remove":
            if fm.fileExists(atPath: file.path) { try fm.removeItem(at: file) }
        case "read":
            guard fm.fileExists(atPath: file.path) else { return NSNull() }
            let handle = try FileHandle(forReadingFrom: file)
            defer { try? handle.close() }
            let size = try handle.seekToEnd()
            guard offset <= size else { throw invalid }
            try handle.seek(toOffset: offset)
            let data = try handle.read(upToCount: Self.chunk) ?? Data()
            return ["size": NSNumber(value: size), "data": data.base64EncodedString()] as [String: Any]
        case "write":
            guard let text = body["data"] as? String, text.utf8.count <= Self.chunk * 4 / 3,
                  let bytes = Data(base64Encoded: text), let last = body["last"] as? Bool else { throw invalid }
            let temp = dir.appendingPathComponent("." + key + ".part")
            do {
                if offset == 0 { try bytes.write(to: temp) }
                else {
                    let handle = try FileHandle(forWritingTo: temp)
                    defer { try? handle.close() }
                    guard try handle.seekToEnd() == offset else { throw invalid }
                    try handle.write(contentsOf: bytes)
                }
                if last {
                    guard rename(temp.path, file.path) == 0 else { throw CocoaError(.fileWriteUnknown) }
                }
            } catch {
                try? fm.removeItem(at: temp)
                throw error
            }
        default: throw invalid
        }
        return true
    }
}
