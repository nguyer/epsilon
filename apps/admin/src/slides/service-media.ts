import { translate, type Language } from "@church/i18n";
import type { Room } from "@church/slides-model";

export type ServiceDrop = { files: File[]; service: Room["service"] };

function segment(name: string) {
  return name
    .trim()
    .replace(/[\\/\x00-\x1f]/g, "-")
    .replace(/^\.{1,2}$/, "-")
    .slice(0, 100)
    .replace(/[\ud800-\udbff]$/, "")
    .trimEnd();
}

export function serviceMediaPath(
  service: Room["service"],
  defaultLanguage: Language,
) {
  const prefix = service.serviceDate ? service.serviceDate + "-" : "";
  return [
    translate(defaultLanguage, "Services"),
    ...(service.serviceTypeName ? [segment(service.serviceTypeName)] : []),
    segment(prefix + service.title.trim()),
  ];
}

type Folder = { id: string; name: string };
export async function ensureServiceFolder(
  path: ReturnType<typeof serviceMediaPath>,
  list: (parent: string | null) => Promise<Folder[]>,
  create: (name: string, parent: string | null) => Promise<Folder>,
) {
  let parent: string | null = null;
  for (const name of path) {
    const find = async (): Promise<Folder | undefined> =>
      (await list(parent)).find(
        (f) => f.name.toLowerCase() === name.toLowerCase(),
      );
    let folder = await find();
    if (!folder) {
      try {
        folder = await create(name, parent);
      } catch (error) {
        // Another editor may have created the same folder in the meantime.
        folder = await find();
        if (!folder) throw error;
      }
    }
    parent = folder.id;
  }
  return parent;
}

// A child upload target handles the event first. Otherwise keep external files
// from navigating away from Slides, including over the view-only controller.
export function rejectUnhandledFiles(
  event: Pick<Event, "preventDefault" | "defaultPrevented"> & {
    dataTransfer: Pick<DataTransfer, "types" | "dropEffect">;
  },
) {
  if (event.defaultPrevented || !event.dataTransfer.types.includes("Files"))
    return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "none";
}
