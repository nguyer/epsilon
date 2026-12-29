import { t as tr, getLanguage } from "../i18n";
import { useEffect, useState } from "react";
export function useClockNow(deadline?: number | null, enabled = true) {
  const [tick, setTick] = useState(() => ({ deadline, now: Date.now() }));
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      clearTimeout(timer);
      const time = Date.now();
      setTick({ deadline, now: time });
      const remaining =
        deadline != null && deadline > time
          ? deadline - time
          : 1000 - (time % 1000);
      timer = setTimeout(update, (remaining % 1000 || 1000) + 3);
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [deadline, enabled]);
  // A new cue must never paint the preceding countdown's last sample.
  return tick.deadline === deadline ? tick.now : Date.now();
}
export function formatClock(now: number) {
  return new Date(now).toLocaleTimeString(getLanguage(), {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}
export function elapsedTime(start: string | null, now: number) {
  const stamp = start ? Date.parse(start) : NaN,
    seconds = Number.isFinite(stamp)
      ? Math.max(0, Math.floor((now - stamp) / 1000))
      : 0;
  const h = Math.floor(seconds / 3600),
    m = Math.floor(seconds / 60) % 60,
    s = seconds % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
export function WallClock() {
  const now = useClockNow();
  return (
    <time
      className="controller-clock"
      aria-label={tr("Current time")}
      dateTime={new Date(now).toISOString()}
    >
      {formatClock(now)}
    </time>
  );
}
