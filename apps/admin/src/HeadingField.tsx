import { useRef, useState } from "react";
import { AppIcon } from "./AppIcon";
import { t as tr } from "./i18n";

export function HeadingField({
  label,
  value,
  text = value,
  title = false,
  heading: Heading = "h2",
  icon,
  maxLength = 200,
  edit,
  cancel,
  options,
  type = "text",
  editable,
  busy,
  save,
}: {
  label: string;
  value: string;
  text?: string;
  title?: boolean;
  heading?: "h2" | "h3";
  icon?: string;
  maxLength?: number;
  edit?: [draft: string | null, setDraft: (value: string | null) => void];
  cancel?: () => void;
  options?: { id: string; name: string }[];
  type?: "text" | "date" | "time";
  editable: boolean;
  busy: boolean;
  save: (value: string) => Promise<boolean>;
}) {
  const localEdit = useState<string | null>(null);
  const [draft, setDraft] = edit ?? localEdit;
  const trigger = useRef<HTMLButtonElement>(null);
  const editing = editable && draft !== null;
  const display = (
    <>
      {icon && <AppIcon name={icon} />}
      {value ? <span title={text}>{text}</span> : <em>{text}</em>}
    </>
  );
  if (editable && options) {
    return (
      <div className="plan-heading-value plan-heading-picker">
        {display}
        <select
          aria-label={label}
          title={label}
          value={value}
          disabled={busy}
          onChange={(event) => {
            const next = event.currentTarget.value;
            if (next !== value) void save(next);
          }}
        >
          {options.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
    );
  }
  const displayControl = editable ? (
    <button
      ref={trigger}
      className="plan-heading-value"
      type="button"
      title={label}
      data-no-press-feedback
      disabled={busy}
      onClick={() => setDraft(value)}
    >
      {display}
    </button>
  ) : (
    <div className="plan-heading-value">{value && display}</div>
  );
  function close() {
    setDraft(null);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  function discard() {
    cancel?.();
    close();
  }
  if (!editable && !value) return null;
  return (
    <div className="plan-heading-row">
      <div className="plan-heading-display" hidden={editing}>
        {title ? <Heading>{displayControl}</Heading> : displayControl}
      </div>
      {editing && (
        <form
          className="planner-form plan-heading-editor"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            const next = draft.trim();
            if (next === value) discard();
            else if (await save(next)) close();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !busy) {
              event.preventDefault();
              discard();
            }
          }}
        >
          <input
            aria-label={label}
            autoFocus
            type={type}
            value={draft}
            maxLength={type === "text" ? maxLength : undefined}
            required={title || type === "date"}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={discard}
          >
            {tr("Cancel")}
          </button>
          <button type="submit" disabled={busy || (title && !draft.trim())}>
            {tr("Save")}
          </button>
        </form>
      )}
    </div>
  );
}
