import type { slides } from "../modules/slides.js";
import type { FastifyInstance } from "fastify";
import type { Database } from "@church/database";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { peopleAuth } from "../modules/people.js";
import { management, settings } from "./management.js";
import { registerPending, registration } from "./clients.js";
import type { McpSettings } from "@church/planning-model";
import type { FastifyRequest } from "fastify";
import { mcpViewer, oauth, supportedScopes } from "./oauth.js";
import { tools } from "./tools.js";

export function registerMcp(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof peopleAuth>,
  mediaDir: string,
  slideServices: () => Awaited<ReturnType<typeof slides>>,
) {
  management(app, db, auth);
  return app.register(async (app) => {
    const requests = new WeakMap<FastifyRequest, McpSettings>();
    const config = (req: FastifyRequest) => requests.get(req)!;
    app.addHook("onRequest", async (req, reply) => {
      const current = await settings(db);
      if (!current.enabled) return reply.code(404).send({ error: "not_found" });
      if (
        req.headers.origin &&
        req.headers.origin !== current.origin &&
        req.headers.origin !== "https://chatgpt.com"
      )
        return reply.code(403).send({ error: "invalid_origin" });
      requests.set(req, current);
    });
    app.post("/oauth/register", { bodyLimit: 16384 }, async (req, reply) => {
      if (!config(req).dynamicRegistration)
        return reply.code(404).send({ error: "not_found" });
      const input = registration.safeParse(req.body);
      if (!input.success)
        return reply.code(400).send({ error: "invalid_client_metadata" });
      const client = await registerPending(db, input.data);
      return client
        ? reply.code(201).send(client)
        : reply.code(429).send({ error: "temporarily_unavailable" });
    });
    oauth(app, db, auth, config);
    app.get("/mcp", async (_, reply) =>
      reply.header("Allow", "POST").code(405).send(),
    );
    app.post("/mcp", { bodyLimit: 1024 * 1024 }, async (req, reply) => {
      const current = config(req),
        origin = current.origin,
        resource = origin + "/mcp";
      const viewer = await mcpViewer(db, current, req);
      const challenge = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${supportedScopes(current).join(" ")}"`;
      if (!viewer)
        return reply
          .header("WWW-Authenticate", challenge)
          .code(401)
          .send({ error: "invalid_token" });
      if (!viewer.discoverable.length)
        return reply.code(403).send({ error: "insufficient_scope" });
      const server = tools(db, viewer, origin, mediaDir, slideServices());
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      try {
        await server.connect(transport);
        const headers = new Headers();
        for (const key of ["accept", "content-type", "mcp-protocol-version"]) {
          const value = req.headers[key];
          if (typeof value === "string") headers.set(key, value);
        }
        const response = await transport.handleRequest(
          new Request(resource, { method: "POST", headers }),
          { parsedBody: req.body },
        );
        const contentType = response.headers.get("content-type");
        if (contentType) reply.type(contentType);
        // The SDK serializes extension fields only inside _meta. ChatGPT
        // also reads securitySchemes directly on each tool descriptor.
        if (
          response.ok &&
          (req.body as { method?: string } | null)?.method === "tools/list" &&
          contentType?.includes("application/json")
        ) {
          const message = await response.json();
          for (const tool of message.result?.tools ?? []) {
            if (tool._meta?.securitySchemes)
              tool.securitySchemes = tool._meta.securitySchemes;
          }
          return reply.code(response.status).send(message);
        }
        return reply.code(response.status).send(await response.text());
      } finally {
        await server.close();
      }
    });
  });
}
