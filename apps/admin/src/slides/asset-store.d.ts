export function transaction<T>(
  work: (store: IDBObjectStore) => (() => T) | void,
): Promise<T | undefined>;
export function cachedAsset(
  url: string,
  touchInterval?: number,
): Promise<Blob | undefined>;
export function clearPresentationMedia(
  retained: ReadonlySet<string>,
  removed?: ReadonlySet<string>,
): Promise<void>;
export function cachedAssetRecord(
  url: string,
  touchInterval?: number,
): Promise<{ blob: Blob; version?: string } | undefined>;
export function storeGeneratedThumbnail(
  url: string,
  videoUrl: string,
  blob: Blob,
): Promise<void>;
export function prune(): Promise<void>;
export function putAsset(
  url: string,
  blob: Blob,
  version?: string,
): Promise<boolean | undefined>;
