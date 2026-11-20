import {
  partRoutingInput,
  type PartRouting,
  type ArrangementAudioPreferences,
  type Resource,
  type RehearsalMix,
} from "@church/music-model";
import { loadPartRoutes } from "./preferences";
import { preferredRoute, playbackRoute } from "./routing";
export type ReconnectSnapshot = {
  position: number;
  defaults: PartRouting;
  arrangement: ArrangementAudioPreferences;
};
export async function reconnectPreferences(
  snapshot: ReconnectSnapshot,
  refresh = loadPartRoutes,
): Promise<ReconnectSnapshot> {
  try {
    const latest = await refresh();
    return { ...snapshot, defaults: partRoutingInput.parse(latest.routes) };
  } catch {
    // A network failure must not prevent reconnecting with the last known mix.
    return snapshot;
  }
}
export function mixForOutputs(
  stems: Resource[],
  preferences: Pick<ReconnectSnapshot, "defaults" | "arrangement">,
  channels: number,
): RehearsalMix {
  return {
    master: preferences.arrangement.master,
    tracks: Object.fromEntries(
      stems.map((stem) => [
        stem.id,
        {
          volume: preferences.arrangement.tracks[stem.id]?.volume ?? 1,
          muted: preferences.arrangement.tracks[stem.id]?.muted ?? false,
          route: playbackRoute(
            preferredRoute(stem, preferences.defaults, preferences.arrangement),
            channels,
          ),
        },
      ]),
    ),
  };
}
