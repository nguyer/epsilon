import { t as tr } from "../i18n";
import "./modal.css";
import { AppIcon } from "../AppIcon";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

const ModalExitContext = createContext<(() => void) | null>(null);

export function ModalPresence({ children }: { children: ReactNode }) {
  const [lastOpen, setLastOpen] = useState(children);
  if (children && children !== lastOpen) setLastOpen(children);
  const clear = useCallback(() => setLastOpen(null), []);
  return (
    <ModalExitContext.Provider value={children ? null : clear}>
      {children || lastOpen}
    </ModalExitContext.Provider>
  );
}
function onBackdrop(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const bounds = event.currentTarget.getBoundingClientRect();
  return (
    event.clientX < bounds.left ||
    event.clientX > bounds.right ||
    event.clientY < bounds.top ||
    event.clientY > bounds.bottom
  );
}
export function Modal({
  title,
  headingActions,
  fileDrop,
  onKeyDown,
  initialFocus,
  children,
  close,
  busy = false,
  alert = false,
  className,
  dismissOnBackdrop = false,
}: {
  title: string;
  headingActions?: ReactNode;
  initialFocus?: React.RefObject<HTMLElement | null>;
  onKeyDown?: React.KeyboardEventHandler<HTMLDialogElement>;
  fileDrop?: Pick<
    React.HTMLAttributes<HTMLDialogElement>,
    "onDragOver" | "onDragLeave" | "onDrop"
  >;
  children: ReactNode;
  close: () => void;
  busy?: boolean;
  alert?: boolean;
  className?: string;
  dismissOnBackdrop?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const finishExit = useContext(ModalExitContext);
  const backdropPressed = useRef(false);
  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement as HTMLElement | null;
    node?.showModal();
    initialFocus?.current?.focus({ preventScroll: true });
    return () => {
      node?.close();
      if (previous?.isConnected) previous.focus();
    };
  }, [initialFocus]);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!finishExit || !node) return;

    // Flush the closing styles so the transition is registered before waiting.
    getComputedStyle(node).opacity;
    let active = true;
    void Promise.allSettled(
      node.getAnimations().map((motion) => motion.finished),
    ).then(() => {
      if (active) finishExit();
    });
    return () => {
      active = false;
    };
  }, [finishExit]);
  return (
    <dialog
      ref={dialog}
      {...fileDrop}
      onKeyDown={onKeyDown}
      inert={!!finishExit}
      className={className ? "slides-modal " + className : "slides-modal"}
      role={alert ? "alertdialog" : "dialog"}
      aria-label={title}
      onPointerDown={(event) => {
        backdropPressed.current = dismissOnBackdrop && onBackdrop(event);
      }}
      onPointerCancel={() => {
        backdropPressed.current = false;
      }}
      onClick={(event) => {
        if (backdropPressed.current && !busy && onBackdrop(event)) close();
        backdropPressed.current = false;
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <div className="modal-heading">
        <h2>{title}</h2>
        {headingActions}
        <button
          type="button"
          className="secondary"
          aria-label={tr("Close dialog")}
          title={tr("Close dialog")}
          disabled={busy}
          onClick={close}
        >
          <AppIcon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
