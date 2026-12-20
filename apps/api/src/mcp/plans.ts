import {
  services,
  serviceItems,
  serviceTypes,
  serviceGroups,
  serviceAssignments,
  mcpPlanPreviews as previews,
  mcpPlanActivity as activity,
  slideRecords,
  mcpGrants,
  type Database,
} from "@church/database";
import {
  serviceInput,
  serviceItemInput,
  revisionInput,
  orderInput,
  itemKinds,
} from "@church/planning-model";
import { musicalKeyInput } from "@church/music-model";
import { and, asc, eq, gt, lt, inArray } from "drizzle-orm";
import { z } from "zod";
import { digest } from "./management.js";
import {
  planItemRecordKeys,
  copyItems,
  createFromTemplate,
  serviceDetail,
  updatePlanItem,
  validateItem,
  RequestError,
} from "../modules/planning.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const fields = serviceInput.shape;
const details = z.strictObject({
  title: fields.title.optional(),
  serviceDate: fields.serviceDate.unwrap().optional(),
  startTime: fields.startTime.unwrap().optional(),
  location: fields.location.unwrap().optional(),
  notes: fields.notes.unwrap().optional(),
  serviceTypeId: fields.serviceTypeId.unwrap().optional(),
});
const itemFields = z.strictObject({
  kind: z.enum(itemKinds),
  title: z.string().max(200).optional(),
  arrangementId: z.uuid().nullable().optional(),
  scheduledKey: musicalKeyInput.nullable().optional(),
  placeholder: z.boolean().optional(),
  durationMinutes: z.number().int().min(0).max(240).optional(),
  notes: z.string().max(20000).optional(),
});
const source = { serviceId: z.uuid(), revision: revisionInput };
const change = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("add_service_item"),
    item: itemFields,
    beforeItemId: z.uuid().optional(),
  }),
  z.strictObject({
    action: z.literal("update_service_item"),
    itemId: z.uuid(),
    item: itemFields.partial(),
  }),
  z.strictObject({
    action: z.literal("remove_service_item"),
    itemId: z.uuid(),
  }),
  z.strictObject({
    action: z.literal("reorder_service_items"),
    itemIds: orderInput.shape.itemIds,
  }),
]);
export const proposal = z.strictObject({
  target: z.discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("create_service"),
      templateId: z.uuid().optional(),
      templateRevision: revisionInput.optional(),
    }),
    z.strictObject({ action: z.literal("duplicate_service"), ...source }),
    z.strictObject({ action: z.literal("update_service"), ...source }),
  ]),
  details: details.describe(
    "Only changed fields. New services require serviceDate (YYYY-MM-DD), plus title unless copying. Times are local HH:mm.",
  ),
  changes: z
    .array(change)
    .max(200)
    .describe(
      "Ordered edits. Reference original item IDs, including template placeholders. Reorder all original remaining IDs before adding items. Adds append unless beforeItemId is set.",
    ),
});
type Proposal = z.infer<typeof proposal>;
export const applyInput = z.strictObject({
  previewId: z.uuid(),
  confirmed: z
    .literal(true)
    .describe(
      "Only after the user has reviewed and explicitly approved this exact preview.",
    ),
});
function reject(message: string): never {
  throw new RequestError(400, message);
}
const stale = "The plan changed. Reload it and preview again.";

