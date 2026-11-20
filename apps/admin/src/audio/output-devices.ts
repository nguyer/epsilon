type OutputContext = EventTarget & {
  state: string;
  destination?: { maxChannelCount: number };
};
type Options = {
  context: OutputContext;
  channels: number;
  reportedChannels?: number;
  onChange: () => void;
  media?: Pick<
    MediaDevices,
    "enumerateDevices" | "addEventListener" | "removeEventListener"
  >;
  page?: EventTarget & { visibilityState: string };
  windowTarget?: EventTarget;
  probe?: () => Promise<number | null>;
};
/** A temporary, silent context checks capacity without requesting microphone access. */
export async function probeOutputChannels(): Promise<number | null> {
  let context: AudioContext | undefined;
  try {
    context = new AudioContext({ latencyHint: "playback" });
    const destination = context.destination;
    const count = Math.max(
      1,
      Math.min(
        32,
        destination.maxChannelCount || destination.channelCount || 2,
      ),
    );
    try {
      destination.channelCount = count;
    } catch {
      /* Use the accepted count. */
    }
    return Math.max(1, Math.min(count, destination.channelCount));
  } catch {
    return null;
  } finally {
    if (context) await context.close().catch(() => {});
  }
}
/** Device identity stays in memory only. No permission prompts or microphone use. */
export function watchAudioOutputs({
  context,
  channels,
  reportedChannels = context.destination?.maxChannelCount,
  onChange,
  media = navigator.mediaDevices,
  page = document,
  windowTarget = window,
  probe = probeOutputChannels,
}: Options) {
  let active = true,
    timer: ReturnType<typeof setTimeout> | undefined,
    revision = 0;
  const followups = new Set<ReturnType<typeof setTimeout>>();
  let pending = false,
    running = false,
    forced = false,
    ambiguous = false;
  const inventory = async () => {
    try {
      if (!media?.enumerateDevices) return null;
      return (await media.enumerateDevices())
        .filter((device) => device.kind === "audiooutput")
        .map((device) =>
          [device.deviceId, device.groupId, device.label].join(":"),
        )
        .sort()
        .join("|");
    } catch {
      return null;
    }
  };
  let baseline = inventory();
  async function inspect() {
    if (running || !active) return;
    running = true;
    try {
      while (pending && active) {
        pending = false;
        const current = revision,
          mustReconnect = forced,
          deviceEvent = ambiguous;
        forced = false;
        ambiguous = false;
        const [before, after, capacity] = await Promise.all([
          baseline,
          inventory(),
          probe(),
        ]);
        if (!active) return;
        // A newer event owns the next check; never reconnect from a stale probe.
        if (current !== revision) {
          forced ||= mustReconnect;
          ambiguous ||= deviceEvent;
          continue;
        }
        baseline = Promise.resolve(after);
        if (
          mustReconnect ||
          (capacity !== null &&
            capacity !== channels &&
            !(
              capacity < channels &&
              context.destination?.maxChannelCount === reportedChannels
            )) ||
          (!!context.destination?.maxChannelCount &&
            Math.min(32, context.destination.maxChannelCount) !==
              reportedChannels) ||
          (before !== null && after !== null && before !== after) ||
          (deviceEvent && (!before || !after)) ||
          context.state === "interrupted" ||
          context.state === "closed"
        ) {
          active = false;
          onChange();
          return;
        }
      }
    } finally {
      running = false;
    }
  }
  const schedule = (force = false, deviceEvent = false) => {
    if (!active) return;
    forced ||= force;
    ambiguous ||= deviceEvent;
    pending = true;
    ++revision;
    clearTimeout(timer);
    timer = setTimeout(() => {
      void inspect();
    }, 300);
  };
  const settleChecks = () => {
    for (const timer of followups) clearTimeout(timer);
    followups.clear();
    for (const delay of [1000, 2500, 5000]) {
      const followup = setTimeout(() => {
        followups.delete(followup);
        schedule();
      }, delay);
      followups.add(followup);
    }
  };
  const devices = () => {
      schedule(false, true);
      settleChecks();
    },
    sink = () => {
      schedule(true);
      settleChecks();
    };
  const foreground = () => {
    if (page.visibilityState === "visible") {
      schedule();
      settleChecks();
    }
  };
  const state = () => {
    if (context.state === "interrupted" || context.state === "closed")
      schedule(true);
    else if (context.state === "running") {
      schedule();
      settleChecks();
    }
  };
  media?.addEventListener("devicechange", devices);
  context.addEventListener("sinkchange", sink);
  context.addEventListener("statechange", state);
  page.addEventListener("visibilitychange", foreground);
  windowTarget.addEventListener("focus", foreground);
  // Also catches a device switch that happened during loading.
  schedule();
  settleChecks();
  return () => {
    active = false;
    ++revision;
    clearTimeout(timer);
    for (const followup of followups) clearTimeout(followup);
    followups.clear();
    media?.removeEventListener("devicechange", devices);
    context.removeEventListener("sinkchange", sink);
    context.removeEventListener("statechange", state);
    page.removeEventListener("visibilitychange", foreground);
    windowTarget.removeEventListener("focus", foreground);
  };
}
