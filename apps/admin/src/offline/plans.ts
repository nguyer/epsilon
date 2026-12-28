import { incremental } from "./delta";
import { readCatalog, catalogJobs } from "./catalog";
import type { Directory } from "../ServiceStaffing";
import { cachedSongs, pendingSongs } from "./songs";
import {
  staffingStatus,
  type StaffingDetail,
  type ServiceInput,
} from "@church/planning-model";
import { accountStore } from "./account-store";
import { pinned } from "./upcoming";
import type { AssignmentState } from "./responses";
import { Merge, mergeRows, type Review, type Decision } from "./merge";
import { retryable, queued, type QueueItem } from "./sync-state";
import type { Room } from "@church/slides-model";
import { exclusive, planIndex } from "../platform/files";
import {
  serviceItemInput,
  serviceInput,
  serviceUpdateInput,
  type ServicePlan,
  type ServiceDetail,
  type ServiceItem,
  type ServiceType,
} from "@church/planning-model";
import type { Song } from "@church/music-model";
import { api } from "../api";
import { t as tr } from "../i18n";

type TemplateSnapshot = { plan: ServiceDetail; staffing: StaffingDetail };
export type NewPlan = ServiceDetail & {
  creation: {
    template?: { id: string; revision: number };
    staffing: StaffingDetail;
  };
};
export function isNewPlan(plan: ServiceDetail): plan is NewPlan {
  return "creation" in plan;
}
type Entry = {
  automatic?: boolean;
  audioIds?: string[];
  base: ServiceDetail;
  local?: ServiceDetail & { staffingEdit?: StaffingDetail };
  staffing?: StaffingDetail;
  copies: Record<string, string>;
  accessed: number;
};
type Library = { songs: Song[]; types: ServiceType[] };
type Account = {
  templateList?: ServicePlan[];
  serviceList?: ServicePlan[];
  plans: Record<string, Entry>;
  library?: Library;
  templates?: TemplateSnapshot[];
  directory?: Directory;
  assignments?: AssignmentState;
  attachments?: never;
};

