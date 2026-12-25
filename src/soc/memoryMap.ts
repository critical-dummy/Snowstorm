/**
 * SnowBoard-M1 Physical Memory Map & Hardware Definitions
 * Pure TypeScript — zero external emulator dependencies.
 */

export const RAM_BASE = 0x0000_0000;
export const RAM_SIZE = 0x0400_0000; // 64 MiB (0x0000_0000 ~ 0x03FF_FFFF)
export const RAM_END = RAM_BASE + RAM_SIZE - 1;

// Conventional RAM layout used by BootROM
export const BOOT_VECTOR_ADDR = 0x0000_0000;
export const BOOT_DATA_ADDR = 0x0000_0800;
export const RAM_TEST_ADDR = 0x0001_0000;
export const UFS_DMA_TX_ADDR = 0x0002_0000; // 512B POST write scratch buffer
export const UFS_DMA_RX_ADDR = 0x0002_0400; // 512B POST read-back scratch buffer
export const AUDIO_RING_ADDR = 0x01e0_0000; // 1 MiB I2S PCM ring buffer region cleanly below DTB
export const DISPLAY_FB_ADDR = 0x0200_0000;
export const DISPLAY_DEFAULT_WIDTH = 144;
export const DISPLAY_DEFAULT_HEIGHT = 256;
export const STACK_TOP_ADDR = 0x03ff_fff0;

// Linux ARM64 Boot Protocol & Flattened Device Tree (DTB) layout
export const SMP_CORE_COUNT = 4;
export const KERNEL_LOAD_ADDR = 0x0008_0000; // Standard ARM64 TEXT_OFFSET
export const DTB_LOAD_ADDR = 0x01f0_0000; // 1 MiB reserved cleanly below framebuffer
export const DTB_MAX_SIZE = 0x0010_0000;
export const FDT_MAGIC = 0xd00dfeed;
export const LINUX_ARM64_IMAGE_MAGIC = 0x644d5241; // "ARM\x64" at offset 0x38

// ARM PSCI v1.1 Function IDs (SMC32 / SMC64)
export const PSCI_VERSION_1_1 = 0x0001_0001;
export const PSCI_FN = {
  VERSION: 0x8400_0000,
  CPU_SUSPEND_32: 0x8400_0001,
  CPU_OFF: 0x8400_0002,
  CPU_ON_32: 0x8400_0003,
  AFFINITY_INFO_32: 0x8400_0004,
  SYSTEM_OFF: 0x8400_0008,
  SYSTEM_RESET: 0x8400_0009,
  PSCI_FEATURES: 0x8400_000a,
  CPU_SUSPEND_64: 0xc400_0001,
  CPU_ON_64: 0xc400_0003,
  AFFINITY_INFO_64: 0xc400_0004,
} as const;

export const PSCI_RET = {
  SUCCESS: 0,
  NOT_SUPPORTED: -1,
  INVALID_PARAMETERS: -2,
  DENIED: -3,
  ALREADY_ON: -4,
  ON_PENDING: -5,
  INTERNAL_FAILURE: -6,
  NOT_PRESENT: -7,
  DISABLED: -8,
  INVALID_ADDRESS: -9,
} as const;

export const PSCI_AFFINITY = {
  ON: 0,
  OFF: 1,
  ON_PENDING: 2,
} as const;

// MMIO Peripheral Windows (non-overlapping apertures)
export const PMIC_BASE = 0x1000_0000;
export const PMIC_SIZE = 0x0000_0800; // 0x1000_0000 ~ 0x1000_07FF

export const GIC_BASE = 0x1000_0800;
export const GIC_SIZE = 0x0000_0400; // 0x1000_0800 ~ 0x1000_0BFF

export const TIMER_BASE = 0x1000_0c00;
export const TIMER_SIZE = 0x0000_0400; // 0x1000_0C00 ~ 0x1000_0FFF

export const UART0_BASE = 0x1000_1000;
export const UART0_SIZE = 0x0000_1000; // 0x1000_1000 ~ 0x1000_1FFF

export const DISPLAY_BASE = 0x1000_2000;
export const DISPLAY_SIZE = 0x0000_1000; // 0x1000_2000 ~ 0x1000_2FFF

export const TOUCH_BASE = 0x1000_3000;
export const TOUCH_SIZE = 0x0000_1000; // 0x1000_3000 ~ 0x1000_3FFF

// OS Survival & Acceleration Subsystem (0x1000_4000 ~ 0x1000_4FFF)
export const RTC_BASE = 0x1000_4000;
export const RTC_SIZE = 0x0000_0400; // 0x1000_4000 ~ 0x1000_43FF

export const WDT_BASE = 0x1000_4400;
export const WDT_SIZE = 0x0000_0400; // 0x1000_4400 ~ 0x1000_47FF

export const GPU2D_BASE = 0x1000_4800;
export const GPU2D_SIZE = 0x0000_0400; // 0x1000_4800 ~ 0x1000_4BFF

export const BATTERY_BASE = 0x1000_4c00;
export const BATTERY_SIZE = 0x0000_0400; // 0x1000_4C00 ~ 0x1000_4FFF

export const STORAGE_BASE = 0x1000_5000;
export const STORAGE_SIZE = 0x0000_1000; // 0x1000_5000 ~ 0x1000_5FFF

// Be:Comm Telephony Subsystem (ONLINE)
export const BASEBAND_BASE = 0x1000_6000;
export const BASEBAND_SIZE = 0x0000_1000; // 0x1000_6000 ~ 0x1000_6FFF

export const ESIM_BASE = 0x1000_7000;
export const ESIM_SIZE = 0x0000_1000; // 0x1000_7000 ~ 0x1000_7FFF

// Wireless, Audio I2S DSP, and Sensor Hub Subsystems (ONLINE)
export const WIFI_BASE = 0x1000_8000;
export const WIFI_SIZE = 0x0000_1000; // 0x1000_8000 ~ 0x1000_8FFF

