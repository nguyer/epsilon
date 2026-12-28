import { fingerprint } from "./verification";
import { serviceCovers, warmArtwork } from "./album-art";
import { cachedAssetRecord } from "../slides/assets";
import { blobChecksum, checksum } from "./integrity";
import { readCatalog } from "./catalog";
import { mediaUrl, mediaThumbnailUrl } from "@church/slides-model";
import { t as tr } from "../i18n";
import { attachBudget, ensureSpace, spaceError } from "./capacity";
import { readCatalog as padCatalog } from "../musician/pad-selection";
import { incremental } from "./delta";
import { refreshPlan, rememberTemplate, readDirectory } from "./plans";
import type { StaffingDetail } from "@church/planning-model";
import type { Directory } from "../ServiceStaffing";
import { networkType } from "./native-policy";
import { preferences } from "./upcoming";

import type { ServiceDetail } from "@church/planning-model";
import type { Resource, Pad, Song } from "@church/music-model";
import type { Room } from "@church/slides-model";
import { api } from "../api";
import { hasAppGrant, type CurrentUser } from "../access";
import { audioCache } from "../audio/range-cache";
import { audioOptions } from "../audio/options";
import { loadAudioPreferences } from "../audio/preferences";
import { indexPads } from "../audio/groups";
import { savedPadResources } from "../musician/ChartPads";
import { arrangementForKey, arrangementTracks } from "../musician/chart-music";
import { trackDownloaded } from "../musician/offline-status";
import {
  audioCatalogReady,
  choices,
  collectCatalog,
} from "../slides/SlideDownloads";
import {
  offlinePresentations,
  presentationAssets,
  type AudioCatalog,
} from "../slides/offline-presentation";
import { retainAssets, prune } from "../slides/assets";
import { attachStorage } from "../platform/files";
import { appStorage } from "../platform/preferences";
import { offlineServices, offlineChanged, verifyService } from "./store";
import { assetSizes } from "./storage";
import { downloadService } from "./download";
import { store as plans, planReadiness, rememberPlan } from "./plans";
import { pinned } from "./upcoming";