const retention = 14 * 86400000;
export const planEvents = new EventTarget();
export const store = accountStore<Account>("epsilon-plans", planIndex, () => ({
  plans: {},
}));
export async function refreshPlan(
  user: string,
  id: string,
  signal: AbortSignal,
) {
  const base = await store(user, (a) => entryFor(a, id)?.base).catch(
    () => undefined,
  );
  return incremental<ServiceDetail>("/services/" + id, base, signal);
}
export async function plannerCatalog(user: string, signal?: AbortSignal) {
  const known = await store(user, (a) => [
    ...(a.serviceList ?? []),
    ...(a.templateList ?? []),
  ]).catch(() => undefined);
  return incremental<ServicePlan[]>(
    "/services?archived=all&templates=include",
    known,
    signal,
  );
}
export async function planningSongs(user: string, signal: AbortSignal) {
  const previous = await store(user, (a) => a.library?.songs).catch(
    () => undefined,
  );
  return incremental<Song[]>("/songs?planning=true", previous, signal);
}
export async function refreshServices(user: string, signal: AbortSignal) {
  const last = await store(user, (a) => a.serviceList);
  const list = await incremental<ServicePlan[]>("/services", last, signal);
  signal.throwIfAborted();
  if (JSON.stringify(last) !== JSON.stringify(list))
    await store(
      user,
      (a) => {
        a.serviceList = list;
      },
      true,
    );
  return list;
}
export function rememberPlan(
  user: string,
  plan: ServiceDetail,
  automatic = false,
) {
  if (plan.isTemplate) return Promise.resolve();
  return store(
    user,
    (a) => {
      const previous = a.plans[plan.id];
      if (
        !previous?.local &&
        (!previous || previous.base.revision <= plan.revision)
      )
        a.plans[plan.id] = {
          base: plan,
          automatic: automatic && (!previous || previous.automatic === true),
          audioIds: previous?.audioIds,
          staffing:
            previous?.staffing?.revision === plan.revision
              ? previous.staffing
              : undefined,
          copies: {},
          accessed: Date.now(),
        };
    },
    true,
  );
}
export function cacheLibrary(
  user: string,
  library: Pick<Library, "songs"> & Partial<Pick<Library, "types">>,
) {
  return store(
    user,
    (a) => {
      a.library = {
        songs: library.songs,
        types: library.types ?? a.library?.types ?? [],
      };
    },
    true,
  );
}
export async function prepareCreation(
  user: string,
  plans: Pick<ServiceDetail, "id" | "isTemplate" | "archivedAt" | "revision">[],
  signal: AbortSignal,
) {
  const next: TemplateSnapshot[] = [];
  const cached = await store(user, (a) => a.templates ?? []);
  const directory = await incremental<Directory>(
    "/scheduling/directory",
    await readDirectory(user),
    signal,
  );
  for (const row of plans) {
    if (!row.isTemplate || row.archivedAt) continue;
    const previous = cached.find(
      (t) => t.plan.id === row.id && t.plan.revision === row.revision,
    );
    if (previous) {
      next.push(previous);
      continue;
    }
    const root = "/services/" + row.id;
    try {
      const [plan, staffing] = await Promise.all([
        api<ServiceDetail>(root, "GET", undefined, signal),
        api<StaffingDetail>(root + "/staffing", "GET", undefined, signal),
      ]);
      if (
        plan.isTemplate &&
        !plan.archivedAt &&
        plan.revision === staffing.revision
      )
        next.push({ plan, staffing });
    } catch (error) {
      if (signal.aborted || retryable(error)) throw error;
    }
  }
  if (!signal.aborted) await saveCreationData(user, directory, next);
}
export function saveCreationData(
  user: string,
  directory: Directory,
  templates: TemplateSnapshot[],
) {
  return store(
    user,
    (a) => {
      a.directory = directory;
      a.templates = templates.map(
        (t) =>
          a.templates?.find(
            (prev) =>
              prev.plan.id === t.plan.id &&
              prev.plan.revision > t.plan.revision,
          ) ?? t,
      );
    },
    true,
  );
}
export function rememberTemplate(
  user: string,
  directory: Directory,
  plan: ServiceDetail,
  staffing: StaffingDetail,
) {
  return store(
    user,
    (a) => {
      a.directory = directory;
      if (!plan.isTemplate) {
        if (
          plan.revision === staffing.revision &&
          !a.plans[plan.id]?.local &&
          (!a.plans[plan.id] || a.plans[plan.id].base.revision <= plan.revision)
        )
          a.plans[plan.id] = {
            ...a.plans[plan.id],
            base: plan,
            staffing,
            copies: {},
            accessed: Date.now(),
          };
        return;
      }
      const templates = (a.templates ??= []);
      const previous = templates.find((t) => t.plan.id === plan.id);
      if (previous && previous.plan.revision > plan.revision) return;
      a.templates = templates.filter((t) => t.plan.id !== plan.id);
      if (!plan.archivedAt && plan.revision === staffing.revision)
        a.templates.push({ plan, staffing });
    },
    true,
  );
}
export async function readDirectory(user: string) {
  if ((await catalogJobs(user)).some((j) => j.area === "people")) {
    const p = await readCatalog(user, "people");
    if (p) return { ...p, users: p.users.filter((u) => u.enabled) };
  }
  return store(user, (a) => a.directory);
}
export function cachedStaff(user: string, id: string) {
  return store(user, (a) => {
    const e = a.plans[id];
    return (
      e?.local?.staffingEdit ??
      e?.staffing ??
      a.templates?.find((t) => t.plan.id === id)?.staffing
    );
  });
}
function entryFor(a: Account, id: string) {
  const source = a.templates?.find((t) => t.plan.id === id);
  if (
    source &&
    (!a.plans[id] ||
      (!a.plans[id].local && a.plans[id].base.revision < source.plan.revision))
  )
    a.plans[id] = {
      base: source.plan,
      staffing: source.staffing,
      accessed: Date.now(),
      copies: {},
    };
  return a.plans[id];
}
export function draftsForPlanner(user: string) {
  return store(user, (a) =>
    Object.values(a.plans).flatMap((e) => (e.local ? [e.local] : [])),
  );
}
export async function createPlan(
  user: string,
  { templateId, ...values }: ServiceInput & { templateId?: string },
) {
  const data = serviceInput.parse(values);
  const directory = await readDirectory(user);
  if (
    data.isTemplate
      ? !!templateId || !!data.serviceDate || !data.serviceTypeId
      : !data.serviceDate
  )
    throw new Error(tr("Choose a service date."));
  const plan = await store(
    user,
    (a) => {
      const saved = templateId ? a.plans[templateId] : undefined;
      const draft = saved?.local;
      const original = a.templates?.find((t) => t.plan.id === templateId);
      const source = draft?.isTemplate
        ? {
            plan: draft,
            staffing: isNewPlan(draft)
              ? draft.creation.staffing
              : (draft.staffingEdit ?? saved?.staffing ?? original!.staffing),
          }
        : original;
      if (
        templateId &&
        (!source || source.plan.serviceTypeId !== data.serviceTypeId)
      )
        throw new Error(tr("Service item list changed."));
      const id = temporaryId(),
        copies: Record<string, string> = {};
      const items = (source?.plan.items ?? []).map((i) => {
        const key = temporaryId();
        copies[key] = i.id;
        return { ...i, id: key, serviceId: id };
      });
      const staffing: StaffingDetail = {
        revision: 1,
        groups: source?.staffing.groups ?? [],
        slots: (source?.staffing.slots ?? []).map((s) => ({
          ...s,
          status: "Unconfirmed",
          revision: 1,
          userId:
            directory?.users.some((u) => u.id === s.userId) &&
            directory.members.some(
              (m) =>
                m.userId === s.userId &&
                m.groupId ===
                  source?.staffing.groups.find((g) => g.id === s.serviceGroupId)
                    ?.groupId &&
                m.roleIds.includes(s.roleId),
            )
              ? s.userId
              : null,
        })),
      };
      const base: ServiceDetail = {
        ...data,
        id,
        revision: 1,
        updatedAt: new Date().toISOString(),
        archivedAt: null,
        items: [],
      };
      const local: NewPlan = {
        ...base,
        items,
        staffingStatus: staffingStatus(staffing.slots),
        creation: {
          template: source
            ? {
                id: source.plan.id,
                revision:
                  draft && saved
                    ? isNewPlan(draft)
                      ? 1
                      : saved.base.revision + 1
                    : source.plan.revision,
              }
            : undefined,
          staffing,
        },
      };
      a.plans[id] = { base, local, copies, accessed: Date.now() };
      return local;
    },
    true,
  );
  queued(user, "plans", plan);
  return plan;
}
export async function changeStaffing(
  user: string,
  plan: ServiceDetail,
  path: string,
  method: string,
  values: {
    groupIds?: string[];
    groupId?: string;
    roleId?: string;
    userId?: string | null;
  },
) {
  const directory = await readDirectory(user);
  const next = await store(
    user,
    (a) => {
      const entry = entryFor(a, plan.id);
      if (
        !entry ||
        !directory ||
        entry.base.archivedAt ||
        (entry.local ?? entry.base).revision !== plan.revision
      )
        throw new Error(tr("Service item list changed."));
      const local: NonNullable<Entry["local"]> = (entry.local ??=
        structuredClone(entry.base));
      const staff = isNewPlan(local)
        ? local.creation.staffing
        : (local.staffingEdit ??= structuredClone(entry.staffing));
      if (!staff) throw new Error(tr("Open this page online first."));
      if (path === "/groups" && values.groupIds) {
        staff.groups = values.groupIds.map(
          (groupId) =>
            staff.groups.find((g) => g.groupId === groupId) ?? {
              id: temporaryId(),
              groupId,
              name: directory.groups.find((g) => g.id === groupId)!.name,
            },
        );
        staff.slots = staff.slots.filter((s) =>
          staff.groups.some((g) => g.id === s.serviceGroupId),
        );
      } else if (path === "/slots" && values.roleId) {
        const group = staff.groups.find((g) => g.groupId === values.groupId)!;
        staff.slots.push({
          id: temporaryId(),
          roleId: values.roleId,
          serviceGroupId: group.id,
          userId: null,
          status: "Unconfirmed",
          revision: 1,
        });
      } else {
        const slot = staff.slots.find((s) => s.id === path.split("/")[2])!;
        if (method === "DELETE")
          staff.slots = staff.slots.filter((s) => s.id !== slot.id);
        else if (slot.userId !== (values.userId ?? null)) {
          slot.userId = values.userId ?? null;
          slot.status = "Unconfirmed";
        }
      }
      local.staffingStatus = staffingStatus(staff.slots);
      staff.revision = ++local.revision;
      return local;
    },
    true,
  );
  queued(user, "plans", next);
  return next;
}
function groupPayload(staff: StaffingDetail) {
  return staff.groups
    .map((g) => ({
      groupId: g.groupId,
      slots: staff.slots
        .filter((s) => s.serviceGroupId === g.id)
        .map(({ roleId, userId }) => ({ roleId, userId }))
        .sort((a, b) =>
          (a.roleId + a.userId).localeCompare(b.roleId + b.userId),
        ),
    }))
    .sort((a, b) => a.groupId.localeCompare(b.groupId));
}
async function localSongs(user: string) {
  const pending = await pendingSongs(user);
  if (!pending.length) return [];
  const ids = new Set(pending.map((d) => d.songId));
  return (await cachedSongs(user)).filter((s) => ids.has(s.id));
}
function combined(songs: Song[] = [], local: Song[]) {
  return [...new Map([...songs, ...local].map((s) => [s.id, s])).values()];
}
function pruneExpiredPlans(user: string, a: Account) {
  for (const [id, p] of Object.entries(a.plans))
    if (!p.local && !pinned(user, id) && p.accessed < Date.now() - retention)
      delete a.plans[id];
}

