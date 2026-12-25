/**
 * Snowstrom OS Partitioned Persistent Filesystem (SNFS v1)
 *
 * Mounts /system (RO), /vendor (RO), and /data (RW) directly on the real
 * SnowBoard-M1 UFS Block Storage Controller (0x1000_5000, 512B x 2048 sectors).
 *
 * Disk Layout (keeping LBA 0..15 untouched for BootROM POST):
 *   LBA  16..  19 : Superblock & partition table (magic "SNFS")
 *   LBA  20.. 511 : /system (RO) — OS manifest, package registry
 *   LBA 512.. 767 : /vendor (RO) — HAL config & device node bindings
 *   LBA 768..2047 : /data   (RW) — setup_complete, settings, sms, calls, history
 */

import { STORAGE_SECTOR_SIZE } from '../../soc/memoryMap';
import { UfsStorageDevice } from '../../soc/storage';
import type { FsPartitionInfo, OsPackageInfo } from '../types';

const SNFS_MAGIC = 0x534e_4653; // "SNFS"
const SNFS_VERSION = 1;

const SB_START_LBA = 16;
const SB_SECTORS = 4;

const SYSTEM_START_LBA = 20;
const SYSTEM_SECTORS = 492;

const VENDOR_START_LBA = 512;
const VENDOR_SECTORS = 256;

const DATA_START_LBA = 768;
const DATA_SECTORS = 1280;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const DEFAULT_SYSTEM_PACKAGES: readonly OsPackageInfo[] = [
  {
    packageName: 'com.snowstrom.oobe',
    label: 'Setup Wizard',
    version: '1.0.0',
    partition: '/system',
    category: 'system',
    exported: false,
    entryActivity: '.SetupWizardActivity',
  },
  {
    packageName: 'com.snowstrom.launcher',
    label: 'Home',
    version: '1.0.0',
    partition: '/system',
    category: 'system',
    exported: true,
    entryActivity: '.LauncherActivity',
  },
  {
    packageName: 'com.snowstrom.dialer',
    label: 'Phone',
    version: '1.0.0',
    partition: '/system',
    category: 'core',
    exported: true,
    entryActivity: '.DialerActivity',
  },
  {
    packageName: 'com.snowstrom.messages',
    label: 'Messages',
    version: '1.0.0',
    partition: '/system',
    category: 'core',
    exported: true,
    entryActivity: '.ConversationsActivity',
  },
  {
    packageName: 'com.snowstrom.settings',
    label: 'Settings',
    version: '1.0.0',
    partition: '/system',
    category: 'core',
    exported: true,
    entryActivity: '.SettingsActivity',
  },
  {
    packageName: 'com.snowstrom.terminal',
    label: 'Terminal',
    version: '1.0.0',
    partition: '/system',
    category: 'tool',
    exported: true,
    entryActivity: '.AdbShellActivity',
  },
];

export const DEFAULT_VENDOR_HALS = {
  hwcomposer: { deviceNode: '/dev/fb0', mmioBase: '0x1000_2000', blitter: '0x1000_4800', irq: 'SPI 36 (VSync)' },
  gralloc: { deviceNode: '/dev/g2d0', mmioBase: '0x1000_4800', fbBase: '0x0200_0000', format: 'RGBA_8888' },
  sensors: { deviceNode: '/dev/sns0', mmioBase: '0x1000_A000', irq: 'SPI 40' },
  audio: { deviceNode: '/dev/snd0', mmioBase: '0x1000_9000', ringAddr: '0x01E0_0000', irq: 'SPI 39' },
  wifi: { deviceNode: '/dev/wlan0', mmioBase: '0x1000_8000', irq: 'SPI 38', linkBridge: 'navigator.onLine' },
  radio: { deviceNode: '/dev/bcm0', mmioBase: '0x1000_6000', esimBase: '0x1000_7000', irq: 'SPI 37' },
};

type PartitionName = '/system' | '/vendor' | '/data';

interface PartitionSpec {
  mount: PartitionName;
  startLba: number;
  sectorCount: number;
  readOnly: boolean;
}

const PARTITION_SPECS: readonly PartitionSpec[] = [
  { mount: '/system', startLba: SYSTEM_START_LBA, sectorCount: SYSTEM_SECTORS, readOnly: true },
  { mount: '/vendor', startLba: VENDOR_START_LBA, sectorCount: VENDOR_SECTORS, readOnly: true },
  { mount: '/data', startLba: DATA_START_LBA, sectorCount: DATA_SECTORS, readOnly: false },
];

export class SnowstromFs {
  private readonly storage: UfsStorageDevice;
  private mounted = false;
  private readonly maps: Record<PartitionName, Map<string, string>> = {
    '/system': new Map(),
    '/vendor': new Map(),
    '/data': new Map(),
  };

  constructor(storage: UfsStorageDevice) {
    this.storage = storage;
  }

