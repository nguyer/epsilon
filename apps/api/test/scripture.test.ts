import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import {
  connect,
  scriptureTranslations,
  slideOperators,
} from "@church/database";
import { readMediaInventory } from "../src/backup.js";
import { buildApp } from "./auth-fixture.js";

test(
  "Slides installs a translation in media storage and reads it after restart",
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async (t) => {
    const connection = connect(process.env.TEST_DATABASE_URL!);
    const database = connection.db;
    const directory = await mkdtemp(join(tmpdir(), "scripture-storage-"));
    const id = "SpanishRVR1960Bible.xml";
    const operator = "scripture-" + randomUUID().slice(0, 12);
    const root = "/api/slides/scripture";
    const passage = root + `/translations/${id}/books/43/chapters/3`;
    const document =
      '\uFEFF<bible translation="Scripture fixture"><book number="43"><chapter number="3"><verse number="16">Ejemplo de lectura.</verse></chapter><chapter number="4"><verse number="1">Inicio del capítulo.</verse><verse number="2">Segundo versículo.</verse></chapter></book></bible>';
    let app = await buildApp(database, directory);
    let storageKey: string | undefined;
    try {
      assert.deepEqual(
        await database
          .select()
          .from(scriptureTranslations)
          .where(eq(scriptureTranslations.id, id)),
        [],
        "Use a disposable test database.",
      );
      const download = t.mock.method(
        globalThis,
        "fetch",
        async (url: string) => {
          assert.match(
            url,
            /^https:\/\/raw\.githubusercontent\.com\/Beblia\/Holy-Bible-XML-Format\/[a-f0-9]{40}\/SpanishRVR1960Bible\.xml$/,
          );
          return new Response(document);
        },
      );
      assert.equal((await app.inject(root)).statusCode, 401);
      const user = await app.inject({
        method: "POST",
        url: "/api/slides/auth/register",
        payload: { name: operator, password: "scripture-test-password" },
      });
      const headers = { authorization: "Bearer " + user.json().token };
      const catalog = await app.inject({ url: root, headers });
      assert.ok(
        catalog
          .json()
          .languages.find(({ code }: { code: string }) => code === "es"),
      );
      const install = async () =>
        app.inject({
          method: "POST",
          url: root + "/translations",
          headers,
          payload: { id },
        });
      const response = await install();
      assert.equal(response.statusCode, 201);
      assert.equal(response.json().title, "Scripture fixture");
      const [stored] = await database
        .select()
        .from(scriptureTranslations)
        .where(eq(scriptureTranslations.id, id));
      storageKey = stored.storageKey;
      assert.equal(
        await readFile(join(directory, storageKey), "utf8"),
        document,
      );
      assert.deepEqual(
        (await readMediaInventory(database)).find(
          ({ key }) => key === storageKey,
        ),
        {
          key: storageKey,
          bytes: Buffer.byteLength(document),
          mime: "application/xml",
        },
      );

      await app.close();
      app = await buildApp(database, directory);
      assert.equal((await install()).statusCode, 200);
      assert.equal(download.mock.callCount(), 1);
      assert.deepEqual(
        (
          await app.inject({
            url: root + `/translations/${id}/books`,
            headers,
          })
        ).json(),
        [{ number: 43, name: "Juan", aliases: ["John"], chapters: [3, 4] }],
      );
      assert.deepEqual((await app.inject({ url: passage, headers })).json(), [
        { number: 16, text: "Ejemplo de lectura." },
      ]);
      const rangePath = root + `/translations/${id}/books/43/passage`;
      const range = await app.inject({
        url: rangePath + "?chapter=3&first=16&endChapter=4&last=1",
        headers,
      });
      assert.equal(range.statusCode, 200);
      const chapters = await app.inject({
        url: rangePath + "?chapter=3&endChapter=4",
        headers,
      });
      assert.equal(chapters.statusCode, 200);
      assert.deepEqual(chapters.json(), [
        { chapter: 3, number: 16, text: "Ejemplo de lectura." },
        { chapter: 4, number: 1, text: "Inicio del capítulo." },
        { chapter: 4, number: 2, text: "Segundo versículo." },
      ]);
      assert.deepEqual(range.json(), [
        { chapter: 3, number: 16, text: "Ejemplo de lectura." },
        { chapter: 4, number: 1, text: "Inicio del capítulo." },
      ]);
      assert.equal(
        (
          await app.inject({
            url: rangePath + "?chapter=3&first=16&endChapter=4&last=3",
            headers,
          })
        ).statusCode,
        404,
      );
    } finally {
      await app.close();
      if (storageKey)
        await database
          .delete(scriptureTranslations)
          .where(eq(scriptureTranslations.storageKey, storageKey));
      await database
        .delete(slideOperators)
        .where(eq(slideOperators.name, operator));
      await connection.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
