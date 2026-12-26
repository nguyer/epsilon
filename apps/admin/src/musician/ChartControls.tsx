import { appStorage } from "../platform/preferences";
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
  const bus = useMemo(() => new ChartControlBus(), []);
  const [initial] = useState(() => {
    try {
      return {
        bindings: parsePedalSettings(appStorage().getItem(storageKey)),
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
    [learning, setLearning] = useState<PedalAction | null>(null);
  const [midiStatus, setMidiStatus] = useState(tr("Connecting MIDI…")),
    [ports, setPorts] = useState<{ id: string; name: string }[]>([]),
    [selectedPort, setSelectedPort] = useState("all"),
    [connected, setConnected] = useState(false);
  const decoder = useRef(new MidiPedalDecoder()),
    heldKeys = useRef(new Set<string>());
  const latest = useRef({ bindings, learning, selectedPort });
  latest.current = { bindings, learning, selectedPort };
  function save(next: PedalBinding[]) {
    setBindings(next);
    try {
      appStorage().setItem(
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
    if (globalSettingsApp(location.pathname) && !latest.current.learning)
      return false;
    const current = latest.current;
    if (current.learning) {
      save(bindPedal(current.bindings, current.learning, trigger));
      setLearning(null);
      return true;
    }
    const binding = resolvePedalBinding(
      current.bindings,
      trigger,
      event?.target ?? document.activeElement,
    );
    return binding ? bus.dispatch(binding.action) : false;
  };
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (
        (globalSettingsApp(location.pathname) && !latest.current.learning) ||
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
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", reset);
      document.removeEventListener("visibilitychange", reset);
    };
  }, []);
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
  useEffect(() => {
    const bridge = platform.midi;
    if (!bridge && !platform.capabilities.webMidi) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    async function connect() {
      try {
        if (bridge) {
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
          cleanup = () => {
            native.current = null;
            connection.stop();
            decoder.current.clear();
          };
          await connection.start();
          if (!disposed) setConnected(true);
          return;
        }
        const access = await navigator.requestMIDIAccess({ sysex: false });
        if (disposed) return;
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
        access.addEventListener("statechange", sync);
        cleanup = () => {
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
        if (disposed) return;
        cleanup?.();
        cleanup = undefined;
        setMidiStatus(tr("MIDI access was denied or could not be opened."));
      }
    }
    void connect();
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);
  return {
    bus,
    bindings,
    error,
    learning,
    setLearning,
    save,
    midiStatus,
    ports,
    selectedPort,
    selectPort: (id: string) => {
      decoder.current.clear();
      setSelectedPort(id);
    },
    connected,
    pairMidi: async () => {
      try {
        await native.current?.pair();
      } catch {
        setMidiStatus(tr("Could not open Bluetooth MIDI settings."));
      }
    },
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
      {midiAvailable && (
        <div className="pedal-midi">
          {native && c.connected && (
            <button
              type="button"
              className="secondary"
              onClick={() => void c.pairMidi()}
            >
              {tr("Connect Bluetooth MIDI device")}
            </button>
          )}
          <small role="status">{c.midiStatus}</small>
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
        </div>
      )}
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
              onClick={() => c.setLearning(action)}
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
          "Mappings are saved to your account on this device. MIDI learns Note, CC (value 64 or above), and Program Change messages. Presses act once; releases are ignored.",
        )}
      </p>
    </div>
  );
}
