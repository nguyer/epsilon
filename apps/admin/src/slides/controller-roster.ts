import { validProgress, type Readiness } from "./preflight";
import type { DeviceLabel } from "./local-trust";

export type AudioRole = { presentation: boolean; music: boolean };
// Sample playback only when sharing begins. A loaded or paused track alone
// shouldn't opt the host into preparing the service's music.
export function sharingAudioRole(
  hosting: boolean,
  playing = false,
  overrides: Partial<AudioRole> = {},
): AudioRole {
  return { presentation: hosting, music: hosting && playing, ...overrides };
}

export function audioRole(value: unknown): AudioRole | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    !("presentation" in value) ||
    typeof value.presentation !== "boolean" ||
    !("music" in value) ||
    typeof value.music !== "boolean"
  )
    return;
  return { presentation: value.presentation, music: value.music };
}
export type WaitingDevice = DeviceLabel & { slot: number; outputId?: string };
export type ControllerRoster = {
  charts?: {
    slot: number;
    device: DeviceLabel;
    eligible: boolean;
    assigned: boolean;
  }[];
  hostAudio?: AudioRole;
  hostProgress?: Readiness;
  reconnecting?: WaitingDevice[];
  controllers: (DeviceLabel & {
    slot?: number;
    outputId?: string;
    audio?: AudioRole;
    backup?: boolean;
    progress?: Readiness;
  })[];
  self: number;
};

// Share display information only. Identify the recipient by position even
// when several controllers have identical names and device types.
export function controllerLabels(devices: DeviceLabel[]): DeviceLabel[] {
  return devices.map(({ name, displayName, kind }) => ({
    name,
    displayName,
    kind,
  }));
}
export function isOutputId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64;
}
export function readRoster(message: unknown): ControllerRoster | undefined {
  if (
    !message ||
    typeof message !== "object" ||
    !("controllers" in message) ||
    !("self" in message)
  )
    return;
  const { controllers, self } = message;
  if (
    !Array.isArray(controllers) ||
    controllers.length > 8 ||
    typeof self !== "number" ||
    !Number.isInteger(self) ||
    self < 0 ||
    self >= controllers.length
  )
    return;
  if (
    !controllers.every(
      (d) =>
        d &&
        typeof d.name === "string" &&
        d.name.length <= 48 &&
        (d.displayName === undefined ||
          (typeof d.displayName === "string" && d.displayName.length <= 201)) &&
        (d.outputId === undefined || isOutputId(d.outputId)) &&
        (d.kind === undefined ||
          ["desktop", "phone", "tablet"].includes(d.kind)),
    )
  )
    return;
  const labels: ControllerRoster["controllers"] = controllerLabels(controllers);
  labels.forEach((label, i) => {
    const audio = audioRole(controllers[i].audio);
    if (audio) label.audio = audio;
    if (validProgress(controllers[i].progress))
      label.progress = controllers[i].progress;
    if (controllers[i].outputId) label.outputId = controllers[i].outputId;
    else if (controllers[i].backup === true) label.backup = true;
  });
  const slots = controllers.map((d) => d.slot);
  if (slots.every(Number.isSafeInteger) && new Set(slots).size === slots.length)
    labels.forEach((label, i) => (label.slot = slots[i]));
  const roster: ControllerRoster = { controllers: labels, self };
  if (
    "charts" in message &&
    Array.isArray(message.charts) &&
    message.charts.length <= 8
  )
    roster.charts = message.charts
      .filter(
        (d) =>
          d &&
          Number.isSafeInteger(d.slot) &&
          typeof d.name === "string" &&
          d.name.length <= 48,
      )
      .map((d) => ({
        slot: d.slot,
        eligible: d.eligible === true,
        assigned: d.assigned === true,
        device: {
          name: d.name,
          kind: ["desktop", "tablet", "phone"].includes(d.kind)
            ? d.kind
            : undefined,
          displayName:
            typeof d.displayName === "string"
              ? d.displayName.slice(0, 201)
              : undefined,
        },
      }));
  if ("hostAudio" in message) roster.hostAudio = audioRole(message.hostAudio);
  if ("hostProgress" in message && validProgress(message.hostProgress))
    roster.hostProgress = message.hostProgress;
  if (
    "reconnecting" in message &&
    Array.isArray(message.reconnecting) &&
    message.reconnecting.length <= 8
  ) {
    roster.reconnecting = message.reconnecting
      .filter(
        (d) =>
          d &&
          typeof d.name === "string" &&
          d.name.length <= 48 &&
          Number.isSafeInteger(d.slot),
      )
      .map((d) => ({
        name: d.name,
        slot: d.slot,
        kind: ["desktop", "phone", "tablet"].includes(d.kind)
          ? d.kind
          : undefined,
        displayName:
          typeof d.displayName === "string"
            ? d.displayName.slice(0, 201)
            : undefined,
        outputId: isOutputId(d.outputId) ? d.outputId : undefined,
      }));
  }
  return roster;
}
