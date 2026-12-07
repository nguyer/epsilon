import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { AppIcon } from "./AppIcon";
import { t as tr } from "./i18n";
import type { LibraryTag } from "@church/music-model";
import { LibraryTagChip } from "./LibraryTagChip";
import "./tagged-picker.css";

type Option = {
  id: string;
  label: string;
  leading?: ReactNode;
  tags?: LibraryTag[];
  badges?: { icon: string; label: string }[];
};

function searchText(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();
}

function OptionContent({
  option,
  labelId,
}: {
  option: Option;
  labelId?: string;
}) {
  return (
    <>
      {option.leading && (
        <span className="tagged-picker-leading">{option.leading}</span>
      )}
      <span className="tagged-picker-name" id={labelId} title={option.label}>
        {option.label}
      </span>
      {(!!option.badges?.length || !!option.tags?.length) && (
        <span className="tagged-picker-tags">
          {!!option.tags?.length && (
            <span className="tagged-picker-custom-tags">
              {option.tags.map((tag) => (
                <LibraryTagChip key={tag.name} tag={tag} />
              ))}
            </span>
          )}
          {!!option.badges?.length && (
            <span className="tagged-picker-badges">
              {option.badges.map(({ icon, label }) => (
                <span
                  className="library-tag-chip"
                  key={icon}
                  id={labelId && labelId + "-" + icon}
                  role="img"
                  aria-label={label}
                  title={label}
                >
                  <AppIcon name={icon} />
                </span>
              ))}
            </span>
          )}
        </span>
      )}
    </>
  );
}

export function TaggedPicker({
  label,
  placeholder,
  options,
  value,
  onChoose,
  disabled = false,
  searchLabel,
  emptyLabel,
  hideLabel = false,
  describedBy,
}: {
  label: string;
  placeholder: string;
  options: Option[];
  value: string;
  onChoose: (id: string) => void;
  disabled?: boolean;
  searchLabel?: string;
  emptyLabel?: string;
  hideLabel?: boolean;
  describedBy?: string;
}) {
  const id = useId();
  const listId = id + "-options";
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState<string>();
  const words = searchText(query).trim().split(/\s+/u);
  const visible = query.trim()
    ? options.filter(({ label }) =>
        words.every((word) => searchText(label).includes(word)),
      )
    : options;
  const selected = options.find((option) => option.id === value);
  const active =
    visible.find((option) => option.id === highlighted) ?? visible[0];
  const activeId = active && listId + "-" + active.id;
  const descriptionIds = [
    describedBy,
    ...(selected?.badges?.map(({ icon }) => id + "-value-" + icon) ?? []),
  ]
    .filter(Boolean)
    .join(" ");

  function position() {
    if (!trigger.current || !popover.current) return;
    const bounds = trigger.current.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const viewHeight = viewport?.height ?? window.innerHeight;
    const above = bounds.top - top - 10;
    const below = top + viewHeight - bounds.bottom - 10;
    const showAbove = below < 230 && above > below;
    popover.current.dataset.placement = showAbove ? "above" : "below";
    const available = Math.max(0, showAbove ? above : below);
    Object.assign(popover.current.style, {
      width: bounds.width + "px",
      left: bounds.left + "px",
      top: showAbove ? "auto" : bounds.bottom + 4 + "px",
      bottom: showAbove ? window.innerHeight - bounds.top + 4 + "px" : "auto",
      maxHeight: Math.min(360, available) + "px",
    });
  }

  function show(fromEnd = false) {
    if (disabled || !popover.current) return;
    setQuery("");
    setHighlighted(
      selected?.id ?? (fromEnd ? options.at(-1)?.id : options[0]?.id),
    );
    position();
    popover.current.showPopover();
    setOpen(true);
    (search.current ?? list.current)?.focus({ preventScroll: true });
  }

  function close(restoreFocus = false) {
    if (!popover.current?.matches(":popover-open")) return;
    popover.current.hidePopover();
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }

  function choose(option: Option) {
    close(true);
    if (option.id !== value) onChoose(option.id);
  }

  function handleKeys(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (active) choose(active);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const index = active ? visible.indexOf(active) : -1;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setHighlighted(
        visible[Math.max(0, Math.min(visible.length - 1, index + step))]?.id,
      );
    } else if (!searchLabel && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      setHighlighted((event.key === "Home" ? visible[0] : visible.at(-1))?.id);
    }
  }

  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open]);

  useEffect(() => {
    if (disabled) close();
  }, [disabled]);

  useEffect(() => {
    const row = activeId && document.getElementById(activeId);
    if (!open || !row || !list.current) return;
    const option = row.getBoundingClientRect();
    const viewport = list.current.getBoundingClientRect();
    if (option.top < viewport.top)
      list.current.scrollTop -= viewport.top - option.top;
    if (option.bottom > viewport.bottom)
      list.current.scrollTop += option.bottom - viewport.bottom;
  }, [open, activeId]);

  return (
    <div className="tagged-picker">
      <span
        id={id + "-label"}
        className={hideLabel ? "sr-only" : "tagged-picker-label"}
      >
        {label}
      </span>
      <button
        type="button"
        ref={trigger}
        className="secondary tagged-picker-trigger"
        disabled={disabled}
        aria-labelledby={id + "-label " + id + "-value"}
        aria-describedby={descriptionIds || undefined}
        aria-haspopup="listbox"
        aria-controls={listId}
        aria-expanded={open}
        popoverTarget={id + "-popup"}
        onClick={(event) => {
          event.preventDefault();
          if (open) close();
          else show();
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            show(event.key === "ArrowUp");
          }
        }}
      >
        <span className="tagged-picker-content">
          <OptionContent
            option={selected ?? { id: "", label: placeholder }}
            labelId={id + "-value"}
          />
        </span>
        <AppIcon name="chevronDown" />
      </button>
      <div
        className="tagged-picker-popup menu-surface animated-picker"
        id={id + "-popup"}
        ref={popover}
        popover="auto"
        onToggle={(event) => setOpen(event.newState === "open")}
        onKeyDown={handleKeys}
        onBlur={(event) => {
          if (
            event.relatedTarget instanceof Node &&
            event.relatedTarget !== trigger.current &&
            !event.currentTarget.contains(event.relatedTarget)
          )
            close();
        }}
      >
        {searchLabel && (
          <input
            ref={search}
            type="search"
            role="combobox"
            aria-label={searchLabel}
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listId}
            aria-activedescendant={open ? activeId : undefined}
            placeholder={searchLabel}
            autoComplete="off"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlighted(undefined);
              if (list.current) list.current.scrollTop = 0;
            }}
          />
        )}
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-labelledby={id + "-label"}
          aria-activedescendant={open && !searchLabel ? activeId : undefined}
          tabIndex={searchLabel ? undefined : -1}
        >
          {visible.map((option) => (
            <div
              key={option.id}
              id={listId + "-" + option.id}
              role="option"
              aria-selected={option.id === value}
              data-active={option.id === active?.id}
              className="tagged-picker-option menu-item"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
            >
              <OptionContent option={option} />
            </div>
          ))}
        </div>
        {!visible.length && <p role="status">{emptyLabel ?? placeholder}</p>}
      </div>
    </div>
  );
}
