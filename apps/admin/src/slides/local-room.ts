import type { ServiceDetail, ServicePlan } from "@church/planning-model";
import { parseSong, withLocalLyrics } from "./local-lyrics";
import {
  churchDefaultThemeId,
  defaultStyle,
  withReconciledTimings,
  lyricSlides,
  resolveThemeStyle,
  songRecordKey,
  type Room,
  type ThemeCatalog,
  type DeckItem,
} from "@church/slides-model";
import { fileKey } from "../platform/files";
import { readCatalog } from "../offline/catalog";
import { planLibrary } from "../offline/plans";
import { cachedSongs } from "../offline/songs";
import { offlinePresentations } from "./offline-presentation";

// Re-resolve inherited styles for cached items without changing the server
// revision captured for conflict detection.
export function applyLocalThemes(room: Room, catalog: ThemeCatalog): Room {
  const byId = new Map(catalog.themes.map((t) => [t.id, t.style]));
  return {
    ...room,
    outputThemes: { ...room.outputThemes, ...Object.fromEntries(byId) },
    items: room.items.map((item) => {
      const binding = item.theme;
      if (!binding) return item;
      const id =
        (binding.useServiceTypeDefault
          ? item.serviceDefaultThemeId
          : undefined) ??
        binding.themeId ??
        catalog.defaultThemeId;
      const base = byId.get(id);
      if (!base) return item;
      const style = resolveThemeStyle(item.style, binding, base);
      return {
        ...item,
        style,
        themeBase: base,
        slides:
          item.kind === "song" ? lyricSlides(item.lines, style) : item.slides,
      };
    }),
  };
}
export function summary(plan: ServiceDetail): ServicePlan {
  const {
    id,
    title,
    serviceTypeId,
    serviceDate,
    startTime,
    location,
    revision,
    updatedAt,
    archivedAt,
  } = plan;
  return {
    notes: plan.notes,
    id,
    title,
    serviceTypeId,
    serviceDate,
    startTime,
    location,
    revision,
    updatedAt,
    archivedAt,
  };
}
const record = (key: string) => ({
  key,
  revision: 0,
  data: null,
  updatedAt: "",
  updatedBy: "",
});
export async function slidePlanSongs(user: string, canReadSongs: boolean) {
  const { songs } = await planLibrary(user, canReadSongs);
  // A partial download can leave the planning index ahead of the lyric cache.
  // Only offer arrangements we can turn into a deck on this device.
  const available = canReadSongs
    ? new Set(
        (await cachedSongs(user)).flatMap((s) =>
          s.arrangements.map((a) => a.id),
        ),
      )
    : undefined;
  return songs.flatMap((song) => {
    const arrangements = song.arrangements.filter((a) =>
      available ? available.has(a.id) : a.chart !== undefined,
    );
    return arrangements.length ? [{ ...song, arrangements }] : [];
  });
}

export async function localRoom(
  user: string,
  plan: ServiceDetail,
  canReadSongs: boolean,
  existing?: Room | null,
): Promise<Room> {
  const priorItems = new Map(existing?.items.map((item) => [item.id, item]));
  function priorItem(item: ServiceDetail["items"][number]) {
    const prior = priorItems.get(item.id);
    return prior &&
      prior.kind === item.kind &&
      prior.arrangementId === item.arrangementId
      ? prior
      : undefined;
  }
  const [types, catalog, songs] = await Promise.all([
    readCatalog(user, "types"),
    readCatalog(user, "themes"),
    plan.items.some(
      (i) =>
        i.arrangementId &&
        (!priorItem(i) ||
          (priorItem(i)?.scheduledKey ?? null) !== (i.scheduledKey ?? null)),
    )
      ? canReadSongs
        ? cachedSongs(user)
        : slidePlanSongs(user, false)
      : [],
  ]);
  const type = types?.types.find((t) => t.id === plan.serviceTypeId);
  const themeId = type?.defaultThemeId ?? churchDefaultThemeId;
  const base = catalog?.themes.find((t) => t.id === themeId);
  const theme = {
    themeId,
    overrides: {},
    ...(plan.serviceTypeId ? { useServiceTypeDefault: true } : {}),
  };
  const style = base
    ? resolveThemeStyle(defaultStyle, theme, base.style)
    : defaultStyle;
  const themeStamp = base
    ? await fileKey(JSON.stringify([base.id, base.revision, 0]))
    : undefined;
  const parts = new Map(
    songs.flatMap((s) => s.arrangements.map((a) => [a.id, a] as const)),
  );
  const items: DeckItem[] = [];
  for (const item of plan.items) {
    const title = item.title || item.songTitle || "";
    const prior = priorItem(item);
    if (prior) {
      const part = item.arrangementId
        ? parts.get(item.arrangementId)
        : undefined;
      if (
        part?.chart !== undefined &&
        (prior.scheduledKey ?? null) !== (item.scheduledKey ?? null)
      ) {
        const projected = (await parseSong(part.chart, part.musicalKey))(
          item.scheduledKey,
        );
        items.push({
          ...prior,
          title: title || prior.title,
          scheduledKey: item.scheduledKey,
          ...projected,
          slides: lyricSlides(projected.lines, prior.style),
        });
      } else items.push({ ...prior, title: title || prior.title });
      continue;
    }
    const part = item.arrangementId ? parts.get(item.arrangementId) : undefined;
    if (item.arrangementId && (!part || part.chart === undefined)) continue;
    const chart = part?.chart ?? null;
    const target = item.scheduledKey;
    const { lines, warnings, sourceHash } = (
      await parseSong(chart, part?.musicalKey)
    )(target);
    items.push({
      id: item.id,
      title,
      kind: item.kind,
      arrangementId: item.arrangementId ?? null,
      albumArtVersion: item.albumArtVersion,
      songId: item.songId,
      scheduledKey: target,
      sourceHash,
      serviceDefaultThemeId: plan.serviceTypeId ? themeId : undefined,
      theme,
      themeBase: base?.style,
      themeStamp,
      record: record(
        item.arrangementId
          ? songRecordKey(item.arrangementId, plan.serviceTypeId)
          : "item:" + item.id,
      ),
      style,
      lines,
      warnings,
      slides: item.kind === "song" ? lyricSlides(lines, style) : [],
    });
  }
  const room: Room = {
    peers: [],
    live: record("live:" + plan.id),
    ...(existing && withReconciledTimings(existing, items)),
    service: {
      ...existing?.service,
      id: plan.id,
      title: plan.title,
      serviceTypeId: plan.serviceTypeId,
      serviceDate: plan.serviceDate,
      serviceTypeName:
        type?.name ??
        (existing?.service.serviceTypeId === plan.serviceTypeId
          ? existing?.service.serviceTypeName
          : undefined),
      revision: plan.revision,
      archivedAt: plan.archivedAt,
    },
    items,
  };
  if (!existing) await offlinePresentations.put(user, summary(plan), room);
  else await offlinePresentations.addMissing(user, room);
  return existing && canReadSongs ? withLocalLyrics(user, room) : room;
}
