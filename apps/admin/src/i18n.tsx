import { appStorage } from "./platform/preferences";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import {
  translate,
  translateMessage,
  resolveLanguage,
  isLanguage,
  type Language,
} from "@church/i18n";
export { languages, languageNames } from "@church/i18n";
export type { Language } from "@church/i18n";
const storageKey = "epsilon.language";
let language: Language = "en";
try {
  const saved = appStorage().getItem(storageKey);
  if (isLanguage(saved)) language = saved;
} catch {}
const listeners = new Set<() => void>();
export const getLanguage = () => language;
export const useLanguage = () =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, getLanguage);
function setDocumentLanguage() {
  document.documentElement.lang = language;
  const titleKeys: Record<string, string> = {
    plans: "Plans",
    slides: "Slides",
    media: "Media",
    songs: "Songs",
    charts: "Charts",
    people: "People",
    settings: "System settings",
    account: "Settings",
  };
  const title = titleKeys[location.pathname.split("/")[1]];
  document.title = title
    ? translate(language, title) + " · Epsilon"
    : "Epsilon";
}
export function setLanguage(value: unknown, serverDefault: unknown = "en") {
  language = resolveLanguage(value, serverDefault);
  setDocumentLanguage();
  try {
    appStorage().setItem(storageKey, language);
  } catch {}
  listeners.forEach((listener) => listener());
}
export const t = (
  key: string,
  values?: Record<string, string | number | null | undefined>,
) => translate(language, key, values);
export const localizeMessage = (message: string) =>
  translateMessage(language, message);
// Re-render the application when the locale changes, preserving editor and playback state.
export function LanguageBoundary({ children }: { children: () => ReactNode }) {
  const locale = useLanguage();
  const app = location.pathname.split("/")[1];
  useEffect(setDocumentLanguage, [locale, app]);
  return children();
}
