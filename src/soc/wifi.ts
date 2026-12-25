/**
 * SnowBoard-M1 Wi-Fi / WLAN Controller (0x1000_8000)
 *
 * Implements a virtual 802.11 MAC state machine (POWER_OFF -> IDLE -> SCANNING
 * -> AUTHENTICATING -> CONNECTED) with write-only PSK validation, virtual AP
 * scan buffer, DHCP IP registers, GIC/GICv3 IRQ handshakes, and real host
 * network link reflection (`navigator.onLine`).
 *
 * Honesty note: AP list and IP lease are virtualized on-board; external
 * routing link-up strictly tracks the real browser `navigator.onLine` signal.
 */

import {
  WIFI_CMD,
  WIFI_CTRL,
  WIFI_ERR,
  WIFI_ID_VALUE,
  WIFI_INT,
  WIFI_PSK_BUF_SIZE,
  WIFI_REG,
  WIFI_SCAN_ENTRY_SIZE,
  WIFI_SCAN_MAX_ENTRIES,
  WIFI_SECURITY,
  WIFI_SSID_BUF_SIZE,
  WIFI_STATE,
  WIFI_STATUS,
} from './memoryMap';

export interface VirtualApEntry {
  ssid: string;
  bssid: [number, number, number, number, number, number];
  channel: number;
  security: number;
  rssiDbm: number;
  psk: string;
}

export interface WifiState {
  state: 'POWER_OFF' | 'IDLE' | 'SCANNING' | 'AUTHENTICATING' | 'CONNECTED';
  powered: boolean;
  hostOnline: boolean;
  linkUp: boolean;
  ipValid: boolean;
  ipAddr: string | null;
  activeSsid: string | null;
  activeChannel: number;
  activeRssiDbm: number;
  activeSecurity: 'OPEN' | 'WPA2' | 'WPA3' | null;
  scanCount: number;
  lastError: number;
  intStatus: number;
  linkChanges: number;
  virtualAps: Array<{ ssid: string; channel: number; rssiDbm: number; security: 'OPEN' | 'WPA2' | 'WPA3' }>;
}

const VIRTUAL_APS: readonly VirtualApEntry[] = [
  {
    ssid: 'SnowBoard-Lab-5G',
    bssid: [0x02, 0x53, 0x4d, 0x01, 0x50, 0x01],
    channel: 36,
    security: WIFI_SECURITY.WPA3,
    rssiDbm: -42,
    psk: 'snowboard-m1-lab',
  },
  {
    ssid: 'BeComm-Hotspot',
    bssid: [0x02, 0x42, 0x43, 0x05, 0x24, 0x06],
    channel: 6,
    security: WIFI_SECURITY.WPA2,
    rssiDbm: -58,
    psk: 'becomm2026',
  },
  {
    ssid: 'Cafe-Guest-Open',
    bssid: [0x02, 0x43, 0x41, 0x46, 0x45, 0x01],
    channel: 1,
    security: WIFI_SECURITY.OPEN,
    rssiDbm: -71,
    psk: '',
  },
];

const LEASE_IP = 0xc0a82a64; // 192.168.42.100
const LEASE_MASK = 0xffffff00; // 255.255.255.0
const LEASE_GW = 0xc0a82a01; // 192.168.42.1
const LEASE_DNS = 0x01010101; // 1.1.1.1

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function securityName(sec: number): 'OPEN' | 'WPA2' | 'WPA3' {
  if (sec === WIFI_SECURITY.WPA3) return 'WPA3';
  if (sec === WIFI_SECURITY.WPA2) return 'WPA2';
  return 'OPEN';
}

function stateName(st: number): WifiState['state'] {
  switch (st) {
    case WIFI_STATE.IDLE:
      return 'IDLE';
    case WIFI_STATE.SCANNING:
      return 'SCANNING';
    case WIFI_STATE.AUTHENTICATING:
      return 'AUTHENTICATING';
    case WIFI_STATE.CONNECTED:
      return 'CONNECTED';
    default:
      return 'POWER_OFF';
  }
}

export class WifiDevice {
  private ctrl = WIFI_CTRL.AUTO_DHCP | WIFI_CTRL.IRQ_ENABLE;
  private hwState: number = WIFI_STATE.POWER_OFF;
  private hostOnline = true;
  private scanComplete = false;
  private scanCountdown = 0;
  private scanDelay = 64;
  private authCountdown = 0;
  private pendingAp: VirtualApEntry | null = null;
  private pendingPsk = '';
  private activeAp: VirtualApEntry | null = null;
  private intStatus = 0;
  private lastErr: number = WIFI_ERR.OK;
  private linkChanges = 0;
  private irqAsserted = false;

