import type { Arrangement, ChartArrangementSummary } from "@church/music-model";

type MusicChoice = {
  resourceId: string | null;
  name?: string;
};

export function summarizeArrangement(
  arrangement: Arrangement,
): ChartArrangementSummary {
  return {
    id: arrangement.id,
    name: arrangement.name,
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
    ...pdfs.map((pdf) => ({ resourceId: pdf.id, name: pdf.name })),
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
  return pdfs[0]?.id ?? null;
}

export function selectTrack(
  hasStems: boolean,
  practices: readonly { id: string }[],
  choice?: string,
) {
  if (choice === "multitrack" && hasStems) return choice;
  if (choice && practices.some(({ id }) => id === choice)) return choice;
  return hasStems ? "multitrack" : practices[0]?.id;
}
