import { artPrefix } from "./album-art";
import { mediaUrl } from "@church/slides-model";
import { readCatalog as library } from "./catalog";
import { transfers } from "./transfers";
import { hasPendingNotes } from "../musician/chart-note-store";
import { indexSong, indexPads, type AudioGroup } from "../audio/groups";
import { audioCache } from "../audio/range-cache";
import type { SavedAudio } from "../audio/device-store";
import { readCatalog } from "../musician/pad-selection";
import { offlinePresentations } from "../slides/offline-presentation";
import { nativeFiles, nativeUsage } from "../platform/files";
import { nativeAssetSizes, removeLooseAssets } from "../slides/assets";
import { transaction } from "../slides/asset-store.js";
import {
  cachedPdfSize,
  chartPending,
  offlineServices,
  offlineChanged,
  offlineChanges,
  type SavedService,
  type ChartSummary,
  type SavedPractice,
} from "./store";

export const categories = [
  "charts",
  "slides",
  "tracks",
  "pads",
  "other",
] as const;
export type Category = (typeof categories)[number];
type Item = {
  id: string;
  bytes: number;
  name: string;
  detail?: string;
  date?: string | null;
  pending?: boolean;
};
export type StorageRow = Item &
  (
    | { kind: "charts"; song?: string }
    | { kind: "slides" }
    | (AudioGroup & { resourceIds: string[] })
    | {
        kind: "other";
        asset: "upload" | "image" | "video" | "pdf" | "font" | "thumbnail";
        accessed: number;
      }
  );
const size = (item: unknown) =>
  new TextEncoder().encode(JSON.stringify(item)).length;
type AssetInfo = {
  retained?: boolean;
  pending?: boolean;
  url: string;
  bytes: number;
  mime: string;
  accessed: number;
};
export function chartRows(
  record: ChartSummary<SavedPractice> | ChartSummary<SavedService>,
): StorageRow[] {
  const { pdfs, ...metadata } = record;
  if ("service" in record)
    return [
      {
        kind: "charts",
        id: record.service.id,
        name: record.service.title,
        date: record.service.serviceDate,
        bytes:
          size(metadata) +
          Object.values(pdfs).reduce((n, pdf) => n + cachedPdfSize(pdf), 0),
        pending: chartPending(record),
      },
    ];
  const { arrangements, ...song } = record.song;
  return arrangements.map((a) => ({
    kind: "charts",
    id: a.id,
    pending: hasPendingNotes(record.user, a.id),
    song: song.id,
    name: song.title,
    detail: a.name,
    bytes:
      size(a) +
      Math.round(size(song) / arrangements.length) +
      a.resources.reduce((sum, r) => sum + cachedPdfSize(pdfs[r.id]), 0),
  }));
}

export function slideRows(
  {
    entries,
    protectedUrls,
  }: Awaited<ReturnType<typeof offlinePresentations.inspect>>,
  assets: AssetInfo[],
): StorageRow[] {
  const rows: StorageRow[] = entries.map(({ plan, bytes, pending }) => ({
    pending,
    kind: "slides",
    name: plan.title,
    date: plan.serviceDate,
    id: plan.id,
    bytes,
  }));
  const owners = new Map<string, number[]>();
  for (const [index, entry] of entries.entries())
    for (const url of entry.urls) {
      const list = owners.get(url) ?? [];
      list.push(index);
      owners.set(url, list);
    }
  for (const { url, bytes, mime, accessed, pending, retained } of assets) {
    // Count library covers as app overhead like directory thumbnails.
    if (url.startsWith(artPrefix)) continue;
    const indices = owners.get(url);
    if (indices) {
      // Split shared backgrounds across their decks without counting any byte twice.
      indices.forEach((index, i) => {
        rows[index].bytes +=
          Math.floor(bytes / indices.length) +
          (i < bytes % indices.length ? 1 : 0);
      });
    } else if (!protectedUrls.has(url)) {
      const asset = url.startsWith("/api/slides/fonts/")
        ? "font"
        : url.endsWith("/thumbnail")
          ? "thumbnail"
          : mime.startsWith("video/")
            ? "video"
            : mime === "application/pdf"
              ? "pdf"
              : "image";
      rows.push({
        kind: "other",
        id: url,
        bytes,
        asset: pending ? "upload" : asset,
        ...(pending || retained ? { pending: true } : {}),
        accessed,
        name:
          asset === "font"
            ? (new URLSearchParams(url.split("?")[1]).get("family") ?? "")
            : "",
      });
    }
  }
  return rows;
}

export function audioRows(
  files: SavedAudio[],
  user: string,
  groups = new Map<string, AudioGroup>(),
) {
  indexPads(groups, readCatalog("epsilon.charts.pads." + user + ".catalog"));
  const rows = new Map<
    string,
    AudioGroup & { bytes: number; resourceIds: string[] }
  >();
  const seen = new Set<string>();
  for (const file of files) {
    if (file.user !== user || !file.savedBytes) continue;
    const group = groups.get(file.id) ??
      file.group ?? {
        kind: "tracks" as const,
        id: "file:" + file.id,
        name: file.name,
      };
    const row = rows.get(group.id) ?? {
      ...group,
      bytes: 0,
      resourceIds: [] as string[],
    };
    row.bytes += file.savedBytes;
    if (!seen.has(file.id)) row.resourceIds.push(file.id);
    seen.add(file.id);
    rows.set(group.id, row);
  }
  return [...rows.values()];
}

