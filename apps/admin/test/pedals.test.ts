import { platform, detectPlatform } from "../src/platform";
import { listenNativeMidi } from "../src/platform/midi";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ChartControlBus,
  MidiPedalDecoder,
  bindPedal,
  defaultPedalBindings,
  keyTrigger,
  parsePedalSettings,
  resolvePedalBinding,
  triggerId,
  type PedalTrigger,
} from "../src/musician/pedals";
const key = (key: string, shiftKey = false) =>
  keyTrigger({ key, shiftKey, ctrlKey: false, altKey: false, metaKey: false })!;
test("AirTurn keyboard defaults turn pages and protect editing and native button activation", () => {
  for (const input of ["ArrowLeft", "ArrowUp", "PageUp"])
    assert.equal(
      resolvePedalBinding(defaultPedalBindings, key(input), null)?.action,
      "previous-page",
    );
  for (const input of ["ArrowRight", "ArrowDown", "PageDown"])
    assert.equal(
      resolvePedalBinding(defaultPedalBindings, key(input), null)?.action,
      "next-page",
    );
  assert.equal(
    resolvePedalBinding(defaultPedalBindings, key(" "), null)?.action,
    "play-pause",
  );
  const editor = {
    closest: (selector: string) => (selector.includes("textarea") ? {} : null),
  } as unknown as EventTarget;
  assert.equal(
    resolvePedalBinding(defaultPedalBindings, key("ArrowDown"), editor),
    undefined,
  );
  const button = {
    closest: (selector: string) =>
      selector === "button,a,[role=button]" ? {} : null,
  } as unknown as EventTarget;
  assert.equal(
    resolvePedalBinding(defaultPedalBindings, key(" "), button),
    undefined,
  );
  assert.equal(
    resolvePedalBinding(defaultPedalBindings, key("ArrowDown"), button)?.action,
    "next-page",
  );
  const learned = bindPedal(defaultPedalBindings, "stop", key(" "));
  assert.equal(resolvePedalBinding(learned, key(" "), button)?.action, "stop");
});
test("learning reassigns conflicting triggers without deleting other actions or MIDI mappings", () => {
  const midi: PedalTrigger = {
    type: "midi",
    input: "pedal",
    inputName: "Foot controller",
    kind: "cc",
    channel: 1,
    number: 64,
  };
  let bindings = bindPedal(defaultPedalBindings, "stop", midi);
  bindings = bindPedal(bindings, "next-song", key("ArrowDown"));
  assert.equal(
    bindings.filter(
      (binding) => triggerId(binding.trigger) === triggerId(key("ArrowDown")),
    ).length,
    1,
  );
  assert.equal(
    resolvePedalBinding(bindings, key("ArrowDown"), null)?.action,
    "next-song",
  );
  assert.equal(resolvePedalBinding(bindings, midi, null)?.action, "stop");
  assert.deepEqual(
    parsePedalSettings(JSON.stringify({ version: 1, bindings })),
    bindings,
  );
  assert.throws(() =>
    parsePedalSettings(JSON.stringify({ version: 2, bindings })),
  );
  assert.throws(() =>
    parsePedalSettings(
      JSON.stringify({
        version: 1,
        bindings: [{ action: "arbitrary", trigger: key("x") }],
      }),
    ),
  );
  assert.throws(() =>
    parsePedalSettings(
      JSON.stringify({
        version: 1,
        bindings: [{ action: "stop", trigger: { ...midi, channel: 17 } }],
      }),
    ),
  );
  assert.equal(
    keyTrigger({
      key: "Escape",
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
    }),
    null,
  );
  assert.equal(triggerId(key("R", true)), triggerId(key("r", true)));
});
test("MIDI CC and note pedals fire only on presses, preserve channel/input identity and accept velocity-zero releases", () => {
  const decoder = new MidiPedalDecoder();
  const cc = decoder.receive("one", "Pedal", [0xb1, 64, 127])!;
  assert.equal(cc.type, "midi");
  assert.equal(cc.type === "midi" && cc.channel, 2);
  assert.equal(decoder.receive("one", "Pedal", [0xb1, 64, 100]), null);
  assert.equal(decoder.receive("one", "Pedal", [0xb1, 64, 0]), null);
  assert.ok(decoder.receive("one", "Pedal", [0xb1, 64, 127]));
  assert.ok(decoder.receive("two", "Other pedal", [0xb1, 64, 127]));
  assert.ok(decoder.receive("one", "Pedal", [0x90, 60, 80]));
  assert.equal(decoder.receive("one", "Pedal", [0x90, 60, 80]), null);
  assert.equal(decoder.receive("one", "Pedal", [0x90, 60, 0]), null);
  assert.ok(decoder.receive("one", "Pedal", [0x90, 60, 80]));
  assert.equal(decoder.receive("one", "Pedal", [0x80, 60, 50]), null);
  assert.ok(decoder.receive("one", "Pedal", [0x90, 60, 80]));
  decoder.clear();
  assert.ok(decoder.receive("one", "Pedal", [0xb1, 64, 127]));
});
test("MIDI program changes debounce duplicates while clock, sysex and malformed messages are ignored", () => {
  const d = new MidiPedalDecoder();
  assert.ok(d.receive("p", "Pedal", [0xc0, 4], 1000));
  assert.equal(d.receive("p", "Pedal", [0xc0, 4], 1010), null);
  assert.ok(d.receive("p", "Pedal", [0xc0, 4], 1200));
  for (const bytes of [
    [0xf8],
    [0xf0, 1, 2],
    [0x90, 60],
    [0x90, 60, 200],
    [0x90, NaN, 20],
    [0xb0, 20, NaN],
    [0xe0, 1, 2],
  ])
    assert.equal(d.receive("p", "Pedal", bytes), null);
});
test("learned keyboard and MIDI pad controls survive reload and dispatch independently of track playback", () => {
  const midi = new MidiPedalDecoder().receive(
    "pedal",
    "Foot controller",
    [0xb0, 64, 127],
  )!;
  const bindings = bindPedal(
    bindPedal(defaultPedalBindings, "toggle-pad", key("p")),
    "toggle-pad",
    midi,
  );
  const saved = parsePedalSettings(JSON.stringify({ version: 1, bindings }));
  const bus = new ChartControlBus();
  let toggles = 0;
  bus.subscribe("toggle-pad", () => toggles++);
  for (const trigger of [key("p"), midi]) {
    const binding = resolvePedalBinding(saved, trigger, null);
    assert.ok(binding);
    assert.equal(bus.dispatch(binding.action), true);
  }
  assert.equal(toggles, 2);
  assert.equal(
    resolvePedalBinding(saved, key(" "), null)?.action,
    "play-pause",
  );
});
test("control subscriptions dispatch synchronously once and clean up when Charts/player unmounts", () => {
  const bus = new ChartControlBus();
  let pages = 0,
    stops = 0;
  const remove = bus.subscribe("next-page", () => pages++),
    stop = bus.subscribe("stop", () => stops++);
  assert.equal(bus.dispatch("next-page"), true);
  assert.equal(pages, 1);
  bus.dispatch("stop");
  assert.equal(stops, 1);
  remove();
  assert.equal(bus.dispatch("next-page"), false);
  assert.equal(pages, 1);
  stop();
  assert.equal(bus.dispatch("stop"), false);
});