  private readonly ssidBuf = new Uint8Array(WIFI_SSID_BUF_SIZE);
  private ssidLen = 0;
  private readonly pskBuf = new Uint8Array(WIFI_PSK_BUF_SIZE);
  private pskLen = 0;
  private readonly activeSsidBuf = new Uint8Array(WIFI_SSID_BUF_SIZE);
  private readonly scanBuf = new Uint8Array(WIFI_SCAN_ENTRY_SIZE * WIFI_SCAN_MAX_ENTRIES);
  private scanCount = 0;

  private onIrqChange?: (asserted: boolean) => void;

  constructor(options?: {
    initialHostOnline?: boolean;
    onIrqChange?: (asserted: boolean) => void;
  }) {
    this.hostOnline = options?.initialHostOnline ?? true;
    this.onIrqChange = options?.onIrqChange;
  }

  public reset(preserveHostOnline = true): void {
    const online = preserveHostOnline ? this.hostOnline : true;
    this.ctrl = WIFI_CTRL.AUTO_DHCP | WIFI_CTRL.IRQ_ENABLE;
    this.hwState = WIFI_STATE.POWER_OFF;
    this.hostOnline = online;
    this.scanComplete = false;
    this.scanCountdown = 0;
    this.scanDelay = 64;
    this.authCountdown = 0;
    this.pendingAp = null;
    this.pendingPsk = '';
    this.activeAp = null;
    this.intStatus = 0;
    this.lastErr = WIFI_ERR.OK;
    this.ssidBuf.fill(0);
    this.ssidLen = 0;
    this.pskBuf.fill(0);
    this.pskLen = 0;
    this.activeSsidBuf.fill(0);
    this.scanBuf.fill(0);
    this.scanCount = 0;
    this.syncIrqLine();
  }

  private syncIrqLine(): void {
    const irqEnabled = (this.ctrl & WIFI_CTRL.IRQ_ENABLE) !== 0;
    const shouldAssert = irqEnabled && this.intStatus !== 0;
    if (shouldAssert !== this.irqAsserted) {
      this.irqAsserted = shouldAssert;
      this.onIrqChange?.(shouldAssert);
    }
  }

  private raiseInt(mask: number): void {
    this.intStatus |= mask;
    this.syncIrqLine();
  }

  private isPowered(): boolean {
    return (this.ctrl & WIFI_CTRL.POWER_ENABLE) !== 0 && this.hwState !== WIFI_STATE.POWER_OFF;
  }

  private isLinkUp(): boolean {
    return this.hwState === WIFI_STATE.CONNECTED && this.hostOnline;
  }

  private isIpValid(): boolean {
    return this.isLinkUp() && (this.ctrl & WIFI_CTRL.AUTO_DHCP) !== 0;
  }

  private computeStatus(): number {
    let st = 0;
    if (this.isPowered()) st |= WIFI_STATUS.POWERED;
    if (this.hostOnline) st |= WIFI_STATUS.HOST_ONLINE;
    if (this.isLinkUp()) st |= WIFI_STATUS.LINK_UP;
    if (this.scanComplete) st |= WIFI_STATUS.SCAN_COMPLETE;
    if (this.lastErr !== WIFI_ERR.OK) st |= WIFI_STATUS.ERROR;
    if (this.isIpValid()) st |= WIFI_STATUS.IP_VALID;
    return st >>> 0;
  }

  public setHostOnline(online: boolean): void {
    if (this.hostOnline === online) return;
    this.hostOnline = online;
    this.linkChanges += 1;
    if (!online && this.hwState === WIFI_STATE.CONNECTED) {
      this.lastErr = WIFI_ERR.HOST_OFFLINE;
      this.raiseInt(WIFI_INT.LINK_DOWN);
    } else if (online && this.hwState === WIFI_STATE.CONNECTED && this.lastErr === WIFI_ERR.HOST_OFFLINE) {
      this.lastErr = WIFI_ERR.OK;
      this.raiseInt(WIFI_INT.CONNECTED);
    }
  }

