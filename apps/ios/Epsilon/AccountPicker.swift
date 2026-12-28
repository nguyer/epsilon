import SwiftUI
import WebKit

// This controller only ever loads the bundled picker. The server WebView
// does not receive this port, any saved IDs, or other users' photos.
struct AccountPicker: UIViewRepresentable {
    @ObservedObject var accounts: Accounts
    let loginAddress: String?
    let ready: () -> Void
    let close: (Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.limitsNavigationsToAppBoundDomains = Server.boundHost != nil
        config.userContentController.add(context.coordinator, name: "switcher")
        let page = WKWebView(frame: .zero, configuration: config)
        page.scrollView.bounces = false
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            page.scrollView.topEdgeEffect.isHidden = true
        }
        #endif
        page.navigationDelegate = context.coordinator
        let file = Bundle.main.url(forResource: "switcher", withExtension: "html")!
        page.loadFileURL(file, allowingReadAccessTo: file)
        return page
    }

    func updateUIView(_ page: WKWebView, context: Context) {
        if context.coordinator.waiting && !accounts.busy {
            context.coordinator.waiting = false
            context.coordinator.render(page, error: accounts.failed ? "logout" : nil)
        }
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        let owner: AccountPicker
        var waiting = false
        init(_ owner: AccountPicker) { self.owner = owner }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            decisionHandler(action.request.url?.isFileURL == true ? .allow : .cancel)
        }

        func render(_ page: WKWebView, error: String? = nil) {
            let accounts = owner.accounts
            let rows = accounts.entries.filter { $0.name != "" }.map { entry in
                ["id": entry.id, "address": String(entry.address.dropLast()),
                 "churchName": accounts.churchName(for: entry.address),
                 "name": entry.name ?? "", "photo": entry.photo ?? ""]
            }
            var state: [String: Any] = ["accounts": rows]
            state["current"] = accounts.returnAccount?.id
            state["loginAddress"] = owner.loginAddress
            state["boundHost"] = Server.boundHost
            state["error"] = error
            for key in ["language", "appearance"] {
                state[key] = UserDefaults.standard.string(forKey: "picker." + key)
            }
            page.callAsyncJavaScript("window.updateAccounts(state)", arguments: ["state": state],
                                     in: nil, in: .page, completionHandler: nil)
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, let page = message.webView,
                  let raw = message.body as? String,
                  let body = try? JSONDecoder().decode([String: String].self, from: Data(raw.utf8)),
                  !owner.accounts.busy else { return }
            let value = body["value"] ?? ""
            let accounts = owner.accounts
            switch body["action"] {
            case "ready": render(page)
            case "painted": owner.ready()
            case "back":
                guard let previous = accounts.returnAccount else { return }
                accounts.select(previous)
                owner.close(false)
            case "connect":
                guard let server = Server(value) else { render(page, error: "address"); return }
                accounts.connect(server, submittedAddress: value)
                owner.close(true)
            case "select", "logout":
                guard let entry = accounts.entries.first(where: { $0.id == value }) else { return }
                if body["action"] == "logout" {
                    waiting = true
                    accounts.signOut(entry)
                } else {
                    accounts.select(entry)
                    owner.close(false)
                }
            default: break
            }
        }
    }
}
