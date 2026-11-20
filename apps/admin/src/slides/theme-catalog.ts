import type { ThemeCatalog, ThemeBinding } from "@church/slides-model";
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

/** Inheritance is internal; the picker always selects a real named theme. */
export function itemThemeId(
  binding: ThemeBinding | undefined,
  catalog: Pick<ThemeCatalog, "defaultThemeId">,
  serviceDefaultThemeId?: string,
) {
  if (!binding) return "custom";
  return (
    (binding.useServiceTypeDefault ? serviceDefaultThemeId : undefined) ??
    binding.themeId ??
    catalog.defaultThemeId
  );
}
export function itemThemeBinding(
  id: string,
  serviceDefaultThemeId?: string,
): ThemeBinding {
  return {
    themeId: id,
    ...(id === serviceDefaultThemeId ? { useServiceTypeDefault: true } : {}),
    overrides: {},
  };
}
