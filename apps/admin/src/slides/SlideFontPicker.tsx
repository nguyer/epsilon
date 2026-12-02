import { useEffect, useState } from "react";
import {
  googleFontFamily,
  normalizeSlideFont,
  slideFonts,
  type SlideFont,
} from "@church/slides-model";
import { api } from "../api";
import { t as tr } from "../i18n";
import { Modal, ModalPresence } from "./Modal";

export function SlideFontPicker({
  value,
  choose,
}: {
  value: SlideFont;
  choose: (font: SlideFont) => void;
}) {
  const [open, setOpen] = useState(false);
  const [families, setFamilies] = useState<string[]>();
  const [search, setSearch] = useState("");
  const [error, setError] = useState(false);
  const selected = googleFontFamily(value);
  useEffect(() => {
    if (!open || families) return;
    const abort = new AbortController();
    setError(false);
    void api<string[]>("/slides/fonts/catalog", "GET", undefined, abort.signal)
      .then((next) => {
        if (!abort.signal.aborted) setFamilies(next);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError(true);
      });
    return () => abort.abort();
  }, [open, families]);
  const matches =
    families?.filter((family) =>
      family.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
    ) ?? [];
  return (
    <>
      <label>
        {tr("Font")}
        <select
          value={normalizeSlideFont(value) as string}
          onChange={(event) => {
            if (event.target.value === "browse-google") {
              setSearch("");
              setOpen(true);
            } else choose(event.target.value as SlideFont);
          }}
        >
          {Object.entries(slideFonts).map(([key, font]) => (
            <option key={key} value={key}>
              {font.label}
            </option>
          ))}
          {selected && <option value={"google:" + selected}>{selected}</option>}
          <option value="browse-google">{tr("Browse Google Fonts…")}</option>
        </select>
      </label>
      <ModalPresence>
        {open && (
          <Modal title={tr("Google Fonts")} close={() => setOpen(false)}>
            <input
              type="search"
              aria-label={tr("Search fonts")}
              placeholder={tr("Search fonts")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              autoFocus
            />
            {error ? (
              <p role="alert">
                {tr("Google Fonts is unavailable. Try again when connected.")}
              </p>
            ) : !families ? (
              <p role="status">{tr("Loading fonts…")}</p>
            ) : !matches.length ? (
              <p>{tr("No matching fonts.")}</p>
            ) : (
              <div className="google-font-results">
                {matches.map((family) => (
                  <button
                    type="button"
                    className="secondary"
                    key={family}
                    aria-pressed={family === selected}
                    onClick={() => {
                      choose(("google:" + family) as SlideFont);
                      setOpen(false);
                    }}
                  >
                    {family}
                  </button>
                ))}
              </div>
            )}
          </Modal>
        )}
      </ModalPresence>
    </>
  );
}
