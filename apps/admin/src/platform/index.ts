import { discovery } from "../slides/discovery";
import { localSlides, type Link, type Signal } from "../slides/local-link";
export type AccountCommand =
  | { action: "open" }
  | {
      action: "identity";
      name: string | null;
      churchName?: string;
      photo?: string | null;
      language?: string;
      appearance?: string;
    };
type AccountsBridge = {
  postMessage(command: AccountCommand): Promise<unknown>;
};
export type MidiCommand = {
  action: "start" | "stop" | "pair";
  session: string;
};
export type MidiBridge = {
  postMessage(message: MidiCommand): Promise<unknown>;
};
export type DecodeCommand = {
  action: "decode";
  session: string;
} & (
  | { operation: "supported" | "close" }
  | { operation: "open"; bytes: number; kind: "mp3" | "m4a" }
  | { operation: "read"; first: number; count: number }
  | { operation: "data"; data: string }
);
export type AudioCommand =
  | DecodeCommand
  | {
      action: "stream";
      op: number;
      voice: number;
      args: number[];
      device?: number;
      rate?: number;
      outputs?: number;
      pcm?: string;
    }
  | { action: "list" | "stop" }
  | {
      action: "mix";
      device: string;
      rate: number;
      session: string;
      start: boolean;
      inputs: number;
      first: number;
      width: number;
      gain: number;
      pcm: string;
    }
  | { action: "preview"; device: string; session: string }
  | { action: "test"; device: string; channel: number };
export type AudioBridge = {
  postMessage(message: AudioCommand): Promise<unknown>;
};
export type StorageCommand = {
  action:
    | "read"
    | "write"
    | "list"
    | "usage"
    | "available"
    | "remove"
    | "background"
    | "finish"
    | "network";
  store: string;
  key?: string;
  offset?: number;
  data?: string;
  last?: boolean;
};
export type StorageBridge = {
  postMessage(command: StorageCommand): Promise<unknown>;
};
type AndroidEndpoint = EventTarget & { postMessage(message: string): void };
export type VideoBridge = {
  postMessage(message: Record<string, unknown>): Promise<boolean>;
};
type Host = Window & {
  epsilonDesktop?: {
    video?: VideoBridge;
    storage: StorageBridge;
    accounts: AccountsBridge;
    slidesV2?: Link;
  };
  epsilonSlidesV2?: AndroidEndpoint;
  webkit?: {
    messageHandlers?: {
      epsilonSlidesV2?: { postMessage: (message: Signal) => Promise<unknown> };
      epsilonStorageV1?: StorageBridge;
      epsilonAccountsV1?: AccountsBridge;
      epsilonMidiV1?: MidiBridge;
      epsilonAudioV1?: AudioBridge;
      epsilonVideoV1?: VideoBridge;
    };
  };
  epsilonStorageV1?: AndroidEndpoint;
  epsilonAccountsV1?: AndroidEndpoint;
  epsilonMidiV1?: AndroidEndpoint;
  epsilonAudioV1?: AndroidEndpoint;
  epsilonVideoV1?: AndroidEndpoint;
};

// Both hosts implement the same request and event contract. WebKit replies
// directly, while Android multiplexes replies and MIDI events on one port.
function androidBridge<T extends { action: string }>(
  port: AndroidEndpoint,
  target?: EventTarget,
  eventName = "epsilon-midi-v1",
) {
  const pending = new Map<string, (error?: string, value?: unknown) => void>();
  port.addEventListener("message", (event) => {
    let data;
    try {
      data = JSON.parse((event as MessageEvent).data);
    } catch {
      return;
    }
    if (!data || typeof data !== "object") return;
    if (typeof data.reply === "string")
      pending.get(data.reply)?.(data.error, data.value);
    else target?.dispatchEvent(new CustomEvent(eventName, { detail: data }));
  });
  return {
    postMessage(command: T) {
      return new Promise<unknown>((resolve, reject) => {
        const id = crypto.randomUUID();
        const done = (error?: string, value?: unknown) => {
          clearTimeout(timer);
          pending.delete(id);
          if (error) reject(new Error(error));
          else resolve(value);
        };
        const timer = setTimeout(
          () => done("Native request timed out"),
          "store" in command
            ? 30000
            : command.action === "preview"
              ? 8000
              : 5000,
        );
        pending.set(id, done);
        try {
          port.postMessage(JSON.stringify({ ...command, id }));
        } catch {
          done("Bridge unavailable");
        }
      });
    },
  };
}

