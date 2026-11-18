import { buildApp as productionApp } from "../src/app.js";
import { slideOperators, type Database } from "@church/database";
import { eq } from "drizzle-orm";
import { randomUUID, scryptSync } from "node:crypto";
// Existing subsystem tests use real Admin sessions for their setup requests.
// Registration fixtures are inserted directly; production registration stays closed.
export async function buildApp(db: Database, dir: string) {
  const app = await productionApp(db, dir),
    inject = app.inject.bind(app);
  const username = "fixture-" + randomUUID().slice(0, 12),
    password = "fixture-password-long";
  const make = async (name: string, pw: string) => {
    const salt = randomUUID();
    await db.insert(slideOperators).values({
      name,
      passwordHash: salt + ":" + scryptSync(pw, salt, 64).toString("hex"),
      userType: "Admin",
    });
  };
  app.addHook("onClose", async () => {
    await db.delete(slideOperators).where(eq(slideOperators.name, username));
  });
  await make(username, password);
  const login = await inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: username, password },
    }),
    token = login.json().token;
  app.inject = ((options: any, ...rest: any[]) => {
    const o = typeof options === "string" ? { url: options } : { ...options };
    if (o.url === "/api/slides/auth/register")
      return (async () => {
        await make(o.payload.name, o.payload.password);
        const res = await inject({ ...o, url: "/api/auth/login" });
        Object.defineProperty(res, "statusCode", { value: 201 });
        return res;
      })();
    if (
      /^\/api\/(songs|arrangements|resources|services)(?:\/|\?|$)/.test(
        o.url,
      ) &&
      !o.headers?.authorization
    )
      o.headers = { ...o.headers, authorization: `Bearer ${token}` };
    return (inject as any)(o, ...rest);
  }) as typeof app.inject;
  return app;
}
