type ShortcutEvent = {
  key: string;
  repeat?: boolean;
  defaultPrevented?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target: EventTarget | null;
};
export function chartsShortcut(
  event: ShortcutEvent,
): "previous" | "next" | "play-pause" | null {
  if (
    event.repeat ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  )
    return null;
  const target = event.target as {
    closest?: (selector: string) => unknown;
    isContentEditable?: boolean;
  } | null;
  if (
    target?.isContentEditable ||
    target?.closest?.(
      "input,textarea,select,dialog,[role=textbox],[role=slider],[contenteditable]",
    )
  )
    return null;
  if (
    (event.key === " " || event.key === "Spacebar") &&
    target?.closest?.("button,a,[role=button]")
  )
    return null;
  return event.key === "ArrowLeft"
    ? "previous"
    : event.key === "ArrowRight"
      ? "next"
      : event.key === " " || event.key === "Spacebar"
        ? "play-pause"
        : null;
}
