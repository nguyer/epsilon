import { platform } from "../platform";
import { listenNativeMidi } from "../platform/midi";
import { globalSettingsApp } from "../routes";
import { t as tr } from "../i18n";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useCurrentUser } from "../auth";
import {
  ChartControlBus,
  MidiPedalDecoder,
  bindPedal,
  defaultPedalBindings,
  keyTrigger,
  parsePedalSettings,
  pedalActions,
  pedalActionLabels,
  pedalInputBlocked,
  resolvePedalBinding,
  triggerId,
  triggerLabel,
  type PedalAction,
  type PedalBinding,
  type PedalTrigger,
} from "./pedals";
const Context = createContext<ReturnType<typeof useController> | null>(null);
const BusContext = createContext<ChartControlBus | null>(null);
function useController() {
  const user = useCurrentUser(),
    storageKey = `church.charts.pedals.v1:${user?.id ?? ""}`;
  const [compatibility, setCompatibilityState] = useState(() => {
    try {
      return localStorage.getItem(`${storageKey}:compatibility`) === "1";
    } catch {
      return false;
    }
  });
  const captureInput = useRef<HTMLInputElement>(null);
  const [captureFocused, setCaptureFocused] = useState(false),
    [lastReceived, setLastReceived] = useState("");
  const compatibilityLatest = useRef(compatibility);
  compatibilityLatest.current = compatibility;
  function focusCapture() {
    captureInput.current?.focus({ preventScroll: true });
  }
  function setCompatibility(value: boolean) {
    // Commit the real input before focusing it, still inside the user's tap.
    flushSync(() => setCompatibilityState(value));
    compatibilityLatest.current = value;
    if (value) focusCapture();
    try {
      localStorage.setItem(`${storageKey}:compatibility`, value ? "1" : "0");
    } catch {
      setError(tr("Compatibility mode could not be saved on this device."));
    }
  }
  useEffect(() => {
    if (compatibility) focusCapture();
  }, [compatibility]);
  function learn(action: PedalAction) {
    setLearning(action);
    if (compatibility) focusCapture();
  }
  const bus = useMemo(() => new ChartControlBus(), []);
  const [initial] = useState(() => {
    try {
      return {
        bindings: parsePedalSettings(localStorage.getItem(storageKey)),
        error: "",
      };
    } catch {
      return {
        bindings: defaultPedalBindings,
        error: tr(
          "Saved pedal settings could not be read. Defaults are active until you save a change.",
        ),
      };
    }
  });
  const [bindings, setBindings] = useState(initial.bindings),
    [error, setError] = useState(initial.error),
    [learning, setLearning] = useState<PedalAction | null>(null),
    [last, setLast] = useState("");
  const [midiStatus, setMidiStatus] = useState(tr("MIDI not connected")),
    [ports, setPorts] = useState<{ id: string; name: string }[]>([]),
    [selectedPort, setSelectedPort] = useState("all"),
    [connected, setConnected] = useState(false),
    [connecting, setConnecting] = useState(false);
  const midiCleanup = useRef<(() => void) | null>(null),
    alive = useRef(true);
  const decoder = useRef(new MidiPedalDecoder()),
    heldKeys = useRef(new Set<string>());
  const latest = useRef({ bindings, learning, selectedPort });
  latest.current = { bindings, learning, selectedPort };
  function save(next: PedalBinding[]) {
    setBindings(next);
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ version: 1, bindings: next }),
      );
      setError("");
    } catch {
      setError(
        tr("Pedal changes work now, but could not be saved on this device."),
      );
    }
  }
  const receive = useRef<
    (trigger: PedalTrigger, event?: KeyboardEvent) => boolean
  >(() => false);
  receive.current = (trigger, event) => {
    if (globalSettingsApp(location.pathname)) return false;
    const current = latest.current;
    if (current.learning) {
      save(bindPedal(current.bindings, current.learning, trigger));
      setLast(
        `${triggerLabel(trigger)} → ${pedalActionLabels[current.learning]}`,
      );
      setLearning(null);
      return true;
    }
    const binding = resolvePedalBinding(
      current.bindings,
      trigger,
      event?.target ?? document.activeElement,
    );
    if (!binding) return false;
    const handled = bus.dispatch(binding.action);
    if (handled)
      setLast(
        `${triggerLabel(trigger)} → ${pedalActionLabels[binding.action]}`,
      );
    return handled;
  };
  useEffect(() => {
    alive.current = true;
    const down = (event: KeyboardEvent) => {
      if (
        globalSettingsApp(location.pathname) ||
        event.defaultPrevented ||
        document.visibilityState !== "visible"
      )
        return;
      if (latest.current.learning && event.key === "Escape") {
        setLearning(null);
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      const trigger = keyTrigger(event);
      if (latest.current.learning || !pedalInputBlocked(event.target)) {
        setLastReceived(
          trigger
            ? triggerLabel(trigger)
            : tr("{v0} ({v1})", {
                v0: event.key || tr("Unknown key"),
                v1: event.code || tr("no code"),
              }),
        );
      }
      if (!trigger) return;
      const id =
        event.code ||
        (trigger.type === "key" ? trigger.key : triggerId(trigger));
      if (event.repeat || heldKeys.current.has(id)) {
        if (
          latest.current.learning ||
          (!pedalInputBlocked(event.target) &&
            latest.current.bindings.some(
              (b) => triggerId(b.trigger) === triggerId(trigger),
            ))
        )
          event.preventDefault();
        return;
      }
      heldKeys.current.add(id);
      if (receive.current(trigger, event)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    const up = (event: KeyboardEvent) => {
      const trigger = keyTrigger(event);
      if (trigger)
        heldKeys.current.delete(
          event.code ||
            (trigger.type === "key" ? trigger.key : triggerId(trigger)),
        );
    };
    const reset = () => {
      heldKeys.current.clear();
      decoder.current.clear();
    };
    let focusFrame = 0;
    const refocus = (event: Event) => {
      if (!compatibilityLatest.current) return;
      const target = event.target as Element | null;
      if (
        !target?.closest ||
        target.closest(
          "input,textarea,select,dialog,[role=dialog],[role=menu],[role=menuitem],[contenteditable]",
        )
      )
        return;
      if (!target.closest(".music-reader,.musician-audio")) return;
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(() => {
        if (compatibilityLatest.current) focusCapture();
      });
    };
    document.addEventListener("pointerup", refocus, true);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      alive.current = false;
      cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerup", refocus, true);
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", reset);
      document.removeEventListener("visibilitychange", reset);
      midiCleanup.current?.();
    };
  }, [bus]);
  const native = useRef<ReturnType<typeof listenNativeMidi> | null>(null);
  function midiMessage(id: string, name: string, bytes: ArrayLike<number>) {
    if (
      document.visibilityState !== "visible" ||
      (!native.current && !document.hasFocus())
    )
      return;
    if (
      latest.current.selectedPort !== "all" &&
      latest.current.selectedPort !== id
    )
      return;
    const trigger = decoder.current.receive(
      id,
      name || tr("MIDI pedal"),
      bytes,
    );
    if (trigger) receive.current(trigger);
  }
  function showPorts(inputs: { id: string; name: string }[]) {
    setPorts(inputs);
    setMidiStatus(
      inputs.length
        ? tr("{v0} MIDI input{v1} connected", { v0: inputs.length, v1: "" })
        : tr("Waiting for a MIDI input…"),
    );
  }
  async function enableMidi() {
    const bridge = platform.midi;
    if ((!bridge && !navigator.requestMIDIAccess) || connecting) return;
    setConnecting(true);
    setMidiStatus(tr("Connecting MIDI…"));
    try {
      if (bridge) {
        midiCleanup.current?.();
        const connection = listenNativeMidi(
          bridge,
          window,
          crypto.randomUUID(),
          (ports) => {
            decoder.current.clear();
            showPorts(ports);
          },
          midiMessage,
        );
        native.current = connection;
        midiCleanup.current = () => {
          native.current = null;
          connection.stop();
          decoder.current.clear();
        };
        await connection.start();
        if (alive.current && native.current === connection) setConnected(true);
        return;
      }
      const access = await navigator.requestMIDIAccess({ sysex: false });
      if (!alive.current) return;
      const attached = new Map<
        string,
        { input: MIDIInput; handler: (e: MIDIMessageEvent) => void }
      >();
      const sync = () => {
        const inputs = [...access.inputs.values()].filter(
          (input) => input.state === "connected",
        );
        for (const [id, value] of attached)
          if (!inputs.some((input) => input.id === id)) {
            value.input.removeEventListener("midimessage", value.handler);
            attached.delete(id);
            decoder.current.clear();
          }
        for (const input of inputs)
          if (!attached.has(input.id)) {
            const handler = (event: MIDIMessageEvent) =>
              midiMessage(input.id, input.name ?? "", event.data ?? []);
            input.addEventListener("midimessage", handler);
            attached.set(input.id, { input, handler });
          }
        showPorts(
          inputs.map((input) => ({
            id: input.id,
            name: input.name || tr("MIDI input"),
          })),
        );
      };
      midiCleanup.current?.();
      access.addEventListener("statechange", sync);
      midiCleanup.current = () => {
        access.removeEventListener("statechange", sync);
        for (const { input, handler } of attached.values()) {
          input.removeEventListener("midimessage", handler);
          void input.close().catch(() => {});
        }
        attached.clear();
        decoder.current.clear();
      };
      sync();
      setConnected(true);
    } catch {
      if (bridge) midiCleanup.current?.();
      if (alive.current)
        setMidiStatus(
          tr(
            "MIDI access was denied or could not be opened. You can try again.",
          ),
        );
    } finally {
      if (alive.current) setConnecting(false);
    }
  }
  function disconnectMidi() {
    midiCleanup.current?.();
    midiCleanup.current = null;
    setConnected(false);
    setPorts([]);
    setMidiStatus(tr("MIDI not connected"));
  }
  return {
    bus,
    compatibility,
    focusCapture,
    setCompatibility,
    captureInput,
    captureFocused,
    setCaptureFocused,
    lastReceived,
    learn,
    bindings,
    error,
    learning,
    setLearning,
    last,
    save,
    midiStatus,
    ports,
    selectedPort,
    selectPort: (id: string) => {
      decoder.current.clear();
      setSelectedPort(id);
    },
    connected,
    connecting,
    enableMidi,
    pairMidi: async () => {
      try {
        await native.current?.pair();
      } catch {
        if (alive.current)
          setMidiStatus(tr("Could not open Bluetooth MIDI settings."));
      }
    },
    disconnectMidi,
  };
}
export function ChartControlsProvider({ children }: { children: ReactNode }) {
  const value = useController();
  return (
    <BusContext.Provider value={value.bus}>
      <Context.Provider value={value}>{children}</Context.Provider>
    </BusContext.Provider>
  );
}
export function useChartAction(action: PedalAction, handler: () => void) {
  const bus = useContext(BusContext),
    latest = useRef(handler);
  latest.current = handler;
  useEffect(
    () => bus?.subscribe(action, () => latest.current()),
    [bus, action],
  );
}
/** A real editable field is intentional: affected WebKit devices only dispatch
 * hardware keys while a text input is focused. inputMode suppresses the soft keyboard. */
export function PedalCompatibilityInput() {
  const c = useContext(Context)!;
  if (!c.compatibility) return null;
  return (
    <input
      className="pedal-capture-input"
      ref={c.captureInput}
      data-pedal-capture="true"
      type="text"
      inputMode="none"
      autoComplete="off"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      aria-label={tr("Pedal compatibility input")}
      value=""
      onChange={() => {}}
      onBeforeInput={(e) => e.preventDefault()}
      tabIndex={-1}
      onFocus={() => c.setCaptureFocused(true)}
      onBlur={() => c.setCaptureFocused(false)}
    />
  );
}
export function PedalCompatibilityStatus() {
  const c = useContext(Context)!;
  if (!c.compatibility) return null;
  return (
    <button
      type="button"
      className="pedal-status secondary"
      data-active={c.captureFocused}
      aria-label={tr("Activate pedal input")}
      title={
        c.captureFocused
          ? tr("Pedal input active")
          : tr("Tap to activate pedal input")
      }
      onClick={c.focusCapture}
    >
      <span className="pedal-status-dot" aria-hidden="true" />
      {tr("Pedals")}
    </button>
  );
}
export function PedalControls({ visible = true }: { visible?: boolean }) {
  const c = useContext(Context)!;
  useEffect(() => {
    if (!visible) c.setLearning(null);
    return () => c.setLearning(null);
  }, [visible]);
  const native = !!platform.midi;
  const midiAvailable = native || platform.capabilities.webMidi;
  return (
    <div className="pedal-settings">
      <p className="pedal-help">
        {tr(
          "Pair AirTurn in keyboard mode (Mode 2 on iPad). Up/Down, Left/Right and Page Up/Down turn pages. Use Learn to assign any pedal to an action.",
        )}
      </p>
      <label className="pedal-compatibility-toggle">
        <input
          type="checkbox"
          checked={c.compatibility}
          onChange={(e) => c.setCompatibility(e.target.checked)}
        />
        {tr("Compatibility mode for iPad pedals")}
      </label>
      {c.compatibility && (
        <p className="pedal-help">
          {tr(
            "For pedals that work in Notes but not Safari. Enabling this activates pedal input. If its focus is lost, tap Pedals in the top bar. Learn activates input automatically. Normal text fields and dropdowns still work.",
          )}
        </p>
      )}
      <p className="pedal-last" role="status">
        {tr("Last key received:")} {c.lastReceived || tr("None yet")}
      </p>
      <div className="pedal-midi">
        {midiAvailable ? (
          <button
            type="button"
            className="secondary"
            disabled={c.connecting}
            onClick={() =>
              c.connected ? c.disconnectMidi() : void c.enableMidi()
            }
          >
            {c.connected
              ? tr("Disconnect MIDI")
              : c.connecting
                ? tr("Connecting…")
                : tr("Enable MIDI")}
          </button>
        ) : (
          <p>
            {!window.isSecureContext
              ? tr(
                  "MIDI needs HTTPS and a browser with Web MIDI support. Keyboard pedals work on this connection.",
                )
              : tr(
                  "MIDI is not available in this browser. On iPad, use your pedal’s keyboard mode.",
                )}
          </p>
        )}
        {native && c.connected && (
          <button
            type="button"
            className="secondary"
            onClick={() => void c.pairMidi()}
          >
            {tr("Connect Bluetooth MIDI device")}
          </button>
        )}
        {midiAvailable && <small role="status">{c.midiStatus}</small>}
        {c.connected && (
          <label>
            {tr("MIDI input")}
            <select
              value={c.selectedPort}
              onChange={(e) => c.selectPort(e.target.value)}
            >
              <option value="all">{tr("All inputs")}</option>
              {c.selectedPort !== "all" &&
                !c.ports.some((port) => port.id === c.selectedPort) && (
                  <option value={c.selectedPort}>
                    {tr("Disconnected input")}
                  </option>
                )}
              {c.ports.map((port) => (
                <option value={port.id} key={port.id}>
                  {port.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {c.connected && (
          <p className="pedal-help">
            {tr(
              "Tap Play once to enable browser audio before using MIDI playback controls.",
            )}
          </p>
        )}
      </div>
      {c.learning && (
        <div className="pedal-learning" role="status">
          {tr("Press the pedal for")}{" "}
          {pedalActionLabels[c.learning].toLowerCase()}
          {tr("… (Esc cancels)")}{" "}
          <button className="secondary" onClick={() => c.setLearning(null)}>
            {tr("Cancel")}
          </button>
        </div>
      )}
      <div className="pedal-mappings">
        {pedalActions.map((action) => (
          <div className="pedal-mapping" key={action}>
            <div>
              <strong>{pedalActionLabels[action]}</strong>
              <span>
                {c.bindings
                  .filter((b) => b.action === action)
                  .map((b) => triggerLabel(b.trigger))
                  .join(" · ") || tr("Not assigned")}
              </span>
            </div>
            <button
              className="secondary"
              type="button"
              aria-label={tr("Learn {v0}", { v0: pedalActionLabels[action] })}
              aria-pressed={c.learning === action}
              onClick={() => c.learn(action)}
            >
              {tr("Learn")}
            </button>
            <button
              className="secondary"
              type="button"
              aria-label={tr("Clear {v0}", { v0: pedalActionLabels[action] })}
              onClick={() =>
                c.save(c.bindings.filter((b) => b.action !== action))
              }
            >
              {tr("Clear")}
            </button>
          </div>
        ))}
      </div>
      {c.last && (
        <p className="pedal-last" role="status">
          {c.last}
        </p>
      )}
      {c.error && <p role="alert">{c.error}</p>}
      <button
        className="secondary"
        type="button"
        onClick={() => {
          c.save(defaultPedalBindings);
          c.setLearning(null);
        }}
      >
        {tr("Restore default mappings")}
      </button>
      <p className="pedal-help">
        {tr(
          "Mappings are saved for your account on this browser. MIDI learns Note, CC (value 64 or above), and Program Change messages. Presses act once; releases are ignored.",
        )}
      </p>
    </div>
  );
}
