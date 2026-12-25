/**
 * Shared Storage Hydration Barrier & Deterministic Command Queue
 *
 * Ensures the Web Worker never powers on, steps, hard-resets, or writes persistent
 * peripherals before IndexedDB UFS & eSIM NVRAM hydration has settled and persistence
 * hooks have been installed. Shared by worker.ts and unit tests.
 */

import type { SnowBoardM1 } from './board';
import type { EsimNvramProfile } from './esim';
import type { EsimLoadResult } from './indexedDbStorage';

export type StorageHydrationStatus = 'idle' | 'hydrating' | 'persistent' | 'volatile' | 'degraded';

/** Returns true for worker commands whose observable state depends on IndexedDB hydration. */
export function shouldHydrateForCommand(cmd: { type: string }): boolean {
  return (
    cmd.type === 'POWER_ON' ||
    cmd.type === 'STEP' ||
    cmd.type === 'HARD_RESET' ||
    cmd.type === 'PROBE' ||
    cmd.type === 'OS_CMD'
  );
}

export interface StorageHydrationState {
  status: StorageHydrationStatus;
  ufsPersistent: boolean;
  esimPersistent: boolean;
  diagnostic: string | null;
}

export interface StoragePersistenceAdapter {
  loadAllSectors(): Promise<{
    available: boolean;
    sectors: Array<{ lba: number; data: Uint8Array }>;
    reason?: string;
  }>;
  putSector(lba: number, data: Uint8Array): Promise<void>;
  loadEsimProfile(): Promise<EsimLoadResult>;
  saveEsimProfile(profile: EsimNvramProfile): Promise<void>;
  clearEsimProfile(): Promise<void>;
}

export class BoardHydrationController {
  private readonly store: StoragePersistenceAdapter;
  private hydrationPromise: Promise<StorageHydrationState> | null = null;
  private commandQueue: Promise<void> = Promise.resolve();
  private state: StorageHydrationState = {
    status: 'idle',
    ufsPersistent: false,
    esimPersistent: false,
    diagnostic: null,
  };
  private onStateChange?: (state: StorageHydrationState) => void;

  constructor(
    store: StoragePersistenceAdapter,
    onStateChange?: (state: StorageHydrationState) => void,
  ) {
    this.store = store;
    this.onStateChange = onStateChange;
  }

  public getState(): StorageHydrationState {
    return { ...this.state };
  }

  private setState(next: StorageHydrationState): void {
    this.state = next;
    this.onStateChange?.(this.getState());
  }

  /** Starts hydration once per board; subsequent callers share the exact same Promise. */
  public ensureHydrated(target: SnowBoardM1): Promise<StorageHydrationState> {
    if (this.hydrationPromise) {
      return this.hydrationPromise;
    }

    this.setState({
      status: 'hydrating',
      ufsPersistent: false,
      esimPersistent: false,
      diagnostic: null,
    });

    this.hydrationPromise = (async (): Promise<StorageHydrationState> => {
      try {
        const [ufs, esim] = await Promise.all([
          this.store.loadAllSectors(),
          this.store.loadEsimProfile(),
        ]);

        const reasons: string[] = [];

        if (ufs.available) {
          for (const sec of ufs.sectors) {
            target.storage.hydrateSector(sec.lba, sec.data);
          }
          target.storage.setPersistenceHooks({
            persistentBacking: true,
            onSectorWrite: (lba, data) => this.store.putSector(lba, data),
          });
        } else if (ufs.reason) {
          reasons.push(`UFS: ${ufs.reason}`);
        }

        if (esim.available) {
          if (esim.status === 'ok') {
            target.esim.hydrateProfile(esim.profile);
          } else if (esim.status === 'empty') {
            target.esim.hydrateProfile(null);
          } else {
            // Preserve CORRUPT or UNSUPPORTED_VERSION raw record untouched (never auto-delete)
            target.esim.hydrateProfile(esim.rawRecord);
            reasons.push(`eSIM: ${esim.reason}`);
          }
          target.esim.setPersistenceHooks({
            persistentBacking: true,
            onSaveProfile: (profile) => this.store.saveEsimProfile(profile),
            onClearProfile: () => this.store.clearEsimProfile(),
          });
        } else {
          target.esim.setPersistenceHooks({ persistentBacking: false });
          if (esim.reason) {
            reasons.push(`eSIM: ${esim.reason}`);
          }
        }

        const anyPersistent = ufs.available || esim.available;
        const status: StorageHydrationStatus = anyPersistent
          ? reasons.length > 0
            ? 'degraded'
            : 'persistent'
          : 'volatile';

        const finalState: StorageHydrationState = {
          status,
          ufsPersistent: ufs.available,
          esimPersistent: esim.available,
          diagnostic: reasons.length > 0 ? reasons.join('; ') : null,
        };
        this.setState(finalState);
        return finalState;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        target.storage.setPersistenceHooks({ persistentBacking: false });
        target.esim.setPersistenceHooks({ persistentBacking: false });
        const failedState: StorageHydrationState = {
          status: 'degraded',
          ufsPersistent: false,
          esimPersistent: false,
          diagnostic: `Hydration failed: ${msg}`,
        };
        this.setState(failedState);
        return failedState;
      }
    })();

    return this.hydrationPromise;
  }

  /** Serializes commands strictly in FIFO order, optionally awaiting hydration first. */
  public enqueue<T>(
    target: SnowBoardM1,
    requireHydration: boolean,
    task: () => T | Promise<T>,
  ): Promise<T> {
    const run = async (): Promise<T> => {
      if (requireHydration) {
        await this.ensureHydrated(target);
      }
      return task();
    };
    const resultPromise = this.commandQueue.then(run, run);
    this.commandQueue = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  }
}
