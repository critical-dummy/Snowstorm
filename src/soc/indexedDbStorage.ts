/**
 * IndexedDB Persistence Store for SnowBoard-M1 UFS Block Storage & Virtual eSIM NVRAM
 *
 * Guarantees:
 *   - All write/delete methods return Promises settling on transaction commit/abort/error
 *     (never fire-and-forget).
 *   - eSIM NVRAM writes and deletes are serialized in call order.
 *   - Stored eSIM records pass through canonical validateEsimNvramProfile() validation;
 *     corrupt or unsupported-version records are returned untouched and never auto-deleted.
 */

import { type EsimNvramProfile, validateEsimNvramProfile } from './esim';

const DB_NAME = 'snowboard-m1-ufs';
const DB_VERSION = 2;
const STORE_NAME = 'sectors';
const NVRAM_STORE_NAME = 'nvram';
const ESIM_NVRAM_KEY = 'becomm-esim-profile';

export type EsimLoadResult =
  | { available: true; status: 'empty'; profile: null; rawRecord: null; reason: null }
  | { available: true; status: 'ok'; profile: EsimNvramProfile; rawRecord: unknown; reason: null }
  | { available: true; status: 'corrupt'; profile: null; rawRecord: unknown; reason: string }
  | { available: true; status: 'unsupported_version'; profile: null; rawRecord: unknown; reason: string }
  | { available: false; status: 'unavailable'; profile: null; rawRecord: null; reason: string };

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
        if (!db.objectStoreNames.contains(NVRAM_STORE_NAME)) {
          db.createObjectStore(NVRAM_STORE_NAME);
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

function awaitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction error'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class UfsIndexedDbStore {
  private readonly dbPromise: Promise<IDBDatabase | null>;
  private nvramQueue: Promise<void> = Promise.resolve();

  constructor() {
    this.dbPromise = openDb();
  }

  public async loadAllSectors(): Promise<{
    available: boolean;
    sectors: Array<{ lba: number; data: Uint8Array }>;
    reason?: string;
  }> {
    const db = await this.dbPromise;
    if (!db) {
      return { available: false, sectors: [], reason: 'IndexedDB unavailable' };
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
        tx.oncomplete = () => resolve({ available: true, sectors: out });
        tx.onerror = () =>
          resolve({ available: false, sectors: [], reason: tx.error?.message ?? 'UFS read error' });
        tx.onabort = () =>
          resolve({ available: false, sectors: [], reason: tx.error?.message ?? 'UFS read aborted' });
      } catch (err) {
        resolve({
          available: false,
          sectors: [],
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    });
  }

  public async putSector(lba: number, data: Uint8Array): Promise<void> {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    const db = await this.dbPromise;
    if (!db) {
      throw new Error('IndexedDB unavailable for UFS sector write');
    }
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(copy.buffer, lba);
    await awaitTransaction(tx);
  }

  public async loadEsimProfile(): Promise<EsimLoadResult> {
    const db = await this.dbPromise;
    if (!db || !db.objectStoreNames.contains(NVRAM_STORE_NAME)) {
      return {
        available: false,
        status: 'unavailable',
        profile: null,
        rawRecord: null,
        reason: 'IndexedDB NVRAM store unavailable',
      };
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(NVRAM_STORE_NAME, 'readonly');
        const req = tx.objectStore(NVRAM_STORE_NAME).get(ESIM_NVRAM_KEY);
        let loadedVal: unknown = undefined;
        req.onsuccess = () => {
          loadedVal = req.result;
        };
        tx.oncomplete = () => {
          if (loadedVal === undefined || loadedVal === null) {
            resolve({ available: true, status: 'empty', profile: null, rawRecord: null, reason: null });
            return;
          }
          const validation = validateEsimNvramProfile(loadedVal);
          if (validation.status === 'valid') {
            resolve({
              available: true,
              status: 'ok',
              profile: validation.profile,
              rawRecord: loadedVal,
              reason: null,
            });
            return;
          }
          if (validation.status === 'unsupported_version') {
            resolve({
              available: true,
              status: 'unsupported_version',
              profile: null,
              rawRecord: loadedVal,
              reason: validation.reason,
            });
            return;
          }
          resolve({
            available: true,
            status: 'corrupt',
            profile: null,
            rawRecord: loadedVal,
            reason: validation.reason,
          });
        };
        tx.onerror = () =>
          resolve({
            available: false,
            status: 'unavailable',
            profile: null,
            rawRecord: null,
            reason: tx.error?.message ?? 'eSIM NVRAM read error',
          });
        tx.onabort = () =>
          resolve({
            available: false,
            status: 'unavailable',
            profile: null,
            rawRecord: null,
            reason: tx.error?.message ?? 'eSIM NVRAM read aborted',
          });
      } catch (err) {
        resolve({
          available: false,
          status: 'unavailable',
          profile: null,
          rawRecord: null,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    });
  }

  private enqueueNvramTx(op: (store: IDBObjectStore) => void): Promise<void> {
    const run = async (): Promise<void> => {
      const db = await this.dbPromise;
      if (!db || !db.objectStoreNames.contains(NVRAM_STORE_NAME)) {
        throw new Error('IndexedDB NVRAM store unavailable');
      }
      const tx = db.transaction(NVRAM_STORE_NAME, 'readwrite');
      op(tx.objectStore(NVRAM_STORE_NAME));
      await awaitTransaction(tx);
    };
    const next = this.nvramQueue.then(run, run);
    this.nvramQueue = next.catch(() => {});
    return next;
  }

  /** Commits a validated virtual eSIM profile to IndexedDB and resolves only on tx.oncomplete. */
  public saveEsimProfile(profile: EsimNvramProfile): Promise<void> {
    const clean = validateEsimNvramProfile(profile);
    if (clean.status !== 'valid') {
      return Promise.reject(new Error(`Refusing to persist invalid eSIM profile: ${clean.reason}`));
    }
    return this.enqueueNvramTx((store) => {
      store.put(clean.profile, ESIM_NVRAM_KEY);
    });
  }

  /** Removes the persisted eSIM record from IndexedDB and resolves only on tx.oncomplete. */
  public clearEsimProfile(): Promise<void> {
    return this.enqueueNvramTx((store) => {
      store.delete(ESIM_NVRAM_KEY);
    });
  }
}
