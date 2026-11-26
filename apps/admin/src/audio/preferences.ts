import { t as tr, localizeMessage } from "../i18n";
import {
  arrangementAudioInput,
  partRoutingInput,
  type ArrangementAudioPatch,
  type ArrangementAudioPreferences,
  type PartRouting,
} from "@church/music-model";
export type SaveState = "saved" | "saving" | "error";
/** Serial, coalesced field patches survive song navigation and never replace unrelated preferences. */
export class PreferenceWriter {
  private pending = new Map<string, ArrangementAudioPatch>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active: Promise<boolean> | null = null;
  private listeners = new Set<(state: SaveState) => void>();
  private retryDelay = 1000;
  state: SaveState = "saved";
  constructor(
    private save: (patch: ArrangementAudioPatch) => Promise<unknown>,
  ) {}
  private status(state: SaveState) {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
  subscribe(listener: (state: SaveState) => void) {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }
  enqueue(patch: ArrangementAudioPatch) {
    const key =
      "resourceId" in patch
        ? patch.resourceId
        : "master" in patch
          ? "master"
          : "masterMuted";
    this.pending.set(key, {
      ...this.pending.get(key),
      ...patch,
    } as ArrangementAudioPatch);
    this.status("saving");
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, 300);
  }
  flush(): Promise<boolean> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.active) return this.active;
    if (!this.pending.size) {
      this.status("saved");
      return Promise.resolve(true);
    }
    this.active = (async () => {
      try {
        while (this.pending.size) {
          const [key, patch] = this.pending.entries().next().value!;
          this.pending.delete(key);
          try {
            await Promise.resolve().then(() => this.save(patch));
          } catch (error) {
            this.pending.set(key, {
              ...patch,
              ...this.pending.get(key),
            } as ArrangementAudioPatch);
            throw error;
          }
        }
        this.retryDelay = 1000;
        this.status("saved");
        return true;
      } catch {
        this.status("error");
        this.timer = setTimeout(() => {
          this.timer = null;
          void this.flush();
        }, this.retryDelay);
        this.retryDelay = Math.min(30000, this.retryDelay * 2);
        // Tests/CLI callers should not be kept alive solely by a retry timer.
        if (typeof this.timer === "object") this.timer.unref?.();
        return false;
      } finally {
        this.active = null;
      }
    })();
    return this.active;
  }
}
function token() {
  try {
    return JSON.parse(sessionStorage.getItem("church.slides.session") ?? "null")
      ?.token as string | undefined;
  } catch {
    return undefined;
  }
}
async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
  auth = token(),
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/audio-preferences${path}`, {
    method,
    signal,
    headers: {
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      data.message ?? tr("Audio preferences could not be saved."),
    );
  return data;
}
const defaultsKey = (userId: string) => `epsilon.audio.defaults:${userId}`;
const arrangementKey = (userId: string, id: string) =>
  `epsilon.audio.mix:${userId}:${id}`;

function readCached(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function writeCached(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Audio can play without a stored mix. */
  }
}
function cachedArrangement(userId: string, arrangementId: string) {
  const cached = arrangementAudioInput.safeParse(
    readCached(arrangementKey(userId, arrangementId)),
  );
  return cached.success ? cached.data : arrangementAudioInput.parse({});
}
export function changeOfflineMix(
  userId: string,
  arrangementId: string,
  patch: ArrangementAudioPatch,
) {
  const mix = cachedArrangement(userId, arrangementId);
  if ("resourceId" in patch) {
    const { resourceId, route, ...changes } = patch;
    const track = { ...mix.tracks[resourceId], ...changes };
    if (route === null) delete track.route;
    else if (route !== undefined) track.route = route;
    mix.tracks[resourceId] = track;
  } else Object.assign(mix, patch);
  writeCached(arrangementKey(userId, arrangementId), mix);
}

const writers = new Map<string, PreferenceWriter>();
export function preferenceWriter(userId: string, arrangementId: string) {
  const key = `${userId}:${arrangementId}`;
  let writer = writers.get(key);
  if (!writer) {
    const auth = token();
    writer = new PreferenceWriter(async (patch) => {
      const mix = await request<ArrangementAudioPreferences>(
        `/arrangements/${arrangementId}`,
        "PATCH",
        patch,
        auth,
      );
      writeCached(arrangementKey(userId, arrangementId), mix);
    });
    writers.set(key, writer);
  }
  return writer;
}
export async function loadAudioPreferences(
  userId: string,
  arrangementId: string,
  signal: AbortSignal,
  cacheOnly = false,
) {
  if (cacheOnly) {
    signal.throwIfAborted();
    const defaults = partRoutingInput.safeParse(
      readCached(defaultsKey(userId)),
    );
    return {
      defaults: defaults.success ? defaults.data : {},
      arrangement: cachedArrangement(userId, arrangementId),
    };
  }
  if (!(await preferenceWriter(userId, arrangementId).flush()))
    throw new Error(
      tr(
        "Your latest audio preferences could not be saved. Check the connection and try loading again.",
      ),
    );
  const [defaults, arrangement] = await Promise.all([
    request<{ routes: PartRouting }>("", "GET", undefined, undefined, signal),
    request<ArrangementAudioPreferences>(
      `/arrangements/${arrangementId}`,
      "GET",
      undefined,
      undefined,
      signal,
    ),
  ]);
  const preferences = {
    defaults: partRoutingInput.parse(defaults.routes),
    arrangement: arrangementAudioInput.parse(arrangement),
  };
  writeCached(defaultsKey(userId), preferences.defaults);
  writeCached(arrangementKey(userId, arrangementId), preferences.arrangement);
  return preferences;
}
export const loadPartRoutes = () => request<{ routes: PartRouting }>("");
export const savePartRoute = (part: string, route: unknown) =>
  request<{ routes: PartRouting }>("", "PATCH", { part, route });
