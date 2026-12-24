/**
 * Minimal IndexedDB Sector Store for SnowBoard-M1 UFS Block Storage
 * Persists 512-byte sectors keyed by integer LBA inside the Web Worker.
 * Gracefully degrades to memory-only mode when IndexedDB is unavailable.
 */

const DB_NAME = 'snowboard-m1-ufs';
const DB_VERSION = 1;
const STORE_NAME = 'sectors';

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export class UfsIndexedDbStore {
  private dbPromise: Promise<IDBDatabase | null>;

  constructor() {
    this.dbPromise = openDb();
  }

  public async loadAllSectors(): Promise<{
    available: boolean;
    sectors: Array<{ lba: number; data: Uint8Array }>;
  }> {
    const db = await this.dbPromise;
    if (!db) {
      return { available: false, sectors: [] };
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const out: Array<{ lba: number; data: Uint8Array }> = [];
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve({ available: true, sectors: out });
            return;
          }
          const lba = typeof cursor.key === 'number' ? cursor.key : Number(cursor.key);
          const val = cursor.value;
          if (Number.isInteger(lba) && val instanceof ArrayBuffer) {
            out.push({ lba, data: new Uint8Array(val) });
          } else if (Number.isInteger(lba) && ArrayBuffer.isView(val)) {
            const copy = new Uint8Array(val.byteLength);
            copy.set(new Uint8Array(val.buffer, val.byteOffset, val.byteLength));
            out.push({ lba, data: copy });
          }
          cursor.continue();
        };
        req.onerror = () => resolve({ available: false, sectors: [] });
      } catch {
        resolve({ available: false, sectors: [] });
      }
    });
  }

  public putSector(lba: number, data: Uint8Array): void {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    void this.dbPromise.then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(copy.buffer, lba);
      } catch {
        // Ignore transient storage quota / private mode failures
      }
    });
  }
}
