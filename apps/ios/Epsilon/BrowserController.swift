import UIKit
import WebKit
import CoreAudioKit

final class BrowserController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    private let server: Server
    private let change: () -> Void
    private let midi = PedalInput()
    private let handler = "epsilonMidiV1"
    private var web: WKWebView!

    init(server: Server, change: @escaping () -> Void) {
        self.server = server
        self.change = change
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        if let hosts = Bundle.main.object(forInfoDictionaryKey: "WKAppBoundDomains") as? [String] {
            config.limitsNavigationsToAppBoundDomains = hosts.contains(server.url.host?.lowercased() ?? "")
        }
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: handler)
        web = WKWebView(frame: .zero, configuration: config)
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
        web.load(URLRequest(url: server.url.appendingPathComponent("charts")))
    }

    @objc private func active() { midi.refresh(force: true) }
    func detach() {
        NotificationCenter.default.removeObserver(self)
        midi.stop()
        web?.configuration.userContentController.removeScriptMessageHandler(forName: handler, contentWorld: .page)
        web?.stopLoading()
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, server.contains(web.url),
              origin.protocol == "https", origin.host.lowercased() == server.url.host?.lowercased(),
              (origin.port == 0 ? 443 : origin.port) == (server.url.port ?? 443),
              let body = message.body as? [String: String], let token = body["session"],
              UUID(uuidString: token) != nil else { replyHandler(nil, "Invalid origin or session"); return }
        switch body["action"] {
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
        midi.stop()
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { active() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        midi.stop()
        webView.reload()
    }

    private func failed(_ error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled, presentedViewController == nil else { return }
        let alert = UIAlertController(title: server.url.host, message: error.localizedDescription, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "Retry"), style: .default) { [weak self] _ in
            guard let self else { return }
            self.web.load(URLRequest(url: self.server.url.appendingPathComponent("charts")))
        })
        alert.addAction(UIAlertAction(title: String(localized: "Change server"), style: .cancel) { [weak self] _ in self?.change() })
        present(alert, animated: true)
    }
}
