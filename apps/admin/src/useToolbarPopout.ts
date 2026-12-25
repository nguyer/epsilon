import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { isTouchMouseEvent } from "./input-modality";

export function useToolbarPopout({ openOnHover: hoverEnabled = true } = {}) {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const hovering = useRef(false);
  const host = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    pinned.current = false;
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!host.current?.contains(event.target as Node)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (host.current?.contains(document.activeElement))
        trigger.current?.focus();
      close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open, close]);

  function openOnHover(element: HTMLDivElement) {
    if (
      hoverEnabled &&
      !hovering.current &&
      element.hasAttribute("data-pointer-hover")
    ) {
      hovering.current = true;
      setOpen(true);
    }
  }

  function leaveHover() {
    if (!hovering.current) return;
    hovering.current = false;
    const focus = document.activeElement;
    const focusInPanel =
      focus !== trigger.current && host.current?.contains(focus);
    if (!pinned.current && !focusInPanel) close();
  }

  return {
    open,
    close,
    hostProps: {
      ref: host,
      onPointerEnter(event: ReactPointerEvent<HTMLDivElement>) {
        if (event.pointerType === "mouse") openOnHover(event.currentTarget);
      },
      onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
        if (!event.buttons) openOnHover(event.currentTarget);
      },
      onMouseMove(event: ReactMouseEvent<HTMLDivElement>) {
        if (!event.buttons && !isTouchMouseEvent(event.nativeEvent))
          openOnHover(event.currentTarget);
      },
      onPointerLeave(event: ReactPointerEvent<HTMLDivElement>) {
        if (event.pointerType !== "touch") leaveHover();
      },
      onMouseLeave(event: ReactMouseEvent<HTMLDivElement>) {
        if (!isTouchMouseEvent(event.nativeEvent)) leaveHover();
      },
      onBlur(event: FocusEvent<HTMLDivElement>) {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      },
    },
    triggerProps: {
      ref: trigger,
      "aria-expanded": open,
      onClick() {
        if (pinned.current) close();
        else {
          pinned.current = true;
          setOpen(true);
        }
      },
    },
  };
}
