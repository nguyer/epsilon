// A shared cue is in the future. MFPlay's Play() starts the pipeline,
// not the media clock. Keep separate, process-local estimates for audible
// and muted starts. Never modify an already scheduled or playing movie.
function startupTiming() {
  const estimates = new Map([
    [true, 38],
    [false, 52],
  ]);
  return (muted, shared) => {
    const lead = shared ? estimates.get(muted) : 0;
    const offsets = [];
    return {
      lead,
      observe(position, elapsed, actualLead) {
        if (
          !shared ||
          offsets.length >= 3 ||
          elapsed < 200 ||
          elapsed > 1400 ||
          ![position, elapsed, actualLead].every(Number.isFinite) ||
          Math.abs(actualLead - lead) > 5
        )
          return;
        offsets.push(position - elapsed);
        if (offsets.length !== 3) return;
        offsets.sort((a, b) => a - b);
        if (offsets[2] - offsets[0] > 8) return;
        const startup = actualLead - offsets[1];
        if (startup < 0 || startup > 100) return;
        const old = estimates.get(muted);
        estimates.set(
          muted,
          Math.round(old + Math.max(-10, Math.min(10, (startup - old) * 0.4))),
        );
      },
    };
  };
}
module.exports = { startupTiming };
