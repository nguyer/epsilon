import { collection, nativeFiles } from "../platform/files";
import { t as tr } from "../i18n";
export function accountStore<Account extends { attachments?: never }>(
  name: string,
  index: string,
  empty: () => Account,
) {
  const native = collection<Account>("services", index);
  let opening: Promise<IDBDatabase> | undefined;
  return function store<T>(
    user: string,
    change: (account: Account) => T,
    write = false,
  ): Promise<T> {
    if (nativeFiles)
      return native((rows) => {
        const account = rows.get(user) ?? empty();
        const result = change(account);
        if (write) rows.set(user, account);
        return result;
      });
    opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("accounts");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return opening.then(
      (db) =>
        new Promise<T>((resolve, reject) => {
          const tx = db.transaction(
            "accounts",
            write ? "readwrite" : "readonly",
          );
          const table = tx.objectStore("accounts"),
            get = table.get(user);
          let result: T;
          get.onsuccess = () => {
            try {
              const account: Account = get.result ?? empty();
              result = change(account);
              if (write) table.put(account, user);
            } catch (error) {
              reject(error);
              tx.abort();
            }
          };
          tx.oncomplete = () => resolve(result);
          tx.onabort = () =>
            reject(
              tx.error ??
                new Error(tr("Could not save changes on this device.")),
            );
        }),
    );
  };
}
