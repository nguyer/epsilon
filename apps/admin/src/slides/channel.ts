import type { Room, RecordState, OutputState } from "@church/slides-model";
import type { ServicePlan } from "@church/planning-model";
export type SlideEvent =
  | { type: "snapshot"; services: ServicePlan[]; room: Room | null }
  | { type: "live"; serviceId: string; record: RecordState }
  | { type: "presence"; serviceId: string; peers: Room["peers"] }
  | {
      type: "output";
      serviceId: string;
      revision: number;
      output: OutputState;
    };
type Subscription =
  | {
      role: "controller";
      serviceId: string | null;
      token: string;
      clientId: string;
    }
  | { role: "audience"; serviceId: string };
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
  if (
    current &&
    incoming &&
    current.service.id === incoming.service.id &&
    current.live.revision > incoming.live.revision
  )
    return { ...incoming, live: current.live };
  return incoming;
}
export function openSlidesChannel(
  options: {
    subscription: Subscription;
    event: (event: SlideEvent) => void;
    status: (connected: boolean) => void;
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
  let socket: WebSocket | null = null,
    stopped = false,
    ready = false,
    attempt = 0,
    retry: ReturnType<typeof setTimeout> | undefined;
  let latestPresence = { target: "Choosing service", draft: "" },
    latestLive: RecordState | null = null,
    outputRevision = -1;
  function sendPresence() {
    if (
      ready &&
      socket?.readyState === 1 &&
      options.subscription.role === "controller"
    )
      socket.send(JSON.stringify({ type: "presence", ...latestPresence }));
  }
  function connect() {
    if (stopped) return;
    ready = false;
    latestLive = null;
    outputRevision = -1;
    options.status(false);
    const current = env.socket(env.url);
    socket = current;
    current.onopen = () => {
      if (!stopped && socket === current)
        current.send(
          JSON.stringify({ type: "subscribe", ...options.subscription }),
        );
    };
    current.onmessage = (message) => {
      if (stopped || socket !== current) return;
      try {
        const data = JSON.parse(String(message.data));
        if (data.type === "error") {
          options.error(data.message);
          return;
        }
        if (data.type === "live") {
          if (data.serviceId !== options.subscription.serviceId) return;
          if (latestLive && data.record.revision < latestLive.revision) return;
          latestLive = data.record;
        } else if (data.type === "output") {
          if (
            data.serviceId !== options.subscription.serviceId ||
            data.revision < outputRevision
          )
            return;
          outputRevision = data.revision;
        } else if (data.type === "snapshot") {
          if (
            data.room?.service.id !== options.subscription.serviceId &&
            !(data.room === null && options.subscription.serviceId === null)
          )
            return;
          if (
            data.room &&
            latestLive &&
            latestLive.revision > data.room.live.revision
          )
            data.room = { ...data.room, live: latestLive };
        } else if (data.type !== "presence") return;
        options.event(data as SlideEvent);
        if (data.type === "snapshot" || data.type === "output") {
          const wasReady = ready;
          ready = true;
          attempt = 0;
          options.status(true);
          if (!wasReady) sendPresence();
        }
      } catch {
        options.error("Could not read slides update. Refresh the controller.");
        current.close(4400, "Invalid server update");
      }
    };
    current.onerror = () => {
      if (!stopped && socket === current) options.status(false);
    };
    current.onclose = (event) => {
      if (stopped || socket !== current) return;
      ready = false;
      options.status(false);
      if ([4400, 4401, 4404].includes(event.code)) {
        stopped = true;
        options.error(
          event.reason || "Slides connection ended. Sign in again.",
        );
        return;
      }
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
      if (retry !== undefined) env.cancel(retry);
      if (typeof window !== "undefined")
        window.removeEventListener("online", wake);
      socket?.close();
    },
  };
}
