import Foundation

struct Server: Equatable {
    static let boundHost = (Bundle.main.object(forInfoDictionaryKey: "WKAppBoundDomains") as? [String])?.first
    let url: URL

    init?(_ address: String) {
        let text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard var parts = URLComponents(string: text.contains("://") ? text : "https://" + text),
              parts.scheme?.lowercased() == "https",
              let host = parts.host, !host.isEmpty,
              Self.boundHost == nil || Self.boundHost == host.lowercased(),
              parts.user == nil, parts.password == nil,
              parts.path.isEmpty || parts.path == "/",
              parts.query == nil, parts.fragment == nil,
              (1...65535).contains(parts.port ?? 443) else { return nil }
        parts.host = host.lowercased()
        parts.scheme = "https"
        if parts.port == 443 { parts.port = nil }
        parts.path = "/"
        guard let root = parts.url else { return nil }
        url = root
    }

    enum StartupPolicy { case allow, offline, reject }

    // Only the selected server's main document can trigger offline startup.
    // An explicit access denial must never be treated as an outage.
    func startupPolicy(_ response: HTTPURLResponse) -> StartupPolicy {
        guard contains(response.url) else { return .reject }
        switch response.statusCode {
        case 204, 205, 408, 500...599: return .offline
        case 400...499: return .reject
        default: return .allow
        }
    }

    func canRecoverOffline(_ error: NSError) -> Bool {
        guard error.domain == NSURLErrorDomain else { return false }
        if let url = error.userInfo[NSURLErrorFailingURLErrorKey] as? URL, !contains(url) { return false }
        switch error.code {
        case NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost,
             NSURLErrorTimedOut, NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost,
             NSURLErrorDNSLookupFailed, NSURLErrorDataNotAllowed:
            return true
        default: return false
        }
    }

    func contains(_ other: URL?) -> Bool {
        guard let other else { return false }
        return other.scheme?.lowercased() == "https" &&
            other.host?.lowercased() == url.host?.lowercased() &&
            (other.port ?? 443) == (url.port ?? 443) &&
            other.user == nil && other.password == nil
    }
}
