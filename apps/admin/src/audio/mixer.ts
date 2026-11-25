import { t as tr, getLanguage } from "../i18n";
import {
  decibelsToGain,
  maxMixerGain,
  stemPartLabels,
  type Resource,
} from "@church/music-model";
export const minFaderDb = -60;
export const maxFaderDb = 6;
export const gainToDb = (gain: number) =>
  gain > 0 ? 20 * Math.log10(gain) : -Infinity;
export function faderToGain(position: number) {
  const value = Math.max(0, Math.min(1, position));
  if (value === 0) return 0;
  return decibelsToGain(
    value <= 0.8
      ? minFaderDb * (1 - value / 0.8)
      : (maxFaderDb * (value - 0.8)) / 0.2,
  );
}
export function gainToFader(gain: number) {
  if (gain <= 0) return 0;
  const db = gainToDb(Math.min(gain, maxMixerGain));
  return db <= 0
    ? Math.max(0.0001, 0.8 * (1 - db / minFaderDb))
    : 0.8 + (0.2 * db) / maxFaderDb;
}
export const gainLabel = (gain: number) =>
  gain === 0
    ? "−∞ dB"
    : `${gain > 1 ? "+" : ""}${gainToDb(gain).toFixed(1)} dB`;
const shortNames: Record<string, string> = {
  "acoustic-guitar": "AG",
  "electric-guitar": "EG",
  "background-vocals": "BGVS",
};
export function orderedMixerChannels(stems: Resource[]) {
  const rank = (stem: Resource) =>
    stem.part === "click"
      ? 0
      : stem.part === "guide"
        ? 1
        : stem.part === "reference"
          ? 3
          : 2;
  const label = (stem: Resource) =>
    stem.part
      ? tr(stemPartLabels[stem.part])
      : stem.name.replace(/\.[^.]+$/, "") || stem.name;
  return [...stems]
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        label(a).localeCompare(label(b), getLanguage(), { numeric: true }) ||
        a.name.localeCompare(b.name, getLanguage(), { numeric: true }) ||
        a.id.localeCompare(b.id),
    )
    .map((stem, _, sorted) => {
      const name = stem.part
        ? tr(shortNames[stem.part] ?? stemPartLabels[stem.part])
        : label(stem);
      const siblings = sorted.filter((other) => other.part === stem.part);
      return {
        stem,
        name:
          stem.part && siblings.length > 1
            ? `${name} ${siblings.findIndex((other) => other.id === stem.id) + 1}`
            : name,
      };
    });
}
