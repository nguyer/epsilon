import AudioToolbox
import Foundation

// Decoder workers have no URL or filesystem access through the bridge. Each
// callback requests a page from the same range cache as WAV playback.
final class DecoderBank {
    typealias Reply = (Any?, String?) -> Void
    private var files: [String: DecoderFile] = [:]
    private let workers: OperationQueue = {
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 4
        queue.qualityOfService = .userInitiated
        return queue
    }()

    func clear() {
        for file in files.values { file.cancel() }
        files.removeAll()
    }

    func command(_ body: [String: Any], reply: @escaping Reply) {
        guard let id = body["session"] as? String, let op = body["operation"] as? String else {
            reply(nil, "Invalid decoder request"); return
        }
        if op == "supported" { reply(true, nil); return }
        if op == "close" {
            files.removeValue(forKey: id)?.cancel()
            reply(true, nil)
            return
        }
        if op == "open", files.count < 128, files[id] == nil,
           let bytes = body["bytes"] as? Int, bytes > 0, bytes <= 1 << 40 {
            files[id] = DecoderFile(bytes)
        }
        guard let file = files[id] else { reply(nil, "Decoder unavailable"); return }
        file.request(op, body, workers, reply)
    }
}

private final class DecoderFile {
    let length: Int
    private var reply: DecoderBank.Reply?
    private var waiting = 0
    private var cancelled = false
    private let ready = DispatchSemaphore(value: 0)
    private var incoming: Data?
    private var page = Data()
    private var base = 0
    private var previousPage = Data()
    private var previousBase = 0
    private var file: AudioFileID?
    private var decoder: ExtAudioFileRef?
    private var resetOnRepeat = false
    private var frames: Int64 = 0
    private var position: Int64 = 0
    private var stride = 0

    init(_ length: Int) { self.length = length }

    deinit {
        if let decoder { ExtAudioFileDispose(decoder) }
        if let file { AudioFileClose(file) }
    }

    func cancel() {
        cancelled = true
        ready.signal()
        finish(nil)
    }

    private func finish(_ result: Any?) {
        let callback = reply
        reply = nil
        callback?(result, result == nil ? "Cannot decode audio" : nil)
    }

    func request(_ op: String, _ body: [String: Any], _ workers: OperationQueue, _ callback: @escaping DecoderBank.Reply) {
        guard reply == nil, !cancelled else { callback(nil, "Decoder busy"); return }
        if op == "data", waiting > 0, let text = body["data"] as? String,
           text.utf8.count <= 90000, let bytes = Data(base64Encoded: text), bytes.count == waiting {
            waiting = 0
            reply = callback
            incoming = bytes
            ready.signal()
            return
        }
        guard waiting == 0, op == "open" || op == "read" else { callback(nil, "Invalid request"); return }
        reply = callback
        workers.addOperation { [self] in
            let result: Any?
            if op == "open" {
                result = open(body["kind"] as? String == "mp3" ? kAudioFileMP3Type : kAudioFileM4AType)
            } else {
                result = read(body["first"] as? Int ?? -1, body["count"] as? Int ?? 0)
            }
            DispatchQueue.main.async { self.finish(result) }
        }
    }

    private func supply(_ offset: Int, _ size: Int, _ output: UnsafeMutableRawPointer) -> Int {
        guard offset >= 0 else { return -1 }
        let total = min(size, length - offset)
        var copied = 0
        while copied < total {
            let start = offset + copied
            if start < base || start >= base + page.count {
                // Packet searches can bounce across a page boundary during a seek.
                if start >= previousBase && start < previousBase + previousPage.count {
                    swap(&page, &previousPage)
                    swap(&base, &previousBase)
                    continue
                }
                previousPage = page
                previousBase = base
                base = start / 65536 * 65536
                let count = min(65536, length - base)
                DispatchQueue.main.async { [self] in
                    guard !cancelled else { return }
                    waiting = count
                    finish(["start": base, "size": count])
                }
                guard ready.wait(timeout: .now() + 30) == .success, let bytes = incoming else { return -1 }
                page = bytes
                incoming = nil
            }
            let index = start - base
            let n = min(total - copied, page.count - index)
            page.copyBytes(to: output.advanced(by: copied).assumingMemoryBound(to: UInt8.self),
                           from: index..<(index + n))
            copied += n
        }
        return copied
    }

