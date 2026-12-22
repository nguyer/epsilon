import { createHmac } from "node:crypto";
import {
  mcpGrants as grants,
  mcpConsentPreferences as preferences,
  mcpClients as clients,
  slideOperators as users,
  type Database,
} from "@church/database";
import { sql, and, eq, gt, isNull, or, lt, exists } from "drizzle-orm";
import { translate } from "@church/i18n";
import {
  validPermissions,
  canGrant,
  writeRequirements,
  mcpLabels,
  type McpSettings,
} from "@church/planning-model";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { consentStyle } from "./consent-style.js";
import {
  scopeInput,
  writeScope,
  songScope,
  slideScope,
  mediaScope,
  writeScopes,
  grantedScopes,
} from "./clients.js";
import {
  available,
  digest,
  random,
  settings,
  type Auth,
} from "./management.js";

const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const approved = (db: Database) =>
  exists(
    db
      .select({ id: clients.id })
      .from(clients)
      .where(and(eq(clients.id, grants.clientId), eq(clients.approved, true))),
  );

export const supportedScopes = (config: McpSettings) =>
  grantedScopes(config.permissions);
export async function mcpViewer(
  db: Database,
  config: McpSettings,
  req: FastifyRequest,
) {
  const raw = /^Bearer ((?:eps_)?[\w-]{43})$/i.exec(
    req.headers.authorization ?? "",
  )?.[1];
  if (!raw) return;
  return lookupViewer(db, config, eq(grants.accessHash, digest(raw)));
}

export async function uploadAuthorized(db: Database, grantId: string) {
  const config = await settings(db);
  if (!config.enabled) return false;
  const viewer = await lookupViewer(db, config, eq(grants.id, grantId));
  return viewer?.permissions.includes("resourcesWrite") ?? false;
}

async function lookupViewer(
  db: Database,
  config: McpSettings,
  match: ReturnType<typeof eq>,
) {
  const now = new Date();
  const [viewer] = await db
    .select({
      id: users.id,
      userType: users.userType,
      name: users.name,
      appAccess: users.appAccess,
      grantId: grants.id,
      clientId: grants.clientId,
      lastUsed: grants.lastUsedAt,
      allowed: grants.permissions,
      accessPermissions: grants.accessPermissions,
    })
    .from(grants)
    .innerJoin(users, eq(users.id, grants.userId))
    .where(
      and(
        eq(grants.resource, config.origin + "/mcp"),
        match,
        gt(grants.accessExpires, now),
        gt(grants.expiresAt, now),
        eq(users.enabled, true),
        eq(users.mustChangePassword, false),
        or(
          config.personalTokens ? isNull(grants.clientId) : undefined,
          approved(db),
        ),
      ),
    );
  if (!viewer) return;
  // Avoid a database write for every tool invocation.
  if (!viewer.lastUsed || now.getTime() - viewer.lastUsed.getTime() >= 60000)
    await db
      .update(grants)
      .set({ lastUsedAt: now })
      .where(eq(grants.id, viewer.grantId));
  const eligible = available(viewer, config);
  const permissions = eligible.filter(
    (p) =>
      viewer.allowed.includes(p) &&
      (!viewer.accessPermissions || viewer.accessPermissions.includes(p)),
  );
  // OAuth clients can request more access. Personal tokens have fixed grants.
  return {
    ...viewer,
    permissions,
    discoverable: viewer.clientId ? eligible : permissions,
  };
}

