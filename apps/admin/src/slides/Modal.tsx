import { t as tr } from "../i18n";
import "./modal.css";
import { AppIcon } from "../AppIcon";
import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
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
  children,
  close,
  busy = false,
  alert = false,
  className,
  dismissOnBackdrop = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy?: boolean;
  alert?: boolean;
  className?: string;
  dismissOnBackdrop?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const backdropPressed = useRef(false);
  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement as HTMLElement | null;
    node?.showModal();
    return () => {
      node?.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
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
        <button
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
