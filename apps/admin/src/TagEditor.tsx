import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { libraryTagName, type LibraryTagTarget } from "@church/music-model";
import { AppIcon } from "./AppIcon";
import { api } from "./api";
import { t as tr } from "./i18n";
import { Modal } from "./slides/Modal";
import "./library-tags.css";

export type ChangeLibraryTag = (
  target: LibraryTagTarget,
  name: string,
  operation: "add" | "remove",
) => Promise<void>;

export function TagEditor({
  tags = [],
  label,
  target,
  disabled = false,
  change,
}: {
  tags?: string[];
  label: string;
  target: LibraryTagTarget;
  disabled?: boolean;
  change?: ChangeLibraryTag;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [catalog, setCatalog] = useState<string[]>([]);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => input.current?.focus());
    const controller = new AbortController();
    void api<string[]>("/songs/tags", "GET", undefined, controller.signal)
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
  }, [open]);

  const valid = libraryTagName.safeParse(query);
  const needle = query
    .normalize("NFKC")
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase();
  const attached = new Set(tags.map((tag) => tag.toLowerCase()));
  const suggestions = catalog
    .filter((name) => {
      const normalized = name.toLowerCase();
      return normalized.includes(needle) && !attached.has(normalized);
    })
    .slice(0, 8);
  function close() {
    setOpen(false);
    setError("");
  }
  async function update(name: string, operation: "add" | "remove") {
    if (!change || busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      await change(target, name, operation);
      if (operation === "add") close();
    } catch (error) {
      setError(error instanceof Error ? error.message : tr("Request failed"));
    } finally {
      setBusy(false);
    }
  }

  if (!tags.length && !change) return null;
  return (
    <div ref={root} className="library-tags">
      {tags.map((tag) =>
        change ? (
          <button
            key={tag}
            type="button"
            className="library-tag-chip"
            disabled={busy || disabled}
            title={tr("Remove tag {v0}", { v0: tag })}
            aria-label={tr("Remove tag {v0}", { v0: tag })}
            onClick={() => {
              if (
                confirm(
                  tr("Remove the tag “{v0}” from this item?", { v0: tag }),
                )
              )
                void update(tag, "remove");
            }}
          >
            {tag}
            <AppIcon name="close" />
          </button>
        ) : (
          <span className="library-tag-chip" key={tag}>
            {tag}
          </span>
        ),
      )}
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
            setOpen(true);
          }}
        >
          <AppIcon name="addTag" />
        </button>
      )}
      {!open && error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
      {open &&
        createPortal(
          <Modal title={label} close={close} busy={busy}>
            <form
              className="library-tag-form"
              onSubmit={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (valid.success && !attached.has(valid.data.toLowerCase()))
                  void update(valid.data, "add");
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
              {suggestions.length > 0 && (
                <div
                  className="library-tag-suggestions"
                  role="group"
                  aria-label={tr("Suggested tags")}
                >
                  {suggestions.map((name) => (
                    <button
                      key={name}
                      type="button"
                      className="library-tag-chip"
                      disabled={busy}
                      onClick={() => void update(name, "add")}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              )}
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <div className="modal-actions">
                <button
                  type="submit"
                  disabled={busy || !valid.success || attached.has(needle)}
                >
                  {tr("Add tag")}
                </button>
              </div>
            </form>
          </Modal>,
          root.current?.closest(".platform-app") ?? document.body,
        )}
    </div>
  );
}
