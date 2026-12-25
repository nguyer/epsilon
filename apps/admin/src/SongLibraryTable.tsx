import { useRef, useState, type ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useDndMonitor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { SongFolder, SongLibraryEntry } from "@church/music-model";
import { AlbumArtwork } from "./AlbumArtwork";
import { AppIcon } from "./AppIcon";
import {
  searchText,
  WorkspaceFilters,
  WorkspaceListHeader,
} from "./WorkspaceTable";
import { Modal, ModalPresence } from "./slides/Modal";
import { LibraryTagChip } from "./LibraryTagChip";
import { getLanguage, t as tr } from "./i18n";
import { followAppLink, openAppRoute } from "./routes";
import { useSidebar } from "./Sidebar";

const libraryRootDropId = "library-root";
const recencyOptions = [7, 30, 60, 90, 180, 365];

export function songLibraryHref(path: string, filters: URLSearchParams) {
  const url = new URL(path, location.origin);
  for (const key of [
    "q",
    "author",
    "tag",
    "unscheduledDays",
    "sort",
    "direction",
    "folder",
  ]) {
    const value = filters.get(key);
    if (value) url.searchParams.set(key, value);
  }
  return url.pathname + url.search;
}

export function songFolderHref(id: string, params: URLSearchParams) {
  const next = new URLSearchParams(params);
  for (const key of ["folder", "q", "author", "tag", "unscheduledDays"]) {
    next.delete(key);
  }
  if (id) next.set("folder", id);
  return songLibraryHref("/songs", next);
}

type Column = {
  key: string;
  label: string;
  value: (song: SongLibraryEntry) => string | number | null;
  descending?: boolean;
};

export function formatSongDuration(seconds: number | null) {
  return seconds === null
    ? ""
    : Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function calendarCutoff(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function SongDragRow({
  song,
  disabled,
  children,
}: {
  song: SongLibraryEntry;
  disabled: boolean;
  children: ReactNode;
}) {
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: song.id,
    disabled,
  });
  return (
    <tr
      ref={setNodeRef}
      data-song-draggable={!disabled || undefined}
      data-song-dragging={isDragging || undefined}
      onMouseDown={(event) => {
        if (
          !(event.target instanceof Element) ||
          !event.target.closest("button, a:not([data-song-link])")
        )
          listeners?.onMouseDown?.(event);
      }}
      onTouchStart={(event) => {
        if (
          !(event.target instanceof Element) ||
          !event.target.closest("button, a:not([data-song-link])")
        )
          listeners?.onTouchStart?.(event);
      }}
    >
      {children}
    </tr>
  );
}

export function SongLibraryDragContext({
  children,
  hasFolders,
}: {
  children: ReactNode;
  hasFolders: boolean;
}) {
  const sidebar = useSidebar();
  const openedSidebar = useRef(false);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 220, tolerance: 8 },
    }),
  );
  function restoreSidebar() {
    if (openedSidebar.current) sidebar?.setOpen(false, false);
    openedSidebar.current = false;
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={() => {
        if (hasFolders && sidebar && !sidebar.open) {
          openedSidebar.current = true;
          sidebar.setOpen(true, false);
        }
      }}
      onDragCancel={restoreSidebar}
      onDragEnd={restoreSidebar}
    >
      {children}
    </DndContext>
  );
}

function SongLibraryRoot({ href }: { href: string }) {
  const { setNodeRef, isOver } = useDroppable({ id: libraryRootDropId });
  return (
    <a
      ref={setNodeRef}
      className="song-library-root"
      href={href}
      draggable={false}
      data-song-drop-target={isOver || undefined}
      onClick={(event) => followAppLink(event, false)}
    >
      {tr("Songs")}
    </a>
  );
}

