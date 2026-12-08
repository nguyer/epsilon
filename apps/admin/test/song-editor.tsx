// Development-only regression fixture. No requests reach real accounts or library data.
import React, { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { SongsLibrary, type SongsLibraryHandle } from "../src/SongsLibrary";
import { SidebarProvider } from "../src/Sidebar";
import { AccountToolbar } from "../src/AppHeader";
import { setLanguage } from "../src/i18n";
import type { Song } from "@church/music-model";
import "../src/style.css";
import "../src/platform.css";
const songId = "11111111-1111-4111-8111-111111111111";
const arrangementA = "22222222-2222-4222-8222-222222222222",
  arrangementB = "33333333-3333-4333-8333-333333333333";
const resourceId = "44444444-4444-4444-8444-444444444444";
const makeArrangement = (id: string, name: string) => ({
  id,
  songId,
  name,
  musicalKey: "G" as const,
  bpm: 90,
  timeSignature: "4/4" as const,
  chart: "Original chart",
  playbackGainDb: 0,
  durationSeconds: 210,
  resources: [],
  trashedResources: [],
});
let song: Song = {
  id: songId,
  title: "Test song",
  author: "Author",
  ccli: "",
  lyrics: "",
  arrangements: [
    makeArrangement(arrangementA, "Default"),
    makeArrangement(arrangementB, "Acoustic"),
  ],
};
song.arrangements[0].resources = [
  {
    id: resourceId,
    name: "Guitar.wav",
    kind: "stem",
    part: "electric-guitar",
    mime: "audio/wav",
    bytes: 1024,
  },
];
let fail = false;
let report = (text: string) => {};
window.fetch = async (input, init) => {
  const url = String(input),
    method = init?.method ?? "GET";
  if (method === "GET" && url === "/api/songs")
    return Response.json([structuredClone(song)]);
  if (
    method === "GET" &&
    url.startsWith("/api/songs/" + songId + "/scheduling-history?")
  )
    return Response.json({ entries: [], hasMore: false });
  if (method === "GET" && url === "/api/songs/" + songId)
    return Response.json(structuredClone(song));
  if (method === "PATCH" && url === "/api/resources/" + resourceId) {
    const body = JSON.parse(String(init?.body));
    Object.assign(song.arrangements[0].resources[0], body);
    report("Part saved: " + body.part);
    return Response.json({ ok: true });
  }
  if (method === "PUT" && url === "/api/songs/" + songId) {
    if (fail)
      return Response.json(
        { message: "Simulated save failure" },
        { status: 503 },
      );
    Object.assign(song, JSON.parse(String(init?.body)));
    report("Song saved: " + song.title);
    return Response.json(structuredClone(song));
  }
  if (method === "PUT" && url.startsWith("/api/arrangements/")) {
    if (fail)
      return Response.json(
        { message: "Simulated save failure" },
        { status: 503 },
      );
    const arr = song.arrangements.find((a) => url.endsWith(a.id))!;
    Object.assign(arr, JSON.parse(String(init?.body)));
    report("Arrangement saved: " + arr.name + " / " + arr.chart);
    return Response.json(structuredClone(arr));
  }
  throw new Error("Fixture blocked unexpected request: " + method + " " + url);
};
setLanguage("en");
function Fixture() {
  const editor = useRef<SongsLibraryHandle>(null),
    [status, setStatus] = useState("Ready");
  report = setStatus;
  return (
    <SidebarProvider>
      <div className="platform-app" data-appearance="light">
        <header>
          <button
            onClick={() =>
              void editor.current?.beforeLeave().then((ok) => {
                setStatus(ok ? "Navigation allowed" : "Navigation cancelled");
              })
            }
          >
            Test leaving
          </button>
          <label>
            Simulate save failure
            <input
              type="checkbox"
              onChange={(e) => {
                fail = e.target.checked;
              }}
            />
          </label>
          <a href="/test/song-editor.html?left=1">Leave page</a>
          <AccountToolbar
            beforeLeave={() =>
              editor.current?.beforeLeave() ?? Promise.resolve(true)
            }
          />
        </header>
        <output>{status}</output>
        <SongsLibrary
          ref={editor}
          readOnly={false}
          canOpenPlans={false}
          route={"/songs/" + songId}
        />
      </div>
    </SidebarProvider>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
