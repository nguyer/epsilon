import {
  calendarDateInZone,
  effectiveTimeZone,
  getServerLocation,
} from "./server-location.js";
import { outputThemeRecordKey } from "@church/slides-model";
import { isChartsServiceView, visibleServices } from "./service-visibility.js";
import type { peopleAuth } from "./people.js";
import {
  copyStaffing,
  staffingSummaries,
  scheduleNewService,
  offlineGroups,
  detail as staffingDetail,
} from "./scheduling.js";
import { randomUUID } from "node:crypto";
import { lyricLines, songRecordKey } from "@church/slides-model";
import type { FastifyInstance } from "fastify";
import type { Database } from "@church/database";
import {
  services,
  serviceItems,
  templateSchedules,
  arrangements,
  arrangementArtwork,
  songs,
  slideRecords,
} from "@church/database";
import {
  eq,
  and,
  asc,
  desc,
  gt,
  gte,
  isNull,
  isNotNull,
  sql,
  inArray,
} from "drizzle-orm";
import { z } from "zod";
import {
  serviceInput,
  serviceUpdateInput,
  itemMutationInput,
  serviceItemInput,
  orderInput,
  revisionInput,
  defaultTemplateSchedule,
  scheduledDates,
  templateScheduleInput,
  type TemplateSchedule,
  type ServiceItemInput,
} from "@church/planning-model";
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const id = z.string().uuid();
export class RequestError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
export async function serviceDetail(
  db: Pick<Database, "select">,
  serviceId: string,
  visibility?: ReturnType<typeof visibleServices>,
) {
  const rows = await db
    .select({
      service: services,
      item: serviceItems,
      songId: songs.id,
      songTitle: songs.title,
      albumArtVersion: arrangementArtwork.version,
      arrangementName: arrangements.name,
      musicalKey: arrangements.musicalKey,
    })
    .from(services)
    .leftJoin(serviceItems, eq(serviceItems.serviceId, services.id))
    .leftJoin(arrangements, eq(serviceItems.arrangementId, arrangements.id))
    .leftJoin(songs, eq(arrangements.songId, songs.id))
    .leftJoin(
      arrangementArtwork,
      eq(arrangementArtwork.arrangementId, arrangements.id),
    )
    .where(and(eq(services.id, serviceId), visibility))
    .orderBy(asc(serviceItems.position));
  if (!rows.length) throw new RequestError(404, "Service not found");
  return {
    ...rows[0].service,
    staffingStatus: rows[0].service.isTemplate
      ? "empty"
      : ((await staffingSummaries(db)).get(serviceId) ?? "empty"),
    items: rows
      .filter((row) => row.item !== null)
      .map((row) => ({
        ...row.item!,
        songId: row.songId,
        songTitle: row.songTitle,
        albumArtVersion: row.albumArtVersion,
        arrangementName: row.arrangementName,
        musicalKey: row.item!.scheduledKey ?? row.musicalKey,
      })),
  };
}
async function checkArrangement(tx: Tx, item: ServiceItemInput) {
  if (!item.arrangementId) return;
  const [arr] = await tx
    .select({ id: arrangements.id })
    .from(arrangements)
    .innerJoin(songs, eq(songs.id, arrangements.songId))
    .where(
      and(
        eq(arrangements.id, item.arrangementId),
        isNull(arrangements.deletedAt),
        isNull(songs.deletedAt),
      ),
    )
    .for("share");
  if (!arr) throw new RequestError(404, "Arrangement not found");
}
function validateSchedule(data: {
  isTemplate: boolean;
  serviceDate: string | null;
  serviceTypeId: string | null;
}) {
  if (
    data.isTemplate
      ? data.serviceDate !== null || !data.serviceTypeId
      : !data.serviceDate
  )
    throw new RequestError(
      400,
      data.isTemplate
        ? "Templates need a service type and must not have a date."
        : "Choose a service date.",
    );
}
export async function validateItem(
  tx: Tx,
  serviceId: string,
  item: ServiceItemInput,
) {
  const [s] = await tx
    .select()
    .from(services)
    .where(eq(services.id, serviceId));
  if (
    s?.isTemplate &&
    item.kind === "song" &&
    (!item.placeholder || item.arrangementId)
  )
    throw new RequestError(
      400,
      "Template songs must be unassigned placeholders.",
    );
  await checkArrangement(tx, item);
}
export function planItemRecordKeys(itemId: string) {
  return [`item:${itemId}`, `audio:${itemId}`, outputThemeRecordKey(itemId)];
}
async function copyItem(
  tx: Tx,
  source: typeof serviceItems.$inferSelect,
  serviceId: string,
  position = source.position,
  id: string = randomUUID(),
) {
  await tx.insert(serviceItems).values({ ...source, id, serviceId, position });
  const records = await tx
    .select()
    .from(slideRecords)
    .where(inArray(slideRecords.key, planItemRecordKeys(source.id)));
  if (records.length)
    await tx.insert(slideRecords).values(
      records.map((record) => ({
        ...record,
        key: `${record.key.split(":")[0]}:${id}`,
        revision: 1,
        updatedAt: new Date(),
      })),
    );
  return id;
}

