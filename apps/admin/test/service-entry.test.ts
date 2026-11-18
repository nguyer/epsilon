import { test } from "node:test";
import assert from "node:assert/strict";
import { serviceEntry } from "../src/slides/service-entry";
import type { Room } from "@church/slides-model";
test("opening a service selects its live item and slide, with safe fallbacks for removed slides or items", () => {
  const room = {
    items: [
      { id: "welcome", slides: [{ id: "one" }] },
      { id: "song", slides: [{ id: "verse" }, { id: "chorus" }] },
    ],
    live: { data: { itemId: "song", slideId: "chorus" } },
  } as unknown as Room;
  assert.deepEqual(serviceEntry(room), { itemId: "song", preview: 1 });
  (room.live.data as any).slideId = "removed";
  assert.deepEqual(serviceEntry(room), { itemId: "song", preview: 0 });
  (room.live.data as any).itemId = "removed";
  assert.deepEqual(serviceEntry(room), { itemId: "welcome", preview: 0 });
  room.items = [];
  assert.deepEqual(serviceEntry(room), { itemId: "", preview: 0 });
});
