import { changeKey, type Change } from "./service-channel";

import { mergeChart } from "../offline/merge-chart";
export function sameChange(a: Change, b: Change) {
  if (changeKey(a) !== changeKey(b)) return false;
  switch (a.kind) {
    case "lyrics":
      return b.kind === "lyrics" && a.key === b.key && a.chart === b.chart;
    case "order":
      return (
        b.kind === "order" &&
        a.ids.length === b.ids.length &&
        a.ids.every((id, i) => b.ids[i] === id)
      );
    case "song":
      return (
        b.kind === "song" &&
        a.song === b.song &&
        a.arrangement === b.arrangement &&
        a.key === b.key
      );
    case "assignment":
      return b.kind === "assignment" && a.user === b.user;
  }
}
export function reconcile(
  base: Change | undefined,
  current: Change | undefined,
  incoming: Change,
): Change | undefined {
  if (!current || sameChange(current, incoming)) return incoming;
  if (!base || changeKey(base) !== changeKey(incoming)) return;
  if (sameChange(base, current)) return incoming;
  if (sameChange(base, incoming)) return current;
  if (
    base.kind === "lyrics" &&
    current.kind === "lyrics" &&
    incoming.kind === "lyrics"
  ) {
    if (
      current.key !== incoming.key &&
      base.key !== current.key &&
      base.key !== incoming.key
    )
      return;
    const chart = mergeChart(base.chart, current.chart, incoming.chart);
    if (chart !== undefined && chart.length <= 100000)
      return {
        ...incoming,
        chart,
        key: base.key === incoming.key ? current.key : incoming.key,
      };
  }
}