// Local edits increment the draft revision for concurrency checks. Only the
// server catalog and downloaded base can tell us a copy is out of date.
export function planReadiness(user: string) {
  return store(
    user,
    (a) => {
      pruneExpiredPlans(user, a);
      const revisions = new Map(
        (a.serviceList ?? []).map((p) => [p.id, p.revision]),
      );
      const plans = Object.values(a.plans)
        .filter((p) => !p.base.isTemplate)
        .map(({ base, local }) => {
          const { id, revision } = base;
          const { title, serviceDate } = local ?? base;
          revisions.set(id, Math.max(revision, revisions.get(id) ?? 0));
          return { id, title, serviceDate, revision, pending: !!local };
        });
      return { plans, revisions };
    },
    true,
  );
}

export async function planLibrary(user: string, includeLocalSongs = true) {
  const local = includeLocalSongs ? await localSongs(user) : [];

  return store(
    user,
    (a) => {
      pruneExpiredPlans(user, a);
      return {
        ...a.library,
        songs: combined(a.library?.songs, local),
        templates: [
          ...(a.templates ?? [])
            .filter((t) => !a.plans[t.plan.id]?.local)
            .map((t) => t.plan),
          ...Object.values(a.plans).flatMap((e) =>
            e.local?.isTemplate ? [e.local] : [],
          ),
        ],
        plans: Object.values(a.plans)
          .filter((p) => !p.base.isTemplate)
          .map((p) => p.local ?? p.base),
      };
    },
    true,
  );
}
export function cachedPlan(user: string, id: string) {
  return store(
    user,
    (a) => {
      const entry = entryFor(a, id);
      if (
        !entry ||
        (!entry.local &&
          !pinned(user, id) &&
          entry.accessed < Date.now() - retention)
      )
        return;
      entry.accessed = Date.now();
      return entry.local ?? entry.base;
    },
    true,
  );
}
function heading({
  title,
  location,
  startTime,
  serviceDate,
  notes,
}: ServiceDetail) {
  return { title, location, startTime, serviceDate, notes };
}
function fields({
  kind,
  title,
  notes,
  placeholder,
  arrangementId,
  scheduledKey,
  durationMinutes,
}: ServiceItem) {
  return {
    kind,
    title,
    notes,
    placeholder: !!placeholder,
    arrangementId,
    scheduledKey: scheduledKey ?? null,
    durationMinutes,
  };
}
function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}
export function planPayload({ base, local, copies }: Entry) {
  if (!local) throw new Error();
  const previous = new Map(base.items.map((i) => [i.id, i]));
  return {
    revision: base.revision,
    ...(local.isTemplate ? { isTemplate: true } : {}),
    ...(local.staffingEdit ? { groups: groupPayload(local.staffingEdit) } : {}),
    heading: heading(local),
    items: local.items.map((i) => {
      const original = previous.get(i.id),
        item = fields(i);
      if (!original) return { item, newId: i.id, copyFrom: copies[i.id] };
      return same(fields(original), item) ? { id: i.id } : { id: i.id, item };
    }),
    removed: base.items
      .filter((i) => !local.items.some((l) => l.id === i.id))
      .map((i) => i.id),
  };
}
function matches({ base, local }: Entry, server: ServiceDetail) {
  return (
    !!local &&
    server.serviceTypeId === base.serviceTypeId &&
    same(heading(local), heading(server)) &&
    local.items.length === server.items.length &&
    local.items.every((i, n) => {
      const actual = server.items[n];
      return (
        (i.id === actual.id ||
          !base.items.some((b) => b.id === i.id || b.id === actual.id)) &&
        same(fields(i), fields(actual))
      );
    })
  );
}
export function sortedItems<T extends { id: string }>(
  items: T[],
  ids: string[],
) {
  const byId = new Map(items.map((i) => [i.id, i]));
  if (
    ids.length !== items.length ||
    new Set(ids).size !== items.length ||
    ids.some((id) => !byId.has(id))
  )
    throw new Error(tr("Service item list changed."));
  return ids.map((id) => byId.get(id)!);
}
export function localChange(
  entry: Entry,
  path: string,
  method: string,
  body: unknown,
  songs: Song[],
) {
  const current = entry.local ?? entry.base;
  const data = body as { revision: number; item: unknown; itemIds: string[] };
  if (current.archivedAt || current.revision !== data.revision)
    throw new Error(tr("Service item list changed."));
  const parts = path.split("/");
  const id = parts[4];
  let items = [...current.items];
  let plan = { ...current };
  if (!parts[3]) {
    const next = serviceUpdateInput.parse(body);
    if (
      (next.isTemplate ? !!next.serviceDate : !next.serviceDate) ||
      next.isTemplate !== !!current.isTemplate ||
      next.serviceTypeId !== (current.serviceTypeId ?? null)
    )
      throw new Error(tr("Service item list changed."));
    plan = { ...plan, ...next };
  } else if (parts[3] === "order") items = sortedItems(items, data.itemIds);
  else {
    const index = items.findIndex((i) => i.id === id);
    if (id && index < 0) throw new Error(tr("Service item list changed."));
    if (method === "DELETE") items.splice(index, 1);
    else if (parts[5] === "duplicate") {
      const key = temporaryId();
      const original = entry.copies[id] ?? id;
      if (entry.copies[id] || entry.base.items.some((i) => i.id === original))
        entry.copies[key] = original;
      items.splice(index + 1, 0, { ...items[index], id: key });
    } else {
      const input = serviceItemInput.parse(data.item);
      const song = input.arrangementId
        ? songs.find((s) =>
            s.arrangements?.some((a) => a.id === input.arrangementId),
          )
        : undefined;
      const arr = song?.arrangements.find((a) => a.id === input.arrangementId);
      if (input.arrangementId && !arr)
        throw new Error(tr("Choose an arrangement"));
      const item: ServiceItem = {
        ...input,
        id: id || temporaryId(),
        serviceId: plan.id,
        position: index,
        songId: song?.id ?? null,
        songTitle: song?.title ?? null,
        arrangementName: arr?.name ?? null,
        albumArtVersion: arr?.albumArtVersion,
        musicalKey: input.scheduledKey ?? arr?.musicalKey ?? null,
      };
      if (id) items[index] = item;
      else items.push(item);
    }
  }
  if (items.length > 200)
    throw new Error(tr("A service can contain up to 200 items"));
  plan.items = items.map((i, position) => ({ ...i, position }));
  plan.revision++;
  entry.local = plan;
  entry.accessed = Date.now();
  return plan;
}
function temporaryId() {
  const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
  return (
    hex.slice(0, 8) +
    "-" +
    hex.slice(8, 12) +
    "-4" +
    hex.slice(13, 16) +
    "-8" +
    hex.slice(17, 20) +
    "-" +
    hex.slice(20)
  );
}
export async function editPlan(
  user: string,
  id: string,
  path: string,
  method: string,
  body: unknown,
) {
  const local = (body as { item?: { arrangementId?: string } })?.item
    ?.arrangementId
    ? await localSongs(user)
    : [];
  const plan = await store(
    user,
    (a) => {
      const entry = entryFor(a, id);
      if (!entry)
        throw new Error(
          tr("This service is not cached on this device. Connect to open it."),
        );
      return localChange(
        entry,
        path,
        method,
        body,
        combined(a.library?.songs, local),
      );
    },
    true,
  );
  queued(user, "plans", plan);
  return plan;
}
export function pendingPlans(user: string) {
  return store(user, (a) =>
    Object.values(a.plans).flatMap(({ local }) =>
      local ? [{ id: local.id, title: local.title }] : [],
    ),
  );
}
function mergePlan(entry: Entry, server: ServiceDetail, answers?: Decision[]) {
  const { base, local } = entry;
  if (!local) throw new Error();
  const merge = new Merge(answers);
  const title = merge.fields(
    tr("Service"),
    heading(base),
    heading(local),
    heading(server),
    {
      title: tr("Title"),
      location: tr("Location"),
      startTime: tr("Start time"),
      serviceDate: tr("Date"),
      notes: tr("Notes"),
    },
  );
  const copies = { ...entry.copies };
  const items = mergeRows(merge, base.items, local.items, server.items, {
    label: tr("Service items"),
    project: fields,
    canDuplicate: Math.max(server.items.length, local.items.length) < 200,
    format: (i, k) =>
      k === "arrangementId"
        ? [i.songTitle, i.arrangementName].filter(Boolean).join(" · ") ||
          undefined
        : undefined,
    describe: (i) =>
      [
        i.title || i.songTitle || i.kind,
        i.arrangementName,
        i.scheduledKey,
        i.notes,
        i.durationMinutes ? tr("Duration") + " · " + i.durationMinutes : "",
      ]
        .filter(Boolean)
        .join(" · "),
    labels: {
      title: tr("Title"),
      kind: tr("Type"),
      notes: tr("Notes"),
      durationMinutes: tr("Duration"),
      arrangementId: tr("Arrangement"),
      scheduledKey: tr("Key"),
      placeholder: tr("Placeholder"),
    },
    combine: (row, values) => ({ ...row, ...values }),
    copy: (row, id) => {
      copies[id] = row.id;
    },
  }).map((item, position) => ({ ...item, position }));
  const next: Entry = {
    base: server,
    local: { ...server, ...title, revision: server.revision + 1, items },
    copies,
    accessed: Date.now(),
  };
  return { next, differences: merge.differences };
}
// Save the rebased draft before issuing its revision-checked PUT. This lets
// retries recognize a committed batch even if the response was lost.
async function stagePlan(user: string, original: Entry, next: Entry) {
  if (
    !next.local ||
    next.local.items.length > 200 ||
    next.local.items.some((i) => !serviceItemInput.safeParse(fields(i)).success)
  )
    throw new Error(tr("Service item list changed."));
  await store(
    user,
    (a) => {
      const current = a.plans[original.base.id];
      if (
        !current ||
        !same(current.local, original.local) ||
        !same(current.base, original.base)
      )
        throw new Error(tr("Service item list changed."));
      a.plans[original.base.id] = next;
    },
    true,
  );
}

