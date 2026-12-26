import {
  musicalKeyLabel,
  type AlbumArt,
  type Song,
  type Pad,
} from "@church/music-model";

export type AudioGroup = {
  kind: "tracks" | "pads";
  id: string;
  name: string;
  detail?: string;
  art?: AlbumArt;
};

export function indexSong(groups: Map<string, AudioGroup>, song: Song) {
  for (const arrangement of song.arrangements) {
    const art = arrangement.albumArtVersion
      ? { arrangementId: arrangement.id, version: arrangement.albumArtVersion }
      : song.albumArt?.find((a) => a.arrangementId === arrangement.id);
    for (const file of arrangement.resources) {
      if (file.kind === "pdf") continue;
      const key = file.musicalKey ?? arrangement.musicalKey;
      groups.set(file.id, {
        kind: "tracks",
        id:
          file.kind === "stem"
            ? "stems:" + arrangement.id + ":" + key
            : "track:" + file.id,
        name: song.title,
        detail: [
          arrangement.name,
          musicalKeyLabel(key),
          file.kind === "practice" ? file.name : "",
        ]
          .filter(Boolean)
          .join(" · "),
        art,
      });
    }
  }
}

export function indexPads(groups: Map<string, AudioGroup>, pads: Pad[]) {
  for (const pad of pads)
    for (const file of pad.resources) {
      const key = file.musicalKey;
      groups.set(file.id, {
        kind: "pads",
        id: "pad:" + (pad.id ?? file.id) + ":" + (key ?? ""),
        name: pad.name,
        detail: key ? musicalKeyLabel(key) : undefined,
      });
    }
}
