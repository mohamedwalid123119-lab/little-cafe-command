// Durable local storage for the till when the network is gone.
//
// IndexedDB rather than localStorage: a queue of sales has to survive a reload
// and must not be capped at a few megabytes or lost to one bad JSON parse.

const DB_NAME = "cafeos-offline";
const DB_VERSION = 2;

export const SALES_STORE = "sales";
export const SHIFTS_STORE = "shifts";
export const CACHE_STORE = "cache";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("هذا المتصفح لا يدعم التخزين المحلي."));
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SALES_STORE))
          db.createObjectStore(SALES_STORE, { keyPath: "id" });
        if (!db.objectStoreNames.contains(SHIFTS_STORE))
          db.createObjectStore(SHIFTS_STORE, { keyPath: "id" });
        if (!db.objectStoreNames.contains(CACHE_STORE)) db.createObjectStore(CACHE_STORE);
      };
      request.onsuccess = () => {
        // Ask the browser not to evict the queue under storage pressure. A till
        // that loses its sales when the phone is full is worse than one that
        // never queued them.
        try {
          void navigator.storage?.persist?.();
        } catch {
          // A browser without persistent storage keeps the queue best-effort.
        }
        resolve(request.result);
      };
      request.onerror = () => reject(request.error ?? new Error("تعذر فتح التخزين المحلي."));
    });
  }
  return dbPromise;
}

function run<T>(
  store: string,
  mode: IDBTransactionMode,
  work: (objectStore: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(store, mode);
        const request = work(transaction.objectStore(store));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("تعذر تنفيذ عملية التخزين."));
      }),
  );
}

export function putRecord<T>(store: string, value: T, key?: IDBValidKey): Promise<IDBValidKey> {
  return run(store, "readwrite", (objectStore) =>
    key === undefined ? objectStore.put(value) : objectStore.put(value, key),
  );
}

export function getRecord<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  return run<T | undefined>(
    store,
    "readonly",
    (objectStore) => objectStore.get(key) as IDBRequest<T | undefined>,
  );
}

export function getAllRecords<T>(store: string): Promise<T[]> {
  return run<T[]>(store, "readonly", (objectStore) => objectStore.getAll() as IDBRequest<T[]>);
}

export function deleteRecord(store: string, key: IDBValidKey): Promise<void> {
  return run(
    store,
    "readwrite",
    (objectStore) => objectStore.delete(key) as IDBRequest<undefined>,
  ).then(() => undefined);
}

/**
 * Runs a read that the till needs on screen, and keeps the last good answer so
 * the same screen can open with no connection. Offline it returns the snapshot
 * instead of throwing, which is what keeps the product grid usable.
 */
export function cachedRead<T>(key: string, read: () => Promise<T>): () => Promise<T> {
  return async () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      const cached = await getRecord<T>(CACHE_STORE, key);
      if (cached !== undefined) return cached;
    }
    try {
      const value = await read();
      try {
        await putRecord(CACHE_STORE, value, key);
      } catch {
        // A full or blocked device must not fail the read that just succeeded.
      }
      return value;
    } catch (error) {
      const cached = await getRecord<T>(CACHE_STORE, key);
      if (cached !== undefined) return cached;
      throw error;
    }
  };
}
