import { useEffect, useRef, useState } from "react";
import {
  audienceOutput,
  confidenceOutput,
  type ConfidenceState,
  type OutputState,
} from "@church/slides-model";

type Outputs = { audience: OutputState; confidence: ConfidenceState };
type Checkpoint = { revision: number; outputs: Outputs | null };

function open(serviceId: string) {
  try {
    return new BroadcastChannel("epsilon-local-slides:" + serviceId);
  } catch {
    return null;
  }
}

function checkpointKey(serviceId: string) {
  return "epsilon.slides.output:" + serviceId;
}

function readCheckpoint(key: string): Checkpoint | undefined {
  try {
    const value = localStorage.getItem(key);
    const checkpoint = value && (JSON.parse(value) as Checkpoint);
    // A controller that was closed abruptly may have left a slide behind.
    if (checkpoint && checkpoint.revision > Date.now() - 12 * 60 * 60 * 1000)
      return checkpoint;
  } catch {
    // BroadcastChannel still works when storage is unavailable.
  }
}

export function useLocalOutputs(
  serviceId: string,
  active: boolean,
  output: OutputState,
  canBootstrap = false,
) {
  const publisher = useRef<{
    serviceId: string;
    publish: (frame: OutputState) => void;
  }>(null);
  const current = useRef(output);
  current.current = output;
  useEffect(() => {
    if (!serviceId || (!active && !canBootstrap)) return;
    const bus = open(serviceId);
    const key = checkpointKey(serviceId);
    let latest: Checkpoint | undefined;
    let previous: OutputState | undefined;
    function checkpoint(outputs: Outputs | null) {
      latest = {
        revision: Math.max(
          Date.now(),
          (latest?.revision ?? 0) + 1,
          (readCheckpoint(key)?.revision ?? 0) + 1,
        ),
        outputs,
      };
      try {
        localStorage.setItem(key, JSON.stringify(latest));
      } catch {
        // Keep sending live updates even when the snapshot cannot be stored.
      }
      bus?.postMessage({ type: "checkpoint", checkpoint: latest });
    }
    function publish(frame: OutputState) {
      if (frame === previous) return;
      previous = frame;
      checkpoint({
        audience: audienceOutput(frame),
        confidence: confidenceOutput(frame),
      });
    }
    if (active) publisher.current = { serviceId, publish };
    if (bus)
      bus.onmessage = ({ data }) => {
        if (data?.type !== "hello") return;
        if (active && latest)
          bus.postMessage({ type: "checkpoint", checkpoint: latest });
        else if (!active && data.screen === "audience")
          bus.postMessage({
            type: "audience-bootstrap",
            output: audienceOutput(current.current),
          });
      };
    return () => {
      publisher.current = null;
      if (
        active &&
        latest &&
        (readCheckpoint(key)?.revision ?? 0) <= latest.revision
      )
        checkpoint(null);
      bus?.close();
    };
  }, [serviceId, active, canBootstrap]);
  function publish(frame: OutputState) {
    if (active && publisher.current?.serviceId === serviceId)
      publisher.current.publish(frame);
  }
  useEffect(() => {
    publish(output);
  }, [serviceId, active, canBootstrap, output]);
  return publish;
}

export function useLocalScreen<T extends keyof Outputs>(
  serviceId: string,
  type: T,
) {
  const [frame, setFrame] = useState<{
    serviceId: string;
    output: Outputs[T];
    active: boolean;
  }>();
  const [bootstrap, setBootstrap] = useState<{
    serviceId: string;
    output: OutputState;
  }>();
  useEffect(() => {
    if (!serviceId) return;
    const bus = open(serviceId);
    const key = checkpointKey(serviceId);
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
          ? { serviceId, output, active: nextActive }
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
        if (type === "audience" && data?.type === "audience-bootstrap")
          setBootstrap({ serviceId, output: data.output });
        if (data?.type === "checkpoint") receive(data.checkpoint, true);
      };
    window.addEventListener("storage", storage);
    window.addEventListener("pageshow", recover);
    window.addEventListener("focus", recover);
    document.addEventListener("visibilitychange", recover);
    document.addEventListener("fullscreenchange", recover);
    recover();
    return () => {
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
    bootstrap:
      bootstrap?.serviceId === serviceId ? bootstrap.output : undefined,
  };
}