  private populateScanBuffer(): void {
    this.scanBuf.fill(0);
    this.scanCount = VIRTUAL_APS.length;
    for (let i = 0; i < VIRTUAL_APS.length; i += 1) {
      const ap = VIRTUAL_APS[i];
      const base = i * WIFI_SCAN_ENTRY_SIZE;
      const ssidBytes = encoder.encode(ap.ssid);
      this.scanBuf.set(ssidBytes.subarray(0, WIFI_SSID_BUF_SIZE - 1), base);
      this.scanBuf.set(ap.bssid, base + 0x20);
      this.scanBuf[base + 0x26] = ap.channel & 0xff;
      this.scanBuf[base + 0x27] = ap.security & 0xff;
      this.scanBuf[base + 0x28] = ap.rssiDbm & 0xff;
      this.scanBuf[base + 0x29] = 1; // flag: virtual AP
    }
    this.scanComplete = true;
  }

  public tick(cycles = 1): void {
    if (cycles <= 0) return;

    if (this.hwState === WIFI_STATE.SCANNING && this.scanCountdown > 0) {
      this.scanCountdown -= cycles;
      if (this.scanCountdown <= 0) {
        this.scanCountdown = 0;
        this.populateScanBuffer();
        this.hwState = this.activeAp ? WIFI_STATE.CONNECTED : WIFI_STATE.IDLE;
        this.lastErr = WIFI_ERR.OK;
        this.raiseInt(WIFI_INT.SCAN_DONE);
      }
    }

    if (this.hwState === WIFI_STATE.AUTHENTICATING && this.authCountdown > 0) {
      this.authCountdown -= cycles;
      if (this.authCountdown <= 0) {
        this.authCountdown = 0;
        const ap = this.pendingAp;
        const providedPsk = this.pendingPsk;
        this.pendingAp = null;
        this.pendingPsk = '';

        if (!ap) {
          this.hwState = WIFI_STATE.IDLE;
          this.lastErr = WIFI_ERR.AP_NOT_FOUND;
          this.raiseInt(WIFI_INT.AUTH_FAILED);
          return;
        }

        const keyValid = ap.security === WIFI_SECURITY.OPEN || providedPsk === ap.psk;
        if (!keyValid) {
          this.activeAp = null;
          this.activeSsidBuf.fill(0);
          this.hwState = WIFI_STATE.IDLE;
          this.lastErr = WIFI_ERR.AUTH_FAILED;
          this.raiseInt(WIFI_INT.AUTH_FAILED);
          return;
        }

        this.activeAp = ap;
        this.activeSsidBuf.fill(0);
        const ssidBytes = encoder.encode(ap.ssid);
        this.activeSsidBuf.set(ssidBytes.subarray(0, WIFI_SSID_BUF_SIZE - 1));
        this.hwState = WIFI_STATE.CONNECTED;
        if (this.hostOnline) {
          this.lastErr = WIFI_ERR.OK;
          this.raiseInt(WIFI_INT.CONNECTED);
        } else {
          this.lastErr = WIFI_ERR.HOST_OFFLINE;
          this.raiseInt(WIFI_INT.LINK_DOWN);
        }
      }
    }
  }

