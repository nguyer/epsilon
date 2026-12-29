import { appStorage } from "../platform/preferences";
import { useEffect, useRef, useState } from "react";
import {
  audienceOutput,
  automationTarget,
  confidenceOutput,
  type ConfidenceState,
  type OutputState,
  type Room,
} from "@church/slides-model";
import {
  moveSlide,
  type Cursor,
  type Direction,
  type PresentationKey,
} from "./navigation";
import { localCue } from "./offline-presentation";

const localCheckpointEvent = "epsilon-slides-local-checkpoint";

type Outputs = { audience: OutputState; confidence: ConfidenceState };
type Config = Pick<Room, "outputs" | "outputThemes">;
type Checkpoint = {
  config?: Config;
  revision: number;
  outputs: Outputs | null;
  controller?: string;
  cursor?: Cursor | null;
};

type LocalControls = Config & {
  key: string;
  controller: string;
  cursor: Cursor | null;
  follow: (output: OutputState, cursor: Cursor) => void;
};

function open(serviceId: string) {
  try {
    return new BroadcastChannel("epsilon-local-slides:" + serviceId);
  } catch {
    return null;
  }
}

export function checkpointKey(serviceId: string, controlKey: string) {
  return "epsilon.slides.output:" + serviceId + ":" + controlKey;
}

function readCheckpoint(key: string): Checkpoint | undefined {
  try {
    const value = appStorage().getItem(key);
    const checkpoint = value && (JSON.parse(value) as Checkpoint);
    // A controller that was closed abruptly may have left a slide behind.
    if (checkpoint && checkpoint.revision > Date.now() - 12 * 60 * 60 * 1000)
      return checkpoint;
  } catch {
    // BroadcastChannel still works when storage is unavailable.
  }
}

function controlStorageKey(serviceId: string, controlKey: string) {
  return "epsilon.slides.controls:" + serviceId + ":" + controlKey;
}

function writeCheckpoint(
  key: string,
  bus: BroadcastChannel | null,
  payload: Omit<Checkpoint, "revision">,
  previous = 0,
  requireStorage = false,
) {
  const checkpoint = {
    revision: Math.max(
      Date.now(),
      previous + 1,
      (readCheckpoint(key)?.revision ?? 0) + 1,
    ),
    ...payload,
  };
  try {
    appStorage().setItem(key, JSON.stringify(checkpoint));
  } catch {
    if (requireStorage) return;
    // The controller can still use BroadcastChannel without storage.
  }
  bus?.postMessage({ type: "checkpoint", checkpoint });
  window.dispatchEvent(
    new CustomEvent(localCheckpointEvent, { detail: { key, checkpoint } }),
  );
  return checkpoint;
}

function outputPair(frame: OutputState): Outputs {
  return {
    audience: audienceOutput(frame),
    confidence: confidenceOutput(frame),
  };
}

export function advanceOutput(
  room: Room,
  live: OutputState,
  cursor: Cursor,
  direction: Direction,
) {
  const next = moveSlide(room.items, cursor, direction);
  if (!next) return;
  const output =
    next.show && next.slideId
      ? localCue(room, live, { itemId: next.itemId, slideId: next.slideId })
      : live;
  if (!output) return;
  const { itemId, slideId, armed } = next;
  return { output, cursor: { itemId, slideId, armed } };
}

function controlledCheckpoint(
  serviceId: string,
  controlKey: string,
  room: Room,
) {
  if (room.service.id !== serviceId || room.service.isTemplate) return;
  const current = readCheckpoint(checkpointKey(serviceId, controlKey));
  if (!current?.outputs || !current.controller || !current.cursor) return;
  try {
    if (
      appStorage().getItem(controlStorageKey(serviceId, controlKey)) ===
      current.controller
    )
      return { ...current, outputs: current.outputs, cursor: current.cursor };
  } catch {
    // The controller relay can still handle keys without a checkpoint.
  }
}

