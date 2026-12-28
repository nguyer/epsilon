import "fake-indexeddb/auto";
import { clearUnused } from "../src/offline/storage";
import { transaction } from "../src/slides/asset-store.js";
import { test } from "node:test";
import assert from "node:assert/strict";

import { mediaUrl, defaultStyle, themeAppearance } from "@church/slides-model";
import { songInput, arrangementInput } from "@church/music-model";
import { serviceInput } from "@church/planning-model";
import {
  rememberCatalog,
  mediaRequest,
  peopleRequest,
  catalogJobs,
  syncCatalog,
  themeRequest,
  typeRequest,
  readCatalog,
} from "../src/offline/catalog";
import { cachedAsset, clearPresentationMedia } from "../src/slides/assets";
import {
  cacheLibrary,
  pendingPlans,
  cachedPlan,
  createPlan,
  editPlan,
  changeStaffing,
  isNewPlan,
} from "../src/offline/plans";
import {
  applyLocalThemes,
  localRoom,
  slidePlanSongs,
} from "../src/slides/local-room";
import { offlinePresentations } from "../src/slides/offline-presentation";
test("pending media survives clearing saved presentations and a lost upload response", async () => {
  const user = "catalog-files";
  const catalog = { mediaUploadLimitMb: 20, assets: [], folders: [] };
  await rememberCatalog(user, "media", catalog);
  const data = new FormData();
  data.append(
    "file",
    new Blob(["image"], { type: "image/png" }),
    "background.png",
  );
  const file = await mediaRequest<{ id: string }>(
    user,
    "/media/assets",
    "POST",
    data,
  );
  const url = mediaUrl(file);
  await clearPresentationMedia(new Set());
  assert.equal(await (await cachedAsset(url))?.text(), "image");
  const signal = new AbortController().signal;
  assert.equal(
    await syncCatalog(
      user,
      signal,
      async <T>(path: string, method?: string, body?: unknown) => {
        if (method === "GET") return catalog as T;
        assert.ok(path.includes(file.id));
        assert.ok(body instanceof FormData);
        throw new TypeError("disconnected");
      },
    ),
    true,
  );
  assert.equal((await catalogJobs(user)).length, 1);
  await syncCatalog(user, signal, async <T>(_: string, method?: string) => {
    assert.equal(method, "GET");
    return { ...catalog, assets: [file] } as T;
  });
  assert.deepEqual(await catalogJobs(user), []);
  await clearPresentationMedia(new Set());
  assert.equal(await cachedAsset(url), undefined);
});
test("offline folder cycles are rejected and conflicting server edits are left untouched", async () => {
  const user = "catalog-conflicts";
  const parent = { id: crypto.randomUUID(), parentId: null, name: "One" };
  const child = { id: crypto.randomUUID(), parentId: parent.id, name: "Two" };
  const media = {
    mediaUploadLimitMb: 20,
    assets: [],
    folders: [parent, child],
  };
  await rememberCatalog(user, "media", media);
  await assert.rejects(
    mediaRequest(user, "/media/items/move", "POST", {
      items: [parent],
      folderId: child.id,
    }),
  );
  await mediaRequest(user, "/media/folders/" + parent.id, "PATCH", {
    name: "Local",
  });
  await syncCatalog(
    user,
    new AbortController().signal,
    async <T>(_: string, method?: string) => {
      assert.equal(method, "GET");
      return { ...media, folders: [{ ...parent, name: "Remote" }] } as T;
    },
  );
  assert.ok((await catalogJobs(user))[0].error);
  assert.equal(await readCatalog("another-user", "media"), undefined);
});
test("create a service type, theme, group, role and staffed template before opening its service in Slides", async () => {
  const user = "catalog-prep";
  await rememberCatalog(user, "types", { types: [], themes: [] });
  await rememberCatalog(user, "themes", {
    themes: [],
    revision: 1,
    defaultThemeId: "",
  });
  await rememberCatalog(user, "people", {
    users: [],
    groups: [],
    roles: [],
    members: [],
  });
  const theme = await themeRequest(user, "/themes", "POST", {
    name: "Sunday",
    style: themeAppearance(defaultStyle),
  });
  assert.ok("id" in theme);
  const type = await typeRequest(user, "/service-types", "POST", {
    name: "Sunday",
    defaultThemeId: theme.id,
  });
  await peopleRequest(user, "/groups", "POST", { name: "Band" });
  const group = (await readCatalog(user, "people"))!.groups[0];
  await peopleRequest(user, "/groups/" + group.id + "/roles", "POST", {
    name: "Guitar",
  });
  const role = (await readCatalog(user, "people"))!.roles[0];
  const template = await createPlan(
    user,
    serviceInput.parse({
      title: "Base",
      isTemplate: true,
      serviceTypeId: type.id,
      serviceDate: null,
    }),
  );
  const grouped = await changeStaffing(user, template, "/groups", "PUT", {
    groupIds: [group.id],
  });
  const staffed = await changeStaffing(user, grouped, "/slots", "POST", {
    groupId: group.id,
    roleId: role.id,
  });
  const plan = await createPlan(user, {
    ...serviceInput.parse({
      title: "Service",
      serviceTypeId: type.id,
      serviceDate: "2029-01-01",
    }),
    templateId: staffed.id,
  });
  assert.ok(isNewPlan(plan));
  assert.equal(plan.creation.staffing.slots[0].roleId, role.id);
  const added = await editPlan(
    user,
    plan.id,
    "/services/" + plan.id + "/items",
    "POST",
    { revision: 1, item: { kind: "reading", title: "Welcome" } },
  );
  const room = await localRoom(user, added, false);
  assert.equal(room.items[0].theme?.themeId, theme.id);
  const themes = (await readCatalog(user, "themes"))!;
  themes.themes[0].style.background = "#443322";
  const preview = applyLocalThemes(room, themes);
  assert.equal(preview.items[0].style.background, "#443322");
  assert.equal(preview.items[0].themeStamp, room.items[0].themeStamp);
  assert.equal(
    (await offlinePresentations.get(user, plan.id))?.items[0].id,
    added.items[0].id,
  );
});