export const AUDIO_BASE = 0x1000_9000;
export const AUDIO_SIZE = 0x0000_1000; // 0x1000_9000 ~ 0x1000_9FFF

export const SENSOR_BASE = 0x1000_a000;
export const SENSOR_SIZE = 0x0000_1000; // 0x1000_A000 ~ 0x1000_AFFF

// ARM GICv3 Standard Apertures (QEMU/virt-aligned physical placement below 0x1000_0000)
export const GICD_BASE = 0x0800_0000;
export const GICD_SIZE = 0x0001_0000; // 64 KiB Distributor

export const GICR_STRIDE = 0x0002_0000; // 128 KiB per core (RD_base 64K + SGI_base 64K)
export const GICR_BASE = 0x080a_0000;
export const GICR_SIZE = SMP_CORE_COUNT * GICR_STRIDE; // 512 KiB for 4 cores

// VirtIO-MMIO v2 (Modern) Slots
export const VIRTIO_SIZE = 0x0000_0200; // 512B per slot
export const VIRTIO_BLK_BASE = 0x0a00_0000; // DeviceID=2, SPI 16 (INTID 48)
export const VIRTIO_CONSOLE_BASE = 0x0a00_0200; // DeviceID=3, SPI 17 (INTID 49)

// GICv3 Architectural Register Offsets
export const GICV3_REG = {
  // Distributor (GICD)
  GICD_CTLR: 0x0000,
  GICD_TYPER: 0x0004,
  GICD_IIDR: 0x0008,
  GICD_IGROUPR0: 0x0080,
  GICD_ISENABLER0: 0x0100,
  GICD_ICENABLER0: 0x0180,
  GICD_ISPENDR0: 0x0200,
  GICD_ICPENDR0: 0x0280,
  GICD_ISACTIVER0: 0x0300,
  GICD_ICACTIVER0: 0x0380,
  GICD_IPRIORITYR: 0x0400,
  GICD_ICFGR: 0x0c00,
  GICD_IROUTER: 0x6000,
  GICD_PIDR2: 0xffe8, // 0x30 = GICv3 ArchRev 3
  // Redistributor RD_base (+0x00000)
  GICR_CTLR: 0x0000,
  GICR_IIDR: 0x0004,
  GICR_TYPER: 0x0008,
  GICR_WAKER: 0x0014,
  GICR_PIDR2: 0xffe8,
  // Redistributor SGI_base (+0x10000)
  GICR_SGI_BASE: 0x10000,
  GICR_IGROUPR0: 0x10080,
  GICR_ISENABLER0: 0x10100,
  GICR_ICENABLER0: 0x10180,
  GICR_ISPENDR0: 0x10200,
  GICR_ICPENDR0: 0x10280,
  GICR_ISACTIVER0: 0x10300,
  GICR_ICACTIVER0: 0x10380,
  GICR_IPRIORITYR: 0x10400,
  GICR_ICFGR0: 0x10c00,
  GICR_ICFGR1: 0x10c04,
} as const;

// ARM Generic Timer Standard PPI INTIDs (16..31)
export const PPI_ID = {
  CNTHP: 26, // Hypervisor physical timer (PPI 10)
  CNTV: 27, // Virtual timer (PPI 11)
  CNTPS: 29, // Secure physical timer (PPI 13)
  CNTP: 30, // Non-secure EL1 physical timer (PPI 14)
} as const;

// GICv3 Shared Peripheral Interrupt (SPI) INTIDs (32+)
export const SPI_BASE = 32;
export const SPI_INTID = {
  TIMER: 32, // SPI 0
  UART0: 33, // SPI 1
  TOUCH: 34, // SPI 2
  STORAGE: 35, // SPI 3
  VSYNC: 36, // SPI 4
  BASEBAND: 37, // SPI 5
  WIFI: 38, // SPI 6
  AUDIO: 39, // SPI 7
  SENSOR: 40, // SPI 8
  VIRTIO_BLK: 48, // SPI 16
  VIRTIO_CONSOLE: 49, // SPI 17
} as const;

/** Converts an architectural GICv3 SPI INTID (>= 32) into the Devicetree SPI number (INTID - 32). */
export function spiNumberFromIntid(intid: number): number {
  if (!Number.isInteger(intid) || intid < SPI_BASE) {
    throw new Error(`Invalid GICv3 SPI INTID: ${intid}`);
  }
  return intid - SPI_BASE;
}

// VirtIO-MMIO v2 (Modern) Constants & Register Offsets (OASIS VirtIO 1.2)
export const VIRTIO_MMIO_MAGIC = 0x7472_6976; // "virt"
export const VIRTIO_MMIO_VERSION = 2;
export const VIRTIO_VENDOR_ID = 0x554d_4551; // "QEMU"

export const VIRTIO_DEV_ID = {
  BLK: 2,
  CONSOLE: 3,
} as const;

export const VIRTIO_STATUS = {
  ACKNOWLEDGE: 1,
  DRIVER: 2,
  DRIVER_OK: 4,
  FEATURES_OK: 8,
  DEVICE_NEEDS_RESET: 64,
  FAILED: 128,
} as const;

export const VIRTIO_MMIO_REG = {
  MAGIC_VALUE: 0x000,
  VERSION: 0x004,
  DEVICE_ID: 0x008,
  VENDOR_ID: 0x00c,
  DEVICE_FEATURES: 0x010,
  DEVICE_FEATURES_SEL: 0x014,
  DRIVER_FEATURES: 0x020,
  DRIVER_FEATURES_SEL: 0x024,
  QUEUE_SEL: 0x030,
  QUEUE_NUM_MAX: 0x034,
  QUEUE_NUM: 0x038,
  QUEUE_READY: 0x044,
  QUEUE_NOTIFY: 0x050,
  INTERRUPT_STATUS: 0x060,
  INTERRUPT_ACK: 0x064,
  STATUS: 0x070,
  QUEUE_DESC_LOW: 0x080,
  QUEUE_DESC_HIGH: 0x084,
  QUEUE_DRIVER_LOW: 0x090,
  QUEUE_DRIVER_HIGH: 0x094,
  QUEUE_DEVICE_LOW: 0x0a0,
  QUEUE_DEVICE_HIGH: 0x0a4,
  CONFIG_GENERATION: 0x0fc,
  CONFIG: 0x100,
} as const;