function chartTracks(plan: ServiceDetail, songs: Record<string, Song>) {
  return plan.items.flatMap((item) => {
    const arrangement = songs[item.songId ?? ""]?.arrangements.find(
      (a) => a.id === item.arrangementId,
    );
    if (!arrangement) return [];
    const target = {
      arrangementId: arrangement.id,
      musicalKey: item.scheduledKey ?? arrangement.musicalKey,
    };
    const tracks = arrangementTracks(
      arrangementForKey(arrangement, item.scheduledKey),
    );
    return tracks.map((t) => ({ resources: t.resources, target }));
  });
}
function slideTracks(room: Room, catalog: AudioCatalog) {
  return room.items.flatMap((i) => choices(i, catalog));
}
type Track = {
  resources: Resource[];
  target?: ReturnType<typeof chartTracks>[number]["target"];
};
function groups(user: string, tracks: Track[], app: "charts" | "slides") {
  const targets = tracks.flatMap((t) => (t.target ? [t.target] : []));
  const pads = targets.map((t) => savedPadResources(user, [t], app));
  return [...tracks.map((t) => t.resources), ...pads];
}
export type Ready = {
  id: string;
  title: string;
  date: string;
  plan: boolean;
  stale?: boolean;
  issues?: string[];
  signature?: number;
  pending?: boolean;
  hasChartCopy?: boolean;
  charts?: boolean;
  slides?: boolean;
  media?: number;
  missingAudio?: boolean;
  tracks: number;
  saved: number;
};
export function complete(r: Ready) {
  return (
    !r.stale &&
    !r.issues?.length &&
    r.plan &&
    r.charts !== false &&
    r.slides !== false &&
    (r.media ?? 1) === 1 &&
    !r.missingAudio &&
    r.saved === r.tracks
  );
}
export async function inspect(user: CurrentUser) {
  const id = user.id,
    charts = hasAppGrant(user, "charts"),
    slides = hasAppGrant(user, "slides");
  const [{ plans: savedPlans, revisions }, services, presentations, files] =
    await Promise.all([
      planReadiness(id),
      charts ? offlineServices.list(id) : [],
      slides ? offlinePresentations.list(id) : [],
      audioCache.status(),
    ]);
  const result = new Map<string, Ready>();
  const resources = new Map<string, Map<string, Resource[]>>();
  function row(p: Pick<ServiceDetail, "id" | "title" | "serviceDate">) {
    let r = result.get(p.id);
    if (!r) {
      r = {
        id: p.id,
        title: p.title,
        date: p.serviceDate ?? "",
        plan: false,
        charts: charts ? false : undefined,
        slides: slides ? false : undefined,
        tracks: 0,
        saved: 0,
      };
      result.set(p.id, r);
    }
    return r;
  }
  function audio(service: string, sets: Resource[][]) {
    const all = resources.get(service) ?? new Map();
    for (const set of sets)
      if (set.length)
        all.set(
          set
            .map((r) => r.id)
            .sort()
            .join(","),
          set,
        );
    resources.set(service, all);
  }
  for (const plan of savedPlans) {
    row(plan).plan = true;
    row(plan).pending = plan.pending;
    row(plan).signature = fingerprint([plan.revision, revisions.get(plan.id)]);
    if (plan.revision < (revisions.get(plan.id) ?? 0)) row(plan).stale = true;
  }
  for (const entry of services) {
    const r = row(entry.service);
    r.hasChartCopy = true;
    r.signature = fingerprint([
      r.signature,
      entry.service.revision,
      entry.pdfChecksums,
      Object.keys(entry.pdfs ?? {}),
    ]);
    try {
      verifyService(entry);
    } catch (error) {
      r.issues = [error instanceof Error ? error.message : tr("Charts")];
      continue;
    }
    r.charts = true;
    if (entry.service.revision < (revisions.get(r.id) ?? 0)) r.stale = true;
    audio(r.id, groups(id, chartTracks(entry.service, entry.songs), "charts"));
  }
  if (slides) {
    const keep = new Set<string>();
    const { entries } = await offlinePresentations.inspect(
      id,
      undefined,
      (room, catalog) => {
        if (!audioCatalogReady(room.items, catalog))
          row({
            ...room.service,
            serviceDate:
              presentations.find((p) => p.id === room.service.id)
                ?.serviceDate ?? null,
          }).missingAudio = true;
        if (catalog)
          audio(
            room.service.id,
            groups(id, slideTracks(room, catalog), "slides"),
          );
      },
    );
    const assets = new Set(
      (await assetSizes()).filter((a) => a.bytes > 0).map((a) => a.url),
    );
    const names = await mediaNames(id);
    for (const { plan, urls, pending } of entries) {
      if (!presentations.some((p) => p.id === plan.id)) continue;
      const r = row(plan);
      r.slides = true;
      r.pending ||= pending;
      r.signature = fingerprint([r.signature, plan.revision, [...urls].sort()]);
      if (!pending && plan.revision < (revisions.get(r.id) ?? 0))
        r.stale = true;
      for (const url of urls)
        if (!assets.has(url))
          (r.issues ??= []).push(names.get(url) ?? assetName(url));
      if (pending || pinned(id, plan.id)) for (const url of urls) keep.add(url);
      r.media = urls.size
        ? [...urls].filter((u) => assets.has(u)).length / urls.size
        : 1;
    }
    await retainAssets(id, keep);
  }
  const downloaded = new Set(
    files.files.filter((f) => f.downloaded !== false).map((f) => f.id),
  );
  for (const [key, r] of result) {
    const sets = [...(resources.get(key)?.values() ?? [])];
    r.tracks = sets.length;
    r.saved = sets.filter((set) => trackDownloaded(set, files.files)).length;
    r.signature = fingerprint([
      r.signature,
      r.stale,
      r.issues?.length,
      r.missingAudio,
      sets
        .flat()
        .filter((res) => downloaded.has(res.id))
        .map((res) => [res.id, res.bytes]),
    ]);
  }
  const referenced = new Set(
    [...resources.values()].flatMap((sets) =>
      [...sets.values()].flat().map((r) => r.id),
    ),
  );
  const cutoff = Date.now() - 14 * 86400000;
  const old = files.files.filter(
    (f) => (f.automaticAt ?? Infinity) < cutoff && !referenced.has(f.id),
  );
  if (old.length) {
    for (const record of await offlineServices.practiceSummaries(id))
      for (const a of record.song.arrangements)
        for (const resource of a.resources) referenced.add(resource.id);
    await audioCache.expireAutomatic(
      id,
      old.filter((f) => !referenced.has(f.id)).map((f) => f.id),
      cutoff,
    );
  }
  return [...result.values()].sort((a, b) => a.date.localeCompare(b.date));
}