export async function assetSizes() {
  if (nativeFiles) return nativeAssetSizes();
  return (
    (await transaction((store) => {
      // Read Blob metadata only, never materialize a video as an ArrayBuffer.
      const files: AssetInfo[] = [];
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        const { url, blob, accessed, pending, keep } = row.value;
        if (blob)
          files.push({
            url,
            pending,
            retained: !!keep?.length,
            bytes: blob.size,
            mime: blob.type,
            accessed,
          });
        row.continue();
      };
      return () => files;
    })) ?? []
  );
}
export function summarize(rows: StorageRow[], estimate = 0) {
  const totals = { charts: 0, slides: 0, tracks: 0, pads: 0, other: 0 };
  let measured = 0;
  for (const row of rows) {
    totals[row.kind] += row.bytes;
    measured += row.bytes;
  }
  const overhead = Math.max(0, estimate - measured);
  totals.other += overhead;
  return { totals, overhead, total: measured + overhead };
}
async function appUsage() {
  const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
  return (estimate?.usage ?? 0) + (nativeFiles ? await nativeUsage() : 0);
}
export async function inventory(user: string) {
  const charts: StorageRow[] = [];
  const groups = new Map<string, AudioGroup>();
  const [decks, assets, audio, usage] = await Promise.all([
    offlinePresentations.inspect(user, (song) => indexSong(groups, song)),
    assetSizes(),
    audioCache.status(),
    appUsage(),
    offlineServices.inspect(user, (record) => {
      for (const song of "service" in record
        ? Object.values(record.songs)
        : [record.song])
        indexSong(groups, song);
      charts.push(...chartRows(record));
    }),
  ]);
  const catalog = await library(user, "media");
  const names = new Map(catalog?.assets.map((a) => [mediaUrl(a), a.name]));
  const rows: StorageRow[] = [
    ...(await transfers(user)).map((t) => ({
      kind: "other" as const,
      asset: "upload" as const,
      accessed: 0,
      name: t.name,
      detail: t.title,
      bytes: t.bytes,
      id: t.id,
      pending: true,
    })),
    ...charts,
    ...slideRows(decks, assets).map((row) =>
      row.kind === "other"
        ? { ...row, name: names.get(row.id) ?? row.name }
        : row,
    ),
    ...audioRows(audio.files, user, groups),
  ];
  // Keep the audio identifiable after deleting a service snapshot.
  if (
    audio.files.some(
      (file) =>
        groups.has(file.id) &&
        JSON.stringify(groups.get(file.id)) !== JSON.stringify(file.group),
    )
  )
    await audioCache.rememberGroups(user, groups).catch(() => undefined);
  rows.sort(
    (a, b) =>
      (b.date ?? "").localeCompare(a.date ?? "") ||
      a.name.localeCompare(b.name),
  );
  const stored = new Set(assets.filter((a) => a.bytes > 0).map((a) => a.url));
  const missing = decks.entries
    .filter((d) => [...d.urls].some((u) => !stored.has(u)))
    .map((d) => d.plan.title);
  const loose = await cleanupCandidates(user, rows);
  return {
    rows,
    missing,
    reclaimable: loose.reduce((n, r) => n + r.bytes, 0),
    ...summarize(rows, usage),
  };
}

const age = 7 * 86400000;
async function cleanupCandidates(user: string, rows: StorageRow[]) {
  const themes = await library(user, "themes");
  const protectedUrls = new Set(
    themes?.themes.flatMap(({ style }) =>
      [style.backgroundMedia, style.watermark?.image].flatMap((m) =>
        m ? [mediaUrl(m)] : [],
      ),
    ),
  );
  return rows.filter(
    (row) =>
      row.kind === "other" &&
      !row.pending &&
      row.asset !== "upload" &&
      row.accessed < Date.now() - age &&
      !protectedUrls.has(row.id),
  );
}
export async function clearUnused(user: string) {
  const [decks, assets] = await Promise.all([
    offlinePresentations.inspect(user),
    assetSizes(),
  ]);
  const rows = await cleanupCandidates(user, slideRows(decks, assets));
  await removeLooseAssets(new Set(rows.map((r) => r.id)), Date.now() - age);
  offlineChanges.dispatchEvent(new Event("change"));
}
export async function removeLocalItem(user: string, row: StorageRow) {
  switch (row.kind) {
    case "charts":
      if (row.song && hasPendingNotes(user, row.id)) return false;
      if (row.song)
        await offlineServices.removePractice(user, row.song, row.id);
      else if (await offlineServices.remove(user, row.id, true)) return false;
      offlineChanged();
      break;
    case "slides":
      if (!(await offlinePresentations.clear(user, row.id))) return false;
      break;
    case "tracks":
    case "pads":
      await audioCache.clear(row.resourceIds.map((id) => ({ id })));
      break;
    case "other": {
      if (row.asset === "upload") return false;
      const decks = await offlinePresentations.inspect(user);
      if (
        decks.protectedUrls.has(row.id) ||
        decks.entries.some((d) => d.urls.has(row.id))
      )
        throw new Error();
      if (!(await removeLooseAssets(new Set([row.id])))) return false;
      break;
    }
  }
  offlineChanges.dispatchEvent(new CustomEvent("removed", { detail: row }));
  return true;
}
