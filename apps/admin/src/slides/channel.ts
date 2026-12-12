import { t as tr, localizeMessage } from "../i18n";
import type {
  Room,
  RecordState,
  OutputState,
  ConfidenceState,
} from "@church/slides-model";
import type { ServicePlan } from "@church/planning-model";
export type SlideEvent =
  | {
      type: "resources";
      serviceId: string;
      resources: import("@church/slides-model").SlideResources;
    }
  | {
      type: "snapshot";
      services: ServicePlan[];
      room: Room | null;
      themes?: import("@church/slides-model").ThemeCatalog;
    }
  | {
      type: "live";
      serviceId: string;
      record: RecordState;
      originClientId?: string;
    }
  | {
      type: "presence";
      serviceId: string;
      peers: Room["peers"];
      audioDevice?: { name: string; clientId: string } | null;
    }
  | {
      type: "confidence";
      serviceId: string;
      revision: number;
      output: ConfidenceState;
      outputs?: Room["outputs"];
    }
  | {
      type: "output";
      serviceId: string;
      revision: number;
      output: OutputState;
      outputs?: Room["outputs"];
      outputThemes?: Room["outputThemes"];
    };
type LiveCue = {
  revision: number;
  automation?: "video" | "exit-loop";
  blank?: boolean;
  itemId?: string;
  slideId?: string;
  itemRevision?: number;
  sourceHash?: string;
};
type Subscription =
  | {
      role: "controller";
      serviceId: string | null;
      token: string;
      clientId: string;
    }
  | { role: "audience" | "confidence"; serviceId: string };