async function mediaNames(user: string) {
  const catalog = await readCatalog(user, "media").catch(() => undefined);
  const names = new Map<string, string>();
  for (const m of catalog?.assets ?? []) {
    names.set(mediaUrl(m), m.name);
    names.set(mediaThumbnailUrl(m), m.name + " · " + tr("Thumbnail"));
  }
  return names;
}
function assetName(url: string) {
  return (
    new URLSearchParams(url.split("?")[1]).get("family") ?? url.split("?")[0]
  );
}
export async function verifyLocal(
  user: CurrentUser,
  id: string,
  signal: AbortSignal,
  report: (v: number) => void,
  stored?: Ready,
) {
  const issues: string[] = [],
    audio: Resource[] = [];
  const { plan, latest } = await plans(user.id, (a) => ({
    plan: a.plans[id]?.base,
    latest: a.serviceList?.find((p) => p.id === id),
  }));
  if (plan && latest && plan.revision < latest.revision)
    issues.push(tr("Outdated service"));
  if (!plan) issues.push(tr("Service plan"));
  if ((!stored || stored.hasChartCopy) && hasAppGrant(user, "charts")) {
    try {
      const record = await offlineServices.get(user.id, id, false);
      if (!record) issues.push(tr("Charts and PDFs"));
      else {
        if (plan && record.service.revision < plan.revision)
          issues.push(tr("Outdated service"));
        for (const song of Object.values(record.songs))
          for (const a of song.arrangements)
            for (const r of a.resources.filter((r) => r.kind === "pdf")) {
              signal.throwIfAborted();
              const file = record.pdfs[r.id];
              const data =
                file instanceof ArrayBuffer ? file : await file.arrayBuffer();
              if (
                new TextDecoder().decode(data.slice(0, 5)) !== "%PDF-" ||
                (record.pdfChecksums?.[r.id] !== undefined &&
                  record.pdfChecksums[r.id] !== checksum(data))
              )
                issues.push(r.name);
            }
        audio.push(
          ...groups(
            user.id,
            chartTracks(record.service, record.songs),
            "charts",
          ).flat(),
        );
      }
    } catch (e) {
      issues.push(e instanceof Error ? e.message : tr("Charts"));
    }
  }
  if ((!stored || stored.slides) && hasAppGrant(user, "slides")) {
    const room = await offlinePresentations.get(user.id, id, false);
    if (!room) issues.push(tr("Slides"));
    else {
      if (plan && room.service.revision < plan.revision)
        issues.push(tr("Outdated service"));
      const names = await mediaNames(user.id);
      for (const url of presentationAssets(room)) {
        signal.throwIfAborted();
        try {
          const entry = await cachedAssetRecord(url, Infinity);
          if (!entry?.blob.size) throw new Error();
          const sum = await blobChecksum(entry.blob, signal);
          if (entry.checksum !== undefined && entry.checksum !== sum)
            throw new Error();
        } catch {
          issues.push(names.get(url) ?? assetName(url));
        }
      }
      const catalog = await offlinePresentations.audio(user.id, id);
      if (!audioCatalogReady(room.items, catalog))
        issues.push(tr("Tracks and pads"));
      if (catalog)
        audio.push(
          ...groups(user.id, slideTracks(room, catalog), "slides").flat(),
        );
    }
  }
  signal.throwIfAborted();
  issues.push(...(await audioCache.verify(audio, signal, false, report)));
  return [...new Set(issues)];
}
function cacheAssets(
  account: string,
  room: Room,
  signal: AbortSignal,
  report: (fraction: number) => void,
  audit: boolean,
) {
  const urls = presentationAssets(room);
  if (!urls.size) return Promise.resolve();
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const worker = new Worker(
      new URL("../slides/asset-worker.js", import.meta.url),
      { type: "module" },
    );
    attachStorage(worker);
    attachBudget(worker, account, room.service.id);
    function finish(error?: unknown) {
      worker.terminate();
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve();
    }
    const abort = () => finish(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = () => finish(new Error());
    const total = urls.size;
    worker.onmessage = ({ data }) => {
      if (!urls.has(data.url)) return;
      if (typeof data.fraction === "number") {
        report((total - urls.size + data.fraction) / total);
        return;
      }
      if (!data.stored)
        return finish(
          new Error(
            data.space
              ? spaceError()
              : tr("Could not save {v0}.", { v0: assetName(data.url) }),
          ),
        );
      urls.delete(data.url);
      report(1 - urls.size / total);
      if (!urls.size) finish();
    };
    worker.postMessage(
      [...urls].map((url) => ({
        url,
        kind: url.startsWith("/api/slides/fonts/") ? "font" : "media",
        rangePlayback: true,
        verify: audit,
      })),
    );
  });
}

