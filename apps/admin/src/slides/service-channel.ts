import { z } from "zod";
import { musicalKeyInput } from "@church/music-model";
const id = z.string().min(1).max(256);
const change = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("order"), ids: z.array(id).max(200) }),
  z.object({
    kind: z.literal("song"),
    item: id,
    song: id,
    arrangement: id,
    key: musicalKeyInput.nullable(),
  }),
  z.object({
    kind: z.literal("lyrics"),
    arrangement: id,
    chart: z.string().max(100000),
    key: musicalKeyInput,
  }),
  z.object({ kind: z.literal("assignment"), slot: id, user: id.nullable() }),
]);
const packet = z.object({ service: id, change, base: change.optional() });
const activity = z.object({
  area: z.enum(["songs", "plans", "slides"]),
  id: id.optional(),
});
const presence = z.object({
  service: id,
  editors: z.array(activity.extend({ name: z.string().max(260) })).max(64),
});
export type Activity = z.infer<typeof activity>;
export type Editors = z.infer<typeof presence>["editors"];
export type Change = z.infer<typeof change>;
export type Update = z.infer<typeof packet>;
export type Permissions = {
  expires: number;
  plans: boolean;
  songs: boolean;
  slides?: boolean;
};
export const area = (c: Change) => (c.kind === "lyrics" ? "songs" : "plans");
export const changeKey = (c: Change) =>
  c.kind +
  ":" +
  (c.kind === "lyrics"
    ? c.arrangement
    : c.kind === "song"
      ? c.item
      : c.kind === "assignment"
        ? c.slot
        : "");

