import { offlineServices, chartPending, offlineChanged } from "./store";
import { offlinePresentations } from "../slides/offline-presentation";
import { store } from "./plans";
import { dateKey, pinned } from "./upcoming";
import { inventory, clearUnused } from "./storage";
import { audioCache } from "../audio/range-cache";
import { routeId } from "../routes";
import { exclusive } from "../platform/files";

export function candidates(
  rows: {
    id: string;
    date?: string | null;
    automatic?: boolean;
    pending?: boolean;
  }[],
  protectedIds: Set<string>,
  today = dateKey(),
) {
  return rows
    .filter(
      (row) =>
        row.automatic &&
        !row.pending &&
        row.date &&
        row.date < today &&
        !protectedIds.has(row.id),
    )
    .sort((a, b) => a.date!.localeCompare(b.date!));
}

export async function reclaim(user: string, need: number, service?: string) {
  await exclusive("offline-cleanup-" + user, async () => {
    const info = await inventory(user);
    if (info.reclaimable) await clearUnused(user);
    need -= info.reclaimable;
    if (need <= 0) return;
    const protectedIds = new Set([
      service ?? "",
      ...(["plans", "slides", "charts"] as const).map((app) =>
        typeof location === "undefined" ? "" : (routeId(app) ?? ""),
      ),
    ]);
    await store(user, (a) => {
      const pending = new Set(a.assignments?.pending.map((r) => r.id));
      for (const item of a.assignments?.items ?? [])
        if (pending.has(item.id)) protectedIds.add(item.serviceId);
    });
    const entries = await store(user, (a) =>
      Object.values(a.plans).map((p) => ({
        id: p.base.id,
        date: p.base.serviceDate,
        automatic: p.automatic,
        pending: !!p.local,
      })),
    );
    for (const row of info.rows) if (row.pending) protectedIds.add(row.id);
    for (const entry of entries)
      if (pinned(user, entry.id)) protectedIds.add(entry.id);
    const charts = await offlineServices.list(user);
    for (const record of charts)
      if (chartPending(record)) protectedIds.add(record.service.id);
    const saved = await audioCache.status();
    const linked = new Map<string, Set<string>>();
    const link = (id: string, files: string[]) => {
      for (const file of files) {
        const ids = linked.get(file) ?? new Set<string>();
        ids.add(id);
        linked.set(file, ids);
      }
    };
    await store(user, (a) => {
      for (const p of Object.values(a.plans)) link(p.base.id, p.audioIds ?? []);
    });
    for (const row of charts)
      link(
        row.service.id,
        Object.values(row.songs).flatMap((s) =>
          s.arrangements.flatMap((a) => a.resources.map((r) => r.id)),
        ),
      );
    for (const p of await offlineServices.practiceSummaries(user))
      link(
        "practice",
        p.song.arrangements.flatMap((a) => a.resources.map((r) => r.id)),
      );
    await offlinePresentations.inspect(user, undefined, (room, catalog) => {
      if (catalog)
        link(room.service.id, [
          ...Object.values(catalog.media).map((m) => m.id),
          ...Object.values(catalog.songs).flatMap((s) =>
            s.arrangements.flatMap((a) => a.resources.map((r) => r.id)),
          ),
        ]);
    });
    for (const { id } of candidates(entries, protectedIds)) {
      if (need <= 0) break;
      if (
        pinned(user, id) ||
        !(await store(
          user,
          (a) => a.plans[id]?.automatic && !a.plans[id]?.local,
        ))
      )
        continue;
      if (await offlineServices.remove(user, id, true)) continue;
      if (!(await offlinePresentations.clear(user, id))) continue;
      const files = saved.files.filter(
        (f) =>
          f.automaticAt !== undefined &&
          linked.get(f.id)?.delete(id) &&
          !linked.get(f.id)?.size,
      );
      await audioCache.expireAutomatic(
        user,
        files.map((f) => f.id),
        Date.now() + 1,
      );
      await store(
        user,
        (a) => {
          if (a.plans[id]?.automatic && !a.plans[id]?.local) delete a.plans[id];
        },
        true,
      );
      need -=
        files.reduce((n, f) => n + f.savedBytes, 0) +
        info.rows
          .filter(
            (r) => r.id === id && (r.kind === "charts" || r.kind === "slides"),
          )
          .reduce((n, r) => n + r.bytes, 0);
      offlineChanged();
    }
  });
}
