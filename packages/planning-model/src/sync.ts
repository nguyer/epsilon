// Fingerprints select candidate rows only. The client checks the entire
// reconstructed JSON against the server digest before using any local rows.
function fingerprint(text: string) {
  let n = 2166136261;
  for (let i = 0; i < text.length; i++)
    n = Math.imul(n ^ text.charCodeAt(i), 16777619);
  return (n >>> 0).toString(36);
}
type Part = string | number;
// Split documents at array entries, including nested arrangements, resources
// and service items. Only serialize rows once per level.
function visit(
  value: unknown,
  reuse: (text: string) => boolean,
  write: (part: Part) => void,
) {
  if (Array.isArray(value)) {
    write("[");
    value.forEach((row, i) => {
      if (i) write(",");
      const text = JSON.stringify(row);
      if (text.length < 64 || !reuse(text)) visit(row, reuse, write);
    });
    write("]");
  } else if (value && typeof value === "object") {
    write("{");
    Object.entries(value).forEach(([key, row], i) => {
      write((i ? "," : "") + JSON.stringify(key) + ":");
      visit(row, reuse, write);
    });
    write("}");
  } else write(JSON.stringify(value));
}
export function syncDictionary(value: unknown) {
  const rows = new Map<string, string>();
  if (value != null) {
    const json = JSON.stringify(value);
    if (json.length >= 64) {
      rows.set(fingerprint(json), json);
      visit(
        JSON.parse(json),
        (text) => {
          rows.set(fingerprint(text), text);
          return false;
        },
        () => {},
      );
    }
  }
  // Bound header size even for very large libraries.
  return new Map(
    [...rows].sort((a, b) => b[1].length - a[1].length).slice(0, 700),
  );
}
export function syncParts(json: string, keys: string[]) {
  const index = new Map(keys.map((k, i) => [k, i]));
  const parts: Part[] = [];
  function match(text: string) {
    const pos = index.get(fingerprint(text));
    if (pos === undefined) return false;
    parts.push(pos);
    return true;
  }
  if (!match(json))
    visit(JSON.parse(json), match, (part) => {
      const last = parts.at(-1);
      if (typeof last === "string") parts[parts.length - 1] = last + part;
      else parts.push(part);
    });
  return parts;
}
export function restoreParts(parts: Part[], rows: string[]) {
  return parts
    .map((part) => (typeof part === "string" ? part : rows[part]))
    .join("");
}
