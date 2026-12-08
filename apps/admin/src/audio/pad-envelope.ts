export type PadEnvelope = {
  from: number;
  at: number;
  points: { when: number; value: number }[];
};

const curveSteps = 128;

function remainingGain(fraction: number, eased: boolean, release: boolean) {
  const progress = eased ? fraction * fraction * (3 - 2 * fraction) : fraction;
  // Leave more of an eased release for the quieter end of the gain range.
  return eased && release ? (1 - progress) ** 2 : 1 - progress;
}

function gainEnvelope(
  at: number,
  seconds: number,
  steps: number,
  gain: (fraction: number) => number,
): PadEnvelope {
  return {
    from: gain(seconds ? 0 : 1),
    at,
    points: Array.from({ length: steps }, (_, index) => {
      const fraction = (index + 1) / steps;
      return { when: at + seconds * fraction, value: gain(fraction) };
    }),
  };
}

export function padEnvelope(
  from: number,
  to: number,
  at: number,
  seconds: number,
  eased: boolean,
): PadEnvelope {
  return gainEnvelope(
    at,
    seconds,
    eased && seconds > 0 ? curveSteps : 1,
    (fraction) => to + (from - to) * remainingGain(fraction, eased, to < from),
  );
}

export function padCrossfadeIn(at: number, seconds: number, eased: boolean) {
  return gainEnvelope(at, seconds, seconds > 0 ? curveSteps : 1, (fraction) => {
    const outgoing = remainingGain(fraction, eased, true);
    return Math.sqrt(1 - outgoing ** 2);
  });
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
