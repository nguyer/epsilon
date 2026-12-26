import { appStorage } from "../platform/preferences";
import { t as tr, localizeMessage } from "../i18n";
import {
  arrangementAudioInput,
  partRoutingInput,
  type ArrangementAudioPatch,
  type ArrangementAudioPreferences,
  type AudioPreferenceApp,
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
  app: AudioPreferenceApp,
  path: string,
  method = "GET",
  body?: unknown,
  auth = token(),
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/audio-preferences${path}?app=${app}`, {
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
// Keep the existing Charts keys so previously downloaded tracks retain their mix.
const cachePrefix = (app: AudioPreferenceApp) =>
  app === "charts" ? "epsilon.audio" : "epsilon.audio.slides";
const defaultsKey = (app: AudioPreferenceApp, userId: string) =>
  `${cachePrefix(app)}.defaults:${userId}`;
const arrangementKey = (app: AudioPreferenceApp, userId: string, id: string) =>
  `${cachePrefix(app)}.mix:${userId}:${id}`;

function readCached(key: string): unknown {
  try {
    return JSON.parse(appStorage().getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function writeCached(key: string, value: unknown) {
  try {
    appStorage().setItem(key, JSON.stringify(value));
  } catch {
    /* Audio can play without a stored mix. */
  }
}
type RouteSubscriber = (routes: PartRouting) => void;
const routeSubscriptions = new Map<string, Set<RouteSubscriber>>();
const routeRevisions = new Map<string, number>();

export function subscribePartRoutes(
  userId: string,
  app: AudioPreferenceApp,
  receive: RouteSubscriber,
) {
  const key = defaultsKey(app, userId);
  const listeners = routeSubscriptions.get(key) ?? new Set();
  routeSubscriptions.set(key, listeners);
  listeners.add(receive);
  return () => {
    listeners.delete(receive);
    if (!listeners.size) routeSubscriptions.delete(key);
  };
}

export function cachedArrangement(
  app: AudioPreferenceApp,
  userId: string,
  arrangementId: string,
) {
  const cached = arrangementAudioInput.safeParse(
    readCached(arrangementKey(app, userId, arrangementId)),
  );
  return cached.success ? cached.data : arrangementAudioInput.parse({});
}
export function changeOfflineMix(
  userId: string,
  arrangementId: string,
  patch: ArrangementAudioPatch,
  app: AudioPreferenceApp = "charts",
) {
  const mix = cachedArrangement(app, userId, arrangementId);
  if ("resourceId" in patch) {
    const { resourceId, route, ...changes } = patch;
    const track = { ...mix.tracks[resourceId], ...changes };
    if (route === null) delete track.route;
    else if (route !== undefined) track.route = route;
    mix.tracks[resourceId] = track;
  } else Object.assign(mix, patch);
  writeCached(arrangementKey(app, userId, arrangementId), mix);
}

const writers = new Map<string, PreferenceWriter>();
export function preferenceWriter(
  userId: string,
  arrangementId: string,
  app: AudioPreferenceApp = "charts",
) {
  const key = arrangementKey(app, userId, arrangementId);
  let writer = writers.get(key);
  if (!writer) {
    const auth = token();
    writer = new PreferenceWriter(async (patch) => {
      const mix = await request<ArrangementAudioPreferences>(
        app,
        `/arrangements/${arrangementId}`,
        "PATCH",
        patch,
        auth,
      );
      writeCached(arrangementKey(app, userId, arrangementId), mix);
    });
    writers.set(key, writer);
  }
  return writer;
}
export function cachedPartRoutes(
  userId: string,
  app: AudioPreferenceApp,
): PartRouting {
  const defaults = partRoutingInput.safeParse(
    readCached(defaultsKey(app, userId)),
  );
  return defaults.success ? defaults.data : {};
}
export async function loadAudioPreferences(
  userId: string,
  arrangementId: string,
  signal: AbortSignal,
  cacheOnly = false,
  app: AudioPreferenceApp = "charts",
  routingApp: AudioPreferenceApp = app,
) {
  if (cacheOnly) {
    signal.throwIfAborted();
    return {
      defaults: cachedPartRoutes(userId, routingApp),
      arrangement: cachedArrangement(app, userId, arrangementId),
    };
  }
  if (!(await preferenceWriter(userId, arrangementId, app).flush()))
    throw new Error(
      tr(
        "Your latest audio preferences could not be saved. Check the connection and try loading again.",
      ),
    );
  const key = defaultsKey(routingApp, userId);
  const revision = routeRevisions.get(key);
  const [defaults, arrangement] = await Promise.all([
    request<{ routes: PartRouting }>(
      routingApp,
      "",
      "GET",
      undefined,
      undefined,
      signal,
    ),
    request<ArrangementAudioPreferences>(
      app,
      `/arrangements/${arrangementId}`,
      "GET",
      undefined,
      undefined,
      signal,
    ),
  ]);
  const preferences = {
    defaults:
      revision === routeRevisions.get(key)
        ? partRoutingInput.parse(defaults.routes)
        : partRoutingInput.parse(readCached(key) ?? defaults.routes),
    arrangement: arrangementAudioInput.parse(arrangement),
  };
  writeCached(defaultsKey(routingApp, userId), preferences.defaults);
  writeCached(
    arrangementKey(app, userId, arrangementId),
    preferences.arrangement,
  );
  return preferences;
}
export const loadPartRoutes = (app: AudioPreferenceApp = "charts") =>
  request<{ routes: PartRouting }>(app, "");
export async function savePartRoute(
  part: string,
  route: unknown,
  app: AudioPreferenceApp = "charts",
  userId?: string,
) {
  const value = await request<{ routes: PartRouting }>(app, "", "PATCH", {
    part,
    route,
  });
  const routes = partRoutingInput.parse(value.routes);
  if (userId) {
    const key = defaultsKey(app, userId);
    routeRevisions.set(key, (routeRevisions.get(key) ?? 0) + 1);
    writeCached(key, routes);
    for (const receive of routeSubscriptions.get(key) ?? []) receive(routes);
  }
  return { routes };
}