export function applyLive(room: Room | null, record: RecordState): Room | null {
  return room &&
    room.live.key === record.key &&
    record.revision >= room.live.revision
    ? { ...room, live: record }
    : room;
}
export function applySnapshot(
  current: Room | null,
  incoming: Room | null,
): Room | null {
  if (!current || !incoming || current.service.id !== incoming.service.id)
    return incoming;
  if (current.service.revision > incoming.service.revision)
    return applyLive(current, incoming.live);
  const savedAudio = new Map(current.items.map((item) => [item.id, item]));
  return {
    ...incoming,
    live:
      current.live.revision > incoming.live.revision
        ? current.live
        : incoming.live,
    items: incoming.items.map((item) => {
      const previous = savedAudio.get(item.id);
      return previous &&
        (previous.audioRevision ?? 0) > (item.audioRevision ?? 0)
        ? {
            ...item,
            audioActions: previous.audioActions,
            audioRevision: previous.audioRevision,
          }
        : item;
    }),
  };
}
export function openSlidesChannel(
  options: {
    subscription: Subscription;
    event: (event: SlideEvent) => void;
    status: (connected: boolean) => void;
    unreachable?: () => void;
    error: (message: string) => void;
  },
  environment?: {
    url: string;
    socket: (url: string) => WebSocket;
    schedule: (
      callback: () => void,
      ms: number,
    ) => ReturnType<typeof setTimeout>;
    cancel: (timer: ReturnType<typeof setTimeout>) => void;
  },
) {
  const env = environment ?? {
    url: `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/api/slides/socket`,
    socket: (url: string) => new WebSocket(url),
    schedule: (callback, ms) => setTimeout(callback, ms),
    cancel: (timer) => clearTimeout(timer),
  };
  let subscription = options.subscription;
  let subscribed = false;
  let socket: WebSocket | null = null,
    stopped = false,
    ready = false,
    attempt = 0,
    retry: ReturnType<typeof setTimeout> | undefined;
  let latestPresence = { target: tr("Choosing service"), draft: "" },
    latestLive: RecordState | null = null,
    outputRevision = -1;
  let cueId = 0;
  const cues = new Map<
    number,
    {
      timer: ReturnType<typeof setTimeout>;
      resolve: (record: RecordState) => void;
      reject: (error: Error) => void;
    }
  >();
  function clearCues() {
    for (const cue of cues.values()) {
      env.cancel(cue.timer);
      cue.reject(new Error(tr("Slides is disconnected.")));
    }
    cues.clear();
  }
  function sendPresence() {
    if (ready && socket?.readyState === 1 && subscription.role === "controller")
      socket.send(JSON.stringify({ type: "presence", ...latestPresence }));
  }
  function connect() {
    if (stopped) return;
    ready = false;
    subscribed = false;
    latestLive = null;
    outputRevision = -1;
    options.status(false);
    const current = env.socket(env.url);
    socket = current;
    current.onopen = () => {
      if (!stopped && socket === current) {
        current.send(JSON.stringify({ type: "subscribe", ...subscription }));
        subscribed = true;
      }
    };
    current.onmessage = (message) => {
      if (stopped || socket !== current) return;
      try {
        const data = JSON.parse(String(message.data));
        if (data.type === "cue-result") {
          const cue = cues.get(data.requestId);
          if (cue) {
            cues.delete(data.requestId);
            env.cancel(cue.timer);
            if (data.error) cue.reject(new Error(localizeMessage(data.error)));
            else cue.resolve(data.record);
          }
          return;
        }
        if (data.type === "error") {
          options.error(localizeMessage(data.message));
          return;
        }
        if (data.type === "resources") {
          if (
            subscription.role !== "audience" ||
            data.serviceId !== subscription.serviceId
          )
            return;
          options.event(data as SlideEvent);
          return;
        }
        if (data.type === "live") {
          if (data.serviceId !== subscription.serviceId) return;
          if (latestLive && data.record.revision < latestLive.revision) return;
          latestLive = data.record;
        } else if (data.type === "output" || data.type === "confidence") {
          if (
            (data.type === "confidence" &&
              subscription.role !== "confidence") ||
            (data.type === "output" && subscription.role !== "audience")
          )
            return;
          if (
            data.serviceId !== subscription.serviceId ||
            data.revision < outputRevision
          )
            return;
          outputRevision = data.revision;
        } else if (data.type === "snapshot") {
          if (
            data.room?.service.id !== subscription.serviceId &&
            !(data.room === null && subscription.serviceId === null)
          )
            return;
          if (
            data.room &&
            latestLive &&
            latestLive.revision > data.room.live.revision
          )
            data.room = { ...data.room, live: latestLive };
        } else if (
          data.type !== "presence" ||
          data.serviceId !== subscription.serviceId
        )
          return;
        options.event(data as SlideEvent);
        if (
          data.type === "snapshot" ||
          data.type === "output" ||
          data.type === "confidence"
        ) {
          const wasReady = ready;
          ready = true;
          attempt = 0;
          options.status(true);
          if (!wasReady) sendPresence();
        }
      } catch {
        options.error(
          tr("Could not read slides update. Refresh the controller."),
        );
        current.close(4400, "Invalid server update");
      }
    };
    current.onerror = () => {
      if (!stopped && socket === current) {
        options.status(false);
        options.unreachable?.();
      }
    };
    current.onclose = (event) => {
      if (stopped || socket !== current) return;
      ready = false;
      clearCues();
      options.status(false);
      if ([4400, 4401, 4404].includes(event.code)) {
        stopped = true;
        options.error(
          (event.reason ? localizeMessage(event.reason) : "") ||
            tr("Slides connection ended. Sign in again."),
        );
        return;
      }
      options.unreachable?.();
      // Retry only a broken connection. There is no scheduled application refresh.
      retry = env.schedule(
        connect,
        Math.min(10000, 500 * 2 ** Math.min(attempt++, 5)),
      );
    };
  }
  const wake = () => {
    if (!stopped && socket?.readyState === 3) {
      if (retry !== undefined) env.cancel(retry);
      connect();
    }
  };
  if (typeof window !== "undefined") window.addEventListener("online", wake);
  connect();
  return {
    takeLive(cue: LiveCue): Promise<RecordState> {
      const current = socket;
      if (
        !ready ||
        current?.readyState !== 1 ||
        subscription.role !== "controller" ||
        !subscription.serviceId
      )
        return Promise.reject(new Error(tr("Slides is disconnected.")));
      return new Promise((resolve, reject) => {
        const requestId = ++cueId;
        const timer = env.schedule(() => {
          cues.delete(requestId);
          reject(new Error(tr("The slide change was not acknowledged.")));
        }, 8000);
        cues.set(requestId, { timer, resolve, reject });
        current.send(JSON.stringify({ type: "take-live", requestId, cue }));
      });
    },
    audioDevice(active: boolean) {
      if (
        !ready ||
        socket?.readyState !== 1 ||
        subscription.role !== "controller" ||
        !subscription.serviceId
      )
        return;
      socket.send(
        JSON.stringify({
          type: "audio-device",
          serviceId: subscription.serviceId,
          active,
        }),
      );
    },
    selectService(serviceId: string | null) {
      if (
        stopped ||
        subscription.role !== "controller" ||
        subscription.serviceId === serviceId
      )
        return;
      clearCues();
      subscription = { ...subscription, serviceId };
      ready = false;
      latestLive = null;
      outputRevision = -1;
      options.status(false);
      if (subscribed && socket?.readyState === 1)
        socket.send(JSON.stringify({ type: "select-service", serviceId }));
    },
    presence(value: { target: string; draft: string }) {
      if (
        value.target === latestPresence.target &&
        value.draft === latestPresence.draft
      )
        return;
      latestPresence = value;
      sendPresence();
    },
    close() {
      stopped = true;
      clearCues();
      if (retry !== undefined) env.cancel(retry);
      if (typeof window !== "undefined")
        window.removeEventListener("online", wake);
      socket?.close();
    },
  };
}
