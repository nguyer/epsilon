import type { Link, Signal, HostDetails } from "./local-link";

function session() {
  try {
    return JSON.parse(sessionStorage.getItem("church.slides.session") ?? "null")
      ?.token as string | undefined;
  } catch {
    return;
  }
}
function socket() {
  return new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") +
      location.host +
      "/api/slides/socket",
  );
}

// One directory with two ways to exchange SDP. Once the peers are connected,
// neither an internet outage nor a signaling socket reset ends a presentation.
export function discovery(native?: Link, open = socket, token = session): Link {
  let emit: (event: Signal) => void = () => {};
  let ws: WebSocket | undefined;
  let job: Signal | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay: ReturnType<typeof setTimeout> | undefined;
  let nativeRetry: ReturnType<typeof setTimeout> | undefined;
  let advertised = false;
  function advertise() {
    if (!native || job?.action !== "host") return;
    const request = job;
    nativeReady = true;
    void native.send(request).catch(() => {
      if (job === request) local({ action: "failed" });
    });
  }
  function onlineAgain() {
    if (!job || joining) return;
    if (!ws) connect();
    if (advertised) {
      clearTimeout(nativeRetry);
      advertise();
    }
  }
  let nativeReady = false,
    registered = false;
  let joining: "server" | "native" | undefined;
  let nearby: string[] = [],
    online: string[] = [];
  let lanNames: HostDetails = {},
    serverNames: HostDetails = {};
  const peers = new Set<string>();
  function hosts() {
    clearTimeout(delay);
    if (job?.action !== "search" || joining) return;
    const list = () => {
      const details = { ...lanNames, ...serverNames };
      emit({
        action: "hosts",
        value: [...new Set([...nearby, ...online])],
        ...(Object.keys(details).length ? { details } : {}),
      });
    };
    // Give Bonjour a head start, including for remembered devices.
    if (nativeReady && online.some((id) => !nearby.includes(id)))
      delay = setTimeout(list, 550);
    else list();
  }
  function stopServer() {
    clearTimeout(retry);
    clearTimeout(delay);
    const old = ws;
    ws = undefined;
    old?.close();
    online = [];
    serverNames = {};
    peers.clear();
  }
  function connect() {
    const key = token();
    if (!job || joining || !key || ws) {
      if (!key && !nativeReady && !advertised && !registered && job)
        emit({ action: "failed" });
      return;
    }
    let active: WebSocket;
    try {
      active = ws = open();
    } catch {
      if (registered) retry = setTimeout(connect, 3500);
      else if (!nativeReady && !advertised) emit({ action: "failed" });
      return;
    }
    active.onopen = () => {
      if (ws !== active || !job) return;
      active.send(
        JSON.stringify({
          type: "subscribe",
          role: "discovery",
          token: key,
          serviceId: null,
        }),
      );
      const { username: _username, ...request } = job;
      active.send(JSON.stringify(request));
    };
    active.onmessage = (e) => {
      if (active !== ws) return;
      const message: Signal = JSON.parse(e.data);
      if (message.action === "hosting") registered = true;
      if (message.action === "hosts") {
        registered = true;
        serverNames = message.details ?? {};
        online = message.value as string[];
        hosts();
        return;
      }
      if (message.action === "error" || message.action === "failed") {
        stopServer();
        if (registered && job?.action === "host")
          retry = setTimeout(connect, 3500);
        else if (
          (!nativeReady && !advertised && !registered) ||
          joining === "server"
        )
          emit({ action: "failed" });
        return;
      }
      if (message.peer) {
        if (message.action === "connected") peers.add(message.peer);
        if (message.action === "lost") peers.delete(message.peer);
        message.peer = "server:" + message.peer;
      }
      emit(message);
    };
    active.onclose = (e) => {
      if (active !== ws) return;
      ws = undefined;
      online = [];
      serverNames = {};
      for (const peer of peers)
        emit({ action: "lost", peer: "server:" + peer });
      peers.clear();
      hosts();
      if (!job) return;
      if (joining === "server") return;
      if (
        e.code === 4401 ||
        e.code === 4400 ||
        (!nativeReady && !registered && !advertised && job.action !== "search")
      ) {
        if (!nativeReady && !advertised && !registered)
          emit({ action: "failed" });
      } else retry = setTimeout(connect, 3500);
    };
    active.onerror = () => active.close();
  }
  function local(event: Signal) {
    if (!job || !nativeReady || joining === "server") return;
    if (event.action === "denied" || event.action === "failed") {
      nativeReady = false;
      nearby = [];
      hosts();
      if (event.action === "failed" && advertised && job.action === "host") {
        clearTimeout(nativeRetry);
        nativeRetry = setTimeout(advertise, 3500);
      } else if ((!ws && !registered) || joining === "native") emit(event);
    } else if (event.action === "hosts") {
      lanNames = event.details ?? {};
      nearby = event.value as string[];
      hosts();
    } else {
      if (event.action === "hosting") advertised = true;
      emit(event);
    }
  }
  return {
    subscribe(listener) {
      emit = listener;
      if (typeof window !== "undefined")
        window.addEventListener("online", onlineAgain);
      const off = native?.subscribe(local);
      return () => {
        if (typeof window !== "undefined")
          window.removeEventListener("online", onlineAgain);
        off?.();
        emit = () => {};
      };
    },
    async send(message) {
      const { action, value, peer } = message;
      if (action === "stop") {
        clearTimeout(nativeRetry);
        advertised = false;
        registered = false;
        job = undefined;
        stopServer();
        nearby = [];
        lanNames = {};
        joining = undefined;
        nativeReady = false;
        return native?.send(message);
      }
      if (action === "host" || action === "search") {
        job = message;
        nativeReady = !!native;
        connect();
        if (native)
          await native.send(message).catch(() => local({ action: "failed" }));
        return;
      }
      if (action === "join") {
        clearTimeout(delay);
        if (nativeReady && nearby.includes(String(value))) {
          joining = "native";
          stopServer();
          return native?.send(message);
        }
        joining = "server";
        if (nativeReady) void native?.send({ action: "stop" }).catch(() => {});
      }
      if (joining === "server" || peer?.startsWith("server:")) {
        if (ws?.readyState === 1)
          ws.send(JSON.stringify({ ...message, peer: peer?.slice(7) }));
        else if (action !== "drop") emit({ action: "lost", peer });
      } else return native?.send(message);
    },
  };
}
