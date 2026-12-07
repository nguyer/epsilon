import { z } from "zod";
import { musicalKeyInput } from "@church/music-model";
export const serviceInput = z
  .object({
    title: z.string().trim().min(1).max(200),
    serviceDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine((value) => {
        const d = new Date(value + "T00:00:00Z");
        return (
          Number(value.slice(0, 4)) > 0 &&
          !Number.isNaN(d.getTime()) &&
          d.toISOString().slice(0, 10) === value
        );
      }, "Choose a valid calendar date")
      .nullable(),
    isTemplate: z.boolean().default(false),
    serviceTypeId: z.string().uuid().nullable().default(null),
    startTime: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
      .default(null),
    location: z.string().trim().max(200).default(""),
    notes: z.string().max(20000).default(""),
  })
  .strict();
export const revisionInput = z.number().int().min(1);
export const serviceUpdateInput = serviceInput.extend({
  revision: revisionInput,
});
export const itemKinds = [
  "song",
  "prayer",
  "reading",
  "announcement",
  "message",
  "other",
] as const;
export const serviceItemInput = z
  .object({
    kind: z.enum(itemKinds),
    placeholder: z.boolean().optional(),
    title: z.string().trim().max(200).default(""),
    arrangementId: z.string().uuid().nullable().default(null),
    scheduledKey: musicalKeyInput.nullable().optional(),
    notes: z.string().max(20000).default(""),
    durationMinutes: z.number().int().min(0).max(240).default(0),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.kind === "song" && !item.arrangementId && !item.placeholder)
      ctx.addIssue({
        code: "custom",
        message: "Choose an arrangement",
        path: ["arrangementId"],
      });
    if (item.placeholder && (item.kind !== "song" || item.arrangementId))
      ctx.addIssue({
        code: "custom",
        message: "Only an unassigned song can be a placeholder",
      });
    if (item.kind !== "song" && item.arrangementId)
      ctx.addIssue({
        code: "custom",
        message: "Only songs can reference arrangements",
        path: ["arrangementId"],
      });
    if (
      item.scheduledKey &&
      (!item.arrangementId || item.kind !== "song" || item.placeholder)
    )
      ctx.addIssue({
        code: "custom",
        message: "Only an assigned song can have a scheduled key",
        path: ["scheduledKey"],
      });
    if (item.kind !== "song" && !item.title)
      ctx.addIssue({
        code: "custom",
        message: "Enter an item title",
        path: ["title"],
      });
  });
export const itemMutationInput = z
  .object({ revision: revisionInput, item: serviceItemInput })
  .strict();
export const orderInput = z
  .object({
    revision: revisionInput,
    itemIds: z.array(z.string().uuid()).max(200),
  })
  .strict()
  .refine(
    (value) => new Set(value.itemIds).size === value.itemIds.length,
    "Item order cannot contain duplicates",
  );
export type ServiceInput = z.infer<typeof serviceInput>;
export type ServiceItemInput = z.infer<typeof serviceItemInput>;
export type ServicePlan = Omit<ServiceInput, "isTemplate" | "serviceTypeId"> & {
  isTemplate?: boolean;
  serviceTypeId?: string | null;
  id: string;
  revision: number;
  updatedAt: string;
  archivedAt: string | null;
  staffingStatus?: StaffingStatus;
};
export type ServiceItem = ServiceItemInput & {
  albumArtVersion?: string | null;
  id: string;
  serviceId: string;
  position: number;
  songId: string | null;
  songTitle: string | null;
  arrangementName: string | null;
  musicalKey: string | null;
};
export type ServiceDetail = ServicePlan & { items: ServiceItem[] };

export type ServiceType = {
  id: string;
  name: string;
  defaultThemeId: string;
  revision: number;
};

export type StaffingStatus =
  "empty" | "unassigned" | "unconfirmed" | "declined" | "confirmed";
export type AssignmentStatus = "Unconfirmed" | "Confirmed" | "Declined";
export type StaffingSlot = {
  id: string;
  serviceGroupId: string;
  roleId: string;
  userId: string | null;
  status: AssignmentStatus;
  revision: number;
};
export type StaffingDetail = {
  revision: number;
  groups: { id: string; groupId: string; name: string }[];
  slots: StaffingSlot[];
};
export function staffingStatus(
  slots: { userId: string | null; status: string }[],
): StaffingStatus {
  if (!slots.length) return "empty";
  if (slots.some((s) => s.userId && s.status === "Declined")) return "declined";
  if (slots.some((s) => !s.userId)) return "unassigned";
  if (slots.some((s) => s.status !== "Confirmed")) return "unconfirmed";
  return "confirmed";
}
