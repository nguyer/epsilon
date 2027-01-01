import { translate, type Language } from "@church/i18n";
import { getLanguage } from "../i18n";

// Localize only musical terms, leaving the shared deck and timing keys intact.
const sections = new Map(
  [
    "Lyrics",
    "Verse",
    "Chorus",
    "Bridge",
    "Pre-chorus",
    "Post-chorus",
    "Intro",
    "Outro",
    "Ending",
    "Interlude",
    "Refrain",
    "Instrumental",
    "Solo",
    "Tag",
  ].map((name) => [name.toLowerCase().replaceAll("-", ""), name]),
);

export function sectionLabel(
  section: string,
  language: Language = getLanguage(),
) {
  const label = section.trim();
  const match = /^(.+?)(\s+(?:\d+|[ivx]+))?$/i.exec(label);
  const key =
    match && sections.get(match[1].toLowerCase().replace(/[- ]/g, ""));
  if (key) return translate(language, key) + (match?.[2] ?? "");
  return label.charAt(0).toLocaleUpperCase(language) + label.slice(1);
}
