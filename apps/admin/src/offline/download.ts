import { spaceError } from "./budget-port";
import { checksum } from "./integrity";
import { incremental } from "./delta";
import { t as tr } from "../i18n";
import type { ServiceDetail } from "@church/planning-model";
import {
  storedChartMark,
  type Song,
  type Resource,
  type StoredChartMark,
} from "@church/music-model";
import { chartIdentity } from "../musician/annotations";
import { offlineServices, savedServiceKey, type SavedService } from "./store";
export async function downloadService(
  user: string,
  id: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
  store = offlineServices,
  progress?: (value: number) => void,
  reuse?: Map<string, ArrayBuffer>,
  catalog?: Record<string, Song>,
  budget?: (bytes: number) => Promise<boolean>,
) {
  const annotationsCapturedAt = Date.now();
  const previous = await store.get(user, id, false).catch(() => null);
  const service = await incremental<ServiceDetail>(
    `/services/${id}?view=charts`,
    previous?.service,
    signal,
    request,
  );
  const songs: Record<string, Song> = {},
    pdfs: Record<string, ArrayBuffer> = {},
    annotations: Record<string, StoredChartMark[]> = {};
  async function notes(arrangement: string, document: string) {
    const key = arrangement + ":" + document;
    if (Object.hasOwn(annotations, key)) return;
    annotations[key] = storedChartMark
      .array()
      .parse(
        await incremental<unknown>(
          "/chart-preferences/annotations/" +
            arrangement +
            "/" +
            encodeURIComponent(document),
          previous?.annotations?.[key],
          signal,
          request,
        ),
      );
  }
  const ids = [
    ...new Set(
      service.items.flatMap((item) => (item.songId ? [item.songId] : [])),
    ),
  ];
  let completed = 0,
    additional = 0;
  for (const songId of ids) {
    const song = await incremental<Song>(
      `/songs/${songId}`,
      previous?.songs[songId],
      signal,
      request,
    );
    if (catalog) catalog[songId] = song;
    const arrangements = song.arrangements.filter((a) =>
      service.items.some((item) => item.arrangementId === a.id),
    );
    // Store only the arrangements used in this service, without trashed resources.
    songs[songId] = {
      ...song,
      trashedArrangements: [],
      arrangements: arrangements.map((a) => ({ ...a, trashedResources: [] })),
    };
    for (const arrangement of arrangements) {
      await notes(arrangement.id, "chart:" + chartIdentity(arrangement.chart));
      for (const resource of arrangement.resources.filter(
        (r) => r.kind === "pdf",
      )) {
        await notes(arrangement.id, "pdf:" + resource.id);
        if (pdfs[resource.id]) continue;
        const existing = previous?.pdfs[resource.id];
        const cached = existing ?? reuse?.get(resource.id);
        const bytes =
          cached instanceof ArrayBuffer
            ? cached
            : await cached?.arrayBuffer().catch(() => undefined);
        if (
          bytes?.byteLength === resource.bytes &&
          bytes.byteLength >= 5 &&
          new TextDecoder().decode(new Uint8Array(bytes, 0, 5)) === "%PDF-" &&
          (previous?.pdfChecksums?.[resource.id] === undefined ||
            checksum(bytes) === previous.pdfChecksums[resource.id])
        ) {
          if (!existing) {
            additional += resource.bytes;
            if (budget && !(await budget(additional)))
              throw new Error(spaceError());
          }
          reuse?.set(resource.id, bytes);
          pdfs[resource.id] = bytes;
          continue;
        }
        additional += Math.max(0, resource.bytes - (bytes?.byteLength ?? 0));
        if (budget) {
          if (!(await budget(additional))) throw new Error(spaceError());
        }
        pdfs[resource.id] = await downloadChartPdf(resource, signal, request);
        reuse?.set(resource.id, pdfs[resource.id]);
      }
    }
    progress?.(++completed / (ids.length + 1));
  }
  // Avoid marking a mixed revision complete if someone changed the service mid-download.
  const [latest, preferences] = await Promise.all([
    incremental<ServiceDetail>(
      `/services/${id}?view=charts`,
      service,
      signal,
      request,
    ),
    incremental<Record<string, number>>(
      "/chart-preferences/services/" + id,
      previous?.preferences,
      signal,
      request,
    ),
  ]);
  if (latest.revision !== service.revision)
    throw new Error(
      tr("The service changed during download. Please try again."),
    );
  signal.throwIfAborted();
  const record: SavedService = {
    key: savedServiceKey(user, id),
    version: 1,
    user,
    savedAt: new Date().toISOString(),
    service,
    songs,
    preferences,
    pdfs,
    pdfChecksums: Object.fromEntries(
      Object.entries(pdfs).map(([key, data]) => [key, checksum(data)]),
    ),
    annotations,
    annotationsCapturedAt,
  };
  // One transaction publishes the new complete copy; a failed download preserves the old one.
  await store.put(record, annotationsCapturedAt);
  return record;
}

export async function downloadChartPdf(
  resource: Resource,
  signal: AbortSignal,
  request: typeof fetch = fetch,
) {
  const response = await request("/api/resources/" + resource.id, { signal });
  if (!response.ok)
    throw new Error(tr("Could not download {v0}.", { v0: resource.name }));
  // Store the actual PDF bytes. WebKit can reject Blob writes from a worker
  // even when there is space in IndexedDB for the service.
  const bytes = await response.arrayBuffer();
  if (
    bytes.byteLength !== resource.bytes ||
    new TextDecoder().decode(
      new Uint8Array(bytes, 0, Math.min(5, bytes.byteLength)),
    ) !== "%PDF-"
  )
    throw new Error(
      tr("The PDF {v0} is incomplete or invalid.", { v0: resource.name }),
    );
  return bytes;
}