  public isMounted(): boolean {
    return this.mounted;
  }

  private readRange(startLba: number, sectorCount: number): Uint8Array {
    const out = new Uint8Array(sectorCount * STORAGE_SECTOR_SIZE);
    for (let i = 0; i < sectorCount; i += 1) {
      const sec = this.storage.readSectorDirect(startLba + i);
      if (sec.byteLength === STORAGE_SECTOR_SIZE) {
        out.set(sec, i * STORAGE_SECTOR_SIZE);
      }
      this.storage.countReadSector();
    }
    return out;
  }

  private writePartitionBlob(spec: PartitionSpec, payloadText: string): boolean {
    const encoded = encoder.encode(payloadText);
    const maxPayload = spec.sectorCount * STORAGE_SECTOR_SIZE - 8;
    if (encoded.byteLength > maxPayload) {
      return false;
    }
    const totalBytes = encoded.byteLength + 8;
    const neededSectors = Math.ceil(totalBytes / STORAGE_SECTOR_SIZE);
    const buf = new Uint8Array(neededSectors * STORAGE_SECTOR_SIZE);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, SNFS_MAGIC, true);
    dv.setUint32(4, encoded.byteLength, true);
    buf.set(encoded, 8);

    for (let i = 0; i < neededSectors; i += 1) {
      const slice = buf.subarray(i * STORAGE_SECTOR_SIZE, (i + 1) * STORAGE_SECTOR_SIZE);
      this.storage.writeSectorDirect(spec.startLba + i, slice);
    }
    return true;
  }

  private readPartitionMap(spec: PartitionSpec): Map<string, string> | null {
    const first = this.storage.readSectorDirect(spec.startLba);
    if (first.byteLength < STORAGE_SECTOR_SIZE) return null;
    this.storage.countReadSector();
    const dv = new DataView(first.buffer, first.byteOffset, first.byteLength);
    const magic = dv.getUint32(0, true);
    const len = dv.getUint32(4, true);
    if (magic !== SNFS_MAGIC || len === 0 || len > spec.sectorCount * STORAGE_SECTOR_SIZE - 8) {
      return null;
    }

    const totalSectors = Math.ceil((len + 8) / STORAGE_SECTOR_SIZE);
    const raw = new Uint8Array(totalSectors * STORAGE_SECTOR_SIZE);
    raw.set(first, 0);
    for (let i = 1; i < totalSectors; i += 1) {
      const sec = this.storage.readSectorDirect(spec.startLba + i);
      raw.set(sec, i * STORAGE_SECTOR_SIZE);
      this.storage.countReadSector();
    }

    try {
      const parsed = JSON.parse(decoder.decode(raw.subarray(8, 8 + len))) as Record<string, string>;
      const map = new Map<string, string>();
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') map.set(k, v);
      }
      return map;
    } catch {
      return null;
    }
  }

  private writeSuperblock(): void {
    const sb = {
      magic: 'SNFS',
      version: SNFS_VERSION,
      formattedAtMs: Date.now(),
      partitions: PARTITION_SPECS,
    };
    const spec: PartitionSpec = {
      mount: '/system',
      startLba: SB_START_LBA,
      sectorCount: SB_SECTORS,
      readOnly: false,
    };
    this.writePartitionBlob(spec, JSON.stringify(sb));
  }

  private hasValidSuperblock(): boolean {
    const sec = this.storage.readSectorDirect(SB_START_LBA);
    if (sec.byteLength < STORAGE_SECTOR_SIZE) return false;
    this.storage.countReadSector();
    const dv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
    return dv.getUint32(0, true) === SNFS_MAGIC;
  }

  private seedSystemAndVendor(): void {
    this.maps['/system'].clear();
    this.maps['/system'].set(
      '/system/build.prop',
      [
        'ro.product.brand=Snowstrom',
        'ro.product.device=snowboard_m1',
        'ro.build.version.release=1.0',
        'ro.build.version.sdk=34',
        'ro.build.type=userdebug',
        'ro.hardware=snowboard-m1',
        'ro.board.platform=arm64-sm1',
        'ro.telephony.carrier=Be:Comm',
        'ro.telephony.mccmnc=45005',
      ].join('\n'),
    );
    this.maps['/system'].set('/system/packages.json', JSON.stringify(DEFAULT_SYSTEM_PACKAGES, null, 2));

    this.maps['/vendor'].clear();
    this.maps['/vendor'].set('/vendor/manifest.json', JSON.stringify(DEFAULT_VENDOR_HALS, null, 2));
    this.maps['/vendor'].set(
      '/vendor/build.prop',
      [
        'ro.vendor.hwcomposer=gpu2d-g2d1',
        'ro.vendor.wifi=snowboard-wlan-virtual',
        'ro.vendor.audio=i2s-pcm-aud1',
        'ro.vendor.sensors=sns1-hub',
        'ro.vendor.ril=becomm-at-v1',
      ].join('\n'),
    );

    this.flushPartition('/system');
    this.flushPartition('/vendor');
  }

  /**
   * Mounts /system, /vendor, and /data from UFS storage.
   * Formats cleanly on first boot while preserving existing /data across reboots.
   */
  public mount(): { freshFormat: boolean } {
    let freshFormat = false;
    if (!this.hasValidSuperblock()) {
      freshFormat = true;
      this.writeSuperblock();
      this.seedSystemAndVendor();
      this.maps['/data'].clear();
      this.maps['/data'].set('/data/setup_complete', 'false');
      this.flushPartition('/data');
    } else {
      const sysMap = this.readPartitionMap(PARTITION_SPECS[0]);
      const venMap = this.readPartitionMap(PARTITION_SPECS[1]);
      const dataMap = this.readPartitionMap(PARTITION_SPECS[2]);
      if (sysMap) this.maps['/system'] = sysMap;
      else {
        this.maps['/system'].clear();
        this.seedSystemAndVendor();
      }
      if (venMap) this.maps['/vendor'] = venMap;
      if (dataMap) {
        this.maps['/data'] = dataMap;
      } else {
        this.maps['/data'].clear();
        this.maps['/data'].set('/data/setup_complete', 'false');
        this.flushPartition('/data');
      }
    }
    // Always keep read-only system/vendor package manifest aligned with current firmware image.
    this.maps['/system'].set('/system/packages.json', JSON.stringify(DEFAULT_SYSTEM_PACKAGES, null, 2));
    this.maps['/vendor'].set('/vendor/manifest.json', JSON.stringify(DEFAULT_VENDOR_HALS, null, 2));
    this.mounted = true;
    return { freshFormat };
  }

  private resolvePartition(path: string): PartitionSpec | null {
    if (path === '/system' || path.startsWith('/system/')) return PARTITION_SPECS[0];
    if (path === '/vendor' || path.startsWith('/vendor/')) return PARTITION_SPECS[1];
    if (path === '/data' || path.startsWith('/data/')) return PARTITION_SPECS[2];
    return null;
  }

  private flushPartition(mount: PartitionName): void {
    const spec = PARTITION_SPECS.find((p) => p.mount === mount);
    if (!spec) return;
    const obj: Record<string, string> = {};
    for (const [k, v] of this.maps[mount].entries()) {
      obj[k] = v;
    }
    this.writePartitionBlob(spec, JSON.stringify(obj));
  }

  public readFile(path: string): string | null {
    const spec = this.resolvePartition(path);
    if (!spec) return null;
    return this.maps[spec.mount].get(path) ?? null;
  }

  public readJson<T>(path: string, fallback: T): T {
    const raw = this.readFile(path);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  public writeFile(path: string, content: string): { ok: boolean; error?: string } {
    const spec = this.resolvePartition(path);
    if (!spec) return { ok: false, error: `No such mount for ${path}` };
    if (spec.readOnly) return { ok: false, error: `Read-only filesystem: ${spec.mount}` };
    this.maps[spec.mount].set(path, content);
    this.flushPartition(spec.mount);
    return { ok: true };
  }

  public writeJson(path: string, value: unknown): { ok: boolean; error?: string } {
    return this.writeFile(path, JSON.stringify(value));
  }

  public listDir(dir: string): string[] {
    const normalized = dir.trim() === '' ? '/' : dir.trim().replace(/\/+$/, '') || '/';
    if (normalized === '/') {
      return ['system', 'vendor', 'data'];
    }
    const spec = this.resolvePartition(normalized);
    if (!spec) return [];
    const prefix = `${normalized}/`;
    const names = new Set<string>();
    for (const key of this.maps[spec.mount].keys()) {
      if (key.startsWith(prefix)) {
        const rest = key.slice(prefix.length);
        names.add(rest.split('/')[0]);
      }
    }
    return Array.from(names).sort();
  }

  public factoryResetData(): void {
    this.maps['/data'].clear();
    this.maps['/data'].set('/data/setup_complete', 'false');
    this.flushPartition('/data');
    this.storage.flushDirect();
  }

  public getPartitions(): FsPartitionInfo[] {
    return PARTITION_SPECS.map((spec) => {
      const map = this.maps[spec.mount];
      let used = 0;
      for (const [k, v] of map.entries()) {
        used += encoder.encode(k).byteLength + encoder.encode(v).byteLength + 6;
      }
      return {
        mount: spec.mount,
        startLba: spec.startLba,
        sectorCount: spec.sectorCount,
        sizeBytes: spec.sectorCount * STORAGE_SECTOR_SIZE,
        usedBytes: used,
        fileCount: map.size,
        readOnly: spec.readOnly,
      };
    });
  }

  /** Helper exposing raw superblock inspection for diagnostics and unit tests. */
  public readRawSuperblock(): Uint8Array {
    return this.readRange(SB_START_LBA, 1);
  }
}
