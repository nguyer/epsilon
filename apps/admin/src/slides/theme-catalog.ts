import type { ThemeCatalog } from "@church/slides-model";
export function mergeThemeCatalog(
  previous: ThemeCatalog | null,
  next: ThemeCatalog,
): ThemeCatalog {
  if (!previous || next.revision > previous.revision) return next;
  if (next.revision < previous.revision) return previous;
  const themes = new Map(previous.themes.map((theme) => [theme.id, theme]));
  for (const theme of next.themes) {
    const old = themes.get(theme.id);
    if (!old || theme.revision >= old.revision) themes.set(theme.id, theme);
  }
  return {
    ...next,
    themes: [...themes.values()].sort((a, b) =>
      a.id === next.defaultThemeId
        ? -1
        : b.id === next.defaultThemeId
          ? 1
          : a.name.localeCompare(b.name),
    ),
  };
}
