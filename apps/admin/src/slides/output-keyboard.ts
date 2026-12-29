import { appStorage } from "../platform/preferences";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { presentationKey, loopKeys, type PresentationKey } from "./navigation";

import { readOfflineAccount } from "../offline/account";
import { offlinePresentations } from "./offline-presentation";
import { localOutputLooping, navigateLocalOutput } from "./local-outputs";
import type { Room } from "@church/slides-model";

const keyPattern = /^[0-9a-f]{32}$/;

function controlChannel(serviceId: string, key: string) {
  return new BroadcastChannel(`slides-output-controls:${serviceId}:${key}`);
}

export function outputControlKey() {
  const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return key;
}

export function useOutputNavigation(
  serviceId: string,
  key: string,
  navigate: (key: PresentationKey) => void,
) {
  const handler = useRef(navigate);
  useLayoutEffect(() => {
    handler.current = navigate;
  }, [navigate]);
  useEffect(() => {
    if (!serviceId || typeof BroadcastChannel === "undefined") return;
    const channel = controlChannel(serviceId, key);
    channel.onmessage = ({ data }) => {
      if (data === 1 || data === -1 || data === "black" || data === "exit-loop")
        handler.current(data);
    };
    return () => channel.close();
  }, [serviceId, key]);
}

export function useOutputKeyboard(
  serviceId: string,
  host: RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    // Only popouts opened from a controller receive its control key.
    const control = new URLSearchParams(window.location.hash.slice(1)).get(
      "controls",
    );
    if (!control || !keyPattern.test(control)) return;
    const key = control;
    const channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : controlChannel(serviceId, key);
    let room: Room | null = null;
    let userId: string | undefined;
    let mounted = true;
    try {
      userId = readOfflineAccount(appStorage())?.id;
    } catch {
      // Online keyboard relay still works without local storage.
    }
    if (userId)
      void offlinePresentations
        .get(userId, serviceId)
        .then((saved) => {
          if (mounted) room = saved;
        })
        .catch(() => {});
    const keys = loopKeys((command) => {
      if (room && navigateLocalOutput(serviceId, key, room, command)) return;
      channel?.postMessage(command);
    });
    function keydown(event: KeyboardEvent) {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const typing =
        !!target?.closest("dialog, input, textarea, select, [role=textbox]") ||
        !!target?.isContentEditable;
      const command = presentationKey(event, false, typing);
      if (!command) return;
      const localLoop = room ? localOutputLooping(serviceId, key, room) : null;
      if (localLoop !== null) {
        if (command === "exit-loop" && !localLoop) return;
        event.preventDefault();
        keys.handle(command, localLoop);
      } else if (channel) {
        // A focused fullscreen button still receives Enter when the controller has no loop.
        if (command === "exit-loop" && target?.closest("button")) return;
        event.preventDefault();
        channel.postMessage(command);
      }
    }
    function focusFullscreen() {
      const element = host.current;
      if (
        element &&
        document.fullscreenElement === element &&
        !element.contains(document.activeElement)
      )
        element.focus({ preventScroll: true });
    }
    document.addEventListener("fullscreenchange", focusFullscreen);
    window.addEventListener("focus", focusFullscreen);
    window.addEventListener("keydown", keydown, true);
    return () => {
      mounted = false;
      keys.cancel();
      document.removeEventListener("fullscreenchange", focusFullscreen);
      window.removeEventListener("focus", focusFullscreen);
      window.removeEventListener("keydown", keydown, true);
      channel?.close();
    };
  }, [serviceId, host]);
}

type VideoNotice =
  | { type: "audience-ready" | "audience-closed"; screen: string }
  | { type: "video-ended"; screen: string; startedAt: number };

export function useAudienceVideoReporter(serviceId: string) {
  const output = useRef<{ channel: BroadcastChannel; screen: string } | null>(
    null,
  );
  useEffect(() => {
    const key = new URLSearchParams(location.hash.slice(1)).get("controls");
    if (
      !key ||
      !keyPattern.test(key) ||
      typeof BroadcastChannel === "undefined"
    )
      return;
    const channel = controlChannel(serviceId, key);
    const screen = crypto.randomUUID();
    const send = (type: "audience-ready" | "audience-closed") =>
      channel.postMessage({ type, screen } satisfies VideoNotice);
    const open = () => send("audience-ready");
    const close = () => send("audience-closed");
    output.current = { channel, screen };
    open();
    channel.onmessage = ({ data }) => {
      if (data?.type === "find-audience") open();
    };
    window.addEventListener("pageshow", open);
    window.addEventListener("pagehide", close);
    return () => {
      close();
      window.removeEventListener("pageshow", open);
      window.removeEventListener("pagehide", close);
      output.current = null;
      channel.close();
    };
  }, [serviceId]);
  return (startedAt: number) => {
    const audience = output.current;
    audience?.channel.postMessage({
      type: "video-ended",
      screen: audience.screen,
      startedAt,
    } satisfies VideoNotice);
  };
}

export function useAudienceVideoRelay(
  serviceId: string,
  key: string,
  ended: (startedAt: number) => void,
  promoted = false,
) {
  const screens = useRef(new Set<string>());
  const previewFinished = useRef<number | undefined>(undefined);
  const finish = useRef(ended);
  finish.current = ended;
  // The preview may already have reached the final frame while the backup
  // was waiting for the operator. The caller verifies the current cue.
  useEffect(() => {
    if (promoted && previewFinished.current !== undefined)
      finish.current(previewFinished.current);
  }, [promoted]);
  useEffect(() => {
    if (!serviceId || typeof BroadcastChannel === "undefined") return;
    const channel = controlChannel(serviceId, key);
    channel.onmessage = ({ data }: MessageEvent<VideoNotice>) => {
      if (data?.type === "audience-ready") screens.current.add(data.screen);
      if (data?.type === "audience-closed") {
        screens.current.delete(data.screen);
        if (!screens.current.size && previewFinished.current !== undefined)
          finish.current(previewFinished.current);
      }
      if (data?.type === "video-ended" && screens.current.has(data.screen))
        finish.current(data.startedAt);
    };
    channel.postMessage({ type: "find-audience" });
    return () => {
      channel.close();
      screens.current.clear();
      previewFinished.current = undefined;
    };
  }, [serviceId, key]);
  return (startedAt: number) => {
    previewFinished.current = startedAt;
    if (!screens.current.size) finish.current(startedAt);
  };
}
