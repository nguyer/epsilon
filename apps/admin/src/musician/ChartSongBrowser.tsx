import { useEffect, useState } from "react";
import type {
  ChartArrangementSummary,
  ChartSongCatalog,
  SongFolder,
  ChartSongSummary,
} from "@church/music-model";
import { AppIcon } from "../AppIcon";
import { SidebarBack } from "../Sidebar";
import { AlbumArtwork } from "../AlbumArtwork";
import { api } from "../api";
import { getLanguage, t as tr } from "../i18n";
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
  const [catalog, setCatalog] = useState<ChartSongCatalog | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!active || offline) return;
    const controller = new AbortController();
    setError("");
    void api<ChartSongCatalog>(
      "/songs/charts?includeFolders=true",
      "GET",
      undefined,
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) setCatalog(result);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [active, offline]);
  const words = searchKey(search.trim()).split(/\s+/).filter(Boolean);
  const source = offline ? saved : catalog?.songs;
  const folderById = new Map<string, SongFolder>();
  if (offline) {
    for (const song of saved ?? []) {
      if (song.folderId && song.folderName)
        folderById.set(song.folderId, {
          id: song.folderId,
          name: song.folderName,
        });
    }
  } else {
    for (const folder of catalog?.folders ?? [])
      folderById.set(folder.id, folder);
  }
  const folders = [...folderById.values()].sort((left, right) =>
    left.name.localeCompare(right.name, getLanguage(), {
      numeric: true,
      sensitivity: "base",
    }),
  );
  const folder = folderId ? folderById.get(folderId) : undefined;
  const visible = source?.flatMap((song) => {
    const home = song.folderId ? folderById.get(song.folderId) : undefined;
    if (!words.length && home?.id !== folder?.id) return [];
    return song.arrangements
      .filter((arrangement) => {
        const text = searchKey(
          `${song.title} ${song.author} ${arrangement.name}`,
        );
        return words.every((word) => text.includes(word));
      })
      .map((arrangement) => ({ song, arrangement }));
  });
  function openFolder(id: string | null) {
    setSearch("");
    setFolderId(id);
  }
  return (
    <div className="charts-song-browser">
      <input
        type="search"
        aria-label={tr("Search songs")}
        placeholder={tr("Search songs")}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {folder && (
        <div className="charts-song-folder-heading">
          <SidebarBack label={tr("Songs")} onClick={() => openFolder(null)} />
          <h2>{folder.name}</h2>
        </div>
      )}
      <div className="charts-song-list" key={folder?.id ?? "root"}>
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
            {!folder &&
              !words.length &&
              folders.map((entry) => (
                <SidebarRow
                  key={entry.id}
                  className="chart-song-row charts-song-folder-row"
                  title={entry.name}
                  detail={null}
                  icon={
                    <span>
                      <AppIcon name="folder" />
                    </span>
                  }
                  selected={false}
                  onClick={() => openFolder(entry.id)}
                />
              ))}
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
            {!visible?.length &&
              (folder || words.length > 0 || !folders.length) && (
                <p className="workspace-list-empty">
                  {tr(
                    offline && !source.length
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
