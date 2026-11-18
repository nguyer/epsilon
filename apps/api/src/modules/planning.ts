import type { FastifyInstance } from "fastify";
import type { Database } from "@church/database";
import { services, serviceItems, arrangements, songs } from "@church/database";
import { eq, and, asc, desc, isNull, isNotNull } from "drizzle-orm";
import { z } from "zod";
import {
  serviceInput,
  serviceUpdateInput,
  itemMutationInput,
  orderInput,
  revisionInput,
  type ServiceItemInput,
} from "@church/planning-model";
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const id = z.string().uuid();
class RequestError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
async function detail(db: Pick<Database, "select">, serviceId: string) {
  const rows = await db
    .select({
      service: services,
      item: serviceItems,
      songId: songs.id,
      songTitle: songs.title,
      arrangementName: arrangements.name,
      musicalKey: arrangements.musicalKey,
    })
    .from(services)
    .leftJoin(serviceItems, eq(serviceItems.serviceId, services.id))
    .leftJoin(arrangements, eq(serviceItems.arrangementId, arrangements.id))
    .leftJoin(songs, eq(arrangements.songId, songs.id))
    .where(eq(services.id, serviceId))
    .orderBy(asc(serviceItems.position));
  if (!rows.length) throw new RequestError(404, "Service not found");
  return {
    ...rows[0].service,
    items: rows
      .filter((row) => row.item !== null)
      .map((row) => ({
        ...row.item!,
        songId: row.songId,
        songTitle: row.songTitle,
        arrangementName: row.arrangementName,
        musicalKey: row.musicalKey,
      })),
  };
}
async function checkArrangement(tx: Tx, item: ServiceItemInput) {
  if (!item.arrangementId) return;
  const [arr] = await tx
    .select({ id: arrangements.id })
    .from(arrangements)
    .where(eq(arrangements.id, item.arrangementId));
  if (!arr) throw new RequestError(404, "Arrangement not found");
}
export async function planning(app: FastifyInstance, db: Database) {
  const mutate = serviceMutations(db);
  app.get("/api/services", async (req) => {
    const { archived } = z
      .object({
        archived: z.enum(["active", "archived", "all"]).default("active"),
      })
      .parse(req.query);
    return db
      .select()
      .from(services)
      .where(
        archived === "all"
          ? undefined
          : archived === "archived"
            ? isNotNull(services.archivedAt)
            : isNull(services.archivedAt),
      )
      .orderBy(desc(services.serviceDate), asc(services.title));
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
            .set({ archivedAt: data.archived ? new Date() : null })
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
      const copy = await db.transaction(async (tx) => {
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
        const [created] = await tx
          .insert(services)
          .values({
            title: data.title,
            serviceDate: data.serviceDate,
            startTime: source.startTime,
            location: source.location,
            notes: source.notes,
          })
          .returning();
        const items = await tx
          .select()
          .from(serviceItems)
          .where(eq(serviceItems.serviceId, sourceId))
          .orderBy(asc(serviceItems.position));
        if (items.length)
          await tx.insert(serviceItems).values(
            items.map(({ id: _id, serviceId: _serviceId, ...item }) => ({
              ...item,
              serviceId: created.id,
            })),
          );
        return detail(tx, created.id);
      });
      return reply.code(201).send(copy);
    },
  );
  app.post("/api/services", async (req, reply) => {
    const data = serviceInput.parse(req.body);
    const [service] = await db.insert(services).values(data).returning();
    return reply.code(201).send({ ...service, items: [] });
  });
  app.get<{ Params: { id: string } }>("/api/services/:id", async (req) =>
    detail(db, id.parse(req.params.id)),
  );
  app.put<{ Params: { id: string } }>("/api/services/:id", async (req) => {
    const serviceId = id.parse(req.params.id),
      { revision, ...data } = serviceUpdateInput.parse(req.body);
    return mutate(serviceId, revision, async (tx) => {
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
        await checkArrangement(tx, item);
        const rows = await tx
          .update(serviceItems)
          .set(item)
          .where(
            and(
              eq(serviceItems.id, itemId),
              eq(serviceItems.serviceId, serviceId),
            ),
          )
          .returning({ id: serviceItems.id });
        if (!rows.length) throw new RequestError(404, "Service item not found");
      });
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
      return detail(tx, serviceId);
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
    await checkArrangement(tx, item);
    await tx
      .insert(serviceItems)
      .values({ ...item, serviceId, position: rows.length });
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
