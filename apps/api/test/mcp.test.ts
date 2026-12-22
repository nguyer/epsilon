import JSZip from "jszip";
import dns from "node:dns/promises";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import {
  connect,
  slideRecords,
  mediaAssets,
  mediaFolders,
  slideOperators,
  mcpPlanActivity,
  mcpSongActivity,
  mcpUploads,
  mcpSlideActivity,
  mcpPlanPreviews,
  libraryTags,
  resources,
  serviceAssignments,
  serviceGroups,
  peopleGroups,
  groupRoles,
} from "@church/database";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { buildApp } from "../src/app.js";
import {
  scope,
  writeScope,
  songScope,
  slideScope,
  mediaScope,
  parseDocument,
  redirect,
} from "../src/mcp/clients.js";
const clientId = "https://chatgpt.com/oauth/client.json",
  callback = "https://chatgpt.com/connector_platform_oauth_redirect";

test(
  "MCP OAuth, visibility, previews and atomic service and song edits over Streamable HTTP",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const origin = "https://church.example",
      resource = origin + "/mcp";
    const root = connect(process.env.TEST_DATABASE_URL!);
    const database = "mcp_" + randomUUID().replaceAll("-", "");
    const dir = await mkdtemp(join(tmpdir(), "epsilon-mcp-"));
    await root.db.execute(sql`create database ${sql.identifier(database)}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = "/" + database;
    const conn = connect(url.toString());
    const db = conn.db;
    const previous = process.env.MCP_PUBLIC_ORIGIN;
    t.after(async () => {
      if (previous === undefined) delete process.env.MCP_PUBLIC_ORIGIN;
      else process.env.MCP_PUBLIC_ORIGIN = previous;
      await conn.close();
      await root.db.execute(sql`drop database ${sql.identifier(database)}`);
      await root.close();
      await rm(dir, { recursive: true, force: true });
    });
    await migrate(db, {
      migrationsFolder: fileURLToPath(
        new URL("../../../packages/database/drizzle", import.meta.url),
      ),
    });
    delete process.env.MCP_PUBLIC_ORIGIN;
    const disabled = await buildApp(db, dir);
    assert.equal(
      (await disabled.inject({ method: "POST", url: "/mcp" })).statusCode,
      404,
    );
    await disabled.close();
    process.env.MCP_PUBLIC_ORIGIN = origin;
    const app = await buildApp(db, dir);
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const clients: Client[] = [];
    t.after(async () => {
      for (const c of clients) await c.close();
      await app.close();
    });
    const post = async (
      path: string,
      payload: Record<string, unknown>,
      token?: string,
    ) => {
      const res = await app.inject({
        method: "POST",
        url: "/api/" + path,
        payload,
        headers: token ? { authorization: "Bearer " + token } : {},
      });
      assert.ok(res.statusCode < 400, res.body);
      return res.json();
    };
    const probe = (token: string) =>
      app.inject({
        method: "POST",
        url: "/mcp",
        headers: { authorization: "Bearer " + token },
        payload: {},
      });
    const password = "a-test-password";
    const admin = (await post("auth/register", { name: "admin", password }))
      .token;
    const denied = await probe(admin);
    assert.equal(denied.statusCode, 401);
    assert.match(
      String(denied.headers["www-authenticate"]),
      /oauth-protected-resource/,
    );
    assert.equal(
      (await app.inject("/.well-known/oauth-authorization-server")).json()
        .issuer,
      origin,
    );
    assert.equal(
      (await app.inject("/.well-known/oauth-protected-resource/mcp")).json()
        .resource,
      resource,
    );
    const exchange = (data: Record<string, string>) =>
      app.inject({
        method: "POST",
        url: "/oauth/token",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams({
          client_id: clientId,
          resource,
          ...data,
        }).toString(),
      });
    async function authorize(
      token: string,
      clientId = "https://chatgpt.com/oauth/client.json",
      callback = "https://chatgpt.com/connector_platform_oauth_redirect",
      selected = ["plans", "songs", "charts", "history"],
      requestedScope = scope,
      exchangeScope?: string,
      expectedChecks?: Record<string, boolean>,
    ) {
      const verifier = "v".repeat(56);
      const query = new URLSearchParams({
        client_id: clientId,
        resource,
        redirect_uri: callback,
        scope: requestedScope,
        state: "test",
        response_type: "code",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
      });
      const url = "/oauth/authorize?" + query;
      const cookie = "church_session=" + token;
      assert.equal(
        (
          await app.inject({
            url: url.replace(
              encodeURIComponent(callback),
              "https://example.org",
            ),
          })
        ).statusCode,
        400,
      );
      const page = await app.inject({ url, headers: { cookie } });
      const binding = /name="binding" value="([^"]+)"/.exec(page.body)?.[1];
      assert.ok(binding, page.body);
      if (requestedScope.includes(writeScope))
        assert.match(page.body, /name="plansWrite" value="yes"(?: checked)?>/);
      else assert.ok(!page.body.includes('name="plansWrite"'));
      const checkboxes = (html: string) =>
        Object.fromEntries(
          Array.from(
            html.matchAll(/name="([^"]+)" value="yes"( checked)?>/g),
            (m) => [m[1], !!m[2]],
          ),
        );
      for (const [key, checked] of Object.entries(expectedChecks ?? {}))
        assert.equal(checkboxes(page.body)[key], checked, key);
      const consent = (choice: string, from = origin) =>
        app.inject({
          url,
          method: "POST",
          headers: {
            cookie,
            origin: from,
            "content-type": "application/x-www-form-urlencoded",
          },
          payload: new URLSearchParams({
            binding,
            choice,
            ...Object.fromEntries(selected.map((p) => [p, "yes"])),
          }).toString(),
        });
      assert.equal(
        (await consent("allow", "https://wrong.example")).statusCode,
        403,
      );
      assert.match(
        String((await consent("deny")).headers.location),
        /access_denied/,
      );
      if (expectedChecks)
        assert.deepEqual(
          checkboxes((await app.inject({ url, headers: { cookie } })).body),
          checkboxes(page.body),
        );
      const redirect = await consent("allow");
      assert.equal(redirect.statusCode, 303, redirect.body);
      const location = new URL(String(redirect.headers.location));
      assert.equal(location.searchParams.get("iss"), origin);
      const request = {
        client_id: clientId,
        grant_type: "authorization_code",
        code: location.searchParams.get("code")!,
        code_verifier: verifier,
        ...(exchangeScope ? { scope: exchangeScope } : {}),
        redirect_uri: callback,
      };
      assert.equal(
        (await exchange({ ...request, code_verifier: "x".repeat(56) }))
          .statusCode,
        400,
      );
      const res = await exchange(request);
      assert.equal(res.statusCode, 200, res.body);
      assert.equal((await exchange(request)).statusCode, 400);
      return res.json();
    }
    async function client(token: string) {
      const client = new Client({ name: "epsilon-test", version: "1" });
      clients.push(client);
      await client.connect(
        new StreamableHTTPClientTransport(new URL(address + "/mcp"), {
          requestInit: { headers: { authorization: "Bearer " + token } },
        }),
      );
      return client;
    }
    const grant = await authorize(admin);
    assert.equal(
      (
        await app.inject({
          url: "/api/people",
          headers: { authorization: "Bearer " + grant.access_token },
        })
      ).statusCode,
      401,
    );
    const refresh = {
      grant_type: "refresh_token",
      refresh_token: grant.refresh_token,
    };
    const renewed = (await exchange(refresh)).json();
    assert.equal((await exchange(refresh)).statusCode, 400);
    assert.equal((await probe(grant.access_token)).statusCode, 401);
    const c = await client(renewed.access_token);
    const { tools } = await c.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [
      "get_album_art",
      "get_chord_chart",
      "get_service",
      "get_song",
      "get_song_history",
      "list_pads",
      "list_services",
      "list_song_folders",
      "search_songs",
    ]);
    assert.ok(tools.every((t) => t.annotations?.readOnlyHint));
    const song = await post("songs", { title: "Alaba" }, admin);
    const a = await post(
      "songs/" + song.id + "/arrangements",
      { name: "Sunday", musicalKey: "C", chart: "[C]Example" },
      admin,
    );
    await db
      .insert(libraryTags)
      .values({ songId: song.id, name: "Joy", normalizedName: "joy" });
    await db.insert(resources).values({
      arrangementId: a.id,
      musicalKey: "C",
      kind: "pdf",
      name: "Sheet",
      storageKey: "private-path",
      mime: "application/pdf",
      bytes: 5,
    });
    await db.insert(resources).values({
      arrangementId: a.id,
      musicalKey: "C",
      kind: "practice",
      name: "Removed recording",
      storageKey: "deleted-path",
      mime: "audio/mpeg",
      bytes: 5,
      deletedAt: new Date(),
    });
    const plan = await post(
      "services",
      { title: "Sunday", serviceDate: "2025-02-02" },
      admin,
    );
    const other = await post(
      "services",
      { title: "Private", serviceDate: "2025-02-03" },
      admin,
    );
    await post(
      "services/" + plan.id + "/items",
      { revision: plan.revision, item: { kind: "song", arrangementId: a.id } },
      admin,
    );
    async function run(
      client: Client,
      name: string,
      args: Record<string, unknown>,
    ) {
      const r = await client.callTool({ name, arguments: args });
      assert.ok(!r.isError, JSON.stringify(r.content));
      return JSON.parse(JSON.stringify(r.structuredContent));
    }
    assert.equal(
      (
        await run(c, "search_songs", {
          query: "ala",
          chartText: "Example",
          tag: "joy",
        })
      ).items[0].id,
      song.id,
    );
    const detail = await run(c, "get_song", { songId: song.id });
    assert.ok(!JSON.stringify(detail).includes("private-path"));
    assert.ok(JSON.stringify(detail).includes("Sheet"));
    assert.ok(!JSON.stringify(detail).includes("Removed recording"));
    assert.equal(
      (
        await run(c, "list_services", {
          from: "2025-02-02",
          to: "2025-02-02",
          query: "sun",
        })
      ).items.length,
      1,
    );
    const type = await post("service-types", { name: "Morning" }, admin);
    const template = await post(
      "services",
      {
        isTemplate: true,
        serviceTypeId: type.id,
        title: "Morning template",
        serviceDate: null,
      },
      admin,
    );
    assert.equal(
      (
        await run(c, "list_services", {
          templates: true,
          serviceType: "Morning",
        })
      ).items[0].id,
      template.id,
    );
    assert.equal(
      (await run(c, "get_chord_chart", { arrangementId: a.id })).chart,
      "[C]Example",
    );
    assert.equal(
      (await run(c, "get_song_history", { songId: song.id })).entries[0]
        .serviceId,
      plan.id,
    );
    assert.equal(
      (await run(c, "get_service", { serviceId: plan.id })).items[0].songTitle,
      "Alaba",
    );
    const user = await post(
      "people/users",
      {
        name: "member",
        password,
        userType: "User",
        appAccess: [],
        enabled: true,
      },
      admin,
    );
    const member = (await post("auth/login", { name: "member", password }))
      .token;
    const limitedGrant = await authorize(member);
    const limited = await client(limitedGrant.access_token);
    assert.equal((await limited.listTools()).tools.length, 2);
    assert.equal(
      (await run(limited, "list_services", { from: "2025-02-01" })).items
        .length,
      0,
    );
    const [group] = await db
      .insert(peopleGroups)
      .values({ name: "Band" })
      .returning();
    const [role] = await db
      .insert(groupRoles)
      .values({ name: "Keys", groupId: group.id })
      .returning();
    const [sg] = await db
      .insert(serviceGroups)
      .values({ groupId: group.id, serviceId: plan.id })
      .returning();
    await db
      .insert(serviceAssignments)
      .values({ serviceGroupId: sg.id, roleId: role.id, userId: user.id });
    const list = await run(limited, "list_services", { from: "2025-02-01" });
    assert.deepEqual(
      list.items.map((s: { id: string }) => s.id),
      [plan.id],
    );
    assert.equal(
      (
        await limited.callTool({
          name: "get_service",
          arguments: { serviceId: other.id },
        })
      ).isError,
      true,
    );
    assert.equal(
      (
        await limited.callTool({
          name: "get_song",
          arguments: { songId: song.id },
        })
      ).isError,
      true,
    );
    assert.equal(
      (
        await limited.callTool({
          name: "get_service",
          arguments: { serviceId: template.id },
        })
      ).isError,
      true,
    );
    assert.equal(
      (await run(limited, "get_service", { serviceId: plan.id })).title,
      "Sunday",
    );
    const manage = (
      method: "GET" | "PUT" | "POST" | "DELETE",
      url: string,
      token: string,
      payload?: Record<string, unknown>,
    ) =>
      app.inject({
        method,
        url,
        headers: { authorization: "Bearer " + token },
        payload,
      });
    const account = "/api/auth/mcp",
      security = "/api/settings/mcp";
    const listed = await manage("GET", account, member);
    assert.ok(!listed.body.includes(limitedGrant.access_token));
    const link = listed.json().connections[0];
    assert.ok(link.lastUsedAt);
    assert.equal(link.name, "ChatGPT");
    assert.equal(
      (await manage("DELETE", account + "/" + link.id, admin)).statusCode,
      404,
    );
    assert.equal((await manage("GET", security, member)).statusCode, 403);
    assert.equal((await manage("PUT", security, member, {})).statusCode, 403);
    await post("auth/logout", {}, member);
    assert.equal((await limited.listTools()).tools.length, 2);
    const next = (await post("auth/login", { name: "member", password })).token;
    assert.equal(
      (await manage("DELETE", account + "/" + link.id, next)).statusCode,
      200,
    );
    assert.equal((await probe(limitedGrant.access_token)).statusCode, 401);
    assert.equal(
      (
        await exchange({
          grant_type: "refresh_token",
          refresh_token: limitedGrant.refresh_token,
        })
      ).statusCode,
      400,
    );
    const config = (await manage("GET", security, admin)).json().settings;
    const pat = { name: "Example", days: 5, permissions: ["songs"] };
    assert.equal((await manage("POST", account, admin, pat)).statusCode, 403);
    assert.equal(
      (
        await manage("PUT", security, admin, {
          ...config,
          origin: "http://invalid.example",
        })
      ).statusCode,
      400,
    );
    const update = {
      ...config,
      personalTokens: true,
      dynamicRegistration: true,
      refreshDays: 2,
      accessMinutes: 5,
    };
    assert.equal(
      (await manage("PUT", security, admin, update)).statusCode,
      200,
    );
    assert.equal((await manage("POST", account, next, pat)).statusCode, 403);
    const { token } = await post("auth/mcp", pat, admin);
    const personal = await client(token);
    assert.deepEqual(
      (await personal.listTools()).tools.map((t) => t.name),
      [
        "list_song_folders",
        "search_songs",
        "get_song",
        "get_album_art",
        "list_pads",
      ],
    );
    assert.equal((await manage("GET", "/api/people", token)).statusCode, 401);
    const writable = {
      ...update,
      permissions: [...config.permissions, "plansWrite"],
    };
    const editorPermissions = ["plans", "plansWrite"];
    const editorPat = { ...pat, permissions: editorPermissions };
    assert.equal(
      (await manage("POST", account, admin, editorPat)).statusCode,
      403,
    );
    assert.equal(
      (await manage("PUT", security, admin, writable)).statusCode,
      200,
    );
    assert.equal(
      (await manage("POST", account, next, editorPat)).statusCode,
      403,
    );
    assert.equal((await c.listTools()).tools.length, 12);
    const limitedAgain = await client((await authorize(next)).access_token);
    assert.equal((await limitedAgain.listTools()).tools.length, 2);
    const wire = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        accept: "application/json, text/event-stream",
        authorization: "Bearer " + renewed.access_token,
      },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    });
    const descriptor = wire
      .json()
      .result.tools.find(
        (t: { name: string }) => t.name === "preview_service_changes",
      );
    assert.deepEqual(descriptor.securitySchemes, [
      { type: "oauth2", scopes: [scope, writeScope] },
    ]);
    assert.deepEqual(
      descriptor._meta.securitySchemes,
      descriptor.securitySchemes,
    );
    const readOnly = await authorize(
      admin,
      clientId,
      callback,
      editorPermissions,
    );
    assert.equal(readOnly.scope, scope);
    const writeGrant = await authorize(
      admin,
      clientId,
      callback,
      editorPermissions,
      scope + " " + writeScope,
      undefined,
      { plans: true, songs: false, plansWrite: false },
    );
    // Approving read access alone must not remove an unoffered write preference.
    await authorize(admin, clientId, callback, ["plans"], scope, undefined, {
      plans: true,
      songs: false,
    });
    assert.equal(writeGrant.scope, scope + " " + writeScope);
    const writer = await client(writeGrant.access_token);
    const another = await client(
      (await post("auth/mcp", editorPat, admin)).token,
    );
    const preview = "preview_service_changes",
      apply = "apply_service_changes";
    const listedTools = (await writer.listTools()).tools;
    assert.equal(
      listedTools.find((t) => t.name === apply)?.annotations?.readOnlyHint,
      false,
    );
    assert.equal(
      listedTools.find((t) => t.name === apply)?.annotations?.destructiveHint,
      true,
    );
    assert.equal(
      (await run(writer, "list_service_types", {})).items[0].id,
      type.id,
    );
    const deniedTool = async (
      who: Client,
      name: string,
      args: Record<string, unknown>,
    ) => {
      const response = await who.callTool({ name, arguments: args });
      assert.equal(response.isError, true, JSON.stringify(response.content));
      return response;
    };
    const challenge = async (
      who: Client,
      name: string,
      args: Record<string, unknown>,
      expected: string,
    ) => {
      const denied = await deniedTool(who, name, args);
      const headers = denied._meta?.["mcp/www_authenticate"];
      assert.ok(Array.isArray(headers));
      assert.match(headers[0], /error="insufficient_scope"/);
      assert.ok(headers[0].includes('scope="' + expected + '"'));
    };
    const confirm = (previewId: string) => ({ previewId, confirmed: true });
    const fresh = {
      target: { action: "create_service" },
      details: {
        serviceDate: "2031-02-16",
        title: "MCP test",
        startTime: "10:30",
        serviceTypeId: type.id,
      },
      changes: [
        {
          action: "add_service_item",
          item: { kind: "prayer", title: "Welcome" },
        },
        {
          action: "add_service_item",
          item: { kind: "song", arrangementId: a.id, scheduledKey: "D" },
        },
      ],
    };
    await challenge(c, preview, fresh, scope + " " + writeScope);
    const proposed = await run(writer, preview, fresh);
    assert.equal(proposed.after.items[1].songTitle, "Alaba");
    const find = async () =>
      (await run(c, "list_services", { from: "2031-02-16", query: "MCP test" }))
        .items;
    assert.equal((await find()).length, 0);
    const accepted = confirm(proposed.previewId);
    await challenge(c, apply, accepted, scope + " " + writeScope);
    await deniedTool(another, apply, accepted);
    await deniedTool(writer, apply, { previewId: proposed.previewId });
    await deniedTool(writer, apply, {
      ...accepted,
      details: { title: "Not approved" },
    });
    const created = await run(writer, apply, accepted);
    assert.equal(created.items[1].musicalKey, "D");
    await deniedTool(writer, apply, accepted);
    assert.equal((await find()).length, 1);
    const [welcome, scheduled] = created.items;
    const edit = {
      target: {
        action: "update_service",
        serviceId: created.id,
        revision: created.revision,
      },
      details: { location: "Hall" },
      changes: [
        {
          action: "reorder_service_items",
          itemIds: [scheduled.id, welcome.id],
        },
        {
          action: "update_service_item",
          itemId: scheduled.id,
          item: { durationMinutes: 4, scheduledKey: "E" },
        },
        {
          action: "add_service_item",
          beforeItemId: welcome.id,
          item: { kind: "announcement", title: "Announcements" },
        },
        { action: "remove_service_item", itemId: welcome.id },
      ],
    };
    await deniedTool(writer, preview, {
      ...edit,
      changes: [
        ...edit.changes,
        { action: "remove_service_item", itemId: randomUUID() },
      ],
    });
    const pending = await run(writer, preview, edit);
    const conflict = await run(writer, preview, edit);
    assert.equal(
      (await run(c, "get_service", { serviceId: created.id })).location,
      "",
    );
    const saved = await run(writer, apply, confirm(pending.previewId));
    assert.equal(saved.revision, created.revision + 1);
    assert.equal(saved.location, "Hall");
    assert.deepEqual(
      saved.items.map((i: { kind: string }) => i.kind),
      ["song", "announcement"],
    );
    assert.equal(saved.items[0].durationMinutes, 4);
    assert.equal(saved.items[0].musicalKey, "E");
    await deniedTool(writer, apply, confirm(conflict.previewId));
    const duplicate = await run(another, preview, {
      target: {
        action: "duplicate_service",
        serviceId: saved.id,
        revision: saved.revision,
      },
      details: { serviceDate: "2031-02-23" },
      changes: [],
    });
    const copied = await run(another, apply, confirm(duplicate.previewId));
    assert.notEqual(copied.id, saved.id);
    assert.notEqual(copied.items[0].id, scheduled.id);
    const source = await post(
      "services/" + template.id + "/items",
      {
        revision: template.revision,
        item: { kind: "song", placeholder: true },
      },
      admin,
    );
    const fill = await run(writer, preview, {
      target: {
        action: "create_service",
        templateId: template.id,
        templateRevision: source.revision,
      },
      details: { serviceDate: "2031-03-02" },
      changes: [
        {
          action: "update_service_item",
          itemId: source.items[0].id,
          item: { arrangementId: a.id },
        },
      ],
    });
    const service = await run(writer, apply, confirm(fill.previewId));
    assert.equal(service.items[0].placeholder, false);
    assert.equal(service.items[0].songTitle, "Alaba");
    assert.equal(
      (await run(c, "get_service", { serviceId: template.id })).items[0]
        .placeholder,
      true,
    );
    const audit = await db.select().from(mcpPlanActivity);
    assert.equal(audit.length, 4);
    assert.equal(
      audit.find((r) => r.previewId === fill.previewId)?.application,
      "ChatGPT",
    );
    const staleCopy = await run(writer, preview, {
      target: {
        action: "duplicate_service",
        serviceId: saved.id,
        revision: saved.revision,
      },
      details: { serviceDate: "2031-03-23" },
      changes: [],
    });
    await db.insert(slideRecords).values({
      key: "item:" + saved.items[1].id,
      updatedBy: "tester",
      data: {},
    });
    await deniedTool(writer, apply, confirm(staleCopy.previewId));
    assert.equal((await find()).length, 2);
    const race = await run(writer, preview, {
      ...fresh,
      details: { ...fresh.details, title: "Single approval" },
    });
    const attempts = await Promise.all(
      [1, 2].map(() =>
        writer.callTool({ name: apply, arguments: confirm(race.previewId) }),
      ),
    );
    assert.equal(attempts.filter((r) => !r.isError).length, 1);
    assert.equal(
      (
        await run(c, "list_services", {
          from: "2031-02-16",
          query: "Single approval",
        })
      ).items.length,
      1,
    );
    const expired = await run(writer, preview, fresh);
    await db.update(mcpPlanPreviews).set({ expiresAt: new Date(0) });
    await deniedTool(writer, apply, confirm(expired.previewId));
    const blocked = await run(writer, preview, fresh);
    await manage("PUT", security, admin, update);
    await deniedTool(writer, apply, confirm(blocked.previewId));
    assert.equal((await find()).length, 2);
    const libraryScope = scope + " " + songScope;
    const songRights = ["songs", "songsWrite", "charts", "chartsWrite"];
    const libraryConfig = {
      ...writable,
      permissions: [...writable.permissions, "songsWrite", "chartsWrite"],
    };
    const songPreview = "preview_song_changes",
      songApply = "apply_song_changes";
    const songPat = { ...pat, permissions: songRights };
    assert.equal(
      (await manage("POST", account, admin, songPat)).statusCode,
      403,
    );
    assert.equal(
      (await manage("PUT", security, admin, libraryConfig)).statusCode,
      200,
    );
    assert.equal(
      (await manage("POST", account, next, songPat)).statusCode,
      403,
    );
    assert.equal(
      (
        await manage("POST", account, admin, {
          ...pat,
          permissions: ["songs", "chartsWrite"],
        })
      ).statusCode,
      403,
    );
    const both = await authorize(
      admin,
      clientId,
      callback,
      [...songRights, ...editorPermissions],
      songScope + " " + scope + " " + writeScope,
      scope,
      { plansWrite: true, songsWrite: false, chartsWrite: false, songs: false },
    );
    assert.equal(both.scope, scope + " " + writeScope + " " + songScope);
    const fullyAuthorized = await client(both.access_token);
    const fullTools = (await fullyAuthorized.listTools()).tools.map(
      (t) => t.name,
    );
    assert.ok(fullTools.includes(apply) && fullTools.includes(songApply));
    const narrowed = await exchange({
      grant_type: "refresh_token",
      refresh_token: both.refresh_token,
      scope: libraryScope,
    });
    assert.equal(narrowed.json().scope, libraryScope);
    const narrowedClient = await client(narrowed.json().access_token);
    const grantedTools = (await narrowedClient.listTools()).tools;
    assert.ok(grantedTools.some((t) => t.name === songApply));
    assert.ok(grantedTools.some((t) => t.name === apply));
    await challenge(narrowedClient, preview, fresh, both.scope);
    const restored = await exchange({
      grant_type: "refresh_token",
      refresh_token: narrowed.json().refresh_token,
    });
    assert.equal(restored.json().scope, both.scope);
    const declinedWrites = await authorize(
      admin,
      clientId,
      callback,
      ["plans", "songs"],
      both.scope,
      both.scope,
      { plansWrite: true, songsWrite: true, chartsWrite: true },
    );
    assert.equal(declinedWrites.scope, scope);
    const grantSongs = await authorize(
      admin,
      clientId,
      callback,
      songRights,
      libraryScope,
      undefined,
      { plans: true, songs: true, songsWrite: false, chartsWrite: false },
    );
    assert.equal(grantSongs.scope, libraryScope);
    const librarian = await client(grantSongs.access_token);
    const metadata = await client(
      (
        await post(
          "auth/mcp",
          { ...pat, permissions: ["songs", "songsWrite"] },
          admin,
        )
      ).token,
    );
    const findSongs = async (args: Record<string, unknown>) =>
      (await run(c, "search_songs", args)).items;
    assert.equal(
      (
        await findSongs({
          key: "C",
          hasPdf: true,
          hasTrack: false,
          hasStems: false,
          hasChart: true,
          scheduledSince: "2025-02-01",
        })
      ).length,
      1,
    );
    assert.equal((await findSongs({ key: "G", hasPdf: true })).length, 0);
    assert.equal(
      (await findSongs({ notScheduledSince: "2025-02-01" })).length,
      0,
    );
    await deniedTool(metadata, "search_songs", {
      scheduledSince: "2025-02-01",
    });
    assert.equal(
      (await findSongs({ key: "C", hasDuration: false, hasTempo: false }))
        .length,
      1,
    );
    assert.equal(
      (await findSongs({ key: "G", hasPdf: true, hasChart: false })).length,
      0,
    );
    const newSong = {
      target: { action: "create_song" },
      details: {
        title: "Morning Song",
        author: "Test",
        newFolderName: "Classics",
        addTags: ["Joy"],
      },
      arrangements: [
        {
          name: "Piano",
          musicalKey: "D",
          bpm: 105,
          chart: "[D]Morning",
          addTags: ["Acoustic"],
          keyTags: [{ musicalKey: "D", addTags: ["Low"] }],
        },
      ],
    };
    assert.equal((await c.listTools()).tools.length, 14);
    await challenge(c, songPreview, newSong, libraryScope);
    await deniedTool(metadata, songPreview, newSong);
    await challenge(writer, songPreview, newSong, both.scope);
    const draft = await run(librarian, songPreview, newSong);
    assert.equal(draft.after.chartChanges[0].after, "[D]Morning");
    assert.equal((await findSongs({ query: "Morning Song" })).length, 0);
    assert.equal((await run(c, "list_song_folders", {})).items.length, 0);
    await deniedTool(metadata, songApply, confirm(draft.previewId));
    const addedSong = await run(librarian, songApply, confirm(draft.previewId));
    await deniedTool(librarian, songApply, confirm(draft.previewId));
    assert.equal(addedSong.folderName, "Classics");
    assert.equal(
      (
        await findSongs({
          folderId: addedSong.folderId,
          tag: "Low",
          key: "D",
          minBpm: 104,
          maxBpm: 110,
        })
      )[0].id,
      addedSong.id,
    );
    assert.equal((await findSongs({ minBpm: 106 })).length, 0);
    const arrangementId = addedSong.arrangements[0].id;
    const targetSong = {
      action: "update_song",
      songId: addedSong.id,
      version: addedSong.version,
    };
    const patchSong = {
      target: targetSong,
      details: { folderId: null, removeTags: ["joy"], author: "Changed" },
      arrangements: [
        { arrangementId, durationSeconds: 245 },
        { name: "Band", musicalKey: "E" },
      ],
    };
    await deniedTool(librarian, songPreview, {
      ...patchSong,
      arrangements: [{ arrangementId: a.id, name: "Wrong song" }],
    });
    const updateDraft = await run(metadata, songPreview, patchSong);
    assert.ok(!JSON.stringify(updateDraft).includes("[D]Morning"));
    const editChart = {
      target: targetSong,
      details: {},
      arrangements: [{ arrangementId, chart: "[D]Changed" }],
    };
    const pendingChart = await run(librarian, songPreview, editChart);
    const updated = await run(
      metadata,
      songApply,
      confirm(updateDraft.previewId),
    );
    assert.equal(updated.folderId, null);
    assert.deepEqual(updated.tags, []);
    assert.equal(updated.arrangements.length, 2);
    assert.equal(
      (await run(librarian, "get_chord_chart", { arrangementId })).chart,
      "[D]Morning",
    );
    await deniedTool(librarian, songApply, confirm(pendingChart.previewId));
    await deniedTool(librarian, songPreview, editChart);
    editChart.target.version = updated.version;
    const chartDraft = await run(librarian, songPreview, editChart);
    assert.equal(chartDraft.after.chartChanges[0].before, "[D]Morning");
    await manage("PUT", security, admin, {
      ...libraryConfig,
      permissions: libraryConfig.permissions.filter(
        (p: string) => p !== "chartsWrite",
      ),
    });
    await deniedTool(librarian, songApply, confirm(chartDraft.previewId));
    await manage("PUT", security, admin, libraryConfig);
    await run(librarian, songApply, confirm(chartDraft.previewId));
    assert.equal(
      (await run(librarian, "get_chord_chart", { arrangementId })).chart,
      "[D]Changed",
    );
    assert.equal((await db.select().from(mcpSongActivity)).length, 3);
    // File uploads require a separate opt-in even with full song editing rights.
    const imports = {
      ...libraryConfig,
      permissions: [...libraryConfig.permissions, "resourcesWrite"],
    };
    assert.equal(
      (await manage("PUT", security, admin, imports)).statusCode,
      200,
    );
    const padArgs = { name: "Warm", confirmed: true };
    await deniedTool(librarian, "create_pad", padArgs);
    const importClient = async () =>
      client(
        (
          await authorize(
            admin,
            clientId,
            callback,
            ["songs", "resourcesWrite"],
            libraryScope,
          )
        ).access_token,
      );
    const importer = await importClient();
    const uploadName = "upload_library_resources",
      progressName = "get_upload_status";
    const descriptors = (await importer.listTools()).tools;
    const batchDescriptor = descriptors.find((t) => t.name === uploadName)!;
    assert.deepEqual(batchDescriptor._meta?.["openai/fileParams"], ["files"]);
    assert.equal(batchDescriptor.annotations?.readOnlyHint, false);
    assert.equal(
      descriptors.find((t) => t.name === progressName)?.annotations
        ?.readOnlyHint,
      true,
    );
    await deniedTool(importer, "create_pad", { name: "Warm" });
    const pad = await run(importer, "create_pad", padArgs);
    const picker = "open_device_import",
      submit = "import_widget_files";
    const viewTool = descriptors.find((tool) => tool.name === picker)!;
    assert.equal(viewTool.annotations?.readOnlyHint, true);
    const submitDescriptor = descriptors.find((tool) => tool.name === submit)!;
    assert.deepEqual(submitDescriptor._meta?.ui, { visibility: ["app"] });
    assert.equal(submitDescriptor._meta?.["openai/fileParams"], undefined);
    assert.equal(submitDescriptor.annotations?.readOnlyHint, false);
    assert.equal(submitDescriptor.annotations?.openWorldHint, true);
    const importPage = (
      await importer.readResource({
        uri: String(viewTool._meta?.["openai/outputTemplate"]),
      })
    ).contents[0];
    assert.equal(importPage.mimeType, "text/html;profile=mcp-app");
    assert.ok("text" in importPage);
    assert.match(String(importPage.text), /getFileDownloadUrl/);
    assert.match(String(importPage.text), /selectFiles/);
    assert.match(String(importPage.text), /Direct file import/);
    assert.match(
      String(importPage.text),
      /<input id="local" type="file" disabled multiple \/>/,
    );
    assert.doesNotMatch(
      String(importPage.text),
      /\$\("local"\)\.(accept|click)/,
    );
    assert.ok(
      !descriptors.some((tool) => tool.name === "open_resource_import"),
    );
    assert.match(String(importPage.text), /prepare_widget_upload/);
    await deniedTool(librarian, picker, { arrangementId });
    await deniedTool(importer, picker, { arrangementId, padId: pad.id });
    await deniedTool(importer, picker, { arrangementId: randomUUID() });
    const importTarget = await run(importer, picker, {
      arrangementId,
      musicalKey: "G",
    });
    assert.equal(importTarget.title, addedSong.title);
    assert.equal(importTarget.songId, addedSong.id);
    assert.equal(importTarget.arrangementId, arrangementId);
    assert.equal(importTarget.musicalKey, "G");
    assert.equal(
      (await run(importer, picker, { padId: pad.id })).title,
      pad.name,
    );
    assert.equal((await db.select().from(mcpUploads)).length, 0);
    const wav = Buffer.alloc(44 + 16000);
    wav.write("RIFF");
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(16000, 40);
    const attachment = (name: string, bytes: Buffer = wav) => ({
      file_name: name,
      file_id: randomUUID(),
      download_url:
        "data:" +
        (name.endsWith(".pdf")
          ? "application/pdf"
          : name.endsWith(".zip")
            ? "application/zip"
            : "audio/wav") +
        ";base64," +
        bytes.toString("base64"),
    });
    const batch = {
      requestId: randomUUID(),
      confirmed: true,
      arrangementId,
      musicalKey: "Bb",
      kind: "stem",
      files: [
        attachment("01 BGVS.wav"),
        attachment("bad.wav", Buffer.from("not audio")),
        attachment("02 Arps.wav"),
      ],
    };
    await deniedTool(importer, uploadName, { ...batch, confirmed: false });
    await deniedTool(importer, uploadName, { ...batch, padId: pad.id });
    await deniedTool(importer, uploadName, { ...batch, kind: "pdf" });
    await deniedTool(importer, uploadName, {
      ...batch,
      arrangementId: randomUUID(),
    });
    const finish = async (args: Record<string, unknown>, tool = uploadName) => {
      const initial = await run(importer, tool, args);
      assert.equal(initial.done, false);
      assert.ok(!JSON.stringify(initial).includes("base64"));
      for (let i = 0; i < 100; i++) {
        const status = await run(importer, progressName, {
          batchId: initial.batchId,
        });
        if (status.done) return status;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw Error("Upload did not complete");
    };
    const getArt = "get_album_art",
      setArt = "set_album_art";
    assert.equal(
      (await run(importer, getArt, { arrangementId })).hasAlbumArt,
      false,
    );
    assert.deepEqual(
      descriptors.find((t) => t.name === setArt)?._meta?.["openai/fileParams"],
      ["file"],
    );
    const cover = createCanvas(24, 16);
    const coverFile = () => ({
      file_name: "Cover.png",
      file_id: "cover",
      download_url:
        "data:image/png;base64," +
        cover.toBuffer("image/png").toString("base64"),
    });
    const setCover = { arrangementId, confirmed: true, file: coverFile() };
    await deniedTool(librarian, setArt, setCover);
    await deniedTool(importer, setArt, { ...setCover, confirmed: false });
    await deniedTool(importer, setArt, {
      ...setCover,
      arrangementId: randomUUID(),
    });
    const savedArt = await run(importer, setArt, setCover);
    await deniedTool(importer, setArt, {
      ...setCover,
      file: { ...setCover.file, download_url: "data:image/png;base64,YWJj" },
    });
    const readCover = await importer.callTool({
      name: getArt,
      arguments: { arrangementId },
    });
    assert.equal(
      (readCover.structuredContent as { version: string }).version,
      savedArt.version,
    );
    const [image] = readCover.content as {
      type: string;
      data: string;
      mimeType: string;
    }[];
    assert.equal(image.type, "image");
    assert.equal(image.mimeType, "image/jpeg");
    assert.equal(
      (await loadImage(Buffer.from(image.data, "base64"))).width,
      512,
    );
    cover.getContext("2d").fillStyle = "blue";
    cover.getContext("2d").fillRect(0, 0, 24, 16);
    const coverBatch = {
      ...batch,
      kind: "albumArt",
      files: [coverFile()],
      requestId: randomUUID(),
    };
    const widgetArt = await finish(coverBatch, submit);
    assert.equal(widgetArt.saved, 1, JSON.stringify(widgetArt));
    const currentArt = await run(importer, getArt, { arrangementId });
    assert.notEqual(currentArt.version, savedArt.version);
    assert.equal(
      (
        await run(importer, "get_song", { songId: addedSong.id })
      ).arrangements.find((a: { id: string }) => a.id === arrangementId)
        .albumArtVersion,
      currentArt.version,
    );
    const imported = await finish(batch);
    await deniedTool(importer, uploadName, { ...batch, musicalKey: "C" });
    assert.equal(imported.saved, 2, JSON.stringify(imported));
    assert.equal(imported.failed, 1);
    assert.equal(imported.files[0].part, "background-vocals");
    assert.equal(imported.files[2].part, "keys");
    assert.equal(
      (await run(importer, uploadName, batch)).batchId,
      imported.batchId,
    );
    await deniedTool(await importClient(), progressName, {
      batchId: imported.batchId,
    });
    const pdfBatch = await finish({
      ...batch,
      requestId: randomUUID(),
      kind: "pdf",
      files: [
        attachment("chart.pdf", Buffer.from("%PDF-1.4")),
        attachment("bad.pdf", wav),
      ],
    });
    assert.equal(pdfBatch.saved, 1);
    assert.equal(
      (
        await finish({
          ...batch,
          requestId: randomUUID(),
          kind: "practice",
          files: [attachment("mix.wav")],
        })
      ).saved,
      1,
    );
    const part = await finish({
      requestId: randomUUID(),
      padId: pad.id,
      kind: "stem",
      musicalKey: "G",
      confirmed: true,
      files: [attachment("G Piano.wav")],
    });
    assert.equal(part.saved, 1);
    assert.equal(part.files[0].part, null);
    assert.deepEqual(
      (await run(importer, "list_pads", { query: "warm" })).items,
      [{ ...pad, keys: ["G"], parts: 1 }],
    );
    const compress = (zip: JSZip) =>
      zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    const zipped = await compress(
      new JSZip().file("01 Click.wav", wav).file("02 BGVS.wav", wav),
    );
    const archive = {
      ...batch,
      requestId: randomUUID(),
      musicalKey: "E",
      files: [attachment("Band.zip", zipped)],
    };
    await deniedTool(importer, uploadName, { ...archive, kind: "practice" });
    await deniedTool(importer, uploadName, {
      ...archive,
      files: [...archive.files, attachment("Guide.wav")],
    });
    const extracted = await finish(archive);
    assert.equal(extracted.saved, 2, JSON.stringify(extracted));
    assert.deepEqual(
      extracted.files.map((f: { part: string }) => f.part),
      ["click", "background-vocals"],
    );
    assert.equal(extracted.bytes, 2 * wav.length);
    assert.equal(
      (await run(importer, uploadName, archive)).batchId,
      extracted.batchId,
    );
    const sendZip = (bytes: Buffer) =>
      app.inject({
        method: "POST",
        url:
          "/api/arrangements/" + arrangementId + "/resources?kind=stem&key=C",
        headers: {
          authorization: "Bearer " + admin,
          "content-type": "multipart/form-data; boundary=epsilon-zip",
        },
        payload: Buffer.concat([
          Buffer.from(
            '--epsilon-zip\r\nContent-Disposition: form-data; name="file"; filename="band.ZIP"\r\nContent-Type: application/zip\r\n\r\n',
          ),
          bytes,
          Buffer.from("\r\n--epsilon-zip--\r\n"),
        ]),
      });
    const zipSetting = async (stemZipUploadLimitMb: number) =>
      assert.equal(
        (
          await manage("PUT", "/api/settings/media", admin, {
            stemZipUploadLimitMb,
          })
        ).statusCode,
        200,
      );
    await zipSetting(1);
    const oversizedZip = Buffer.alloc(1024 * 1024 + 1);
    assert.equal((await sendZip(oversizedZip)).statusCode, 413);
    await zipSetting(2);
    // The same bytes now pass size validation but fail ZIP validation.
    assert.equal((await sendZip(oversizedZip)).statusCode, 400);
    await zipSetting(2047);
    const direct = await sendZip(zipped);
    assert.equal(direct.statusCode, 201, direct.body);
    assert.equal(direct.json().length, 2);
    const corrupt = Buffer.from(zipped);
    const central = corrupt.lastIndexOf(Buffer.from([80, 75, 1, 2]));
    corrupt[central + 16] ^= 1;
    for (const invalid of [
      corrupt,
      Buffer.from("not zip"),
      await compress(new JSZip().file("folder/a.wav", wav)),
      await compress(
        new JSZip().file("a.wav", wav).file("B.wav", Buffer.from("not audio")),
      ),
      await compress(new JSZip().file("A.wav", wav).file("a.wav", wav)),
      await compress(new JSZip().file("mix.zip", zipped)),
    ]) {
      const response = await sendZip(invalid);
      assert.equal(response.statusCode, 400, response.body);
    }
    const rejected = await finish({
      ...archive,
      requestId: randomUUID(),
      files: [attachment("broken.zip", corrupt)],
    });
    assert.equal(rejected.failed, 1);
    assert.equal(rejected.saved, 0);
    const linkTool = "import_stems_from_urls";
    const linkDescriptor = descriptors.find((tool) => tool.name === linkTool)!;
    assert.equal(linkDescriptor._meta?.["openai/fileParams"], undefined);
    assert.equal(linkDescriptor.annotations?.readOnlyHint, false);
    assert.equal(linkDescriptor.annotations?.openWorldHint, true);
    const temporary =
      "https://files.example.org/objects/abc?signature=temporary%2Bsecret";
    const links = {
      requestId: randomUUID(),
      arrangementId,
      musicalKey: "F",
      confirmed: true,
      sources: [{ filename: "Live.zip", url: temporary }],
    };
    await deniedTool(librarian, linkTool, links);
    await deniedTool(importer, linkTool, { ...links, confirmed: false });
    await deniedTool(importer, linkTool, {
      ...links,
      sources: [{ filename: "mix.wav", url: "http://files.example.org/file" }],
    });
    // Simulate the file provider only. Exercise the real MCP, URL, streaming and storage paths.
    const requests: string[] = [];
    const lookup = t.mock.method(dns, "lookup", async (host: string) => [
      {
        address: host === "files.example.org" ? "93.184.216.34" : "127.0.0.1",
        family: 4,
      },
    ]);
    const download = t.mock.method(
      https,
      "get",
      (
        url: URL,
        options: https.RequestOptions,
        respond: (res: Readable) => void,
      ) => {
        requests.push(url.href);
        assert.equal(
          (options.headers as Record<string, string>).authorization,
          undefined,
        );
        const expired = url.pathname === "/expired";
        const body =
          url.pathname === "/cover"
            ? cover.toBuffer("image/png")
            : url.pathname === "/stem"
              ? wav
              : zipped;
        const response = Object.assign(Readable.from([body]), {
          headers: { "content-length": String(body.length) },
          statusCode: expired ? 403 : 200,
        });
        queueMicrotask(() => respond(response));
        return new EventEmitter();
      },
    );
    syncBuiltinESMExports();
    try {
      // ChatGPT may provide only the two required attachment fields.
      const imageUrl = "https://files.example.org/cover?signature=temporary";
      const attachedCover = await run(importer, setArt, {
        arrangementId,
        confirmed: true,
        file: { file_id: "file_cover", download_url: imageUrl },
      });
      assert.deepEqual(requests.splice(0), [imageUrl]);
      assert.equal(attachedCover.version, currentArt.version);
      assert.ok(!JSON.stringify(attachedCover).includes(imageUrl));
      const widgetBatch = {
        ...archive,
        requestId: randomUUID(),
        musicalKey: importTarget.musicalKey,
        files: [
          {
            file_name: "Stems.zip",
            file_id: "widget-file",
            download_url: temporary,
          },
        ],
      };
      await deniedTool(librarian, submit, widgetBatch);
      await deniedTool(importer, submit, { ...widgetBatch, confirmed: false });
      const widgetReceipt = await finish(widgetBatch, submit);
      assert.equal(widgetReceipt.saved, 2);
      assert.equal(widgetReceipt.target.musicalKey, "G");
      assert.deepEqual(requests.splice(0), [temporary]);
      const device = {
        arrangementId,
        kind: "stem",
        musicalKey: "D",
        filename: "Band.zip",
        requestId: randomUUID(),
        confirmed: true,
      };
      const name = "prepare_widget_upload";
      await deniedTool(librarian, name, device);
      const permit = await importer.callTool({ name, arguments: device });
      const token = permit._meta?.uploadTicket;
      assert.equal(
        (
          await run(importer, "get_upload_status", {
            batchId: (permit.structuredContent as { batchId: string }).batchId,
          })
        ).awaitingDevice,
        true,
      );
      assert.equal(typeof token, "string");
      assert.ok(!JSON.stringify(permit.content).includes(String(token)));
      const url = "/mcp/widget-upload",
        origin = "https://widget.example";
      const preflight = await app.inject({
        method: "OPTIONS",
        url,
        headers: { origin },
      });
      assert.equal(preflight.statusCode, 204);
      const probe = await app.inject({
        method: "GET",
        url,
        headers: {
          origin,
          authorization: "Bearer probe",
          "content-type": "application/octet-stream",
        },
      });
      assert.equal(probe.statusCode, 204);
      assert.equal(probe.headers["access-control-allow-origin"], "*");
      assert.equal(preflight.headers["access-control-allow-origin"], "*");
      const upload = (ticket: unknown) =>
        app.inject({
          method: "POST",
          url,
          headers: {
            origin,
            authorization:
              "Bearer " +
              (permit.structuredContent as { batchId: string }).batchId +
              "." +
              ticket,
            "content-type": "application/octet-stream",
          },
          payload: zipped,
        });
      assert.equal((await upload("a".repeat(43))).statusCode, 403);
      const direct = await upload(token);
      assert.equal(direct.statusCode, 200, direct.body);
      assert.equal(direct.json().saved, 2, direct.body);
      assert.equal((await upload(token)).statusCode, 403);
      const fromLink = await finish(links, linkTool);
      assert.equal(fromLink.saved, 2, JSON.stringify(fromLink));
      assert.equal(
        (await run(importer, linkTool, links)).batchId,
        fromLink.batchId,
      );
      const mixed = await finish(
        {
          ...links,
          requestId: randomUUID(),
          musicalKey: "A",
          sources: [
            { filename: "Arps.wav", url: "https://files.example.org/stem" },
            { filename: "Bass.wav", url: "https://files.example.org/expired" },
            { filename: "Piano.wav", url: "https://internal.example.org/song" },
          ],
        },
        linkTool,
      );
      assert.equal(mixed.saved, 1);
      assert.equal(mixed.failed, 2);
      assert.equal(mixed.files[0].part, "keys");
      assert.deepEqual(requests, [
        temporary,
        "https://files.example.org/stem",
        "https://files.example.org/expired",
      ]);
      assert.ok(
        !JSON.stringify([
          fromLink,
          mixed,
          await db.select().from(mcpUploads),
        ]).includes("temporary%2Bsecret"),
      );
    } finally {
      lookup.mock.restore();
      download.mock.restore();
      syncBuiltinESMExports();
    }
    const updatedSong = await run(importer, "get_song", {
      songId: addedSong.id,
    });
    assert.equal(
      updatedSong.arrangements
        .find((a: { id: string }) => a.id === arrangementId)
        .resources.filter((r: { key: string }) => r.key === "Bb").length,
      4,
    );
    await manage("PUT", security, admin, libraryConfig);
    const importedFiles = updatedSong.arrangements.find(
      (a: { id: string }) => a.id === arrangementId,
    ).resources;
    for (const key of ["C", "E", "F", "G"])
      assert.equal(
        importedFiles.filter((f: { key: string }) => f.key === key).length,
        2,
      );
    await deniedTool(importer, "create_pad", padArgs);
    const basics = await run(metadata, songPreview, {
      target: { action: "create_song" },
      details: { title: "Basic" },
      arrangements: [],
    });
    assert.equal(basics.after.arrangements[0].name, "Default");
    await manage("PUT", security, admin, update);
    await deniedTool(metadata, songApply, confirm(basics.previewId));
    const reg = (uri: string) =>
      app.inject({
        method: "POST",
        url: "/oauth/register",
        payload: {
          client_name: "Local",
          redirect_uris: [uri],
          token_endpoint_auth_method: "none",
        },
      });
    assert.equal((await reg("http://example.org/callback")).statusCode, 400);
    const uri = "http://127.0.0.1:7835/cb";
    const manual = (
      await manage("POST", security + "/clients", admin, {
        client_name: "Desktop client",
        redirect_uris: [uri],
      })
    ).json();
    assert.equal(manual.approved, true);
    const restricted = await authorize(
      admin,
      manual.id,
      uri,
      ["plans"],
      scope,
      undefined,
      { plans: true, songs: true, charts: true, history: true },
    );
    const desktop = await client(restricted.access_token);
    assert.equal((await desktop.listTools()).tools.length, 9);
    await challenge(desktop, "get_song", { songId: song.id }, scope);
    await manage("DELETE", security + "/clients", admin, { id: manual.id });
    assert.equal((await probe(restricted.access_token)).statusCode, 401);
    const registered = await reg(uri);
    assert.equal(registered.statusCode, 201, registered.body);
    const id = registered.json().client_id;
    assert.equal(
      (await manage("GET", security, admin))
        .json()
        .clients.find((c: { id: string }) => c.id === id).approved,
      false,
    );
    const approve = (approved: boolean) =>
      manage("PUT", security + "/clients", admin, { id, approved });
    assert.equal((await approve(true)).statusCode, 200);
    const dynamic = await authorize(admin, id, uri);
    assert.equal(dynamic.expires_in, 300);
    assert.equal(
      (
        await exchange({
          grant_type: "refresh_token",
          refresh_token: dynamic.refresh_token,
        })
      ).statusCode,
      400,
    );
    const dynamicClient = await client(dynamic.access_token);
    assert.equal((await dynamicClient.listTools()).tools.length, 9);
    await approve(false);
    assert.equal((await probe(dynamic.access_token)).statusCode, 401);
    const expanded = {
      ...update,
      permissions: [...update.permissions, "slides", "media"],
    };
    assert.equal(
      (await manage("PUT", security, admin, expanded)).statusCode,
      200,
    );
    const serviceId = plan.id;
    await challenge(c, "get_presentation", { serviceId }, scope);
    await challenge(c, "search_media", {}, scope);
    const presenter = await client(
      (await authorize(admin, clientId, callback, ["slides", "media"]))
        .access_token,
    );
    const deck = await run(presenter, "get_presentation", { serviceId });
    assert.equal(deck.totalSlides, 1);
    assert.equal(deck.items[0].title, "Alaba");
    assert.ok(!("live" in deck) && !("peers" in deck));
    const itemId = deck.items[0].itemId;
    const lyrics = await run(presenter, "get_item_slides", {
      serviceId,
      itemId,
    });
    assert.equal(lyrics.items[0].text, "Example");
    assert.ok(!JSON.stringify(lyrics).includes("[C]Example"));
    await deniedTool(presenter, "get_item_slides", {
      serviceId: other.id,
      itemId,
    });
    const themes = await run(presenter, "list_slide_themes", {
      themeId: deck.items[0].themeId,
    });
    assert.equal(themes.items[0].id, deck.items[0].themeId);
    const [folder] = await db
      .insert(mediaFolders)
      .values({ name: "Scenery" })
      .returning();
    const asset = {
      folderId: folder.id,
      name: "Sky.png",
      kind: "image",
      mime: "image/png",
      bytes: 100,
    };
    await db
      .insert(mediaAssets)
      .values([asset, { ...asset, name: "Sky2.png", deletedAt: new Date() }]);
    assert.equal(
      (
        await run(presenter, "list_media_folders", {
          query: "scene",
          parentId: null,
        })
      ).items[0].id,
      folder.id,
    );
    assert.deepEqual(
      (
        await run(presenter, "search_media", {
          folderId: folder.id,
          kind: "image",
          query: "sky",
        })
      ).items.map((i: { name: string }) => i.name),
      ["Sky.png"],
    );
    assert.equal(
      (await run(presenter, "search_media", { folderId: null, query: "sky" }))
        .items.length,
      0,
    );
    assert.equal((await limitedAgain.listTools()).tools.length, 2);
    await db
      .update(slideOperators)
      .set({ appAccess: ["slides"] })
      .where(eq(slideOperators.id, user.id));
    const volunteer = await client(
      (await authorize(next, clientId, callback, ["slides"])).access_token,
    );
    assert.equal(
      (await run(volunteer, "get_presentation", { serviceId })).totalSlides,
      1,
    );
    await deniedTool(volunteer, "get_presentation", { serviceId: other.id });
    await challenge(volunteer, "search_media", {}, scope);
    const writableSlides = {
      ...expanded,
      permissions: [
        ...expanded.permissions,
        "slidesWrite",
        "themesWrite",
        "mediaPreviews",
      ],
    };
    assert.equal(
      (await manage("PUT", security, admin, writableSlides)).statusCode,
      200,
    );
    const editScope = scope + " " + slideScope;
    const slideGrant = await authorize(
      admin,
      clientId,
      callback,
      ["slides", "media", "slidesWrite", "themesWrite", "mediaPreviews"],
      editScope,
    );
    assert.equal(slideGrant.scope, editScope);
    const designer = await client(slideGrant.access_token);
    const onlySlides = await client(
      (
        await authorize(
          next,
          clientId,
          callback,
          ["slides", "slidesWrite"],
          editScope,
        )
      ).access_token,
    );
    const previewSlides = "preview_slide_changes",
      saveSlides = "apply_slide_changes",
      previewTheme = "preview_theme_changes",
      saveTheme = "apply_theme_changes";
    const backgroundMedia = {
      id: (await run(designer, "search_media", { query: "sky" })).items[0].id,
      kind: "image",
    };
    const newTheme = {
      target: { action: "create_theme", name: "Night sky" },
      style: { backgroundMedia, fontSize: 70, verticalAlign: "bottom" },
    };
    await challenge(presenter, previewTheme, newTheme, editScope);
    await challenge(
      onlySlides,
      previewTheme,
      { target: newTheme.target },
      editScope,
    );
    const render = "render_slide_design";
    const renderTool = (await designer.listTools()).tools.find(
      (t) => t.name === render,
    );
    assert.equal(renderTool?.annotations?.readOnlyHint, true);
    const designUri = String(renderTool?._meta?.["openai/outputTemplate"]);
    const widget = (await designer.readResource({ uri: designUri }))
      .contents[0];
    assert.equal(widget.mimeType, "text/html;profile=mcp-app");
    assert.ok("text" in widget);
    assert.match(String(widget.text), /ui\/notifications\/tool-result/);
    const concept = {
      kind: "concept",
      text: "Praise",
      style: { background: "#001155", fontSize: 90 },
    };
    const imageResult = async (
      who: Client,
      source: Record<string, unknown>,
    ) => {
      const reply = await who.callTool({ name: render, arguments: { source } });
      assert.ok(!reply.isError, JSON.stringify(reply.content).slice(0, 200));
      assert.ok(Array.isArray(reply.content));
      const [image] = reply.content;
      assert.equal(image.mimeType, "image/jpeg");
      assert.equal(reply._meta?.slideImage, image.data);
      const bitmap = await loadImage(Buffer.from(image.data, "base64"));
      assert.equal(bitmap.width, 1280);
      assert.equal(bitmap.height, 720);
      return { info: reply.structuredContent, image: image.data };
    };
    const pure = await imageResult(presenter, concept);
    await challenge(c, render, { source: concept }, scope);
    await deniedTool(onlySlides, render, {
      source: { kind: "item", serviceId: other.id, itemId },
    });
    const raster = createCanvas(16, 9);
    const context = raster.getContext("2d");
    context.fillStyle = "#ff1100";
    context.fillRect(0, 0, 16, 9);
    await mkdir(join(dir, "projection"), { recursive: true });
    await writeFile(
      join(dir, "projection", backgroundMedia.id),
      raster.toBuffer("image/png"),
    );
    const photo = { ...concept, style: { ...concept.style, backgroundMedia } };
    const hidden = await imageResult(presenter, photo);
    assert.equal(hidden.image, pure.image);
    assert.match(JSON.stringify(hidden.info), /Media omitted/);
    const shown = await imageResult(designer, photo);
    assert.notEqual(shown.image, pure.image);
    assert.ok(
      shown.info && typeof shown.info === "object" && "warnings" in shown.info,
    );
    assert.deepEqual(shown.info.warnings, []);
    const upload = "upload_background";
    assert.ok(
      !(await designer.listTools()).tools.some((t) => t.name === upload),
    );
    const withUploads = {
      ...writableSlides,
      permissions: [...writableSlides.permissions, "mediaWrite"],
    };
    assert.equal(
      (await manage("PUT", security, admin, withUploads)).statusCode,
      200,
    );
    const descriptorUpload = (await designer.listTools()).tools.find(
      (t) => t.name === upload,
    );
    assert.deepEqual(descriptorUpload?._meta?.["openai/fileParams"], ["file"]);
    assert.equal(descriptorUpload?.annotations?.readOnlyHint, false);
    assert.equal(descriptorUpload?.annotations?.destructiveHint, false);
    assert.equal(descriptorUpload?.annotations?.idempotentHint, false);
    const schema = descriptorUpload?.inputSchema.properties?.file as {
      properties: object;
      required: string[];
    };
    assert.deepEqual(Object.keys(schema.properties).sort(), [
      "download_url",
      "file_id",
      "file_name",
      "mime_type",
    ]);
    assert.deepEqual(schema.required.sort(), ["download_url", "file_id"]);
    const assetFile = {
      file_id: "file_test",
      download_url:
        "data:image/png;base64," +
        raster.toBuffer("image/png").toString("base64"),
      file_name: "Sunset.png",
    };
    const uploadArgs = {
      file: assetFile,
      folderId: folder.id,
      confirmed: true,
    };
    await challenge(designer, upload, uploadArgs, editScope + " " + mediaScope);
    const uploadGrant = await authorize(
      admin,
      clientId,
      callback,
      ["media", "mediaWrite"],
      scope + " " + mediaScope,
    );
    assert.equal(uploadGrant.scope, scope + " " + mediaScope);
    const uploader = await client(uploadGrant.access_token);
    await deniedTool(uploader, upload, { file: assetFile });
    await deniedTool(uploader, upload, {
      ...uploadArgs,
      folderId: randomUUID(),
    });
    for (const download_url of [
      "data:image/png;base64," + Buffer.from("%PDF-1.7").toString("base64"),
      "http://example.org/test.png",
      "https://127.0.0.1/private",
      "file:///tmp/test.png",
    ]) {
      const result = await deniedTool(uploader, upload, {
        ...uploadArgs,
        file: { ...assetFile, download_url },
      });
      assert.ok(!JSON.stringify(result).includes(download_url));
    }
    assert.equal(
      (await run(uploader, "search_media", { query: "Sunset" })).items.length,
      0,
    );
    const uploaded = await run(uploader, upload, uploadArgs);
    assert.equal(uploaded.name, "Sunset.png");
    assert.equal(uploaded.folderId, folder.id);
    assert.equal(uploaded.backgroundMedia.kind, "image");
    assert.equal(uploaded.mime, "image/png");
    assert.ok(!JSON.stringify(uploaded).includes("file_test"));
    const attached = {
      ...newTheme,
      style: { ...newTheme.style, backgroundMedia: uploaded.backgroundMedia },
    };
    await challenge(
      uploader,
      previewTheme,
      attached,
      editScope + " " + mediaScope,
    );
    const narrowedUpload = await exchange({
      grant_type: "refresh_token",
      refresh_token: uploadGrant.refresh_token,
      scope,
    });
    const readMedia = await client(narrowedUpload.json().access_token);
    await challenge(readMedia, upload, uploadArgs, scope + " " + mediaScope);
    const trial = await run(designer, previewTheme, attached);
    assert.deepEqual(
      trial.after.style.backgroundMedia,
      uploaded.backgroundMedia,
    );

    assert.equal(
      (await run(designer, "list_slide_themes", { query: "night sky" })).items
        .length,
      0,
    );
    const pendingTheme = {
      kind: "preview",
      previewId: trial.previewId,
      sampleText: "Sunday Worship",
    };
    assert.doesNotMatch(
      JSON.stringify((await imageResult(designer, pendingTheme)).info),
      /omitted/,
    );
    await deniedTool(onlySlides, render, { source: pendingTheme });
    await deniedTool(designer, saveSlides, confirm(trial.previewId));
    await deniedTool(designer, saveTheme, { previewId: trial.previewId });
    const night = await run(designer, saveTheme, confirm(trial.previewId));
    assert.deepEqual(night, trial.after);
    await deniedTool(designer, render, { source: pendingTheme });
    await deniedTool(designer, saveTheme, confirm(trial.previewId));
    const songStyle = {
      target: {
        action: "edit_item",
        serviceId,
        itemId,
        revision: lyrics.revision,
      },
      themeId: night.id,
      style: { foreground: "#ffdd00" },
    };
    await deniedTool(designer, previewSlides, {
      ...songStyle,
      changes: [{ action: "add_text", text: "Wrong" }],
    });
    await deniedTool(onlySlides, previewSlides, {
      ...songStyle,
      target: { ...songStyle.target, serviceId: other.id },
    });
    await deniedTool(onlySlides, previewSlides, {
      ...songStyle,
      style: { backgroundMedia },
    });
    const first = await run(designer, previewSlides, songStyle);
    const beforeImage = await imageResult(designer, {
      kind: "item",
      serviceId,
      itemId,
    });
    const pendingSlide = { kind: "preview", previewId: first.previewId };
    const draftImage = await imageResult(designer, pendingSlide);
    assert.notEqual(draftImage.image, beforeImage.image);
    assert.equal(
      (await imageResult(designer, { kind: "item", serviceId, itemId })).image,
      beforeImage.image,
    );
    assert.equal(first.after.style.fontSize, 70);
    assert.equal(first.after.slides[0].text, "Example");
    assert.equal(
      (await run(designer, "get_item_slides", { serviceId, itemId })).revision,
      lyrics.revision,
    );
    const themeEdit = await run(designer, previewTheme, {
      target: {
        action: "edit_theme",
        themeId: night.id,
        revision: night.revision,
        name: "Dusk",
      },
      style: { fontSize: 75 },
    });
    const dusk = await run(designer, saveTheme, confirm(themeEdit.previewId));
    assert.equal(dusk.style.backgroundMedia.id, uploaded.backgroundMedia.id);
    await deniedTool(designer, render, { source: pendingSlide });
    await deniedTool(designer, saveSlides, confirm(first.previewId));
    const second = await run(designer, previewSlides, songStyle);
    assert.equal(second.after.style.fontSize, 75);
    await deniedTool(onlySlides, saveSlides, confirm(second.previewId));
    assert.deepEqual(
      await run(designer, saveSlides, confirm(second.previewId)),
      second.after,
    );
    await post(
      "services/" + other.id + "/items",
      {
        revision: other.revision,
        item: { kind: "announcement", title: "Hello" },
      },
      admin,
    );
    const welcomeItem = (
      await run(designer, "get_presentation", { serviceId: other.id })
    ).items[0];
    const target = {
      action: "edit_item",
      serviceId: other.id,
      itemId: welcomeItem.itemId,
      revision: 0,
    };
    const add = await run(designer, previewSlides, {
      target,
      changes: [
        { action: "add_text", text: "Welcome" },
        { action: "add_media", media: backgroundMedia },
      ],
    });
    const added = await run(designer, saveSlides, confirm(add.previewId));
    assert.deepEqual(added, add.after);
    await deniedTool(designer, saveSlides, confirm(add.previewId));
    const modify = await run(designer, previewSlides, {
      target: { ...target, revision: added.revision },
      style: { background: "#223344", backgroundMedia: null },
      changes: [
        { action: "move", slideId: added.slides[1].id, position: 1 },
        {
          action: "edit_text",
          slideId: added.slides[0].id,
          text: "Good morning",
        },
        { action: "remove", slideId: added.slides[1].id },
      ],
    });
    const modified = await run(designer, saveSlides, confirm(modify.previewId));
    assert.equal(modified.slides.length, 1);
    assert.equal(modified.slides[0].text, "Good morning");
    assert.equal((await db.select().from(mcpSlideActivity)).length, 5);
    const restrictedSlides = await exchange({
      grant_type: "refresh_token",
      refresh_token: slideGrant.refresh_token,
      scope,
    });
    const reduced = await client(restrictedSlides.json().access_token);
    await challenge(reduced, previewSlides, songStyle, editScope);
    await challenge(reduced, previewTheme, newTheme, editScope);
    await db
      .update(slideOperators)
      .set({ appAccess: [] })
      .where(eq(slideOperators.id, user.id));
    assert.ok(
      !(await volunteer.listTools()).tools.some(
        (t) => t.name === "get_presentation",
      ),
    );
    await manage("PUT", security, admin, { ...update, permissions: ["plans"] });
    assert.equal((await c.listTools()).tools.length, 2);
    assert.equal((await probe(token)).statusCode, 403);
    await manage("PUT", security, admin, { ...update, enabled: false });
    assert.equal((await probe(token)).statusCode, 404);
    assert.equal(
      (await app.inject("/.well-known/oauth-authorization-server")).statusCode,
      404,
    );
  },
);

test("CIMD pins the exact document identity and only accepts public clients and safe callbacks", () => {
  const doc = {
    client_id: clientId,
    client_name: "Example",
    redirect_uris: [callback],
    token_endpoint_auth_method: "private_key_jwt",
    token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
  };
  assert.equal(parseDocument(clientId, doc).client_name, "Example");
  assert.throws(() =>
    parseDocument("https://elsewhere.example/client.json", doc),
  );
  assert.throws(() =>
    parseDocument(clientId, {
      ...doc,
      token_endpoint_auth_methods_supported: ["private_key_jwt"],
    }),
  );
  for (const uri of [
    "javascript:alert(1)",
    "https://example.org/cb#frag",
    "http://example.org/cb",
    "https://user@example.org/cb",
    "https://example.org/cb?code=x",
  ])
    assert.equal(redirect.safeParse(uri).success, false);
});