export const VIRTQ_DESC_F = {
  NEXT: 1,
  WRITE: 2,
  INDIRECT: 4,
} as const;

export const VIRTIO_BLK_T = {
  IN: 0,
  OUT: 1,
  FLUSH: 4,
  GET_ID: 8,
} as const;

export const VIRTIO_BLK_S = {
  OK: 0,
  IOERR: 1,
  UNSUPP: 2,
} as const;

// GIC IRQ Routing Table (Legacy GICv2-inspired aperture at 0x1000_0800)
export const IRQ_ID = {
  TIMER: 1,
  UART0: 2,
  TOUCH: 3,
  STORAGE: 4,
  BASEBAND: 5,
  VSYNC: 6,
  WIFI: 7,
  AUDIO: 8,
  SENSOR: 9,
} as const;

export const GIC_SPURIOUS_IRQ = 1023;

// PMIC Register Offsets (0x1000_0000)
export const PMIC_REG = {
  BOARD_ID: 0x00, // R: 0x534D3101 ("SM1\x01")
  PWR_STAT: 0x04, // R/W: bit0=POWER_ON, bit1=PLL_LOCKED, bit2=VDD_CORE_OK
  CLK_DIV: 0x08, // R/W: clock divider
  RESET_CTL: 0x0c, // W: write 0x52535431 ("RST1") for hard reset
  UPTIME_LO: 0x10, // R: low 32 bits of cycle counter
  UPTIME_HI: 0x14, // R: high 32 bits of cycle counter
  FAULT_CNT: 0x18, // R: cumulative bus faults latched by bus fabric
  RAIL_MV: 0x1c, // R: nominal core rail millivolts (1100mV)
} as const;

// GICv2-inspired Register Offsets (0x1000_0800, within 0x400 aperture)
export const GIC_REG = {
  GICD_CTLR: 0x000, // R/W: bit0=ENABLE distributor
  GICD_TYPER: 0x004, // R: supported IRQ count
  GICD_ISENABLER0: 0x100, // R/W: write-1-to-set IRQ enable mask
  GICD_ICENABLER0: 0x180, // R/W: write-1-to-clear IRQ enable mask
  GICD_ISPENDR0: 0x200, // R/W: write-1-to-set pending IRQ mask
  GICD_ICPENDR0: 0x280, // R/W: write-1-to-clear pending IRQ mask
  GICD_ISACTIVER0: 0x2c0, // R: active IRQ mask
  GICC_CTLR: 0x300, // R/W: bit0=ENABLE CPU interface
  GICC_IAR: 0x30c, // R: acknowledge highest-priority pending+enabled IRQ
  GICC_EOIR: 0x310, // W: end-of-interrupt
  GICC_HPPIR: 0x318, // R: peek highest-priority pending+enabled IRQ
} as const;

// System Timer Register Offsets (0x1000_0C00)
export const TIMER_REG = {
  ID: 0x00, // R: 0x54494D31 ("TIM1")
  CTRL: 0x04, // R/W: bit0=ENABLE, bit1=PERIODIC, bit2=IRQ_ENABLE
  LOAD: 0x08, // R/W: reload value in ticks
  VALUE: 0x0c, // R: current countdown value
  COUNTER_LO: 0x10, // R: monotonic 64-bit counter low 32 bits
  COUNTER_HI: 0x14, // R: monotonic 64-bit counter high 32 bits
  INT_STATUS: 0x18, // R: bit0=timer expired interrupt pending
  INT_CLEAR: 0x1c, // W: write 1 to clear timer interrupt
  TICK_HZ: 0x20, // R: nominal tick frequency
} as const;

// UART0 PL011-inspired Register Offsets (0x1000_1000)
export const UART0_REG = {
  DR: 0x00, // Data Register (W=TX byte, R=RX byte)
  RSR: 0x04, // Receive Status / Error Clear Register
  FR: 0x18, // Flag Register (bit4=RXFE, bit5=TXFF, bit6=RXFF, bit7=TXFE)
  IBRD: 0x24, // Integer Baud Rate Divisor
  FBRD: 0x28, // Fractional Baud Rate Divisor
  LCR_H: 0x2c, // Line Control Register
  CR: 0x30, // Control Register (bit0=UARTEN, bit8=TXE, bit9=RXE)
  IMSC: 0x38, // Interrupt Mask Set/Clear (bit4=RXIM)
  MIS: 0x40, // Masked Interrupt Status
  ICR: 0x44, // Interrupt Clear Register
} as const;

export const UART_FR_BUSY = 1 << 3;
export const UART_FR_RXFE = 1 << 4;
export const UART_FR_TXFF = 1 << 5;
export const UART_FR_RXFF = 1 << 6;
export const UART_FR_TXFE = 1 << 7;
export const UART_INT_RX = 1 << 4;

