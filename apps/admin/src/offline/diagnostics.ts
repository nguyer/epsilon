import type { useSyncStatus } from "./PlanSync";
import type { usePreparation } from "./Preparation";
import type { QueueItem } from "./sync-state";
import { t as tr } from "../i18n";
type Info = ReturnType<typeof useSyncStatus>;
type Preparation = ReturnType<typeof usePreparation>;
type Queues = {
  charts: {
    notes: { items: (QueueItem & { count: number })[] };
    preferences: { count: number };
    transpose: QueueItem[];
  };
  uploads: { items: readonly unknown[] };
  catalog: {
    jobs: {
      id: string;
      area: string;
      title: string;
      started: number;
      file?: { bytes: number };
    }[];
    upload?: Info["catalog"]["upload"];
  };
  plans: QueueItem[];
  songs: { items: QueueItem[] };
  slides: { queue: QueueItem[] };
};
export function queueSummary(
  info: Queues,
  preparation: Pick<Preparation, "waiting">,
) {
  const { charts, uploads } = info;
  const annotations = new Map<string, QueueItem>();
  for (const item of charts.notes.items) {
    const previous = annotations.get(item.id);
    annotations.set(item.id, {
      ...item,
      count: item.count + (previous?.count ?? 0),
    });
  }
  const groups = [
    {
      label: tr("Charts"),
      items: charts.preferences.count
        ? [
            {
              id: "choices",
              title: tr("Chart and track selections"),
              count: charts.preferences.count,
            },
          ]
        : [],
    },
    ...(["media", "themes", "types", "people"] as const).map((area) => ({
      label: {
        media: tr("Media"),
        themes: tr("Slide themes"),
        types: tr("Service Types"),
        people: tr("People"),
      }[area],
      items: info.catalog.jobs
        .filter((j) => j.area === area)
        .map((j) => ({
          id: j.id,
          count: 1,
          title:
            j.title +
            (info.catalog.upload?.id === j.id
              ? " · " + info.catalog.upload.percent + "%"
              : "") +
            (j.file
              ? " · " + (j.file.bytes / 1048576).toFixed(1) + " MB"
              : "") +
            " · " +
            new Date(j.started).toLocaleString(),
        })),
    })),
    { label: tr("Plans"), items: info.plans },
    { label: tr("Songs"), items: info.songs.items },
    {
      label: tr("My assignments"),
      items: preparation.waiting.map((w) => ({
        id: w.id,
        title: w.serviceTitle,
        count: 1,
      })),
    },
    { label: tr("Slides"), items: info.slides.queue },
    {
      label: tr("Charts") + " · " + tr("Annotations"),
      items: [...annotations.values()],
    },
    { label: tr("Charts") + " · " + tr("Transpose"), items: charts.transpose },
  ];
  const total =
    uploads.items.length +
    groups
      .flatMap((g) => g.items)
      .reduce((n, item) => n + (item.count ?? 1), 0);

  const transfers =
    uploads.items.length + info.catalog.jobs.filter((job) => job.file).length;
  return { groups, total, transfers, changes: total - transfers };
}
