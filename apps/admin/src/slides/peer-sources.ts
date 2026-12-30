import type { LocalShare } from "./local-share";
import { cachePeerAsset } from "./peer-assets";
import { cachedAsset } from "./assets";
import type { AlbumArt } from "@church/music-model";
import { audioPrefix } from "./session-music";
import { releaseVideoFile } from "../platform/video-files";

// One broker per host service. A reverse request is cache-only, so a device
// waiting for this host can still answer without a circular download.
export class PeerSources {
  private peers: LocalShare[] = [];
  private pending = new Map<string, Promise<Blob | undefined>>();
  private revision = 0;
  private suppliers: LocalShare[] = [];
  private listeners = new Set<() => void>();
  constructor(private user: string) {}
  snapshot = () => this.revision;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  get available() {
    return this.peers.some((p) => p.canSupply);
  }
  connect(peers: LocalShare[]) {
    this.peers = peers;
    const changed = () => {
      const ready = peers.filter((p) => p.canSupply);
      if (
        ready.length === this.suppliers.length &&
        ready.every((p) => this.suppliers.includes(p))
      )
        return;
      this.suppliers = ready;
      this.revision++;
      for (const fn of this.listeners) fn();
    };
    for (const p of peers) p.onOffer = changed;
    changed();
    return () => {
      for (const p of peers) p.onOffer = undefined;
      this.peers = [];
    };
  }
  async request(
    url: string,
    cover?: AlbumArt,
    server?: () => Promise<Blob | undefined>,
  ) {
    const local = await this.lookup(url, false, cover);
    if (local) return local;
    const direct = await server?.().catch(() => undefined);
    return direct ?? this.lookup(url, true, cover);
  }
  lookup(url: string, internet: boolean, cover?: AlbumArt) {
    const key = (internet ? "internet:" : "lan:") + url;
    const active = this.pending.get(key);
    if (active) return active;
    const task = this.find(url, internet, cover).finally(() =>
      this.pending.delete(key),
    );
    this.pending.set(key, task);
    return task;
  }
  private async find(url: string, internet: boolean, cover?: AlbumArt) {
    for (const peer of this.peers) {
      if (!peer.canSupply || peer.internet !== internet) continue;
      const blob = await peer.pull(url).catch(() => undefined);
      if (!blob?.size) continue;
      if (!this.peers.includes(peer) || !peer.canSupply) {
        releaseVideoFile(blob);
        continue;
      }
      if (url.startsWith(audioPrefix)) return blob;
      const saved = await cachePeerAsset(
        this.user,
        url,
        blob,
        peer.collaboration.permissions,
        cover,
      ).catch(() => false);
      if (saved) return blob;
      releaseVideoFile(blob);
      if (!cover) {
        const existing = await cachedAsset(url).catch(() => undefined);
        if (existing) return existing;
      }
    }
  }
}
