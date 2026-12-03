export type PadEnvelope = {
  from: number;
  at: number;
  points: { when: number; value: number }[];
};

export function padEnvelope(
  from: number,
  to: number,
  at: number,
  seconds: number,
  eased: boolean,
): PadEnvelope {
  const steps = eased && seconds > 0 ? 128 : 1;
  const easedRelease = eased && to < from;
  return {
    from: seconds ? from : to,
    at,
    points: Array.from({ length: steps }, (_, index) => {
      const fraction = (index + 1) / steps;
      const progress = eased
        ? fraction * fraction * (3 - 2 * fraction)
        : fraction;
      // Leave more of the release for the quieter end of the gain range.
      const remaining = easedRelease ? (1 - progress) ** 2 : 1 - progress;
      return {
        when: at + seconds * fraction,
        value: to + (from - to) * remaining,
      };
    }),
  };
}

export function padEnvelopeValue(envelope: PadEnvelope, at: number) {
  let before = { when: envelope.at, value: envelope.from };
  if (at <= before.when) return before.value;
  for (const point of envelope.points) {
    if (at <= point.when) {
      const fraction = (at - before.when) / (point.when - before.when);
      return before.value + fraction * (point.value - before.value);
    }
    before = point;
  }
  return before.value;
}
