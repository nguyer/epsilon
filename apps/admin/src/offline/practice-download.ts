import { ensureSpace } from "./capacity";
import type { Song } from "@church/music-model";
import { offlineServices, savedServiceKey } from "./store";
import { downloadChartPdf } from "./download";
export async function downloadPracticeChart(
  user: string,
  song: Song,
  arrangementId: string,
  signal: AbortSignal,
) {
  const arrangement = song.arrangements.find(({ id }) => id === arrangementId);
  if (!arrangement) return;
  const pdfs: Record<string, ArrayBuffer> = {};
  await ensureSpace(
    user,
    arrangement.resources.reduce(
      (n, r) => n + (r.kind === "pdf" ? r.bytes : 0),
      0,
    ),
  );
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
