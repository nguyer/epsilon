import { api } from "../api";
import { exclusive } from "../platform/files";
import { offlineServices, offlineChanged } from "./store";
import { retryable, type QueueItem } from "./sync-state";

export async function syncTranspose(
  user: string,
  online: boolean,
  report: (items: QueueItem[]) => void,
  signal: AbortSignal,
  store = offlineServices,
  send = api,
) {
  return exclusive("transpose-" + user, async () => {
    const work: {
      service: string;
      item: string;
      value: number;
      row: QueueItem;
    }[] = [];
    signal.throwIfAborted();
    await store.inspect(
      user,
      (r) => {
        if (!("service" in r)) return;
        for (const [item, value] of Object.entries(
          r.pendingPreferences ?? {},
        )) {
          const song = r.service.items.find((i) => i.id === item);
          work.push({
            service: r.service.id,
            item,
            value,
            row: {
              id: r.service.id + ":" + item,
              title:
                song?.songTitle ||
                r.songs[song?.songId ?? ""]?.title ||
                song?.title ||
                r.service.title,
            },
          });
        }
      },
      true,
    );
    signal.throwIfAborted();
    report(work.map((w) => w.row));
    let retry = false;
    if (!online) return { retry };
    const remaining: QueueItem[] = [];
    for (const job of work) {
      signal.throwIfAborted();
      try {
        await send(
          "/chart-preferences/services/" +
            encodeURIComponent(job.service) +
            "/items/" +
            encodeURIComponent(job.item),
          "PATCH",
          { capo: job.value },
          AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        );
        await store.acknowledge(user, job.service, { [job.item]: job.value });
      } catch (error) {
        signal.throwIfAborted();
        remaining.push(job.row);
        retry ||= retryable(error);
      }
    }
    if (remaining.length !== work.length) offlineChanged();
    report(remaining);
    return { retry };
  });
}