export function detectPlatform(host?: Host) {
  const main = host && host.top === host ? host : undefined;
  const apple = main?.webkit?.messageHandlers?.epsilonSlidesV2;
  const port = main?.epsilonSlidesV2;
  const link: Link | undefined =
    main?.epsilonDesktop?.slidesV2 ??
    (main && (apple || port)
      ? {
          async send(message) {
            if (apple) return apple.postMessage(message);
            port!.postMessage(JSON.stringify(message));
          },
          subscribe(callback) {
            if (port) {
              const receive = (event: Event) =>
                callback(JSON.parse((event as MessageEvent).data));
              port.addEventListener("message", receive);
              return () => port.removeEventListener("message", receive);
            }
            const receive = (event: Event) =>
              callback((event as CustomEvent).detail);
            main.addEventListener("epsilon-slides-v2", receive);
            return () => main.removeEventListener("epsilon-slides-v2", receive);
          },
        }
      : undefined);
  let deviceName = "";
  let nativeKind: "phone" | "tablet" | undefined;
  if (link) {
    const receive = (value: unknown) => {
      if (typeof value === "string") deviceName = value.trim().slice(0, 48);
    };
    // Android replies by event, Electron and iOS return the name directly.
    if (port) {
      const off = link.subscribe((event) => {
        if (event.action === "deviceName") {
          receive(event.value);
          if (event.kind === "tablet" || event.kind === "phone")
            nativeKind = event.kind;
          off();
        }
      });
      setTimeout(off, 3000);
    }
    void link
      .send({ action: "deviceName" })
      .then(receive)
      .catch(() => {});
  }
  const ios = main?.webkit?.messageHandlers?.epsilonMidiV1;
  const android = main?.epsilonMidiV1;
  const midi =
    ios ??
    (android && main ? androidBridge<MidiCommand>(android, main) : undefined);
  const androidVideo = main?.epsilonVideoV1
    ? androidBridge<{ action: string }>(
        main.epsilonVideoV1,
        main,
        "epsilon-video",
      )
    : undefined;
  const video: VideoBridge | undefined =
    main?.epsilonDesktop?.video ??
    main?.webkit?.messageHandlers?.epsilonVideoV1 ??
    (androidVideo
      ? {
          async postMessage(command) {
            if (typeof command.action !== "string") return false;
            return (
              (await androidVideo.postMessage({
                ...command,
                action: command.action,
              })) === true
            );
          },
        }
      : undefined);
  const iosAudio = main?.webkit?.messageHandlers?.epsilonAudioV1;
  const audio: AudioBridge | undefined =
    iosAudio ??
    (main?.epsilonAudioV1
      ? androidBridge<AudioCommand>(main.epsilonAudioV1)
      : undefined);
  const iosAccounts = main?.webkit?.messageHandlers?.epsilonAccountsV1;
  const accounts: AccountsBridge | undefined =
    main?.epsilonDesktop?.accounts ??
    iosAccounts ??
    (main?.epsilonAccountsV1
      ? androidBridge<AccountCommand>(main.epsilonAccountsV1)
      : undefined);
  return {
    storage:
      main?.epsilonDesktop?.storage ??
      main?.webkit?.messageHandlers?.epsilonStorageV1 ??
      (main?.epsilonStorageV1
        ? androidBridge<StorageCommand>(main.epsilonStorageV1)
        : undefined),
    accounts,
    deviceName: () => deviceName,
    nativeKind: () => nativeKind,
    localSlides:
      link ||
      (main &&
        typeof RTCPeerConnection !== "undefined" &&
        globalThis.crypto?.subtle)
        ? localSlides(discovery(link))
        : undefined,
    audio,
    video,
    host: main?.epsilonDesktop
      ? "desktop"
      : ios || iosAudio || iosAccounts
        ? "ios"
        : android || audio || accounts || androidVideo
          ? "android"
          : "web",
    capabilities: {
      nativeMidi: !!midi,
      audioDiagnostics: !!audio,
      webMidi: !!main?.navigator.requestMIDIAccess,
    },
    midi,
  } as const;
}
export const platform = detectPlatform(
  typeof window === "undefined" ? undefined : window,
);
