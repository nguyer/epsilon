import { readFile } from "node:fs/promises";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { connect, slideOperators, type Database } from "@church/database";
import { hashPassword } from "./modules/people.js";
import { pathToFileURL } from "node:url";

export async function bootstrapAdmin(
  db: Database,
  name: string,
  password: string,
) {
  name = z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]{3,40}$/)
    .parse(name);
  password = z.string().min(16).max(200).parse(password);
  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    // Same lock as interactive registration and administrator management.
    await tx.execute(sql`select pg_advisory_xact_lock(824108)`);
    if (
      (await tx.select({ id: slideOperators.id }).from(slideOperators).limit(1))
        .length
    )
      return false; // Never reset credentials or promote an existing account.
    await tx
      .insert(slideOperators)
      .values({
        name,
        passwordHash,
        userType: "Admin",
        mustChangePassword: true,
      });
    return true;
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (
    !process.env.DATABASE_URL ||
    !process.env.BOOTSTRAP_ADMIN_NAME ||
    !process.env.BOOTSTRAP_ADMIN_PASSWORD_FILE
  )
    throw new Error(
      "DATABASE_URL, BOOTSTRAP_ADMIN_NAME and BOOTSTRAP_ADMIN_PASSWORD_FILE are required",
    );
  const password = (
    await readFile(process.env.BOOTSTRAP_ADMIN_PASSWORD_FILE, "utf8")
  ).replace(/\r?\n$/, "");
  const connection = connect(process.env.DATABASE_URL);
  try {
    console.log(
      (await bootstrapAdmin(
        connection.db,
        process.env.BOOTSTRAP_ADMIN_NAME,
        password,
      ))
        ? "Administrator initialized; password change required."
        : "Existing accounts preserved; initialization skipped.",
    );
  } finally {
    await connection.close();
  }
}
