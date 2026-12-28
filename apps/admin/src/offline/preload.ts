import { readCatalog as padCatalog } from "../musician/pad-selection";
import { incremental } from "./delta";
import type { Pad, Song } from "@church/music-model";
import type { ServicePlan } from "@church/planning-model";
import { hasAppGrant, type CurrentUser } from "../access";

import { appStorage } from "../platform/preferences";
import { serviceCovers, songCovers, warmArtwork } from "./album-art";
import { refreshPhotos } from "./directory-photos";
import { readCatalog, refreshCatalog } from "./catalog";
import {
  readDirectory,
  planningSongs,
  store as plans,
  cacheLibrary,
  prepareCreation,
} from "./plans";
import {
  practiceSongs,
  refreshFolders,
  refreshSongs,
  rememberPractice,
} from "./songs";
import { retryable } from "./sync-state";

export async function preloadArtwork(user: CurrentUser, signal: AbortSignal) {
  if (user.mustChangePassword) return;
  const full = hasAppGrant(user, "songs");
  const planning = hasAppGrant(user, "plans");
  const library =
    full || (!planning && hasAppGrant(user, "charts"))
      ? await practiceSongs(user.id, full)
      : [];
  const covers = await plans(user.id, (a) => [
    ...(planning && !full ? songCovers(a.library?.songs ?? []) : []),
    ...Object.values(a.plans).flatMap((p) =>
      serviceCovers((p.local ?? p.base).items),
    ),
    ...(a.templates?.flatMap((t) => serviceCovers(t.plan.items)) ?? []),
  ]);
  await warmArtwork(user.id, [...songCovers(library), ...covers], signal);
}
export async function preloadPhotos(user: CurrentUser, signal: AbortSignal) {
  if (user.mustChangePassword) return;
  const people = hasAppGrant(user, "people");
  if (!people && !hasAppGrant(user, "plans")) return;
  const directory = people
    ? await readCatalog(user.id, "people")
    : await readDirectory(user.id);
  if (directory)
    await refreshPhotos(
      user.id,
      people ? "people" : "scheduling",
      directory.users,
      true,
      signal,
    );
}
type Task = (signal: AbortSignal) => Promise<unknown>;
export function catalogTasks(user: CurrentUser, session?: AbortSignal): Task[] {
  if (user.mustChangePassword) return [];
  const { id } = user;
  const can = (app: string) => hasAppGrant(user, app);
  // Read-only Plans users receive their services via the assignment coordinator.
  const tasks: Task[] = [(signal) => refreshCatalog(id, "types", signal)];
  if (can("people"))
    tasks.push((signal) => refreshCatalog(id, "people", signal));
  if (can("slides"))
    tasks.push((signal) => refreshCatalog(id, "themes", signal));
  if (can("media") || can("slides"))
    tasks.push((signal) => refreshCatalog(id, "media", signal, session));
  if (can("songs")) {
    tasks.push(
      (signal) => refreshFolders(id, signal),
      (signal) => refreshSongs(id, signal),
    );
  } else if (can("charts")) {
    tasks.push(async (signal) => {
      const songs = await incremental<Song[]>(
        "/songs/charts?offline=true",
        await practiceSongs(id, false),
        signal,
      );
      signal.throwIfAborted();
      if (
        Array.isArray(songs) &&
        songs.every((s) =>
          s.arrangements.every((a) => typeof a.chart === "string"),
        )
      )
        await rememberPractice(id, songs);
      else throw new Error("Invalid chart catalog");
    });
  }
  if (can("charts") || can("songs") || can("slides"))
    tasks.push(async (signal) => {
      const pads = await incremental<Pad[]>(
        "/pads",
        padCatalog("epsilon.charts.pads." + id + ".catalog"),
        signal,
      );
      signal.throwIfAborted();
      appStorage().setItem(
        "epsilon.charts.pads." + id + ".catalog",
        JSON.stringify(pads.map((p) => ({ ...p, trashedResources: [] }))),
      );
      if (typeof window !== "undefined")
        window.dispatchEvent(new Event("epsilon-pad-update"));
    });
  if (can("plans")) {
    tasks.push(
      async (signal) => {
        const songs = await planningSongs(id, signal);

        signal.throwIfAborted();
        await cacheLibrary(id, { songs });
      },
      async (signal) => {
        const templates = await incremental<ServicePlan[]>(
          "/services?templates=only",
          await plans(id, (a) => a.templateList),
          signal,
        );
        signal.throwIfAborted();
        await prepareCreation(id, templates, signal);
        signal.throwIfAborted();
        await plans(
          id,
          (a) => {
            a.templateList = templates;
          },
          true,
        );
      },
    );
  }
  return tasks;
}

// Limit concurrent requests so opening the app and preparing assigned services
// take priority. Retry only the catalogs that couldn't be refreshed.
export async function preloadCatalogs(
  tasks: Task[],
  signal: AbortSignal,
  onComplete?: () => void,
) {
  const retry: Task[] = [];
  let index = 0;
  async function worker() {
    while (!signal.aborted && index < tasks.length) {
      const task = tasks[index++];
      try {
        await task(AbortSignal.any([signal, AbortSignal.timeout(90000)]));
        if (!signal.aborted) onComplete?.();
      } catch (error) {
        if (!signal.aborted && retryable(error)) retry.push(task);
      }
    }
  }
  await Promise.all([worker(), worker()]);
  return retry;
}
