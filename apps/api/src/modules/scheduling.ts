import {
  effectiveTimeZone,
  endOfServiceInZone,
  getServerLocation,
  hostTimeZone,
} from "./server-location.js";
import {
  enqueueAssignmentPush,
  invitationCounts,
  pendingAssignmentPush,
} from "./assignment-notifications.js";
import { pushConfiguration } from "./push-config.js";
import type { FastifyInstance } from "fastify";
import {
  type Database,
  services,
  serviceItems,
  serviceGroups,
  serviceAssignments,
  peopleGroups,
  groupRoles,
  groupMembers,
  slideOperators as users,
} from "@church/database";
import { eq, and, asc, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { staffingStatus } from "@church/planning-model";
import type { peopleAuth } from "./people.js";
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Pick<Database, "select">;
const fail = (code: number, message: string): never => {
  throw Object.assign(new Error(message), { statusCode: code });
};
const id = z.string().uuid();
const revision = z.number().int().min(1);
export async function staffingSummaries(db: Reader) {
  const rows = await db
    .select({
      serviceId: serviceGroups.serviceId,
      userId: serviceAssignments.userId,
      status: serviceAssignments.status,
      enabled: users.enabled,
    })
    .from(serviceAssignments)
    .innerJoin(
      serviceGroups,
      eq(serviceGroups.id, serviceAssignments.serviceGroupId),
    )
    .leftJoin(users, eq(users.id, serviceAssignments.userId));
  const byService = new Map<
    string,
    { userId: string | null; status: string }[]
  >();
  for (const row of rows) {
    const list = byService.get(row.serviceId) ?? [];
    list.push({ userId: row.enabled ? row.userId : null, status: row.status });
    byService.set(row.serviceId, list);
  }
  return new Map(
    [...byService].map(([key, slots]) => [key, staffingStatus(slots)]),
  );
}
export async function copyStaffing(tx: Tx, sourceId: string, targetId: string) {
  const [source] = await tx
    .select({ isTemplate: services.isTemplate })
    .from(services)
    .where(eq(services.id, sourceId));
  const groups = await tx
    .select()
    .from(serviceGroups)
    .where(eq(serviceGroups.serviceId, sourceId));
  for (const old of groups) {
    const [created] = await tx
      .insert(serviceGroups)
      .values({ serviceId: targetId, groupId: old.groupId })
      .returning();
    const slots = await tx
      .select()
      .from(serviceAssignments)
      .where(eq(serviceAssignments.serviceGroupId, old.id))
      .orderBy(asc(serviceAssignments.id));
    for (const slot of slots) {
      // Template defaults become invitations; previous service responses never carry over.
      let userId: string | null = null;
      if (source?.isTemplate && slot.userId) {
        const [member] = await tx
          .select({ roleIds: groupMembers.roleIds })
          .from(groupMembers)
          .innerJoin(users, eq(users.id, groupMembers.userId))
          .where(
            and(
              eq(groupMembers.groupId, old.groupId),
              eq(groupMembers.userId, slot.userId),
              eq(users.enabled, true),
            ),
          );
        if (member?.roleIds.includes(slot.roleId)) userId = slot.userId;
      }
      await tx.insert(serviceAssignments).values({
        serviceGroupId: created.id,
        roleId: slot.roleId,
        userId,
      });
    }
  }
}
export const offlineGroups = z
  .array(
    z.strictObject({
      groupId: id,
      slots: z
        .array(z.strictObject({ roleId: id, userId: id.nullable() }))
        .max(200),
    }),
  )
  .max(100);

export async function scheduleNewService(
  tx: Tx,
  service: typeof services.$inferSelect,
  groups: z.infer<typeof offlineGroups>,
  updating = false,
) {
  if (
    new Set(groups.map((g) => g.groupId)).size !== groups.length ||
    groups.reduce((n, g) => n + g.slots.length, 0) > 500
  )
    return fail(400, "Invalid service staffing.");
  const assigned: (typeof serviceAssignments.$inferSelect)[] = [];
  // Preserve the IDs, responses and invitation history of unchanged assignments.
  const previous = updating ? await detail(tx, service.id, false) : undefined;
  for (const g of previous?.groups ?? [])
    if (!groups.some((next) => next.groupId === g.groupId))
      await tx.delete(serviceGroups).where(eq(serviceGroups.id, g.id));

  for (const { groupId, slots } of groups) {
    const [existing] = await tx
      .select()
      .from(peopleGroups)
      .where(eq(peopleGroups.id, groupId))
      .for("share");
    if (!existing) return fail(409, "Choose an existing group.");
    const group =
      previous?.groups.find((g) => g.groupId === groupId) ??
      (
        await tx
          .insert(serviceGroups)
          .values({ serviceId: service.id, groupId })
          .returning()
      )[0];
    const remaining =
      previous?.slots.filter((s) => s.serviceGroupId === group.id) ?? [];

    const roles = await tx
      .select()
      .from(groupRoles)
      .where(eq(groupRoles.groupId, groupId))
      .for("share");
    const seen = new Set<string>();
    for (const { roleId, userId } of slots) {
      if (!roles.some((r) => r.id === roleId))
        return fail(409, "Choose a role in a responsible group.");
      if (userId) {
        const key = roleId + ":" + userId;
        if (seen.has(key))
          return fail(
            409,
            "This person is already assigned to this role in this service.",
          );
        seen.add(key);
        await eligibleMember(tx, groupId, userId, roleId);
      }
      const same = remaining.findIndex(
        (s) => s.roleId === roleId && s.userId === userId,
      );
      if (same >= 0) {
        remaining.splice(same, 1);
        continue;
      }
      const [slot] = await tx
        .insert(serviceAssignments)
        .values({ serviceGroupId: group.id, roleId, userId })
        .returning();
      if (userId) assigned.push(slot);
    }
    for (const old of remaining)
      await tx
        .delete(serviceAssignments)
        .where(eq(serviceAssignments.id, old.id));
  }
  if (
    !service.isTemplate &&
    assigned.length &&
    pushConfiguration() &&
    (await serviceAcceptsInvitations(tx, service))
  )
    await enqueueAssignmentPush(tx, service.id, assigned);
}
async function eligibleMember(
  tx: Tx,
  groupId: string,
  userId: string,
  roleId: string,
) {
  const [member] = await tx
    .select({ roleIds: groupMembers.roleIds })
    .from(groupMembers)
    .innerJoin(users, eq(users.id, groupMembers.userId))
    .where(
      and(
        eq(groupMembers.groupId, groupId),
        eq(groupMembers.userId, userId),
        eq(users.enabled, true),
      ),
    )
    .for("share");
  if (!member?.roleIds.includes(roleId))
    return fail(400, "Choose an enabled member with this group role.");
}
export async function detail(
  db: Reader,
  serviceId: string,
  pushEnabled: boolean,
) {
  const [service] = await db
    .select()
    .from(services)
    .where(eq(services.id, serviceId));
  if (!service) return fail(404, "Service not found");
  const groups = await db
    .select({
      id: serviceGroups.id,
      groupId: serviceGroups.groupId,
      name: peopleGroups.name,
    })
    .from(serviceGroups)
    .innerJoin(peopleGroups, eq(peopleGroups.id, serviceGroups.groupId))
    .where(eq(serviceGroups.serviceId, serviceId))
    .orderBy(asc(peopleGroups.name));
  const slots = await db
    .select({ slot: serviceAssignments })
    .from(serviceAssignments)
    .innerJoin(
      serviceGroups,
      eq(serviceGroups.id, serviceAssignments.serviceGroupId),
    )
    .where(eq(serviceGroups.serviceId, serviceId))
    .orderBy(asc(serviceAssignments.id));
  return {
    revision: service.revision,
    groups,
    slots: slots.map((s) => s.slot),
    notifications:
      pushEnabled && (await serviceAcceptsInvitations(db, service))
        ? await invitationCounts(db, await pendingAssignmentPush(db, serviceId))
        : undefined,
  };
}
// A service without an estimated end remains available through its calendar day.
export function serviceEndTime(
  service: { serviceDate: string | null; startTime: string | null },
  minutes: number,
  timeZone = hostTimeZone(),
) {
  return new Date(
    service.serviceDate
      ? endOfServiceInZone(
          service.serviceDate,
          service.startTime,
          minutes,
          timeZone,
        )
      : 0,
  );
}
export function serviceHasEnded(
  service: { serviceDate: string | null; startTime: string | null },
  minutes: number,
  now = new Date(),
  timeZone = hostTimeZone(),
) {
  return serviceEndTime(service, minutes, timeZone).getTime() <= now.getTime();
}
export async function serviceInvitationDeadline(
  db: Reader,
  service: typeof services.$inferSelect,
) {
  if (service.isTemplate || service.archivedAt || !service.serviceDate)
    return null;
  const [duration] = await db
    .select({
      minutes: sql<number>`coalesce(sum(${serviceItems.durationMinutes}), 0)::integer`,
    })
    .from(serviceItems)
    .where(eq(serviceItems.serviceId, service.id));
  return serviceEndTime(
    service,
    duration.minutes,
    effectiveTimeZone(await getServerLocation(db)),
  );
}

async function serviceAcceptsInvitations(
  db: Reader,
  service: typeof services.$inferSelect,
) {
  const deadline = await serviceInvitationDeadline(db, service);
  return !!deadline && deadline.getTime() > Date.now();
}

export async function scheduling(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof peopleAuth>,
) {
  const pushEnabled = !!pushConfiguration();
  const mutate = async (
    serviceId: string,
    expected: number,
    work: (tx: Tx, service: typeof services.$inferSelect) => Promise<void>,
  ) =>
    db.transaction(async (tx) => {
      const [service] = await tx
        .select()
        .from(services)
        .where(eq(services.id, serviceId))
        .for("update");
      if (!service) return fail(404, "Service not found");
      if (service.revision !== expected)
        return fail(
          409,
          "This service changed. Reload before saving assignments.",
        );
      if (service.archivedAt)
        return fail(409, "Restore this archived service before editing it.");
      await work(tx, service);
      await tx
        .update(services)
        .set({ revision: expected + 1, updatedAt: new Date() })
        .where(eq(services.id, serviceId));
      return detail(tx, serviceId, pushEnabled);
    });
  app.get("/api/scheduling/directory", async (req) => {
    await auth.requireApps(req, "plans");
    return {
      groups: await db
        .select()
        .from(peopleGroups)
        .orderBy(asc(peopleGroups.name)),
      roles: await db.select().from(groupRoles).orderBy(asc(groupRoles.name)),
      members: await db.select().from(groupMembers),
      users: await db
        .select({
          id: users.id,
          name: users.name,
          firstName: users.firstName,
          lastName: users.lastName,
          photoVersion: users.photoVersion,
        })
        .from(users)
        .where(eq(users.enabled, true))
        .orderBy(asc(users.name)),
    };
  });
  app.get<{ Params: { id: string } }>(
    "/api/services/:id/staffing",
    async (req) => {
      await auth.requireApps(req, "plans");
      return detail(db, id.parse(req.params.id), pushEnabled);
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/services/:id/staffing/invitations",
    async (req) => {
      await auth.requireApps(req, "plans");
      if (!pushEnabled)
        return fail(503, "Push notifications are unavailable on this server.");
      const serviceId = id.parse(req.params.id);
      const data = z.object({ revision }).strict().parse(req.body);
      let queued = 0;
      const staffing = await mutate(
        serviceId,
        data.revision,
        async (tx, service) => {
          if (!(await serviceAcceptsInvitations(tx, service)))
            return fail(
              409,
              "Invitations can only be sent for an upcoming service.",
            );
          queued = await enqueueAssignmentPush(
            tx,
            serviceId,
            await pendingAssignmentPush(tx, serviceId),
          );
        },
      );
      return { queued, staffing };
    },
  );
  app.put<{ Params: { id: string } }>(
    "/api/services/:id/staffing/groups",
    async (req) => {
      await auth.requireApps(req, "plans");
      const serviceId = id.parse(req.params.id);
      const data = z
        .object({ revision, groupIds: z.array(id).max(100) })
        .strict()
        .parse(req.body);
      if (new Set(data.groupIds).size !== data.groupIds.length)
        return fail(400, "Choose each group only once.");
      return mutate(serviceId, data.revision, async (tx) => {
        const all = new Set(
          (await tx.select().from(peopleGroups)).map((g) => g.id),
        );
        if (data.groupIds.some((g) => !all.has(g)))
          return fail(400, "Choose an existing group.");
        const old = await tx
          .select()
          .from(serviceGroups)
          .where(eq(serviceGroups.serviceId, serviceId));
        for (const group of old)
          if (!data.groupIds.includes(group.groupId))
            await tx
              .delete(serviceGroups)
              .where(eq(serviceGroups.id, group.id));
        for (const groupId of data.groupIds)
          if (!old.some((g) => g.groupId === groupId))
            await tx.insert(serviceGroups).values({ serviceId, groupId });
      });
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/services/:id/staffing/slots",
    async (req, reply) => {
      await auth.requireApps(req, "plans");
      const serviceId = id.parse(req.params.id);
      const data = z
        .object({
          revision,
          groupId: id,
          roleId: id,
        })
        .strict()
        .parse(req.body);
      const result = await mutate(serviceId, data.revision, async (tx) => {
        const [group] = await tx
          .select()
          .from(serviceGroups)
          .where(
            and(
              eq(serviceGroups.serviceId, serviceId),
              eq(serviceGroups.groupId, data.groupId),
            ),
          );
        const [role] = await tx
          .select()
          .from(groupRoles)
          .where(
            and(
              eq(groupRoles.id, data.roleId),
              eq(groupRoles.groupId, data.groupId),
            ),
          );
        if (!group || !role)
          return fail(400, "Choose a role in a responsible group.");
        await tx.insert(serviceAssignments).values({
          serviceGroupId: group.id,
          roleId: data.roleId,
        });
      });
      return reply.code(201).send(result);
    },
  );
  app.put<{ Params: { id: string; slotId: string } }>(
    "/api/services/:id/staffing/slots/:slotId",
    async (req) => {
      await auth.requireApps(req, "plans");
      const serviceId = id.parse(req.params.id),
        slotId = id.parse(req.params.slotId);
      const data = z
        .object({ revision, userId: id.nullable() })
        .strict()
        .parse(req.body);
      return mutate(serviceId, data.revision, async (tx, service) => {
        const [row] = await tx
          .select({ slot: serviceAssignments, group: serviceGroups })
          .from(serviceAssignments)
          .innerJoin(
            serviceGroups,
            eq(serviceGroups.id, serviceAssignments.serviceGroupId),
          )
          .where(
            and(
              eq(serviceAssignments.id, slotId),
              eq(serviceGroups.serviceId, serviceId),
            ),
          )
          .for("update");
        if (!row) return fail(404, "Assignment not found.");
        if (data.userId) {
          await eligibleMember(
            tx,
            row.group.groupId,
            data.userId,
            row.slot.roleId,
          );
          const others = await tx
            .select()
            .from(serviceAssignments)
            .where(
              and(
                eq(serviceAssignments.serviceGroupId, row.group.id),
                eq(serviceAssignments.roleId, row.slot.roleId),
                eq(serviceAssignments.userId, data.userId),
              ),
            );
          if (others.some((slot) => slot.id !== slotId))
            return fail(
              409,
              "This person is already assigned to this role in this service.",
            );
        }
        if (row.slot.userId === data.userId) return;
        const [assigned] = await tx
          .update(serviceAssignments)
          .set({
            userId: data.userId,
            status: "Unconfirmed",
            revision: row.slot.revision + 1,
            invitedAt: null,
          })
          .where(eq(serviceAssignments.id, slotId))
          .returning();
        if (
          assigned.userId &&
          pushEnabled &&
          (await serviceAcceptsInvitations(tx, service))
        )
          await enqueueAssignmentPush(tx, serviceId, [assigned]);
      });
    },
  );
  app.delete<{ Params: { id: string; slotId: string } }>(
    "/api/services/:id/staffing/slots/:slotId",
    async (req) => {
      await auth.requireApps(req, "plans");
      const serviceId = id.parse(req.params.id),
        slotId = id.parse(req.params.slotId);
      const data = z.object({ revision }).strict().parse(req.body);
      return mutate(serviceId, data.revision, async (tx) => {
        const [slot] = await tx
          .select({ id: serviceAssignments.id })
          .from(serviceAssignments)
          .innerJoin(
            serviceGroups,
            eq(serviceGroups.id, serviceAssignments.serviceGroupId),
          )
          .where(
            and(
              eq(serviceAssignments.id, slotId),
              eq(serviceGroups.serviceId, serviceId),
            ),
          );
        if (!slot) return fail(404, "Assignment not found.");
        await tx
          .delete(serviceAssignments)
          .where(eq(serviceAssignments.id, slotId));
      });
    },
  );
  const upcoming = async (userId: string) => {
    const rows = await db
      .select({
        assignment: serviceAssignments,
        service: services,
        group: peopleGroups.name,
        role: groupRoles.name,
      })
      .from(serviceAssignments)
      .innerJoin(
        serviceGroups,
        eq(serviceGroups.id, serviceAssignments.serviceGroupId),
      )
      .innerJoin(services, eq(services.id, serviceGroups.serviceId))
      .innerJoin(peopleGroups, eq(peopleGroups.id, serviceGroups.groupId))
      .innerJoin(groupRoles, eq(groupRoles.id, serviceAssignments.roleId))
      .where(
        and(
          eq(serviceAssignments.userId, userId),
          eq(services.isTemplate, false),
          isNull(services.archivedAt),
        ),
      )
      .orderBy(
        asc(services.serviceDate),
        asc(services.startTime),
        asc(peopleGroups.name),
        asc(groupRoles.name),
      );
    const durations = await db
      .select({
        serviceId: serviceItems.serviceId,
        minutes: sql<number>`sum(${serviceItems.durationMinutes})::integer`,
      })
      .from(serviceItems)
      .groupBy(serviceItems.serviceId);
    const times = new Map(durations.map((d) => [d.serviceId, d.minutes]));
    if (!rows.length) return [];
    const timeZone = effectiveTimeZone(await getServerLocation(db));
    const now = Date.now();
    return rows.flatMap((r) => {
      const endsAt = serviceEndTime(
        r.service,
        times.get(r.service.id) ?? 0,
        timeZone,
      );
      return endsAt.getTime() <= now
        ? []
        : [
            {
              ...r.assignment,
              endsAt: endsAt.toISOString(),
              serviceId: r.service.id,
              serviceTitle: r.service.title,
              serviceDate: r.service.serviceDate,
              startTime: r.service.startTime,
              location: r.service.location,
              groupName: r.group,
              roleName: r.role,
            },
          ];
    });
  };
  app.get("/api/auth/assignments", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return upcoming((await auth.operator(req)).id);
  });
  app.put<{ Params: { id: string } }>(
    "/api/auth/assignments/:id",
    async (req) => {
      const user = await auth.operator(req),
        assignmentId = id.parse(req.params.id);
      const data = z
        .object({ revision, status: z.enum(["Confirmed", "Declined"]) })
        .strict()
        .parse(req.body);
      await db.transaction(async (tx) => {
        // The same service lock serializes responses with reassignments and removal.
        const [found] = await tx
          .select({ serviceId: serviceGroups.serviceId })
          .from(serviceAssignments)
          .innerJoin(
            serviceGroups,
            eq(serviceGroups.id, serviceAssignments.serviceGroupId),
          )
          .where(
            and(
              eq(serviceAssignments.id, assignmentId),
              eq(serviceAssignments.userId, user.id),
            ),
          );
        if (!found) return fail(404, "Assignment not found.");
        const [service] = await tx
          .select()
          .from(services)
          .where(eq(services.id, found.serviceId))
          .for("update");
        const [slot] = await tx
          .select()
          .from(serviceAssignments)
          .where(
            and(
              eq(serviceAssignments.id, assignmentId),
              eq(serviceAssignments.userId, user.id),
            ),
          )
          .for("update");
        if (!slot) return fail(404, "Assignment not found.");
        if (slot.revision !== data.revision)
          return fail(
            409,
            "This assignment changed. Reload before responding.",
          );
        const items = await tx
          .select()
          .from(serviceItems)
          .where(eq(serviceItems.serviceId, service.id));
        if (
          service.isTemplate ||
          service.archivedAt ||
          serviceHasEnded(
            service,
            items.reduce((n, i) => n + i.durationMinutes, 0),
            new Date(),
            effectiveTimeZone(await getServerLocation(tx)),
          )
        )
          return fail(409, "This service has already ended or is archived.");
        await tx
          .update(serviceAssignments)
          .set({ status: data.status, revision: slot.revision + 1 })
          .where(eq(serviceAssignments.id, assignmentId));
        await tx
          .update(services)
          .set({ revision: service.revision + 1, updatedAt: new Date() })
          .where(eq(services.id, service.id));
      });
      return upcoming(user.id);
    },
  );
}
