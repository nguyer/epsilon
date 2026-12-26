import Foundation

// WebKit can supply integer-valued fields as Swift Int or boxed JS numbers.
// Validate exact integer conversion before crossing the C boundary.
struct StreamCommand {
    let op: Int32
    let voice: Int32
    let args: [Double]

    init?(_ body: [String: Any]) {
        guard let operation = body["op"] as? NSNumber,
              let op = Int32(exactly: operation.doubleValue),
              let identifier = body["voice"] as? NSNumber,
              let voice = Int32(exactly: identifier.doubleValue), voice > 0,
              let values = body["args"] as? [NSNumber], values.count <= 132 else { return nil }
        self.op = op
        self.voice = voice
        args = values.map(\.doubleValue)
    }
}
