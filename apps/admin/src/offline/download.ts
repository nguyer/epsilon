import { t as tr } from "../i18n";
import type { ServiceDetail, ServiceType } from "@church/planning-model";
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
) {
  const json = async <T>(path: string): Promise<T> => {
    const response = await request("/api" + path, { signal });
    if (!response.ok)
      throw new Error(
        tr(
          "Could not download this service. Check your connection and access.",
        ),
      );
    return response.json();
  };
  const annotationsCapturedAt = Date.now();
  const previous = await store.get(user, id, false).catch(() => null);
  const [service, catalog] = await Promise.all([
    json<ServiceDetail>(`/services/${id}?view=charts`),
    json<{ types: ServiceType[] }>("/service-types"),
  ]);
  const songs: Record<string, Song> = {},
    pdfs: Record<string, ArrayBuffer> = {},
    annotations: Record<string, StoredChartMark[]> = {};
  async function notes(arrangement: string, document: string) {
    const key = arrangement + ":" + document;
    if (Object.hasOwn(annotations, key)) return;
    annotations[key] = storedChartMark
      .array()
      .parse(
        await json<unknown>(
          "/chart-preferences/annotations/" +
            arrangement +
            "/" +
            encodeURIComponent(document),
        ),
      );
  }
  const ids = [
    ...new Set(
      service.items.flatMap((item) => (item.songId ? [item.songId] : [])),
    ),
  ];
  for (const songId of ids) {
    const song = await json<Song>(`/songs/${songId}`);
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
        const cached = previous?.pdfs[resource.id];
        const bytes =
          cached instanceof ArrayBuffer
            ? cached
            : await cached?.arrayBuffer().catch(() => undefined);
        if (bytes?.byteLength === resource.bytes && bytes.byteLength > 0) {
          pdfs[resource.id] = bytes;
          continue;
        }
        pdfs[resource.id] = await downloadChartPdf(resource, signal, request);
      }
    }
  }
  // Avoid marking a mixed revision complete if someone changed the service mid-download.
  const acknowledged: Record<string, number> = {};
  for (const [item, value] of Object.entries(
    previous?.pendingPreferences ?? {},
  )) {
    if (!service.items.some(({ id }) => id === item)) continue;
    const response = await request(
      "/api/chart-preferences/services/" + id + "/items/" + item,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ capo: value }),
        signal,
      },
    );
    if (response.ok) acknowledged[item] = value;
  }
  const [latest, preferences] = await Promise.all([
    json<ServiceDetail>(`/services/${id}?view=charts`),
    json<Record<string, number>>("/chart-preferences/services/" + id),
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
    types: catalog.types,
    pdfs,
    annotations,
    annotationsCapturedAt,
  };
  // One transaction publishes the new complete copy; a failed download preserves the old one.
  await store.put(record, acknowledged);
  return record;
}

async function downloadChartPdf(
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

export async function downloadPracticeChart(
  user: string,
  song: Song,
  arrangementId: string,
  signal: AbortSignal,
) {
  const arrangement = song.arrangements.find(({ id }) => id === arrangementId);
  if (!arrangement) return;
  const pdfs: Record<string, ArrayBuffer> = {};
  for (const resource of arrangement.resources)
    if (resource.kind === "pdf")
      pdfs[resource.id] = await downloadChartPdf(resource, signal);
  signal.throwIfAborted();
  await offlineServices.putPractice({
    key: savedServiceKey(user, song.id),
    user,
    song: {
      ...song,
      trashedArrangements: [],
      arrangements: [{ ...arrangement, trashedResources: [] }],
    },
    pdfs,
  });
}
