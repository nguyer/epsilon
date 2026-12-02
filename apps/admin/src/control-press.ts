const pressable =
  "button, a[href], summary, select, option, label, input:not([type=hidden]), textarea, [role=button], [role=option], [role=menuitem]";

export function trackControlPress(document: Document) {
  let press: {
    element: Element;
    id: number;
    x: number;
    y: number;
    started: number;
  } | null = null;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;

  function clear() {
    clearTimeout(releaseTimer);
    press?.element.removeAttribute("data-control-pressed");
    press = null;
  }

  function down(event: PointerEvent) {
    clear();
    if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
    const element =
      event.target instanceof Element && event.target.closest(pressable);
    if (
      !element ||
      element.matches(
        ":disabled, [aria-disabled=true], summary, [data-no-press-feedback]",
      )
    )
      return;
    const control =
      element instanceof HTMLLabelElement ? element.control : null;
    if (control?.matches(":disabled, [aria-disabled=true]")) return;
    press = {
      element,
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      started: performance.now(),
    };
    element.setAttribute("data-control-pressed", "");
  }

  function move(event: PointerEvent) {
    if (
      press?.id === event.pointerId &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10
    )
      clear();
  }

  function up(event: PointerEvent) {
    if (press?.id !== event.pointerId) return;
    // Even a quick tap should remain visible for a few frames.
    const remaining = 100 - (performance.now() - press.started);
    if (remaining > 0) releaseTimer = setTimeout(clear, remaining);
    else clear();
  }

  function cancel(event: PointerEvent) {
    if (press?.id === event.pointerId) clear();
  }

  const capture = { capture: true, passive: true };
  document.addEventListener("pointerdown", down, capture);
  document.addEventListener("pointermove", move, capture);
  document.addEventListener("pointerup", up, capture);
  document.addEventListener("pointercancel", cancel, capture);
  document.defaultView?.addEventListener("blur", clear);
  return () => {
    document.removeEventListener("pointerdown", down, capture);
    document.removeEventListener("pointermove", move, capture);
    document.removeEventListener("pointerup", up, capture);
    document.removeEventListener("pointercancel", cancel, capture);
    document.defaultView?.removeEventListener("blur", clear);
    clear();
  };
}