async function execute(tx: Tx, input: Proposal) {
  const { target, details, changes } = input;
  const edit = target.action === "update_service";
  const fromTemplate = target.action === "create_service";
  const sourceId = fromTemplate ? target.templateId : target.serviceId;
  const revision = fromTemplate ? target.templateRevision : target.revision;
  if (!!sourceId !== !!revision)
    reject("Supply the source ID and revision together.");
  if (!edit && !details.serviceDate) reject("Choose a service date.");
  if (edit && !changes.length && !Object.keys(details).length)
    reject("Specify at least one change.");
  const [original] = sourceId
    ? await tx
        .select()
        .from(services)
        .where(eq(services.id, sourceId))
        .for(edit ? "update" : "share")
    : [];
  if (
    sourceId &&
    (!original || original.isTemplate !== fromTemplate || original.archivedAt)
  )
    reject("Choose an active service or a matching active template.");
  if (original && original.revision !== revision) reject(stale);
  const data = serviceInput.parse({
    title: original?.title,
    serviceDate: original?.serviceDate,
    startTime: original?.startTime,
    location: original?.location,
    notes: original?.notes,
    serviceTypeId: original?.serviceTypeId,
    ...details,
  });
  if (fromTemplate && original && original.serviceTypeId !== data.serviceTypeId)
    reject("The template must match the service type.");
  const [type] = data.serviceTypeId
    ? await tx
        .select({ name: serviceTypes.name, revision: serviceTypes.revision })
        .from(serviceTypes)
        .where(eq(serviceTypes.id, data.serviceTypeId))
        .for("share")
    : [];
  if (data.serviceTypeId && !type) reject("Unknown service type.");
  const before = original ? await serviceDetail(tx, original.id) : null;
  // Slide edits have independent revisions. Check copied content without exposing it.
  const recordKeys =
    before?.items.flatMap((item) => planItemRecordKeys(item.id)) ?? [];
  const slideVersions = recordKeys.length
    ? await tx
        .select({
          key: slideRecords.key,
          revision: slideRecords.revision,
          updatedAt: slideRecords.updatedAt,
        })
        .from(slideRecords)
        .where(inArray(slideRecords.key, recordKeys))
        .orderBy(slideRecords.key)
        .for("share")
    : [];
  let serviceId: string;
  if (edit && original) {
    serviceId = original.id;
    await tx
      .update(services)
      .set({ ...data, revision: original.revision + 1, updatedAt: new Date() })
      .where(eq(services.id, serviceId));
  } else if (original && fromTemplate) {
    const created = await createFromTemplate(tx, original, {
      ...data,
      serviceDate: data.serviceDate!,
    });
    if (!created) reject("This template already has a service on that date.");
    serviceId = created.id;
  } else {
    const [created] = await tx.insert(services).values(data).returning();
    serviceId = created.id;
    if (original) await copyItems(tx, original.id, serviceId);
  }

  // A copied plan has fresh IDs. Clients refer to the IDs they read from the source.
  const items = await tx
    .select()
    .from(serviceItems)
    .where(eq(serviceItems.serviceId, serviceId))
    .orderBy(asc(serviceItems.position));
  const refs = new Map(before?.items.map((item, i) => [item.id, items[i].id]));
  const resolve = (id: string) =>
    items.find((row) => row.id === refs.get(id)) ??
    reject("Unknown or removed item in this plan.");
  for (const op of changes) {
    switch (op.action) {
      case "add_service_item": {
        if (items.length >= 200)
          reject("A service can contain up to 200 items.");
        const index = op.beforeItemId
          ? items.indexOf(resolve(op.beforeItemId))
          : items.length;
        const item = serviceItemInput.parse(op.item);
        await validateItem(tx, serviceId, item);
        const [added] = await tx
          .insert(serviceItems)
          .values({ ...item, serviceId, position: index })
          .returning();
        items.splice(index, 0, added);
        break;
      }
      case "remove_service_item": {
        const row = resolve(op.itemId);
        await tx.delete(serviceItems).where(eq(serviceItems.id, row.id));
        items.splice(items.indexOf(row), 1);
        break;
      }
      case "update_service_item": {
        const row = resolve(op.itemId);
        const {
          kind,
          title,
          arrangementId,
          scheduledKey,
          placeholder,
          notes,
          durationMinutes,
        } = row;
        const patch = op.item;
        if (!Object.keys(patch).length)
          reject("Specify fields to change on this item.");
        const item = serviceItemInput.parse({
          kind,
          title,
          arrangementId,
          scheduledKey,
          placeholder,
          notes,
          durationMinutes,
          ...(patch.arrangementId !== undefined &&
          patch.arrangementId !== arrangementId
            ? { scheduledKey: null, placeholder: false }
            : {}),
          ...patch,
        });
        await updatePlanItem(tx, serviceId, row.id, item);
        Object.assign(row, item);
        break;
      }
      case "reorder_service_items": {
        if (
          op.itemIds.length !== items.length ||
          new Set(op.itemIds).size !== items.length
        )
          reject("Include every remaining item exactly once.");
        const sorted = op.itemIds.map(resolve);
        items.splice(0, items.length, ...sorted);
        break;
      }
    }
  }
  for (const [position, row] of items.entries())
    if (row.position !== position)
      await tx
        .update(serviceItems)
        .set({ position })
        .where(eq(serviceItems.id, row.id));
  const result = await serviceDetail(tx, serviceId);
  const assignments = await tx
    .select({
      group: serviceGroups.groupId,
      role: serviceAssignments.roleId,
      user: serviceAssignments.userId,
    })
    .from(serviceGroups)
    .leftJoin(
      serviceAssignments,
      eq(serviceAssignments.serviceGroupId, serviceGroups.id),
    )
    .where(eq(serviceGroups.serviceId, serviceId))
    .orderBy(
      serviceGroups.groupId,
      serviceAssignments.roleId,
      serviceAssignments.userId,
    );
  // Generated IDs and timestamps differ on each run. Compare only meaningful results.
  const sourceIds = new Map([...refs].map(([source, id]) => [id, source]));
  const after = {
    ...data,
    serviceType: type?.name,
    revision: result.revision,
    assignedRoles: assignments.filter((a) => a.user).length,
    requiredRoles: assignments.filter((a) => a.role).length,
    items: result.items.map(({ id, serviceId, ...fields }) => ({
      sourceItemId: sourceIds.get(id) ?? null,
      ...fields,
    })),
  };
  const fingerprint = digest(
    JSON.stringify({ before, after, assignments, type, slideVersions }),
  );
  return { before, after, fingerprint, result };
}

