import { fingerprint, trackFingerprint } from "./resource-fingerprint";
import { useEffect } from "react";
import type { LocalShare } from "./local-share";

// Keep files supplied by another device in the paired controller's session.
// Popouts request just their current frame, never the account's stored deck.
function open(service: string, key: string) {
  return new BroadcastChannel("epsilon-screen-assets:" + service + ":" + key);
}
export function useScreenPublisher(
  service: string,
  key: string,
  share?: Pick<LocalShare, "resources">,
) {
  useEffect(() => {
    if (!share || !service || typeof BroadcastChannel === "undefined") return;
    const bus = open(service, key);
    bus.onmessage = ({ data }) => {
      if (typeof data?.url !== "string" || typeof data?.request !== "string")
        return;
      const blob = share.resources.get(data.url);
      if (blob)
        bus.postMessage({
          result: data.request,
          blob,
          digest: fingerprint(blob),
        });
    };
    return () => bus.close();
  }, [service, key, share]);
}
export function screenAssets(service: string) {
  const params = new URLSearchParams(location.hash.slice(1));
  const key = params.get("controls");
  return params.has("shared") &&
    key &&
    /^[0-9a-f]{32}$/.test(key) &&
    typeof BroadcastChannel !== "undefined"
    ? { service, key }
    : undefined;
}
export function loadScreenAssets(
  screen: { service: string; key: string },
  urls: string[],
  receive: (url: string, blob: Blob) => void,
) {
  const bus = open(screen.service, screen.key);
  const pending = new Map(
    urls.map((url) => [crypto.randomUUID() as string, url]),
  );
  function request() {
    for (const [request, url] of pending) bus.postMessage({ request, url });
  }
  const timer = setInterval(request, 750);
  bus.onmessage = ({ data }) => {
    const url = pending.get(data?.result);
    if (!url || !(data.blob instanceof Blob)) return;
    pending.delete(data.result);
    if (typeof data.digest === "string")
      trackFingerprint(data.blob, { digest: data.digest });
    receive(url, data.blob);
    if (!pending.size) clearInterval(timer);
  };
  request();
  return () => {
    clearInterval(timer);
    bus.close();
  };
}