export function oauth(
  app: FastifyInstance,
  db: Database,
  auth: Auth,
  settings: (req: FastifyRequest) => McpSettings,
) {
  const protectedResource = async (req: FastifyRequest) => {
    const { origin } = settings(req);
    return {
      resource: origin + "/mcp",
      authorization_servers: [origin],
      scopes_supported: supportedScopes(settings(req)),
      bearer_methods_supported: ["header"],
    };
  };
  app.get("/.well-known/oauth-protected-resource/mcp", protectedResource);
  app.get("/.well-known/oauth-protected-resource", protectedResource);
  app.get("/.well-known/oauth-authorization-server", async (req) => {
    const { origin, dynamicRegistration } = settings(req);
    return {
      issuer: origin,
      authorization_endpoint: origin + "/oauth/authorize",
      token_endpoint: origin + "/oauth/token",
      ...(dynamicRegistration
        ? { registration_endpoint: origin + "/oauth/register" }
        : {}),
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      scopes_supported: supportedScopes(settings(req)),
    };
  });
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string", bodyLimit: 16384 },
    (_req, body, done) => {
      const params = new URLSearchParams(String(body));
      const data = Object.fromEntries(params);
      done(null, params.size === Object.keys(data).length ? data : null);
    },
  );
  const request = z.object({
    client_id: z.string().min(1).max(1024),
    redirect_uri: z.string().max(2048),
    response_type: z.literal("code"),
    code_challenge_method: z.literal("S256"),
    code_challenge: z.string().regex(/^[\w-]{43}$/),
    scope: scopeInput.optional(),
    resource: z.string(),
    state: z.string().min(1).max(2048).optional(),
  });
  async function authorization(req: FastifyRequest) {
    const parsed = request.safeParse(req.query);
    const config = settings(req);
    if (!parsed.success || parsed.data.resource !== config.origin + "/mcp")
      return;
    const q = parsed.data;
    const [client] = await db
      .select()
      .from(clients)
      .where(eq(clients.id, q.client_id));
    if (!client?.approved || !client.redirects.includes(q.redirect_uri)) return;
    const token = auth.token(req);
    const user =
      token && !req.headers.authorization
        ? await auth.operator(req).catch(() => null)
        : null;
    const permissions = user
      ? available(user, config).filter(
          (p) =>
            !writeRequirements[p] ||
            q.scope?.split(" ").includes(writeScopes[p]!),
        )
      : [];
    const binding =
      token && user
        ? createHmac("sha256", token)
            .update(
              JSON.stringify([q, client.id, permissions, config.refreshDays]),
            )
            .digest("base64url")
        : null;
    return { client, config, user, q, permissions, binding };
  }
  app.get("/oauth/authorize", { logLevel: "warn" }, async (req, reply) => {
    const context = await authorization(req);
    if (!context)
      return reply.code(400).send({
        error: "invalid_request",
        error_description:
          "Check the MCP URL and ask an administrator to approve this client and redirect URI.",
      });
    const { client, user, binding, permissions, q, config } = context;
    const language =
      user?.language ??
      (/^es/i.test(req.headers["accept-language"] ?? "") ? "es" : "en");
    const t = (key: string) => escapeHtml(translate(language, key));
    const [appearance] = user
      ? await db
          .select({
            choices: preferences.choices,
            theme: users.appearanceTheme,
            accentColor: users.appearanceAccentColor,
          })
          .from(users)
          .leftJoin(
            preferences,
            and(
              eq(preferences.userId, users.id),
              eq(preferences.clientId, client.id),
              eq(preferences.resource, q.resource),
            ),
          )
          .where(eq(users.id, user.id))
      : [];
    const saved = appearance?.choices;
    const selected = permissions.filter((p) =>
      saved ? saved[p] === true : !writeRequirements[p],
    );
    const checked = selected.filter((p) => canGrant(p, selected));
    const destination = new URL(q.redirect_uri).origin;
    const content =
      user && binding
        ? `
 <p>${t("Signed in as")} <strong>${escapeHtml(user.name)}</strong></p>
 <form method="post">
 <p>${t("Return to")} <strong>${escapeHtml(destination)}</strong></p>
 ${
   permissions.length
     ? `<p>${t("Choose permissions for this application")}</p>
 <div class="permissions">${permissions.map((p) => '<label><input type="checkbox" data-square-checkbox name="' + p + '" value="yes"' + (checked.includes(p) ? " checked" : "") + "> " + t(mcpLabels[p]) + "</label>").join("")}</div>
 <p>${escapeHtml(translate(language, "Access lasts up to {days} days, even after sign-out. Revoke it in My Account → Connected applications.", { days: config.refreshDays }))}</p>`
     : `<p>${t("No permissions available.")}</p>`
 }
 <input type="hidden" name="binding" value="${binding}">
 <div class="actions"><button class="secondary" name="choice" value="deny">${t("Cancel")}</button>
 ${permissions.length ? `<button name="choice" value="allow">${t("Allow access")}</button>` : ""}</div></form>`
        : `<p>${t("Sign in to εpsilon in another tab if needed, then continue here to review access.")}</p>
 <div class="actions"><a class="secondary" href="/" target="_blank" rel="noopener">${t("Sign in")}</a>
 <a href="${escapeHtml(req.url)}">${t("Continue")}</a></div>`;
    const title = "εpsilon · " + escapeHtml(client.name);
    return reply
      .type("text/html; charset=utf-8")
      .headers({
        "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; form-action 'self' ${destination}; frame-ancestors 'none'; base-uri 'none'`,
        "Referrer-Policy": "same-origin",
      })
      .send(
        `<!doctype html><html lang="${language}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${consentStyle(appearance)}</style><h1>${title}</h1>${content}</html>`,
      );
  });
  app.post("/oauth/authorize", { logLevel: "warn" }, async (req, reply) => {
    const context = await authorization(req);
    const body = z
      .object({ binding: z.string(), choice: z.enum(["allow", "deny"]) })
      .safeParse(req.body);
    if (
      !context?.user ||
      req.headers.origin !== context.config.origin ||
      !body.success ||
      body.data.binding !== context.binding
    )
      return reply.code(403).send({ error: "invalid_request" });
    const { q, config, client, user } = context;
    const permissions = context.permissions.filter(
      (p) => (req.body as Record<string, unknown>)[p] === "yes",
    );
    const url = new URL(q.redirect_uri);
    url.searchParams.set("iss", config.origin);
    if (q.state) url.searchParams.set("state", q.state);
    if (
      body.data.choice === "deny" ||
      !permissions.length ||
      !validPermissions(permissions)
    )
      url.searchParams.set("error", "access_denied");
    else {
      const code = random();
      await db
        .delete(grants)
        .where(
          or(
            lt(grants.expiresAt, new Date()),
            and(isNull(grants.accessHash), lt(grants.codeExpires, new Date())),
          ),
        );
      await db.transaction(async (tx) => {
        await tx.insert(grants).values({
          resource: q.resource,
          clientId: client.id,
          name: client.name,
          userId: user.id,
          permissions,
          redirectUri: q.redirect_uri,
          expiresAt: new Date(Date.now() + config.refreshDays * 86400000),
          codeHash: digest(code),
          challenge: q.code_challenge,
          codeExpires: new Date(Date.now() + 60000),
        });
        // Only change boxes offered in this request. A read-only reconnect
        // must not forget earlier write selections.
        const choices = Object.fromEntries(
          context.permissions.map((p) => [p, permissions.includes(p)]),
        );
        await tx
          .insert(preferences)
          .values({
            userId: user.id,
            clientId: client.id,
            resource: q.resource,
            choices,
          })
          .onConflictDoUpdate({
            target: [
              preferences.userId,
              preferences.clientId,
              preferences.resource,
            ],
            set: { choices: sql`${preferences.choices} || excluded.choices` },
          });
      });
      url.searchParams.set("code", code);
    }
    return reply
      .header("Referrer-Policy", "no-referrer")
      .redirect(url.href, 303);
  });
  const tokenRequest = z
    .object({
      client_id: z.string().min(1),
      resource: z.string().optional(),
    })
    .and(
      z.discriminatedUnion("grant_type", [
        z.object({
          grant_type: z.literal("authorization_code"),
          redirect_uri: z.string(),
          code: z.string().length(43),
          code_verifier: z.string().regex(/^[a-zA-Z0-9._~-]{43,128}$/),
        }),
        z.object({
          grant_type: z.literal("refresh_token"),
          scope: scopeInput.optional(),
          refresh_token: z.string().length(43),
        }),
      ]),
    );
  app.post("/oauth/token", async (req, reply) => {
    const parsed = tokenRequest.safeParse(req.body),
      config = settings(req);
    const resource = config.origin + "/mcp";
    if (
      !parsed.success ||
      (parsed.data.resource !== undefined && parsed.data.resource !== resource)
    )
      return reply.code(400).send({ error: "invalid_request" });
    const data = parsed.data;
    const access = random(),
      refresh = random(),
      now = new Date(),
      seconds = config.accessMinutes * 60;
    // Single-use codes and rotating refresh tokens are consumed atomically across replicas.
    // The authorization code is bound to the consent form. Only refresh requests
    // can narrow an access token (RFC 6749 sections 4.1.3 and 6).
    const requested =
      data.grant_type === "refresh_token" ? data.scope : undefined;
    let retained = sql`${grants.permissions}`;
    if (requested && !requested.includes(writeScope))
      retained = sql`array_remove(${retained}, 'plansWrite')`;
    if (requested && !requested.includes(songScope))
      retained = sql`array_remove(array_remove(array_remove(${retained}, 'songsWrite'), 'chartsWrite'), 'resourcesWrite')`;
    if (requested && !requested.includes(slideScope))
      retained = sql`array_remove(array_remove(${retained}, 'slidesWrite'), 'themesWrite')`;
    if (requested && !requested.includes(mediaScope))
      retained = sql`array_remove(${retained}, 'mediaWrite')`;
    const [grant] = await db
      .update(grants)
      .set({
        challenge: null,
        accessPermissions: requested ? retained : null,
        accessHash: digest(access),
        refreshHash: digest(refresh),
        accessExpires: new Date(now.getTime() + seconds * 1000),
      })
      .from(users)
      .where(
        and(
          eq(users.id, grants.userId),
          eq(users.enabled, true),
          eq(users.mustChangePassword, false),
          gt(grants.expiresAt, now),
          eq(grants.resource, resource),
          eq(grants.clientId, data.client_id),
          approved(db),
          data.grant_type === "authorization_code"
            ? and(
                eq(grants.redirectUri, data.redirect_uri),
                eq(grants.codeHash, digest(data.code)),
                eq(grants.challenge, digest(data.code_verifier)),
                gt(grants.codeExpires, now),
              )
            : eq(grants.refreshHash, digest(data.refresh_token)),
        ),
      )
      .returning({
        expiresAt: grants.expiresAt,
        permissions: grants.permissions,
        accessPermissions: grants.accessPermissions,
      });
    if (!grant) return reply.code(400).send({ error: "invalid_grant" });
    return {
      access_token: access,
      refresh_token: refresh,
      token_type: "Bearer",
      scope: grantedScopes(grant.accessPermissions ?? grant.permissions).join(
        " ",
      ),
      expires_in: Math.min(
        seconds,
        Math.ceil((grant.expiresAt.getTime() - now.getTime()) / 1000),
      ),
    };
  });
}
