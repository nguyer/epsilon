import {
  largeVideo,
  releaseVideoFile,
  streamVideo,
} from "../platform/video-files";
import { putAsset, releaseStagingFile } from "./assets";
import { capacity } from "../offline/capacity";
import { preferences } from "../offline/upcoming";

// Session manifests come from another device. Fetch only known Epsilon
// resource routes, never arbitrary URLs or redirects supplied by a peer.
export async function readResource(
  url: string,
  signal: AbortSignal,
  account?: string,
  progress?: (fraction: number) => void,
) {
  if (
    globalThis.navigator?.onLine === false ||
    !/^\/api\/(?:media\/assets\/[\w-]+\/(?:content|thumbnail)|slides\/fonts\/face\?[^#]+)$/.test(
      url,
    )
  )
    return;
  const controller = new AbortController();
  const abort = AbortSignal.any([signal, controller.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  function refresh() {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), 30000);
  }
  refresh();
  try {
    const response = await fetch(url, {
      redirect: "error",
      signal: abort,
      credentials: "omit",
    });
    const type = response.headers.get("content-type") ?? "";
    if (
      response.status !== 200 ||
      !response.body ||
      !(url.startsWith("/api/slides/fonts/")
        ? /^(font\/|application\/(font|octet-stream))/i.test(type)
        : /^(image\/|video\/|application\/pdf(?:;|$))/i.test(type))
    ) {
      await response.body?.cancel();
      return;
    }
    const length = response.headers.has("content-encoding")
      ? 0
      : Number(response.headers.get("content-length"));
    let bytes = 0;
    const stream = response.body.pipeThrough(
      new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
        transform(chunk, out) {
          refresh();
          bytes += chunk.byteLength;
          if (length > 0) progress?.(Math.min(bytes / length, 0.99));
          out.enqueue(chunk);
        },
      }),
    );
    const blob =
      account && largeVideo(length, type)
        ? await streamVideo(stream, type, length, abort)
        : await new Response(stream, {
            headers: { "Content-Type": type },
          }).blob();
    clearTimeout(timer);
    if (!blob.size || (length && length !== blob.size) || signal.aborted) {
      releaseVideoFile(blob);
      return;
    }
    if (
      account &&
      (!preferences(account).limitGB ||
        (await capacity(account).catch(() => 0)) >= blob.size)
    ) {
      const stored = await putAsset(url, blob, undefined, false, true).catch(
        () => false,
      );
      if (stored) return releaseStagingFile(url, blob).catch(() => blob);
    }
    return blob;
  } finally {
    clearTimeout(timer);
  }
}

// Bound simultaneous server fetches independently of peer transfer queues.
export function serverDownloads() {
  const slots = [Promise.resolve(), Promise.resolve()];
  return (read: () => Promise<Blob | undefined>) => {
    const previous = slots.shift()!;
    const result = previous.then(read).catch(() => undefined);
    slots.push(result.then(() => {}));
    return result;
  };
}