export function SongLibraryTable({
  songs,
  folders,
  editable,
  createFolder,
  moveSong,
  hidden,
  busy: loading,
  trash,
  add,
  params,
  canOpenPlans,
}: {
  songs: SongLibraryEntry[];
  folders: SongFolder[];
  editable: boolean;
  createFolder: (name: string) => Promise<SongFolder>;
  moveSong: (id: string, folderId: string | null) => Promise<void>;
  hidden: boolean;
  busy: boolean;
  trash: boolean;
  add?: { label: string; href: string };
  params: URLSearchParams;
  canOpenPlans: boolean;
}) {
  const small = useSidebar()?.small;
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const busy = loading || working;
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [name, setName] = useState("");
  const [dragging, setDragging] = useState<{
    song: SongLibraryEntry;
    columns: number[];
    width: number;
  }>();
  const columns: Column[] = [
    { key: "name", label: tr("Name"), value: (s) => s.title },
    { key: "author", label: tr("Author"), value: (s) => s.author || null },
    { key: "length", label: tr("Length"), value: (s) => s.shortestSeconds },
    {
      key: "tags",
      label: tr("Tags"),
      value: (s) => s.tags?.map(({ name }) => name).join(", ") || null,
    },
    {
      key: "resources",
      label: tr("Resources"),
      value: (s) => Number(s.hasPdf) + Number(s.hasTracks) * 2,
      descending: true,
    },
    {
      key: "last",
      label: tr("Last scheduled"),
      value: (s) => s.lastScheduled,
      descending: true,
    },
    {
      key: "count",
      label: tr("Total times scheduled"),
      value: (s) => s.timesScheduled,
      descending: true,
    },
  ];
  const collator = new Intl.Collator(getLanguage(), {
    numeric: true,
    sensitivity: "base",
  });
  const date = new Intl.DateTimeFormat(getLanguage(), { dateStyle: "medium" });
  const column =
    columns.find(({ key }) => key === params.get("sort")) ?? columns[0];
  const direction = params.get("direction");
  const descending =
    direction === "desc" || (direction !== "asc" && Boolean(column.descending));
  const query = params.get("q") ?? "";
  const author = params.get("author") ?? "";
  const tagFilter = params.get("tag") ?? "";
  const activeFilters = [
    { key: "author", label: tr("Author: {v0}", { v0: author }), value: author },
    { key: "tag", label: tr("Tag: {v0}", { v0: tagFilter }), value: tagFilter },
  ].filter(({ value }) => value);
  const requestedDays = Number(params.get("unscheduledDays"));
  const days = recencyOptions.includes(requestedDays) ? requestedDays : 0;
  const listPath = trash ? "/songs?trash=1" : "/songs";
  const folder = folders.find(({ id }) => id === params.get("folder"));
  const filtering = !!(query.trim() || author || tagFilter || days);
  const columnCount = columns.length + 1;

  function viewHref(values: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return songLibraryHref(listPath, next);
  }
  function updateView(
    values: Record<string, string>,
    mode: "push" | "replace" = "push",
  ) {
    openAppRoute(viewHref(values), mode);
  }
  async function changeFolder(change: () => Promise<void>) {
    setWorking(true);
    setError("");
    try {
      await change();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setWorking(false);
    }
  }

  function submitFolder() {
    return changeFolder(async () => {
      const created = await createFolder(name);
      openAppRoute(songFolderHref(created.id, params));
      setCreatingFolder(false);
    });
  }

  const words = searchText(query).trim().split(/\s+/);
  const cutoff = days > 0 ? calendarCutoff(days) : null;
  const visible = songs
    .filter((song) => {
      const text = searchText(
        [
          song.title,
          song.author,
          ...(song.tags ?? []).map(({ name }) => name),
        ].join(" "),
      );
      return (
        (trash ||
          filtering ||
          (song.folderId ?? null) === (folder?.id ?? null)) &&
        words.every((word) => text.includes(word)) &&
        (!author || song.author === author) &&
        (!tagFilter || song.tags?.some(({ name }) => name === tagFilter)) &&
        (!cutoff || !song.lastScheduled || song.lastScheduled < cutoff)
      );
    })
    .sort((a, b) => {
      const left = column.value(a);
      const right = column.value(b);
      if (left === null && right !== null) return 1;
      if (left !== null && right === null) return -1;
      const byValue =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : collator.compare(String(left ?? ""), String(right ?? ""));
      return (
        (descending ? -byValue : byValue) ||
        collator.compare(a.title, b.title) ||
        a.id.localeCompare(b.id)
      );
    });

  function songCells(song: SongLibraryEntry) {
    const href = songLibraryHref(
      trash ? "/songs?trash=" + song.id : "/songs/" + song.id,
      params,
    );
    const shortest = formatSongDuration(song.shortestSeconds);
    const length =
      shortest && song.shortestSeconds !== song.longestSeconds
        ? shortest + "–" + formatSongDuration(song.longestSeconds)
        : shortest;
    const lastScheduled = song.lastScheduled && (
      <time dateTime={song.lastScheduled}>
        {date.format(new Date(song.lastScheduled + "T00:00:00"))}
      </time>
    );
    return (
      <>
        <td>
          <a
            className="song-library-cover-link"
            href={href}
            draggable={false}
            data-song-link
            aria-label={tr("Open {v0}", { v0: song.title })}
            onClick={(event) => followAppLink(event, false)}
          >
            <AlbumArtwork covers={song.albumArt ?? []} size="song" />
          </a>
        </td>
        <td>
          <a
            className="song-library-name"
            href={href}
            draggable={false}
            data-song-link
            onClick={(event) => followAppLink(event, false)}
          >
            {song.title}
          </a>
          {!trash && filtering && song.folderId && (
            <small className="song-folder-result">
              {folders.find(({ id }) => id === song.folderId)?.name}
            </small>
          )}
        </td>
        <td>
          {song.author ? (
            <button
              type="button"
              className="song-library-author"
              title={tr("Filter by author {v0}", {
                v0: song.author,
              })}
              onClick={() => updateView({ author: song.author })}
            >
              {song.author}
            </button>
          ) : (
            "—"
          )}
        </td>
        <td className="song-library-number">{length || "—"}</td>
        <td>
          <div className="song-library-tags">
            {song.tags?.map((tag) => (
              <LibraryTagChip
                key={tag.name}
                tag={tag}
                label={tr("Filter by tag {v0}", { v0: tag.name })}
                action={() => updateView({ tag: tag.name })}
              />
            ))}
          </div>
        </td>
        <td>
          <div className="song-library-tags">
            {song.hasPdf && (
              <span
                className="library-tag-chip"
                role="img"
                aria-label={tr("PDFs available")}
                title={tr("PDFs available")}
              >
                <AppIcon name="lyricsSheet" />
              </span>
            )}
            {song.hasTracks && (
              <span
                className="library-tag-chip"
                role="img"
                aria-label={tr("Tracks available")}
                title={tr("Tracks available")}
              >
                <AppIcon name="music" />
              </span>
            )}
          </div>
        </td>
        <td className="song-library-date">
          {lastScheduled && canOpenPlans && song.lastScheduledServiceId ? (
            <a
              href={"/plans/services/" + song.lastScheduledServiceId}
              onClick={(event) => followAppLink(event, false)}
            >
              {lastScheduled}
            </a>
          ) : (
            lastScheduled || "—"
          )}
        </td>
        <td className="song-library-number">{song.timesScheduled}</td>
      </>
    );
  }

  useDndMonitor({
    onDragStart({ active, activatorEvent }) {
      const song = songs.find(({ id }) => id === active.id);
      const row =
        activatorEvent.target instanceof Element
          ? activatorEvent.target.closest("tr")
          : null;
      if (!song || !row) return;
      setDragging({
        song,
        width: row.getBoundingClientRect().width,
        columns: Array.from(
          row.cells,
          (cell) => cell.getBoundingClientRect().width,
        ),
      });
    },
    onDragCancel: () => setDragging(undefined),
    onDragEnd({ active, over }) {
      setDragging(undefined);
      if (!editable || busy || !over) return;
      const song = songs.find(({ id }) => id === active.id);
      const destination =
        over.id === libraryRootDropId || over.id === "songs"
          ? null
          : folders.find(({ id }) => id === over.id)?.id;
      if (
        song &&
        destination !== undefined &&
        destination !== (song.folderId ?? null)
      )
        void changeFolder(() => moveSong(song.id, destination));
    },
  });

  const timeFilter = (
    <select
      className="song-library-time-filter"
      aria-label={tr("Not scheduled within")}
      value={days}
      onChange={(event) =>
        updateView({
          unscheduledDays: event.target.value === "0" ? "" : event.target.value,
        })
      }
    >
      <option value={0}>{tr("Not scheduled within")}</option>
      {recencyOptions.map((days) => (
        <option key={days} value={days}>
          {tr("Not scheduled within {v0} days", { v0: days })}
        </option>
      ))}
    </select>
  );

  return (
    <section
      hidden={hidden}
      className="song-library-table-page"
      aria-label={tr("Songs")}
    >
      <WorkspaceListHeader
        label={
          folder && !trash ? (
            <>
              <SongLibraryRoot href={songFolderHref("", params)} />
              {" \\ "}
              <span aria-current="page">{folder.name}</span>
            </>
          ) : (
            tr(trash ? "Trashed songs" : "Songs")
          )
        }
        add={add}
        busy={busy}
        beforeAdd={
          editable &&
          !folder && (
            <button
              type="button"
              className={small ? "secondary song-folder-icon" : "secondary"}
              aria-label={tr("New folder")}
              title={small ? tr("New folder") : undefined}
              disabled={busy}
              onClick={() => {
                setError("");
                setName("");
                setCreatingFolder(true);
              }}
            >
              <AppIcon name="folder" /> {!small && tr("New folder")}
            </button>
          )
        }
        tools={
          <>
            {!small && timeFilter}
            <input
              className="workspace-name-search"
              type="search"
              aria-label={tr("Find a song")}
              placeholder={tr("Title, author, or tag")}
              value={query}
              onChange={(event) =>
                updateView({ q: event.target.value }, "replace")
              }
            />
            {small && (
              <WorkspaceFilters active={days > 0}>
                {timeFilter}
              </WorkspaceFilters>
            )}
          </>
        }
      />
      {error && !creatingFolder && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {activeFilters.length > 0 && (
        <div className="song-library-toolbar song-library-tags">
          {activeFilters.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              className="library-tag-chip"
              aria-label={tr("Clear filter {v0}", { v0: label })}
              onClick={() => updateView({ [key]: "" })}
            >
              {label}
              <AppIcon name="close" />
            </button>
          ))}
        </div>
      )}
      <div className="song-library-table-scroll" aria-busy={busy} tabIndex={0}>
        <table
          className="song-library-table"
          aria-label={tr(trash ? "Trashed songs" : "Songs")}
        >
          <thead>
            <tr>
              <th scope="col" aria-label={tr("Art")} />
              {columns.map(({ key, label, descending: defaultDescending }) => (
                <th
                  key={key}
                  scope="col"
                  aria-sort={
                    column.key === key
                      ? descending
                        ? "descending"
                        : "ascending"
                      : undefined
                  }
                >
                  <button
                    type="button"
                    onClick={() =>
                      updateView(
                        {
                          sort: key,
                          direction: (
                            column.key === key ? !descending : defaultDescending
                          )
                            ? "desc"
                            : "asc",
                        },
                        "replace",
                      )
                    }
                  >
                    {label}
                    {column.key === key && (
                      <AppIcon
                        name={descending ? "chevronDown" : "chevronUp"}
                      />
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((song) => {
              return (
                <SongDragRow
                  key={song.id}
                  song={song}
                  disabled={!editable || busy}
                >
                  {songCells(song)}
                </SongDragRow>
              );
            })}
            {!visible.length && !busy && (
              <tr>
                <td colSpan={columnCount}>{tr("No songs found.")}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <DragOverlay dropAnimation={null}>
        {dragging && (
          <table
            className="song-library-table song-library-drag-preview"
            style={{ width: dragging.width }}
            aria-hidden="true"
            inert
          >
            <colgroup>
              {dragging.columns.map((width, index) => (
                <col key={index} style={{ width }} />
              ))}
            </colgroup>
            <tbody>
              <tr>{songCells(dragging.song)}</tr>
            </tbody>
          </table>
        )}
      </DragOverlay>
      <ModalPresence>
        {creatingFolder && editable && !hidden && (
          <Modal
            title={tr("New folder")}
            close={() => {
              setCreatingFolder(false);
              setError("");
            }}
            busy={busy}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submitFolder();
              }}
            >
              <label>
                {tr("Name")}
                <input
                  autoFocus
                  required
                  maxLength={100}
                  value={name}
                  disabled={busy}
                  onChange={(event) => setName(event.currentTarget.value)}
                />
              </label>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <div className="modal-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    setCreatingFolder(false);
                    setError("");
                  }}
                >
                  {tr("Cancel")}
                </button>
                <button disabled={busy || !name.trim()}>
                  {tr("Create folder")}
                </button>
              </div>
            </form>
          </Modal>
        )}
      </ModalPresence>
    </section>
  );
}
