import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  assignmentPushJobs,
  pushSubscriptions,
  serviceAssignments,
  serviceGroups,
  slideOperators,
  type Database,
} from "@church/database";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { peopleAuth } from "./people.js";
import {
  pushConfiguration,
  pushEndpoint,
  pushSubscriptionInput,
} from "./push-config.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Pick<Database, "select">;
type Slot = Pick<
  typeof serviceAssignments.$inferSelect,
  "id" | "revision" | "invitedAt" | "userId"
>;

export function assignmentPushRoutes(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof peopleAuth>,
) {
  const config = pushConfiguration();
  app.get("/api/auth/push", async (req, reply) => {
    await auth.operator(req);
    return reply
      .header("Cache-Control", "private, no-store")
      .send({ publicKey: config?.publicKey ?? null });
  });
  app.post("/api/auth/push/status", async (req) => {
    const user = await auth.operator(req);
    const { endpoint } = z.object({ endpoint: pushEndpoint }).parse(req.body);
    const [row] = await db
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.endpoint, endpoint),
          eq(pushSubscriptions.userId, user.id),
        ),
      );
    return { enabled: !!row };
  });
  app.put("/api/auth/push", async (req, reply) => {
    const user = await auth.operator(req);
    if (!config)
      return reply.code(503).send({
        message: "Push notifications are unavailable on this server.",
      });
    const subscription = pushSubscriptionInput.parse(req.body);
    const sessionHash = createHash("sha256")
      .update(auth.token(req)!)
      .digest("hex");
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.endpoint, subscription.endpoint))
        .for("update");
      // A device may switch accounts. Never transfer queued notifications to the new owner.
      if (existing && existing.userId !== user.id) {
        if (
          existing.p256dh !== subscription.keys.p256dh ||
          existing.authSecret !== subscription.keys.auth
        )
          throw Object.assign(
            new Error("This device subscription changed. Try again."),
            { statusCode: 409 },
          );
        await tx
          .delete(pushSubscriptions)
          .where(eq(pushSubscriptions.id, existing.id));
      }
      const values = {
        userId: user.id,
        p256dh: subscription.keys.p256dh,
        authSecret: subscription.keys.auth,
        sessionHash,
      };
      const [saved] = await tx
        .insert(pushSubscriptions)
        .values({ endpoint: subscription.endpoint, ...values })
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: values,
          setWhere: eq(pushSubscriptions.userId, user.id),
        })
        .returning({ id: pushSubscriptions.id });
      if (!saved)
        throw Object.assign(
          new Error("This device subscription changed. Try again."),
          { statusCode: 409 },
        );
    });
    return { enabled: true };
  });
  app.delete("/api/auth/push", async (req) => {
    const user = await auth.operator(req);
    const { endpoint } = z.object({ endpoint: pushEndpoint }).parse(req.body);
    await db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.endpoint, endpoint),
          eq(pushSubscriptions.userId, user.id),
        ),
      );
    return { enabled: false };
  });
}

export async function pendingAssignmentPush(db: Reader, serviceId: string) {
  return db
    .select({
      id: serviceAssignments.id,
      revision: serviceAssignments.revision,
      invitedAt: serviceAssignments.invitedAt,
      userId: serviceAssignments.userId,
    })
    .from(serviceAssignments)
    .innerJoin(
      serviceGroups,
      eq(serviceGroups.id, serviceAssignments.serviceGroupId),
    )
    .innerJoin(slideOperators, eq(slideOperators.id, serviceAssignments.userId))
    .where(
      and(
        eq(serviceGroups.serviceId, serviceId),
        eq(serviceAssignments.status, "Unconfirmed"),
        eq(slideOperators.enabled, true),
      ),
    );
}

async function recipientDevices(db: Reader, slots: Slot[]) {
  const users = [
    ...new Set(slots.flatMap(({ userId }) => (userId ? [userId] : []))),
  ];
  if (!users.length) return [];
  return db
    .select({ id: pushSubscriptions.id, userId: pushSubscriptions.userId })
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.userId, users));
}

export async function invitationCounts(db: Reader, slots: Slot[]) {
  const devices = await recipientDevices(db, slots);
  const users = new Set(devices.map(({ userId }) => userId));
  const invitations = new Set(
    slots.flatMap((slot) =>
      slot.userId && !slot.invitedAt && users.has(slot.userId)
        ? [slot.userId]
        : [],
    ),
  );
  const reminders = [...users].filter((id) => !invitations.has(id));
  const unavailable = new Set(
    slots.flatMap((slot) =>
      slot.userId && !users.has(slot.userId) ? [slot.userId] : [],
    ),
  );
  return {
    invitations: invitations.size,
    reminders: reminders.length,
    unavailable: unavailable.size,
  };
}

export async function enqueueAssignmentPush(
  tx: Tx,
  serviceId: string,
  slots: Slot[],
) {
  const devices = await recipientDevices(tx, slots);
  if (!devices.length) return 0;
  await tx.insert(assignmentPushJobs).values(
    devices.map((device) => ({
      serviceId,
      subscriptionId: device.id,
      slots: slots
        .filter((slot) => slot.userId === device.userId)
        .map(({ id, revision, invitedAt }) => ({
          id,
          revision,
          reminder: !!invitedAt,
        })),
    })),
  );
  const notified = new Set(devices.map(({ userId }) => userId));
  const newInvites = slots.filter(
    (slot) => slot.userId && notified.has(slot.userId) && !slot.invitedAt,
  );
  if (newInvites.length)
    await tx
      .update(serviceAssignments)
      .set({ invitedAt: new Date() })
      .where(
        inArray(
          serviceAssignments.id,
          newInvites.map(({ id }) => id),
        ),
      );
  return notified.size;
}
