import type { FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
// Only application pages fall back to the SPA; missing API/media/assets stay 404.
export const appPage =
  /^\/(?:songs(?:\/[0-9a-f-]{36})?|(?:plans|planning)(?:\/services\/[0-9a-f-]{36})?|(?:charts|music-stand)(?:\/services\/[0-9a-f-]{36})?(?:\/settings)?|slides(?:\/services\/[0-9a-f-]{36})?(?:\/(?:settings|audience|confidence|themes(?:\/[0-9a-f-]{36})?))?|(?:people|admin|media|settings|account))\/?$/;
export async function registerWeb(app: FastifyInstance, root: string) {
  await app.register(fastifyStatic, { root });
  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split("?")[0];
    if (["GET", "HEAD"].includes(req.method) && appPage.test(path))
      return reply
        .type("text/html")
        .header("Cache-Control", "no-cache")
        .sendFile("index.html");
    return reply.code(404).send({ message: "Not found" });
  });
}