// Display Controller Register Offsets (0x1000_2000)
export const DISP_REG = {
  ID: 0x00, // R: 0x44535031 ("DSP1")
  CTRL: 0x04, // R/W: bit0=ENABLE, bit1=VSYNC_IRQ_ENABLE
  WIDTH: 0x08, // R (read-only): horizontal panel pixels
  HEIGHT: 0x0c, // R (read-only): vertical panel pixels
  STRIDE: 0x10, // R (read-only): bytes per scanline (width * 4)
  FB_ADDR: 0x14, // R/W: active front framebuffer physical RAM address
  CMD: 0x18, // W: 1 = flush framebuffer, 2 = swap front/back buffer & flush
  STATUS: 0x1c, // R: bit0=ONLINE, bit1=DIRTY
  FRAMES: 0x20, // R: total flushed frames
  BACK_FB_ADDR: 0x24, // R/W: optional back buffer physical RAM address
  VSYNC_INT_STATUS: 0x28, // R: bit0 = VSync pending
  VSYNC_INT_CLEAR: 0x2c, // W: write 1 to clear VSync IRQ
} as const;

// Touchscreen Controller Register Offsets (0x1000_3000)
export const TOUCH_REG = {
  ID: 0x00, // R: 0x54434831 ("TCH1")
  CTRL: 0x04, // R/W: bit0=ENABLE, bit1=IRQ_ENABLE
  X: 0x08, // R: horizontal touch coordinate
  Y: 0x0c, // R: vertical touch coordinate
  STATE: 0x10, // R: 0=UP, 1=DOWN, 2=MOVE
  EVENT_CNT: 0x14, // R: total latched touch events
  INT_STATUS: 0x18, // R: bit0=touch event IRQ pending
  INT_CLEAR: 0x1c, // W: write 1 to clear touch IRQ
} as const;

export const TOUCH_STATE = {
  UP: 0,
  DOWN: 1,
  MOVE: 2,
} as const;

// RTC Register Offsets (0x1000_4000)
export const RTC_REG = {
  ID: 0x00, // R: 0x52544331 ("RTC1")
  EPOCH_LO: 0x04, // R: Unix epoch seconds low 32 bits
  EPOCH_HI: 0x08, // R: Unix epoch seconds high 32 bits
  MS: 0x0c, // R: milliseconds within current second (0..999)
  UTC_DATE: 0x10, // R: (year << 16) | (month << 8) | day
  UTC_TIME: 0x14, // R: (hour << 16) | (min << 8) | sec
} as const;

// Watchdog Timer Register Offsets (0x1000_4400)
export const WDT_REG = {
  ID: 0x00, // R: 0x57445431 ("WDT1")
  CTRL: 0x04, // R/W: bit0=ENABLE
  TIMEOUT: 0x08, // R/W: countdown cycles before hard reset
  COUNT: 0x0c, // R: remaining cycles
  KICK: 0x10, // W: write 0x57445431 to reload countdown
  EXPIRED_CNT: 0x14, // R: cumulative watchdog reset count
} as const;

export const WDT_KICK_MAGIC = 0x57445431; // "WDT1"

// 2D Blitter / Compositor Register Offsets (0x1000_4800)
export const GPU2D_REG = {
  ID: 0x00, // R: 0x47324431 ("G2D1")
  STATUS: 0x04, // R: bit0=READY, bit1=ERROR
  FB_ADDR: 0x08, // R/W: destination framebuffer physical RAM address
  FB_WIDTH: 0x0c, // R/W: destination width in pixels
  FB_HEIGHT: 0x10, // R/W: destination height in pixels
  DST_X: 0x14, // R/W: destination X
  DST_Y: 0x18, // R/W: destination Y
  RECT_W: 0x1c, // R/W: rectangle width
  RECT_H: 0x20, // R/W: rectangle height
  COLOR: 0x24, // R/W: packed RGBA8888 little-endian uint32 (0xAABBGGRR)
  SRC_ADDR: 0x28, // R/W: source pixel buffer address (for BLIT)
  SRC_STRIDE: 0x2c, // R/W: source stride in bytes
  CMD: 0x30, // W: 1=FILL_RECT, 2=BLIT_COPY, 3=ALPHA_FILL_RECT
  OPS_CNT: 0x34, // R: total completed 2D operations
} as const;

export const GPU2D_CMD = {
  FILL_RECT: 1,
  BLIT_COPY: 2,
  ALPHA_FILL_RECT: 3,
} as const;

// Battery / Fuel Gauge Register Offsets (0x1000_4C00)
export const BATTERY_REG = {
  ID: 0x00, // R: 0x42415431 ("BAT1")
  STATUS: 0x04, // R: bit0=PRESENT, bit1=CHARGING, bit2=EXTERNAL_PWR
  SOC_PCT: 0x08, // R: state-of-charge 0..100 (or 0xFFFFFFFF if unavailable)
  VOLTAGE_MV: 0x0c, // R: pack voltage in mV
  TEMP_DECIC: 0x10, // R: temperature in 0.1 C
} as const;

// UFS Block Storage Controller Register Offsets (0x1000_5000)
export const STORAGE_REG = {
  ID: 0x00, // R: 0x55465331 ("UFS1")
  STATUS: 0x04, // R: bit0=READY, bit1=BUSY, bit2=ERROR, bit3=PERSISTENT
  SECTOR_SIZE: 0x08, // R: bytes per sector (512)
  SECTOR_COUNT: 0x0c, // R: total sectors (2048 -> 1 MiB)
  LBA: 0x10, // R/W: target sector index
  DMA_ADDR: 0x14, // R/W: physical RAM address for DMA transfer
  CMD: 0x18, // W: 1=READ, 2=WRITE, 3=FLUSH, 4=IDENTIFY
  INT_STATUS: 0x1c, // R: bit0=command complete pending
  INT_CLEAR: 0x20, // W: write 1 to clear storage IRQ
  LAST_ERR: 0x24, // R: 0=OK, 1=LBA_OOR, 2=DMA_OOR, 3=INVALID_CMD
  CTRL: 0x28, // R/W: bit0=ENABLE, bit1=IRQ_ENABLE
} as const;

export const STORAGE_CMD = {
  READ: 1,
  WRITE: 2,
  FLUSH: 3,
  IDENTIFY: 4,
} as const;