export async function copyItems(tx: Tx, sourceId: string, targetId: string) {
  const items = await tx
    .select()
    .from(serviceItems)
    .where(eq(serviceItems.serviceId, sourceId))
    .orderBy(asc(serviceItems.position));
  for (const item of items) await copyItem(tx, item, targetId);
  await copyStaffing(tx, sourceId, targetId);
}
export async function createFromTemplate(
  tx: Tx,
  template: typeof services.$inferSelect,
  data: typeof services.$inferInsert & { serviceDate: string },
) {
  const [created] = await tx
    .insert(services)
    .values({
      ...data,
      sourceTemplateId: template.id,
      templateOccurrenceDate: data.serviceDate,
    })
    .onConflictDoNothing({
      target: [services.sourceTemplateId, services.templateOccurrenceDate],
    })
    .returning();
  if (created) await copyItems(tx, template.id, created.id);
  return created;
}

async function fillTemplateSchedule(
  tx: Tx,
  template: typeof services.$inferSelect,
  schedule: TemplateSchedule,
  today: string,
) {
  if (!schedule.enabled || template.archivedAt) return 0;
  const dates = scheduledDates(schedule, today);
  const existing = await existingOccurrences(tx, template.id, today);
  let created = 0;
  for (const date of dates) {
    if (existing.has(date)) continue;
    const service = await createFromTemplate(tx, template, {
      title: template.title,
      serviceDate: date,
      serviceTypeId: template.serviceTypeId,
      startTime: template.startTime,
      location: template.location,
      notes: template.notes,
    });
    if (service) created++;
  }
  return created;
}

async function existingOccurrences(
  db: Pick<Database, "select">,
  templateId: string,
  today: string,
) {
  const existing = await db
    .select({ date: services.templateOccurrenceDate })
    .from(services)
    .where(
      and(
        eq(services.sourceTemplateId, templateId),
        gte(services.templateOccurrenceDate, today),
      ),
    );
  return new Set(existing.flatMap(({ date }) => (date ? [date] : [])));
}

export async function generateScheduledServices(
  db: Database,
  now = new Date(),
  timeZone?: string,
) {
  const today = calendarDateInZone(
    now,
    timeZone ?? effectiveTimeZone(await getServerLocation(db)),
  );
  const rows = await db
    .select({ id: templateSchedules.templateId })
    .from(templateSchedules)
    .innerJoin(services, eq(services.id, templateSchedules.templateId))
    .where(
      and(
        eq(services.isTemplate, true),
        isNull(services.archivedAt),
        sql`${templateSchedules.schedule}->>'enabled' = 'true'`,
      ),
    )
    .orderBy(asc(templateSchedules.templateId));
  let created = 0;
  for (const { id } of rows) {
    created += await db.transaction(async (tx) => {
      const [template] = await tx
        .select()
        .from(services)
        .where(eq(services.id, id))
        .for("share");
      if (!template?.isTemplate || template.archivedAt) return 0;
      const [row] = await tx
        .select()
        .from(templateSchedules)
        .where(eq(templateSchedules.templateId, id));
      if (!row) return 0;
      return fillTemplateSchedule(
        tx,
        template,
        templateScheduleInput.parse(row.schedule),
        today,
      );
    });
  }
  return created;
}

