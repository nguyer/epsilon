import { releaseVideoFile, videoKey } from "../platform/video-files";
import { fingerprint } from "./resource-fingerprint";

// Keep only completed, disk-backed peer transfers in this window. Library
// assets are borrowed and never owned or removed by the reconnect cache.
const owners = new WeakMap<Blob, string>();
const idle = new Map<
  string,
  { blob: Blob; expires: number; timer: ReturnType<typeof setTimeout> }
>();
const lifetime = 15 * 60_000;
function discard(key: string) {
  const entry = idle.get(key);
  if (!entry) return;
  clearTimeout(entry.timer);
  idle.delete(key);
  releaseVideoFile(entry.blob);
}
export function parkPeerVideo(blob: Blob) {
  const key = owners.get(blob);
  if (!key) return releaseVideoFile(blob);
  if (idle.get(key)?.blob === blob) return;
  discard(key);
  while (idle.size >= 4) discard(idle.keys().next().value!);
  idle.set(key, {
    blob,
    expires: Date.now() + lifetime,
    timer: setTimeout(() => discard(key), lifetime),
  });
}
export function peerVideoKey(account: string, hostKey: string, url: string) {
  return JSON.stringify([account, hostKey, url]);
}
export function ownPeerVideo(key: string, blob: Blob) {
  if (videoKey(blob) && fingerprint(blob)) owners.set(blob, key);
}
// The host still authorizes the URL and checks the full fingerprint.
// Transfer ownership back to the session only after the host agrees.
export async function reusePeerVideo(
  key: string,
  verify: (candidate: Blob) => Promise<Blob | undefined>,
) {
  const entry = idle.get(key);
  if (!entry) return;
  if (Date.now() >= entry.expires) {
    discard(key);
    return;
  }
  idle.delete(key);
  clearTimeout(entry.timer);
  const { blob } = entry;
  let result: Blob | undefined;
  try {
    result = await verify(blob);
    if (!result) return;
    if (
      result.size === blob.size &&
      result.type === blob.type &&
      fingerprint(result) === fingerprint(blob)
    ) {
      if (result !== blob) releaseVideoFile(result);
      result = blob;
    }
    return result;
  } finally {
    if (!result) parkPeerVideo(blob);
    else if (result !== blob) releaseVideoFile(blob);
  }
}
