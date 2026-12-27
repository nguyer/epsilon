import { useCurrentUser, useOfflineSession } from "../auth";
import { themeRequest } from "../offline/catalog";
import { t as tr, localizeMessage } from "../i18n";
import { PanelToolbar } from "../SettingsView";
import { writeThemeRoute, type ThemeReturn } from "./theme-return";
import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  defaultStyle,
  churchDefaultThemeId,
  themeAppearance,
  type ThemeCatalog,
  type SlideTheme,
  type DeckItem,
  type CustomSlides,
  type RecordState,
} from "@church/slides-model";
import { SlideEditor, type SlideEditorHandle } from "./SlideEditor";
import { SidebarRow } from "./SidebarRow";
import { SlidesIcon } from "./SlidesIcon";
import { Modal, ModalPresence } from "./Modal";
export { mergeThemeCatalog } from "./theme-catalog";
type ThemeWorkspaceProps = {
  returnTo?: ThemeReturn | null;
  catalog: ThemeCatalog | null;
  update: (value: ThemeCatalog) => void;
  token: string;
  connected: boolean;
};
export const SlideThemes = forwardRef<
  SlideEditorHandle,
  ThemeWorkspaceProps & {
    open: boolean;
    back: () => void;
  }
>(function SlideThemes({ open, back, ...props }, ref) {
  const panel = useRef<HTMLElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  useLayoutEffect(() => {
    if (open) {
      backButton.current?.focus({ preventScroll: true });
      return;
    }
    const node = panel.current;
    if (!present || !node) return;
    // Keep the editor in view as the panel slides out.
    getComputedStyle(node).transform;
    let active = true;
    void Promise.allSettled(
      node.getAnimations().map((motion) => motion.finished),
    ).then(() => {
      if (active) setPresent(false);
    });
    return () => {
      active = false;
    };
  }, [open, present]);

  return (
    <div className="app-settings-layer">
      <section
        ref={panel}
        className="app-settings-view slide-theme-manager"
        aria-label={tr("Slide themes")}
        aria-hidden={!open}
        data-open={open}
        inert={!open}
      >
        <PanelToolbar
          app="slides"
          title={tr("Slide themes")}
          label={tr("Back to Slides")}
          back={back}
          buttonRef={backButton}
        />
        {present && <ThemeWorkspace {...props} active={open} ref={ref} />}
      </section>
    </div>
  );
});

const ThemeWorkspace = forwardRef<
  SlideEditorHandle,
  ThemeWorkspaceProps & { active: boolean }
