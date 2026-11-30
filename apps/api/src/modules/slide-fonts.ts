import type { FastifyInstance } from "fastify";
import { googleFontFamilyInput } from "@church/slides-model";
import { z } from "zod";
import { Readable } from "node:stream";

type GoogleFamily = { family: string; fonts: Record<string, unknown> };
const query = z.object({
  family: googleFontFamilyInput,
  weight: z.coerce.number().int().min(100).max(900).multipleOf(100),
  italic: z.enum(["0", "1"]),
});

export function slideFonts(app: FastifyInstance, request = fetch) {
  const day = 24 * 60 * 60 * 1000;
  let catalog: GoogleFamily[] = [];
  let updated = 0;
  let pending: Promise<GoogleFamily[]> | undefined;
  async function families() {
    if (catalog.length && Date.now() - updated < day) return catalog;
    pending ??= (async () => {
      const response = await request(
        "https://fonts.google.com/metadata/fonts",
        {
          signal: AbortSignal.timeout(5000),
          redirect: "error",
        },
      );
      if (!response.ok) throw new Error("Google Fonts catalog request failed");
      const data = (await response.json()) as {
        familyMetadataList?: GoogleFamily[];
      };
      if (!Array.isArray(data.familyMetadataList))
        throw new Error("Invalid Google Fonts catalog");
      catalog = data.familyMetadataList.filter(
        (entry) =>
          googleFontFamilyInput.safeParse(entry.family).success &&
          entry.fonts &&
          typeof entry.fonts === "object",
      );
      if (!catalog.length) throw new Error("Empty Google Fonts catalog");
      updated = Date.now();
      return catalog;
    })()
      .catch((error) => {
        // Serve the last successful index when Google is temporarily unavailable.
        if (catalog.length) return catalog;
        throw error;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  }
  app.get("/api/slides/fonts/catalog", async (_req, reply) => {
    try {
      const catalog = await families();
      return reply
        .header("Cache-Control", "private, max-age=3600")
        .send(
          catalog
            .map(({ family }) => family)
            .sort((a, b) => a.localeCompare(b)),
        );
    } catch {
      return reply.code(503).send({
        message: "Google Fonts is unavailable. Try again when connected.",
      });
    }
  });

  // Audience output is public. Only serve named Google faces from Google's
  // fixed hosts, with bounded concurrent requests and no forwarded credentials.
  let active = 0;
  app.get("/api/slides/fonts/face", async (req, reply) => {
    const { family, weight, italic } = query.parse(req.query);
    if (active >= 24) return reply.code(503).send();
    active++;
    const signal = AbortSignal.timeout(20000);
    let streaming = false;
    try {
      const catalog = await families().catch(() => []);
      const known = catalog.find(
        (entry) => entry.family.toLowerCase() === family.toLowerCase(),
      );
      if (catalog.length && !known) return reply.code(404).send();
      const variants = Object.keys(known?.fonts ?? {}).filter((variant) =>
        /^\d{3}i?$/.test(variant),
      );
      const matching = variants.filter(
        (variant) => variant.endsWith("i") === (italic === "1"),
      );
      const nearest = (matching.length ? matching : variants).sort(
        (left, right) =>
          Math.abs(parseInt(left) - weight) -
          Math.abs(parseInt(right) - weight),
      )[0];
      const faceWeight = nearest ? parseInt(nearest) : weight;
      const faceItalic = nearest ? nearest.endsWith("i") : italic === "1";
      const css = new URL("https://fonts.googleapis.com/css2");
      css.searchParams.set(
        "family",
        (known?.family ?? family) +
          (faceItalic ? `:ital,wght@1,${faceWeight}` : `:wght@${faceWeight}`),
      );
      // The unsegmented response is needed for arbitrary presentation scripts.
      const stylesheet = await request(css, {
        signal,
        redirect: "error",
        headers: { "User-Agent": "epsilon-slides/1.0" },
      });
      if (!stylesheet.ok)
        return reply.code(stylesheet.status === 400 ? 404 : 502).send();
      const source =
        /src:\s*url\(["']?(https:\/\/fonts\.gstatic\.com\/s\/[^\s"')]+)["']?\)/.exec(
          await stylesheet.text(),
        )?.[1];
      if (!source) return reply.code(502).send();
      const url = new URL(source);
      if (url.origin !== "https://fonts.gstatic.com")
        return reply.code(502).send();
      const font = await request(url, { signal, redirect: "error" });
      const mime = font.headers.get("content-type")?.split(";")[0] ?? "";
      if (
        !font.ok ||
        !font.body ||
        !/^(font\/|application\/(?:x-font|font|octet-stream))/.test(mime)
      ) {
        await font.body?.cancel();
        return reply.code(502).send();
      }
      const length = Number(font.headers.get("content-length"));
      if (length > 48 * 1024 * 1024) {
        await font.body.cancel();
        return reply.code(502).send();
      }
      const stream = Readable.fromWeb(
        font.body as import("node:stream/web").ReadableStream,
      );
      streaming = true;
      const release = () => {
        active--;
      };
      stream.once("close", release);
      reply.raw.once("close", () => stream.destroy());
      if (length > 0 && !font.headers.has("content-encoding"))
        reply.header("Content-Length", length);
      reply
        .header("Cache-Control", "public, max-age=86400")
        .header("X-Content-Type-Options", "nosniff")
        .type(mime)
        .send(stream);
      return reply;
    } catch {
      return reply.code(502).send();
    } finally {
      if (!streaming) active--;
    }
  });
}
