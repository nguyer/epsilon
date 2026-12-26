import { t as tr } from "../i18n";
export const pedalActions = [
  "previous-page",
  "next-page",
  "previous-song",
  "next-song",
  "play-pause",
  "play",
  "pause",
  "stop",
  "toggle-pad",
] as const;
export type PedalAction = (typeof pedalActions)[number];
export const pedalActionLabels: Record<PedalAction, string> = {
  get "previous-page"() {
    return tr("Previous page");
  },
  get "next-page"() {
    return tr("Next page");
  },
  get "previous-song"() {
    return tr("Previous song");
  },
  get "next-song"() {
    return tr("Next song");
  },
  get "play-pause"() {
    return tr("Play / pause");
  },
  get play() {
    return tr("Play");
  },
  get pause() {
    return tr("Pause");
  },
  get "toggle-pad"() {
    return tr("Toggle pad playback");
  },
  get stop() {
    return tr("Stop");
  },
};
export type PedalTrigger =
  | {
      type: "key";
      key: string;
      ctrl: boolean;
      alt: boolean;
      shift: boolean;
      meta: boolean;
      nativeOnButton?: boolean;
    }
  | {
      type: "midi";
      input: string;
      inputName: string;
      kind: "note" | "cc" | "program";
      channel: number;
      number: number;
    };
