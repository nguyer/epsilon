import { t as tr } from "./i18n";
export type UploadProgress = { index: number; total: number; name: string };
export async function uploadResources<T extends { name: string }>(
  files: readonly T[],
  upload: (file: T) => Promise<unknown>,
  progress: (value: UploadProgress) => void,
): Promise<{ failed: T[]; errors: string[] }> {
  const failed: T[] = [],
    errors: string[] = [];
  for (const [index, file] of files.entries()) {
    progress({ index: index + 1, total: files.length, name: file.name });
    try {
      await upload(file);
    } catch (error) {
      failed.push(file);
      errors.push(
        tr("{v0}: {v1}", {
          v0: file.name,
          v1: error instanceof Error ? error.message : "Upload failed.",
        }),
      );
    }
  }
  return { failed, errors };
}
