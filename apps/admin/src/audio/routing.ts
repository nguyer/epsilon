import { t as tr } from "../i18n";
import {
  outputRouteInput,
  type OutputRoute,
  type Resource,
  type PartRouting,
  type ArrangementAudioPreferences,
} from "@church/music-model";
export const routeValue = (route: OutputRoute) =>
  route.kind === "mono"
    ? `mono:${route.channel}`
    : `stereo:${route.firstChannel}`;
export function parseRoute(value: string): OutputRoute {
  const [kind, index] = value.split(":");
  return outputRouteInput.parse(
    kind === "mono"
      ? { kind, channel: Number(index) }
      : { kind, firstChannel: Number(index) },
  );
}
export function routeAvailable(route: OutputRoute, channels: number) {
  const first = route.kind === "mono" ? route.channel : route.firstChannel;
  return first >= 0 && first + (route.kind === "stereo" ? 1 : 0) < channels;
}
export const fallbackRoute = (channels: number): OutputRoute =>
  channels >= 2
    ? { kind: "stereo", firstChannel: 0 }
    : { kind: "mono", channel: 0 };
export function preferredRoute(
  resource: Resource,
  defaults: PartRouting,
  personal: ArrangementAudioPreferences,
): OutputRoute {
  return (
    personal.tracks[resource.id]?.route ??
    defaults[resource.part ?? "unassigned"] ?? {
      kind: "stereo",
      firstChannel: 0,
    }
  );
}
export function playbackRoute(preferred: OutputRoute, channels: number) {
  return routeAvailable(preferred, channels)
    ? preferred
    : fallbackRoute(channels);
}
export const routeLabel = (route: OutputRoute) =>
  route.kind === "mono"
    ? tr("Mono {v0}", { v0: route.channel + 1 })
    : tr("Stereo {v0}–{v1}", {
        v0: route.firstChannel + 1,
        v1: route.firstChannel + 2,
      });