export type PedalBinding = { action: PedalAction; trigger: PedalTrigger };
export function triggerId(trigger: PedalTrigger) {
  return trigger.type === "key"
    ? JSON.stringify([
        "key",
        trigger.key,
        trigger.ctrl,
        trigger.alt,
        trigger.shift,
        trigger.meta,
      ])
    : JSON.stringify([
        "midi",
        trigger.input,
        trigger.kind,
        trigger.channel,
        trigger.number,
      ]);
}
export function keyTrigger(
  event: Pick<
    KeyboardEvent,
    "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
  >,
): PedalTrigger | null {
  if (
    [
      "Shift",
      "Control",
      "Alt",
      "Meta",
      "Unidentified",
      "Dead",
      "Escape",
    ].includes(event.key)
  )
    return null;
  return {
    type: "key",
    key:
      event.key === "Spacebar"
        ? " "
        : event.key.length === 1
          ? event.key.toLowerCase()
          : event.key,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    meta: event.metaKey,
  };
}
export const defaultPedalBindings: PedalBinding[] = [
  ...["ArrowLeft", "ArrowUp", "PageUp"].map((key) => ({
    action: "previous-page" as const,
    trigger: {
      type: "key" as const,
      key,
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
    },
  })),
  ...["ArrowRight", "ArrowDown", "PageDown"].map((key) => ({
    action: "next-page" as const,
    trigger: {
      type: "key" as const,
      key,
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
    },
  })),
  {
    action: "play-pause",
    trigger: {
      type: "key",
      key: " ",
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
      nativeOnButton: true,
    },
  },
];
export function bindPedal(
  bindings: PedalBinding[],
  action: PedalAction,
  trigger: PedalTrigger,
) {
  return [
    ...bindings.filter(
      (binding) => triggerId(binding.trigger) !== triggerId(trigger),
    ),
    { action, trigger },
  ];
}
export function triggerLabel(trigger: PedalTrigger) {
  if (trigger.type === "midi")
    return tr("{v0} · Ch {v1} · {v2} {v3}", {
      v0: trigger.inputName,
      v1: trigger.channel,
      v2:
        trigger.kind === "cc"
          ? "CC"
          : trigger.kind === "note"
            ? tr("Note")
            : tr("Program"),
      v3: trigger.number,
    });
  return [
    trigger.ctrl && "Ctrl",
    trigger.alt && "Alt",
    trigger.shift && "Shift",
    trigger.meta && "Meta",
    trigger.key === " " ? tr("Space") : trigger.key.replace("Arrow", ""),
  ]
    .filter(Boolean)
    .join(" + ");
}
export function pedalInputBlocked(target: EventTarget | null) {
  const node = target as {
    isContentEditable?: boolean;
    closest?: (selector: string) => unknown;
  } | null;
  return !!(
    node?.isContentEditable ||
    node?.closest?.(
      "input,textarea,select,dialog,[role=dialog],[role=textbox],[role=slider],[contenteditable],[data-annotation-grip],.sidebar-item-menu,.sidebar-item-more,.charts-track-menu,.app-settings-view",
    )
  );
}
export function resolvePedalBinding(
  bindings: PedalBinding[],
  trigger: PedalTrigger,
  target: EventTarget | null,
) {
  if (pedalInputBlocked(target)) return undefined;
  const binding = bindings.find(
    (item) => triggerId(item.trigger) === triggerId(trigger),
  );
  if (
    binding?.trigger.type === "key" &&
    binding.trigger.nativeOnButton &&
    (target as Element | null)?.closest?.("button,a,[role=button]")
  )
    return undefined;
  return binding;
}
export function parsePedalSettings(raw: string | null): PedalBinding[] {
  if (!raw) return defaultPedalBindings;
  const value = JSON.parse(raw);
  if (
    value.version !== 1 ||
    !Array.isArray(value.bindings) ||
    value.bindings.length > 128
  )
    throw new Error(tr("Saved pedal settings could not be read."));
  const result: PedalBinding[] = [];
  for (const binding of value.bindings) {
    const t = binding?.trigger;
    if (!pedalActions.includes(binding?.action) || !t)
      throw new Error(tr("Invalid pedal mapping."));
    if (t.type === "key") {
      if (
        typeof t.key !== "string" ||
        !t.key ||
        t.key.length > 60 ||
        ![t.ctrl, t.alt, t.shift, t.meta].every((v) => typeof v === "boolean")
      )
        throw new Error(tr("Invalid keyboard mapping."));
    } else if (t.type === "midi") {
      if (
        typeof t.input !== "string" ||
        typeof t.inputName !== "string" ||
        !["note", "cc", "program"].includes(t.kind) ||
        !Number.isInteger(t.channel) ||
        t.channel < 1 ||
        t.channel > 16 ||
        !Number.isInteger(t.number) ||
        t.number < 0 ||
        t.number > 127
      )
        throw new Error(tr("Invalid MIDI mapping."));
    } else throw new Error(tr("Invalid pedal input."));
    if (result.some((old) => triggerId(old.trigger) === triggerId(t)))
      throw new Error(tr("Duplicate pedal mapping."));
    result.push({ action: binding.action, trigger: t });
  }
  return result;
}
/** Edge detection prevents both release messages and held CC/note values turning extra pages. */
export class MidiPedalDecoder {
  private held = new Set<string>();
  private programs = new Map<string, number>();
  clear() {
    this.held.clear();
    this.programs.clear();
  }
  receive(
    input: string,
    inputName: string,
    bytes: ArrayLike<number>,
    now = performance.now(),
  ): PedalTrigger | null {
    if (bytes.length < 2) return null;
    const status = bytes[0],
      kind = status & 0xf0,
      channel = (status & 15) + 1,
      number = bytes[1],
      value = bytes[2];
    if (![status, number].every(Number.isInteger)) return null;
    if (status < 0x80 || status >= 0xf0 || number > 127 || number < 0)
      return null;
    if (![0x80, 0x90, 0xb0, 0xc0].includes(kind)) return null;
    if (
      kind !== 0xc0 &&
      (bytes.length < 3 || !Number.isInteger(value) || value < 0 || value > 127)
    )
      return null;
    const type = kind === 0xb0 ? "cc" : kind === 0xc0 ? "program" : "note";
    const key = JSON.stringify([input, type, channel, number]);
    if (type === "program") {
      const previous = this.programs.get(key);
      if (previous !== undefined && now - previous < 150) return null;
      this.programs.set(key, now);
    } else {
      const pressed =
        kind !== 0x80 && (type === "cc" ? value >= 64 : value > 0);
      if (!pressed) {
        this.held.delete(key);
        return null;
      }
      if (this.held.has(key)) return null;
      this.held.add(key);
    }
    return { type: "midi", input, inputName, kind: type, channel, number };
  }
}
export class ChartControlBus {
  private handlers = new Map<PedalAction, Set<() => void>>();
  subscribe(action: PedalAction, handler: () => void) {
    const group = this.handlers.get(action) ?? new Set();
    group.add(handler);
    this.handlers.set(action, group);
    return () => {
      group.delete(handler);
    };
  }
  dispatch(action: PedalAction) {
    const group = this.handlers.get(action);
    if (!group?.size) return false;
    for (const handler of group) handler();
    return true;
  }
}
