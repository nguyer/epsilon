import { refreshServices } from "./plans";
import { syncCatalog, catalogJobs } from "./catalog";
import { syncTransfers, transfers } from "./transfers";
import { syncSongs } from "./songs";
import { hasAppGrant, type CurrentUser } from "../access";
import { api } from "../api";
import { setAudioCacheUser } from "../audio/range-cache";
import { appStorage, flushPreferences } from "../platform/preferences";
import { nativeFiles } from "../platform/files";
import { readOfflineAccount, pendingLogoutKey } from "./account";
import { pendingPlans, syncPlans } from "./plans";
import { syncTranspose } from "./chart-queue";
import { syncDraft, SlideConflict } from "../slides/slide-drafts";
import { offlinePresentations } from "../slides/offline-presentation";
import { refreshAssignments } from "./responses";
import {
  pendingRepairs,
  saveRepairs,
  verificationHistory,
} from "./verification";
import { inspect, prepare, prune, verifyLocal } from "./prepare";
import { preferences, selectUpcoming, allowAudio } from "./upcoming";
import {
  restoreNotes,
  retryNotes,
  readNoteActivity,
} from "../musician/chart-note-store";
import { sendPendingChoices } from "../musician/arrangement-choices";
import type { Room } from "@church/slides-model";

import { canPrepare, backgroundStatusKey } from "./native-policy";

// Run a bounded pass without rendering the interactive app, opening sockets,
// requesting MIDI permissions or touching current presentation playback.
export async function runBackground() {
  const storage = appStorage();
  const saved = readOfflineAccount(storage);
  if (!saved || storage.getItem(pendingLogoutKey) === "1") return true;
  const id = saved.id;
  const options = preferences(id);
  if (!options.background) return true;
  const signal = AbortSignal.timeout(7 * 60000);
  const session = await api<CurrentUser>(
    "/auth/me",
    "GET",
    undefined,
    AbortSignal.timeout(12000),
  );
  if (!canPrepare(saved, session)) return false;
  setAudioCacheUser(id);
  // A conflict does not need an OS retry, but is not a successful sync.
  let clean = true;
  let success = true;
  const bounded = () => AbortSignal.any([signal, AbortSignal.timeout(20000)]);
  async function attempt(job: () => Promise<unknown>) {
    signal.throwIfAborted();
    try {
      await job();
    } catch (e) {
      clean = false;
      if (!(e instanceof SlideConflict)) success = false;
    }
  }
  let assigned = new Set<string>();
  await attempt(async () => {
    const latest = await refreshAssignments(id, bounded());
    if (latest.pending.length || latest.rejected) clean = false;
    assigned = new Set(latest.items.map((i) => i.serviceId));
  });
  if (hasAppGrant(session, "songs"))
    await attempt(async () => {
      const result = await syncSongs(id, signal);
      if (result.transient) success = false;
      if (result.failed.length || Object.keys(result.reviews).length)
        clean = false;
    });
  if (hasAppGrant(session, "songs"))
    await attempt(async () => {
      if (await syncTransfers(id, signal)) success = false;
      if ((await transfers(id)).length) clean = false;
    });
  if (await syncCatalog(id, signal)) success = false;
  const blocked = new Set((await catalogJobs(id)).map((j) => j.area));
  if (blocked.size) clean = false;
  if (
    !blocked.has("types") &&
    !blocked.has("people") &&
    hasAppGrant(session, "plans")
  )
    await attempt(async () => {
      const failed = await syncPlans(
        id,
        (path, method, body) => api(path, method, body, bounded()),
        undefined,
        () => {
          success = false;
        },
      );
      if (failed.length) clean = false;
    });
  if (
    !blocked.has("media") &&
    !blocked.has("themes") &&
    !blocked.has("types") &&
    hasAppGrant(session, "slides")
  ) {
    const waiting = new Set((await pendingPlans(id)).map((p) => p.id));
    for (const pending of await offlinePresentations.pending(id)) {
      if (waiting.has(pending.room.service.id)) {
        success = false;
        continue;
      }
      await attempt(async () => {
        const room = await syncDraft(
          pending,
          () =>
            api<Room>(
              "/slides/services/" + pending.room.service.id,
              "GET",
              undefined,
              bounded(),
            ),
          (path, body) => api("/slides" + path, "PUT", body, bounded()),
        );
        await offlinePresentations.resolve(id, pending.draft.version, room);
      });
    }
  }
  if (hasAppGrant(session, "charts")) {
    await attempt(async () => {
      let remaining = 0;
      const result = await syncTranspose(
        id,
        true,
        (items) => {
          remaining = items.length;
        },
        signal,
      );
      if (remaining) clean = false;
      if (result.retry) success = false;
    });
    await attempt(async () => {
      if (await sendPendingChoices(id)) clean = false;
    });
    await attempt(async () => {
      if (!restoreNotes(id)) success = false;
      await retryNotes(id);
      const notes = readNoteActivity(id);
      if (notes.transient) success = false;
      if (notes.pending || notes.failed) clean = false;
    });
  }
  await flushPreferences();
  if (
    options.pins.length ||
    (options.enabled && (!options.assigned || assigned.size))
  ) {
    const plans = await refreshServices(id, bounded());
    const pdfs = new Map<string, ArrayBuffer>();
    for (const service of selectUpcoming(plans, assigned, options)) {
      await attempt(async () => {
        const connection = await nativeFiles!.postMessage({
          action: "network",
          store: "prefs",
        });
        const audio = allowAudio(options, String(connection));
        await prepare(session, service.id, signal, audio, () => {}, pdfs, true);
      });
      if (
        [...pdfs.values()].reduce((n, v) => n + v.byteLength, 0) >
        32 * 1024 * 1024
      )
        pdfs.clear();
    }
  }
  const history = verificationHistory(id);
  const repairs = pendingRepairs(id);
  for (const row of await inspect(session)) {
    if (row.pending || (!repairs.has(row.id) && !history.due(row))) continue;
    await attempt(async () => {
      const check = () => verifyLocal(session, row.id, signal, () => {}, row);
      if ((await check()).length) {
        repairs.add(row.id);
        saveRepairs(id, repairs);
        await prepare(
          session,
          row.id,
          signal,
          false,
          () => {},
          new Map(),
          true,
          true,
          row,
        );
        if ((await check()).length) {
          clean = false;
          return;
        }
      }
      if (repairs.delete(row.id)) saveRepairs(id, repairs);
      history.record(row);
    });
  }
  await prune();
  if (success && clean)
    storage.setItem(backgroundStatusKey(id), String(Date.now()));
  await flushPreferences();
  return success;
}
