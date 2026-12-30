import SwiftUI

@main
struct EpsilonApp: App {
    @UIApplicationDelegateAdaptor(SyncDelegate.self) private var syncDelegate
    var body: some Scene {
        WindowGroup { RootView() }
    }
}

struct RootView: View {
    @StateObject private var accounts = Accounts()
    @AppStorage("changeServer") private var changeServer = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var position: CGFloat = 1
    @State private var loginAddress: String?
    @State private var closing = false
    @State private var outputSession: UUID?
    private var presenting: Bool { !changeServer && accounts.current != nil && outputSession == accounts.sessionID }

    private var motion: Animation? {
        reduceMotion ? nil : .timingCurve(0.16, 1, 0.3, 1, duration: 0.26)
    }

    private func show() {
        guard !changeServer else { return }
        let fromLogin = accounts.entries.first(where: { $0.id == accounts.current?.id })?.name == ""
        position = fromLogin ? -1 : 1
        if fromLogin {
            loginAddress = accounts.submittedAddress ?? accounts.current?.address
            accounts.cancelLogin()
        } else {
            loginAddress = nil
        }
        changeServer = true
    }

    private func close(forward: Bool) {
        guard !closing else { return }
        closing = true
        withAnimation(motion) {
            position = forward ? -1 : 1
        } completion: {
            changeServer = false
            closing = false
        }
    }

    var body: some View {
        GeometryReader { frame in
            ZStack {
                if let account = accounts.current, let server = Server(account.address) {
                    let session = accounts.sessionID
                    Browser(server: server, account: account, identity: { data in
                        accounts.update(data, for: account.id)
                    }, change: show, output: { visible in
                        if visible { outputSession = session }
                        else if outputSession == session { outputSession = nil }
                    })
                        .id(account.id + accounts.sessionID.uuidString)
                        // Keep toolbars below the status bar. The web playback bar handles the bottom inset.
                        .ignoresSafeArea(.container, edges: presenting ? .all : .bottom)
                        .allowsHitTesting(!changeServer)
                        .accessibilityHidden(changeServer)
                }
                if changeServer || accounts.current == nil {
                    AccountPicker(accounts: accounts, loginAddress: loginAddress, ready: {
                        withAnimation(motion) { position = 0 }
                    }, close: close)
                        .offset(x: position * frame.size.width)
                        .allowsHitTesting(!closing)
                        .onAppear { changeServer = true }
                }
            }
        }
        .statusBarHidden(presenting)
        .persistentSystemOverlays(presenting ? .hidden : .automatic)
    }
}

struct Browser: UIViewControllerRepresentable {
    let server: Server
    let account: SavedAccount
    let identity: ([String: Any]) -> Void
    let change: () -> Void
    let output: (Bool) -> Void
    func makeUIViewController(context: Context) -> BrowserController {
        BrowserController(server: server, account: account, identity: identity, change: change, output: output)
    }
    func updateUIViewController(_ controller: BrowserController, context: Context) {}
    static func dismantleUIViewController(_ controller: BrowserController, coordinator: ()) {
        controller.detach()
    }
}
