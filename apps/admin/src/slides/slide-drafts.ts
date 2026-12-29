import { t as tr } from "../i18n";
import {
  Merge,
  mergeRows,
  equal,
  type Decision,
  type Difference,
} from "../offline/merge";
import {
  audioActionsFor,
  slideAudioActionsInput,
  customInput,
  maxCustomSlides,
  styleInput,
  type DeckItem,
  type OutputThemeOverrides,
  type Room,
  type SlideAudioActions,
  type ThemeBinding,
} from "@church/slides-model";
import { initialFrame, frameSlides, payload } from "./editor-state";

export type SlideChange = { revision: number } & (
  | { kind: "slides"; data: unknown; sourceHash: string }
  | { kind: "audio-actions"; data: SlideAudioActions }
  | { kind: "output-themes"; overrides: OutputThemeOverrides }
);
export type Draft = {
  version: string;
  changes: { itemId: string; change: SlideChange; base?: SlideChange }[];
};
export type Pending = { room: Room; draft: Draft };
export class SlideConflict extends Error {
  constructor(readonly differences: Difference[] = []) {
    super();
  }
}
export function snapshot(
  item: DeckItem,
  kind: SlideChange["kind"],
): SlideChange {
  const rev = revision(item, kind);
  switch (kind) {
    case "slides":
      return {
        kind,
        revision: rev,
        sourceHash: item.sourceHash,
        data: payload(item, initialFrame(item).document),
      };
    case "audio-actions":
      return { kind, revision: rev, data: audioActionsFor(item) };
    case "output-themes":
      return {
        kind,
        revision: rev,
        overrides: item.outputThemeOverrides ?? {},
      };
  }
}

export function revision(item: DeckItem, kind: SlideChange["kind"]) {
  return kind === "slides"
    ? item.record.revision
    : kind === "audio-actions"
      ? (item.audioRevision ?? 0)
      : (item.outputThemeRevision ?? 0);
}
export function writeChange<T>(
  put: (path: string, body: unknown) => Promise<T>,
  service: string,
  id: string,
  { kind, ...body }: SlideChange,
) {
  return put(
    "/services/" +
      service +
      "/items/" +
      id +
      (kind === "slides" ? "" : "/" + kind),
    body,
  );
}

function update(item: DeckItem, change: SlideChange): DeckItem {
  if (change.kind === "audio-actions")
    return { ...item, audioActions: change.data };
  if (change.kind === "output-themes")
    return { ...item, outputThemeOverrides: change.overrides };
  const song = item.kind === "song";
  const linked = change.data as { style?: unknown; theme?: ThemeBinding };
  const data = song
    ? {
        style: styleInput.parse(linked.style ?? change.data),
        theme: linked.theme,
        sourceHash: change.sourceHash,
      }
    : customInput.parse(change.data);
  const doc = { ...initialFrame(item).document, ...data };
  return {
    ...item,
    style: data.style,
    theme: data.theme,
    slides: frameSlides(item, doc),
    record: { ...item.record, data },
  };
}

export function editRoom(
  room: Room,
  draft: Draft | undefined,
  source: DeckItem,
  change: SlideChange,
): Pending {
  const item = room.items.find((i) => i.id === source.id);
  if (
    !item ||
    room.service.archivedAt ||
    room.service.isTemplate ||
    item.record.key !== source.record.key ||
    item.sourceHash !== source.sourceHash ||
    (change.kind === "slides" &&
      (item.themeStamp !== source.themeStamp ||
        item.sourceHash !== change.sourceHash)) ||
    revision(item, change.kind) !== change.revision
  )
    throw new SlideConflict();
  // A song can appear more than once. Only the layout record is shared.
  const matches = (i: DeckItem) =>
    i.id === item.id ||
    (change.kind === "slides" && i.record.key === item.record.key);
  const items = room.items.map((i) => (matches(i) ? update(i, change) : i));
  const changes = (draft?.changes ?? []).filter(
    (e) =>
      e.change.kind !== change.kind ||
      !items.some((i) => i.id === e.itemId && matches(i)),
  );
  const previous = draft?.changes.find(
    (e) =>
      e.change.kind === change.kind &&
      items.some((i) => i.id === e.itemId && matches(i)),
  );
  // Repeated autosaves must keep the snapshot from before the first edit.
  changes.push({
    itemId: item.id,
    change,
    base: previous ? previous.base : snapshot(item, change.kind),
  });
  return {
    room: { ...room, items },
    draft: {
      version: crypto.getRandomValues(new Uint32Array(4)).join("-"),
      changes,
    },
  };
}

function alreadySaved(item: DeckItem, change: SlideChange) {
  switch (change.kind) {
    case "slides":
      return equal(payload(item, initialFrame(item).document), change.data);
    case "audio-actions":
      return equal(audioActionsFor(item), change.data);
    case "output-themes":
      return equal(item.outputThemeOverrides ?? {}, change.overrides);
  }
}

