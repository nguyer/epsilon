import { t as tr } from "../i18n";
import type { ServiceDetail, ServiceType } from "@church/planning-model";
import type { Song } from "@church/music-model";
import {
  offlineServices,
  offlineChanged,
  savedServiceKey,
  type SavedService,
} from "./store";
export async function downloadService(
  user: string,
  id: string,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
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
  const [service, preferences, catalog] = await Promise.all([
    json<ServiceDetail>(`/services/${id}`),
    json<Record<string, number>>(`/chart-preferences/services/${id}`),
    json<{ types: ServiceType[] }>("/service-types"),
  ]);
  const songs: Record<string, Song> = {},
    pdfs: Record<string, Blob> = {};
  const ids = [
    ...new Set(
      service.items.flatMap((item) => (item.songId ? [item.songId] : [])),
    ),
  ];
  progress(0, ids.length + 1);
  for (const [index, songId] of ids.entries()) {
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
    for (const arrangement of arrangements)
      for (const resource of arrangement.resources.filter(
        (r) => r.kind === "pdf",
      )) {
        if (pdfs[resource.id]) continue;
        const response = await request(`/api/resources/${resource.id}`, {
          signal,
        });
        if (!response.ok)
          throw new Error(
            tr("Could not download {v0}.", { v0: resource.name }),
          );
        const blob = await response.blob();
        if (
          !blob.size ||
          blob.size !== resource.bytes ||
          (await blob.slice(0, 5).text()) !== "%PDF-"
        )
          throw new Error(
            tr("The PDF {v0} is incomplete or invalid.", { v0: resource.name }),
          );
        pdfs[resource.id] = blob;
      }
    progress(index + 1, ids.length + 1);
  }
  // Avoid marking a mixed revision complete if someone changed the service mid-download.
  const latest = await json<ServiceDetail>(`/services/${id}`);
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
  };
  // One transaction publishes the new complete copy; a failed download preserves the old one.
  await store.put(record);
  await store.get(user, id);
  progress(ids.length + 1, ids.length + 1);
  offlineChanged();
  return record;
}