export const STORAGE_SECTOR_SIZE = 512;
export const STORAGE_SECTOR_COUNT = 2048; // 1 MiB virtual UFS volume

// Be:Comm 3GPP Baseband Modem Register Offsets (0x1000_6000)
export const BASEBAND_REG = {
  ID: 0x00, // R: 0x42434D31 ("BCM1")
  CTRL: 0x04, // R/W: bit0=ENABLE, bit1=IRQ_ENABLE, bit2=URC_ENABLE
  STATUS: 0x08, // R: bit0=ONLINE, bit1=SIM_READY, bit2=REGISTERED, bit3=RX_READY, bit4=BUSY
  CMD: 0x0c, // W: 1=SEND_AT, 2=CLEAR_RX, 3=CLEAR_TX, 4=RESET_MODEM, 5=POLL_NETWORK
  TX_LEN: 0x10, // R/W: bytes currently in TX command buffer
  TX_DATA: 0x14, // W: push 1 ASCII byte into TX buffer ('\n' or '\r' auto-executes)
  RX_LEN: 0x18, // R: unread bytes in RX response FIFO
  RX_DATA: 0x1c, // R: pop 1 ASCII byte from RX response FIFO
  REG_STATE: 0x20, // R: 3GPP-inspired registration state (0=unreg, 1=home, 2=searching, 3=denied, 5=roaming)
  SIGNAL_RSSI: 0x24, // R: CSQ RSSI (0..31, or 99=unknown)
  SIGNAL_BER: 0x28, // R: CSQ BER (0..7, or 99=unknown)
  INT_STATUS: 0x2c, // R: bit0=AT_RESP_READY, bit1=SMS_RECEIVED, bit2=NET_STATE_CHANGED
  INT_CLEAR: 0x30, // W: write-1-to-clear interrupt status bits
  SMS_COUNT: 0x34, // R: unread SMS message count
  CMD_COUNT: 0x38, // R: total AT commands processed
  TX_BUF: 0x80, // R/W: 128-byte ASCII AT command staging buffer (0x80..0xFF)
  RX_BUF: 0x100, // R: 512-byte ASCII RX response window (0x100..0x2FF)
} as const;

export const BASEBAND_TX_BUF_SIZE = 128;
export const BASEBAND_RX_BUF_SIZE = 512;

export const BASEBAND_CTRL = {
  ENABLE: 1 << 0,
  IRQ_ENABLE: 1 << 1,
  URC_ENABLE: 1 << 2,
} as const;

export const BASEBAND_STATUS = {
  ONLINE: 1 << 0,
  SIM_READY: 1 << 1,
  REGISTERED: 1 << 2,
  RX_READY: 1 << 3,
  BUSY: 1 << 4,
} as const;

export const BASEBAND_CMD = {
  SEND_AT: 1,
  CLEAR_RX: 2,
  CLEAR_TX: 3,
  RESET_MODEM: 4,
  POLL_NETWORK: 5,
} as const;

export const BASEBAND_INT = {
  AT_RESP_READY: 1 << 0,
  SMS_RECEIVED: 1 << 1,
  NET_STATE_CHANGED: 1 << 2,
} as const;

// Be:Comm eSIM Secure Element / NVRAM Register Offsets (0x1000_7000)
export const ESIM_REG = {
  ID: 0x00, // R: 0x4553494D ("ESIM")
  STATUS: 0x04, // R: bit0=PRESENT, bit1=PROFILE_ACTIVE, bit2=BUSY, bit3=ERROR, bit4=PERSISTENT_NVRAM
  PROFILE_STATE: 0x08, // R: 0=NO_PROFILE, 1=READY, 2=LOCKED, 3=ERROR
  ACT_CODE_LEN: 0x0c, // R/W: bytes written to activation code buffer
  CMD: 0x10, // W: 1=PROVISION (LPA/SM-DP+), 2=DELETE_PROFILE, 3=QUERY_STATE
  LAST_ERR: 0x14, // R: 0=OK, 1=INVALID_CODE, 2=NO_PROFILE, 3=INVALID_CMD, 4=BUF_OVERFLOW
  ICCID_LEN: 0x18, // R: ASCII byte length of active ICCID (0 if empty)
  IMSI_LEN: 0x1c, // R: ASCII byte length of active IMSI (0 if empty)
  MCC_MNC: 0x20, // R: numeric PLMN code (45005 for Be:Comm, 0 if empty)
  WRITE_COUNT: 0x24, // R: cumulative NVRAM write count
  ACT_CODE_DATA: 0x28, // W: stream write 1 ASCII byte into activation code buffer
  ACT_CODE_BUF: 0x40, // R/W: 64-byte ASCII activation code staging buffer (0x40..0x7F)
  ICCID_BUF: 0x80, // R: 32-byte ASCII ICCID string buffer (0x80..0x9F)
  IMSI_BUF: 0xa0, // R: 32-byte ASCII IMSI string buffer (0xA0..0xBF)
  CARRIER_BUF: 0xc0, // R: 32-byte ASCII carrier name buffer (0xC0..0xDF)
} as const;

export const ESIM_ACT_BUF_SIZE = 64;
export const ESIM_STR_BUF_SIZE = 32;

export const ESIM_STATUS = {
  PRESENT: 1 << 0,
  PROFILE_ACTIVE: 1 << 1,
  BUSY: 1 << 2,
  ERROR: 1 << 3,
  PERSISTENT_NVRAM: 1 << 4,
  PERSISTENCE_ERROR: 1 << 5,
} as const;

export const ESIM_PROFILE_STATE = {
  NO_PROFILE: 0,
  READY: 1,
  LOCKED: 2,
  ERROR: 3,
  CORRUPT: 4,
  UNSUPPORTED_VERSION: 5,
} as const;

export const ESIM_CMD = {
  PROVISION: 1,
  DELETE_PROFILE: 2,
  QUERY_STATE: 3,
} as const;

