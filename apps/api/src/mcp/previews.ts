import {
  mcpPlanPreviews as previews,
  mcpGrants,
  type Database,
} from "@church/database";
import { and, eq, gt, lt } from "drizzle-orm";
import { z } from "zod";
import { RequestError } from "../modules/planning.js";
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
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
type Outcome = { fingerprint: string; before: unknown; after: unknown };
// Use a private rollback signal so both preview creation and later visual
// renders exercise the real mutations without committing them.
export async function simulate<T>(
  tx: Tx,
  execute: (nested: Tx) => Promise<T>,
): Promise<T> {
  const rollback = new Error("Rollback preview");
  let result!: T;
  try {
    await tx.transaction(async (nested) => {
      result = await execute(nested);
      throw rollback;
    });
    throw new Error("Preview did not roll back");
  } catch (error) {
    if (error !== rollback) throw error;
    return result;
  }
}
export async function previewChanges<T extends { target: { action: string } }>(
  db: Database,
  grantId: string,
  input: T,
  execute: (tx: Tx, input: T) => Promise<Outcome>,
) {
  return db.transaction(
    async (tx) => {
      const outcome = await simulate(tx, (nested) => execute(nested, input));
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

export async function consumePreview(
  tx: Tx,
  grantId: string,
  previewId: string,
  permission: "plansWrite" | "songsWrite" | "slidesWrite" | "themesWrite",
) {
  const [grant] = await tx
    .select()
    .from(mcpGrants)
    .where(and(eq(mcpGrants.id, grantId), gt(mcpGrants.expiresAt, new Date())))
    .for("share");
  if (
    !grant?.permissions.includes(permission) ||
    (grant.accessPermissions && !grant.accessPermissions.includes(permission))
  )
    reject("Reconnect with permission to make these changes.");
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
      "Preview expired, already applied, or unavailable. Check the current data before previewing again.",
    );
  return { grant, preview };
}