    private func open(_ type: AudioFileTypeID) -> [String: Int]? {
        guard file == nil else { return nil }
        let result = AudioFileOpenWithCallbacks(Unmanaged.passUnretained(self).toOpaque(), {
            context, offset, size, output, actual in
            let source = Unmanaged<DecoderFile>.fromOpaque(context).takeUnretainedValue()
            let n = source.supply(Int(offset), Int(size), output)
            actual.pointee = UInt32(max(0, n))
            return n < 0 ? kAudioFileUnspecifiedError : noErr
        }, nil, { context in
            Int64(Unmanaged<DecoderFile>.fromOpaque(context).takeUnretainedValue().length)
        }, nil, type, &file)
        resetOnRepeat = type == kAudioFileM4AType
        return result == noErr ? configureDecoder() : nil
    }

    private func configureDecoder() -> [String: Int]? {
        guard let file,
              ExtAudioFileWrapAudioFileID(file, false, &decoder) == noErr, let decoder else { return nil }
        var format = AudioStreamBasicDescription()
        var size = UInt32(MemoryLayout.size(ofValue: format))
        guard ExtAudioFileGetProperty(decoder, kExtAudioFileProperty_FileDataFormat, &size, &format) == noErr,
              (8000...192000).contains(format.mSampleRate), (1...2).contains(format.mChannelsPerFrame) else { return nil }
        size = 8
        guard ExtAudioFileGetProperty(decoder, kExtAudioFileProperty_FileLengthFrames, &size, &frames) == noErr,
              frames > 0 else { return nil }
        let channels = format.mChannelsPerFrame
        stride = Int(channels) * 2
        var pcm = AudioStreamBasicDescription(mSampleRate: format.mSampleRate, mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked, mBytesPerPacket: UInt32(stride),
            mFramesPerPacket: 1, mBytesPerFrame: UInt32(stride), mChannelsPerFrame: channels, mBitsPerChannel: 16, mReserved: 0)
        guard ExtAudioFileSetProperty(decoder, kExtAudioFileProperty_ClientDataFormat,
            UInt32(MemoryLayout.size(ofValue: pcm)), &pcm) == noErr else { return nil }
        return ["sampleRate": Int(format.mSampleRate), "channels": Int(channels), "frames": Int(frames)]
    }

    private func read(_ first: Int, _ count: Int) -> String? {
        // Seeking to zero can retain AAC decoder state from the last window.
        // Reset the converter while keeping the open file and its sample table.
        if resetOnRepeat, first == 0, position != 0, let old = decoder {
            ExtAudioFileDispose(old)
            decoder = nil
            guard configureDecoder() != nil else { return nil }
            position = 0
        }
        guard let decoder, first >= 0, (1...384002).contains(count), first <= frames - Int64(count) else { return nil }
        if first != position {
            guard ExtAudioFileSeek(decoder, Int64(first)) == noErr else { return nil }
            position = Int64(first)
        }
        var output = Data(count: count * stride)
        let ok = output.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) -> Bool in
            var written = 0
            while written < count {
                var n = UInt32(count - written)
                let buffer = AudioBuffer(mNumberChannels: UInt32(stride / 2), mDataByteSize: n * UInt32(stride),
                                         mData: bytes.baseAddress!.advanced(by: written * stride))
                var list = AudioBufferList(mNumberBuffers: 1, mBuffers: buffer)
                guard ExtAudioFileRead(decoder, &n, &list) == noErr else { return false }
                if n == 0 { return frames - position <= 4096 }
                written += Int(n)
                position += Int64(n)
            }
            return true
        }
        return ok ? output.base64EncodedString() : nil
    }
}
