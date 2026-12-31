import { useEffect, useMemo, useState } from "react";
import type { Arrangement } from "@church/music-model";
import { t as tr } from "./i18n";
import { mixPeaks } from "./audio/waveform";

export function TimingWaveform({
  arrangement,
  gains,
  duration,
}: {
  arrangement: Arrangement;
  gains: Record<string, number>;
  duration: number;
}) {
  const [peaks, setPeaks] = useState<Record<string, Uint8Array | null>>({});
  const ids = arrangement.resources.map((f) => f.id).join(",");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const queue = ids.split(",");
    async function worker() {
      while (queue.length && !signal.aborted) {
        const id = queue.shift()!;
        let data: Uint8Array | null = null;
        try {
          for (let attempt = 0; attempt < 6 && !signal.aborted; attempt++) {
            const res = await fetch(
              "/api/arrangements/" + arrangement.id + "/waveform/" + id,
              { signal },
            );
            if (res.status === 503) {
              await new Promise((resolve) => setTimeout(resolve, 1000));
              continue;
            }
            if (res.ok) data = new Uint8Array(await res.arrayBuffer());
            break;
          }
        } catch {
          /* Keep playback available even when a stem has no preview. */
        }
        if (!signal.aborted) setPeaks((old) => ({ ...old, [id]: data }));
      }
    }
    void worker();
    void worker();
    return () => controller.abort();
  }, [ids, arrangement.id]);
  const path = useMemo(() => {
    const mixed = mixPeaks(peaks, gains, Math.ceil(duration / 20));
    const columns = Math.min(24000, mixed.length);
    const paths = [];
    for (let i = 0; i < columns; i++) {
      let height = 0;
      for (
        let j = Math.floor((i * mixed.length) / columns);
        j < Math.floor(((i + 1) * mixed.length) / columns);
        j++
      )
        height = Math.max(height, mixed[j]);
      const h = Math.round(39 * Math.sqrt(height));
      if (h) paths.push("M" + i + " " + (40 - h) + "v" + 2 * h);
    }
    return { columns, d: paths.join("") };
  }, [peaks, gains, duration]);
  const active = arrangement.resources.filter((f) => (gains[f.id] ?? 1) > 0);
  return (
    <>
      <svg
        viewBox={"0 0 " + path.columns + " 80"}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d={path.d}
          stroke="currentColor"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {active.some((f) => peaks[f.id] === undefined) ? (
        <small>{tr("Loading waveform…")}</small>
      ) : active.some((f) => peaks[f.id] === null) ? (
        <small>{tr("Waveform unavailable")}</small>
      ) : null}
    </>
  );
}
