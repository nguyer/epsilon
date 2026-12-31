import { randomUUID } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  mcpPlanPreviews,
  mediaAssets,
  mcpSlideActivity,
  type Database,
} from "@church/database";
import {
  churchDefaultThemeId,
  customInput,
  mediaReference,
  resolveThemeStyle,
  slideBoxInput,
  styleInput,
  themeAppearanceInput,
  themeOverridesInput,
  watermarkInput,
  type DeckItem,
  type ThemeOverrides,
  type MediaReference,
} from "@church/slides-model";
import { loadPresentation, saveSlideRecord } from "../modules/slides.js";
import { themeCatalog, saveSlideTheme } from "../modules/slide-themes.js";
import { visibleServices } from "../modules/service-visibility.js";
import { RequestError } from "../modules/planning.js";
import { digest } from "./management.js";
import {
  simulate,
  consumePreview,
  previewChanges,
  type Tx,
} from "./previews.js";
import type { mcpViewer } from "./oauth.js";

type Viewer = NonNullable<Awaited<ReturnType<typeof mcpViewer>>>;
const reject = (message: string): never => {
  throw new RequestError(400, message);
};
const stale = "The presentation or theme changed. Reload and preview again.";
const uuid = z.uuid();
const name = z.string().trim().min(1).max(100);
const revision = z.number().int().nonnegative();
const fields = themeAppearanceInput.shape;
// A patch must never fill in omitted properties with the theme defaults.
export const appearance = z
  .strictObject({
    font: z
      .string()
      .max(128)
      .describe("Local font ID such as cmg-sans, or google:Barlow"),
    fontSize: fields.fontSize.removeDefault(),
    fontWeight: fields.fontWeight.removeDefault(),
    bold: z.boolean(),
    italic: z.boolean(),
    allCaps: z.boolean(),
    lineHeight: fields.lineHeight.removeDefault(),
    align: fields.align.removeDefault(),
    verticalAlign: fields.verticalAlign.removeDefault(),
    linesPerSlide: fields.linesPerSlide.removeDefault(),
    foreground: fields.foreground.removeDefault(),
    background: fields.background
      .removeDefault()
      .describe(
        "Solid hex color. Set backgroundMedia to null to clear an existing image or video.",
      ),
    backgroundMedia: mediaReference.nullable(),
    watermark: watermarkInput.nullable(),
    textBox: slideBoxInput.nullable(),
    shrinkWithoutWrapping: z.boolean(),
    dropShadow: z.boolean(),
    shadowAngle: fields.shadowAngle.removeDefault(),
    shadowOffset: fields.shadowOffset.removeDefault(),
    shadowBlur: fields.shadowBlur.removeDefault(),
    textOutline: z.boolean(),
    outlineColor: fields.outlineColor.removeDefault(),
    outlineWidth: fields.outlineWidth.removeDefault(),
    textBackground: fields.textBackground.removeDefault(),
    textBackgroundOpacity: fields.textBackgroundOpacity.removeDefault(),
    contentTransition: fields.contentTransition.removeDefault(),
    contentTransitionMs: fields.contentTransitionMs.removeDefault(),
    backgroundTransition: fields.backgroundTransition.removeDefault(),
    backgroundTransitionMs: fields.backgroundTransitionMs.removeDefault(),
  })
  .partial();
const text = z.string().trim().min(1).max(2000);
const position = z
  .number()
  .int()
  .min(1)
  .max(50)
  .describe("One-based position after earlier changes");
