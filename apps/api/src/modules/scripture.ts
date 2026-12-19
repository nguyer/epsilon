import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { eq, sql } from "drizzle-orm";
import {
  scriptureTranslations,
  systemSettings,
  type Database,
} from "@church/database";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  createMediaStorage,
  materialize,
  temporaryMediaFile,
} from "../storage.js";
import { enforceStorageQuota } from "../storage-quota.js";
import type { peopleAuth } from "./people.js";
import catalog from "./scripture-catalog.json" with { type: "json" };
import {
  parseScripture,
  scriptureBookAliases,
  versesInScriptureRange,
} from "./scripture-xml.js";

const source =
  "https://raw.githubusercontent.com/Beblia/Holy-Bible-XML-Format/";
const maxBytes = 16 * 1024 * 1024;
const catalogIndex = new Map(
  catalog.languages.flatMap(({ code, translations }) =>
    translations.map(({ id, label }) => [id, { code, label }] as const),
  ),
);
const mime = "application/xml";
const show = ({
  id,
  language,
  title,
}: typeof scriptureTranslations.$inferSelect) => ({ id, language, title });
const failure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });

export function registerScripture(
  app: FastifyInstance,
  db: Database,
  directory: string,
  auth: ReturnType<typeof peopleAuth>,
) {
  const storage = createMediaStorage(directory);
  const path = "/api/slides/scripture";
  const getInstalled = async (id: string) => {
    const [row] = await db
      .select()
      .from(scriptureTranslations)
      .where(eq(scriptureTranslations.id, id));
    return row;
  };
  type Bible = ReturnType<typeof parseScripture>;
  const loaded = new Map<string, Promise<Bible>>();
  function remember(key: string, promise: Promise<Bible>) {
    loaded.delete(key);
    loaded.set(key, promise);
    if (loaded.size > 3) loaded.delete(loaded.keys().next().value!);
    return promise;
  }
  async function bible(id: string) {
    const translation = await getInstalled(id);
    if (!translation) throw failure(404, "Bible translation not found.");
    const key = translation.storageKey;
    const cached = loaded.get(key);
    if (cached) return remember(key, cached);
    return remember(
      key,
      (async () => {
        const file = await materialize(storage, key);
        try {
          return parseScripture(
            await readFile(file.path, "utf8"),
            translation.language,
            translation.title,
          );
        } finally {
          await file.release();
        }
      })().catch((error) => {
        loaded.delete(key);
        throw error;
      }),
    );
  }

  app.get(path, async (req) => {
    await auth.requireApps(req, "slides");
    const [settings] = await db
      .select({ defaultLanguage: systemSettings.defaultLanguage })
      .from(systemSettings)
      .where(eq(systemSettings.id, "church"));
    return {
      defaultLanguage: settings?.defaultLanguage ?? "en",
      installed: (await db.select().from(scriptureTranslations)).map(show),
      languages: catalog.languages,
    };
  });

  app.post(path + "/translations", async (req, reply) => {
    await auth.requireApps(req, "slides");
    const { id } = z.object({ id: z.string().max(200) }).parse(req.body);
    const entry = catalogIndex.get(id);
    if (!entry) throw failure(404, "Bible translation not found.");
    const existing = await getInstalled(id);
    if (existing) return show(existing);
    const file = await temporaryMediaFile();
    const key = randomUUID();
    let wrote = false;
    try {
      let bytes = 0;
      let parsed: Bible;
      try {
        const response = await fetch(
          `${source}${catalog.revision}/${encodeURIComponent(id)}`,
          {
            signal: AbortSignal.timeout(30_000),
            redirect: "error",
          },
        );
        if (!response.ok || !response.body)
          throw new Error("Bible download failed");
        await pipeline(
          Readable.fromWeb(
            response.body as Parameters<typeof Readable.fromWeb>[0],
          ),
          new Transform({
            transform(chunk: Buffer, _encoding, callback) {
              bytes += chunk.length;
              if (bytes > maxBytes)
                callback(new Error("Bible download too large"));
              else callback(null, chunk);
            },
          }),
          createWriteStream(file.path, { flags: "wx" }),
        );
        parsed = parseScripture(
          await readFile(file.path, "utf8"),
          entry.code,
          entry.label,
        );
      } catch (error) {
        req.log.warn(
          { err: error, translation: id },
          "Bible translation could not be installed",
        );
        throw failure(502, "Could not download this Bible translation.");
      }

      const inserted = await db.transaction(async (tx) => {
        // Serialize installs of the same translation before reserving quota.
        await tx.execute(
          sql`select pg_advisory_xact_lock(824111, hashtext(${id}))`,
        );
        const [previous] = await tx
          .select()
          .from(scriptureTranslations)
          .where(eq(scriptureTranslations.id, id));
        if (previous) return previous;
        await enforceStorageQuota(tx, bytes);
        wrote = true;
        await storage.putFile(key, file.path, mime);
        const [row] = await tx
          .insert(scriptureTranslations)
          .values({
            id,
            language: entry.code,
            title: parsed.title,
            storageKey: key,
            bytes,
          })
          .returning();
        return row;
      });
      if (inserted.storageKey === key) {
        remember(key, Promise.resolve(parsed));
        return reply.code(201).send(show(inserted));
      }
      return show(inserted);
    } catch (error) {
      if (wrote) {
        // If the commit result is uncertain, leave the object unless we can
        // confirm that this transaction did not publish it.
        await getInstalled(id)
          .then((row) => {
            if (row?.storageKey !== key) return storage.delete(key);
          })
          .catch((cleanup) =>
            req.log.error(
              { err: cleanup, key },
              "Bible storage cleanup failed",
            ),
          );
      }
      throw error;
    } finally {
      await file.release();
    }
  });

  app.get<{ Params: { id: string } }>(
    path + "/translations/:id/books",
    async (req) => {
      await auth.requireApps(req, "slides");
      const translation = await bible(req.params.id);
      return [...translation.books].map(([number, book]) => ({
        number,
        name: book.name,
        aliases: scriptureBookAliases(number, book.name),
        chapters: [...book.chapters.keys()].sort((a, b) => a - b),
      }));
    },
  );

  app.get<{ Params: { id: string; book: string } }>(
    path + "/translations/:id/books/:book/passage",
    async (req) => {
      await auth.requireApps(req, "slides");
      const positive = z.coerce.number().int().positive();
      const range = z
        .object({
          chapter: positive,
          first: positive.optional(),
          endChapter: positive,
          last: positive.optional(),
        })
        .parse(req.query);
      const translation = await bible(req.params.id);
      const verses = versesInScriptureRange(
        translation.books.get(Number(req.params.book))?.chapters,
        range,
      );
      if (!verses) throw failure(404, "Bible passage not found.");
      return verses;
    },
  );

  app.get<{ Params: { id: string; book: string; chapter: string } }>(
    path + "/translations/:id/books/:book/chapters/:chapter",
    async (req) => {
      await auth.requireApps(req, "slides");
      const { id, book, chapter } = req.params;
      const translation = await bible(id);
      const verses = translation.books
        .get(Number(book))
        ?.chapters.get(Number(chapter));
      if (!verses) throw failure(404, "Bible passage not found.");
      return verses;
    },
  );
}
