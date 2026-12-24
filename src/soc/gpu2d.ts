/**
 * Hardware 2D Blitter / Compositor (GPU2D) at 0x1000_4800
 * Offloads FILL_RECT, ALPHA_FILL_RECT, and BLIT_COPY directly against System RAM
 * so Snowstrom OS UI rendering stays fast without software pixel loops.
 */

import {
  DISPLAY_DEFAULT_HEIGHT,
  DISPLAY_DEFAULT_WIDTH,
  DISPLAY_FB_ADDR,
  GPU2D_CMD,
  GPU2D_ID_VALUE,
  GPU2D_REG,
  RAM_SIZE,
} from './memoryMap';

export class Gpu2dDevice {
  private fbAddr = DISPLAY_FB_ADDR;
  private fbWidth = DISPLAY_DEFAULT_WIDTH;
  private fbHeight = DISPLAY_DEFAULT_HEIGHT;
  private dstX = 0;
  private dstY = 0;
  private rectW = 0;
  private rectH = 0;
  private color = 0xff000000;
  private srcAddr = 0;
  private srcStride = 0;
  private error = false;
  private opsCount = 0;

  public reset(): void {
    this.fbAddr = DISPLAY_FB_ADDR;
    this.fbWidth = DISPLAY_DEFAULT_WIDTH;
    this.fbHeight = DISPLAY_DEFAULT_HEIGHT;
    this.dstX = 0;
    this.dstY = 0;
    this.rectW = 0;
    this.rectH = 0;
    this.color = 0xff000000;
    this.srcAddr = 0;
    this.srcStride = 0;
    this.error = false;
    this.opsCount = 0;
  }

  public read32(offset: number): number {
    switch (offset) {
      case GPU2D_REG.ID:
        return GPU2D_ID_VALUE;
      case GPU2D_REG.STATUS:
        return 1 | (this.error ? 2 : 0);
      case GPU2D_REG.FB_ADDR:
        return this.fbAddr >>> 0;
      case GPU2D_REG.FB_WIDTH:
        return this.fbWidth >>> 0;
      case GPU2D_REG.FB_HEIGHT:
        return this.fbHeight >>> 0;
      case GPU2D_REG.DST_X:
        return this.dstX >>> 0;
      case GPU2D_REG.DST_Y:
        return this.dstY >>> 0;
      case GPU2D_REG.RECT_W:
        return this.rectW >>> 0;
      case GPU2D_REG.RECT_H:
        return this.rectH >>> 0;
      case GPU2D_REG.COLOR:
        return this.color >>> 0;
      case GPU2D_REG.SRC_ADDR:
        return this.srcAddr >>> 0;
      case GPU2D_REG.SRC_STRIDE:
        return this.srcStride >>> 0;
      case GPU2D_REG.OPS_CNT:
        return this.opsCount >>> 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number, ramBytes: Uint8Array, ramView: DataView): void {
    const val = value >>> 0;
    switch (offset) {
      case GPU2D_REG.FB_ADDR:
        this.fbAddr = val;
        break;
      case GPU2D_REG.FB_WIDTH:
        this.fbWidth = val;
        break;
      case GPU2D_REG.FB_HEIGHT:
        this.fbHeight = val;
        break;
      case GPU2D_REG.DST_X:
        this.dstX = val;
        break;
      case GPU2D_REG.DST_Y:
        this.dstY = val;
        break;
      case GPU2D_REG.RECT_W:
        this.rectW = val;
        break;
      case GPU2D_REG.RECT_H:
        this.rectH = val;
        break;
      case GPU2D_REG.COLOR:
        this.color = val;
        break;
      case GPU2D_REG.SRC_ADDR:
        this.srcAddr = val;
        break;
      case GPU2D_REG.SRC_STRIDE:
        this.srcStride = val;
        break;
      case GPU2D_REG.CMD:
        this.executeCommand(val, ramBytes, ramView);
        break;
      default:
        break;
    }
  }

  private executeCommand(cmd: number, ramBytes: Uint8Array, ramView: DataView): void {
    this.error = false;
    const fbByteSize = this.fbWidth * this.fbHeight * 4;
    if (
      this.fbWidth === 0 ||
      this.fbHeight === 0 ||
      this.fbAddr + fbByteSize > RAM_SIZE
    ) {
      this.error = true;
      return;
    }

    const x0 = Math.max(0, Math.min(this.fbWidth, this.dstX));
    const y0 = Math.max(0, Math.min(this.fbHeight, this.dstY));
    const x1 = Math.max(x0, Math.min(this.fbWidth, this.dstX + this.rectW));
    const y1 = Math.max(y0, Math.min(this.fbHeight, this.dstY + this.rectH));
    const stride = this.fbWidth * 4;

    if (cmd === GPU2D_CMD.FILL_RECT) {
      for (let y = y0; y < y1; y += 1) {
        let off = this.fbAddr + y * stride + x0 * 4;
        for (let x = x0; x < x1; x += 1) {
          ramView.setUint32(off, this.color, true);
          off += 4;
        }
      }
      this.opsCount += 1;
      return;
    }

    if (cmd === GPU2D_CMD.ALPHA_FILL_RECT) {
      const sr = this.color & 0xff;
      const sg = (this.color >>> 8) & 0xff;
      const sb = (this.color >>> 16) & 0xff;
      const sa = (this.color >>> 24) & 0xff;
      const invA = 255 - sa;
      for (let y = y0; y < y1; y += 1) {
        let off = this.fbAddr + y * stride + x0 * 4;
        for (let x = x0; x < x1; x += 1) {
          const dr = ramBytes[off];
          const dg = ramBytes[off + 1];
          const db = ramBytes[off + 2];
          ramBytes[off] = (sr * sa + dr * invA) / 255;
          ramBytes[off + 1] = (sg * sa + dg * invA) / 255;
          ramBytes[off + 2] = (sb * sa + db * invA) / 255;
          ramBytes[off + 3] = 0xff;
          off += 4;
        }
      }
      this.opsCount += 1;
      return;
    }

    if (cmd === GPU2D_CMD.BLIT_COPY) {
      const w = x1 - x0;
      const h = y1 - y0;
      if (w === 0 || h === 0) {
        this.opsCount += 1;
        return;
      }
      const srcRowBytes = w * 4;
      const effectiveSrcStride = this.srcStride > 0 ? this.srcStride : srcRowBytes;
      if (this.srcAddr + (h - 1) * effectiveSrcStride + srcRowBytes > RAM_SIZE) {
        this.error = true;
        return;
      }
      for (let row = 0; row < h; row += 1) {
        const sOff = this.srcAddr + row * effectiveSrcStride;
        const dOff = this.fbAddr + (y0 + row) * stride + x0 * 4;
        ramBytes.copyWithin(dOff, sOff, sOff + srcRowBytes);
      }
      this.opsCount += 1;
      return;
    }

    this.error = true;
  }
}
