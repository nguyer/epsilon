import type { SongLibraryEntry } from "@church/music-model";
import { AlbumArtwork } from "./AlbumArtwork";
import { AppIcon } from "./AppIcon";
import { WorkspaceListHeader } from "./WorkspaceTable";
import { LibraryTagChip } from "./LibraryTagChip";
import { getLanguage, t as tr } from "./i18n";
import { followAppLink, openAppRoute } from "./routes";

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
  ]) {
    const value = filters.get(key);
    if (value) url.searchParams.set(key, value);
  }
  return url.pathname + url.search;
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

function searchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();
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

export function SongLibraryTable({
  songs,
  hidden,
  busy,
  trash,
  add,
  params,
  canOpenPlans,
}: {
  songs: SongLibraryEntry[];
  hidden: boolean;
  busy: boolean;
  trash: boolean;
  add?: { label: string; href: string };
  params: URLSearchParams;
  canOpenPlans: boolean;
}) {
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

  function updateView(
    values: Record<string, string>,
    mode: "push" | "replace" = "push",
  ) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    openAppRoute(songLibraryHref(listPath, next), mode);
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

  return (
    <section
      hidden={hidden}
      className="song-library-table-page"
      aria-label={tr("Songs")}
    >
      <WorkspaceListHeader
        label={tr(trash ? "Trashed songs" : "Songs")}
        add={add}
        busy={busy}
      />
      <div className="song-library-toolbar song-library-filters">
        <label>
          {tr("Find a song")}
          <input
            type="search"
            value={query}
            onChange={(event) =>
              updateView({ q: event.target.value }, "replace")
            }
            placeholder={tr("Title, author, or tag")}
          />
        </label>
        <label>
          {tr("Not scheduled within")}
          <select
            value={days}
            onChange={(event) =>
              updateView({
                unscheduledDays:
                  event.target.value === "0" ? "" : event.target.value,
              })
            }
          >
            <option value={0}>{tr("Any time")}</option>
            {recencyOptions.map((days) => (
              <option key={days} value={days}>
                {tr("Last {v0} days", { v0: days })}
              </option>
            ))}
          </select>
        </label>
        {activeFilters.length > 0 && (
          <div className="song-library-filter-chips song-library-tags">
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
      </div>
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
                <tr key={song.id}>
                  <td>
                    <a
                      className="song-library-cover-link"
                      href={href}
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
                      onClick={(event) => followAppLink(event, false)}
                    >
                      {song.title}
                    </a>
                  </td>
                  <td>
                    {song.author ? (
                      <button
                        type="button"
                        className="song-library-author"
                        title={tr("Filter by author {v0}", { v0: song.author })}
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
                    {lastScheduled &&
                    canOpenPlans &&
                    song.lastScheduledServiceId ? (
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
                </tr>
              );
            })}
            {!visible.length && !busy && (
              <tr>
                <td colSpan={columns.length + 1}>{tr("No songs found.")}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
