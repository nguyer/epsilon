import AVFoundation
import UIKit
import WebKit

// A single audience surface per web view. The web layer retains control of
// layout and fades; only decode, presentation timing and sound live here.
@MainActor final class PresentationVideo {
    private var player: AVPlayer?
    private var layer: AVPlayerLayer?
    private var status: NSKeyValueObservation?
    private var ended: NSObjectProtocol?
    private var failure: NSObjectProtocol?
    private var token = ""
    private weak var web: WKWebView?
    private var link: URL?
    private var started = false
    private var seekTicket = 0
    func stop() {
        status = nil
        if let ended { NotificationCenter.default.removeObserver(ended) }
        if let failure { NotificationCenter.default.removeObserver(failure) }
        ended = nil
        failure = nil
        player?.cancelPendingPrerolls()
        player?.pause()
        layer?.removeFromSuperlayer()
        layer = nil
        player = nil
        token = ""
        started = false
        if let link { try? FileManager.default.removeItem(at: link) }
        link = nil
    }

    private func send(_ event: String) {
        web?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('epsilon-video',{detail:{token,event}}))",
            arguments: ["token": token,"event": event], in: nil, in: .page, completionHandler: nil)
    }

    // A video-only output may never have started the multitrack engine.
    // Share its playback category without changing USB routing or deactivating it.
    private func configureAudio(_ player: AVPlayer, muted: Bool) -> Bool {
        if !muted {
            let session = AVAudioSession.sharedInstance()
            do {
                if session.category != .playback || session.mode != .default ||
                    !session.categoryOptions.contains(.mixWithOthers) {
                    try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
                }
                try session.setActive(true)
            } catch {
                player.isMuted = true
                return false
            }
        }
        player.isMuted = muted
        return true
    }

    func handle(_ data: [String:Any], web: WKWebView, files: LocalFiles) -> Bool {
        guard let id = data["token"] as? String, UUID(uuidString:id) != nil,
              let action = data["action"] as? String else { return false }
        if action == "prepare" {
            guard let key = data["key"] as? String, let ext = data["ext"] as? String,
                  let url = files.movie(key, ext: ext) else { return false }
            stop()
            link = url
            token = id
            self.web = web
            let item = AVPlayerItem(url: url)
            let p = AVPlayer(playerItem:item)
            player = p
            guard configureAudio(p, muted: data["muted"] as? Bool ?? true) else {
                stop()
                return false
            }
            p.automaticallyWaitsToMinimizeStalling = false
            p.actionAtItemEnd = .pause
            let surface = AVPlayerLayer(player:p)
            surface.opacity = 0
            surface.videoGravity = .resizeAspect
            web.layer.addSublayer(surface)
            layer = surface
            ended = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object:item, queue:.main) { [weak self] _ in
                Task { @MainActor in if self?.token == id { self?.send("ended") } }
            }
            failure = NotificationCenter.default.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object:item, queue:.main) { [weak self] _ in
                Task { @MainActor in if self?.token == id { self?.send("error") } }
            }
            status = item.observe(\.status, options:[.initial,.new]) { [weak self] item,_ in
                Task { @MainActor in
                    guard let self, self.token == id, let player = self.player else {return}
                    if item.status == .failed { self.send("error"); return }
                    guard item.status == .readyToPlay, !self.started else {return}
                    player.preroll(atRate:1) { [weak self] ok in
                        Task { @MainActor in
                            guard let self, self.token == id, !self.started else {return}
                            self.send(ok ? "ready" : "error")
                        }
                    }
                }
            }
            return true
        }
        guard token == id, let p = player else { return false }
        switch action {
        case "stop": stop()
        case "layout":
            guard let a = data["rect"] as? [Double], a.count == 5,
                  a.allSatisfy({$0.isFinite && abs($0) <= 4}) else {return false}
            let b = web.bounds
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            layer?.frame = CGRect(x:a[0]*b.width,y:a[1]*b.height,width:a[2]*b.width,height:a[3]*b.height)
            layer?.opacity = Float(a[4])
            // Keep the web controller's exit controls visible above the movie.
            if let layer, let r = data["cutout"] as? [Double], r.count == 4,
               r.allSatisfy({ $0.isFinite && abs($0) <= 4 }) {
                let hole = CGRect(x: r[0]*b.width, y: r[1]*b.height, width: r[2]*b.width, height: r[3]*b.height)
                let path = UIBezierPath(rect: layer.bounds)
                if hole.intersects(layer.bounds) { path.append(UIBezierPath(roundedRect: hole.intersection(layer.bounds), cornerRadius: 6)) }
                let mask = CAShapeLayer()
                mask.path = path.cgPath
                mask.fillRule = .evenOdd
                layer.mask = mask
            } else {
                layer?.mask = nil
            }
            CATransaction.commit()
        case "mute":
            guard configureAudio(p, muted: data["muted"] as? Bool ?? true) else { return false }
        case "transport":
            guard started, let seconds = data["seconds"] as? Double,
                  seconds.isFinite, (0...864000).contains(seconds),
                  let at = data["at"] as? Double, at.isFinite,
                  let playing = data["playing"] as? Bool else { return false }
            seekTicket += 1
            let ticket = seekTicket
            p.cancelPendingPrerolls()
            p.currentItem?.cancelPendingSeeks()
            p.pause()
            let position = CMTime(seconds: seconds, preferredTimescale: 60000)
            if playing {
                let delta = min(1, max(0, at / 1000 - Date().timeIntervalSince1970))
                let when = CMTimeAdd(CMClockGetTime(CMClockGetHostTimeClock()),
                                     CMTime(seconds: delta, preferredTimescale: 1_000_000_000))
                let resume = data["resume"] as? Bool == true
                p.setRate(1, time: resume ? .invalid : position, atHostTime: when)
            } else {
                let sequence = data["prepare"] as? Int
                p.seek(to: position, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] ok in
                    Task { @MainActor in
                        guard ok, let sequence, let self, self.token == id,
                              self.seekTicket == ticket, let player = self.player else { return }
                        player.preroll(atRate: 1) { [weak self] ready in
                            Task { @MainActor in
                                guard ready, let self, self.token == id, self.seekTicket == ticket else { return }
                                self.send("seeked:\(sequence)")
                            }
                        }
                    }
                }
            }
        case "start":
            guard !started, p.currentItem?.status == .readyToPlay, let at = data["at"] as? Double else {return false}
            let clock = CMClockGetTime(CMClockGetHostTimeClock())
            let delta = at/1000 - Date().timeIntervalSince1970
            guard delta.isFinite, abs(delta)<5 else {return false}
            let muted = data["muted"] as? Bool ?? true
            if p.isMuted != muted && !configureAudio(p, muted: muted) { return false }
            started = true
            let when = CMTimeAdd(clock,CMTime(seconds:max(0,delta),preferredTimescale:1_000_000_000))
            p.setRate(1,time:CMTime(seconds:max(0,-delta),preferredTimescale:60000),atHostTime:when)
        default: return false
        }
        return true
    }
}