type Outcome = Awaited<ReturnType<typeof execute>>;
class PreviewComplete extends Error {
  constructor(readonly outcome: Outcome) {
    super();
  }
}
export async function previewPlan(
  db: Database,
  grantId: string,
  input: Proposal,
) {
  return db.transaction(
    async (tx) => {
      // Run the real mutations inside a savepoint, then roll back only that savepoint.
      let outcome: Outcome;
      try {
        await tx.transaction(async (nested) => {
          throw new PreviewComplete(await execute(nested, input));
        });
        throw new Error("Preview did not roll back");
      } catch (error) {
        if (!(error instanceof PreviewComplete)) throw error;
        outcome = error.outcome;
      }
      const expiresAt = new Date(Date.now() + 10 * 60_000);
      await tx.delete(previews).where(lt(previews.expiresAt, new Date()));
      if ((await tx.$count(previews, eq(previews.grantId, grantId))) >= 50)
        reject("Too many pending previews. Try again in ten minutes.");
      const [preview] = await tx
        .insert(previews)
        .values({
          grantId,
          changes: input,
          fingerprint: outcome.fingerprint,
          expiresAt,
        })
        .returning({ previewId: previews.id });
      return {
        ...preview,
        expiresAt,
        action: input.target.action,
        before: outcome.before,
        after: outcome.after,
        requiresConfirmation: true,
      };
    },
    { isolationLevel: "repeatable read" },
  );
}

export async function applyPlan(
  db: Database,
  grantId: string,
  previewId: string,
) {
  return db.transaction(
    async (tx) => {
      const [grant] = await tx
        .select()
        .from(mcpGrants)
        .where(
          and(eq(mcpGrants.id, grantId), gt(mcpGrants.expiresAt, new Date())),
        )
        .for("share");
      if (!grant?.permissions.includes("plansWrite"))
        reject("Reconnect with permission to edit services.");
      const [preview] = await tx
        .delete(previews)
        .where(
          and(
            eq(previews.id, previewId),
            eq(previews.grantId, grantId),
            gt(previews.expiresAt, new Date()),
          ),
        )
        .returning();
      if (!preview)
        reject(
          "Preview expired, already applied, or unavailable. Check the service before previewing again.",
        );
      const input = proposal.parse(preview.changes);
      const { result, fingerprint } = await execute(tx, input);
      if (fingerprint !== preview.fingerprint) reject(stale);
      await tx.insert(activity).values({
        previewId,
        userId: grant.userId,
        clientId: grant.clientId,
        application: grant.name,
        serviceId: result.id,
        revision: result.revision,
        operations: [
          input.target.action,
          ...input.changes.map((c) => c.action),
        ],
      });
      return result;
    },
    { isolationLevel: "repeatable read" },
  );
}
