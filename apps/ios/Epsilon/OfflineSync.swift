import BackgroundTasks
import Network
import UIKit
import WebKit

// Registration must run before launch completes, including a cold background launch.
@MainActor
final class SyncDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        OfflineSync.shared.register()
        return true
    }
}

@MainActor
final class OfflineSync: NSObject, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    static let shared = OfflineSync()
    private let identifier = Bundle.main.bundleIdentifier! + ".prepare"
    private let monitor = NWPathMonitor()
    private var job: BGTask?
    private var browser: WKWebView?
    private var files: LocalFiles?
    private var server: Server?

    var network: String {
        let path = monitor.currentPath
        return path.status == .satisfied && path.usesInterfaceType(.wifi) && !path.usesInterfaceType(.cellular)
            ? "wifi" : "other"
    }

    func register() {
        monitor.start(queue: .main)
        BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) { task in
            MainActor.assumeIsolated { self.run(task) }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(foreground),
                                               name: UIScene.willEnterForegroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(schedule),
                                               name: UIScene.didEnterBackgroundNotification, object: nil)
    }

    @objc private func foreground() { finish(false) }

    @objc private func schedule() {
        let request = BGProcessingTaskRequest(identifier: identifier)
        request.requiresNetworkConnectivity = true
        request.requiresExternalPower = false
        request.earliestBeginDate = Date(timeIntervalSinceNow: 3600)
        do { try BGTaskScheduler.shared.submit(request) }
        catch { NSLog("Epsilon background scheduling unavailable: %@", error.localizedDescription) }
    }

    private func run(_ task: BGTask) {
        schedule()
        guard job == nil, UIApplication.shared.applicationState == .background,
              let data = UserDefaults.standard.data(forKey: "accounts"),
              let accounts = try? JSONDecoder().decode([SavedAccount].self, from: data),
              let account = accounts.first(where: { $0.id == UserDefaults.standard.string(forKey: "currentAccount") }),
              account.name?.isEmpty == false, let origin = Server(account.address),
              let url = URL(string: "#epsilon-background-v1", relativeTo: origin.url)?.absoluteURL else {
            task.setTaskCompleted(success: true)
            return
        }
        job = task
        server = origin
        files = LocalFiles(account)
        task.expirationHandler = { [weak self, weak task] in
            DispatchQueue.main.async {
                guard let task, self?.job === task else { return }
                self?.finish(false)
            }
        }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = account.store
        config.preferences.inactiveSchedulingPolicy = .none
        config.limitsNavigationsToAppBoundDomains = Server.boundHost != nil
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "epsilonStorageV1")
        let view = WKWebView(frame: .zero, configuration: config)
        browser = view
        view.navigationDelegate = self
        view.load(URLRequest(url: url))
    }

    private func finish(_ success: Bool) {
        guard let task = job else { return }
        job = nil
        task.expirationHandler = nil
        browser?.navigationDelegate = nil
        browser?.configuration.userContentController.removeScriptMessageHandler(forName: "epsilonStorageV1", contentWorld: .page)
        browser?.stopLoading()
        browser = nil
        files = nil
        server = nil
        task.setTaskCompleted(success: success)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard let view = browser, message.webView === view, let server, let files,
              message.frameInfo.isMainFrame, server.contains(view.url), origin.protocol == "https",
              origin.host.lowercased() == server.url.host?.lowercased(),
              (origin.port == 0 ? 443 : origin.port) == (server.url.port ?? 443),
              let body = message.body as? [String: Any] else { replyHandler(nil, "Invalid origin"); return }
        switch body["action"] as? String {
        case "background", "network":
            replyHandler(network, nil)
        case "finish":
            replyHandler(true, nil)
            finish(body["data"] as? String == "ok")
        default:
            files.execute(body, reply: replyHandler)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        guard webView === browser, server?.contains(url) == true, url?.path == "/",
              action.targetFrame?.isMainFrame == true else { decisionHandler(.cancel); return }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === browser { finish(false) }
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if webView === browser { finish(false) }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === browser { finish(false) }
    }
}