export const ESIM_ERR = {
  OK: 0,
  INVALID_CODE: 1,
  NO_PROFILE: 2,
  INVALID_CMD: 3,
  BUF_OVERFLOW: 4,
  CORRUPT_RECORD: 5,
  UNSUPPORTED_VERSION: 6,
  PERSISTENCE_FAILED: 7,
} as const;

// Wi-Fi / WLAN Controller Register Offsets (0x1000_8000)
export const WIFI_REG = {
  ID: 0x00, // R: 0x574C414E ("WLAN")
  CTRL: 0x04, // R/W: bit0=POWER_ENABLE, bit1=IRQ_ENABLE, bit2=AUTO_DHCP
  STATUS: 0x08, // R: bit0=POWERED, bit1=HOST_ONLINE, bit2=LINK_UP, bit3=SCAN_DONE, bit4=ERROR, bit5=IP_VALID
  STATE: 0x0c, // R: 0=POWER_OFF, 1=IDLE, 2=SCANNING, 3=AUTHENTICATING, 4=CONNECTED
  CMD: 0x10, // W: 1=POWER_ON, 2=POWER_OFF, 3=SCAN, 4=CONNECT, 5=DISCONNECT, 6=RESET
  INT_STATUS: 0x14, // R: bit0=SCAN_DONE, bit1=CONNECTED, bit2=AUTH_FAILED, bit3=LINK_DOWN, bit4=DISCONNECTED
  INT_CLEAR: 0x18, // W: write-1-to-clear interrupt status bits
  LAST_ERR: 0x1c, // R: 0=OK, 1=POWER_OFF, 2=BUSY, 3=AP_NOT_FOUND, 4=AUTH_FAILED, 5=HOST_OFFLINE, 6=INVALID_CMD, 7=INVALID_PARAM
  SCAN_COUNT: 0x20, // R: virtual AP count in SCAN_BUF
  SCAN_DELAY: 0x24, // R/W: clock ticks before scan completes
  SSID_LEN: 0x28, // R/W: bytes written to SSID_BUF
  PSK_LEN: 0x2c, // R/W: bytes written to write-only PSK_BUF
  IP_ADDR: 0x30, // R: packed IPv4 address (e.g. 192.168.42.100) when IP_VALID
  NETMASK: 0x34, // R: packed IPv4 netmask (255.255.255.0) when IP_VALID
  GATEWAY: 0x38, // R: packed IPv4 gateway (192.168.42.1) when IP_VALID
  DNS: 0x3c, // R: packed IPv4 DNS (1.1.1.1) when IP_VALID
  ACTIVE_RSSI: 0x40, // R: signed int32 dBm when connected
  ACTIVE_CHANNEL: 0x44, // R: active channel number
  ACTIVE_SECURITY: 0x48, // R: 0=OPEN, 1=WPA2, 2=WPA3
  LINK_CHANGES: 0x4c, // R: cumulative host link transitions
  SSID_BUF: 0x80, // R/W: 32-byte target SSID staging buffer (0x80..0x9F)
  PSK_BUF: 0xa0, // W-only: 64-byte PSK buffer (0xA0..0xDF); reads always return 0
  ACTIVE_SSID_BUF: 0xe0, // R: 32-byte connected SSID ASCII buffer (0xE0..0xFF)
  SCAN_BUF: 0x100, // R: 8 x 64-byte AP descriptor table (0x100..0x2FF)
} as const;

export const WIFI_SSID_BUF_SIZE = 32;
export const WIFI_PSK_BUF_SIZE = 64;
export const WIFI_SCAN_ENTRY_SIZE = 64;
export const WIFI_SCAN_MAX_ENTRIES = 8;

export const WIFI_CTRL = {
  POWER_ENABLE: 1 << 0,
  IRQ_ENABLE: 1 << 1,
  AUTO_DHCP: 1 << 2,
} as const;

export const WIFI_STATE = {
  POWER_OFF: 0,
  IDLE: 1,
  SCANNING: 2,
  AUTHENTICATING: 3,
  CONNECTED: 4,
} as const;

export const WIFI_STATUS = {
  POWERED: 1 << 0,
  HOST_ONLINE: 1 << 1,
  LINK_UP: 1 << 2,
  SCAN_COMPLETE: 1 << 3,
  ERROR: 1 << 4,
  IP_VALID: 1 << 5,
} as const;

export const WIFI_CMD = {
  POWER_ON: 1,
  POWER_OFF: 2,
  SCAN: 3,
  CONNECT: 4,
  DISCONNECT: 5,
  RESET: 6,
} as const;

export const WIFI_INT = {
  SCAN_DONE: 1 << 0,
  CONNECTED: 1 << 1,
  AUTH_FAILED: 1 << 2,
  LINK_DOWN: 1 << 3,
  DISCONNECTED: 1 << 4,
} as const;

export const WIFI_ERR = {
  OK: 0,
  POWER_OFF: 1,
  BUSY: 2,
  AP_NOT_FOUND: 3,
  AUTH_FAILED: 4,
  HOST_OFFLINE: 5,
  INVALID_CMD: 6,
  INVALID_PARAM: 7,
} as const;

export const WIFI_SECURITY = {
  OPEN: 0,
  WPA2: 1,
  WPA3: 2,
} as const;

