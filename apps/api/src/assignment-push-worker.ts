import type { FastifyInstance } from "fastify";
import webPush from "web-push";
import {
  assignmentPushJobs,
  groupRoles,
  pushSubscriptions,
  serviceAssignments,
  serviceGroups,
  services,
  slideOperators,
  systemSettings,
  type Database,
} from "@church/database";
import { resolveLanguage, translate } from "@church/i18n";
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import { pushConfiguration, pushEndpoint } from "./modules/push-config.js";
import { serviceInvitationDeadline } from "./modules/scheduling.js";

type Job = typeof assignmentPushJobs.$inferSelect;
const leaseMs = 120_000;
const pollMs = 30_000;
const maxAttempts = 5;
const expiryMs = 86_400_000;

async function claim(db: Database) {
  return db.transaction(async (tx) => {
    const now = new Date();
    const ready = await tx
      .select({ id: assignmentPushJobs.id })
      .from(assignmentPushJobs)
      .where(lte(assignmentPushJobs.runAfter, now))
      .orderBy(asc(assignmentPushJobs.runAfter))
      .limit(12)
      .for("update", { skipLocked: true });
    if (!ready.length) return [];
    return tx
      .update(assignmentPushJobs)
      .set({
        runAfter: new Date(now.getTime() + leaseMs),
        attempts: sql`${assignmentPushJobs.attempts} + 1`,
      })
      .where(
        inArray(
          assignmentPushJobs.id,
          ready.map(({ id }) => id),
        ),
      )
      .returning();
  });
}

async function payloadFor(db: Database, job: Job) {
  const [entry] = await db
    .select({
      subscription: pushSubscriptions,
      language: slideOperators.language,
      service: services,
    })
    .from(pushSubscriptions)
    .innerJoin(slideOperators, eq(slideOperators.id, pushSubscriptions.userId))
    .innerJoin(services, eq(services.id, job.serviceId))
    .where(
      and(
        eq(pushSubscriptions.id, job.subscriptionId),
        eq(slideOperators.enabled, true),
      ),
    );
  if (!entry || !pushEndpoint.safeParse(entry.subscription.endpoint).success)
    return null;
  const deadline = await serviceInvitationDeadline(db, entry.service);
  if (!deadline || deadline.getTime() <= Date.now()) return null;
  const slots = await db
    .select({
      id: serviceAssignments.id,
      revision: serviceAssignments.revision,
      role: groupRoles.name,
    })
    .from(serviceAssignments)
    .innerJoin(groupRoles, eq(groupRoles.id, serviceAssignments.roleId))
    .innerJoin(
      serviceGroups,
      eq(serviceGroups.id, serviceAssignments.serviceGroupId),
    )
    .where(
      and(
        eq(serviceGroups.serviceId, job.serviceId),
        inArray(
          serviceAssignments.id,
          job.slots.map(({ id }) => id),
        ),
        eq(serviceAssignments.userId, entry.subscription.userId),
        eq(serviceAssignments.status, "Unconfirmed"),
      ),
    );
  const revisions = new Map(job.slots.map((slot) => [slot.id, slot]));
  const valid = slots.filter(
    (slot) => revisions.get(slot.id)?.revision === slot.revision,
  );
  if (!valid.length) return null;
  const reminder = valid.every((slot) => revisions.get(slot.id)?.reminder);
  const [settings] = await db
    .select({ language: systemSettings.defaultLanguage })
    .from(systemSettings)
    .where(eq(systemSettings.id, "church"));
  const locale = resolveLanguage(entry.language, settings?.language);
  const roles = new Intl.ListFormat(locale)
    .format([...new Set(valid.map(({ role }) => role))])
    .slice(0, 280);
  const formattedDate = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(entry.service.serviceDate! + "T12:00:00Z"));
  return {
    subscription: {
      endpoint: entry.subscription.endpoint,
      keys: {
        p256dh: entry.subscription.p256dh,
        auth: entry.subscription.authSecret,
      },
    },
    payload: JSON.stringify({
      title: translate(
        locale,
        reminder ? "Assignment reminder" : "New service assignment",
      ),
      body: `${entry.service.title} · ${formattedDate}\n${roles}`,
      serviceId: job.serviceId,
      assignmentId: valid[0].id,
    }),
    ttl: Math.max(
      0,
      Math.min(3600, Math.floor((deadline.getTime() - Date.now()) / 1000)),
    ),
  };
}

export async function deliverAssignmentPush(
  db: Database,
  config: NonNullable<ReturnType<typeof pushConfiguration>>,
  send = webPush.sendNotification,
) {
  const jobs = await claim(db);
  const outcomes = await Promise.allSettled(
    jobs.map(async (job) => {
      const lease = and(
        eq(assignmentPushJobs.id, job.id),
        eq(assignmentPushJobs.attempts, job.attempts),
      );
      const finish = () => db.delete(assignmentPushJobs).where(lease);
      if (
        job.attempts > maxAttempts ||
        Date.now() - job.createdAt.getTime() >= expiryMs
      ) {
        await finish();
        return;
      }
      const message = await payloadFor(db, job);
      if (!message) {
        await finish();
        return;
      }
      try {
        await send(message.subscription, message.payload, {
          vapidDetails: config,
          TTL: message.ttl,
          topic: job.serviceId.replaceAll("-", ""),
          timeout: 10_000,
        });
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await db
            .delete(pushSubscriptions)
            .where(eq(pushSubscriptions.id, job.subscriptionId));
          return;
        }
        if (
          (!status || status === 429 || status >= 500) &&
          job.attempts < maxAttempts
        ) {
          await db
            .update(assignmentPushJobs)
            .set({
              runAfter: new Date(Date.now() + pollMs * 2 ** (job.attempts - 1)),
            })
            .where(lease);
          return;
        }
        await finish();
        // Report terminal delivery failures without logging the subscription endpoint.
        throw new Error(
          `Assignment notification delivery failed (${status ?? "network"}).`,
        );
      }
      await finish();
    }),
  );
  const failure = outcomes.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
  return jobs.length;
}

export function startAssignmentPush(app: FastifyInstance, db: Database) {
  const configured = pushConfiguration();
  if (!configured) return;
  const config = configured;
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let wakeRequested = false;
  function wake() {
    if (stopped) return;
    if (running) {
      wakeRequested = true;
      return;
    }
    clearTimeout(timer);
    running = deliverAssignmentPush(db, config)
      .then((count) => {
        if (count === 12) wakeRequested = true;
      })
      .catch((error) =>
        app.log.error({ message: error.message }, "Assignment notifications"),
      )
      .finally(() => {
        running = undefined;
        if (stopped) return;
        const delay = wakeRequested ? 0 : pollMs;
        wakeRequested = false;
        timer = setTimeout(wake, delay);
        timer.unref();
      });
  }
  app.addHook("onReady", async () => {
    wake();
  });
  app.addHook("onResponse", async (req, reply) => {
    if (
      reply.statusCode < 300 &&
      req.method !== "GET" &&
      /^\/api\/services\/[^/]+\/staffing\/(?:invitations|slots\/[^/?]+)$/.test(
        req.url,
      )
    )
      wake();
  });
  app.addHook("preClose", async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  });
}