  private execCommand(cmd: number): void {
    switch (cmd) {
      case WIFI_CMD.POWER_ON:
        this.ctrl |= WIFI_CTRL.POWER_ENABLE;
        if (this.hwState === WIFI_STATE.POWER_OFF) {
          this.hwState = WIFI_STATE.IDLE;
        }
        this.lastErr = WIFI_ERR.OK;
        this.syncIrqLine();
        break;

      case WIFI_CMD.POWER_OFF:
        this.ctrl &= ~WIFI_CTRL.POWER_ENABLE;
        this.hwState = WIFI_STATE.POWER_OFF;
        this.scanCountdown = 0;
        this.authCountdown = 0;
        this.pendingAp = null;
        this.pendingPsk = '';
        this.activeAp = null;
        this.activeSsidBuf.fill(0);
        this.lastErr = WIFI_ERR.OK;
        this.syncIrqLine();
        break;

      case WIFI_CMD.SCAN:
        if (!this.isPowered()) {
          this.lastErr = WIFI_ERR.POWER_OFF;
          return;
        }
        if (this.hwState === WIFI_STATE.SCANNING || this.hwState === WIFI_STATE.AUTHENTICATING) {
          this.lastErr = WIFI_ERR.BUSY;
          return;
        }
        this.scanComplete = false;
        this.hwState = WIFI_STATE.SCANNING;
        this.scanCountdown = Math.max(1, this.scanDelay);
        this.lastErr = WIFI_ERR.OK;
        break;

      case WIFI_CMD.CONNECT: {
        if (!this.isPowered()) {
          this.lastErr = WIFI_ERR.POWER_OFF;
          return;
        }
        if (this.hwState === WIFI_STATE.SCANNING || this.hwState === WIFI_STATE.AUTHENTICATING) {
          this.lastErr = WIFI_ERR.BUSY;
          return;
        }
        const targetSsid = decoder.decode(this.ssidBuf.subarray(0, this.ssidLen)).replace(/\0+$/, '');
        const psk = decoder.decode(this.pskBuf.subarray(0, this.pskLen)).replace(/\0+$/, '');
        // Zero write-only PSK staging buffer immediately after latching
        this.pskBuf.fill(0);
        this.pskLen = 0;

        if (!targetSsid) {
          this.lastErr = WIFI_ERR.INVALID_PARAM;
          return;
        }

        const ap = VIRTUAL_APS.find((entry) => entry.ssid === targetSsid);
        if (!ap) {
          this.lastErr = WIFI_ERR.AP_NOT_FOUND;
          this.raiseInt(WIFI_INT.AUTH_FAILED);
          return;
        }

        this.pendingAp = ap;
        this.pendingPsk = psk;
        this.hwState = WIFI_STATE.AUTHENTICATING;
        this.authCountdown = 8;
        this.lastErr = WIFI_ERR.OK;
        break;
      }

      case WIFI_CMD.DISCONNECT:
        if (!this.isPowered()) {
          this.lastErr = WIFI_ERR.POWER_OFF;
          return;
        }
        this.pendingAp = null;
        this.pendingPsk = '';
        this.authCountdown = 0;
        if (this.activeAp || this.hwState === WIFI_STATE.CONNECTED) {
          this.activeAp = null;
          this.activeSsidBuf.fill(0);
          this.hwState = WIFI_STATE.IDLE;
          this.lastErr = WIFI_ERR.OK;
          this.raiseInt(WIFI_INT.DISCONNECTED);
        } else {
          this.hwState = WIFI_STATE.IDLE;
        }
        break;

      case WIFI_CMD.RESET:
        this.reset(true);
        break;

      default:
        this.lastErr = WIFI_ERR.INVALID_CMD;
        break;
    }
  }

  public read8(offset: number): number {
    const off = offset >>> 0;
    if (off >= WIFI_REG.SSID_BUF && off < WIFI_REG.SSID_BUF + WIFI_SSID_BUF_SIZE) {
      return this.ssidBuf[off - WIFI_REG.SSID_BUF];
    }
    if (off >= WIFI_REG.PSK_BUF && off < WIFI_REG.PSK_BUF + WIFI_PSK_BUF_SIZE) {
      // PSK register window is strictly write-only
      return 0;
    }
    if (off >= WIFI_REG.ACTIVE_SSID_BUF && off < WIFI_REG.ACTIVE_SSID_BUF + WIFI_SSID_BUF_SIZE) {
      return this.activeSsidBuf[off - WIFI_REG.ACTIVE_SSID_BUF];
    }
    if (off >= WIFI_REG.SCAN_BUF && off < WIFI_REG.SCAN_BUF + this.scanBuf.byteLength) {
      return this.scanBuf[off - WIFI_REG.SCAN_BUF];
    }
    const word = this.read32(off & ~3);
    return (word >>> ((off & 3) * 8)) & 0xff;
  }

  public write8(offset: number, value: number): void {
    const off = offset >>> 0;
    const byte = value & 0xff;
    if (off >= WIFI_REG.SSID_BUF && off < WIFI_REG.SSID_BUF + WIFI_SSID_BUF_SIZE) {
      const idx = off - WIFI_REG.SSID_BUF;
      this.ssidBuf[idx] = byte;
      if (idx + 1 > this.ssidLen) this.ssidLen = idx + 1;
      return;
    }
    if (off >= WIFI_REG.PSK_BUF && off < WIFI_REG.PSK_BUF + WIFI_PSK_BUF_SIZE) {
      const idx = off - WIFI_REG.PSK_BUF;
      this.pskBuf[idx] = byte;
      if (idx + 1 > this.pskLen) this.pskLen = idx + 1;
      return;
    }
  }

