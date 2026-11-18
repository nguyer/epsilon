export function numericDraft(
  value: string,
  min: number,
  max: number,
  precision = 0,
) {
  if (!value.trim() || /[.eE+-]$/.test(value.trim())) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) return null;
  if (precision === 0 && !Number.isInteger(number)) return null;
  return Number(number.toFixed(precision));
}
export function commitNumericDraft(
  value: string,
  current: number,
  min: number,
  max: number,
  precision = 0,
) {
  if (!value.trim() || !Number.isFinite(Number(value))) return current;
  return Number(Math.max(min, Math.min(max, Number(value))).toFixed(precision));
}
