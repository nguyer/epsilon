export type InputModality = "touch" | "pointer" | "keyboard";

export function isPenHover(
  event: Pick<PointerEvent, "type" | "pointerType" | "buttons" | "pressure">,
) {
  // A non-hovering pen can still send pointerenter immediately before contact.
  return (
    event.type === "pointermove" &&
    event.pointerType === "pen" &&
    event.buttons === 0 &&
    event.pressure === 0
  );
}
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
  const pointerMove = (event: Event) => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType === "mouse" || isPenHover(pointer))
      update("pointer");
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
  target.addEventListener("pointermove", pointerMove, true);
  target.addEventListener("keydown", keyboard, true);
  return () => {
    target.removeEventListener("pointerdown", pointer, true);
    target.removeEventListener("touchstart", touch, { capture: true });
    target.removeEventListener("pointermove", pointerMove, true);
    target.removeEventListener("keydown", keyboard, true);
  };
}
