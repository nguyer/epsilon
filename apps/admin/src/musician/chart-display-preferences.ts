import { useEffect, useState } from "react";
import { api } from "../api";
import { useBrowserBoolean } from "../browser-setting";

type DisplayPreferences = { showAlbumArt: boolean };
const path = "/chart-preferences/display";

export function useChartDisplayPreferences(userId: string, offline: boolean) {
  const [showAlbumArt, setShowAlbumArt] = useBrowserBoolean(
    "epsilon.charts.show-album-art:" + userId,
    true,
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void api<DisplayPreferences>(
      path,
      "GET",
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
    )
      .then(({ showAlbumArt }) => {
        if (!controller.signal.aborted) setShowAlbumArt(showAlbumArt);
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [offline, setShowAlbumArt]);

  async function change(showAlbumArt: boolean) {
    if (offline || loading || saving) return;
    setSaving(true);
    setError("");
    try {
      const saved = await api<DisplayPreferences>(
        path,
        "PATCH",
        { showAlbumArt },
        AbortSignal.timeout(5000),
      );
      setShowAlbumArt(saved.showAlbumArt);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return {
    showAlbumArt,
    change,
    disabled: offline || loading || saving,
    error,
  };
}