const edit = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("add_text"),
    text,
    position: position.optional(),
  }),
  z.strictObject({
    action: z.literal("add_media"),
    media: mediaReference,
    position: position.optional(),
  }),
  z.strictObject({ action: z.literal("edit_text"), slideId: uuid, text }),
  z.strictObject({ action: z.literal("move"), slideId: uuid, position }),
  z.strictObject({ action: z.literal("remove"), slideId: uuid }),
]);
export const slideProposal = z.strictObject({
  target: z.strictObject({
    action: z.literal("edit_item"),
    serviceId: uuid,
    itemId: uuid,
    revision,
  }),
  themeId: uuid
    .nullable()
    .optional()
    .describe(
      "Set a theme, or null to follow the service default. Selecting a theme clears previous appearance overrides.",
    ),
  style: appearance.optional(),
  changes: z.array(edit).max(50).optional(),
});
export const themeProposal = z.strictObject({
  target: z.discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("create_theme"),
      name,
      copyFrom: uuid.optional(),
    }),
    z.strictObject({
      action: z.literal("edit_theme"),
      themeId: uuid,
      revision: revision.min(1),
      name: name.optional(),
    }),
  ]),
  style: appearance.optional(),
});
const slideStored = slideProposal.extend({ ids: z.array(uuid) });
const themeStored = themeProposal.extend({ id: uuid });
type SlideInput = z.infer<typeof slideStored>;
type ThemeInput = z.infer<typeof themeStored>;

