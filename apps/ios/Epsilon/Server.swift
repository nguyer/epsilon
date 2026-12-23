import Foundation

struct Server: Equatable {
    let url: URL

    init?(_ address: String) {
        let text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard var parts = URLComponents(string: text.contains("://") ? text : "https://" + text),
              parts.scheme?.lowercased() == "https",
              let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil,
              parts.path.isEmpty || parts.path == "/",
              parts.query == nil, parts.fragment == nil,
              (1...65535).contains(parts.port ?? 443) else { return nil }
        parts.path = "/"
        guard let root = parts.url else { return nil }
        url = root
    }

    func contains(_ other: URL?) -> Bool {
        guard let other else { return false }
        return other.scheme?.lowercased() == "https" &&
            other.host?.lowercased() == url.host?.lowercased() &&
            (other.port ?? 443) == (url.port ?? 443) &&
            other.user == nil && other.password == nil
    }
}
