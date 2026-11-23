import { t as tr, getLanguage } from "../i18n";
import { useEffect, useState } from "react";
export function useClockNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return now;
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