>(function ThemeWorkspace(
  { catalog, update, token, connected, returnTo, active },
  ref,
) {
  const [selected, setSelected] = useState(
      () =>
        /^\/slides\/themes\/([0-9a-f-]{36})/.exec(location.pathname)?.[1] ?? "",
    ),
    [name, setName] = useState(""),
    [editorVersion, setEditorVersion] = useState(0),
    [copy, setCopy] = useState(false),
    [dialog, setDialog] = useState<"create" | "rename" | "delete" | null>(null),
    [target, setTarget] = useState<SlideTheme | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const editor = useRef<SlideEditorHandle>(null),
    [sidebar, setSidebar] = useState<HTMLDivElement | null>(null);
  const theme =
    catalog?.themes.find((theme) => theme.id === selected) ??
    catalog?.themes.find((theme) => theme.id === catalog.defaultThemeId) ??
    catalog?.themes[0];
  useEffect(() => {
    if (active && theme) writeThemeRoute(theme.id, returnTo);
  }, [active, theme?.id, returnTo]);
  const offline = useOfflineSession(),
    user = useCurrentUser()?.id;
  async function request(path: string, method = "GET", data?: unknown) {
    if (offline && user) return themeRequest(user, path, method, data);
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
      throw new Error(value.message ?? tr("Theme could not be saved."));
    return value;
  }
  async function refreshed() {
    const next = await request("/themes");
    update(next);
    return next as ThemeCatalog;
  }
  useImperativeHandle(
    ref,
    () => ({
      flush: async () => (await editor.current?.flush()) !== false,
      hasChanges: () => editor.current?.hasChanges() ?? false,
    }),
    [],
  );
  async function leave() {
    return (await editor.current?.flush()) !== false;
  }
  async function chooseTheme(id: string) {
    if (await leave()) {
      setSelected(id);
      setError("");
    }
  }
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!(await leave())) return;
    setBusy(true);
    setError("");
    try {
      const latest = await refreshed();
      const original = latest.themes.find((row) => row.id === target?.id);
      if (copy && !original)
        throw new Error(tr("The theme being copied is no longer available."));
      const added = await request("/themes", "POST", {
        name,
        style: (copy && original
          ? original
          : latest.themes.find((row) => row.id === churchDefaultThemeId))!
          .style,
      });
      await refreshed();
      setSelected(added.id);
      setName("");
      setCopy(false);
      setDialog(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function openDialog(kind: "create" | "rename" | "delete") {
    if (!(await leave())) return;
    setBusy(true);
    setError("");
    try {
      const latest = await refreshed();
      const current = latest.themes.find((row) => row.id === theme?.id);
      if (!current) throw new Error(tr("This theme is no longer available."));
      setTarget(current);
      setName(kind === "rename" ? current.name : "");
      setCopy(false);
      setDialog(kind);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function manage(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setError("");
    try {
      await request(
        `/themes/${target.id}`,
        dialog === "delete" ? "DELETE" : "PUT",
        dialog === "delete"
          ? { revision: target.revision }
          : { name, revision: target.revision, style: target.style },
      );
      await refreshed();
      if (dialog === "delete") setSelected(churchDefaultThemeId);
      else setEditorVersion((version) => version + 1);
      setDialog(null);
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
              text: tr("Welcome\nWe are glad you are here"),
            },
          ],
        },
      }
    : undefined;
  const item: DeckItem | undefined =
    theme && record
      ? {
          id: theme.id,
          title:
            theme.id === catalog?.defaultThemeId ? tr("Default") : theme.name,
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
              text: tr("Welcome\nWe are glad you are here"),
              section: "",
            },
          ],
        }
      : undefined;
  return (
    <section className="slide-themes">
      <div className="compact-theme-list">
        <select
          aria-label={tr("Theme")}
          value={theme?.id ?? ""}
          disabled={busy || !theme}
          onChange={(event) => void chooseTheme(event.currentTarget.value)}
        >
          {catalog?.themes.map((row) => (
            <option key={row.id} value={row.id}>
              {row.id === catalog.defaultThemeId ? tr("Default") : row.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="secondary"
          aria-label={tr("Create theme")}
          title={tr("Create theme")}
          disabled={busy || !connected || !theme}
          onClick={() => void openDialog("create")}
        >
          <SlidesIcon name="add" />
        </button>
      </div>
      <aside className="theme-list">
        <div className="theme-list-heading">
          <h2>{tr("Slide themes")}</h2>
        </div>
        <div className="theme-list-rows">
          {catalog?.themes.map((row) => (
            <SidebarRow
              key={row.id}
              title={
                row.id === catalog.defaultThemeId ? tr("Default") : row.name
              }
              detail={null}
              selected={theme?.id === row.id}
              disabled={busy}
              onClick={() => void chooseTheme(row.id)}
            />
          ))}
          <div className="theme-list-actions">
            <button
              disabled={busy || !connected || !theme}
              onClick={() => void openDialog("create")}
            >
              <SlidesIcon name="add" />
              {tr("Create theme")}
            </button>
          </div>
        </div>
      </aside>
      <div className="theme-editor">
        {error && !dialog && (
          <p role="alert" className="theme-list-error">
            {error}
          </p>
        )}
        {item && theme && (
          <SlideEditor
            key={`${theme.id}:${editorVersion}`}
            ref={editor}
            themeMode
            toolbarActions={
              theme.id !== churchDefaultThemeId ? (
                <>
                  <button
                    className="secondary editor-icon-button"
                    aria-label={tr("Rename theme")}
                    title={tr("Rename theme")}
                    disabled={busy || !connected}
                    onClick={() => void openDialog("rename")}
                  >
                    <SlidesIcon name="rename" />
                  </button>
                  <button
                    className="secondary editor-icon-button"
                    aria-label={tr("Delete theme")}
                    title={tr("Delete theme")}
                    disabled={offline || busy || !connected}
                    onClick={() => void openDialog("delete")}
                  >
                    <SlidesIcon name="trash" />
                  </button>
                </>
              ) : undefined
            }
            item={item}
            mediaToken={token}
            removed={false}
            connected={connected}
            sidebar={sidebar}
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
      <ModalPresence>
        {active && dialog && (
          <Modal
            title={
              dialog === "create"
                ? tr("Create theme")
                : dialog === "rename"
                  ? tr("Rename theme")
                  : tr("Delete theme")
            }
            close={() => {
              setDialog(null);
              setError("");
            }}
            busy={busy}
            alert={dialog === "delete"}
          >
            <form
              className="theme-dialog-form"
              onSubmit={dialog === "create" ? create : manage}
            >
              {dialog === "delete" ? (
                <p>
                  {tr("Delete “")}
                  {target?.name}”?
                </p>
              ) : (
                <label>
                  {tr("Theme name")}
                  <input
                    autoFocus
                    required
                    maxLength={100}
                    value={name}
                    disabled={busy}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
              )}
              {dialog === "create" && (
                <label className="format-toggle">
                  <input
                    type="checkbox"
                    checked={copy}
                    disabled={busy}
                    onChange={(e) => setCopy(e.target.checked)}
                  />
                  {tr("Copy the current theme")}
                </label>
              )}
              {error && <p role="alert">{error}</p>}
              <div className="modal-actions">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setDialog(null);
                    setError("");
                  }}
                >
                  {tr("Cancel")}
                </button>
                <button
                  disabled={
                    busy || !connected || (dialog !== "delete" && !name.trim())
                  }
                >
                  {dialog === "create"
                    ? tr("Create theme")
                    : dialog === "rename"
                      ? tr("Save name")
                      : tr("Delete theme")}
                </button>
              </div>
            </form>
          </Modal>
        )}
      </ModalPresence>
    </section>
  );
});
