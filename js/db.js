// Tiny promise wrapper around IndexedDB. All data stays on this device.
const DB_NAME = 'total-health';
const DB_VERSION = 2;
const STORES = ['items', 'days', 'settings', 'lists'];

let dbPromise;

const open = () => {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
};

const run = async (store, mode, fn) => {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const result = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(result?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
};

export const get = (store, key) => run(store, 'readonly', (s) => s.get(key));
export const put = (store, key, value) => run(store, 'readwrite', (s) => s.put(value, key));
export const del = (store, key) => run(store, 'readwrite', (s) => s.delete(key));

// Returns [key, value] pairs whose key starts with prefix (keys are strings).
export const entriesWithPrefix = async (store, prefix) => {
  const db = await open();
  return new Promise((resolve, reject) => {
    const out = [];
    const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
    const req = db.transaction(store).objectStore(store).openCursor(range);
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return resolve(out);
      out.push([cur.key, cur.value]);
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
};

export const clearAll = async () => {
  for (const s of STORES) await run(s, 'readwrite', (st) => st.clear());
};

// Ask the browser to keep our data even when storage runs low.
export const requestPersist = async () => {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
};
