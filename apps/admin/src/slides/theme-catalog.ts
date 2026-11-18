import type { ThemeCatalog } from "@church/slides-model";
export function mergeThemeCatalog(
  previous: ThemeCatalog | null,
  next: ThemeCatalog,
): ThemeCatalog {
  if (!previous) return next;
  const themes = new Map(previous.themes.map((theme) => [theme.id, theme]));
  for (const theme of next.themes) {
    const old = themes.get(theme.id);
    if (!old || theme.revision >= old.revision) themes.set(theme.id, theme);
  }
  return {
    ...(next.revision >= previous.revision ? next : previous),
    themes: [...themes.values()].sort((a, b) =>
      a.id === next.defaultThemeId
        ? -1
        : b.id === next.defaultThemeId
          ? 1
          : a.name.localeCompare(b.name),
    ),
  };
}
