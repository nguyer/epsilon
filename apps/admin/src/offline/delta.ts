import { restoreParts, syncDictionary } from "@church/planning-model";
import { api, ApiError } from "../api";
import { t as tr } from "../i18n";

export async function incremental<T>(
  path: string,
  base: unknown,
  signal?: AbortSignal,
  request: typeof fetch = fetch,
): Promise<T> {
  const rows = globalThis.crypto?.subtle
    ? syncDictionary(base)
    : new Map<string, string>();
  if (!rows.size && request === fetch)
    return api<T>(path, "GET", undefined, signal);
  const get = (headers?: Record<string, string>) =>
    request("/api" + path, { signal, headers, cache: "no-store" });
  let response = await get(
    rows.size ? { "X-Epsilon-Rows": [...rows.keys()].join(",") } : undefined,
  );
  const digest = response.headers.get("x-epsilon-digest");
  if (response.ok && digest) {
    try {
      const text = restoreParts(await response.json(), [...rows.values()]);
      const bytes = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(text),
      );
      if (
        Array.from(new Uint8Array(bytes), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join("") === digest
      )
        return JSON.parse(text);
    } catch {
      signal?.throwIfAborted();
    }
    response = await get();
  } else if (response.status === 431 && rows.size) response = await get();
  if (!response.ok) throw new ApiError(tr("Request failed"), response.status);
  return response.json();
}
