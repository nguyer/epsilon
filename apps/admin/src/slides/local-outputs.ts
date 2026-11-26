import { useEffect, useRef, useState } from "react";
import {
  audienceOutput,
  confidenceOutput,
  type ConfidenceState,
  type OutputState,
} from "@church/slides-model";

type Frame =
  | { type: "audience"; output: OutputState }
  | { type: "confidence"; output: ConfidenceState };

function open(serviceId: string) {
  try {
    return new BroadcastChannel("epsilon-local-slides:" + serviceId);
  } catch {
    return null;
  }
}

export function useLocalOutputs(
  serviceId: string,
  active: boolean,
  output: OutputState,
  canBootstrap = false,
) {
  const channel = useRef<BroadcastChannel | null>(null);
  const current = useRef(output);
  current.current = output;
  function publish(bus: BroadcastChannel, frame: OutputState) {
    bus.postMessage({
      type: "audience",
      output: audienceOutput(frame),
    } satisfies Frame);
    bus.postMessage({
      type: "confidence",
      output: confidenceOutput(frame),
    } satisfies Frame);
  }
  useEffect(() => {
    if (!serviceId || (!active && !canBootstrap)) return;
    const bus = open(serviceId);
    if (!bus) return;
    channel.current = bus;
    bus.onmessage = ({ data }) => {
      if (data?.type !== "hello") return;
      if (active) publish(bus, current.current);
      else if (data.screen === "audience")
        bus.postMessage({
          type: "audience-bootstrap",
          output: audienceOutput(current.current),
        });
    };
    return () => {
      if (active) bus.postMessage({ type: "release" });
      bus.close();
      channel.current = null;
    };
  }, [serviceId, active, canBootstrap]);
  useEffect(() => {
    if (active && channel.current) publish(channel.current, output);
  }, [serviceId, active, output]);
}

export function useLocalScreen<T extends Frame["type"]>(
  serviceId: string,
  type: T,
) {
  type ScreenFrame = Extract<Frame, { type: T }>;
  const [frame, setFrame] = useState<{
    serviceId: string;
    output: ScreenFrame["output"];
    active: boolean;
  }>();
  const [bootstrap, setBootstrap] = useState<{
    serviceId: string;
    output: OutputState;
  }>();
  useEffect(() => {
    const bus = open(serviceId);
    if (!bus) return;
    bus.onmessage = ({ data }) => {
      if (type === "audience" && data?.type === "audience-bootstrap")
        setBootstrap({ serviceId, output: data.output });
      if (data?.type === type)
        setFrame({ serviceId, output: data.output, active: true });
      if (data?.type === "release")
        setFrame((held) =>
          held?.serviceId === serviceId ? { ...held, active: false } : held,
        );
    };
    bus.postMessage({ type: "hello", screen: type });
    return () => bus.close();
  }, [serviceId, type]);
  return {
    frame: frame?.serviceId === serviceId ? frame : undefined,
    bootstrap:
      bootstrap?.serviceId === serviceId ? bootstrap.output : undefined,
  };
}