export function localOutputLooping(
  serviceId: string,
  controlKey: string,
  room: Room,
) {
  const current = controlledCheckpoint(serviceId, controlKey, room);
  if (!current) return null;
  return (
    !current.outputs.audience.blank &&
    !!current.outputs.audience.automation?.loop
  );
}

export function navigateLocalOutput(
  serviceId: string,
  controlKey: string,
  room: Room,
  command: PresentationKey,
) {
  const current = controlledCheckpoint(serviceId, controlKey, room);
  if (!current) return false;
  const key = checkpointKey(serviceId, controlKey);
  const live = {
    ...current.outputs.audience,
    confidence: current.outputs.confidence,
  };
  const target =
    command === "black"
      ? { blank: true, itemId: current.cursor.itemId }
      : command === "exit-loop"
        ? automationTarget(room, live, "exit-loop")
        : undefined;
  const next = target
    ? {
        output: localCue(room, live, target),
        cursor:
          "slideId" in target ? { ...target, armed: null } : current.cursor,
      }
    : command === 1 || command === -1
      ? advanceOutput(room, live, current.cursor, command)
      : undefined;
  if (!next?.output) return true;
  const bus = open(checkpointKey(serviceId, controlKey));
  try {
    return !!writeCheckpoint(
      key,
      bus,
      {
        config: current.config,
        outputs: outputPair(next.output),
        controller: current.controller,
        cursor: next.cursor,
      },
      current.revision,
      true,
    );
  } finally {
    bus?.close();
  }
}

function sameCursor(a: Cursor | null | undefined, b: Cursor | null) {
  return (
    a?.itemId === b?.itemId &&
    a?.slideId === b?.slideId &&
    a?.armed === b?.armed
  );
}

export function useLocalOutputs(
  serviceId: string,
  active: boolean,
  output: OutputState,
  controls: LocalControls,
) {
  const publisher = useRef<{
    serviceId: string;
    publish: (frame: OutputState, cursor: Cursor | null) => void;
  }>(null);
  const current = useRef({ output, controls });
  current.current = { output, controls };
  const { key: controlKey, controller } = controls;
  useEffect(() => {
    if (!serviceId || !active) return;
    const key = checkpointKey(serviceId, controlKey);
    const bus = open(key);
    const permission = controlStorageKey(serviceId, controlKey);
    let latest: Checkpoint | undefined;
    let previous: OutputState | undefined;
    function follow(checkpoint: Checkpoint | undefined) {
      if (
        !active ||
        checkpoint?.controller !== controller ||
        !checkpoint.outputs ||
        !checkpoint.cursor ||
        checkpoint.revision <= (latest?.revision ?? 0)
      )
        return;
      latest = checkpoint;
      previous = {
        ...checkpoint.outputs.audience,
        confidence: checkpoint.outputs.confidence,
      };
      current.current.controls.follow(previous, checkpoint.cursor);
    }
    function recover() {
      follow(readCheckpoint(key));
    }
    function storage(event: StorageEvent) {
      if (event.key === key) recover();
    }
    function publish(frame: OutputState, cursor: Cursor | null) {
      // A foreground output may have advanced while this tab was suspended.
      const stored = readCheckpoint(key);
      if (
        latest &&
        stored &&
        stored.revision > latest.revision &&
        stored.controller === controller &&
        stored.cursor
      ) {
        follow(stored);
        return;
      }
      const { outputs, outputThemes } = current.current.controls;
      if (
        frame === previous &&
        sameCursor(latest?.cursor, cursor) &&
        latest?.config?.outputs === outputs &&
        latest?.config?.outputThemes === outputThemes
      )
        return;
      previous = frame;
      latest = writeCheckpoint(
        key,
        bus,
        {
          config: { outputs, outputThemes },
          outputs: outputPair(frame),
          controller,
          cursor,
        },
        latest?.revision,
      );
    }
    if (active) {
      publisher.current = { serviceId, publish };
      try {
        appStorage().setItem(permission, controller);
      } catch {
        // Output keyboard controls can fall back to relaying through this tab.
      }
      window.addEventListener("storage", storage);
      window.addEventListener("focus", recover);
      document.addEventListener("resume", recover);
    }
    if (bus)
      bus.onmessage = ({ data }) => {
        if (data?.type === "checkpoint") follow(data.checkpoint);
        if (data?.type !== "hello") return;
        if (active && latest)
          bus.postMessage({ type: "checkpoint", checkpoint: latest });
      };
    return () => {
      publisher.current = null;
      if (active) {
        window.removeEventListener("storage", storage);
        window.removeEventListener("focus", recover);
        document.removeEventListener("resume", recover);
        try {
          if (appStorage().getItem(permission) === controller)
            appStorage().removeItem(permission);
        } catch {
          // Playback through BroadcastChannel still releases below.
        }
        const stored = readCheckpoint(key);
        if (latest && (!stored || stored.controller === controller)) {
          writeCheckpoint(key, bus, { outputs: null }, latest.revision);
          try {
            appStorage().removeItem(key);
          } catch {
            /* Storage can be disabled. */
          }
        }
      }
      bus?.close();
    };
  }, [serviceId, active, controlKey, controller]);
  function publish(
    frame: OutputState,
    cursor = current.current.controls.cursor,
  ) {
    if (active && publisher.current?.serviceId === serviceId)
      publisher.current.publish(frame, cursor);
  }
  const { cursor } = controls;
  useEffect(() => {
    publish(output);
  }, [
    serviceId,
    active,
    controls.outputs,
    controls.outputThemes,
    output,
    cursor?.itemId,
    cursor?.slideId,
    cursor?.armed,
  ]);
  return publish;
}

