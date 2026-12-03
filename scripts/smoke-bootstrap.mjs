import assert from "node:assert/strict";
import { writeFile, unlink } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import postgres from "postgres";
const passwordFile = "/tmp/epsilon-bootstrap-password";
const client = postgres(process.env.DATABASE_URL, { max: 1 });
try {
  const run = () =>
    execFileSync(process.execPath, ["dist/bootstrap-admin.js"], {
      env: {
        ...process.env,
        BOOTSTRAP_ADMIN_NAME: "initial-admin",
        BOOTSTRAP_ADMIN_PASSWORD_FILE: passwordFile,
      },
      encoding: "utf8",
    });
  await writeFile(passwordFile, "initial-smoke-password-long\n", {
    mode: 0o600,
  });
  assert.match(run(), /initialized/);
  const before =
    await client`select name, password_hash, user_type, must_change_password from slide_operators`;
  assert.equal(before.length, 1);
  assert.equal(before[0].name, "initial-admin");
  assert.equal(before[0].user_type, "Admin");
  assert.equal(before[0].must_change_password, true);
  await writeFile(passwordFile, "replacement-smoke-password-long\n");
  assert.match(run(), /skipped/);
  const after =
    await client`select name, password_hash, user_type, must_change_password from slide_operators`;
  assert.deepEqual(after, before);
  console.log(
    "Compiled administrator bootstrap is idempotent and preserves credentials.",
  );
} finally {
  await client.end();
  await unlink(passwordFile);
}