// Only combine like records. A changed chart source or theme requires the
// original editor because the layout no longer has the same meaning.
function combine(
  merge: Merge,
  item: DeckItem,
  base: SlideChange | undefined,
  local: SlideChange,
): SlideChange {
  const remote = snapshot(item, local.kind);
  if (!base || base.kind !== local.kind) throw new SlideConflict();
  const label = item.title;
  if (
    base.kind === "audio-actions" &&
    local.kind === "audio-actions" &&
    remote.kind === "audio-actions"
  ) {
    const data = merge.fields(
      label + " · " + tr("Actions"),
      base.data,
      local.data,
      remote.data,
    );
    return { ...remote, data: slideAudioActionsInput.parse(data) };
  }
  if (
    base.kind === "output-themes" &&
    local.kind === "output-themes" &&
    remote.kind === "output-themes"
  )
    return {
      ...remote,
      overrides: merge.fields(
        label + " · " + tr("Slide outputs"),
        base.overrides,
        local.overrides,
        remote.overrides,
      ),
    };
  if (
    base.kind !== "slides" ||
    local.kind !== "slides" ||
    remote.kind !== "slides"
  )
    throw new SlideConflict();
  if (item.kind === "song") {
    const data = merge.value(
      label + " · " + tr("Style"),
      base.data,
      local.data,
      remote.data,
    );
    return { ...remote, data };
  }
  const original = customInput.parse(base.data),
    mine = customInput.parse(local.data),
    theirs = customInput.parse(remote.data);
  const slides = mergeRows(merge, original.slides, mine.slides, theirs.slides, {
    label,
    canDuplicate:
      Math.max(mine.slides.length, theirs.slides.length) < maxCustomSlides,
    describe: (slide) => {
      const index = original.slides.findIndex((s) => s.id === slide.id);
      return [
        index >= 0 ? tr("Slide {v0}", { v0: index + 1 }) : "",
        slide.text || slide.reference || tr("Media"),
      ]
        .filter(Boolean)
        .join(" · ");
    },
    project: ({ id, ...rest }) => rest,
    combine: (row, values) => ({ ...row, ...values }),
    labels: {
      text: tr("Text"),
      media: tr("Media"),
      reference: tr("Reference"),
      bounds: tr("Bounding box"),
    },
  });
  const layout = (d: typeof original) => ({ style: d.style, theme: d.theme });
  const style = merge.value(
    label + " · " + tr("Style"),
    layout(original),
    layout(mine),
    layout(theirs),
  );
  const audio = merge.value(
    label + " · " + tr("Audio"),
    original.audio,
    mine.audio,
    theirs.audio,
  );
  return {
    ...remote,
    data: customInput.parse({ ...style, slides, ...(audio ? { audio } : {}) }),
  };
}

export function reconcileDraft(
  { room, draft }: Pending,
  server: Room,
  answers?: Decision[],
) {
  if (
    server.service.id !== room.service.id ||
    server.service.archivedAt ||
    server.service.isTemplate
  )
    throw new SlideConflict();
  const merge = new Merge(answers);
  const changes: Draft["changes"] = [];
  for (const { itemId, change, base } of draft.changes) {
    const local = room.items.find((i) => i.id === itemId);
    const remote = server.items.find((i) => i.id === itemId);
    if (
      !local ||
      !remote ||
      local.record.key !== remote.record.key ||
      local.sourceHash !== remote.sourceHash ||
      local.kind !== remote.kind ||
      local.arrangementId !== remote.arrangementId
    )
      throw new SlideConflict();
    if (alreadySaved(remote, change)) continue;
    if (change.kind === "slides" && local.themeStamp !== remote.themeStamp)
      throw new SlideConflict();
    const next =
      revision(remote, change.kind) === change.revision
        ? change
        : combine(merge, remote, base, change);
    if (!alreadySaved(remote, next))
      changes.push({
        itemId,
        change: next,
        base: snapshot(remote, change.kind),
      });
  }
  if (merge.differences.length && !answers)
    throw new SlideConflict(merge.differences);
  changes.sort(
    (a, b) =>
      Number(b.change.kind === "slides") - Number(a.change.kind === "slides"),
  );
  let items = server.items;
  for (const { itemId, change } of changes) {
    const key = items.find((i) => i.id === itemId)!.record.key;
    items = items.map((i) =>
      i.id === itemId || (change.kind === "slides" && i.record.key === key)
        ? update(i, change)
        : i,
    );
  }
  // Cues must still target existing slides after applying both sides.
  for (const item of items) {
    if (
      !changes.some(
        (c) => c.itemId === item.id && c.change.kind !== "output-themes",
      )
    )
      continue;
    const actions = audioActionsFor(item),
      loop = actions.timing?.loop;
    const ids = [
      actions.startSlideId,
      actions.stopSlideId,
      loop?.first,
      loop?.last,
      ...Object.keys(actions.timing?.slides ?? {}),
    ];
    if (ids.some((id) => id && !item.slides.some((s) => s.id === id)))
      throw new SlideConflict();
  }
  return {
    room: { ...server, items },
    draft: {
      version: crypto.getRandomValues(new Uint32Array(4)).join("-"),
      changes,
    },
  };
}

export async function syncDraft(
  pending: Pending,
  read: () => Promise<Room>,
  put: (path: string, body: unknown) => Promise<unknown>,
) {
  const server = await read();
  // Preflight every item before the first write. Each write still checks the
  // revision used to compute this merge.
  const { draft } = reconcileDraft(pending, server);
  for (const { itemId, change } of draft.changes)
    await writeChange(put, server.service.id, itemId, change);
  return draft.changes.length ? read() : server;
}
