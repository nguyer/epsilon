import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  libraryTagName,
  type LibraryTag,
  type LibraryTagChanges,
  type LibraryTagTarget,
} from "@church/music-model";
import { AppIcon } from "./AppIcon";
import { api } from "./api";
import { t as tr } from "./i18n";
import { Modal, ModalPresence } from "./slides/Modal";
import { LibraryTagChip } from "./LibraryTagChip";

const tagColors = [
  { color: "#dc2626", label: "Red" },
  { color: "#ea580c", label: "Orange" },
  { color: "#ca8a04", label: "Yellow" },
  { color: "#16a34a", label: "Green" },
  { color: "#0d9488", label: "Teal" },
  { color: "#0891b2", label: "Cyan" },
  { color: "#2563eb", label: "Blue" },
  { color: "#4f46e5", label: "Indigo" },
  { color: "#7c3aed", label: "Purple" },
  { color: "#be185d", label: "Pink" },
] as const;

type TagChange =
  | { operation: "add" | "remove"; name: string }
  | { operation: "edit"; name: string; changes: LibraryTagChanges };

export type ChangeLibraryTag = (
  target: LibraryTagTarget,
  change: TagChange,
) => Promise<void>;

export function TagEditor({
  tags = [],
  label,
  target,
  disabled = false,
  change,
}: {
  tags?: LibraryTag[];
  label: string;
  target: LibraryTagTarget;
  disabled?: boolean;
  change?: ChangeLibraryTag;
}) {
  const [mode, setMode] = useState<"add" | "edit" | "rename" | "color" | null>(
    null,
  );
  const [selected, setSelected] = useState<LibraryTag | null>(null);
  const adding = mode === "add";
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [catalog, setCatalog] = useState<LibraryTag[]>([]);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!adding) return;
    const frame = requestAnimationFrame(() => input.current?.focus());
    const controller = new AbortController();
    void api<LibraryTag[]>("/songs/tags", "GET", undefined, controller.signal)
      .then((tags) => {
        if (!controller.signal.aborted) setCatalog(tags);
      })
      .catch(() => {
        if (!controller.signal.aborted) setCatalog([]);
      });
    return () => {
      cancelAnimationFrame(frame);
      controller.abort();
    };
  }, [adding]);

  const valid = libraryTagName.safeParse(query);
  const needle = query
    .normalize("NFKC")
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase();
  const attached = new Set(tags.map((tag) => tag.name.toLowerCase()));
  const suggestions = catalog
    .filter(({ name }) => {
      const normalized = name.toLowerCase();
      return normalized.includes(needle) && !attached.has(normalized);
    })
    .slice(0, 8);
  function close() {
    setMode(null);
    setError("");
  }
  async function update(mutation: TagChange) {
    if (!change || busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      await change(target, mutation);
      close();
    } catch (error) {
      setError(error instanceof Error ? error.message : tr("Request failed"));
    } finally {
      setBusy(false);
    }
  }

  function chooseColor(color: string | null) {
    if (!selected || color === selected.color) return;
    void update({ operation: "edit", name: selected.name, changes: { color } });
  }

  if (!tags.length && !change) return null;
  return (
    <div ref={root} className="library-tags">
      {tags.map((tag) => (
        <LibraryTagChip
          key={tag.name}
          tag={tag}
          label={change ? tr("Edit tag {v0}", { v0: tag.name }) : undefined}
          disabled={busy || disabled}
          action={
            change
              ? () => {
                  setSelected(tag);
                  setQuery(tag.name);
                  setError("");
                  setMode("edit");
                }
              : undefined
          }
        />
      ))}
      {change && (
        <button
          type="button"
          className="secondary library-tag-chip library-tag-add"
          aria-label={label}
          title={label}
          disabled={busy || disabled}
          onClick={() => {
            setQuery("");
            setCatalog([]);
            setError("");
            setMode("add");
          }}
        >
          <AppIcon name="addTag" />
        </button>
      )}
      <ModalPresence>
        {mode &&
          createPortal(
            <Modal
              title={
                adding ? label : tr("Edit tag {v0}", { v0: selected?.name })
              }
              close={close}
              busy={busy}
              className="library-tag-modal"
              dismissOnBackdrop
            >
              {mode === "edit" && selected && (
                <>
                  <div className="library-tag-dialog-actions menu-items">
                    <button
                      type="button"
                      className="menu-item"
                      disabled={busy}
                      onClick={() => {
                        setError("");
                        setMode("rename");
                      }}
                    >
                      <AppIcon name="edit" />
                      {tr("Rename")}
                    </button>
                    <button
                      type="button"
                      className="menu-item"
                      disabled={busy}
                      onClick={() => {
                        setError("");
                        setMode("color");
                      }}
                    >
                      <span
                        className="library-tag-swatch"
                        aria-hidden="true"
                        style={
                          selected.color
                            ? ({
                                "--library-tag-swatch": selected.color,
                              } as CSSProperties)
                            : undefined
                        }
                      />
                      {tr("Color")}
                    </button>
                    <button
                      type="button"
                      className="menu-item"
                      disabled={busy}
                      onClick={() =>
                        void update({
                          operation: "remove",
                          name: selected.name,
                        })
                      }
                    >
                      <AppIcon name="close" />
                      {tr("Remove")}
                    </button>
                  </div>
                </>
              )}
              {mode === "color" && selected && (
                <div
                  className="library-tag-palette"
                  role="group"
                  aria-label={tr("Tag color")}
                >
                  {tagColors.map((swatch) => (
                    <button
                      type="button"
                      key={swatch.color}
                      className="secondary library-tag-palette-option"
                      title={tr(swatch.label)}
                      aria-label={tr(swatch.label)}
                      aria-pressed={swatch.color === selected.color}
                      disabled={busy}
                      onClick={() => chooseColor(swatch.color)}
                    >
                      <span
                        className="library-tag-swatch"
                        aria-hidden="true"
                        style={
                          {
                            "--library-tag-swatch": swatch.color,
                          } as CSSProperties
                        }
                      />
                    </button>
                  ))}
                  <label
                    className="secondary library-tag-palette-option library-tag-custom-color"
                    title={tr("Custom color")}
                  >
                    <span
                      className="library-tag-swatch library-tag-swatch-rainbow"
                      aria-hidden="true"
                    />
                    <input
                      type="color"
                      aria-label={tr("Custom color")}
                      defaultValue={selected.color ?? "#245c4d"}
                      disabled={busy}
                      ref={(element) => {
                        if (!element) return;
                        const commit = () => chooseColor(element.value);
                        element.addEventListener("change", commit);
                        return () =>
                          element.removeEventListener("change", commit);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="secondary library-tag-palette-option"
                    title={tr("No color")}
                    aria-label={tr("No color")}
                    aria-pressed={selected.color === null}
                    disabled={busy}
                    onClick={() => chooseColor(null)}
                  >
                    <span
                      className="library-tag-swatch library-tag-swatch-none"
                      aria-hidden="true"
                    />
                  </button>
                </div>
              )}
              {(adding || mode === "rename") && (
                <form
                  className="library-tag-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (adding && valid.success && !attached.has(needle)) {
                      void update({ operation: "add", name: valid.data });
                    } else if (
                      selected &&
                      mode === "rename" &&
                      valid.success &&
                      valid.data !== selected.name
                    ) {
                      void update({
                        operation: "edit",
                        name: selected.name,
                        changes: { name: valid.data },
                      });
                    }
                  }}
                >
                  <label>
                    {tr("Tag name")}
                    <input
                      ref={input}
                      value={query}
                      maxLength={48}
                      autoComplete="off"
                      disabled={busy}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </label>
                  {adding && suggestions.length > 0 && (
                    <div
                      className="library-tag-suggestions"
                      role="group"
                      aria-label={tr("Suggested tags")}
                    >
                      {suggestions.map((tag) => (
                        <LibraryTagChip
                          key={tag.name}
                          tag={tag}
                          disabled={busy}
                          action={() =>
                            void update({ operation: "add", name: tag.name })
                          }
                        />
                      ))}
                    </div>
                  )}
                  <div className="modal-actions">
                    {!adding && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => {
                          setError("");
                          setQuery(selected?.name ?? "");
                          setMode("edit");
                        }}
                      >
                        {tr("Back")}
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={
                        busy ||
                        !valid.success ||
                        (adding
                          ? attached.has(needle)
                          : valid.data === selected?.name)
                      }
                    >
                      {adding ? tr("Add tag") : tr("Save")}
                    </button>
                  </div>
                </form>
              )}
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
            </Modal>,
            root.current?.closest(".platform-app") ?? document.body,
          )}
      </ModalPresence>
    </div>
  );
}
