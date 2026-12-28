import Foundation

let server = Server(" example.org ")!
precondition(server.contains(URL(string: "https://example.org:443/charts")))
precondition(!server.contains(URL(string: "https://example.org:444/charts")))
precondition(!server.contains(URL(string: "https://example.org.evil.test")))
precondition(!server.contains(URL(string: "http://example.org")))
precondition(Server("https://example.org/charts") == nil)
precondition(Server("https://name:password@example.org") == nil)
precondition(Server("http://example.org") == nil)
precondition(Server("https://example.org:3002/") != nil)

for code in [NSURLErrorNotConnectedToInternet, NSURLErrorCannotFindHost, NSURLErrorTimedOut] {
    precondition(server.canRecoverOffline(NSError(domain: NSURLErrorDomain, code: code)))
}
for code in [NSURLErrorCancelled, NSURLErrorServerCertificateUntrusted, NSURLErrorSecureConnectionFailed] {
    precondition(!server.canRecoverOffline(NSError(domain: NSURLErrorDomain, code: code)))
}
precondition(!server.canRecoverOffline(NSError(domain: NSURLErrorDomain, code: NSURLErrorNetworkConnectionLost,
    userInfo: [NSURLErrorFailingURLErrorKey: URL(string: "https://other.example/")!])))

func policy(_ status: Int, url: URL = server.url) -> Server.StartupPolicy {
    server.startupPolicy(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!)
}
precondition(policy(200) == .allow)
for status in [204, 408, 500, 502, 503, 504] { precondition(policy(status) == .offline) }
for status in [401, 403, 404] { precondition(policy(status) == .reject) }
precondition(policy(502, url: URL(string: "https://other.example/")!) == .reject)
