import { useRef } from "react";
import { t as tr } from "./i18n";
import { Modal } from "./slides/Modal";
import "./media-dialog.css";

export function MediaNameDialog({
  name,
  setName,
  busy,
  error,
  close,
  submit,
  rename,
}: {
  name: string;
  setName: (name: string) => void;
  busy: boolean;
  error: string;
  close: () => void;
  submit: () => Promise<void>;
  rename?: string;
}) {
  const nameInput = useRef<HTMLInputElement>(null);
  return (
    <Modal
      initialFocus={nameInput}
      title={rename ? tr("Rename") : tr("New folder")}
      close={close}
      busy={busy}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && name.trim()) void submit();
        }}
      >
        <label>
          {tr("Name")}
          <input
            ref={nameInput}
            required
            maxLength={!rename || rename === "folder" ? 100 : 200}
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="media-dialog-actions">
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={close}
          >
            {tr("Cancel")}
          </button>
          <button disabled={busy || !name.trim()}>{tr("Save")}</button>
        </div>
      </form>
    </Modal>
  );
}
