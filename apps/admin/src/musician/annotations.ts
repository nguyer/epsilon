import { t as tr } from "../i18n";
import { z } from "zod";
const point = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);
const mark = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("text"),
      at: point,
      text: z.string().min(1).max(300),
      color: z.string().regex(/^#[0-9a-f]{6}$/i),
    })
    .strict(),
  z
    .object({
      kind: z.enum(["pen", "highlight"]),
      points: z.array(point).min(1).max(5000),
      color: z.string().regex(/^#[0-9a-f]{6}$/i),
    })
    .strict(),
]);
export const pageNotes = z
  .object({ version: z.literal(1), marks: z.array(mark).max(500) })
  .strict();
export type Mark = z.infer<typeof mark>;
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
