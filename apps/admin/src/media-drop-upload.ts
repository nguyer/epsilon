// Snapshot entries during the drop event; browsers hide DataTransfer items afterwards.
type Entry = {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  file?: (
    success: (file: File) => void,
    failure: (error: DOMException) => void,
  ) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: Entry[]) => void,
      failure: (error: DOMException) => void,
    ) => void;
  };
};
export async function readMediaDrop(data: DataTransfer) {
  const entries = Array.from(data.items ?? []).map(
    (i) => i.webkitGetAsEntry?.() as Entry | null,
  );
  const fallback = Array.from(data.files);
  const files: { file: File; path: string[] }[] = [],
    folders: string[][] = [];
  async function walk(entry: Entry, path: string[]) {
    if (entry.isFile && entry.file) {
      const file = await new Promise<File>((resolve, reject) =>
        entry.file!(resolve, reject),
      );
      files.push({ file, path });
    } else if (entry.isDirectory && entry.createReader) {
      const next = [...path, entry.name];
      folders.push(next);
      const reader = entry.createReader();
      // Directory readers can return multiple batches, not just the first hundred files.
      while (true) {
        const batch = await new Promise<Entry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        );
        if (!batch.length) break;
        for (const child of batch) await walk(child, next);
      }
    }
  }
  if (entries.some(Boolean))
    for (const entry of entries) {
      if (entry) await walk(entry, []);
    }
  else for (const file of fallback) files.push({ file, path: [] });
  return { files, folders };
}
