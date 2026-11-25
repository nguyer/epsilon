import { t as tr } from "../i18n";
import { z } from "zod";
import { chartMark } from "@church/music-model";
export const pageNotes = z
  .object({ version: z.literal(1), marks: z.array(chartMark).max(500) })
  .strict();
export type Mark = z.infer<typeof chartMark>;
export const notesKey = (page: string) =>
  `church.musician.annotations.v1:${page}`;
export function readNotes(
  storage: Pick<Storage, "getItem">,
  page: string,
): Mark[] {
  const value = storage.getItem(notesKey(page));
  return value === null ? [] : pageNotes.parse(JSON.parse(value)).marks;
}
export function writeNotes(
  storage: Pick<Storage, "setItem">,
  page: string,
  marks: Mark[],
) {
  const data = pageNotes.parse({ version: 1, marks });
  storage.setItem(notesKey(page), JSON.stringify(data));
}
// All notes on a page share one storage entry. Batch full-page writes between gestures.
export function annotationSaveQueue<T>(write: (value: T) => void, delay = 350) {
  let pending: T | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gestureActive = false;
  function flush() {
    clearTimeout(timer);
    const next = pending;
    pending = undefined;
    if (next !== undefined) write(next);
  }
  function schedule() {
    clearTimeout(timer);
    if (!gestureActive && pending !== undefined)
      timer = setTimeout(flush, delay);
  }
  return {
    enqueue(marks: T) {
      pending = marks;
      schedule();
    },
    pause() {
      gestureActive = true;
      clearTimeout(timer);
    },
    resume() {
      gestureActive = false;
      schedule();
    },
    flush,
  };
}
export function chartIdentity(text: string) {
  // Stable content identity: changed charts receive fresh annotations.
  let hash = 2166136261;
  for (const char of text)
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16) + ":" + text.length;
}
export const chartPages = (text: string) => {
  const lines = (
    text ||
    tr(
      "No music uploaded for this arrangement. Add a PDF or an editable chart in the music library.",
    )
  ).split(/\r?\n/);
  const pages: string[] = [];
  for (let i = 0; i < lines.length; i += 34)
    pages.push(lines.slice(i, i + 34).join("\n"));
  return pages;
};
