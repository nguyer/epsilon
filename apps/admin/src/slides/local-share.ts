import {
  parseSupply,
  parseMusic,
  type MusicRoom,
  musicRange,
} from "./session-music";
import { ServiceChannel } from "./service-channel";
import { PresentationClock, localTimeline } from "./presentation-clock";
import { PresentationTransfers } from "./presentation-transfers";
import {
  outputsInput,
  type Room,
  type OutputState,
} from "@church/slides-model";

export type Frame = {
  live: OutputState;
  itemId: string;
  preview: number;
  paused: boolean;
  canPlan?: boolean;
  chartsControl?: boolean;
  timedSongs?: { itemId: string; enabled: boolean }[];
  handoffId?: string;
  manifestId?: string;
};
export type Presentation = { room: Room; frame: Frame };
export type Selection = {
  itemId: string;
  followTrack?: boolean;
  slideId?: string;
  take?: boolean;
};
export function isSelection(value: unknown): value is Selection {
  if (!value || typeof value !== "object") return false;
  const v = value as Selection;
  return (
    typeof v.itemId === "string" &&
    (v.followTrack === undefined || typeof v.followTrack === "boolean") &&
    (v.slideId === undefined || typeof v.slideId === "string") &&
    (v.take === undefined || typeof v.take === "boolean")
  );
}

// Do not publish editor records, peers, audio sources or service planning data.
export function sharedDeck(room: Room): Room {
  const { id, title, revision } = room.service;
  const empty = {
    key: "",
    revision: 0,
    data: null,
    updatedAt: "",
    updatedBy: "",
  };
  return {
    service: {
      id,
      title,
      revision,
      archivedAt: null,
      serviceTypeId: room.service.serviceTypeId,
      serviceTypeName: room.service.serviceTypeName,
      serviceDate: room.service.serviceDate,
      ...(room.service.startsAt != null && { startsAt: room.service.startsAt }),
    },
    outputs: room.outputs,
    outputThemes: room.outputThemes,
    live: empty,
    peers: [],
    items: room.items.map(
      ({
        id,
        title,
        kind,
        style,
        slides,
        sourceHash,
        theme,
        serviceDefaultThemeId,
        arrangementId,
        albumArtVersion,
        audioActions,
        outputThemeOverrides,
      }) => ({
        id,
        title,
        kind,
        style,
        slides,
        sourceHash,
        theme,
        serviceDefaultThemeId,
        outputThemeOverrides,
        arrangementId: albumArtVersion ? arrangementId : null,
        albumArtVersion,
        lines: [],
        warnings: [],
        record: empty,
        audioActions: audioActions && { ...audioActions, playlist: [] },
      }),
    ),
  };
}

const chunk = 16384;
const maxDeck = 32 * 1024 * 1024;
type ReadFile = (url: string) => Promise<Blob | undefined>;
type Request = { url: string; resolve: (blob?: Blob) => void };
type Incoming = {
  size: number;
  type: string;
  received: number;
  parts: ArrayBuffer[];
  blocks: Blob[];
};

