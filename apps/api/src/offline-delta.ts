import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { syncParts } from "@church/planning-model";

export function registerOfflineDelta(app: FastifyInstance) {
  app.addHook("onSend", async (req, reply, payload) => {
    const known = req.headers["x-epsilon-rows"];
    if (
      req.method !== "GET" ||
      reply.statusCode !== 200 ||
      typeof payload !== "string" ||
      typeof known !== "string" ||
      known.length > 5600 ||
      !/^[a-z0-9,]+$/.test(known) ||
      !/^\/api\/(auth\/assignments|services|songs|people|service-types|pads|scheduling\/directory|media\/catalog|slides\/(services|themes)|chart-preferences)(?:[/?]|$)/.test(
        req.url,
      ) ||
      !String(reply.getHeader("content-type")).startsWith("application/json")
    )
      return payload;
    // Runs after the ordinary endpoint's authorization, filtering and serialization.
    const delta = JSON.stringify(syncParts(payload, known.split(",")));
    if (delta.length + 80 >= payload.length) return payload;
    reply
      .header("cache-control", "private, no-store")
      .header(
        "x-epsilon-digest",
        createHash("sha256").update(payload).digest("hex"),
      );
    reply.removeHeader("content-length");
    return delta;
  });
}
