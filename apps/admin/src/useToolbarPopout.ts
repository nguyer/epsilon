import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

export function useToolbarPopout() {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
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

  return {
    open,
    close,
    hostProps: {
      ref: host,
      onPointerEnter(event: ReactPointerEvent<HTMLDivElement>) {
        if (event.pointerType === "mouse") setOpen(true);
      },
      onPointerLeave(event: ReactPointerEvent<HTMLDivElement>) {
        const focus = document.activeElement;
        const focusInPanel =
          focus !== trigger.current && host.current?.contains(focus);
        if (event.pointerType === "mouse" && !pinned.current && !focusInPanel)
          close();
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