export type Phase = "plan" | "charts" | "slides" | "audio";
export async function prepare(
  user: CurrentUser,
  id: string,
  signal: AbortSignal,
  withAudio: boolean,
  progress: (phase: Phase, value: number) => void,
  pdfs: Map<string, ArrayBuffer>,
  automatic: boolean,
  repair = false,
  scope?: Ready,
) {
  const charts = hasAppGrant(user, "charts") && (!scope || scope.hasChartCopy),
    slides = hasAppGrant(user, "slides") && (!scope || scope.slides);
  const account = user.id;
  signal.throwIfAborted();
  progress("plan", 0);
  const plan = await refreshPlan(account, id, signal);
  signal.throwIfAborted();
  await rememberPlan(account, plan, automatic);
  void warmArtwork(account, serviceCovers(plan.items), signal).catch(() => {});
  // New downloads are verified after storage. Re-read cached content here
  // only when repairing a previously detected problem.
  const audit = repair;
  if (hasAppGrant(user, "plans")) {
    try {
      const [directory, staff] = await Promise.all([
        readDirectory(account).then(
          (d) =>
            d ??
            api<Directory>("/scheduling/directory", "GET", undefined, signal),
        ),
        incremental<StaffingDetail>(
          "/services/" + id + "/staffing",
          await plans(account, (a) => a.plans[id]?.staffing),
          signal,
        ),
      ]);
      if (staff.revision === plan.revision)
        await rememberTemplate(account, directory, plan, staff);
    } catch {
      signal.throwIfAborted();
    }
  }
  const sets: Resource[][] = [];
  const failures: string[] = [];
  function fail(label: string, error?: unknown) {
    failures.push(
      error instanceof Error && error.message
        ? label + " · " + error.message
        : label,
    );
  }
  const mixes = new Map<"charts" | "slides", Track[]>();
  const known: Record<string, Song> = {};
  if (charts)
    try {
      progress("charts", 0);
      const record = await downloadService(
        account,
        id,
        signal,
        fetch,
        offlineServices,
        (v) => progress("charts", v),
        pdfs,
        known,
        async (bytes) => {
          await ensureSpace(account, bytes, id);
          return true;
        },
      );
      offlineChanged();
      mixes.set("charts", chartTracks(record.service, record.songs));
      for (const song of Object.values(record.songs))
        audioCache.registerSong(account, song);
    } catch (error) {
      fail(tr("Charts"), error);
    }
  signal.throwIfAborted();
  if (slides)
    try {
      progress("slides", 0);
      const room = await incremental<Room>(
        "/slides/services/" + id,
        await offlinePresentations.get(account, id).catch(() => null),
        signal,
      );
      signal.throwIfAborted();
      if (room.service.revision !== plan.revision)
        throw new Error(tr("Outdated service"));
      const catalog: AudioCatalog = { media: {}, songs: {} };
      await cacheAssets(
        account,
        room,
        signal,
        (v) => progress("slides", v),
        audit,
      ).catch(async (e) => {
        const names = await mediaNames(account);
        for (const [url, name] of names)
          if (e.message?.includes(url))
            throw new Error(tr("Could not save {v0}.", { v0: name }));
        throw e;
      });
      signal.throwIfAborted();
      await offlinePresentations.put(account, plan, room);
      await collectCatalog(
        account,
        room.items,
        signal,
        catalog,
        known,
        await offlinePresentations.audio(account, id),
      );
      signal.throwIfAborted();
      if (!audioCatalogReady(room.items, catalog)) fail(tr("Tracks and pads"));
      await offlinePresentations.saveAudio(account, id, catalog);
      mixes.set("slides", slideTracks(room, catalog));
    } catch (error) {
      fail(tr("Slides"), error);
    }
  signal.throwIfAborted();

  if ((withAudio || audit) && mixes.size) {
    progress("audio", 0);
    const options = audioOptions(account);
    if (
      withAudio &&
      options.pad &&
      [...mixes.values()].some((entries) => entries.some((e) => e.target))
    ) {
      try {
        const pads = (
          await incremental<Pad[]>(
            "/pads",
            padCatalog("epsilon.charts.pads." + account + ".catalog"),
            signal,
          )
        ).map((p) => ({ ...p, trashedResources: [] }));
        signal.throwIfAborted();
        appStorage().setItem(
          "epsilon.charts.pads." + account + ".catalog",
          JSON.stringify(pads),
        );
        const map = new Map<string, import("../audio/groups").AudioGroup>();
        indexPads(map, pads);
        await audioCache.rememberGroups(account, map);
      } catch {
        fail(tr("Pads"));
      }
    }
    for (const [app, tracks] of mixes) {
      sets.push(...groups(account, tracks, app));
      if (!withAudio) continue;
      for (const key of new Set(
        tracks.flatMap((t) => (t.target ? [t.target.arrangementId] : [])),
      )) {
        signal.throwIfAborted();
        await loadAudioPreferences(
          account,
          key,
          signal,
          false,
          app,
          app === "charts" || (!options.separateRoutes && charts)
            ? "charts"
            : "slides",
        ).catch(() => {});
      }
    }
    const audio = [...new Map(sets.flat().map((r) => [r.id, r])).values()];
    signal.throwIfAborted();
    await plans(
      account,
      (a) => {
        const p = a.plans[id];
        if (p) p.audioIds = audio.map((r) => r.id);
      },
      true,
    );
    if (audio.length) {
      const wifiOnly = automatic && preferences(account).wifi;
      const connection = () =>
        networkType(
          (navigator as Navigator & { connection?: { type?: string } })
            .connection?.type,
        );
      if (wifiOnly && (await connection()) !== "wifi") {
        if (failures.length) throw new Error(failures.join(" · "));
        return;
      }
      const network = new AbortController();
      const timer = wifiOnly
        ? setInterval(() => {
            void connection().then((value) => {
              if (value !== "wifi") network.abort();
            });
          }, 2000)
        : undefined;
      try {
        if (audit) {
          const damaged = await audioCache.verify(
            audio,
            AbortSignal.any([signal, network.signal]),
            true,
            (v) => progress("audio", v),
          );
          if (damaged.length) fail(damaged.join(", "));
        }
        if (withAudio)
          await audioCache.save(
            audio,
            AbortSignal.any([signal, network.signal]),
            (done, total) => progress("audio", total ? done / total : 0),
            undefined,
            automatic,
          );
      } finally {
        clearInterval(timer);
      }
    }
  }
  if (failures.length) throw new Error(failures.join(" · "));
}
export { prune };
