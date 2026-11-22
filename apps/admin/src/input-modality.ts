export type InputModality = "touch" | "pointer" | "keyboard";
/** Track the most recent input, including iPads with an attached keyboard/mouse. */
export function trackInputModality(
  target: EventTarget,
  update: (value: InputModality) => void,
) {
  update("pointer");
  const pointer = (event: Event) => {
    const type = (event as PointerEvent).pointerType;
    update(type === "touch" || type === "pen" ? "touch" : "pointer");
  };
  const touch = () => update("touch");
  const mouseMove = (event: Event) => {
    if ((event as PointerEvent).pointerType === "mouse") update("pointer");
  };
  const keyboard = (event: Event) => {
    const key = (event as KeyboardEvent).key;
    if (!["Shift", "Control", "Alt", "Meta"].includes(key)) update("keyboard");
  };
  target.addEventListener("pointerdown", pointer, true);
  target.addEventListener("touchstart", touch, {
    capture: true,
    passive: true,
  });
  target.addEventListener("pointermove", mouseMove, true);
  target.addEventListener("keydown", keyboard, true);
  return () => {
    target.removeEventListener("pointerdown", pointer, true);
    target.removeEventListener("touchstart", touch, { capture: true });
    target.removeEventListener("pointermove", mouseMove, true);
    target.removeEventListener("keydown", keyboard, true);
  };
}
