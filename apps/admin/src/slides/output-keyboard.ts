import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { arrowDirection, type Direction } from "./navigation";

import { readOfflineAccount } from "../offline/account";
import { offlinePresentations } from "./offline-presentation";
import { navigateLocalOutput } from "./local-outputs";
import type { Room } from "@church/slides-model";

const keyPattern = /^[0-9a-f]{32}$/;

function controlChannel(serviceId: string, key: string) {
  return new BroadcastChannel(`slides-output-controls:${serviceId}:${key}`);
}

export function outputControlKey() {
  const storageKey = "slides-output-control-key";
  const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  try {
    const saved = sessionStorage.getItem(storageKey);
    if (saved && keyPattern.test(saved)) return saved;
    sessionStorage.setItem(storageKey, key);
  } catch {
    // The controller's in-memory key still works when storage is blocked.
  }
  return key;
}

export function useOutputNavigation(
  serviceId: string,
  key: string,
  navigate: (direction: Direction) => void,
) {
  const handler = useRef(navigate);
  useLayoutEffect(() => {
    handler.current = navigate;
  }, [navigate]);
  useEffect(() => {
    if (!serviceId || typeof BroadcastChannel === "undefined") return;
    const channel = controlChannel(serviceId, key);
    channel.onmessage = ({ data }) => {
      if (data === 1 || data === -1) handler.current(data);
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
      userId = readOfflineAccount(localStorage)?.id;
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
    function keydown(event: KeyboardEvent) {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const typing =
        !!target?.closest("dialog, input, textarea, select, [role=textbox]") ||
        !!target?.isContentEditable;
      const direction = arrowDirection(event, false, typing);
      if (!direction) return;
      if (room && navigateLocalOutput(serviceId, key, room, direction)) {
        event.preventDefault();
        return;
      }
      if (!channel) return;
      event.preventDefault();
      channel.postMessage(direction);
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
      document.removeEventListener("fullscreenchange", focusFullscreen);
      window.removeEventListener("focus", focusFullscreen);
      window.removeEventListener("keydown", keydown, true);
      channel?.close();
    };
  }, [serviceId, host]);
}
