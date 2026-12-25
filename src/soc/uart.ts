/**
 * UART0 Serial Console Peripheral (PL011-inspired MMIO device at 0x1000_1000)
 */

import {
  UART0_REG,
  UART_FR_RXFE,
  UART_FR_RXFF,
  UART_FR_TXFE,
  UART_INT_RX,
} from './memoryMap';

const RX_FIFO_CAPACITY = 256;

export interface UartResult {
  value: number;
  fault?: 'NONE';
}

export class Uart0Device {
  private readonly rxFifo: number[] = [];
  private txBytes = 0;
  private rxBytes = 0;
  private controlReg = (1 << 9) | (1 << 8) | 1; // RXE | TXE | UARTEN
  private ibrd = 13; // 115200 baud nominal placeholder divisor
  private fbrd = 1;
  private lcrH = 0x70; // 8N1, FIFOs enabled
  private imsc = 0;
  private onTxChar: (ch: string, byte: number) => void;
  private onRxChanged?: (pendingCount: number) => void;
  private onIrqChange?: (asserted: boolean) => void;

  constructor(
    onTxChar: (ch: string, byte: number) => void,
    onRxChanged?: (pendingCount: number) => void,
    onIrqChange?: (asserted: boolean) => void,
  ) {
    this.onTxChar = onTxChar;
    this.onRxChanged = onRxChanged;
    this.onIrqChange = onIrqChange;
  }

  public setCallbacks(
    onTxChar: (ch: string, byte: number) => void,
    onRxChanged?: (pendingCount: number) => void,
    onIrqChange?: (asserted: boolean) => void,
  ): void {
    this.onTxChar = onTxChar;
    this.onRxChanged = onRxChanged;
    this.onIrqChange = onIrqChange;
  }

  private syncIrq(): void {
    const asserted = this.rxFifo.length > 0 && (this.imsc & UART_INT_RX) !== 0;
    this.onIrqChange?.(asserted);
  }

  public reset(): void {
    this.rxFifo.length = 0;
    this.txBytes = 0;
    this.rxBytes = 0;
    this.controlReg = (1 << 9) | (1 << 8) | 1;
    this.ibrd = 13;
    this.fbrd = 1;
    this.lcrH = 0x70;
    this.imsc = 0;
    this.onRxChanged?.(0);
    this.onIrqChange?.(false);
  }

  public pushRxText(text: string): number {
    let pushed = 0;
    for (let i = 0; i < text.length; i += 1) {
      if (this.rxFifo.length >= RX_FIFO_CAPACITY) {
        break;
      }
      this.rxFifo.push(text.charCodeAt(i) & 0xff);
      pushed += 1;
    }
    if (pushed > 0) {
      this.onRxChanged?.(this.rxFifo.length);
      this.syncIrq();
    }
    return pushed;
  }

  public getPendingRxCount(): number {
    return this.rxFifo.length;
  }

  public writeTxByteDirect(byte: number): void {
    const b = byte & 0xff;
    this.txBytes += 1;
    const ch =
      b === 0x0d
        ? '\r'
        : b === 0x0a
          ? '\n'
          : b === 0x09
            ? '\t'
            : b >= 0x20 && b <= 0x7e
              ? String.fromCharCode(b)
              : '.';
    this.onTxChar(ch, b);
  }

  public popRxByteDirect(): number | null {
    if (this.rxFifo.length === 0) return null;
    const byte = this.rxFifo.shift() ?? 0;
    this.rxBytes += 1;
    this.onRxChanged?.(this.rxFifo.length);
    this.syncIrq();
    return byte & 0xff;
  }

  public getStats(): { txBytes: number; rxBytes: number; rxPending: number; enabled: boolean } {
    return {
      txBytes: this.txBytes,
      rxBytes: this.rxBytes,
      rxPending: this.rxFifo.length,
      enabled: (this.controlReg & 1) !== 0,
    };
  }

  public read32(offset: number): number {
    switch (offset) {
      case UART0_REG.DR: {
        if (this.rxFifo.length === 0) {
          return 0;
        }
        const byte = this.rxFifo.shift() ?? 0;
        this.rxBytes += 1;
        this.onRxChanged?.(this.rxFifo.length);
        this.syncIrq();
        return byte & 0xff;
      }
      case UART0_REG.RSR:
        return 0;
      case UART0_REG.FR: {
        let flags = UART_FR_TXFE; // TX FIFO completes immediately in synchronous bus
        if (this.rxFifo.length === 0) {
          flags |= UART_FR_RXFE;
        } else if (this.rxFifo.length >= RX_FIFO_CAPACITY) {
          flags |= UART_FR_RXFF;
        }
        return flags >>> 0;
      }
      case UART0_REG.IBRD:
        return this.ibrd;
      case UART0_REG.FBRD:
        return this.fbrd;
      case UART0_REG.LCR_H:
        return this.lcrH;
      case UART0_REG.CR:
        return this.controlReg;
      case UART0_REG.IMSC:
        return this.imsc;
      case UART0_REG.MIS:
        return this.rxFifo.length > 0 ? this.imsc & UART_INT_RX : 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): void {
    const val = value >>> 0;
    switch (offset) {
      case UART0_REG.DR: {
        const byte = val & 0xff;
        if ((this.controlReg & 1) !== 0 && (this.controlReg & (1 << 8)) !== 0) {
          this.txBytes += 1;
          const ch = byte === 0x0d ? '\r' : byte === 0x0a ? '\n' : byte === 0x09 ? '\t' : byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : `.`;
          this.onTxChar(ch, byte);
        }
        break;
      }
      case UART0_REG.RSR:
        break;
      case UART0_REG.IBRD:
        this.ibrd = val & 0xffff;
        break;
      case UART0_REG.FBRD:
        this.fbrd = val & 0x3f;
        break;
      case UART0_REG.LCR_H:
        this.lcrH = val & 0xff;
        break;
      case UART0_REG.CR:
        this.controlReg = val & 0xffff;
        break;
      case UART0_REG.IMSC:
        this.imsc = val & 0x7ff;
        this.syncIrq();
        break;
      case UART0_REG.ICR:
        if ((val & UART_INT_RX) !== 0 && this.rxFifo.length === 0) {
          this.onIrqChange?.(false);
        }
        break;
      default:
        break;
    }
  }
}
