import { z } from "zod";
import type { McpPermission } from "@church/planning-model";
import { isIP } from "node:net";
import { get } from "node:https";
import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";
import { mcpClients, type Database } from "@church/database";
import { and, eq, sql, lt } from "drizzle-orm";
import { randomUUID } from "node:crypto";

export const scope = "epsilon.read";
export const writeScope = "epsilon.plans.write";
export const songScope = "epsilon.songs.write";
export const slideScope = "epsilon.slides.write";
export const mediaScope = "epsilon.media.write";
export const writeScopes: Partial<Record<McpPermission, string>> = {
  plansWrite: writeScope,
  songsWrite: songScope,
  chartsWrite: songScope,
  resourcesWrite: songScope,
  slidesWrite: slideScope,
  themesWrite: slideScope,
  mediaWrite: mediaScope,
};
export const scopeInput = z
  .string()
  .max(128)
  .refine((value) => {
    const parts = value.split(" ");
    return (
      parts.includes(scope) &&
      new Set(parts).size === parts.length &&
      parts.every((p) =>
        [scope, writeScope, songScope, slideScope, mediaScope].includes(p),
      )
    );
  });
export function grantedScopes(permissions: string[]) {
  return [
    ...new Set([
      scope,
      ...Object.entries(writeScopes)
        .filter(([key]) => permissions.includes(key))
        .map(([, value]) => value),
    ]),
  ];
}
export const clientName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{C}]+$/u);
export const redirect = z
  .string()
  .url()
  .max(2048)
  .refine((s) => {
    if (!URL.canParse(s)) return false;
    const u = new URL(s);
    return (
      !u.username &&
      !u.password &&
      !s.includes("#") &&
      s === s.trim() &&
      (u.protocol === "https:" ||
        (u.protocol === "http:" &&
          ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname))) &&
      !["state", "code", "iss", "error"].some((k) => u.searchParams.has(k))
    );
  });
export const registration = z.object({
  client_name: clientName,
  redirect_uris: z.array(redirect).min(1).max(12),
  token_endpoint_auth_method: z.literal("none").optional(),
  grant_types: z
    .array(z.enum(["authorization_code", "refresh_token"]))
    .refine((g) => g.includes("authorization_code"))
    .optional(),
  response_types: z.array(z.literal("code")).min(1).optional(),
  scope: scopeInput.optional(),
});

// Only administrators import metadata. Pin a public DNS answer for the TLS
// connection, keep hostname verification, and never follow redirects.
export async function publicHttpsTarget(url: URL) {
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    url.port ||
    url.pathname === "/" ||
    isIP(url.hostname) ||
    url.hostname.startsWith("[")
  )
    throw new Error();
  const records = await lookup(url.hostname, { all: true });
  if (
    !records.length ||
    records.some((r) => ipaddr.parse(r.address).range() !== "unicast")
  )
    throw new Error();
  return records.find((r) => r.family === 4) ?? records[0];
}
export async function importMetadata(id: string) {
  const url = new URL(id);
  const target = await publicHttpsTarget(url);
  const body = await new Promise<string>((resolve, reject) => {
    const request = get(
      url,
      {
        agent: false,
        signal: AbortSignal.timeout(5000),
        family: target.family,
        lookup: (_host, _options, cb) =>
          cb(null, target.address, target.family),
        headers: { Accept: "application/json" },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.destroy();
          reject(new Error());
          return;
        }
        let raw = "";
        res.setEncoding("utf8");
        res.on("error", reject);
        res.on("data", (chunk) => {
          raw += chunk;
          if (raw.length > 65536) res.destroy(new Error());
        });
        res.on("end", () => resolve(raw));
      },
    );
    request.on("error", reject);
  });
  return parseDocument(id, JSON.parse(body));
}
export function parseDocument(id: string, body: unknown) {
  const doc = z
    .object({
      client_id: z.literal(id),
      token_endpoint_auth_method: z.string().optional(),
      token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
    })
    .parse(body);
  if (
    !(
      doc.token_endpoint_auth_methods_supported ?? [
        doc.token_endpoint_auth_method ?? "none",
      ]
    ).includes("none")
  )
    throw new Error();
  return registration.parse({
    ...(body as object),
    token_endpoint_auth_method: "none",
    scope: undefined,
  });
}

export async function registerPending(
  db: Database,
  input: z.infer<typeof registration>,
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(824112)`);
    const pending = eq(mcpClients.approved, false);
    await tx
      .delete(mcpClients)
      .where(
        and(
          pending,
          eq(mcpClients.kind, "dynamic"),
          lt(mcpClients.createdAt, new Date(Date.now() - 86400000)),
        ),
      );
    if (
      (await tx.$count(
        mcpClients,
        and(pending, eq(mcpClients.kind, "dynamic")),
      )) >= 50
    )
      return;
    const id = randomUUID();
    await tx.insert(mcpClients).values({
      id,
      kind: "dynamic",
      name: input.client_name,
      redirects: input.redirect_uris,
    });
    return {
      client_id: id,
      client_name: input.client_name,
      redirect_uris: input.redirect_uris,
      token_endpoint_auth_method: "none",
      scope: input.scope ?? scope,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    };
  });
}
