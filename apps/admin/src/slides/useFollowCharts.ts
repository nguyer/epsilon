import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Room } from "@church/slides-model";
import type { Command, State } from "./LocalControl";
import type { Frame } from "./local-share";
import { trackCues, trackCueAt, trackBlackout } from "./track-cues";

export function useFollowCharts(
  room: Room | null,
  musician: State["musician"],
  { live, paused }: Frame,
  control: { current: (command: Command, fromCharts?: boolean) => void },
) {
  const [ignored, setIgnored] = useState<string>();
  const enabled = !!musician && musician.id !== ignored;
  const time = musician?.time;
  const cues = useMemo(
    () => (room && time ? trackCues(room, time) : undefined),
    [
      room?.service.id,
      room?.service.isTemplate,
      room?.items,
      room?.trackTimings,
      time?.serviceId,
      time?.itemId,
      time?.arrangementId,
      time?.musicalKey,
      time?.trackId,
    ],
  );
  const previous = useRef<string | undefined>(undefined);
  const blackout = useMemo(trackBlackout, [musician?.id]);
  const black = live.blank && !!live.itemId;
  useLayoutEffect(() => {
    if (
      !enabled ||
      paused ||
      !time ||
      !Array.isArray(cues) ||
      time.status === "stopped" ||
      time.status === "ended"
    ) {
      blackout(undefined, false);
      previous.current = undefined;
      return;
    }
    if (time.status === "paused" && blackout(undefined, black)) {
      previous.current = undefined;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const advance = () => {
      const result = trackCueAt(cues, time, Date.now());
      if (!result) return;
      if (
        time.status === "playing" &&
        blackout(
          JSON.stringify([time.serviceId, time.itemId, time.trackId]),
          black,
        )
      ) {
        previous.current = undefined;
        return;
      }
      const { cue, delay } = result;
      if (cue) {
        const key = JSON.stringify([
          musician?.id,
          time.serviceId,
          time.itemId,
          time.trackId,
          cue.ms,
          cue.slideId,
        ]);
        if (key !== previous.current) {
          previous.current = key;
          if (
            live.blank ||
            live.itemId !== time.itemId ||
            live.slideId !== cue.slideId
          )
            control.current(
              {
                itemId: time.itemId,
                slideId: cue.slideId,
                take: true,
              },
              true,
            );
        }
      } else previous.current = undefined;
      if (delay !== undefined) timer = setTimeout(advance, Math.ceil(delay));
    };
    advance();
    return () => clearTimeout(timer);
  }, [
    enabled,
    paused,
    black,
    blackout,
    time,
    cues,
    musician?.id,
    live.itemId,
    live.slideId,
    control,
  ]);
  return {
    enabled,
    toggle: () => setIgnored(enabled ? musician?.id : undefined),
    reason: enabled && typeof cues === "string" ? cues : undefined,
  };
}
