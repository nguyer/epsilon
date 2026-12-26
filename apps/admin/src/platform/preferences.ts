import {
  exclusive,
  fileKey,
  listFiles,
  nativeFiles,
  readJSON,
  removeFile,
  writeJSON,
} from "./files";

const values = new Map<string, string>();
const writes = new Set<Promise<void>>();
const identity = "epsilon.offline.account.v1";
const pendingLogout = "epsilon.offline.logoutPending";
const identityKeys = [identity, pendingLogout];
const fileFor = (key: string) =>
  identityKeys.includes(key) ? Promise.resolve("identity") : fileKey(key);
type Entry = [string, string];
export async function loadPreferences() {
  if (!nativeFiles) return;
  values.clear();
  for (const key of await listFiles("prefs")) {
    const entries = await readJSON<Entry[]>("prefs", key);
    for (const [name, value] of entries ?? []) values.set(name, value);
  }
}
function save(key: string) {
  const names = identityKeys.includes(key) ? identityKeys : [key];
  const entries = names
    .filter((n) => values.has(n))
    .map((n) => [n, values.get(n)]);
  const pending = exclusive("prefs", async () => {
    const file = await fileFor(key);
    if (entries.length) await writeJSON("prefs", file, entries);
    else await removeFile("prefs", file);
  });
  writes.add(pending);
  void pending
    .catch(() => console.error("Native preference write failed"))
    .finally(() => writes.delete(pending));
}
export async function flushPreferences() {
  await Promise.all([...writes]);
}
const preferences = {
  getItem(key: string) {
    return values.get(key) ?? null;
  },
  setItem(key: string, value: string) {
    if (values.get(key) === value) return;
    values.set(key, value);
    save(key);
  },
  removeItem(key: string) {
    if (values.delete(key)) save(key);
  },
};
export function appStorage() {
  return nativeFiles ? preferences : globalThis.localStorage;
}
