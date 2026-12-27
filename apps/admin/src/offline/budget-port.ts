import { t as tr } from "../i18n";
export function spaceError() {
  return tr(
    "Not enough offline storage. Free space or increase the limit in Settings → Storage.",
  );
}
// Workers request permission before buffering a response. Keep cleanup on
// the main thread where account preferences and pending edits are available.
export function budgetClient(port: MessagePort) {
  let id = 0;
  const pending = new Map<number, (ok: boolean) => void>();
  port.onmessage = ({ data }) => {
    pending.get(data.id)?.(data.ok);
    pending.delete(data.id);
  };
  return (bytes: number) =>
    new Promise<boolean>((resolve) => {
      pending.set(++id, resolve);
      port.postMessage({ id, bytes });
    });
}
