import {
  keys,
  type Arrangement,
  type ChartArrangementSummary,
  type MusicalKey,
  type Resource,
} from "@church/music-model";

type MusicChoice = {
  resourceId: string | null;
  name?: string;
  musicalKey?: MusicalKey;
};

export function arrangementForKey(
  arrangement: Arrangement,
  key?: MusicalKey | null,
) {
  if (!key) return arrangement;
  return {
    ...arrangement,
    resources: arrangement.resources.filter(
      (file) => (file.musicalKey ?? arrangement.musicalKey) === key,
    ),
  };
}

export function multitrackGainDb(
  arrangement: Pick<
    Arrangement,
    "stemGainDbByKey" | "playbackGainDb" | "musicalKey"
  >,
  stem?: Pick<Resource, "musicalKey">,
) {
  if (!stem) return 0;
  const key = stem.musicalKey ?? arrangement.musicalKey;
  return arrangement.stemGainDbByKey
    ? (arrangement.stemGainDbByKey[key] ?? 0)
    : (arrangement.playbackGainDb ?? 0);
}

export function summarizeArrangement(
  arrangement: Arrangement,
): ChartArrangementSummary {
  return {
    id: arrangement.id,
    name: arrangement.name,
    albumArtVersion: arrangement.albumArtVersion,
    chart: !!arrangement.chart.trim(),
    pdfs: arrangement.resources.filter(({ kind }) => kind === "pdf"),
  };
}

export function musicChoices({
  chart,
  pdfs,
}: ChartArrangementSummary): MusicChoice[] {
  return [
    ...(chart ? [{ resourceId: null }] : []),
    ...pdfs.map((pdf) => ({
      resourceId: pdf.id,
      name: pdf.name,
      musicalKey: pdf.musicalKey,
    })),
  ];
}

export function practiceArrangement(
  arrangements: Arrangement[],
  requested?: string,
) {
  const playable = arrangements.filter(
    (arrangement) =>
      arrangement.chart.trim() ||
      arrangement.resources.some(({ kind }) => kind === "pdf"),
  );
  return (
    arrangements.find(({ id }) => id === requested) ??
    playable.find(({ name }) => name === "Default") ??
    playable[0] ??
    arrangements.find(({ name }) => name === "Default") ??
    arrangements[0]
  );
}

export function musicResource(
  arrangement: Arrangement | undefined,
  choice: string | null | undefined,
  lyricsOnly: boolean,
  capo: number,
) {
  if (!arrangement) return null;
  const pdfs = arrangement.resources.filter(({ kind }) => kind === "pdf");
  if (choice && pdfs.some(({ id }) => id === choice)) return choice;
  if (arrangement.chart.trim() && (choice === null || lyricsOnly || capo))
    return null;
  return (
    (
      pdfs.find(
        (pdf) =>
          (pdf.musicalKey ?? arrangement.musicalKey) === arrangement.musicalKey,
      ) ?? pdfs[0]
    )?.id ?? null
  );
}

type Track = {
  id: string;
  musicalKey: MusicalKey;
  kind: "stem" | "practice";
  resources: Resource[];
};

export function arrangementTracks(
  arrangement: Arrangement,
  available: (files: Resource[]) => boolean = () => true,
): Track[] {
  const stems = new Map<MusicalKey, Resource[]>();
  const tracks: Track[] = [];
  for (const resource of arrangement.resources) {
    const musicalKey = resource.musicalKey ?? arrangement.musicalKey;
    if (resource.kind === "stem") {
      const group = stems.get(musicalKey);
      if (group) group.push(resource);
      else stems.set(musicalKey, [resource]);
    } else if (resource.kind === "practice" && available([resource])) {
      tracks.push({
        id: resource.id,
        musicalKey,
        kind: "practice",
        resources: [resource],
      });
    }
  }
  return [
    ...keys.flatMap((musicalKey): Track[] => {
      const resources = stems.get(musicalKey);
      return resources && available(resources)
        ? [
            {
              id: "multitrack:" + musicalKey,
              musicalKey,
              kind: "stem",
              resources,
            },
          ]
        : [];
    }),
    ...tracks,
  ];
}

export function selectTrack(
  tracks: Track[],
  musicalKey: MusicalKey,
  choice?: string,
) {
  if (choice === "multitrack") {
    const stems = tracks.filter((track) => track.kind === "stem");
    const legacy =
      stems.find((track) => track.musicalKey === musicalKey) ?? stems[0];
    if (legacy) return legacy;
  }
  return (
    tracks.find((track) => track.id === choice) ??
    tracks.find((track) => track.musicalKey === musicalKey) ??
    tracks[0]
  );
}
