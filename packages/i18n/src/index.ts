import en from "./en.json";
import es from "./es.json";
export const languages = ["en", "es"] as const;
export type Language = (typeof languages)[number];
export const languageNames: Record<Language, string> = {
  en: "English",
  es: "Español",
};
export function isLanguage(value: unknown): value is Language {
  return value === "en" || value === "es";
}
export function resolveLanguage(
  preference: unknown,
  serverDefault: unknown,
): Language {
  return isLanguage(preference)
    ? preference
    : isLanguage(serverDefault)
      ? serverDefault
      : "en";
}
export function translate(
  language: Language,
  key: string,
  values: Record<string, string | number | null | undefined> = {},
): string {
  const catalog: Record<string, string> = language === "es" ? es : en;
  const fallback: Record<string, string> = en;
  const text = Object.hasOwn(catalog, key)
    ? catalog[key]
    : Object.hasOwn(fallback, key)
      ? fallback[key]
      : key;
  return text.replace(/\{(\w+)\}/g, (token, name) =>
    Object.hasOwn(values, name) ? String(values[name] ?? "") : token,
  );
}
// Only translate known application messages. User-authored names and song content never pass here.
export function translateMessage(language: Language, message: string): string {
  if (language === "en") return message;
  const catalog: Record<string, string> = es;
  if (Object.hasOwn(catalog, message)) return catalog[message];
  for (const key of Object.keys(catalog)) {
    if (
      !/\{\w+\}/.test(key) ||
      !/[A-Za-z]{2}/.test(key.replace(/\{\w+\}/g, ""))
    )
      continue;
    const names: string[] = [];
    const pattern = key
      .split(/(\{\w+\})/)
      .map((part) => {
        if (/^\{\w+\}$/.test(part)) {
          names.push(part.slice(1, -1));
          return "(.*?)";
        }
        return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      })
      .join("");
    const match = new RegExp("^" + pattern + "$", "s").exec(message);
    if (match)
      return translate(
        language,
        key,
        Object.fromEntries(names.map((name, i) => [name, match[i + 1]])),
      );
  }
  return message;
}
