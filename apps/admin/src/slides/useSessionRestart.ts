import { clearRestartFiles } from "./restart-files";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { offlineAccountKey } from "../offline/account";
import { appStorage } from "../platform/preferences";
import { openAppRoute, routeId } from "../routes";
import type { Restart } from "./session-restart";
import { readRestart, restartKey, saveRestart } from "./session-restart";
import type { SlidesBridge } from "./LocalControl";
import type { Frame } from "./local-share";
import type { Room } from "@church/slides-model";

export function useSessionStartup(user: string | undefined, path: string) {
  const [candidate] = useState(() => {
    if (
      !user ||
      !(path === "/" || /^\/slides(?:\/services\/[\w-]+)?\/?$/.test(path))
    )
      return;
    const saved = readRestart(appStorage(), user);
    if (
      !saved ||
      (routeId("slides") &&
        saved.service !== routeId("slides") &&
        saved.connection.role === "host")
    )
      return;
    return saved;
  });
  const [pending, setPending] = useState(!!candidate);
  const checked = useRef(false);
  const [restart, setRestart] = useState<Restart>();
  useEffect(() => {
    if (!user || checked.current) return;
    let current = true;
    const finish = (available: boolean) => {
      if (!current) return;
      checked.current = true;
      if (available) {
        const saved = readRestart(appStorage(), user);
        if (!saved) void clearRestartFiles();
        else if (saved.connection.role === "host" && saved.connection.promoted)
          void clearRestartFiles({ user, host: saved.connection.host });
      }
      if (!candidate || !pending) return;
      if (available && candidate.user === user && location.pathname === path) {
        setRestart(candidate);
        if (path === "/") openAppRoute("/slides", "replace");
      }
      setPending(false);
    };
    // Opening another tab must not start a second copy of an active host.
    if (navigator.locks)
      void navigator.locks
        .request(restartKey, { ifAvailable: true }, (lock) => finish(!!lock))
        .catch(() => finish(false));
    else finish(true);
    return () => {
      current = false;
    };
  }, [candidate, pending, path, user]);
  return {
    pending,
    restart: restart?.user === user ? restart : undefined,
    consume: setRestart,
  };
}

export function useSessionJournal(
  user: string,
  bridge: SlidesBridge,
  active: boolean,
  room: Room | null,
  frame: Frame,
  output?: string,
) {
  const latest = useRef(() => {});
  const owner = useRef(false);
  const last = useRef("");
  useLayoutEffect(() => {
    latest.current = () => {
      if (!owner.current || !room) return;
      try {
        if (
          JSON.parse(appStorage().getItem(offlineAccountKey) ?? "null")?.id !==
          user
        )
          return;
      } catch {
        return;
      }
      const saved = Date.now();
      const connection = bridge.snapshot?.(saved);
      if (!connection) return;
      const host = connection.role === "host";
      if (host && frame.paused) return;
      const row: Restart = {
        user,
        service: room.service.id,
        title: room.service.title,
        saved,
        connection,
        ...(host && {
          frame: {
            live: frame.live,
            itemId: frame.itemId,
            preview: frame.preview,
            paused: false,
          },
        }),
        ...(host && connection.promoted && { deck: room }),
      };
      // No server credentials, editable records or pairing secrets in the deck.
      if (saveRestart(appStorage(), row)) last.current = String(saved);
    };
  });
  useEffect(() => {
    if (!active) return;
    let done = false,
      release: (() => void) | undefined;
    const claim = () => {
      if (done) return;
      owner.current = true;
      last.current = String(readRestart(appStorage(), user)?.saved ?? "");
      latest.current();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    if (navigator.locks)
      void navigator.locks
        .request(restartKey, { ifAvailable: true }, (lock) =>
          lock ? claim() : undefined,
        )
        .catch(() => {});
    else void claim();
    const write = () => latest.current();
    const timer = setInterval(write, 20000);
    window.addEventListener("pagehide", write);
    document.addEventListener("visibilitychange", write);
    return () => {
      done = true;
      clearInterval(timer);
      window.removeEventListener("pagehide", write);
      document.removeEventListener("visibilitychange", write);
      if (owner.current) {
        owner.current = false;
        try {
          if (
            last.current &&
            String(readRestart(appStorage(), user)?.saved) === last.current
          )
            appStorage().removeItem(restartKey);
        } catch {}
        last.current = "";
      }
      release?.();
    };
  }, [active, user, bridge]);
  useLayoutEffect(() => {
    latest.current();
  }, [
    room?.service.id,
    room?.service.title,
    frame.live,
    frame.itemId,
    frame.preview,
    frame.paused,
    output,
    active,
    bridge,
  ]);
  return latest;
}
