import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Room, DeckItem, OutputState } from "@church/slides-model";
import { appStorage } from "../platform/preferences";
import { timedSongs, slidePlaybackCue, trackBlackout } from "./track-cues";
import type { AudioDesk } from "./audio-desk";
import type { RemoteDesk } from "./LocalControl";
import { sample, timeline, type Timeline } from "./shared-transport";

export function useTrackAdvance(
  user: string,
  room: Room | null,
  desk: AudioDesk,
  remoteDesk: RemoteDesk | undefined,
  paused: boolean,
  live: OutputState,
  advance: (item: DeckItem, slideId: string) => void,
) {
  const songs = useMemo(
    () => timedSongs(room),
    [
      room?.service.id,
      room?.service.isTemplate,
      room?.items,
      room?.trackTimings,
    ],
  );
  const prefix = JSON.stringify(["slides.follow", user, room?.service.id]);
  const [changes, setChanges] = useState(new Map<string, boolean>());
  const settings = useMemo(
    () =>
      Array.from(songs, ([itemId, { song }]) => {
        const key = prefix + song;
        let enabled = changes.get(key);
        if (enabled === undefined) {
          try {
            enabled = appStorage().getItem(key) === "true";
          } catch {
            enabled = false;
          }
        }
        return { itemId, enabled };
      }),
    [changes, prefix, songs],
  );

  function set(itemId: string, enabled: boolean) {
    const entry = songs.get(itemId);
    if (!entry) return;
    const key = prefix + entry.song;
    try {
      appStorage().setItem(key, String(enabled));
    } catch {
      /* Retain it for this session. */
    }
    setChanges((prev) => new Map(prev).set(key, enabled));
  }

  const latest = useRef({ live, advance });
  useLayoutEffect(() => {
    latest.current = { live, advance };
  });
  const previous = useRef<string | undefined>(undefined);
  const blackout = useMemo(trackBlackout, [prefix]);
  useEffect(() => {
    const enabled = new Set(
      settings.filter((s) => s.enabled).map((s) => s.itemId),
    );
    if (!room || paused || !enabled.size) {
      blackout(undefined, false);
      previous.current = undefined;
      return;
    }
    const items = room.items;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function follow(t: Timeline) {
      clearTimeout(timer);
      const cues =
        t.track &&
        enabled.has(t.item) &&
        songs.get(t.item)?.tracks.get(t.track);
      if (!cues || !t.playing) {
        previous.current = undefined;
        blackout(undefined, false);
        return;
      }
      const result = slidePlaybackCue(cues, t, Date.now());
      if (!result) return;
      const { live, advance } = latest.current;
      if (
        blackout(
          JSON.stringify([t.token, t.item, t.track]),
          live.blank && !!live.itemId,
        )
      ) {
        previous.current = undefined;
        return;
      }
      const { cue, delay } = result;
      const id =
        cue &&
        JSON.stringify([prefix, t.token, t.item, t.track, cue.ms, cue.slideId]);
      if (id !== previous.current) {
        previous.current = id;
        const item = items.find((i) => i.id === t.item);
        if (
          cue &&
          item &&
          (live.blank ||
            live.itemId !== item.id ||
            live.slideId !== cue.slideId)
        )
          advance(item, cue.slideId);
      }
      // Remote players send clock samples every 200ms. Predict only until
      // the next sample, so a disconnected player cannot drive the show.
      if (remoteDesk && delay !== undefined)
        timer = setTimeout(() => follow(t), Math.ceil(delay));
    }
    if (remoteDesk) {
      const receive = (event: Event) => {
        const data = (event as CustomEvent).detail?.timeline;
        if (!data) return;
        const result = timeline.safeParse(data);
        if (result.success) follow(result.data);
      };
      remoteDesk.channel.addEventListener("audio", receive);
      return () => {
        clearTimeout(timer);
        remoteDesk.channel.removeEventListener("audio", receive);
      };
    }
    const tick = () => {
      const program = desk.parts.program?.();
      if (!program || !enabled.has(program.id)) {
        blackout(undefined, false);
        previous.current = undefined;
        return;
      }
      const current = sample(desk, Date.now());
      if (current) follow(current);
    };
    tick();
    const interval = setInterval(tick, 40);
    return () => clearInterval(interval);
  }, [
    desk,
    remoteDesk,
    paused,
    blackout,
    settings,
    songs,
    prefix,
    room?.items,
  ]);
  return { settings, set };
}
