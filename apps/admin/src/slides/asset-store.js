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
      cursor.result.delete();
      cursor.result.continue();
    };
  });
}

export function cachedAsset(url, touchInterval = 0) {
  return transaction((store) => {
    const request = store.get(url);
    let blob;
    request.onsuccess = () => {
      const entry = request.result;
      if (!entry) return;
      const now = Date.now();
      if (now - entry.accessed >= lifetime) {
        store.delete(url);
        return;
      }
      blob = entry.blob;
      if (now - entry.accessed >= touchInterval)
        store.put({ ...entry, accessed: now });
    };
    return () => blob;
  });
}
