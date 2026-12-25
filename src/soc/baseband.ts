/**
 * Be:Comm 3GPP TS 27.007 Baseband Modem Controller (0x1000_6000)
 *
 * Strictly coupled to the real eSIM Secure Element (0x1000_7000):
 *   - No valid eSIM profile -> `+CME ERROR: SIM not inserted`, unregistered (`+COPS: 0`), `+CSQ: 99,99`.
 *   - Valid eSIM profile -> `+CPIN: READY`, real IMSI/ICCID from eSIM, `+COPS: 0,0,"Be:Comm",7`, live RSSI/BER.
 *   - Fires hardware IRQ (GICv3 SPI 37 / legacy IRQ 5) on AT response, SMS arrival, and network state changes.
 */

import { EsimSecureElement } from './esim';
import {
  BASEBAND_CMD,
  BASEBAND_CTRL,
  BASEBAND_ID_VALUE,
  BASEBAND_INT,
  BASEBAND_REG,
  BASEBAND_RX_BUF_SIZE,
  BASEBAND_STATUS,
  BASEBAND_TX_BUF_SIZE,
} from './memoryMap';

export interface SmsMessage {
  index: number;
  sender: string;
  body: string;
  timestampMs: number;
  read: boolean;
}

export interface BasebandState {
  enabled: boolean;
  simReady: boolean;
  registered: boolean;
  regStat: number;
  operator: string | null;
  rssi: number;
  ber: number;
  intStatus: number;
  rxPending: number;
  smsCount: number;
  cmdCount: number;
  lastCommand: string | null;
  lastResponse: string | null;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export class BasebandModemDevice {
  private readonly esim: EsimSecureElement;
  private onIrqChange?: (asserted: boolean) => void;

  private ctrl = BASEBAND_CTRL.ENABLE | BASEBAND_CTRL.IRQ_ENABLE | BASEBAND_CTRL.URC_ENABLE;
  private intStatus = 0;
  private echo = false;

  private readonly txBuf = new Uint8Array(BASEBAND_TX_BUF_SIZE);
  private txLen = 0;

  private rxQueue: number[] = [];
  private readonly rxSnapshot = new Uint8Array(BASEBAND_RX_BUF_SIZE);

  private regStat = 0; // 0=not registered, 1=home network (Be:Comm)
  private rssi = 99; // 99=unknown / no service
  private ber = 99;
  private customRssi = 24;
  private customBer = 0;

  private smsStore: SmsMessage[] = [];
  private nextSmsIndex = 1;
  private cmdCount = 0;
  private lastCommand: string | null = null;
  private lastResponse: string | null = null;
  private irqAsserted = false;

  constructor(esim: EsimSecureElement, onIrqChange?: (asserted: boolean) => void) {
    this.esim = esim;
    this.onIrqChange = onIrqChange;
    this.syncNetworkFromEsim(false);
  }

  public setOnIrqChange(cb: (asserted: boolean) => void): void {
    this.onIrqChange = cb;
  }

  public reset(): void {
    this.ctrl = BASEBAND_CTRL.ENABLE | BASEBAND_CTRL.IRQ_ENABLE | BASEBAND_CTRL.URC_ENABLE;
    this.intStatus = 0;
    this.echo = false;
    this.txBuf.fill(0);
    this.txLen = 0;
    this.rxQueue = [];
    this.rxSnapshot.fill(0);
    this.cmdCount = 0;
    this.lastCommand = null;
    this.lastResponse = null;
    this.smsStore = [];
    this.nextSmsIndex = 1;
    this.syncNetworkFromEsim(false);
    this.updateIrqLine();
  }

  /** Called whenever eSIM NVRAM changes (provisioned, hydrated, or deleted). */
  public onEsimStateChanged(): void {
    this.syncNetworkFromEsim(true);
  }

  private syncNetworkFromEsim(emitEvent: boolean): void {
    const prevReg = this.regStat;
    const prevRssi = this.rssi;
    if ((this.ctrl & BASEBAND_CTRL.ENABLE) !== 0 && this.esim.hasActiveProfile()) {
      this.regStat = 1; // Registered, home network
      this.rssi = this.customRssi;
      this.ber = this.customBer;
    } else {
      this.regStat = 0; // Not registered
      this.rssi = 99;
      this.ber = 99;
    }

    if (emitEvent && (this.regStat !== prevReg || this.rssi !== prevRssi)) {
      if ((this.ctrl & BASEBAND_CTRL.URC_ENABLE) !== 0) {
        this.enqueueRx(`\r\n+CREG: ${this.regStat}\r\n`);
      }
      this.intStatus |= BASEBAND_INT.NET_STATE_CHANGED;
      this.updateIrqLine();
    }
  }

  /** Updates virtual tower signal quality and raises a NET_STATE_CHANGED IRQ when registered. */
  public setSignalStrength(rssi: number, ber = 0): void {
    this.customRssi = Math.max(0, Math.min(31, Math.floor(rssi)));
    this.customBer = Math.max(0, Math.min(7, Math.floor(ber)));
    this.syncNetworkFromEsim(true);
  }

  /** Injects an inbound SMS into the modem and raises SMS_RECEIVED hardware IRQ. */
  public receiveSms(sender: string, body: string): SmsMessage {
    const msg: SmsMessage = {
      index: this.nextSmsIndex++,
      sender: sender.trim() || 'Be:Comm',
      body,
      timestampMs: Date.now(),
      read: false,
    };
    this.smsStore.push(msg);
    if ((this.ctrl & BASEBAND_CTRL.URC_ENABLE) !== 0) {
      this.enqueueRx(`\r\n+CMTI: "SM",${msg.index}\r\n`);
    }
    this.intStatus |= BASEBAND_INT.SMS_RECEIVED;
    this.updateIrqLine();
    return msg;
  }

  private enqueueRx(text: string): void {
    const bytes = textEncoder.encode(text);
    for (let i = 0; i < bytes.length; i += 1) {
      if (this.rxQueue.length >= BASEBAND_RX_BUF_SIZE) {
        this.rxQueue.shift();
      }
      this.rxQueue.push(bytes[i]);
    }
    this.syncRxSnapshot();
  }

  private syncRxSnapshot(): void {
    this.rxSnapshot.fill(0);
    const len = Math.min(this.rxQueue.length, BASEBAND_RX_BUF_SIZE);
    for (let i = 0; i < len; i += 1) {
      this.rxSnapshot[i] = this.rxQueue[i];
    }
  }

  private updateIrqLine(): void {
    const want = (this.ctrl & BASEBAND_CTRL.IRQ_ENABLE) !== 0 && this.intStatus !== 0;
    if (want !== this.irqAsserted) {
      this.irqAsserted = want;
      this.onIrqChange?.(want);
    }
  }

  /** Executes a single 3GPP TS 27.007 AT command line and queues the modem response. */
  public executeAtCommand(rawInput: string): string {
    if ((this.ctrl & BASEBAND_CTRL.ENABLE) === 0) {
      return '';
    }
    this.syncNetworkFromEsim(false);

    const line = rawInput.replace(/\r|\n|\0/g, '').trim();
    const upper = line.toUpperCase();
    this.cmdCount += 1;
    this.lastCommand = line;

    let response = '';
    const profile = this.esim.hasActiveProfile() ? this.esim.getProfile() : null;

    if (upper === '' || upper === 'AT') {
      response = '\r\nOK\r\n';
    } else if (upper === 'ATE0') {
      this.echo = false;
      response = '\r\nOK\r\n';
    } else if (upper === 'ATE1') {
      this.echo = true;
      response = '\r\nOK\r\n';
    } else if (upper === 'AT+CGMI') {
      response = '\r\nBe:Comm\r\n\r\nOK\r\n';
    } else if (upper === 'AT+CGMM') {
      response = '\r\nBCM1-5G-MODEM\r\n\r\nOK\r\n';
    } else if (upper === 'AT+CPIN?') {
      response = profile ? '\r\n+CPIN: READY\r\n\r\nOK\r\n' : '\r\n+CME ERROR: SIM not inserted\r\n';
    } else if (upper === 'AT+CIMI') {
      response = profile ? `\r\n${profile.imsi}\r\n\r\nOK\r\n` : '\r\n+CME ERROR: SIM not inserted\r\n';
    } else if (upper === 'AT+CCID' || upper === 'AT+ICCID' || upper === 'AT+QCCID') {
      response = profile ? `\r\n+CCID: ${profile.iccid}\r\n\r\nOK\r\n` : '\r\n+CME ERROR: SIM not inserted\r\n';
    } else if (upper === 'AT+COPS?') {
      response =
        profile && this.regStat === 1
          ? `\r\n+COPS: 0,0,"${profile.carrier}",7\r\n\r\nOK\r\n`
          : '\r\n+COPS: 0\r\n\r\nOK\r\n';
    } else if (upper === 'AT+CREG?') {
      response = `\r\n+CREG: 0,${this.regStat}\r\n\r\nOK\r\n`;
    } else if (upper === 'AT+CGREG?') {
      response = `\r\n+CGREG: 0,${this.regStat}\r\n\r\nOK\r\n`;
    } else if (upper === 'AT+CEREG?') {
      response = `\r\n+CEREG: 0,${this.regStat}\r\n\r\nOK\r\n`;
    } else if (upper === 'AT+CSQ') {
      response = `\r\n+CSQ: ${this.rssi},${this.ber}\r\n\r\nOK\r\n`;
    } else if (upper === 'AT+CMGL' || upper.startsWith('AT+CMGL=')) {
      if (!profile) {
        response = '\r\n+CME ERROR: SIM not inserted\r\n';
      } else {
        const lines = this.smsStore.map(
          (m) => `+CMGL: ${m.index},"${m.read ? 'REC READ' : 'REC UNREAD'}","${m.sender}"\r\n${m.body}`,
        );
        response = lines.length > 0 ? `\r\n${lines.join('\r\n')}\r\n\r\nOK\r\n` : '\r\nOK\r\n';
      }
    } else if (upper.startsWith('AT+CMGR=')) {
      if (!profile) {
        response = '\r\n+CME ERROR: SIM not inserted\r\n';
      } else {
        const idx = Number(upper.slice('AT+CMGR='.length));
        const msg = this.smsStore.find((m) => m.index === idx);
        if (!msg) {
          response = '\r\nERROR\r\n';
        } else {
          msg.read = true;
          response = `\r\n+CMGR: "REC READ","${msg.sender}"\r\n${msg.body}\r\n\r\nOK\r\n`;
        }
      }
    } else if (upper.startsWith('AT+CMGD=')) {
      const idx = Number(upper.slice('AT+CMGD='.length));
      this.smsStore = this.smsStore.filter((m) => m.index !== idx);
      response = '\r\nOK\r\n';
    } else {
      response = '\r\nERROR\r\n';
    }

    this.lastResponse = response;
    if (this.echo && line.length > 0) {
      this.enqueueRx(`${line}\r\n`);
    }
    this.enqueueRx(response);
    this.intStatus |= BASEBAND_INT.AT_RESP_READY;
    this.updateIrqLine();
    return response;
  }

  private popRxByte(): number {
    if (this.rxQueue.length === 0) return 0;
    const b = this.rxQueue.shift() ?? 0;
    this.syncRxSnapshot();
    if (this.rxQueue.length === 0 && (this.intStatus & BASEBAND_INT.AT_RESP_READY) !== 0) {
      this.intStatus &= ~BASEBAND_INT.AT_RESP_READY;
      this.updateIrqLine();
    }
    return b;
  }

  public read8(offset: number): number {
    if (offset === BASEBAND_REG.RX_DATA) {
      return this.popRxByte();
    }
    if (offset >= BASEBAND_REG.TX_BUF && offset < BASEBAND_REG.TX_BUF + BASEBAND_TX_BUF_SIZE) {
      return this.txBuf[offset - BASEBAND_REG.TX_BUF];
    }
    if (offset >= BASEBAND_REG.RX_BUF && offset < BASEBAND_REG.RX_BUF + BASEBAND_RX_BUF_SIZE) {
      return this.rxSnapshot[offset - BASEBAND_REG.RX_BUF];
    }
    const aligned = offset & ~3;
    const shift = (offset & 3) * 8;
    return (this.read32(aligned) >>> shift) & 0xff;
  }

  public write8(offset: number, value: number): void {
    const b = value & 0xff;
    if (offset === BASEBAND_REG.TX_DATA) {
      if (b === 0x0a || b === 0x0d) {
        if (this.txLen > 0) {
          const cmd = textDecoder.decode(this.txBuf.subarray(0, this.txLen));
          this.txBuf.fill(0);
          this.txLen = 0;
          this.executeAtCommand(cmd);
        }
      } else if (this.txLen < BASEBAND_TX_BUF_SIZE) {
        this.txBuf[this.txLen++] = b;
      }
      return;
    }
    if (offset >= BASEBAND_REG.TX_BUF && offset < BASEBAND_REG.TX_BUF + BASEBAND_TX_BUF_SIZE) {
      const idx = offset - BASEBAND_REG.TX_BUF;
      this.txBuf[idx] = b;
      if (b !== 0 && idx + 1 > this.txLen) {
        this.txLen = idx + 1;
      }
      return;
    }
    this.write32(offset & ~3, b);
  }

  public read32(offset: number): number {
    if (offset >= BASEBAND_REG.TX_BUF && offset < BASEBAND_REG.TX_BUF + BASEBAND_TX_BUF_SIZE) {
      const i = offset - BASEBAND_REG.TX_BUF;
      return (
        ((this.txBuf[i] ?? 0) |
          ((this.txBuf[i + 1] ?? 0) << 8) |
          ((this.txBuf[i + 2] ?? 0) << 16) |
          ((this.txBuf[i + 3] ?? 0) << 24)) >>>
        0
      );
    }
    if (offset >= BASEBAND_REG.RX_BUF && offset < BASEBAND_REG.RX_BUF + BASEBAND_RX_BUF_SIZE) {
      const i = offset - BASEBAND_REG.RX_BUF;
      return (
        ((this.rxSnapshot[i] ?? 0) |
          ((this.rxSnapshot[i + 1] ?? 0) << 8) |
          ((this.rxSnapshot[i + 2] ?? 0) << 16) |
          ((this.rxSnapshot[i + 3] ?? 0) << 24)) >>>
        0
      );
    }

    switch (offset) {
      case BASEBAND_REG.ID:
        return BASEBAND_ID_VALUE;
      case BASEBAND_REG.CTRL:
        return this.ctrl >>> 0;
      case BASEBAND_REG.STATUS: {
        let s = 0;
        if ((this.ctrl & BASEBAND_CTRL.ENABLE) !== 0) s |= BASEBAND_STATUS.ONLINE;
        if (this.esim.hasActiveProfile()) s |= BASEBAND_STATUS.SIM_READY;
        if (this.regStat === 1) s |= BASEBAND_STATUS.REGISTERED;
        if (this.rxQueue.length > 0) s |= BASEBAND_STATUS.RX_READY;
        return s >>> 0;
      }
      case BASEBAND_REG.TX_LEN:
        return this.txLen >>> 0;
      case BASEBAND_REG.RX_LEN:
        return this.rxQueue.length >>> 0;
      case BASEBAND_REG.RX_DATA:
        return this.popRxByte();
      case BASEBAND_REG.REG_STATE:
        return this.regStat >>> 0;
      case BASEBAND_REG.SIGNAL_RSSI:
        return this.rssi >>> 0;
      case BASEBAND_REG.SIGNAL_BER:
        return this.ber >>> 0;
      case BASEBAND_REG.INT_STATUS:
        return this.intStatus >>> 0;
      case BASEBAND_REG.SMS_COUNT:
        return this.smsStore.filter((m) => !m.read).length >>> 0;
      case BASEBAND_REG.CMD_COUNT:
        return this.cmdCount >>> 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): void {
    const v = value >>> 0;
    if (offset >= BASEBAND_REG.TX_BUF && offset < BASEBAND_REG.TX_BUF + BASEBAND_TX_BUF_SIZE) {
      const base = offset - BASEBAND_REG.TX_BUF;
      for (let i = 0; i < 4 && base + i < BASEBAND_TX_BUF_SIZE; i += 1) {
        const b = (v >>> (i * 8)) & 0xff;
        this.txBuf[base + i] = b;
        if (b !== 0 && base + i + 1 > this.txLen) {
          this.txLen = base + i + 1;
        }
      }
      return;
    }

    switch (offset) {
      case BASEBAND_REG.CTRL:
        this.ctrl = v & 0x7;
        this.syncNetworkFromEsim(true);
        this.updateIrqLine();
        break;
      case BASEBAND_REG.TX_LEN:
        this.txLen = Math.min(BASEBAND_TX_BUF_SIZE, v);
        if (this.txLen === 0) this.txBuf.fill(0);
        break;
      case BASEBAND_REG.TX_DATA:
        this.write8(BASEBAND_REG.TX_DATA, v & 0xff);
        break;
      case BASEBAND_REG.CMD: {
        if (v === BASEBAND_CMD.SEND_AT) {
          const cmd = textDecoder.decode(this.txBuf.subarray(0, this.txLen));
          this.txBuf.fill(0);
          this.txLen = 0;
          this.executeAtCommand(cmd);
        } else if (v === BASEBAND_CMD.CLEAR_RX) {
          this.rxQueue = [];
          this.syncRxSnapshot();
          this.intStatus &= ~BASEBAND_INT.AT_RESP_READY;
          this.updateIrqLine();
        } else if (v === BASEBAND_CMD.CLEAR_TX) {
          this.txBuf.fill(0);
          this.txLen = 0;
        } else if (v === BASEBAND_CMD.RESET_MODEM) {
          this.reset();
        } else if (v === BASEBAND_CMD.POLL_NETWORK) {
          this.syncNetworkFromEsim(true);
        }
        break;
      }
      case BASEBAND_REG.INT_CLEAR:
        this.intStatus &= ~v;
        this.updateIrqLine();
        break;
    }
  }

  public getState(): BasebandState {
    return {
      enabled: (this.ctrl & BASEBAND_CTRL.ENABLE) !== 0,
      simReady: this.esim.hasActiveProfile(),
      registered: this.regStat === 1,
      regStat: this.regStat,
      operator: this.regStat === 1 ? (this.esim.getProfile()?.carrier ?? null) : null,
      rssi: this.rssi,
      ber: this.ber,
      intStatus: this.intStatus,
      rxPending: this.rxQueue.length,
      smsCount: this.smsStore.filter((m) => !m.read).length,
      cmdCount: this.cmdCount,
      lastCommand: this.lastCommand,
      lastResponse: this.lastResponse,
    };
  }
}
