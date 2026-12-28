import { accountStore } from "./account-store";
import { exclusive, photoIndex } from "../platform/files";
import { photoThumbnail } from "../platform/avatar";

export type AvatarUser = { id: string; photoVersion?: string | null };
export type DirectorySource = "people" | "scheduling";
export type Photos = Record<string, string>;
type Album = { photos: Photos; attachments?: never };
const store = accountStore<Album>(
  "epsilon-directory-photos",
  photoIndex,
  () => ({ photos: {} }),
);
export const photoKey = (user: AvatarUser) =>
  user.photoVersion ? user.id + ":" + user.photoVersion : "";
export const photoUrl = (source: DirectorySource, user: AvatarUser) =>
  "/api/" +
  source +
  "/users/" +
  encodeURIComponent(user.id) +
  "/photo?v=" +
  encodeURIComponent(user.photoVersion ?? "");
// A page opened while sign-in is warming the cache can show each result
// immediately, without starting another download for the same photo.
const listeners = new Map<string, Set<(photos: Photos) => void>>();
export function watchPhotos(account: string, update: (photos: Photos) => void) {
  const subscribers = listeners.get(account) ?? new Set();
  subscribers.add(update);
  listeners.set(account, subscribers);
  return () => {
    subscribers.delete(update);
    if (!subscribers.size) listeners.delete(account);
  };
}
function publish(account: string, photos: Photos) {
  const subscribers = listeners.get(account);
  if (!subscribers) return;
  const snapshot = { ...photos };
  for (const update of subscribers) update(snapshot);
}
export const readPhotos = (account: string) => store(account, (a) => a.photos);

// Plans omits disabled users. Only the complete directory for this account
// can remove photos of people absent from a refresh.
export function refreshPhotos(
  account: string,
  source: DirectorySource,
  users: AvatarUser[],
  complete: boolean,
  signal: AbortSignal,
  load = photoThumbnail,
) {
  return exclusive("directory-photos-" + account, async () => {
    signal.throwIfAborted();
    const photos = await readPhotos(account);
    publish(account, photos);
    const wanted = new Set(users.map(photoKey));
    const ids = new Set(users.map((u) => u.id));
    let dirty = false;
    for (const key of Object.keys(photos)) {
      if (!wanted.has(key) && (complete || ids.has(key.split(":")[0]))) {
        delete photos[key];
        dirty = true;
      }
    }
    const missing = users.filter((u) => u.photoVersion && !photos[photoKey(u)]);
    let index = 0;
    async function worker() {
      while (!signal.aborted && index < missing.length) {
        const person = missing[index++];
        try {
          const photo = await load(
            photoUrl(source, person),
            AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          );
          if (signal.aborted) return;
          photos[photoKey(person)] = photo;
          dirty = true;
          publish(account, photos);
        } catch {
          // An unavailable photo must not block the rest of the directory.
        }
      }
    }
    await Promise.all([worker(), worker()]);
    if (dirty)
      await store(
        account,
        (a) => {
          a.photos = photos;
        },
        true,
      );
    return photos;
  });
}
