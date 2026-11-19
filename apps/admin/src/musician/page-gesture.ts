export function completesPageSwipe(
  delta: number,
  velocity: number,
  width: number,
  canTurn: boolean,
) {
  if (!canTurn) return false;
  const distance = Math.abs(delta);
  return (
    distance >= Math.min(120, Math.max(40, width * 0.22)) ||
    (distance >= 24 &&
      Math.abs(velocity) > 0.5 &&
      Math.sign(velocity) === Math.sign(delta))
  );
}
