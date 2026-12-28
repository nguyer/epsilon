import SwiftUI
import WebKit

struct SavedAccount: Identifiable, Codable {
    let address: String
    let profile: UUID?
    var name: String?
    var photo: String?
    var id: String { profile?.uuidString ?? address }
    var store: WKWebsiteDataStore {
        if let profile { return WKWebsiteDataStore(forIdentifier: profile) }
        return .default()
    }
}

@MainActor
final class Accounts: NSObject, ObservableObject, WKNavigationDelegate {
    @Published private(set) var entries: [SavedAccount] = []
    @Published private(set) var current: SavedAccount?
    @Published private(set) var busy = false
    @Published private(set) var sessionID = UUID()
    @Published var failed = false
    private var pendingID: String?
    private(set) var submittedAddress: String?
    private var logoutPage: WKWebView?
    private var target: SavedAccount?
    private let defaults = UserDefaults.standard

    override init() {
        super.init()
        if let data = defaults.data(forKey: "accounts"),
           let saved = try? JSONDecoder().decode([SavedAccount].self, from: data) {
            entries = saved.filter { Server($0.address) != nil }
        }
        current = entries.first { $0.id == defaults.string(forKey: "currentAccount") }
        if current == nil, let server = Server(defaults.string(forKey: "server") ?? "") {
            connect(server)
        }
        if current?.name == "" { current = nil }
    }

    private func save() {
        defaults.set(try? JSONEncoder().encode(entries), forKey: "accounts")
    }

    // A server being tried is displayed, but only a successful login
    // replaces the account that Back (or a cold launch) should restore.
    var returnAccount: SavedAccount? {
        let id = defaults.string(forKey: "currentAccount")
        return entries.first { $0.id == id && $0.name != "" }
    }

    func cancelLogin() {
        pendingID = nil
        submittedAddress = nil
        current = returnAccount
    }

    func select(_ account: SavedAccount) {
        pendingID = nil
        submittedAddress = nil
        current = account
        defaults.set(account.id, forKey: "currentAccount")
        defaults.set(account.address, forKey: "server")
    }

    func connect(_ server: Server, submittedAddress: String? = nil) {
        let additional = submittedAddress != nil
        let address = server.url.absoluteString
        func open(_ account: SavedAccount) {
            if additional {
                self.submittedAddress = submittedAddress
                pendingID = account.id
                current = account
            } else {
                select(account)
            }
        }
        if let existing = entries.first(where: { $0.address == address && (!additional || $0.name == "") }) {
            open(existing)
            return
        }
        // Preserve the legacy store for the first login. Cookies are host-scoped.
        let separate = entries.contains { URL(string: $0.address)?.host == server.url.host }
        let account = SavedAccount(address: address, profile: separate ? UUID() : nil, name: additional ? "" : nil)
        entries.append(account)
        save()
        open(account)
    }

    func churchName(for address: String) -> String {
        defaults.string(forKey: "church:" + address) ?? ""
    }

    func update(_ data: [String: Any], for id: String) {
        guard let i = entries.firstIndex(where: { $0.id == id }) else { return }
        let name = String((data["name"] as? String ?? "").prefix(180))
        if name.isEmpty || entries[i].name != name || data["photo"] != nil {
            let image = data["photo"] as? String ?? ""
            entries[i].photo = !name.isEmpty && image.hasPrefix("data:image/jpeg;base64,") && image.utf8.count < 64000 ? image : nil
        }
        if let church = data["churchName"] as? String {
            defaults.set(String(church.prefix(120)), forKey: "church:" + entries[i].address)
        }
        entries[i].name = name
        if pendingID == id && !name.isEmpty { select(entries[i]) }
        for key in ["language", "appearance"] {
            if let value = data[key] as? String, ["light", "dark", "en", "es"].contains(value) {
                defaults.set(value, forKey: "picker." + key)
            }
        }
        save()
    }

    func signOut(_ account: SavedAccount) {
        guard !busy, let server = Server(account.address) else { return }
        busy = true
        target = account
        let config = WKWebViewConfiguration()
        config.websiteDataStore = account.store
        config.limitsNavigationsToAppBoundDomains = Server.boundHost != nil
        let page = WKWebView(frame: .zero, configuration: config)
        logoutPage = page
        page.navigationDelegate = self
        page.load(URLRequest(url: server.url.appendingPathComponent("api/auth/status")))
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self, weak page] in
            if let page { self?.complete(page, false) }
        }
    }

    func webView(_ page: WKWebView, didFinish navigation: WKNavigation!) {
        guard page === logoutPage, let target, let server = Server(target.address),
              server.contains(page.url) else { complete(page, false); return }
        page.callAsyncJavaScript("""
            if (location.origin !== new URL(address).origin) return false;
            const res = await fetch('/api/auth/logout', { method: 'POST', redirect: 'error' });
            if (!res.ok || !(await res.json()).ok) return false;
            localStorage.removeItem('epsilon.offline.account.v1');
            localStorage.removeItem('epsilon.offline.logoutPending');
            return true;
            """, arguments: ["address": target.address], in: nil, in: .defaultClient) { [weak self, weak page] result in
                guard let page else { return }
                self?.complete(page, (try? result.get()) as? Bool == true)
            }
    }

    private func complete(_ page: WKWebView, _ ok: Bool) {
        guard page === logoutPage else { return }
        page.stopLoading()
        logoutPage = nil
        if ok, let target {
            LocalFiles(target).forget()
            update([:], for: target.id)
            if current?.id == target.id { sessionID = UUID() }
        }
        target = nil
        failed = !ok
        busy = false
    }
}