test("Native MIDI sessions track hot-plugged pedals and discard stale messages", async () => {
  assert.equal(platform.midi, undefined);
  const actions: string[] = [];
  const events = new EventTarget();
  const decoder = new MidiPedalDecoder();
  const presses: PedalTrigger[] = [];
  const listener = listenNativeMidi(
    {
      async postMessage({ action, session }) {
        assert.equal(session, "current");
        actions.push(action);
      },
    },
    events,
    "current",
    () => decoder.clear(),
    (id, name, bytes) => {
      const trigger = decoder.receive(id, name, bytes);
      if (trigger) presses.push(trigger);
    },
  );
  const emit = (data: object) =>
    events.dispatchEvent(
      new CustomEvent("epsilon-midi-v1", {
        detail: { session: "current", ...data },
      }),
    );
  const port = { id: "coremidi:42", name: "Chocolate Plus" };
  const down = { id: port.id, bytes: [0xb1, 20, 127] };
  await listener.start();
  await listener.pair();
  emit(down);
  emit({ ports: [port] });
  emit({ ...down, session: "previous" });
  emit({ ...down, bytes: [0xb1, 20, 256] });
  assert.equal(presses.length, 0);
  emit(down);
  emit(down);
  emit({ ports: [] });
  emit(down);
  assert.equal(presses.length, 1);
  emit({ ports: [port] });
  emit(down);
  listener.stop();
  emit({ ...down, bytes: [0x90, 40, 100] });
  assert.deepEqual(
    presses,
    [0, 1].map(() => ({
      type: "midi",
      input: port.id,
      inputName: port.name,
      kind: "cc",
      channel: 2,
      number: 20,
    })),
  );
  assert.deepEqual(actions, ["start", "pair", "stop"]);
});

test("Android and iPad negotiate the same MIDI contract in the main frame", async () => {
  const port = Object.assign(new EventTarget(), {
    postMessage(message: string) {
      const { id, action } = JSON.parse(message);
      port.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({
            reply: id,
            error: action === "pair" ? "Denied" : undefined,
          }),
        }),
      );
    },
  });
  const page = Object.assign(new EventTarget(), {
    epsilonMidiV1: port,
    navigator: {},
  });
  const host = page as unknown as Window;
  assert.equal(detectPlatform(host).midi, undefined);
  Object.assign(page, { top: page });
  const android = detectPlatform(host);
  assert.equal(android.host, "android");
  let ports: string[] = [];
  const session = listenNativeMidi(
    android.midi!,
    page,
    "a",
    (list) => (ports = list.map((p) => p.name)),
    () => {},
  );
  await session.start();
  port.dispatchEvent(
    new MessageEvent("message", {
      data: JSON.stringify({
        session: "a",
        ports: [{ id: "abc", name: "Pedal" }],
      }),
    }),
  );
  assert.deepEqual(ports, ["Pedal"]);
  await assert.rejects(session.pair(), /Denied/);
  session.stop();
  const ios = { postMessage: async () => true };
  Object.assign(page, { webkit: { messageHandlers: { epsilonMidiV1: ios } } });
  assert.equal(detectPlatform(host).midi, ios);
});
