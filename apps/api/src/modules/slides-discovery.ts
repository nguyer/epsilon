import { slidesIce } from "./slides-ice.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const kind = z.enum(["desktop", "tablet", "phone"]);
const id = z.string().uuid();
const message = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("host"),
      value: id,
      kind: kind.optional(),
      title: z.string().trim().min(1).max(201).optional(),
      device: z.string().trim().min(1).max(48).optional(),
    })
    .strict(),
  z.object({ action: z.literal("search") }).strict(),
  z.object({ action: z.literal("join"), value: id }).strict(),
  z.object({ action: z.literal("drop"), peer: id }).strict(),
  z
    .object({
      action: z.literal("signal"),
      peer: id,
      value: z.string().max(32768).startsWith("v=0"),
    })
    .strict(),
]);
type Connection<T> = {
  host: T;
  guest: T;
  offer: boolean;
  answer: boolean;
  timer: ReturnType<typeof setTimeout>;
};

// Only authenticated Slides or Charts sessions reach this directory. Each side may
// exchange one data-channel SDP. No cues, files or presentation state.
export class SlidesDiscovery<T extends object> {
  private hosts = new Map<string, T>();
  private searching = new Set<T>();
  private links = new Map<string, Connection<T>>();
  constructor(
    private send: (client: T, event: unknown) => void,
    private ice = slidesIce(),
  ) {}
  private labels = new Map<
    string,
    {
      device: string;
      username: string;
      title?: string;
      kind?: z.infer<typeof kind>;
    }
  >();
  private directory() {
    return {
      action: "hosts",
      value: [...this.hosts.keys()],
      ...(this.labels.size ? { details: Object.fromEntries(this.labels) } : {}),
    };
  }
  private list() {
    const snapshot = this.directory();
    for (const client of this.searching) this.send(client, snapshot);
  }
  private drop(peer: string) {
    const link = this.links.get(peer);
    if (!link) return;
    clearTimeout(link.timer);
    this.links.delete(peer);
    for (const client of [link.host, link.guest])
      this.send(client, { action: "lost", peer });
  }
  close(client: T) {
    this.searching.delete(client);
    for (const [id, host] of this.hosts)
      if (host === client) {
        this.hosts.delete(id);
        this.labels.delete(id);
        this.list();
      }
    for (const [id, link] of this.links)
      if (link.host === client || link.guest === client) this.drop(id);
  }
  handle(client: T, raw: unknown, username?: string) {
    const msg = message.parse(raw);
    const hosting = [...this.hosts.values()].includes(client);
    if (msg.action === "host" || msg.action === "search") {
      if (
        hosting ||
        this.searching.has(client) ||
        [...this.links.values()].some((l) => l.guest === client)
      )
        throw Error("Already registered");
      if (msg.action === "search") {
        this.searching.add(client);
        this.send(client, this.directory());
        return;
      }
      if (this.hosts.has(msg.value) || this.hosts.size >= 128)
        return this.send(client, { action: "failed" });
      this.hosts.set(msg.value, client);
      if (msg.device && username)
        this.labels.set(msg.value, {
          device: msg.device,
          username,
          ...(msg.title ? { title: msg.title } : {}),
          ...(msg.kind ? { kind: msg.kind } : {}),
        });
      this.send(client, { action: "hosting", value: msg.value });
      this.list();
      return;
    }
    if (msg.action === "join") {
      const host = this.hosts.get(msg.value);
      if (
        !this.searching.delete(client) ||
        !host ||
        [...this.links.values()].filter((l) => l.host === host).length >= 8
      )
        return this.send(client, { action: "failed" });
      const peer = randomUUID();
      const timer = setTimeout(() => this.drop(peer), 20000);
      timer.unref();
      this.links.set(peer, {
        host,
        guest: client,
        offer: false,
        answer: false,
        timer,
      });
      for (const side of [host, client])
        this.send(side, { action: "connected", peer, iceServers: this.ice() });
      return;
    }
    const link = this.links.get(msg.peer);
    if (!link || (client !== link.host && client !== link.guest)) return;
    if (msg.action === "drop") return this.drop(msg.peer);
    const offer = link.host === client;
    if (
      (offer ? link.offer : !link.offer || link.answer) ||
      !/^m=application /m.test(msg.value) ||
      /^m=(?!application )/m.test(msg.value)
    )
      return this.drop(msg.peer);
    if (offer) link.offer = true;
    else {
      link.answer = true;
      clearTimeout(link.timer);
    }
    this.send(offer ? link.guest : link.host, msg);
  }
}
