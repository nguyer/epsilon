import { z } from "zod";
export const mcpLabels = {
  plansWrite: "Create and edit services",
  plans: "Services and templates",
  songs: "Songs and resource details",
  charts: "ChordPro charts",
  history: "Song scheduling history",
} as const;
export const mcpPermission = z.enum([
  "plans",
  "songs",
  "charts",
  "history",
  "plansWrite",
]);
export type McpPermission = z.infer<typeof mcpPermission>;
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
    permissions: z.array(mcpPermission).max(5),
    accessMinutes: z.number().int().min(1).max(1440),
    refreshDays: z.number().int().min(1).max(365),
    dynamicRegistration: z.boolean(),
    personalTokens: z.boolean(),
  })
  .strict()
  .refine(
    (s) =>
      !s.permissions.includes("plansWrite") || s.permissions.includes("plans"),
  )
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
