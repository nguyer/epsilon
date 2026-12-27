import { createBrowserId } from "../browser-id";
import { t as tr } from "../i18n";

export type Decision = "local" | "server" | "both";
export type Difference = {
  label: string;
  local: string;
  server: string;
  both?: boolean;
};
export type Review = {
  differences: Difference[];
  apply: (answers: Decision[]) => Promise<void>;
};

export function equal(a: unknown, b: unknown) {
  const canonical = (_: string, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([x], [y]) => x.localeCompare(y)),
        )
      : v;
  return JSON.stringify(a, canonical) === JSON.stringify(b, canonical);
}
export function display(value: unknown): string {
  if (value == null || value === "") return "—";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? tr("Yes") : tr("No");
  return JSON.stringify(value);
}

// Replaying the same three immutable snapshots gives each decision the same index.
export class Merge {
  readonly differences: Difference[] = [];
  constructor(private answers?: Decision[]) {}
  decide(diff: Difference) {
    const i = this.differences.push(diff) - 1;
    if (!this.answers) return "server";
    const answer = this.answers[i];
    if (
      answer === "local" ||
      answer === "server" ||
      (answer === "both" && diff.both)
    )
      return answer;
    throw new Error(tr("Review changes"));
  }
  value<T>(
    label: string,
    base: T,
    local: T,
    server: T,
    describe: (v: T) => string = display,
  ): T {
    if (equal(local, base) || equal(local, server)) return server;
    if (equal(server, base)) return local;
    return this.decide({
      label,
      local: describe(local),
      server: describe(server),
    }) === "local"
      ? local
      : server;
  }
  // Merge independent properties. Treat arrays and compound settings as units.
  fields<T extends object>(
    label: string,
    base: T,
    local: T,
    server: T,
    labels: Partial<Record<keyof T, string>> = {},
  ): T {
    const result = { ...server };
    for (const k of keys(base, local, server)) {
      const name = labels[k] ?? String(k);
      const v = this.value(
        label ? label + " · " + name : name,
        base[k],
        local[k],
        server[k],
      );
      if (v === undefined) delete result[k];
      else result[k] = v;
    }
    return result;
  }
}
function keys<T extends object>(...values: T[]) {
  return [...new Set(values.flatMap((v) => Object.keys(v)))] as (keyof T)[];
}

type Row = { id: string };
type Options<T extends Row, P extends object> = {
  label: string;
  describe: (row: T) => string;
  project: (row: T) => P;
  combine: (row: T, fields: P) => T;
  copy?: (row: T, newId: string) => void;
  format?: (row: T, key: keyof P) => string | undefined;
  canDuplicate?: boolean;
  labels?: Partial<Record<keyof P, string>>;
};
// Compare order only for surviving originals. Anchor each run of insertions
// to its nearest surviving neighbor, preserving both authors' additions.
export function mergeRows<T extends Row, P extends object>(
  merge: Merge,
  base: T[],
  local: T[],
  server: T[],
  options: Options<T, P>,
): T[] {
  const { label, describe, project, combine } = options;
  const index = (list: T[]) => new Map(list.map((row) => [row.id, row]));
  const b = index(base),
    l = index(local),
    s = index(server);
  const common = (list: T[]) =>
    list.map((r) => r.id).filter((id) => b.has(id) && l.has(id) && s.has(id));
  const order = merge.value(
    label + " · " + tr("Order"),
    common(base),
    common(local),
    common(server),
    (ids) => ids.map((id, i) => i + 1 + ". " + describe(b.get(id)!)).join("\n"),
  );
  const ordered = [...order];
  for (const list of [server, local]) {
    let at = ordered.length;
    for (const { id } of list.slice().reverse()) {
      const pos = ordered.indexOf(id);
      if (pos < 0) ordered.splice(at, 0, id);
      else at = pos;
    }
  }
  const rows = new Map<string, T[]>();
  // Stable iteration, independent of the choice of order.
  for (const id of new Set([...b.keys(), ...s.keys(), ...l.keys()])) {
    const original = b.get(id),
      ours = l.get(id),
      theirs = s.get(id);
    const name = () => {
      const title = describe((original ?? theirs ?? ours)!);
      return (
        label + " · " + (title.length > 90 ? title.slice(0, 89) + "…" : title)
      );
    };
    if (!ours || !theirs) {
      const only = ours ?? theirs;
      if (!only) continue;
      if (original) {
        if (equal(project(original), project(only))) continue;
        const answer = merge.decide({
          label: name(),
          local: ours ? describe(ours) : tr("Deleted"),
          server: theirs ? describe(theirs) : tr("Deleted"),
        });
        if (answer === "local" ? !ours : !theirs) continue;
      }
      rows.set(id, [only]);
      continue;
    }
    const a = project(ours),
      c = project(theirs),
      before = original && project(original);
    const left = { ...a },
      right = { ...c };
    const conflicts: (keyof P)[] = [];
    for (const key of keys(a, c, ...(before ? [before] : []))) {
      if (equal(a[key], c[key])) continue;
      if (before && equal(before[key], a[key])) left[key] = c[key];
      else if (before && equal(before[key], c[key])) right[key] = a[key];
      else conflicts.push(key);
    }
    if (!conflicts.length) {
      rows.set(id, [combine(theirs, right)]);
      continue;
    }
    const format = (v: P, row: T) =>
      conflicts
        .map(
          (k) =>
            (options.labels?.[k] ?? String(k)) +
            " · " +
            (options.format?.(row, k) ?? display(v[k])),
        )
        .join("\n");
    const choice = merge.decide({
      label: name(),
      local: format(a, ours),
      server: format(c, theirs),
      both: options.canDuplicate !== false,
    });
    const selected = combine(ours, left),
      other = combine(theirs, right);
    if (choice === "both") {
      const newId = createBrowserId();
      options.copy?.(ours, newId);
      rows.set(id, [other, { ...selected, id: newId }]);
    } else rows.set(id, [choice === "local" ? selected : other]);
  }
  return ordered.flatMap((id) => rows.get(id) ?? []);
}
