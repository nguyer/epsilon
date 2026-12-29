import { test } from "node:test";
import assert from "node:assert/strict";
import { serviceEntry } from "../src/slides/service-entry";
import type { Room } from "@church/slides-model";
test("opening a service starts independently of the shared or cached live position", () => {
  const room = {
    items: [
      { id: "welcome", slides: [{ id: "one" }] },
      { id: "song", slides: [{ id: "verse" }, { id: "chorus" }] },
    ],
    live: { data: { itemId: "song", slideId: "chorus" } },
  } as unknown as Room;
  assert.deepEqual(serviceEntry(room), { itemId: "welcome", preview: 0 });
  room.items = [];
  assert.deepEqual(serviceEntry(room), { itemId: "", preview: 0 });
});
