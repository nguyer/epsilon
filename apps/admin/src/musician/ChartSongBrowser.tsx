import { useEffect, useState } from "react";
import type {
  ChartArrangementSummary,
  ChartSongSummary,
} from "@church/music-model";
import { AlbumArtwork } from "../AlbumArtwork";
import { api } from "../api";
import { t as tr } from "../i18n";
import { SidebarItemMenu } from "../SidebarItemMenu";
import { SidebarRow } from "../slides/SidebarRow";
import { SlidesIcon } from "../slides/SlidesIcon";
import { musicChoices } from "./chart-music";

export function ChartSongIcon({
  arrangementId,
  version,
}: {
  arrangementId?: string | null;
  version?: string | null;
}) {
  const fallback = (
    <span>
      <SlidesIcon name="song" />
    </span>
  );
  return arrangementId && version ? (
    <AlbumArtwork covers={[{ arrangementId, version }]} fallback={fallback} />
  ) : (
    fallback
  );
}

export function ChartMusicMenu({
  title,
  arrangement,
  selected,
  choose,
}: {
  title: string;
  arrangement: ChartArrangementSummary;
  selected?: string | null;
  choose: (resourceId: string | null) => void;
}) {
  const choices = musicChoices(arrangement);
  if (choices.length < 2) return null;
  return (
    <SidebarItemMenu
      label={tr("Choose music for {v0}", {
        v0: tr("{v0} · {v1}", { v0: title, v1: arrangement.name }),
      })}
      actions={choices.map(({ resourceId, name, musicalKey }) => ({
        id: resourceId ?? "chart",
        label:
          name && musicalKey
            ? tr("{v0} · {v1}", { v0: name, v1: musicalKey })
            : (name ?? tr("Chord chart")),
        selected: resourceId === selected,
        icon: resourceId ? "lyricsSheet" : "book",
        choose: () => choose(resourceId),
      }))}
    />
  );
}

function searchKey(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();
}

export function ChartSongBrowser({
  active,
  offline,
  saved,
  selected,
  arrangementId,
  resourceId,
  choose,
}: {
  active: boolean;
  offline: boolean;
  saved?: ChartSongSummary[];
  selected?: string;
  arrangementId?: string;
  resourceId: string | null;
  choose: (
    id: string,
    arrangementId: string,
    resourceId?: string | null,
  ) => void;
}) {
  const [catalog, setCatalog] = useState<ChartSongSummary[] | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!active || offline) return;
    const controller = new AbortController();
    setError("");
    void api<ChartSongSummary[]>(
      "/songs/charts",
      "GET",
      undefined,
      controller.signal,
    )
      .then((songs) => {
        if (!controller.signal.aborted) setCatalog(songs);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [active, offline]);
  const words = searchKey(search.trim()).split(/\s+/);
  const source = offline ? saved : catalog;
  const visible = source?.flatMap((song) =>
    song.arrangements
      .filter((arrangement) => {
        const text = searchKey(
          `${song.title} ${song.author} ${arrangement.name}`,
        );
        return words.every((word) => text.includes(word));
      })
      .map((arrangement) => ({ song, arrangement })),
  );
  return (
    <div className="charts-song-browser">
      <input
        type="search"
        aria-label={tr("Search songs")}
        placeholder={tr("Search songs")}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="charts-song-list">
        {!offline && error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : !source ? (
          <p className="workspace-list-empty" role="status">
            {tr("Loading songs…")}
          </p>
        ) : (
          <>
            {visible?.map(({ song, arrangement }) => {
              const active =
                selected === song.id && arrangementId === arrangement.id;
              return (
                <div className="sidebar-item-row" key={arrangement.id}>
                  <SidebarRow
                    className="chart-song-row"
                    title={song.title}
                    icon={
                      <ChartSongIcon
                        arrangementId={arrangement.id}
                        version={arrangement.albumArtVersion}
                      />
                    }
                    detail={
                      song.author
                        ? tr("{v0} · {v1}", {
                            v0: arrangement.name,
                            v1: song.author,
                          })
                        : arrangement.name
                    }
                    selected={active}
                    onClick={() => choose(song.id, arrangement.id)}
                  />
                  <ChartMusicMenu
                    title={song.title}
                    arrangement={arrangement}
                    selected={active ? resourceId : undefined}
                    choose={(resourceId) =>
                      choose(song.id, arrangement.id, resourceId)
                    }
                  />
                </div>
              );
            })}
            {!visible?.length && (
              <p className="workspace-list-empty">
                {tr(
                  offline
                    ? "No songs downloaded on this device."
                    : "No songs found.",
                )}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