test("offline Slides additions update the cached presentation and queue the plan, without Songs access", async () => {
  const user = "slides-plan-add";
  const plan = await createPlan(
    user,
    serviceInput.parse({ title: "Service", serviceDate: "2030-05-05" }),
  );
  const path = "/services/" + plan.id + "/items";
  const empty = await localRoom(user, plan, false);
  const intro = await editPlan(user, plan.id, path, "POST", {
    revision: plan.revision,
    item: { kind: "reading", title: "Welcome" },
  });
  const room = await localRoom(user, intro, false, empty);
  const songId = crypto.randomUUID();
  const arrangement = {
    ...arrangementInput.parse({
      name: "Acoustic",
      musicalKey: "G",
      chart: "[G]Sing together",
    }),
    id: crypto.randomUUID(),
    songId,
    resources: [],
    trashedResources: [],
  };
  await cacheLibrary(user, {
    songs: [
      {
        ...songInput.parse({ title: "Song" }),
        id: songId,
        arrangements: [arrangement],
      },
    ],
  });
  const [song] = await slidePlanSongs(user, false);
  const added = await editPlan(user, plan.id, path, "POST", {
    revision: intro.revision,
    item: {
      kind: "song",
      arrangementId: song.arrangements[0].id,
      scheduledKey: "A",
    },
  });
  const next = await localRoom(user, added, false, room);
  assert.deepEqual(
    next.items.map((i) => i.title),
    ["Welcome", "Song"],
  );
  assert.ok(next.items[1].slides.length);
  assert.equal(next.items[1].lines[0].chords?.[0].chord, "A");
  assert.equal(
    (await cachedPlan(user, plan.id))?.revision,
    next.service.revision,
  );
  assert.equal(
    (await offlinePresentations.get(user, plan.id))?.items[1].id,
    added.items[1].id,
  );
  assert.equal((await pendingPlans(user)).length, 1);
});
test("storage cleanup removes only old loose files and retains uploads and pinned assets", async () => {
  const old = Date.now() - 8 * 86400000;
  await transaction((store) => {
    for (const [url, extra] of Object.entries({
      old: {},
      fresh: { accessed: Date.now() },
      pending: { pending: true },
      retained: { keep: ["u"] },
    })) {
      store.put({ url, blob: new Blob(["data"]), accessed: old, ...extra });
    }
  });
  await clearUnused("cleanup");
  await transaction((store) => {
    const req = store.getAllKeys();
    return () => req.result;
  }).then((keys) => {
    assert.ok(!keys?.includes("old"));
    for (const key of ["fresh", "pending", "retained"])
      assert.ok(keys?.includes(key));
  });
});
