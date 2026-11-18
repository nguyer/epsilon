import type { ThemeReturn } from "./theme-return";
import {
  forwardRef,
  useImperativeHandle,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  defaultStyle,
  themeAppearance,
  type ThemeCatalog,
  type SlideTheme,
  type DeckItem,
  type CustomSlides,
  type RecordState,
} from "@church/slides-model";
import { SlideEditor, type SlideEditorHandle } from "./SlideEditor";
import { writeRoute } from "../routes";
export { mergeThemeCatalog } from "./theme-catalog";
export const SlideThemes = forwardRef<
  SlideEditorHandle,
  {
    returnTo?: ThemeReturn | null;
    catalog: ThemeCatalog | null;
    update: (value: ThemeCatalog) => void;
    token: string;
    connected: boolean;
    back: () => void;
  }
>(function SlideThemes(
  { catalog, update, token, connected, back, returnTo },
  ref,
) {
  const [selected, setSelected] = useState(
      () =>
        /^\/slides\/themes\/([0-9a-f-]{36})/.exec(location.pathname)?.[1] ?? "",
    ),
    [name, setName] = useState(""),
    [copy, setCopy] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const editor = useRef<SlideEditorHandle>(null),
    [sidebar, setSidebar] = useState<HTMLDivElement | null>(null);
  const theme =
    catalog?.themes.find((theme) => theme.id === selected) ??
    catalog?.themes[0];
  useEffect(() => {
    writeRoute(theme ? `/slides/themes/${theme.id}` : "/slides/themes", {
      returnService: returnTo?.serviceId,
      returnItem: returnTo?.itemId,
      returnSlide: returnTo?.slide,
    });
  }, [theme?.id, returnTo?.serviceId, returnTo?.itemId, returnTo?.slide]);
  async function request(path: string, method = "GET", data?: unknown) {
    const response = await fetch("/api/slides" + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const value = await response.json();
    if (!response.ok)
      throw new Error(value.message ?? "Theme could not be saved.");
    return value;
  }
  async function refreshed() {
    const next = await request("/themes");
    update(next);
    return next as ThemeCatalog;
  }
  useImperativeHandle(
    ref,
    () => ({ flush: async () => (await editor.current?.flush()) !== false }),
    [],
  );
  async function leave() {
    return (await editor.current?.flush()) !== false;
  }
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!(await leave())) return;
    setBusy(true);
    setError("");
    try {
      const latest = await refreshed();
      const original = latest.themes.find((row) => row.id === theme?.id);
      const added = await request("/themes", "POST", {
        name,
        style:
          copy && original ? original.style : themeAppearance(defaultStyle),
      });
      await refreshed();
      setSelected(added.id);
      setName("");
      setCopy(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const record: RecordState | undefined = theme
    ? {
        key: `theme:${theme.id}`,
        revision: theme.revision,
        updatedAt: theme.updatedAt,
        updatedBy: theme.updatedBy,
        data: {
          style: { ...defaultStyle, ...theme.style },
          slides: [
            {
              id: "00000000-0000-4000-8000-000000000011",
              text: "Welcome\nWe are glad you are here",
            },
          ],
        },
      }
    : undefined;
  const item: DeckItem | undefined =
    theme && record
      ? {
          id: theme.id,
          title: theme.name,
          kind: "other",
          arrangementId: null,
          sourceHash: theme.id,
          lines: [],
          warnings: [],
          record,
          style: { ...defaultStyle, ...theme.style },
          slides: [
            {
              id: "00000000-0000-4000-8000-000000000011",
              text: "Welcome\nWe are glad you are here",
              section: "",
            },
          ],
        }
      : undefined;
  return (
    <section className="slide-themes">
      <aside className="theme-list">
        <button
          onClick={() =>
            void leave().then((ok) => {
              if (ok) back();
            })
          }
        >
          {returnTo ? "← Back to item editor" : "← Back to Slides"}
        </button>
        <h2>Slide themes</h2>
        {catalog?.themes.map((row) => (
          <button
            key={row.id}
            disabled={busy}
            className={theme?.id === row.id ? "selected" : ""}
            onClick={() =>
              void leave().then((ok) => {
                if (ok) {
                  setSelected(row.id);
                  setError("");
                }
              })
            }
          >
            {row.name}
          </button>
        ))}
        <form onSubmit={create}>
          <label>
            Theme name
            <input
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
              disabled={busy}
            />
          </label>
          <label className="format-toggle">
            <input
              type="checkbox"
              checked={copy}
              onChange={(e) => setCopy(e.target.checked)}
            />
            Copy selected theme
          </label>
          <button disabled={busy || !connected || !name.trim()}>
            Create theme
          </button>
        </form>
        {error && <p role="alert">{error}</p>}
      </aside>
      <div className="theme-editor">
        {item && theme && (
          <SlideEditor
            key={theme.id}
            ref={editor}
            themeMode
            item={item}
            mediaToken={token}
            removed={false}
            connected={connected}
            sidebar={sidebar}
            done={() =>
              void leave().then((ok) => {
                if (ok) back();
              })
            }
            discard={async () => {
              await refreshed();
              setSelected("");
            }}
            presence={() => {}}
            save={async (data, revision) => {
              const saved: SlideTheme = await request(
                `/themes/${theme.id}`,
                "PUT",
                {
                  name: theme.name,
                  revision,
                  style: themeAppearance((data as CustomSlides).style),
                },
              );
              await refreshed();
              return {
                key: `theme:${saved.id}`,
                revision: saved.revision,
                data: {
                  ...(data as CustomSlides),
                  style: { ...defaultStyle, ...saved.style },
                },
                updatedBy: saved.updatedBy,
                updatedAt: saved.updatedAt,
              };
            }}
          />
        )}
      </div>
      <aside className="theme-format">
        <div ref={setSidebar} />
      </aside>
    </section>
  );
});
