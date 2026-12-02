export type InputModality = "touch" | "pointer" | "keyboard";

export function isPenHover(
  event: Pick<PointerEvent, "type" | "pointerType" | "buttons" | "pressure">,
  inContact = false,
) {
  return (
    event.type === "pointermove" &&
    event.pointerType === "pen" &&
    event.buttons === 0 &&
    !inContact
  );
}

type MouseCapabilities = MouseEvent & {
  sourceCapabilities?: { firesTouchEvents: boolean } | null;
};

export function isTouchMouseEvent(event: MouseEvent) {
  return (
    (event as MouseCapabilities).sourceCapabilities?.firesTouchEvents === true
  );
}

/** Keep touch, keyboard focus, and pointer hover distinct on mixed-input devices. */
export function trackInputModality(
  target: EventTarget,
  update: (value: InputModality) => void,
) {
  let modality: InputModality = "pointer";
  let hoverPointer: number | "mouse" | null = null;
  let hoverTarget: EventTarget | null = null;
  let hoverPath = new Set<Element>();
  const penContacts = new Set<number>();
  update(modality);

  function setModality(value: InputModality) {
    if (value === modality) return;
    modality = value;
    update(value);
  }

  function setHoverPath(event?: Event) {
    const next = event?.target ?? null;
    if (hoverTarget === next) return;
    hoverTarget = next;

    // On some touch browsers pointer movement does not update CSS :hover.
    const path = new Set(
      event
        ?.composedPath()
        .filter(
          (node): node is Element =>
            typeof Element !== "undefined" && node instanceof Element,
        ),
    );
    for (const element of hoverPath) {
      if (!path.has(element)) element.removeAttribute("data-pointer-hover");
    }
    for (const element of path) {
      if (!hoverPath.has(element))
        element.setAttribute("data-pointer-hover", "");
    }
    hoverPath = path;
  }

  function clearHover() {
    hoverPointer = null;
    setHoverPath();
  }

  function hover(event: Event, pointer: number | "mouse") {
    hoverPointer = pointer;
    setModality("pointer");
    setHoverPath(event);
  }

  const pointerDown = (event: PointerEvent) => {
    clearHover();
    if (event.pointerType === "pen") penContacts.add(event.pointerId);
    setModality(
      event.pointerType === "touch" || event.pointerType === "pen"
        ? "touch"
        : "pointer",
    );
  };
  const pointerUp = (event: PointerEvent) => {
    if (event.pointerType === "pen") penContacts.delete(event.pointerId);
  };
  const touch = () => {
    clearHover();
    setModality("touch");
  };
  const pointerMove = (event: PointerEvent) => {
    if (isPenHover(event, penContacts.has(event.pointerId))) {
      hover(event, event.pointerId);
    } else if (event.pointerType === "mouse") {
      if (!event.buttons) hover(event, event.pointerId);
      else {
        clearHover();
        setModality("pointer");
      }
    } else if (event.pointerType === "pen" || event.pointerType === "touch") {
      touch();
    }
  };
  const pointerOver = (event: PointerEvent) => {
    if (
      !event.buttons &&
      (event.pointerType === "mouse" || hoverPointer === event.pointerId)
    ) {
      hover(event, event.pointerId);
    }
  };
  const mouseMove = (event: MouseEvent) => {
    // Android can deliver hover as a mouse event. Ignore the compatibility
    // mouse events that Chromium emits for taps.
    const capabilities = (event as MouseCapabilities).sourceCapabilities;
    if (
      typeof hoverPointer !== "number" &&
      !event.buttons &&
      !penContacts.size &&
      (capabilities?.firesTouchEvents === false ||
        (capabilities == null && modality === "pointer"))
    ) {
      hover(event, "mouse");
    }
  };
  function endHover() {
    if (hoverPointer === null) return;
    clearHover();
    setModality("touch");
  }
  const pointerOut = (event: PointerEvent) => {
    if (hoverPointer === event.pointerId && !event.relatedTarget) endHover();
  };
  const pointerCancel = (event: PointerEvent) => {
    pointerUp(event);
    if (hoverPointer === event.pointerId) endHover();
  };
  const mouseOut = (event: MouseEvent) => {
    if (hoverPointer === "mouse" && !event.relatedTarget) endHover();
  };
  const keyboard = (event: KeyboardEvent) => {
    if (!["Shift", "Control", "Alt", "Meta"].includes(event.key)) {
      clearHover();
      setModality("keyboard");
    }
  };
  const blur = () => {
    penContacts.clear();
    endHover();
  };
  const view =
    typeof Document !== "undefined" && target instanceof Document
      ? target.defaultView
      : null;
  const capture = { capture: true, passive: true };
  const listeners = {
    pointerdown: pointerDown,
    pointerup: pointerUp,
    touchstart: touch,
    pointermove: pointerMove,
    pointerover: pointerOver,
    pointerout: pointerOut,
    pointercancel: pointerCancel,
    mousemove: mouseMove,
    mouseout: mouseOut,
    keydown: keyboard,
  };
  for (const [type, listener] of Object.entries(listeners)) {
    target.addEventListener(type, listener as EventListener, capture);
  }
  view?.addEventListener("blur", blur);
  return () => {
    for (const [type, listener] of Object.entries(listeners)) {
      target.removeEventListener(type, listener as EventListener, capture);
    }
    view?.removeEventListener("blur", blur);
    clearHover();
  };
}
