import { useEffect, useLayoutEffect, useRef } from "react";
import { arrowDirection, type Direction } from "./navigation";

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

export function useOutputKeyboard(serviceId: string) {
  useEffect(() => {
    // Only popouts opened from a controller receive its control key.
    const key = new URLSearchParams(window.location.hash.slice(1)).get(
      "controls",
    );
    if (
      !key ||
      !keyPattern.test(key) ||
      typeof BroadcastChannel === "undefined"
    )
      return;
    const channel = controlChannel(serviceId, key);
    function keydown(event: KeyboardEvent) {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const typing =
        !!target?.closest("dialog, input, textarea, select, [role=textbox]") ||
        !!target?.isContentEditable;
      const direction = arrowDirection(event, false, typing);
      if (!direction) return;
      event.preventDefault();
      channel.postMessage(direction);
    }
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("keydown", keydown);
      channel.close();
    };
  }, [serviceId]);
}
