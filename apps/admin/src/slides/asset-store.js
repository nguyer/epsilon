const lifetime = 14 * 24 * 60 * 60 * 1000;
let database;
function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("epsilon-slides-assets", 1);
    request.onupgradeneeded = () => {
      const assets = request.result.createObjectStore("assets", {
        keyPath: "url",
      });
      assets.createIndex("accessed", "accessed");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(() => null);
  return database;
}

export async function transaction(work) {
  const db = await openDatabase();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("assets", "readwrite");
    const result = work(tx.objectStore("assets"));
    tx.oncomplete = () => resolve(result?.());
    tx.onabort = () => reject(tx.error);
  });
}

export function prune() {
  return transaction((store) => {
    const cursor = store
      .index("accessed")
      .openCursor(IDBKeyRange.upperBound(Date.now() - lifetime));
    cursor.onsuccess = () => {
      if (!cursor.result) return;
      if (!cursor.result.value.pending && !cursor.result.value.keep?.length)
        cursor.result.delete();
      cursor.result.continue();
    };
  });
}

export function cachedAssetRecord(url, touchInterval = 0) {
  return transaction((store) => {
    const request = store.get(url);
    let cached;
    request.onsuccess = () => {
      const entry = request.result;
      if (!entry) return;
      const now = Date.now();
      if (
        !entry.pending &&
        !entry.keep?.length &&
        now - entry.accessed >= lifetime
      ) {
        store.delete(url);
        return;
      }
      cached = entry;
      if (now - entry.accessed >= touchInterval)
        store.put({ ...entry, accessed: now });
    };
    return () => cached;
  });
}

export async function cachedAsset(url, touchInterval = 0) {
  return (await cachedAssetRecord(url, touchInterval))?.blob;
}

export function clearPresentationMedia(retained, removed) {
  return transaction((store) => {
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      const url = row.primaryKey;
      if (
        typeof url === "string" &&
        (url.startsWith("/api/media/assets/") ||
          (removed && url.startsWith("/api/slides/fonts/"))) &&
        (!removed || removed.has(url)) &&
        !row.value.pending &&
        !retained.has(url)
      )
        store.delete(url);
      row.continue();
    };
  });
}

export function storeGeneratedThumbnail(url, videoUrl, blob) {
  return transaction((store) => {
    const video = store.getKey(videoUrl);
    video.onsuccess = () => {
      if (!video.result) return;
      const request = store.get(url);
      request.onsuccess = () => {
        if (
          !request.result?.blob?.size ||
          Date.now() - request.result.accessed >= lifetime
        )
          store.put({ url, blob, accessed: Date.now() });
      };
    };
  });
}

export function putAsset(
  url,
  blob,
  version,
  pending = false,
  checksum,
  fingerprint,
) {
  return transaction((store) => {
    const old = store.get(url);
    old.onsuccess = () =>
      store.put({
        url,
        blob,
        version,
        pending,
        checksum,
        fingerprint,
        keep: old.result?.keep,
        accessed: Date.now(),
      });
    return () => true;
  });
}