export async function planning(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof peopleAuth>,
) {
  const mutate = serviceMutations(db);
  app.get<{ Params: { id: string } }>(
    "/api/services/:id/schedule",
    async (req) => {
      await auth.requireApps(req, "plans");
      const templateId = id.parse(req.params.id);
      const [template] = await db
        .select({ isTemplate: services.isTemplate })
        .from(services)
        .where(eq(services.id, templateId));
      if (!template?.isTemplate)
        throw new RequestError(404, "Template not found");
      const today = calendarDateInZone(
        new Date(),
        effectiveTimeZone(await getServerLocation(db)),
      );
      const [row] = await db
        .select()
        .from(templateSchedules)
        .where(eq(templateSchedules.templateId, templateId));
      return {
        schedule: row
          ? templateScheduleInput.parse(row.schedule)
          : defaultTemplateSchedule(today),
        today,
        createdDates: [...(await existingOccurrences(db, templateId, today))],
      };
    },
  );
  app.put<{ Params: { id: string } }>(
    "/api/services/:id/schedule",
    async (req) => {
      const templateId = id.parse(req.params.id);
      const schedule = templateScheduleInput.parse(req.body);
      const today = calendarDateInZone(
        new Date(),
        effectiveTimeZone(await getServerLocation(db)),
      );
      return db.transaction(async (tx) => {
        const [template] = await tx
          .select()
          .from(services)
          .where(eq(services.id, templateId))
          .for("update");
        if (!template?.isTemplate)
          throw new RequestError(404, "Template not found");
        if (template.archivedAt)
          throw new RequestError(
            409,
            "Restore this archived service before editing it.",
          );
        await tx
          .insert(templateSchedules)
          .values({ templateId, schedule })
          .onConflictDoUpdate({
            target: templateSchedules.templateId,
            set: { schedule },
          });
        await fillTemplateSchedule(tx, template, schedule, today);
        return {
          schedule,
          today,
          createdDates: [...(await existingOccurrences(tx, templateId, today))],
        };
      });
    },
  );
  app.get("/api/services", async (req) => {
    const viewer = await auth.operator(req);
    const { archived, templates } = z
      .object({
        templates: z.enum(["exclude", "include", "only"]).default("exclude"),
        archived: z.enum(["active", "archived", "all"]).default("active"),
      })
      .parse(req.query);
    const summaries = await staffingSummaries(db);
    const rows = await db
      .select()
      .from(services)
      .where(
        and(
          visibleServices(
            viewer,
            isChartsServiceView(req) ? "performance" : "plans",
          ),
          templates === "include"
            ? undefined
            : eq(services.isTemplate, templates === "only"),
          archived === "all"
            ? undefined
            : archived === "archived"
              ? isNotNull(services.archivedAt)
              : isNull(services.archivedAt),
        ),
      )
      .orderBy(desc(services.serviceDate), asc(services.title));
    return rows.map((service) => ({
      ...service,
      staffingStatus: service.isTemplate
        ? "empty"
        : (summaries.get(service.id) ?? "empty"),
    }));
  });
  app.post<{ Params: { id: string } }>(
    "/api/services/:id/archive",
    async (req) => {
      const serviceId = id.parse(req.params.id);
      const data = z
        .object({ revision: revisionInput, archived: z.boolean() })
        .strict()
        .parse(req.body);
      return mutate(
        serviceId,
        data.revision,
        async (tx) => {
          await tx
            .update(services)
            .set({
              archivedAt: data.archived ? new Date() : null,
              restoredFromArchive: !data.archived,
            })
            .where(eq(services.id, serviceId));
        },
        true,
      );
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/services/:id/duplicate",
    async (req, reply) => {
      const sourceId = id.parse(req.params.id);
      const data = serviceInput
        .pick({ title: true, serviceDate: true })
        .extend({ revision: revisionInput })
        .parse(req.body);
      const copy = await db.transaction(
        async (tx) => {
          const [source] = await tx
            .select()
            .from(services)
            .where(eq(services.id, sourceId))
            .for("share");
          if (!source) throw new RequestError(404, "Service not found");
          if (source.revision !== data.revision)
            throw new RequestError(
              409,
              "This service changed. Reload the plan before duplicating it.",
            );
          validateSchedule({
            isTemplate: source.isTemplate,
            serviceDate: data.serviceDate,
            serviceTypeId: source.serviceTypeId,
          });
          const [created] = await tx
            .insert(services)
            .values({
              title: data.title,
              serviceDate: data.serviceDate,
              isTemplate: source.isTemplate,
              startTime: source.startTime,
              location: source.location,
              notes: source.notes,
              serviceTypeId: source.serviceTypeId,
            })
            .returning();
          await copyItems(tx, sourceId, created.id);
          return serviceDetail(tx, created.id);
        },
        { isolationLevel: "repeatable read" },
      );
      return reply.code(201).send(copy);
    },
  );
  app.post("/api/services", async (req, reply) => {
    const { templateId, ...data } = serviceInput
      .extend({ templateId: z.string().uuid().optional() })
      .parse(req.body);
    validateSchedule(data);
    const service = await db.transaction(async (tx) => {
      if (templateId) {
        const [template] = await tx
          .select()
          .from(services)
          .where(eq(services.id, templateId))
          .for("share");
        if (!template?.isTemplate || template.archivedAt)
          throw new RequestError(400, "Choose an active template.");
        if (data.isTemplate || data.serviceTypeId !== template.serviceTypeId)
          throw new RequestError(
            400,
            "Choose a template from this service type.",
          );
        const payload = req.body as Record<string, unknown>;
        const created = await createFromTemplate(tx, template, {
          ...data,
          serviceDate: data.serviceDate!,
          startTime: Object.hasOwn(payload, "startTime")
            ? data.startTime
            : template.startTime,
          location: Object.hasOwn(payload, "location")
            ? data.location
            : template.location,
          notes: Object.hasOwn(payload, "notes") ? data.notes : template.notes,
        });
        if (!created)
          throw new RequestError(
            409,
            "A service already exists from this template for that date.",
          );
        return serviceDetail(tx, created.id);
      }
      const [created] = await tx.insert(services).values(data).returning();
      return serviceDetail(tx, created.id);
    });
    return reply.code(201).send(service);
  });
  app.get<{ Params: { id: string } }>("/api/services/:id", async (req) =>
    serviceDetail(db, id.parse(req.params.id)),
  );
  app.get<{ Params: { id: string } }>(
    "/api/services/:id/lyrics",
    async (req) => {
      const rows = await db
        .select({
          itemId: serviceItems.id,
          title: songs.title,
          chart: arrangements.chart,
        })
        .from(services)
        .leftJoin(
          serviceItems,
          and(
            eq(serviceItems.serviceId, services.id),
            eq(serviceItems.kind, "song"),
          ),
        )
        .leftJoin(arrangements, eq(serviceItems.arrangementId, arrangements.id))
        .leftJoin(songs, eq(arrangements.songId, songs.id))
        .where(
          and(
            eq(services.id, id.parse(req.params.id)),
            eq(services.isTemplate, false),
          ),
        )
        .orderBy(asc(serviceItems.position));
      if (!rows.length) throw new RequestError(404, "Service not found");
      return rows.flatMap(({ itemId, title, chart }) => {
        if (!itemId || !title) return [];
        const stanzas: { heading?: string; lines: string[] }[] = [];
        const { lines, sectionHeaders } = lyricLines(chart ?? "");
        for (const { text, boundary, index } of lines) {
          const heading = sectionHeaders[index];
          if (!text && !heading) continue;
          if (boundary || !stanzas.length) stanzas.push({ heading, lines: [] });
          if (text) stanzas.at(-1)!.lines.push(text);
        }
        return [
          {
            itemId,
            title,
            stanzas: stanzas.map(({ heading, lines }) => ({
              heading,
              text: lines.join("\n"),
            })),
          },
        ];
      });
    },
  );
  // Device-assigned IDs make a lost response safe to replay, including invitations.
  app.put<{ Params: { id: string } }>(
    "/api/services/:id/offline-create",
    async (req) => {
      await auth.requireApps(req, "plans");
      const serviceId = id.parse(req.params.id);
      const { heading, template, items, groups } = z
        .strictObject({
          heading: serviceInput,
          template: z.strictObject({ id, revision: revisionInput }).optional(),
          items: z
            .array(
              z.strictObject({
                id,
                copyFrom: id.optional(),
                item: serviceItemInput,
              }),
            )
            .max(200),
          groups: offlineGroups,
        })
        .parse(req.body);
      validateSchedule(heading);
      if (heading.isTemplate && template)
        throw new RequestError(400, "Choose a service date.");
      const date = heading.serviceDate;
      return db.transaction(async (tx) => {
        const result = async () => ({
          service: await serviceDetail(tx, serviceId),
          staffing: await staffingDetail(tx, serviceId, false),
        });
        const [existing] = await tx
          .select()
          .from(services)
          .where(eq(services.id, serviceId));
        if (existing) return result();
        if (template) {
          const [source] = await tx
            .select()
            .from(services)
            .where(eq(services.id, template.id))
            .for("share");
          if (
            !source?.isTemplate ||
            source.archivedAt ||
            source.revision !== template.revision ||
            source.serviceTypeId !== heading.serviceTypeId
          )
            throw new RequestError(409, "Template changed.");
        }
        const [created] = await tx
          .insert(services)
          .values({
            ...heading,
            id: serviceId,
            ...(template
              ? { sourceTemplateId: template.id, templateOccurrenceDate: date }
              : {}),
          })
          .onConflictDoNothing()
          .returning();
        if (!created) {
          const [retry] = await tx
            .select()
            .from(services)
            .where(eq(services.id, serviceId));
          if (retry) return result();
          throw new RequestError(
            409,
            "A service already exists from this template for that date.",
          );
        }
        const originals = template
          ? await tx
              .select()
              .from(serviceItems)
              .where(eq(serviceItems.serviceId, template.id))
          : [];
        for (const [position, row] of items.entries()) {
          if (row.copyFrom) {
            const source = originals.find((i) => i.id === row.copyFrom);
            if (!source) throw new RequestError(409, "Service item not found");
            await copyItem(tx, source, serviceId, position, row.id);
            await updatePlanItem(tx, serviceId, row.id, row.item);
          } else {
            await validateItem(tx, serviceId, row.item);
            await tx
              .insert(serviceItems)
              .values({ ...row.item, id: row.id, serviceId, position });
          }
        }
        await scheduleNewService(tx, created, groups);
        return result();
      });
    },
  );
  // Publish the entire offline draft under one service revision lock.
  app.put<{ Params: { id: string } }>(
    "/api/services/:id/offline",
    async (req) => {
      await auth.requireApps(req, "plans");
      const serviceId = id.parse(req.params.id);
      const data = z
        .strictObject({
          revision: revisionInput,
          groups: offlineGroups.optional(),
          isTemplate: z.boolean().default(false),
          heading: serviceInput.pick({
            title: true,
            serviceDate: true,
            startTime: true,
            location: true,
            notes: true,
          }),
          items: z
            .array(
              z.union([
                z.strictObject({ id, item: serviceItemInput.optional() }),
                z.strictObject({
                  copyFrom: id.optional(),
                  newId: id.optional(),
                  item: serviceItemInput,
                }),
              ]),
            )
            .max(200),
          removed: z.array(id).max(200),
        })
        .parse(req.body);
      if (
        data.isTemplate
          ? data.heading.serviceDate !== null
          : !data.heading.serviceDate
      )
        throw new RequestError(400, "Choose a service date.");
      return mutate(serviceId, data.revision, async (tx) => {
        const [service] = await tx
          .select()
          .from(services)
          .where(eq(services.id, serviceId));
        if (service.isTemplate !== data.isTemplate)
          throw new RequestError(409, "Service type changed.");
        if (data.groups)
          await scheduleNewService(tx, service, data.groups, true);
        const existing = await tx
          .select()
          .from(serviceItems)
          .where(eq(serviceItems.serviceId, serviceId));
        const byId = new Map(existing.map((i) => [i.id, i]));
        const referenced = [
          ...data.removed,
          ...data.items.flatMap((i) => ("id" in i ? [i.id] : [])),
        ];
        if (
          referenced.length !== existing.length ||
          new Set(referenced).size !== existing.length ||
          referenced.some((key) => !byId.has(key))
        )
          throw new RequestError(409, "Service item list changed.");
        await tx
          .update(services)
          .set(data.heading)
          .where(eq(services.id, serviceId));
        for (const [position, row] of data.items.entries()) {
          if ("id" in row) {
            if (row.item) await updatePlanItem(tx, serviceId, row.id, row.item);
            if (position !== byId.get(row.id)!.position)
              await tx
                .update(serviceItems)
                .set({ position })
                .where(eq(serviceItems.id, row.id));
          } else if (row.copyFrom) {
            const source = byId.get(row.copyFrom);
            if (!source) throw new RequestError(409, "Service item not found");
            const copied = await copyItem(
              tx,
              source,
              serviceId,
              position,
              row.newId,
            );
            await updatePlanItem(tx, serviceId, copied, row.item);
          } else {
            await validateItem(tx, serviceId, row.item);
            await tx
              .insert(serviceItems)
              .values({ ...row.item, id: row.newId, serviceId, position });
          }
        }
        if (data.removed.length)
          await tx
            .delete(serviceItems)
            .where(
              and(
                eq(serviceItems.serviceId, serviceId),
                inArray(serviceItems.id, data.removed),
              ),
            );
      });
    },
  );
  app.put<{ Params: { id: string } }>("/api/services/:id", async (req) => {
    const serviceId = id.parse(req.params.id),
      { revision, ...data } = serviceUpdateInput.parse(req.body);
    validateSchedule(data);
    return mutate(serviceId, revision, async (tx) => {
      const [old] = await tx
        .select()
        .from(services)
        .where(eq(services.id, serviceId));
      if (old.isTemplate !== data.isTemplate)
        throw new RequestError(
          400,
          "A template cannot be converted into a scheduled service.",
        );
      await tx.update(services).set(data).where(eq(services.id, serviceId));
    });
  });
  app.post<{ Params: { id: string } }>(
    "/api/services/:id/items",
    async (req, reply) => {
      const serviceId = id.parse(req.params.id),
        { revision, item } = itemMutationInput.parse(req.body);
      const result = await addServiceItem(db, serviceId, revision, item);
      return reply.code(201).send(result);
    },
  );
  app.put<{ Params: { id: string; itemId: string } }>(
    "/api/services/:id/items/:itemId",
    async (req) => {
      const serviceId = id.parse(req.params.id),
        itemId = id.parse(req.params.itemId),
        { revision, item } = itemMutationInput.parse(req.body);
      return mutate(serviceId, revision, async (tx) => {
        await updatePlanItem(tx, serviceId, itemId, item);
      });
    },
  );
  app.post<{ Params: { id: string; itemId: string } }>(
    "/api/services/:id/items/:itemId/duplicate",
    async (req, reply) => {
      const { revision } = z
        .object({ revision: revisionInput })
        .strict()
        .parse(req.body);
      const result = await duplicateServiceItem(
        db,
        id.parse(req.params.id),
        revision,
        id.parse(req.params.itemId),
      );
      return reply.code(201).send(result);
    },
  );
  app.delete<{ Params: { id: string; itemId: string } }>(
    "/api/services/:id/items/:itemId",
    async (req) => {
      const serviceId = id.parse(req.params.id),
        itemId = id.parse(req.params.itemId),
        { revision } = z
          .object({ revision: revisionInput })
          .strict()
          .parse(req.body);
      return removeServiceItem(db, serviceId, revision, itemId);
    },
  );
  app.put<{ Params: { id: string } }>(
    "/api/services/:id/order",
    async (req) => {
      const serviceId = id.parse(req.params.id),
        { revision, itemIds } = orderInput.parse(req.body);
      return reorderServiceItems(db, serviceId, revision, itemIds);
    },
  );
}

function serviceMutations(db: Database) {
  async function mutate(
    serviceId: string,
    revision: number,
    change: (tx: Tx) => Promise<void>,
    allowArchived = false,
  ) {
    return db.transaction(async (tx) => {
      const [service] = await tx
        .select()
        .from(services)
        .where(eq(services.id, serviceId))
        .for("update");
      if (!service) throw new RequestError(404, "Service not found");
      if (service.revision !== revision)
        throw new RequestError(
          409,
          "This service changed in another session. Reload the plan before making further changes.",
        );
      if (service.archivedAt && !allowArchived)
        throw new RequestError(
          409,
          "Restore this archived service before editing it.",
        );
      await change(tx);
      await tx
        .update(services)
        .set({ revision: revision + 1, updatedAt: new Date() })
        .where(eq(services.id, serviceId));
      return serviceDetail(tx, serviceId);
    });
  }
  return mutate;
}
export async function addServiceItem(
  db: Database,
  serviceId: string,
  revision: number,
  item: ServiceItemInput,
) {
  return serviceMutations(db)(serviceId, revision, async (tx) => {
    const rows = await tx
      .select({ id: serviceItems.id })
      .from(serviceItems)
      .where(eq(serviceItems.serviceId, serviceId));
    if (rows.length >= 200)
      throw new RequestError(400, "A service can contain up to 200 items");
    await validateItem(tx, serviceId, item);
    await tx
      .insert(serviceItems)
      .values({ ...item, serviceId, position: rows.length });
  });
}

export async function duplicateServiceItem(
  db: Database,
  serviceId: string,
  revision: number,
  itemId: string,
) {
  return serviceMutations(db)(serviceId, revision, async (tx) => {
    const items = await tx
      .select()
      .from(serviceItems)
      .where(eq(serviceItems.serviceId, serviceId));
    const source = items.find((row) => row.id === itemId);
    if (!source) throw new RequestError(404, "Service item not found");
    if (items.length >= 200)
      throw new RequestError(400, "A service can contain up to 200 items");
    await tx
      .update(serviceItems)
      .set({ position: sql`${serviceItems.position} + 1` })
      .where(
        and(
          eq(serviceItems.serviceId, serviceId),
          gt(serviceItems.position, source.position),
        ),
      );
    await copyItem(tx, source, serviceId, source.position + 1);
  });
}

export async function removeServiceItem(
  db: Database,
  serviceId: string,
  revision: number,
  itemId: string,
) {
  return serviceMutations(db)(serviceId, revision, async (tx) => {
    const removed = await tx
      .delete(serviceItems)
      .where(
        and(eq(serviceItems.id, itemId), eq(serviceItems.serviceId, serviceId)),
      )
      .returning({ id: serviceItems.id });
    if (!removed.length) throw new RequestError(404, "Service item not found");
    const rows = await tx
      .select({ id: serviceItems.id })
      .from(serviceItems)
      .where(eq(serviceItems.serviceId, serviceId))
      .orderBy(asc(serviceItems.position));
    for (const [position, row] of rows.entries())
      await tx
        .update(serviceItems)
        .set({ position })
        .where(eq(serviceItems.id, row.id));
  });
}

export async function reorderServiceItems(
  db: Database,
  serviceId: string,
  revision: number,
  itemIds: string[],
) {
  return serviceMutations(db)(serviceId, revision, async (tx) => {
    const rows = await tx
      .select({ id: serviceItems.id })
      .from(serviceItems)
      .where(eq(serviceItems.serviceId, serviceId));
    const actual = new Set(rows.map((row) => row.id));
    if (
      itemIds.length !== rows.length ||
      itemIds.some((itemId) => !actual.has(itemId))
    )
      throw new RequestError(
        400,
        "The order must contain every current service item exactly once",
      );
    for (const [position, itemId] of itemIds.entries())
      await tx
        .update(serviceItems)
        .set({ position })
        .where(
          and(
            eq(serviceItems.id, itemId),
            eq(serviceItems.serviceId, serviceId),
          ),
        );
  });
}

export async function updatePlanItem(
  tx: Tx,
  serviceId: string,
  itemId: string,
  item: ServiceItemInput,
) {
  await validateItem(tx, serviceId, item);
  if (item.arrangementId) {
    const [old] = await tx
      .select()
      .from(serviceItems)
      .where(
        and(eq(serviceItems.id, itemId), eq(serviceItems.serviceId, serviceId)),
      );
    if (old?.placeholder) {
      const [source] = await tx
        .select()
        .from(slideRecords)
        .where(eq(slideRecords.key, `item:${itemId}`));
      const [service] = await tx
        .select()
        .from(services)
        .where(eq(services.id, serviceId));
      if (source)
        await tx
          .insert(slideRecords)
          .values({
            ...source,
            data: {
              ...(source.data as Record<string, unknown>),
              sourceHash: "",
              style: {
                ...((source.data as any)?.style ?? {}),
                breaks: [],
              },
            },
            key: songRecordKey(item.arrangementId, service.serviceTypeId),
            revision: 1,
            updatedAt: new Date(),
          })
          .onConflictDoNothing();
    }
  }

  const rows = await tx
    .update(serviceItems)
    .set({
      ...item,
      placeholder: !!item.placeholder,
      scheduledKey:
        item.scheduledKey !== undefined
          ? item.scheduledKey
          : item.arrangementId
            ? sql`case when ${serviceItems.arrangementId} = ${item.arrangementId} then ${serviceItems.scheduledKey} else null end`
            : null,
    })
    .where(
      and(eq(serviceItems.id, itemId), eq(serviceItems.serviceId, serviceId)),
    )
    .returning({ id: serviceItems.id });
  if (!rows.length) throw new RequestError(404, "Service item not found");
}
