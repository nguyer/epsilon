import AppKit
import WebKit

// Exercise the actual bundled UI and WebKit origin with no network or previous web cache.
let app = NSApplication.shared
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
let stalled = CommandLine.arguments.contains("--stalled")
let setup = """
Object.defineProperty(navigator, 'onLine', {value:\(stalled)});
window.fetch=async()=>{
    if (navigator.onLine) return new Promise(()=>{});
    throw new TypeError('Offline');
};
window.failures=[];
addEventListener('error',e=>failures.push(e.message));
addEventListener('unhandledrejection',e=>failures.push(String(e.reason)));
"""
config.userContentController.addUserScript(WKUserScript(source: setup, injectionTime: .atDocumentStart, forMainFrameOnly: true))
final class Storage: NSObject, WKScriptMessageHandlerWithReply {
    var ready = false
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        precondition(origin.protocol == "https" && origin.host == "offline.invalid")
        let command = message.body as! [String: Any]
        if message.name == "epsilonAccountsV1" {
            ready = command["action"] as? String == "identity" && command["name"] as? String == "Test"
            replyHandler(true, nil)
            return
        }
        let prefs = command["store"] as? String == "prefs"
        switch command["action"] as? String {
        case "list": replyHandler(prefs ? ["identity"] : [], nil)
        case "read" where prefs && command["key"] as? String == "identity":
            let data = try! JSONSerialization.data(withJSONObject: [["epsilon.offline.account.v1",
                #"{"id":"test","name":"Test","appAccess":["charts","slides"],"userType":"User"}"#]])
            replyHandler(["size": data.count, "data": data.base64EncodedString()], nil)
        case "read": replyHandler(NSNull(),nil)
        default: replyHandler(true,nil)
        }
    }
}
let storage = Storage()
for name in ["epsilonStorageV1", "epsilonAccountsV1"] {
    config.userContentController.addScriptMessageHandler(storage, contentWorld: .page, name: name)
}
let web = WKWebView(frame: NSRect(x:0,y:0,width:1024,height:768), configuration:config)
let url = URL(string:"https://offline.invalid/")!
let data = try Data(contentsOf: URL(fileURLWithPath:"Epsilon/offline.html"))
let response = URLResponse(url:url,mimeType:"text/html",expectedContentLength:data.count,textEncodingName:"utf-8")
web.loadSimulatedRequest(URLRequest(url:url),response:response,responseData:data)
let deadline = Date().addingTimeInterval(15)
_ = Timer.scheduledTimer(withTimeInterval:0.3,repeats:true) { _ in
    web.evaluateJavaScript("[location.origin,!!document.querySelector('.epsilon-home'),window.failures,document.body?.innerText.slice(0,160)]") { result, error in
        if storage.ready, let state = result as? [Any], state[0] as? String == "https://offline.invalid", state[1] as? Bool == true {
            print("Offline home rendered on the expected origin")
            exit(0)
        }
        if Date() > deadline { print(result as Any,error as Any);exit(1) }
    }
}
DispatchQueue.main.asyncAfter(deadline:.now()+20) {exit(2)}
app.run()