// Audio Codec & I2S PCM DSP Register Offsets (0x1000_9000)
export const AUDIO_REG = {
  ID: 0x00, // R: 0x41554431 ("AUD1")
  CTRL: 0x04, // R/W: bit0=ENABLE, bit1=DMA_RUN, bit2=IRQ_ENABLE, bit3=MUTE, bit4=LOOP
  STATUS: 0x08, // R: bit0=ONLINE, bit1=PLAYING, bit2=HOST_RUNNING, bit3=AUDIO_SUSPENDED, bit4=UNDERRUN, bit5=HOST_UNAVAILABLE
  HOST_STATE: 0x0c, // R: 0=UNAVAILABLE, 1=SUSPENDED, 2=RUNNING, 3=CLOSED
  SAMPLE_RATE: 0x10, // R/W: 44100 or 48000 Hz
  BIT_DEPTH: 0x14, // R/W: 16-bit signed LE PCM
  CHANNELS: 0x18, // R/W: 1 (mono) or 2 (stereo)
  VOLUME: 0x1c, // R/W: master volume 0..100
  RING_ADDR: 0x20, // R/W: physical RAM address of PCM ring buffer
  RING_SIZE: 0x24, // R/W: byte size of PCM ring buffer
  WRITE_PTR: 0x28, // R/W: producer byte offset
  READ_PTR: 0x2c, // R: consumer DMA byte offset
  AVAIL_BYTES: 0x30, // R: unread PCM bytes queued in ring buffer
  FRAMES_PLAYED: 0x34, // R: cumulative consumed PCM frames
  UNDERRUN_CNT: 0x38, // R: cumulative underrun count
  WATERMARK: 0x3c, // R/W: low-watermark threshold in bytes
  INT_STATUS: 0x40, // R: bit0=UNDERRUN, bit1=LOW_WATERMARK, bit2=HOST_STATE_CHANGE
  INT_CLEAR: 0x44, // W: write-1-to-clear interrupt status bits
  CMD: 0x48, // W: 1=RESET_PTRS, 2=START, 3=STOP, 4=RESET_CODEC
  LAST_ERR: 0x4c, // R: 0=OK, 1=INVALID_RATE, 2=INVALID_DEPTH, 3=INVALID_RING, 4=INVALID_CMD, 5=INVALID_CHANNELS
} as const;

export const AUDIO_CTRL = {
  ENABLE: 1 << 0,
  DMA_RUN: 1 << 1,
  IRQ_ENABLE: 1 << 2,
  MUTE: 1 << 3,
  LOOP: 1 << 4,
} as const;

export const AUDIO_STATUS = {
  ONLINE: 1 << 0,
  PLAYING: 1 << 1,
  HOST_RUNNING: 1 << 2,
  AUDIO_SUSPENDED: 1 << 3,
  UNDERRUN: 1 << 4,
  HOST_UNAVAILABLE: 1 << 5,
} as const;

export const AUDIO_HOST_STATE = {
  UNAVAILABLE: 0,
  SUSPENDED: 1,
  RUNNING: 2,
  CLOSED: 3,
} as const;

export const AUDIO_INT = {
  UNDERRUN: 1 << 0,
  LOW_WATERMARK: 1 << 1,
  HOST_STATE_CHANGE: 1 << 2,
} as const;

export const AUDIO_CMD = {
  RESET_PTRS: 1,
  START: 2,
  STOP: 3,
  RESET_CODEC: 4,
} as const;

export const AUDIO_ERR = {
  OK: 0,
  INVALID_RATE: 1,
  INVALID_DEPTH: 2,
  INVALID_RING: 3,
  INVALID_CMD: 4,
  INVALID_CHANNELS: 5,
} as const;

// Sensor Hub — IMU / ALS / Proximity Register Offsets (0x1000_A000)
export const SENSOR_REG = {
  ID: 0x00, // R: 0x534E5331 ("SNS1")
  CTRL: 0x04, // R/W: bit0=ENABLE, bit1=IRQ_ENABLE, bit2=ALS_ENABLE, bit3=PROX_ENABLE, bit4=IMU_ENABLE
  STATUS: 0x08, // R: bit0=ONLINE, bit1=LIVE_MOTION, bit2=LIVE_ALS, bit3=PROX_NEAR, bit4=ALS_TRIP
  DATA_SOURCE: 0x0c, // R: 0=DESKTOP_BASELINE, 1=HOST_SENSOR, 2=TEST_INJECTED
  ACCEL_X: 0x10, // R: signed int32 m/s^2 * 1000
  ACCEL_Y: 0x14, // R: signed int32 m/s^2 * 1000
  ACCEL_Z: 0x18, // R: signed int32 m/s^2 * 1000 (default +9810 = +9.81 m/s^2)
  GYRO_X: 0x1c, // R: signed int32 deg/s * 1000
  GYRO_Y: 0x20, // R: signed int32 deg/s * 1000
  GYRO_Z: 0x24, // R: signed int32 deg/s * 1000
  ORIENT_ALPHA: 0x28, // R: signed int32 deg * 1000
  ORIENT_BETA: 0x2c, // R: signed int32 deg * 1000
  ORIENT_GAMMA: 0x30, // R: signed int32 deg * 1000
  ALS_LUX: 0x34, // R: unsigned int32 lux
  ALS_LOW_THR: 0x38, // R/W: low ambient light threshold (lux)
  ALS_HIGH_THR: 0x3c, // R/W: high ambient light threshold (lux)
  PROXIMITY: 0x40, // R: 0=FAR, 1=NEAR
  PROX_THR: 0x44, // R/W: proximity interrupt threshold (0 or 1)
  INT_STATUS: 0x48, // R: bit0=ALS_LOW, bit1=ALS_HIGH, bit2=PROX_NEAR, bit3=MOTION_UPDATE
  INT_CLEAR: 0x4c, // W: write-1-to-clear interrupt status bits
  SAMPLE_CNT: 0x50, // R: cumulative sensor updates
  CMD: 0x54, // W: 1=RESET_DEFAULTS, 2=RECHECK_THRESHOLDS
} as const;

export const SENSOR_CTRL = {
  ENABLE: 1 << 0,
  IRQ_ENABLE: 1 << 1,
  ALS_ENABLE: 1 << 2,
  PROX_ENABLE: 1 << 3,
  IMU_ENABLE: 1 << 4,
} as const;