  public read32(offset: number): number {
    const off = offset >>> 0;
    if (off >= WIFI_REG.PSK_BUF && off < WIFI_REG.PSK_BUF + WIFI_PSK_BUF_SIZE) {
      return 0;
    }
    if (off >= WIFI_REG.SCAN_BUF && off + 4 <= WIFI_REG.SCAN_BUF + this.scanBuf.byteLength) {
      const idx = off - WIFI_REG.SCAN_BUF;
      return (
        (this.scanBuf[idx] |
          (this.scanBuf[idx + 1] << 8) |
          (this.scanBuf[idx + 2] << 16) |
          (this.scanBuf[idx + 3] << 24)) >>>
        0
      );
    }

    switch (off) {
      case WIFI_REG.ID:
        return WIFI_ID_VALUE;
      case WIFI_REG.CTRL:
        return this.ctrl >>> 0;
      case WIFI_REG.STATUS:
        return this.computeStatus();
      case WIFI_REG.STATE:
        return this.hwState >>> 0;
      case WIFI_REG.INT_STATUS:
        return this.intStatus >>> 0;
      case WIFI_REG.LAST_ERR:
        return this.lastErr >>> 0;
      case WIFI_REG.SCAN_COUNT:
        return this.scanCount >>> 0;
      case WIFI_REG.SCAN_DELAY:
        return this.scanDelay >>> 0;
      case WIFI_REG.SSID_LEN:
        return this.ssidLen >>> 0;
      case WIFI_REG.PSK_LEN:
        return this.pskLen >>> 0;
      case WIFI_REG.IP_ADDR:
        return this.isIpValid() ? LEASE_IP : 0;
      case WIFI_REG.NETMASK:
        return this.isIpValid() ? LEASE_MASK : 0;
      case WIFI_REG.GATEWAY:
        return this.isIpValid() ? LEASE_GW : 0;
      case WIFI_REG.DNS:
        return this.isIpValid() ? LEASE_DNS : 0;
      case WIFI_REG.ACTIVE_RSSI:
        return this.activeAp ? this.activeAp.rssiDbm >>> 0 : 0;
      case WIFI_REG.ACTIVE_CHANNEL:
        return this.activeAp ? this.activeAp.channel >>> 0 : 0;
      case WIFI_REG.ACTIVE_SECURITY:
        return this.activeAp ? this.activeAp.security >>> 0 : 0;
      case WIFI_REG.LINK_CHANGES:
        return this.linkChanges >>> 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): void {
    const off = offset >>> 0;
    const val = value >>> 0;
    switch (off) {
      case WIFI_REG.CTRL: {
        const wasEnabled = (this.ctrl & WIFI_CTRL.POWER_ENABLE) !== 0;
        this.ctrl = val & (WIFI_CTRL.POWER_ENABLE | WIFI_CTRL.IRQ_ENABLE | WIFI_CTRL.AUTO_DHCP);
        const nowEnabled = (this.ctrl & WIFI_CTRL.POWER_ENABLE) !== 0;
        if (!wasEnabled && nowEnabled) {
          this.hwState = WIFI_STATE.IDLE;
        } else if (wasEnabled && !nowEnabled) {
          this.hwState = WIFI_STATE.POWER_OFF;
          this.scanCountdown = 0;
          this.authCountdown = 0;
          this.activeAp = null;
          this.activeSsidBuf.fill(0);
        }
        this.syncIrqLine();
        break;
      }
      case WIFI_REG.CMD:
        this.execCommand(val);
        break;
      case WIFI_REG.INT_CLEAR:
        this.intStatus &= ~val;
        this.syncIrqLine();
        break;
      case WIFI_REG.SCAN_DELAY:
        this.scanDelay = Math.max(1, Math.min(100_000, val));
        break;
      case WIFI_REG.SSID_LEN:
        this.ssidLen = Math.min(WIFI_SSID_BUF_SIZE, val);
        break;
      case WIFI_REG.PSK_LEN:
        this.pskLen = Math.min(WIFI_PSK_BUF_SIZE, val);
        break;
    }
  }

  public getState(): WifiState {
    return {
      state: stateName(this.hwState),
      powered: this.isPowered(),
      hostOnline: this.hostOnline,
      linkUp: this.isLinkUp(),
      ipValid: this.isIpValid(),
      ipAddr: this.isIpValid() ? '192.168.42.100' : null,
      activeSsid: this.activeAp ? this.activeAp.ssid : null,
      activeChannel: this.activeAp ? this.activeAp.channel : 0,
      activeRssiDbm: this.activeAp ? this.activeAp.rssiDbm : 0,
      activeSecurity: this.activeAp ? securityName(this.activeAp.security) : null,
      scanCount: this.scanCount,
      lastError: this.lastErr,
      intStatus: this.intStatus,
      linkChanges: this.linkChanges,
      virtualAps: VIRTUAL_APS.slice(0, this.scanCount).map((ap) => ({
        ssid: ap.ssid,
        channel: ap.channel,
        rssiDbm: ap.rssiDbm,
        security: securityName(ap.security),
      })),
    };
  }
}
