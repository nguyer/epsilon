import { appStorage } from "./platform/preferences";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { readBooleanSetting } from "./browser-setting";
import {
  accountAppearancePreferences,
  type AccountAppearancePreferences,
  chartDisplayPreferences,
  type ChartDisplayPreferences,
} from "@church/music-model";

import {
  slidesDisplayPreferences,
  type SlidesDisplayPreferences,
} from "@church/slides-model";

type DisplayConfiguration<T> = {
  path: string;
  cachePrefix: string;
  schema: { parse: (value: unknown) => T };
  defaults: (userId: string) => T;
};

function legacyShowAlbumArt(userId: string) {
  try {
    return readBooleanSetting(
      appStorage(),
      "epsilon.charts.show-album-art:" + userId,
      true,
    );
  } catch {
    return true;
  }
}

const account: DisplayConfiguration<AccountAppearancePreferences> = {
  path: "/auth/appearance",
  cachePrefix: "epsilon.account.appearance:",
  schema: accountAppearancePreferences,
  defaults: () => ({ theme: "system", accentColor: null }),
};
export function useAccountDisplayPreferences(userId: string, offline: boolean) {
  return useDisplayPreferences(userId, offline, account);
}

const charts: DisplayConfiguration<ChartDisplayPreferences> = {
  path: "/chart-preferences/display",
  cachePrefix: "epsilon.charts.display:",
  schema: chartDisplayPreferences,
  defaults: (userId) => ({
    showAlbumArt: legacyShowAlbumArt(userId),
    accentColor: null,
    chordsUseAccentColor: true,
  }),
};
const slides: DisplayConfiguration<SlidesDisplayPreferences> = {
  path: "/slides/preferences/display",
  cachePrefix: "epsilon.slides.display:",
  schema: slidesDisplayPreferences,
  defaults: () => ({ accentColor: null }),
};

export function useChartDisplayPreferences(userId: string, offline: boolean) {
  return useDisplayPreferences(userId, offline, charts);
}

export function useSlidesDisplayPreferences(userId: string, offline: boolean) {
  return useDisplayPreferences(userId, offline, slides);
}

function useDisplayPreferences<T>(
  userId: string,
  offline: boolean,
  configuration: DisplayConfiguration<T>,
) {
  const { path, cachePrefix, schema, defaults } = configuration;
  const key = cachePrefix + userId;
  const readCached = useCallback(() => {
    try {
      return schema.parse(JSON.parse(appStorage().getItem(key) ?? "null"));
    } catch {
      return defaults(userId);
    }
  }, [defaults, key, schema, userId]);
  const [entry, setEntry] = useState(() => ({
    key,
    preferences: readCached(),
  }));
  const preferences = entry.key === key ? entry.preferences : readCached();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const update = useCallback(
    (saved: T) => {
      setEntry({ key, preferences: saved });
      try {
        appStorage().setItem(key, JSON.stringify(saved));
      } catch {}
    },
    [key],
  );

  useEffect(() => {
    setEntry({ key, preferences: readCached() });
    if (offline) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void api<unknown>(
      path,
      "GET",
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
    )
      .then((saved) => {
        if (!controller.signal.aborted) update(schema.parse(saved));
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [key, offline, path, readCached, schema, update]);

  async function change(patch: Partial<T>) {
    if (offline || loading || saving) return false;
    setSaving(true);
    setError("");
    try {
      const saved = await api<unknown>(
        path,
        "PATCH",
        patch,
        AbortSignal.timeout(5000),
      );
      update(schema.parse(saved));
      return true;
    } catch (error) {
      setError((error as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  }

  return {
    ...preferences,
    change,
    disabled: offline || loading || saving || entry.key !== key,
    error,
  };
}