export function useLocalScreen<T extends keyof Outputs>(
  serviceId: string,
  type: T,
) {
  const [frame, setFrame] = useState<{
    serviceId: string;
    output: Outputs[T];
    config?: Config;
    active: boolean;
  }>();
  useEffect(() => {
    const controlKey = new URLSearchParams(location.hash.slice(1)).get(
      "controls",
    );
    if (!serviceId || !controlKey || !/^[0-9a-f]{32}$/.test(controlKey)) return;
    const key = checkpointKey(serviceId, controlKey);
    const bus = open(key);
    let revision = 0;
    let active = false;
    function receive(checkpoint: Checkpoint | undefined, confirmed: boolean) {
      if (!checkpoint || checkpoint.revision < revision) return;
      const nextActive = !!checkpoint.outputs && (confirmed || active);
      if (checkpoint.revision === revision && (!nextActive || active)) return;
      active = nextActive;
      revision = checkpoint.revision;
      const output = checkpoint.outputs?.[type];
      setFrame((held) =>
        output
          ? { serviceId, output, config: checkpoint.config, active: nextActive }
          : held?.serviceId === serviceId
            ? { ...held, active: false }
            : held,
      );
    }
    function recover() {
      receive(readCheckpoint(key), false);
      bus?.postMessage({ type: "hello", screen: type });
    }
    function storage(event: StorageEvent) {
      if (event.key === key) receive(readCheckpoint(key), true);
    }
    if (bus)
      bus.onmessage = ({ data }) => {
        if (data?.type === "checkpoint") receive(data.checkpoint, true);
      };
    function local(event: Event) {
      const update = (
        event as CustomEvent<{ key: string; checkpoint: Checkpoint }>
      ).detail;
      if (update.key === key) receive(update.checkpoint, true);
    }
    window.addEventListener(localCheckpointEvent, local);
    window.addEventListener("storage", storage);
    window.addEventListener("pageshow", recover);
    window.addEventListener("focus", recover);
    document.addEventListener("visibilitychange", recover);
    document.addEventListener("fullscreenchange", recover);
    recover();
    return () => {
      window.removeEventListener(localCheckpointEvent, local);
      window.removeEventListener("storage", storage);
      window.removeEventListener("pageshow", recover);
      window.removeEventListener("focus", recover);
      document.removeEventListener("visibilitychange", recover);
      document.removeEventListener("fullscreenchange", recover);
      bus?.close();
    };
  }, [serviceId, type]);
  return {
    frame: frame?.serviceId === serviceId ? frame : undefined,
  };
}