// The DTLS peer has proved possession of the device key in its server credential.
// No session cookies or API credentials travel over the local link.
export class ServiceChannel extends EventTarget {
  permissions?: Permissions;
  supportsPresence = false;
  supportsEditing = false;
  get editable() {
    return this.ready && this.supportsEditing && !!this.permissions?.slides;
  }
  // The local controller and relayed controllers may request the same mixer.
  private mixers = new Set<object>();
  requestMixer(subscriber: object, expanded: boolean) {
    if (expanded) this.mixers.add(subscriber);
    else this.mixers.delete(subscriber);
    this.sendAudio(JSON.stringify({ mixer: this.mixers.size > 0 }));
  }
  sendAudio(payload: string) {
    if (
      !this.editable ||
      this.wire.readyState !== "open" ||
      this.wire.bufferedAmount > 131072 ||
      payload.length > 60000
    )
      return false;
    try {
      this.wire.send("audio:" + payload);
      return true;
    } catch {
      return false;
    }
  }
  sendEdit(message: unknown) {
    return (
      this.editable &&
      this.wire.readyState === "open" &&
      this.sendPacket(message, "edit")
    );
  }
  editors?: z.infer<typeof presence>;
  private lastPresence = "";
  presence(service: string, editors: Editors) {
    if (
      !this.supportsPresence ||
      !this.ready ||
      this.wire.readyState !== "open"
    )
      return;
    const next =
      "presence:" + JSON.stringify({ service, editors: editors.slice(0, 64) });
    if (next === this.lastPresence) return;
    try {
      this.wire.send(next);
      this.lastPresence = next;
    } catch {
      this.close();
    }
  }
  scope?: { service: string; arrangements: string[] };
  private offered = "";
  announce(service: string, arrangements: string[]) {
    if (!this.host || !this.ready || !this.permissions?.songs) return;
    const scope = JSON.stringify({ service, arrangements });
    if (scope === this.offered) return;
    if (this.wire.readyState !== "open") {
      this.wire.onopen = () => this.announce(service, arrangements);
      return;
    }
    try {
      this.wire.send(scope);
      this.offered = scope;
    } catch {
      this.close();
    }
  }
  // The host can send its latest edits before the initial deck has arrived.
  private early = new Map<string, Update>();
  private listener?: (message: Update) => void;
  subscribe(fn: (message: Update) => void) {
    this.listener = fn;
    for (const message of this.early.values()) fn(message);
    this.early.clear();
    return () => {
      if (this.listener === fn) this.listener = undefined;
    };
  }
  private ended = false;
  private chunks: Uint8Array[] = [];
  private size = 0;
  constructor(
    private wire: RTCDataChannel,
    private host: boolean,
    private active: () => boolean,
  ) {
    super();
    wire.onclose = wire.onerror = () => this.close();
    wire.onmessage = ({ data }) => {
      if (!this.ready) return;
      if (typeof data === "string" && data.startsWith("audio:")) {
        if (this.editable && data.length < 65536) {
          try {
            this.dispatchEvent(
              new CustomEvent("audio", { detail: JSON.parse(data.slice(6)) }),
            );
          } catch {
            /* Ignore invalid playback messages. */
          }
        }
        return;
      }
      if (typeof data === "string" && data.startsWith("presence:")) {
        if (!this.supportsPresence || data.length > 65536) return;
        try {
          const v = presence.parse(JSON.parse(data.slice(9)));
          if (this.host)
            v.editors = v.editors
              .slice(0, 1)
              .filter((e) => e.area === "slides" || this.permissions?.[e.area]);
          this.editors = v;
          this.dispatchEvent(new Event("presence"));
        } catch {
          /* Ignore malformed activity without interrupting the show. */
        }
        return;
      }
      if (
        !this.host &&
        typeof data === "string" &&
        data !== "end" &&
        data !== "edit" &&
        data.length <= 65536
      ) {
        try {
          this.scope = z
            .object({ service: id, arrangements: z.array(id).max(200) })
            .parse(JSON.parse(data));
          this.dispatchEvent(new Event("scope"));
        } catch {
          this.close();
        }
        return;
      }
      if (data instanceof ArrayBuffer && data.byteLength > 0) {
        this.size += data.byteLength;
        if (this.size > 1280 * 1024 || this.chunks.length >= 96)
          return this.close();
        this.chunks.push(new Uint8Array(data));
        return;
      }
      const bytes = new Uint8Array(this.size);
      let offset = 0;
      for (const chunk of this.chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      this.reset();
      if (data === "edit" && this.editable) {
        try {
          this.dispatchEvent(
            new CustomEvent("edit", {
              detail: JSON.parse(new TextDecoder().decode(bytes)),
            }),
          );
        } catch {
          /* Ignore invalid editor packets. */
        }
        return;
      }
      if (data !== "end") return;
      try {
        const update = packet.parse(
          JSON.parse(new TextDecoder().decode(bytes)),
        );
        if (!this.host || this.permissions?.[area(update.change)]) {
          if (this.listener) this.listener(update);
          else if (this.early.size < 200)
            this.early.set(changeKey(update.change), update);
        }
      } catch {
        this.close();
      }
    };
  }
  private reset() {
    this.chunks = [];
    this.size = 0;
  }
  get ready() {
    return (
      !!this.permissions &&
      this.permissions.expires > Date.now() &&
      !this.ended &&
      this.active()
    );
  }
  send(update: Update) {
    if (
      !this.ready ||
      (this.host && !this.permissions?.[area(update.change)]) ||
      this.wire.readyState !== "open"
    )
      return;
    this.sendPacket(update, "end");
  }
  private sendPacket(update: unknown, terminator: string) {
    const bytes = new TextEncoder().encode(JSON.stringify(update));
    if (
      bytes.length > 1280 * 1024 ||
      this.wire.bufferedAmount > 8 * 1024 * 1024
    )
      return;
    try {
      for (let n = 0; n < bytes.length; n += 16384)
        this.wire.send(bytes.subarray(n, n + 16384));
      this.wire.send(terminator);
      return true;
    } catch {
      this.close();
    }
  }
  close() {
    this.ended = true;
    this.early.clear();
    this.listener = undefined;
    this.reset();
  }
}
