import type { MidiBridge } from "./index";
type Port = { id: string; name: string };
export function listenNativeMidi(
  bridge: MidiBridge,
  events: EventTarget,
  session: string,
  update: (ports: Port[]) => void,
  receive: (id: string, name: string, bytes: number[]) => void,
) {
  let ports = new Map<string, string>();
  const listener = (event: Event) => {
    const data = (event as CustomEvent).detail;
    if (data?.session !== session) return;
    if (Array.isArray(data.ports)) {
      const list: Port[] = data.ports.filter(
        (p: Port) => typeof p?.id === "string" && typeof p.name === "string",
      );
      ports = new Map(list.map((p) => [p.id, p.name]));
      update(list);
    } else if (
      ports.has(data.id) &&
      Array.isArray(data.bytes) &&
      (data.bytes.length === 2 || data.bytes.length === 3) &&
      data.bytes.every((b: number) => Number.isInteger(b) && b >= 0 && b <= 255)
    ) {
      receive(data.id, ports.get(data.id)!, data.bytes);
    }
  };
  events.addEventListener("epsilon-midi-v1", listener);
  const command = (action: "start" | "stop" | "pair") =>
    bridge.postMessage({ action, session });
  return {
    start: () => command("start"),
    pair: () => command("pair"),
    stop() {
      events.removeEventListener("epsilon-midi-v1", listener);
      void command("stop").catch(() => {});
    },
  };
}
