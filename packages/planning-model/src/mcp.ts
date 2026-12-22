import { z } from "zod";
export const mcpLabels = {
  resourcesWrite: "Upload song resources and create pads",
  songsWrite: "Create and edit songs and arrangements",
  chartsWrite: "Edit ChordPro charts",
  plansWrite: "Create and edit services",
  plans: "Services and templates",
  songs: "Songs and resource details",
  charts: "ChordPro charts",
  history: "Song scheduling history",
  slidesWrite: "Edit slides and backgrounds",
  themesWrite: "Create and edit shared slide themes",
  slides: "Slide text, actions and themes",
  mediaPreviews: "Include Media images and video stills in slide previews",
  mediaWrite: "Upload background images and videos",
  media: "Media folders and file details",
} as const;
export const mcpPermission = z.enum([
  "plans",
  "songs",
  "charts",
  "history",
  "slides",
  "slidesWrite",
  "themesWrite",
  "media",
  "mediaWrite",
  "mediaPreviews",
  "plansWrite",
  "resourcesWrite",
  "songsWrite",
  "chartsWrite",
]);
export type McpPermission = z.infer<typeof mcpPermission>;
export const writeRequirements: Partial<
  Record<McpPermission, McpPermission[]>
> = {
  mediaWrite: ["media"],
  plansWrite: ["plans"],
  slidesWrite: ["slides"],
  themesWrite: ["slides"],
  resourcesWrite: ["songs"],
  songsWrite: ["songs"],
  chartsWrite: ["songs", "songsWrite", "charts"],
};
export const canGrant = (p: McpPermission, selected: McpPermission[]) =>
  writeRequirements[p]?.every((required) => selected.includes(required)) ??
  true;
export const validPermissions = (selected: McpPermission[]) =>
  selected.every((p) => canGrant(p, selected));
export const mcpSettingsInput = z
  .object({
    enabled: z.boolean(),
    origin: z
      .string()
      .trim()
      .max(512)
      .transform((v) => v.replace(/\/$/, ""))
      .refine(
        (v) =>
          !v ||
          (URL.canParse(v) &&
            new URL(v).protocol === "https:" &&
            new URL(v).origin === v),
      ),
    permissions: z.array(mcpPermission).max(mcpPermission.options.length),
    accessMinutes: z.number().int().min(1).max(1440),
    refreshDays: z.number().int().min(1).max(365),
    dynamicRegistration: z.boolean(),
    personalTokens: z.boolean(),
  })
  .strict()
  .refine((s) => validPermissions(s.permissions))
  .refine((s) => !s.enabled || (s.origin && s.permissions.length > 0));
export type McpSettings = z.infer<typeof mcpSettingsInput>;
export type McpClient = {
  id: string;
  name: string;
  kind: string;
  approved: boolean;
  redirects: string[];
};
export type McpConnection = {
  id: string;
  name: string;
  personal: boolean;
  permissions: string[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  legacy: boolean;
};
export type McpAccount = {
  endpoint: string | null;
  available: McpPermission[];
  personalTokens: boolean;
  connections: McpConnection[];
};
