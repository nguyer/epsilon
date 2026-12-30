import UIKit
import WebKit
import CoreAudioKit

final class BrowserController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    private lazy var slides = LocalSlides { [weak self] event in
        guard let self, !self.detached, self.server.contains(self.web.url) else { return }
        self.web.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('epsilon-slides-v2', {detail: payload}))",
            arguments: ["payload": event], in: nil, in: .page, completionHandler: nil)
    }
    private let output: (Bool) -> Void
    private let movie = PresentationVideo()
    private let files: LocalFiles
    private let server: Server
    private let accountsHandler = "epsilonAccountsV1"
    private let store: WKWebsiteDataStore
    private let identity: ([String: Any]) -> Void
    private let change: () -> Void
    private let audio = AudioDiagnostics()
    private let audioHandler = "epsilonAudioV1"
    private let midi = PedalInput()
    private let handler = "epsilonMidiV1"
    private var web: WKWebView!
    private var startup: Task<Void, Never>?
    private var fallbackNavigation: WKNavigation?
    private var detached = false

    init(server: Server, account: SavedAccount, identity: @escaping ([String: Any]) -> Void, change: @escaping () -> Void, output: @escaping (Bool) -> Void) {
        self.output = output
        self.store = account.store
        self.files = LocalFiles(account)
        self.identity = identity
        self.server = server
        self.change = change
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        if let hosts = Bundle.main.object(forInfoDictionaryKey: "WKAppBoundDomains") as? [String] {
            config.limitsNavigationsToAppBoundDomains = hosts.contains(server.url.host?.lowercased() ?? "")
        }
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "epsilonSlidesV2")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "epsilonVideoV1")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: handler)
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: audioHandler)
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: accountsHandler)
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "epsilonStorageV1")
        web = WKWebView(frame: .zero, configuration: config)
        web.scrollView.bounces = false
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            web.scrollView.topEdgeEffect.isHidden = true
        }
        #endif
        web.navigationDelegate = self
        web.uiDelegate = self
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsBackForwardNavigationGestures = false
        view = web
        midi.emit = { [weak self] data in
            guard let self, self.server.contains(self.web.url),
                  self.view.window?.windowScene?.activationState == .foregroundActive,
                  self.presentedViewController == nil else { return }
            self.web.callAsyncJavaScript(
                "window.dispatchEvent(new CustomEvent('epsilon-midi-v1', {detail: payload}))",
                arguments: ["payload": data], in: nil, in: .page, completionHandler: nil)
        }
        NotificationCenter.default.addObserver(self, selector: #selector(active),
            name: UIApplication.didBecomeActiveNotification, object: nil)
        start()
    }

    @objc private func active() { midi.refresh(force: true) }
    func detach() {
        detached = true
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "epsilonVideoV1", contentWorld: .page)
        output(false)
        movie.stop()
        slides.stop()
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "epsilonSlidesV2", contentWorld: .page)
        finishStartup()
        NotificationCenter.default.removeObserver(self)
        audio.close()
        midi.stop()
        web?.configuration.userContentController.removeScriptMessageHandler(forName: handler, contentWorld: .page)
        web?.configuration.userContentController.removeScriptMessageHandler(forName: audioHandler, contentWorld: .page)
        web?.configuration.userContentController.removeScriptMessageHandler(forName: accountsHandler, contentWorld: .page)
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "epsilonStorageV1", contentWorld: .page)
        web?.stopLoading()
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, server.contains(web.url),
              origin.protocol == "https", origin.host.lowercased() == server.url.host?.lowercased(),
              (origin.port == 0 ? 443 : origin.port) == (server.url.port ?? 443),
              let body = message.body as? [String: Any] else { replyHandler(nil, "Invalid origin"); return }
        if message.name == "epsilonVideoV1" {
            if body["action"] as? String == "outputScreen", let visible = body["visible"] as? Bool {
                output(visible)
                replyHandler(true, nil)
                return
            }
            replyHandler(movie.handle(body, web:web, files:files), nil)
            return
        }
        if message.name == "epsilonSlidesV2" {
            if body["action"] as? String == "deviceName" {
                replyHandler(UIDevice.current.name, nil)
                return
            }
            if let action = body["action"] as? String, action == "host" || action == "search" {
                web.evaluateJavaScript("location.pathname === '/slides' || location.pathname.startsWith('/slides/')") { [weak self] result, _ in
                    guard let self, !self.detached, self.server.contains(self.web.url), result as? Bool == true else {
                        replyHandler(nil, "Invalid page")
                        return
                    }
                    self.slides.handle(body)
                    replyHandler(true, nil)
                }
                return
            }
            slides.handle(body)
            replyHandler(true, nil)
            return
        }
        if message.name == "epsilonStorageV1" {
            if body["action"] as? String == "network" {
                replyHandler(OfflineSync.shared.network, nil)
                return
            }
            files.execute(body, reply: replyHandler)
            return
        }
        if message.name == accountsHandler {
            switch body["action"] as? String {
            case "open":
                output(false)
                movie.stop()
                slides.stop()
                finishStartup()
                replyHandler(true, nil)
                change()
            case "identity":
                finishStartup()
                identity(body)
                replyHandler(true, nil)
            default: replyHandler(nil, "Unsupported command")
            }
            return
        }
        if message.name == audioHandler {
            audio.command(body, active: view.window?.windowScene?.activationState == .foregroundActive,
                reply: replyHandler)
            return
        }
        guard let token = body["session"] as? String,
              UUID(uuidString: token) != nil else { replyHandler(nil, "Invalid origin or session"); return }
        switch body["action"] as? String {
        case "start":
            guard midi.start(token) else { replyHandler(nil, "MIDI unavailable"); return }
        case "stop":
            if midi.session == token { midi.stop() }
        case "pair" where midi.session == token && presentedViewController == nil:
            let picker = CABTMIDICentralViewController()
            picker.navigationItem.rightBarButtonItem = UIBarButtonItem(
                barButtonSystemItem: .done, target: self, action: #selector(closePicker))
            let nav = UINavigationController(rootViewController: picker)
            nav.modalPresentationStyle = .formSheet
            nav.isModalInPresentation = true
            present(nav, animated: true)
        default: replyHandler(nil, "Unknown command or expired session"); return
        }
        replyHandler(true, nil)
    }

    @objc private func closePicker() {
        dismiss(animated: true) { [weak self] in self?.active() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if action.targetFrame != nil && server.contains(url) {
            decisionHandler(.allow)
        } else if action.targetFrame?.isMainFrame == false && ["blob","about"].contains(url.scheme ?? "") {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated && url.scheme == "https" {
                UIApplication.shared.open(url)
            }
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        output(false)
        movie.stop()
        slides.stop()
        audio.close()
        midi.stop()
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        active()
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error, navigation)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error, navigation)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        output(false)
        movie.stop()
        audio.close()
        midi.stop()
        start()
    }

    // didFinish also fires for an empty document or a proxy error page. The
    // account bridge signals when Epsilon has actually rendered its interface.
    private func start() {
        finishStartup()
        web.load(URLRequest(url: server.url))
        watchStartup(seconds: files.hasSavedIdentity ? 4 : 12)
    }

    private func finishStartup() {
        startup?.cancel()
        startup = nil
        fallbackNavigation = nil
    }

    private func watchStartup(seconds: Int) {
        startup?.cancel()
        startup = Task { @MainActor [weak self] in
            do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
            guard let self, !Task.isCancelled, !self.detached else { return }
            self.recover(URLError(.timedOut))
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard startup != nil, fallbackNavigation == nil, navigationResponse.isForMainFrame,
              let response = navigationResponse.response as? HTTPURLResponse else {
            decisionHandler(.allow)
            return
        }
        switch server.startupPolicy(response) {
        case .allow:
            decisionHandler(.allow)
        case .offline:
            decisionHandler(.cancel)
            recover(URLError(.cannotConnectToHost))
        case .reject:
            decisionHandler(.cancel)
            showFailure(URLError(.badServerResponse))
        }
    }

    private func failed(_ error: Error, _ navigation: WKNavigation?) {
        guard !detached, (error as NSError).code != NSURLErrorCancelled else { return }
        if let fallbackNavigation, navigation !== fallbackNavigation { return }
        if server.canRecoverOffline(error as NSError) {
            recover(error)
        } else {
            showFailure(error)
        }
    }

    private func recover(_ error: Error) {
        guard !detached else { return }
        web.stopLoading()
        // Keep the HTTPS origin and account-specific storage. AuthGate still
        // checks the saved identity, pending sign-out and server session.
        if fallbackNavigation == nil, files.hasSavedIdentity,
           let url = Bundle.main.url(forResource: "offline", withExtension: "html"),
           let data = try? Data(contentsOf: url, options: .mappedIfSafe) {
            let response = URLResponse(url: server.url, mimeType: "text/html",
                                       expectedContentLength: data.count, textEncodingName: "utf-8")
            fallbackNavigation = web.loadSimulatedRequest(URLRequest(url: server.url),
                                                         response: response, responseData: data)
            if fallbackNavigation != nil {
                watchStartup(seconds: 12)
                return
            }
        }
        showFailure(error)
    }

    private func showFailure(_ error: Error) {
        finishStartup()
        guard !detached, presentedViewController == nil else { return }
        let alert = UIAlertController(title: server.url.host, message: error.localizedDescription, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "Retry"), style: .default) { [weak self] _ in
            guard let self else { return }
            self.start()
        })
        alert.addAction(UIAlertAction(title: String(localized: "Change server"), style: .cancel) { [weak self] _ in self?.change() })
        present(alert, animated: true)
    }
}
