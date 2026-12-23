import SwiftUI

@main
struct EpsilonApp: App {
    var body: some Scene {
        WindowGroup { RootView() }
    }
}

struct RootView: View {
    @AppStorage("server") private var address = ""
    @AppStorage("changeServer") private var changeServer = false
    @State private var draft = ""
    @State private var invalid = false

    var body: some View {
        if !changeServer, let server = Server(address) {
            Browser(server: server) { changeServer = true }
                .id(address)
                .ignoresSafeArea(.container)
        } else {
            VStack(alignment: .leading, spacing: 20) {
                Label("εpsilon", systemImage: "book.closed").font(.largeTitle.bold())
                Text("Connect to your church’s εpsilon server.")
                if let host = Server.boundHost {
                    Text(verbatim: host).font(.headline)
                } else {
                    TextField("Server address", text: $draft)
                        .keyboardType(.URL).textInputAutocapitalization(.never)
                        .autocorrectionDisabled().textFieldStyle(.roundedBorder)
                        .onSubmit(connect)
                }
                if invalid {
                    Text("Enter an HTTPS address without a path, such as https://example.org.")
                        .foregroundStyle(.red)
                }
                Button("Connect", action: connect).buttonStyle(.borderedProminent)
                if Server.boundHost == nil {
                    Text("To switch servers later, open Settings → Apps → εpsilon on your iPad.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }.frame(maxWidth: 430).padding(28).onAppear { draft = Server.boundHost ?? address }
        }
    }

    private func connect() {
        guard let server = Server(draft) else { invalid = true; return }
        address = server.url.absoluteString
        invalid = false
        changeServer = false
    }
}

struct Browser: UIViewControllerRepresentable {
    let server: Server
    let change: () -> Void
    func makeUIViewController(context: Context) -> BrowserController {
        BrowserController(server: server, change: change)
    }
    func updateUIViewController(_ controller: BrowserController, context: Context) {}
    static func dismantleUIViewController(_ controller: BrowserController, coordinator: ()) {
        controller.detach()
    }
}