export const SENSOR_STATUS = {
  ONLINE: 1 << 0,
  LIVE_MOTION: 1 << 1,
  LIVE_ALS: 1 << 2,
  PROX_NEAR: 1 << 3,
  ALS_TRIP: 1 << 4,
} as const;

export const SENSOR_SOURCE = {
  DESKTOP_BASELINE: 0,
  HOST_SENSOR: 1,
  TEST_INJECTED: 2,
} as const;

export const SENSOR_INT = {
  ALS_LOW: 1 << 0,
  ALS_HIGH: 1 << 1,
  PROX_NEAR: 1 << 2,
  MOTION_UPDATE: 1 << 3,
} as const;

export const SENSOR_CMD = {
  RESET_DEFAULTS: 1,
  RECHECK_THRESHOLDS: 2,
} as const;

export type DeviceId =
  | 'ram'
  | 'pmic'
  | 'gic'
  | 'gicv3'
  | 'timer'
  | 'uart0'
  | 'display'
  | 'touch'
  | 'rtc'
  | 'wdt'
  | 'gpu2d'
  | 'battery'
  | 'storage'
  | 'virtio_blk'
  | 'virtio_console'
  | 'baseband'
  | 'esim'
  | 'wifi'
  | 'audio'
  | 'sensor';

export type DeviceState = 'ONLINE' | 'OFFLINE' | 'NOT_IMPLEMENTED';

export enum BusFaultCode {
  NONE = 0,
  UNMAPPED_ADDRESS = 1,
  DEV_NOT_IMPLEMENTED = 2,
  ALIGNMENT_FAULT = 3,
  READ_ONLY = 4,
  WRITE_ONLY = 5,
  OUT_OF_RANGE = 6,
  HW_NO_SIM_IMSI = 7,
  MODEM_OFFLINE = 8,
  MMU_TRANSLATION_FAULT = 9,
  MMU_PERMISSION_FAULT = 10,
}

export interface BusFault {
  code: BusFaultCode;
  codeName: string;
  address: number;
  width: 1 | 4 | 8;
  kind: 'READ' | 'WRITE' | 'FETCH';
  deviceId: DeviceId | 'unmapped';
  message: string;
  cycle: number;
  timestampMs: number;
}

export interface BusTraceEntry {
  id: number;
  cycle: number;
  kind: 'READ' | 'WRITE' | 'FETCH';
  width: 1 | 4 | 8;
  address: number;
  value: number;
  deviceId: DeviceId | 'unmapped';
  faultCode: BusFaultCode;
  note: string;
}

export interface DeviceSnapshot {
  id: DeviceId;
  name: string;
  subsystem: string;
  base: number;
  end: number;
  size: number;
  state: DeviceState;
  implemented: boolean;
  readCount: number;
  writeCount: number;
  faultCount: number;
  lastAccessAddr: number | null;
  lastFaultMsg: string | null;
  detail: string;
}

export const BOARD_ID_VALUE = 0x534d3101; // "SM1\x01"
export const TIMER_ID_VALUE = 0x54494d31; // "TIM1"
export const DISPLAY_ID_VALUE = 0x44535031; // "DSP1"
export const TOUCH_ID_VALUE = 0x54434831; // "TCH1"
export const RTC_ID_VALUE = 0x52544331; // "RTC1"
export const WDT_ID_VALUE = 0x57445431; // "WDT1"
export const GPU2D_ID_VALUE = 0x47324431; // "G2D1"
export const BATTERY_ID_VALUE = 0x42415431; // "BAT1"
export const STORAGE_ID_VALUE = 0x55465331; // "UFS1"
export const BASEBAND_ID_VALUE = 0x42434d31; // "BCM1"
export const ESIM_ID_VALUE = 0x4553494d; // "ESIM"
export const WIFI_ID_VALUE = 0x574c414e; // "WLAN"
export const AUDIO_ID_VALUE = 0x41554431; // "AUD1"
export const SENSOR_ID_VALUE = 0x534e5331; // "SNS1"
export const PMIC_RESET_MAGIC = 0x52535431; // "RST1"
export const BUS_FAULT_RETURN_32 = 0xffffffff;

export function formatHex(value: number, digits = 8): string {
  const unsigned = value >>> 0;
  return `0x${unsigned.toString(16).toUpperCase().padStart(digits, '0')}`;
}

export function formatHex64(value: bigint): string {
  const masked = value & 0xffff_ffff_ffff_ffffn;
  return `0x${masked.toString(16).toUpperCase().padStart(16, '0')}`;
}

export function formatAddrGrouped(value: number): string {
  const hex = (value >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return `0x${hex.slice(0, 4)}_${hex.slice(4)}`;
}

export function faultCodeLabel(code: BusFaultCode): string {
  switch (code) {
    case BusFaultCode.NONE:
      return 'OK';
    case BusFaultCode.UNMAPPED_ADDRESS:
      return 'UNMAPPED_ADDR';
    case BusFaultCode.DEV_NOT_IMPLEMENTED:
      return 'DEV_NOT_IMPLEMENTED';
    case BusFaultCode.ALIGNMENT_FAULT:
      return 'ALIGNMENT_FAULT';
    case BusFaultCode.READ_ONLY:
      return 'READ_ONLY_REG';
    case BusFaultCode.WRITE_ONLY:
      return 'WRITE_ONLY_REG';
    case BusFaultCode.OUT_OF_RANGE:
      return 'OUT_OF_RANGE';
    case BusFaultCode.HW_NO_SIM_IMSI:
      return 'NO_SIM_IMSI';
    case BusFaultCode.MODEM_OFFLINE:
      return 'MODEM_OFFLINE';
    case BusFaultCode.MMU_TRANSLATION_FAULT:
      return 'MMU_TRANSLATION_FAULT';
    case BusFaultCode.MMU_PERMISSION_FAULT:
      return 'MMU_PERMISSION_FAULT';
  }
}
