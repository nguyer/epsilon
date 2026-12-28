import { warmMediaPreviews } from "./media-previews";
import { incremental } from "./delta";
import { equal as same } from "./merge";
import {
  mediaUrl,
  churchDefaultThemeId,
  type MediaAssetReference,
  type ThemeCatalog,
  type SlideTheme,
} from "@church/slides-model";
import type { ServiceTypeCatalog } from "../ServiceTypeManager";
import type { Data as People } from "../People";
import { api, ApiError } from "../api";
import { createBrowserId } from "../browser-id";
import { t as tr } from "../i18n";
import { exclusive, catalogIndex } from "../platform/files";
import { cachedAsset, putAsset, releaseUpload } from "../slides/assets";
import { validateMediaUpload } from "../media-upload";
import { accountStore } from "./account-store";
import { retryable } from "./sync-state";

type Folder = { id: string; name: string; parentId: string | null };
type Asset = MediaAssetReference & {
  name: string;
  mime: string;
  bytes: number;
  folderId: string | null;
};
type Media = { folders: Folder[]; assets: Asset[]; mediaUploadLimitMb: number };
type Tables = {
  people: People;
  media: Media;
  themes: ThemeCatalog;
  types: ServiceTypeCatalog;
};
type Area = keyof Tables;
const endpoints = {
  people: "/people",
  media: "/media/catalog",
  themes: "/slides/themes",
  types: "/service-types",
};
type Job = {
  id: string;
  area: Area;
  path: string;
  method: string;
  body: unknown;
  title: string;
  created?: string;
  file?: Asset;
  before?: unknown;
  after?: unknown;
  error?: string;
  started: number;
};
type State = Partial<Tables> & { jobs: Job[]; attachments?: never };
const store = accountStore<State>("epsilon-catalog", catalogIndex, () => ({
  jobs: [],
}));
export const catalogEvents = new EventTarget();
export const catalogJobs = (user: string) => store(user, (a) => a.jobs);
export function readCatalog<K extends Area>(user: string, key: K) {
  return store(user, (a) => a[key] as Tables[K] | undefined);
}
export function rememberCatalog<K extends Area>(
  user: string,
  key: K,
  value: Tables[K],
) {
  return store(
    user,
    (a) => {
      if (!a.jobs.some((j) => j.area === key))
        Object.assign(a, { [key]: value });
      return a[key] as Tables[K];
    },
    true,
  );
}
export async function refreshCatalog<K extends Area>(
  user: string,
  key: K,
  signal?: AbortSignal,
  previewSignal = signal,
) {
  const value = await incremental<Tables[K]>(
    endpoints[key],
    await readCatalog(user, key).catch(() => undefined),
    signal,
  );
  signal?.throwIfAborted();
  const saved = await rememberCatalog(user, key, value);
  if (key === "media")
    void warmMediaPreviews((saved as Media).assets, previewSignal).catch(
      () => {},
    );
  return saved;
}
function unavailable(): never {
  throw new Error(tr("Open this page online first."));
}
function invalid(): never {
  throw new Error(tr("The request could not be completed"));
}
function snapshot(a: Partial<Tables>, job: Job) {
  const [, area, kind, id] = job.path.split("/");
  if (area === "people") {
    if (kind === "users")
      return a.people?.members
        .filter((m) => m.userId === id)
        .map((m) => [m.groupId, [...m.roleIds].sort()])
        .sort();
    return (kind === "groups" ? a.people?.groups : a.people?.roles)?.find(
      (g) => g.id === id,
    )?.name;
  }
  if (area === "media") {
    if (kind === "items")
      return (job.body as { items: MediaAssetReference[] }).items.map((i) => {
        const row = [...a.media!.folders, ...a.media!.assets].find(
          (r) => r.id === i.id,
        );
        return row && ("folderId" in row ? row.folderId : row.parentId);
      });
    return [...a.media!.folders, ...a.media!.assets].find((r) => r.id === id)
      ?.name;
  }
  const row =
    area === "slides"
      ? a.themes?.themes.find((t) => t.id === id)
      : a.types?.types.find((t) => t.id === kind);
  return (
    row && [
      row.revision,
      row.name,
      "style" in row ? row.style : row.defaultThemeId,
    ]
  );
}
function write<T>(
  user: string,
  area: Area,
  path: string,
  method: string,
  body: unknown,
  title: string,
  apply: (a: State, job: Job) => T,
) {
  return store(
    user,
    (a) => {
      const job: Job = {
        area,
        path,
        method,
        body,
        title,
        id: createBrowserId(),
        started: Date.now(),
      };
      if (method !== "POST" || path.endsWith("/move"))
        job.before = snapshot(a, job);
      const result = apply(a, job);
      if (!job.created) job.after = snapshot(a, job);
      a.jobs.push(job);
      return result;
    },
    true,
  ).then((result) => {
    catalogEvents.dispatchEvent(new Event("queued"));
    return result;
  });
}
export async function peopleRequest(
  user: string,
  path: string,
  method = "GET",
  body?: unknown,
) {
  if (!path && method === "GET")
    return (await readCatalog(user, "people")) ?? unavailable();
  const [, resource, id, tail] = path.split("/");
  const name = String((body as { name?: string })?.name ?? "").trim();
  const members =
    resource === "users" && tail === "memberships" && method === "PUT";
  const data = members
    ? (body as People["members"]).map(({ groupId, roleIds }) => ({
        groupId,
        roleIds,
      }))
    : { name };
  if (!members && (!name || name.length > 100)) invalid();
  return write(
    user,
    "people",
    "/people" + path,
    method,
    data,
    name || tr("Groups and roles"),
    (a, j) => {
      const p = a.people ?? unavailable();
      if (members) {
        p.members = [
          ...p.members.filter((m) => m.userId !== id),
          ...(data as Omit<People["members"][number], "userId">[]).map((m) => ({
            ...m,
            userId: id,
          })),
        ];
        return { ok: true };
      }
      if (method === "POST" && resource === "groups") {
        j.created = j.id;
        j.body = { id: j.id, name };
        const row = { id: j.id, name };
        if (tail === "roles") p.roles.push({ ...row, groupId: id });
        else p.groups.push(row);
        return row;
      }
      if (method !== "PUT" || !["groups", "roles"].includes(resource))
        invalid();
      const row =
        (resource === "groups" ? p.groups : p.roles).find((r) => r.id === id) ??
        invalid();
      row.name = name;
      return row;
    },
  );
}
export async function themeRequest(
  user: string,
  path: string,
  method: string,
  data?: unknown,
) {
  if (method === "GET")
    return (await readCatalog(user, "themes")) ?? unavailable();
  const { name, style, revision } = data as SlideTheme;
  if (method === "DELETE" || !name?.trim() || !style) invalid();
  return write(user, "themes", "/slides" + path, method, data, name, (a, j) => {
    const c = a.themes ?? unavailable();
    const old = c.themes.find((t) => path === "/themes/" + t.id);
    if (method === "POST") {
      j.created = j.id;
      j.body = { id: j.id, name, style };
    } else if (!old || old.revision !== revision) invalid();
    const row = {
      id: old?.id ?? j.id,
      name: name.trim(),
      style,
      revision: (old?.revision ?? 0) + 1,
      updatedBy: "",
      updatedAt: new Date().toISOString(),
    };
    c.themes = [...c.themes.filter((t) => t.id !== row.id), row];
    if (a.types)
      a.types.themes = [
        ...a.types.themes.filter((t) => t.id !== row.id),
        { id: row.id, name: row.name },
      ];
    c.revision++;
    return row;
  });
}
export async function typeRequest(
  user: string,
  path: string,
  method: string,
  body: {
    name: string;
    createTheme?: boolean;
    defaultThemeId?: string;
    revision?: number;
  },
) {
  return write(user, "types", path, method, body, body.name, (a, j) => {
    const c = a.types ?? unavailable();
    const old = c.types.find((t) => path === "/service-types/" + t.id);
    const defaultThemeId = body.createTheme
      ? createBrowserId()
      : (body.defaultThemeId ?? churchDefaultThemeId);
    if (method === "POST") {
      j.created = j.id;
      j.body = {
        ...body,
        id: j.id,
        ...(body.createTheme ? { themeId: defaultThemeId } : {}),
      };
      if (body.createTheme) {
        c.themes.push({ id: defaultThemeId, name: body.name });
        const base = a.themes?.themes.find(
          (t) => t.id === churchDefaultThemeId,
        );
        if (base && a.themes)
          a.themes.themes.push({
            ...base,
            id: defaultThemeId,
            name: body.name,
            revision: 1,
          });
      }
    } else if (!old || old.revision !== body.revision) invalid();
    const row = {
      id: old?.id ?? j.id,
      name: body.name.trim(),
      defaultThemeId,
      revision: (old?.revision ?? 0) + 1,
    };
    c.types = [...c.types.filter((t) => t.id !== row.id), row];
    return row;
  });
}
export async function mediaRequest<T>(
  user: string,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const url = new URL(path, "https://epsilon.local");
  const parent = url.searchParams.get("folderId");
  if (method === "GET") {
    const m = (await readCatalog(user, "media")) ?? unavailable();
    if (url.pathname === "/media/folders") return m.folders as T;
    if (url.pathname === "/media/upload-limit")
      return { mediaUploadLimitMb: m.mediaUploadLimitMb } as T;
    if (url.pathname !== "/media") invalid();
    const breadcrumbs: Folder[] = [];
    let cursor = parent;
    while (cursor) {
      const row = m.folders.find((f) => f.id === cursor) ?? invalid();
      if (breadcrumbs.includes(row)) invalid();
      breadcrumbs.unshift(row);
      cursor = row.parentId;
    }
    const kind = url.searchParams.get("kind");
    return {
      breadcrumbs,
      folders: m.folders.filter((f) => f.parentId === parent),
      assets: m.assets.filter(
        (f) =>
          f.folderId === parent &&
          (!kind ||
            kind === "all" ||
            kind === f.kind ||
            (kind === "slides" && f.kind !== "audio") ||
            (kind === "visual" && ["image", "video"].includes(f.kind))),
      ),
    } as T;
  }
  if (url.pathname === "/media/assets" && body instanceof FormData) {
    const file = body.get("file") as File;
    const media = (await readCatalog(user, "media")) ?? unavailable();
    validateMediaUpload([file], media.mediaUploadLimitMb);
    const mime = file.type;
    const kind = mime === "application/pdf" ? "pdf" : mime.split("/")[0];
    if (!file.size || !["image", "video", "audio", "pdf"].includes(kind))
      throw new Error(tr("Unsupported file type"));
    const asset: Asset = {
      id: createBrowserId(),
      name: file.name,
      kind: kind as Asset["kind"],
      mime,
      bytes: file.size,
      folderId: parent,
    };
    const key = mediaUrl(asset);
    if (!(await putAsset(key, file, undefined, true)))
      throw new Error(tr("Upload failed."));
    try {
      return await write(
        user,
        "media",
        path + (url.search ? "&" : "?") + "id=" + asset.id,
        method,
        null,
        file.name,
        (a, j) => {
          j.file = asset;
          j.created = asset.id;
          a.media!.assets.push(asset);
          return asset as T;
        },
      );
    } catch (e) {
      await releaseUpload(key, true);
      throw e;
    }
  }
  const d = body as {
    name: string;
    parentId: string | null;
    folderId: string | null;
    items: { id: string; kind: string }[];
  };
  return write(
    user,
    "media",
    path,
    method,
    body,
    d.name || tr("Move"),
    (a, j) => {
      const m = a.media ?? unavailable();
      if (path === "/media/folders") {
        const row = { id: j.id, name: d.name.trim(), parentId: d.parentId };
        j.created = j.id;
        j.body = row;
        m.folders.push(row);
        return row as T;
      }
      if (path === "/media/items/move") {
        for (const i of d.items) {
          const target =
            [...m.folders, ...m.assets].find((r) => r.id === i.id) ?? invalid();
          if ("folderId" in target) target.folderId = d.folderId;
          else {
            let cursor = d.folderId;
            const seen = new Set([target.id]);
            while (cursor) {
              if (seen.has(cursor)) invalid();
              seen.add(cursor);
              cursor = m.folders.find((r) => r.id === cursor)?.parentId ?? null;
            }
            target.parentId = d.folderId;
          }
        }
        return {} as T;
      }
      if (method !== "PATCH") invalid();
      const row =
        [...m.folders, ...m.assets].find((r) => path.endsWith("/" + r.id)) ??
        invalid();
      row.name = d.name.trim();
      return row as T;
    },
  );
}
function exists(a: Partial<Tables>, id: string) {
  return [
    a.people?.groups,
    a.people?.roles,
    a.types?.types,
    a.themes?.themes,
    a.media?.folders,
    a.media?.assets,
  ].some((rows) => rows?.some((r) => r.id === id));
}
function sendFile(job: Job, data: FormData, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api" + job.path);
    const stop = () => xhr.abort();
    signal.addEventListener("abort", stop, { once: true });
    xhr.onloadend = () => signal.removeEventListener("abort", stop);
    xhr.onerror = () => reject(new TypeError(tr("Upload failed.")));
    xhr.onabort = () => reject(signal.reason);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new ApiError(tr("Upload failed."), xhr.status));
    let previous = -1;
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.floor((event.loaded / event.total) * 100);
      if (percent === previous) return;
      previous = percent;
      catalogEvents.dispatchEvent(
        new CustomEvent("upload", { detail: { id: job.id, percent } }),
      );
    };
    xhr.send(data);
  });
}
export async function syncCatalog(
  user: string,
  signal: AbortSignal,
  send: typeof api = api,
) {
  return exclusive("catalog-" + user, async () => {
    let transient = false;
    const blocked = new Set<Area>();
    // One index is enough to detect lost responses for an entire batch of new files.
    let mediaIndex: Media | undefined;
    for (const job of await catalogJobs(user)) {
      signal.throwIfAborted();
      if (
        blocked.has(job.area) ||
        (job.area === "themes" &&
          (blocked.has("media") || blocked.has("types"))) ||
        (job.area === "types" && blocked.has("themes"))
      )
        continue;
      try {
        const remote: Partial<Tables> = {
          [job.area]:
            (job.created && job.area === "media" ? mediaIndex : undefined) ??
            (await send(
              endpoints[job.area],
              "GET",
              undefined,
              AbortSignal.any([signal, AbortSignal.timeout(20000)]),
            )),
        };
        if (remote.media) mediaIndex = remote.media;
        const current = snapshot(remote, job);
        if (
          job.created ? !exists(remote, job.created) : !same(current, job.after)
        ) {
          if (!job.created && !same(current, job.before))
            throw new ApiError(tr("This item changed on the server."), 409);
          let body = job.body;
          if (job.file) {
            const blob = await cachedAsset(mediaUrl(job.file));
            if (!blob || blob.size !== job.file.bytes)
              throw new ApiError(tr("Upload failed."), 400);
            const form = new FormData();
            form.append("file", blob, job.file.name);
            body = form;
          }
          const timeout = AbortSignal.any([
            signal,
            AbortSignal.timeout(job.file ? 600000 : 30000),
          ]);
          if (
            job.file &&
            send === api &&
            typeof XMLHttpRequest !== "undefined" &&
            body instanceof FormData
          )
            await sendFile(job, body, timeout);
          else await send(job.path, job.method, body, timeout);
        }
        await store(
          user,
          (a) => {
            a.jobs = a.jobs.filter((j) => j.id !== job.id);
          },
          true,
        );
        if (job.file) await releaseUpload(mediaUrl(job.file));
        catalogEvents.dispatchEvent(new Event("progress"));
      } catch (error) {
        if (signal.aborted) throw error;
        blocked.add(job.area);
        if (retryable(error)) {
          transient = true;
          continue;
        }
        await store(
          user,
          (a) => {
            const j = a.jobs.find((j) => j.id === job.id);
            if (j) j.error = (error as Error).message;
          },
          true,
        );
      }
    }
    return transient;
  });
}

export async function discardCatalog(user: string, area: Area) {
  await exclusive("catalog-" + user, async () => {
    const remote = await api(endpoints[area]);
    const removed = await store(
      user,
      (a) => {
        const rows = a.jobs.filter((j) => j.area === area);
        a.jobs = a.jobs.filter((j) => j.area !== area);
        Object.assign(a, { [area]: remote });
        return rows;
      },
      true,
    );
    for (const j of removed)
      if (j.file) await releaseUpload(mediaUrl(j.file), true);
  });
  catalogEvents.dispatchEvent(new Event("queued"));
}
