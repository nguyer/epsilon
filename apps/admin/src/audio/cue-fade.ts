import { padEnvelope } from "./pad-envelope";
export function fadeToSilence(
  gain: AudioParam,
  now: number,
  seconds: number,
  eased = false,
) {
  const level = gain.value;
  const endsAt = now + seconds;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(level, now);
  for (const point of padEnvelope(level, 0, now, seconds, eased).points)
    gain.linearRampToValueAtTime(point.value, point.when);
  return endsAt;
}

export function restoreCueGain(gain: AudioParam, now: number) {
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(1, now);
}

export function afterCueFade(
  context: Pick<BaseAudioContext, "currentTime">,
  endsAt: number,
  finish: () => void,
) {
  // Let the audio graph render silence before pausing or disconnecting it.
  const silentAt = endsAt + 0.02;
  let timer: ReturnType<typeof setTimeout>;
  function check() {
    const remainingMs = (silentAt - context.currentTime) * 1000;
    if (remainingMs > 0) timer = setTimeout(check, Math.max(10, remainingMs));
    else finish();
  }
  timer = setTimeout(
    check,
    Math.max(10, (silentAt - context.currentTime) * 1000),
  );
  return () => clearTimeout(timer);
}
