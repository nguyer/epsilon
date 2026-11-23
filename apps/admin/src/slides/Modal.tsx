import { t as tr } from "../i18n";
import "./modal.css";
import { AppIcon } from "../AppIcon";
import { useEffect, useRef, type ReactNode } from "react";
export function Modal({
  title,
  children,
  close,
  busy = false,
  alert = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy?: boolean;
  alert?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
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
      className="slides-modal"
      role={alert ? "alertdialog" : "dialog"}
      aria-label={title}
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
