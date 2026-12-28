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