async function checkMedia(tx: Tx, viewer: Viewer, ref?: MediaReference | null) {
  if (!ref) return;
  if (!viewer.permissions.includes("media"))
    reject("Allow Media folders and file details to select media.");
  const [asset] = await tx
    .select({ id: mediaAssets.id, name: mediaAssets.name })
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.id, ref.id),
        eq(mediaAssets.kind, ref.kind),
        isNull(mediaAssets.deletedAt),
      ),
    )
    .for("share");
  if (!asset)
    reject("Choose an available image or video of the specified type.");
  return asset;
}
async function patchStyle(
  tx: Tx,
  viewer: Viewer,
  input?: z.infer<typeof appearance>,
) {
  const patch = themeOverridesInput.parse(input ?? {});
  await checkMedia(tx, viewer, patch.backgroundMedia);
  await checkMedia(tx, viewer, patch.watermark?.image);
  return patch;
}
export function mergeStyle(base: object, patch: ThemeOverrides) {
  const merged: Record<string, unknown> = { ...base, ...patch };
  for (const key of ["backgroundMedia", "textBox", "watermark"])
    if (merged[key] === null) delete merged[key];
  return merged;
}
function summary(item: DeckItem) {
  return {
    itemId: item.id,
    title: item.title,
    revision: item.record.revision,
    theme: item.theme,
    style: item.style,
    slides: item.slides.map(
      ({ id, text, media, reference, section, bounds }) => ({
        id,
        text,
        media,
        reference,
        section,
        bounds,
      }),
    ),
    scope: item.arrangementId
      ? "Shared by this arrangement across services of the same service type."
      : "This service item only.",
  };
}
async function editItem(tx: Tx, viewer: Viewer, input: SlideInput) {
  const { target, changes = [], ids } = input;
  const read = () =>
    loadPresentation(tx, target.serviceId, visibleServices(viewer));
  const { service, items, catalog } = await read();
  const item = items.find((i) => i.id === target.itemId);
  if (!item || item.record.revision !== target.revision) return reject(stale);
  if (service.archivedAt) reject("Restore the service before editing slides.");
  if (
    !changes.length &&
    input.themeId === undefined &&
    !Object.keys(input.style ?? {}).length
  )
    reject("Specify a slide or style change.");
  if (item.kind === "song" && !viewer.permissions.includes("songsWrite"))
    reject("Songs write access is required to edit song slides.");
  if (item.kind === "song" && changes.length)
    reject(
      "Song lyrics and order come from ChordPro. Only change styling here.",
    );
  if (item.kind === "song" && !item.arrangementId)
    reject("Select an arrangement before styling a song.");
  const patch = await patchStyle(tx, viewer, input.style);
  let theme = item.theme;
  if (input.themeId !== undefined) {
    theme = {
      themeId:
        input.themeId ?? item.serviceDefaultThemeId ?? churchDefaultThemeId,
      useServiceTypeDefault: input.themeId === null,
      overrides: {},
    };
  }
  let style = item.style;
  if (theme) {
    const base = catalog.themes.find((t) => t.id === theme?.themeId);
    if (!base) return reject("Choose an available theme.");
    theme = { ...theme, overrides: { ...theme.overrides, ...patch } };
    style = resolveThemeStyle(style, theme, base.style);
  } else style = styleInput.parse(mergeStyle(style, patch));
  let data: unknown;
  if (item.kind === "song") {
    const saved = item.record.data as { sourceHash?: string } | null;
    if (saved?.sourceHash && saved.sourceHash !== item.sourceHash)
      reject(
        "Review the changed chart and slide breaks in Slides before editing.",
      );
    data = { sourceHash: item.sourceHash, style, theme };
  } else {
    const custom = customInput.parse(item.record.data ?? { slides: [], style });
    const slides = custom.slides;
    for (const [index, change] of changes.entries()) {
      if (change.action === "add_text" || change.action === "add_media") {
        const at = (change.position ?? slides.length + 1) - 1;
        if (at > slides.length) reject("Slide position is outside the item.");
        if (change.action === "add_media")
          await checkMedia(tx, viewer, change.media);
        slides.splice(
          at,
          0,
          change.action === "add_text"
            ? { id: ids[index], text: change.text }
            : { id: ids[index], media: change.media, text: "" },
        );
        continue;
      }
      const at = slides.findIndex((s) => s.id === change.slideId);
      if (at < 0) reject("Slide not found in this item.");
      const slide = slides[at];
      if (change.action === "edit_text") {
        if (
          slide.media ||
          slide.reference !== undefined ||
          item.audioActions?.timing?.slides[slide.id]?.countdown
        )
          reject("Only ordinary text slides can be rewritten.");
        slide.text = change.text;
      } else if (change.action === "move") {
        if (change.position > slides.length)
          reject("Slide position is outside the item.");
        slides.splice(at, 1);
        slides.splice(change.position - 1, 0, slide);
      } else {
        const actions = item.audioActions;
        if (
          actions?.timing?.slides[slide.id] ||
          [
            actions?.startSlideId,
            actions?.stopSlideId,
            actions?.timing?.loop?.first,
            actions?.timing?.loop?.last,
          ].includes(slide.id)
        )
          reject("Clear this slide's actions in Slides before removing it.");
        slides.splice(at, 1);
      }
    }
    data = customInput.parse({ ...custom, slides, style, theme });
  }
  await saveSlideRecord(
    tx,
    item.record.key,
    target.revision,
    data,
    viewer.name,
  );
  const updated = (await read()).items.find((i) => i.id === target.itemId);
  if (!updated) return reject(stale);
  return {
    before: summary(item),
    after: summary(updated),
    target: item.record.key,
    operations: [target.action, ...changes.map((c) => c.action)],
    dependencies: [
      service.revision,
      item.sourceHash,
      item.themeStamp,
      updated.themeStamp,
      item.audioRevision,
      item.outputThemeRevision,
    ],
  };
}
async function editTheme(tx: Tx, viewer: Viewer, input: ThemeInput) {
  const { target, id } = input;
  const catalog = await themeCatalog(tx);
  const creating = target.action === "create_theme";
  const base = catalog.themes.find(
    (t) =>
      t.id ===
      (creating ? (target.copyFrom ?? catalog.defaultThemeId) : target.themeId),
  );
  if (!base || (!creating && base.revision !== target.revision))
    return reject(stale);
  const nextName = target.name ?? base.name;
  if (id === churchDefaultThemeId && nextName !== "Default")
    reject("The Default theme keeps its name.");
  if (
    !creating &&
    nextName === base.name &&
    !Object.keys(input.style ?? {}).length
  )
    reject("Specify a name or style change.");
  if (
    catalog.themes.some(
      (t) => t.id !== id && t.name.toLowerCase() === nextName.toLowerCase(),
    )
  )
    reject("Choose a unique theme name.");
  const style = themeAppearanceInput.parse(
    mergeStyle(base.style, await patchStyle(tx, viewer, input.style)),
  );
  const saved = await saveSlideTheme(
    tx,
    id,
    creating ? 0 : base.revision,
    { name: nextName, style },
    viewer.name,
  );
  const details = ({ id, name, style, revision }: typeof saved) => ({
    id,
    name,
    style,
    revision,
    scope: "Shared theme. Changes affect every item and output following it.",
  });
  return {
    before: creating ? null : details(base),
    after: details(saved),
    target: "theme:" + id,
    operations: [target.action],
    dependencies: [base.id, base.revision],
  };
}
// PostgreSQL JSONB may reorder object keys when a preview is read back.
function fingerprint(
  result: Awaited<ReturnType<typeof editItem | typeof editTheme>>,
) {
  return digest(
    JSON.stringify(result, (_, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((k) => [k, value[k]]),
          )
        : value,
    ),
  );
}
export function previewSlides(
  db: Database,
  viewer: Viewer,
  input: z.infer<typeof slideProposal>,
) {
  const prepared = {
    ...input,
    ids: (input.changes ?? []).map(() => randomUUID()),
  };
  return previewChanges(db, viewer.grantId, prepared, async (tx, changes) => {
    const result = await editItem(tx, viewer, changes);
    return { ...result, fingerprint: fingerprint(result) };
  });
}
export function previewTheme(
  db: Database,
  viewer: Viewer,
  input: z.infer<typeof themeProposal>,
) {
  const prepared = {
    ...input,
    id:
      input.target.action === "create_theme"
        ? randomUUID()
        : input.target.themeId,
  };
  return previewChanges(db, viewer.grantId, prepared, async (tx, changes) => {
    const result = await editTheme(tx, viewer, changes);
    return { ...result, fingerprint: fingerprint(result) };
  });
}
export function applySlides(
  db: Database,
  viewer: Viewer,
  previewId: string,
  permission: "slidesWrite" | "themesWrite",
) {
  return db.transaction(
    async (tx) => {
      const { grant, preview } = await consumePreview(
        tx,
        viewer.grantId,
        previewId,
        permission,
      );
      const result =
        permission === "slidesWrite"
          ? await editItem(tx, viewer, slideStored.parse(preview.changes))
          : await editTheme(tx, viewer, themeStored.parse(preview.changes));
      if (fingerprint(result) !== preview.fingerprint) reject(stale);
      await tx.insert(mcpSlideActivity).values({
        previewId,
        userId: grant.userId,
        clientId: grant.clientId,
        application: grant.name,
        target: result.target,
        revision: result.after.revision,
        operations: result.operations,
      });
      return result.after;
    },
    { isolationLevel: "repeatable read" },
  );
}

export async function pendingDesign(
  db: Database,
  viewer: Viewer,
  previewId: string,
) {
  return db.transaction(
    async (tx) => {
      const [preview] = await tx
        .select()
        .from(mcpPlanPreviews)
        .where(
          and(
            eq(mcpPlanPreviews.id, previewId),
            eq(mcpPlanPreviews.grantId, viewer.grantId),
            gt(mcpPlanPreviews.expiresAt, new Date()),
          ),
        );
      if (!preview)
        return reject("Preview expired or unavailable. Request a new preview.");
      const item = slideStored.safeParse(preview.changes);
      const theme = themeStored.safeParse(preview.changes);
      const result = await simulate(tx, async (nested) => {
        if (item.success && viewer.permissions.includes("slidesWrite"))
          return editItem(nested, viewer, item.data);
        if (theme.success && viewer.permissions.includes("themesWrite"))
          return editTheme(nested, viewer, theme.data);
        return reject(
          "Choose a slide or theme preview from this connection with editing permission.",
        );
      });
      if (fingerprint(result) !== preview.fingerprint) reject(stale);
      return result.after;
    },
    { isolationLevel: "repeatable read" },
  );
}
