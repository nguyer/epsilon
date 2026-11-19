/** Keep the last-page request symbolic until the actual viewport has been laid out. */
export function readerPage(requested: number, count: number) {
  const last = Math.max(0, count - 1);
  return requested < 0 ? last : Math.max(0, Math.min(requested, last));
}
