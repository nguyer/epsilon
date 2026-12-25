import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AppIcon } from "./AppIcon";
import "./animated-details.css";

export function AnimatedDetails({
  className,
  heading,
  headingActions,
  children,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
}: {
  className: string;
  heading: ReactNode;
  headingActions?: ReactNode;
  children: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  // Keep the initial DOM state stable so the animation controls subsequent changes.
  const initialOpen = useRef(defaultOpen);
  const open = controlledOpen ?? localOpen;
  const details = useRef<HTMLDetailsElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const panel = details.current;
    const body = content.current;
    if (!panel || !body || (panel.open === open && !animation.current)) return;

    const from = panel.open ? body.getBoundingClientRect().height : 0;
    animation.current?.cancel();
    animation.current = null;

    panel.open = true;
    const to = open ? body.getBoundingClientRect().height : 0;
    if (from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      panel.open = open;
      delete body.dataset.animating;
      return;
    }

    // Keep the native content visible until the closing animation finishes.
    body.dataset.animating = "";
    const motion = body.animate(
      [{ height: from + "px" }, { height: to + "px" }],
      {
        duration: 190,
        easing: "ease-out",
      },
    );
    animation.current = motion;
    motion.onfinish = () => {
      if (animation.current !== motion) return;
      panel.open = open;
      delete body.dataset.animating;
      animation.current = null;
    };
  }, [open]);

  useLayoutEffect(() => () => animation.current?.cancel(), []);

  return (
    <details
      open={initialOpen.current}
      ref={details}
      className={className}
      data-expanded={open}
    >
      <summary
        className="animated-details-summary"
        onClick={(event) => {
          event.preventDefault();
          if (onOpenChange) onOpenChange(!open);
          else setLocalOpen(!open);
        }}
      >
        <span className="animated-details-arrow">
          <AppIcon name="chevronRight" />
        </span>
        {heading}
      </summary>
      {open && headingActions}
      <div ref={content} className="animated-details-content" inert={!open}>
        {children}
      </div>
    </details>
  );
}