export async function syncPlans(
  user: string,
  send: typeof api = api,
  start?: (items: QueueItem[]) => void,
  onTransient?: () => void,
  onReview?: (service: string, review: Review) => void,
) {
  return exclusive("offline-plans-" + user, async () => {
    const drafts = await store(user, (a) =>
      Object.values(a.plans).filter((e) => e.local),
    );
    start?.(
      drafts.map(({ local }) => ({ id: local!.id, title: local!.title })),
    );
    const failed: ServiceDetail[] = [];
    for (const entry of drafts.sort(
      (a, b) => Number(!!b.base.isTemplate) - Number(!!a.base.isTemplate),
    )) {
      const { base } = entry;
      let local = entry.local;
      if (!local) continue;
      try {
        const path = "/services/" + base.id;
        if (local.items.some((i) => i.arrangementId)) {
          const pending = await pendingSongs(user);
          if (
            pending.some(
              (d) =>
                d.create &&
                local!.items.some(
                  (i) =>
                    i.arrangementId ===
                    (d.edit.kind === "song" ? d.edit.defaultId : d.edit.id),
                ),
            )
          ) {
            onTransient?.();
            failed.push(local);
            continue;
          }
        }
        if (isNewPlan(local)) {
          const groups = groupPayload(local.creation.staffing);
          const { service, staffing } = await send<{
            service: ServiceDetail;
            staffing: StaffingDetail;
          }>(path + "/offline-create", "PUT", {
            heading: {
              ...heading(local),
              serviceTypeId: local.serviceTypeId,
              isTemplate: !!local.isTemplate,
            },
            template: local.creation.template,
            items: local.items.map((i) => ({
              id: i.id,
              copyFrom: entry.copies[i.id],
              item: fields(i),
            })),
            groups,
          });
          if (
            service.id !== base.id ||
            service.archivedAt ||
            !!service.isTemplate !== !!local.isTemplate ||
            !matches(entry, service) ||
            !same(groups, groupPayload(staffing))
          ) {
            failed.push(local);
            continue;
          }
          if (!(await replaceDraft(user, local, service, staffing)))
            throw new Error();
          continue;
        }
        let server = await send<ServiceDetail>(path);
        if (
          server.id !== base.id ||
          server.archivedAt ||
          !!server.isTemplate !== !!base.isTemplate
        ) {
          failed.push(local);
          continue;
        }
        if (local.staffingEdit) {
          if (server.revision === base.revision)
            server = await send<ServiceDetail>(
              path + "/offline",
              "PUT",
              planPayload(entry),
            );
          else if (
            !matches(entry, server) ||
            !same(
              groupPayload(local.staffingEdit),
              groupPayload(await send<StaffingDetail>(path + "/staffing")),
            )
          ) {
            failed.push(local);
            continue;
          }
          if (!(await replaceDraft(user, local, server))) throw new Error();
          continue;
        }
        let current = entry;
        if (!matches(entry, server) && server.revision !== base.revision) {
          const snapshot = server;
          const { next, differences } = mergePlan(entry, snapshot);
          if (differences.length) {
            onReview?.(base.id, {
              differences,
              apply: (answers) =>
                stagePlan(
                  user,
                  entry,
                  mergePlan(entry, snapshot, answers).next,
                ),
            });
            failed.push(local);
            continue;
          }
          await stagePlan(user, entry, next);
          current = next;
          local = next.local!;
        }
        if (!matches(current, server)) {
          server = await send<ServiceDetail>(
            path + "/offline",
            "PUT",
            planPayload(current),
          );
        }
        if (!(await replaceDraft(user, local, server))) throw new Error();
      } catch (error) {
        if (retryable(error)) onTransient?.();
        failed.push(local);
      }
    }
    return failed;
  });
}
export async function discardCreation(user: string, plan: NewPlan) {
  await store(
    user,
    (a) => {
      if (!same(a.plans[plan.id]?.local, plan))
        throw new Error(tr("Service item list changed."));
      delete a.plans[plan.id];
    },
    true,
  );
  planEvents.dispatchEvent(new CustomEvent("discard", { detail: plan.id }));
}
export async function replaceDraft(
  user: string,
  local: ServiceDetail,
  server: ServiceDetail,
  serverStaff?: StaffingDetail,
) {
  const changed = await store(
    user,
    (a) => {
      if (!same(a.plans[local.id]?.local, local)) return false;
      const entry = a.plans[local.id];
      const staff =
        serverStaff ??
        (isNewPlan(local)
          ? local.creation.staffing
          : (entry.local?.staffingEdit ?? entry.staffing));
      const staffing = staff
        ? { ...staff, revision: server.revision }
        : undefined;
      if (server.isTemplate && staffing) {
        a.templates = [
          ...(a.templates ?? []).filter((t) => t.plan.id !== server.id),
          { plan: server, staffing },
        ];
        delete a.plans[local.id];
      } else
        a.plans[local.id] = {
          base: server,
          staffing,
          accessed: Date.now(),
          copies: {},
        };
      return true;
    },
    true,
  );
  if (changed)
    planEvents.dispatchEvent(new CustomEvent("sync", { detail: server }));
  return changed;
}