// Separate reliable streams alongside the command channel. Limit SCTP backlog so
// even large videos leave room for cues and revisions.
export class LocalShare {
  private deck: RTCDataChannel;
  private files: RTCDataChannel;
  internet = false;
  verified = false;
  compareCache = false;
  transfers: PresentationTransfers;
  private reverse: PresentationTransfers;
  private offerChannel: RTCDataChannel;
  private supply?: ReadFile;
  private offered = false;
  private announced = false;
  bidirectional = false;
  onOffer?: () => void;
  get canSupply() {
    return (
      this.host &&
      this.offered &&
      this.bidirectional &&
      this.verified &&
      this.collaboration.ready &&
      !!this.collaboration.permissions?.slides
    );
  }
  offer(read: ReadFile) {
    if (
      this.host ||
      !this.bidirectional ||
      !this.verified ||
      !this.collaboration.ready ||
      !this.collaboration.permissions?.slides
    )
      return;
    this.supply = read;
    void this.wait(this.offerChannel)
      .then(() => {
        if (!this.closed && !this.announced && this.supply === read) {
          this.offerChannel.send("offer");
          this.announced = true;
        }
      })
      .catch(() => {});
    return () => {
      if (this.supply === read) this.supply = undefined;
    };
  }
  async pull(url: string) {
    if (
      !this.canSupply ||
      (!this.allowed.has(url) &&
        !(this.sourceAudio && musicRange(this.sourceAudio, url)))
    )
      return;
    const result = await this.reverse.request(url);
    return this.canSupply ? result : undefined;
  }
  private closed = false;
  private allowed = new Set<string>();
  sourceAudio?: Map<string, import("@church/music-model").Resource>;
  private previousSources?: typeof this.sourceAudio;
  musicFiles?: Map<string, import("@church/music-model").Resource>;
  private read?: ReadFile;
  private previous?: Room;
  private lastDeck?: string;
  private pendingDeck?: string;
  private pendingFrame?: string;
  private lastFrame?: string;
  private sending = false;
  private fetching = false;
  private requests: Request[] = [];
  private incoming?: Incoming;
  private listener?: (p: Presentation) => void;
  private room?: Room;
  private latest?: Presentation;
  get title() {
    return this.latest?.room.service.title;
  }
  get manifest() {
    return this.latest?.frame.manifestId;
  }
  private raw?: Presentation;
  private clock = new PresentationClock();
  get clockOffset() {
    return this.clock.offset;
  }
  seedClock(hostTime: number) {
    this.clock.offset = Date.now() - hostTime;
  }
  align(sent: number, host: number, received: number) {
    if (!this.closed && this.clock.sample(sent, host, received)) this.deliver();
  }
  private deliver() {
    if (!this.raw) return;
    const { room, frame } = this.raw;
    const offset = this.clock.offset;
    this.latest = {
      room:
        room.service.startsAt == null || !offset
          ? room
          : {
              ...room,
              service: {
                ...room.service,
                startsAt: room.service.startsAt + offset,
              },
            },
      frame: { ...frame, live: localTimeline(frame.live, offset) },
    };
    this.listener?.(this.latest);
  }
  constructor(
    peer: RTCPeerConnection,
    private host: boolean,
    private fail: () => void,
  ) {
    const open = (id: number, name: string) => {
      const channel = peer.createDataChannel(name, {
        negotiated: true,
        id,
        ordered: true,
      });
      channel.binaryType = "arraybuffer";
      channel.onerror = channel.onclose = () => {
        if (!this.closed) this.fail();
      };
      return channel;
    };
    this.deck = open(1, "epsilon-deck");
    this.files = open(2, "epsilon-resources");
    this.collaboration = new ServiceChannel(
      open(3, "epsilon-service"),
      host,
      () => this.active && !this.closed,
    );
    this.transfers = new PresentationTransfers({
      read: async (url) => this.read?.(url),
      allowed: (url) =>
        this.active &&
        !this.closed &&
        (this.allowed.has(url) ||
          !!(
            this.verified &&
            this.musicFiles &&
            musicRange(this.musicFiles, url)
          )),
      send: (data) => {
        if (!this.closed) {
          if (typeof data === "string") this.files.send(data);
          else this.files.send(data);
        }
      },
      wait: () => this.wait(this.files),
      fail: () => this.fail(),
    });
    const reverse = (this.offerChannel = open(4, "epsilon-return-resources"));
    const stopReverse = () => {
      this.offered = false;
      this.reverse.prioritize([]);
      this.reverse.close();
      this.onOffer?.();
    };
    this.reverse = new PresentationTransfers({
      allowed: () =>
        !!this.supply &&
        this.collaboration.ready &&
        !!this.collaboration.permissions?.slides,
      read: async (url) => this.supply?.(url),
      send: (data) => {
        if (typeof data === "string") reverse.send(data);
        else reverse.send(data);
      },
      wait: () => this.wait(reverse),
      fail: stopReverse,
    });
    reverse.onclose = reverse.onerror = stopReverse;
    reverse.onmessage = ({ data }) => {
      if (!this.active || this.closed || !this.verified || !this.bidirectional)
        return;
      if (this.host && data === "offer") {
        this.offered = true;
        this.onOffer?.();
        return;
      }
      const task = this.host
        ? this.reverse.receive(data)
        : this.reverse.serve(data);
      void task.catch(stopReverse);
    };
    let bytes = 0;
    let parts: ArrayBuffer[] = [];
    this.deck.onmessage = ({ data }) => {
      if (this.closed || this.host || !this.active) return;
      try {
        if (
          data instanceof ArrayBuffer &&
          data.byteLength > 0 &&
          data.byteLength <= chunk &&
          (bytes += data.byteLength) <= maxDeck
        ) {
          parts.push(data);
          return;
        }
        if (data !== "end") throw Error();
        const buffer = new Uint8Array(bytes);
        let offset = 0;
        for (const part of parts) {
          buffer.set(new Uint8Array(part), offset);
          offset += part.byteLength;
        }
        bytes = 0;
        parts = [];
        const message = JSON.parse(new TextDecoder().decode(buffer));
        if (message.room) {
          const room: MusicRoom = message.room;
          if (room.music) room.music = parseMusic(room.music);
          if (room.outputs !== undefined)
            room.outputs = outputsInput.parse(room.outputs);
          if (
            typeof room.service?.title !== "string" ||
            !Array.isArray(room.items) ||
            !room.items.every(
              (item) =>
                item?.style &&
                Array.isArray(item.slides) &&
                item.slides.every((s) => typeof s?.text === "string"),
            )
          )
            throw Error();
          this.sourceAudio = this.bidirectional
            ? parseSupply(message.supply)
            : undefined;
          this.room = room;
        } else {
          const frame: Frame = message.frame;
          if (
            !this.room ||
            !frame?.live?.style ||
            !Number.isSafeInteger(frame.preview) ||
            frame.preview < 0
          )
            throw Error();
          this.raw = { room: this.room, frame };
          this.deliver();
        }
      } catch {
        this.fail();
      }
    };
    this.files.onmessage = ({ data }) => {
      if (this.closed || !this.active) return;
      if (this.verified) {
        const work = this.host
          ? this.transfers.serve(data)
          : this.transfers.receive(data);
        void work.catch(() => {
          if (!this.closed) this.fail();
        });
        return;
      }
      if (this.host) {
        if (typeof data !== "string" || data.length > 2048 || this.fetching)
          return this.fail();
        void this.serve(data).catch(this.fail);
      } else {
        try {
          this.receive(data);
        } catch {
          this.fail();
        }
      }
    };
  }
  session?: string;
  hostDeviceKey?: string;
  mirrorOutputs = false;
  // Keep the underlying blobs for the lifetime of the controller session.
  resources = new Map<string, Blob>();
  readonly collaboration: ServiceChannel;
  active = false;
  private lifetime = new AbortController();
  get closedSignal() {
    return this.lifetime.signal;
  }
  close() {
    this.closed = true;
    this.lifetime.abort();
    this.active = false;
    this.collaboration.close();
    this.transfers.close();
    this.reverse.prioritize([]);
    this.reverse.close();
    this.supply = undefined;
    this.onOffer = undefined;
    this.listener = undefined;
    this.requests.splice(0).forEach((r) => r.resolve());
    this.incoming = undefined;
    this.latest = undefined;
    this.raw = undefined;
    this.room = undefined;
  }
  subscribe(listener: (p: Presentation) => void) {
    this.listener = listener;
    if (this.latest) listener(this.latest);
    return () => {
      this.listener = undefined;
    };
  }
  publish(room: Room, frame: Frame, allowed: Set<string>, read: ReadFile) {
    if (!this.host || !this.active || this.closed) return;
    this.allowed = allowed;
    this.read = read;
    if (room !== this.previous || this.previousSources !== this.sourceAudio) {
      this.previousSources = this.sourceAudio;
      this.previous = room;
      const deck = JSON.stringify({
        room,
        supply:
          this.bidirectional &&
          this.collaboration.ready &&
          this.collaboration.permissions?.slides &&
          this.sourceAudio
            ? [...this.sourceAudio.values()].map(({ id, bytes }) => ({
                id,
                bytes,
              }))
            : undefined,
      });
      if (deck !== this.lastDeck) this.pendingDeck = this.lastDeck = deck;
    }
    const serialized = JSON.stringify({ frame });
    if (!this.pendingDeck && this.lastFrame === serialized) return;
    this.lastFrame = this.pendingFrame = serialized;
    if (!this.sending) void this.flush().catch(this.fail);
  }
  private async wait(channel: RTCDataChannel) {
    while (
      !this.closed &&
      (channel.readyState === "connecting" ||
        channel.bufferedAmount > 256 * 1024)
    )
      await new Promise((r) => setTimeout(r, 10));
    if (this.closed || channel.readyState !== "open") throw Error();
  }
  private async flush() {
    this.sending = true;
    while (this.pendingDeck || this.pendingFrame) {
      const bytes = new TextEncoder().encode(
        this.pendingDeck ?? this.pendingFrame!,
      );
      if (bytes.length > maxDeck) throw Error();
      if (this.pendingDeck) this.pendingDeck = undefined;
      else this.pendingFrame = undefined;
      for (let i = 0; i < bytes.length; i += chunk) {
        await this.wait(this.deck);
        this.deck.send(bytes.subarray(i, i + chunk));
      }
      this.deck.send("end");
    }
    this.sending = false;
  }
  private async serve(url: string) {
    this.fetching = true;
    const blob = this.allowed.has(url)
      ? await this.read?.(url).catch(() => undefined)
      : undefined;
    await this.wait(this.files);
    if (!blob?.size || !this.allowed.has(url)) this.files.send("missing");
    else {
      this.files.send(JSON.stringify({ size: blob.size, type: blob.type }));
      for (let i = 0; i < blob.size; i += 1024 * 1024) {
        const bytes = new Uint8Array(
          await blob.slice(i, i + 1024 * 1024).arrayBuffer(),
        );
        for (let j = 0; j < bytes.length; j += chunk) {
          await this.wait(this.files);
          this.files.send(bytes.subarray(j, j + chunk));
        }
      }
    }
    this.fetching = false;
  }
  request(url: string): Promise<Blob | undefined> {
    if (this.host || this.closed || !this.active)
      return Promise.resolve(undefined);
    if (this.verified) return this.transfers.request(url);
    return new Promise((resolve) => {
      this.requests.push({ url, resolve });
      if (this.requests.length === 1) this.next();
    });
  }
  private next() {
    const request = this.requests[0];
    if (request)
      void this.wait(this.files)
        .then(() => this.files.send(request.url))
        .catch(this.fail);
  }
  private receive(data: unknown) {
    if (!this.requests.length) throw Error();
    let blob: Blob | undefined;
    if (this.incoming) {
      const file = this.incoming;
      if (
        !(data instanceof ArrayBuffer) ||
        !data.byteLength ||
        data.byteLength > chunk ||
        (file.received += data.byteLength) > file.size
      )
        throw Error();
      file.parts.push(data);
      // Release JS buffers in batches while receiving long videos.
      if (file.parts.length >= 64 || file.received === file.size)
        file.blocks.push(new Blob(file.parts.splice(0)));
      if (file.received < file.size) return;
      blob = new Blob(file.blocks, { type: file.type });
      this.incoming = undefined;
    } else if (data !== "missing") {
      if (typeof data !== "string" || data.length > 512) throw Error();
      const { size, type } = JSON.parse(data);
      if (!Number.isSafeInteger(size) || size <= 0 || typeof type !== "string")
        throw Error();
      this.incoming = { size, type, parts: [], blocks: [], received: 0 };
      return;
    }
    this.requests.shift()!.resolve(blob);
    this.next();
  }
}