// Only project items that are actually available in this app's download.
// Moving the visible subset must leave newer, uncached entries in place.
export function projectItems<T extends { id: string }>(
  items: T[],
  plan: ServiceDetail,
) {
  const byId = new Map(items.map((i) => [i.id, i]));
  return plan.items.flatMap((i) => (byId.has(i.id) ? [byId.get(i.id)!] : []));
}
export async function saveOrder(
  user: string,
  id: string,
  revision: number,
  itemIds: string[],
) {
  const plan = await store(
    user,
    (a) => {
      const entry = a.plans[id];
      if (!entry)
        throw new Error(
          tr("This service is not cached on this device. Connect to open it."),
        );
      const current = entry.local ?? entry.base;
      if (current.revision !== revision)
        throw new Error(tr("Service item list changed."));
      const visible = new Set(itemIds);
      let n = 0;
      const ids = current.items.map((i) =>
        visible.has(i.id) ? itemIds[n++] : i.id,
      );
      if (n !== itemIds.length)
        throw new Error(tr("Service item list changed."));
      return localChange(
        entry,
        "/services/" + id + "/order",
        "PUT",
        { revision, itemIds: ids },
        [],
      );
    },
    true,
  );
  queued(user, "plans", plan);
  return plan;
}

// The Slides draft stores editable content against the original snapshot.
// The service order belongs to Plans, even after a slide autosave.
export function restoreSlideOrder(current: Room, edited: Room): Room {
  const byId = new Map(edited.items.map((item) => [item.id, item]));
  return {
    ...edited,
    service: current.service,
    items: current.items.map((item) => ({
      ...(byId.get(item.id) ?? item),
      title: item.title,
    })),
  };
}
