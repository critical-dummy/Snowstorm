# stru.md — SnowBoard-M1 / Snowstrom OS 시스템 구조화 문서

> 현재 구현된 코드(`/src/soc/*`)와 앞으로 확장할 OS 계층의 **메모리 맵, 인터럽트 테이블, 레지스터 구조, 계층 간 경계**를 한눈에 볼 수 있게 구조화한 문서입니다.

---

## 1. 전체 계층 구조 (Hardware → OS → UI)

```text
┌────────────────────────────────────────────────────────────────────┐
│  React Minimal Hardware Viewer (UI Thread)                         │
│  App.tsx · DisplayFramebuffer.tsx (canvas+pointer) · UartConsole   │
└──────────────────────────▲──────────────────────────┬──────────────┘
                           │ DISPLAY_FRAME /          │ POWER / RESET /
                           │ UART_CHUNK / SNAPSHOT    │ TOUCH_EVENT / UART_RX
┌──────────────────────────┴──────────────────────────▼──────────────┐
│  Web Worker Runtime (/src/soc/worker.ts)                           │
│  - 64 MiB System RAM (SharedArrayBuffer / ArrayBuffer fallback)    │
│  - IndexedDB UFS Sector Store (/src/soc/indexedDbStorage.ts)       │
├────────────────────────────────────────────────────────────────────┤
│  SnowBoard-M1 Virtual SoC (/src/soc/board.ts)                      │
│  - CpuCore[0..3] (cpu.ts + isa.ts) + ExclusiveMonitor (64B line)   │
│    * EL0/EL1/EL2 banked SP, VBAR_EL1/2, IRQ, ERET, 4KB MMU         │
│    * Generic Timer PPI 26/27/29/30, ID/cache sysregs, ARMv8-A ext  │
│    * FPU/NEON (V0-V31), LDXR/STXR, LSE LDADD/CAS, DSB/DMB/ISB      │
│    * 4-core SMP (MPIDR_EL1 Aff0=0..3) & ARM PSCI v1.1 (SMC/HVC)    │
│  - DTB Builder & Linux ARM64 Image Loader (fdt.ts)                 │
│    * Big-endian FDT @ 0x01F0_0000, X0=DTB, X1=X2=X3=0              │
│  - Core Online (100%, 0 disabled): GICv3, VirtIO-MMIO v2 (blk/con),│
│    PMIC, GICv2, Timer, UART0, Display(VSync), Touch, RTC, WDT,     │
│    GPU2D, Battery, UFS Storage, Be:Comm Baseband & eSIM (NVRAM),   │
│    Wi-Fi/WLAN (virtual AP+onLine), Audio I2S (Web Audio), Sensors  │
├────────────────────────────────────────────────────────────────────┤
│  [Target] Snowstrom OS Guest Software (RAM @ 0x0000_0000~)         │
│  BootROM/BL -> Kernel (Scheduler/MMU/IPC/VFS) -> HAL -> Shell/UI   │
│  + Be:Comm Telephony Stack (RIL <-> AT Baseband <-> eSIM/LPA)      │
└────────────────────────────────────────────────────────────────────┘
```

---

## 2. 물리 메모리 맵 (Physical Memory Map)

| 주소 범위 | 크기 | 장치 / 용도 | 현재 상태 | 비고 |
| :--- | :--- | :--- | :--- | :--- |
| `0x0000_0000 ~ 0x03FF_FFFF` | 64 MiB | **System RAM** | `ONLINE` | BootROM `0x0000_0000`, `VBAR_EL1` `0x0000_1000`, Secondary entry `0x0000_1500`, 문자열/Sine LUT `0x0000_1800`, Kernel `Image` `0x0008_0000`, Audio Ring `0x01E0_0000`, DTB `0x01F0_0000` (1 MiB), FB `0x0200_0000`, Stack Top `0x03FF_FFF0` |
| `0x0800_0000 ~ 0x0800_FFFF` | 64 KiB | **GICv3 Distributor (GICD)** | `ONLINE` | `PIDR2=0x30`, `ARE_NS`, 64 SPIs (`INTID 32..95`), `IROUTER` |
| `0x080A_0000 ~ 0x0811_FFFF` | 512 KiB | **GICv3 Redistributor (GICR)** | `ONLINE` | 4코어 × `0x20000` (`RD_base` + `SGI_base`), `GICR_TYPER` (`Last`), `GICR_WAKER` |
| `0x0A00_0000 ~ 0x0A00_01FF` | 512 B | **VirtIO-MMIO `virtio-blk`** | `ONLINE` | Modern v2 (`DeviceID=2`), Split Virtqueue DMA, `UfsStorageDevice` 백엔드 공유 |
| `0x0A00_0200 ~ 0x0A00_03FF` | 512 B | **VirtIO-MMIO `virtio-console`** | `ONLINE` | Modern v2 (`DeviceID=3`), Q0=RX/Q1=TX, `Uart0Device` 백엔드 공유 |
| `0x1000_0000 ~ 0x1000_07FF` | 2 KiB | **PMIC & Clock** | `ONLINE` | `BOARD_ID=0x534D3101`, `RAIL=1100mV`, Reset magic `0x52535431` |
| `0x1000_0800 ~ 0x1000_0BFF` | 1 KiB | **GIC (레거시)** | `ONLINE (Legacy)` | `snowboard,gic-v2-legacy` 이중 발행 호환 계층 · DTB 기준 권위 컨트롤러는 **GICv3** |
| `0x1000_0C00 ~ 0x1000_0FFF` | 1 KiB | **System Timer** | `ONLINE` | 64-bit 카운터 + One-shot/Periodic, `ID=0x54494D31`, `CNTFRQ_EL0=62.5MHz`, `SPI 0(INTID 32)` |
| `0x1000_1000 ~ 0x1000_1FFF` | 4 KiB | **UART0 (PL011)** | `ONLINE` | 256B RX FIFO, TX 콜백, `IMSC` bit4 = RX IRQ, `SPI 1(INTID 33)` |
| `0x1000_2000 ~ 0x1000_2FFF` | 4 KiB | **Display Controller** | `ONLINE` | `ID=0x44535031`, `WIDTH=144`/`HEIGHT=256`/`STRIDE=576` (**읽기 전용**), `BACK_FB_ADDR`, `CMD=2` 스왑, VSync `SPI 4(INTID 36)` / `IRQ 6` |
| `0x1000_3000 ~ 0x1000_3FFF` | 4 KiB | **Touchscreen** | `ONLINE` | `ID=0x54434831`, `(X, Y, STATE: 0=UP/1=DOWN/2=MOVE)`, `SPI 2(INTID 34)` / `IRQ 3` |
| `0x1000_4000 ~ 0x1000_43FF` | 1 KiB | **RTC** | `ONLINE` | `ID=0x52544331`, 호스트 UTC Unix epoch / 날짜 / 시간 (읽기 전용) |
| `0x1000_4400 ~ 0x1000_47FF` | 1 KiB | **Watchdog (WDT)** | `ONLINE` | `ID=0x57445431`, 만료 시 하드 리셋 (`KICK=0x57445431`) |
| `0x1000_4800 ~ 0x1000_4BFF` | 1 KiB | **GPU2D Blitter** | `ONLINE` | `ID=0x47324431`, `FILL_RECT`, `BLIT_COPY`, `ALPHA_FILL_RECT` |
| `0x1000_4C00 ~ 0x1000_4FFF` | 1 KiB | **Battery Fuel Gauge** | `ONLINE` | `ID=0x42415431`, 호스트 텔레메트리 또는 정직한 `0xFFFFFFFF` 미제공 표시 |
| `0x1000_5000 ~ 0x1000_5FFF` | 4 KiB | **UFS Block Storage** | `ONLINE` | `ID=0x55465331`, 512B × 2048 섹터(1 MiB) DMA + IndexedDB, `SPI 3(INTID 35)` / `IRQ 4` |
| `0x1000_6000 ~ 0x1000_6FFF` | 4 KiB | **Be:Comm Baseband (가상)** | `ONLINE` | `ID=0x42434D31`, `becomm,baseband-virtual-v1`, TS 27.007-inspired AT 서브셋, `VirtualCellMode` 분리, `SPI 5(INTID 37)` / `IRQ 5` |
| `0x1000_7000 ~ 0x1000_7FFF` | 4 KiB | **eSIM / NVRAM (가상)** | `ONLINE` | `ID=0x4553494D`, `becomm,esim-virtual-v1`, SGP.22-inspired 로컬 시뮬레이션, `CORRUPT`/`UNSUPPORTED_VERSION` 격리 보존, IndexedDB v2 `nvram` |
| `0x1000_8000 ~ 0x1000_8FFF` | 4 KiB | **Wi-Fi / WLAN** | `ONLINE` | `ID=0x574C414E`, `snowboard,wifi-virtual-v1`, 상태 머신/AP 스캔/W-only PSK + 실제 `navigator.onLine`, `SPI 6(INTID 38)` / `IRQ 7` |
| `0x1000_9000 ~ 0x1000_9FFF` | 4 KiB | **Audio Controller (I2S)** | `ONLINE` | `ID=0x41554431`, `snowboard,audio-i2s-v1`, 44.1/48kHz 16-bit RAM 링 DMA + Web Audio API(`AUDIO_SUSPENDED`), `SPI 7(INTID 39)` / `IRQ 8` |
| `0x1000_A000 ~ 0x1000_AFFF` | 4 KiB | **Sensor Hub** | `ONLINE` | `ID=0x534E5331`, `snowboard,sensor-hub-v1`, `DeviceMotion`/ALS/Prox + `Z=+9.81 m/s²` 데스크톱 기준선, `SPI 8(INTID 40)` / `IRQ 9` |

---

## 3. 인터럽트(IRQ) 라우팅 구조

### 3.1 레거시 GICv2 (`0x1000_0800`)
| IRQ ID | 장치 | 트리거 조건 | 클리어 방법 | 우선순위 |
| :---: | :--- | :--- | :--- | :---: |
| `1` | **System Timer** | 카운트다운 만료 (`CTRL` bit2=1) | `TIMER.INT_CLEAR = 1` + `GICC_EOIR = 1` | 최고 (낮은 ID 우선) |
| `2` | **UART0 RX** | RX FIFO 비어있지 않음 + `IMSC` bit4=1 | RX FIFO 드레인 또는 `ICR` + `GICC_EOIR = 2` | 2 |
| `3` | **Touchscreen** | 포인터 DOWN/MOVE/UP (`CTRL` bit1=1) | `TOUCH.INT_CLEAR = 1` + `GICC_EOIR = 3` | 3 |
| `4` | **UFS Storage** | DMA `READ`/`WRITE`/`FLUSH` 완료 | `STORAGE.INT_CLEAR = 1` + `GICC_EOIR = 4` | 4 |
| `5` | **Baseband** | AT/SMS/망 상태 변경 | `BASEBAND.INT_CLEAR` + `GICC_EOIR = 5` | 5 |
| `6` | **Display VSync** | `CTRL` bit1=1 & VSync 카운트다운 만료 | `DISPLAY.VSYNC_INT_CLEAR = 1` + `GICC_EOIR = 6` | 6 |
| `7` | **Wi-Fi / WLAN** | `SCAN_DONE`/`CONNECTED`/`AUTH_FAILED`/`LINK_DOWN` | `WIFI.INT_CLEAR` + `GICC_EOIR = 7` | 7 |
| `8` | **Audio I2S** | `UNDERRUN`/`LOW_WATERMARK`/`HOST_STATE_CHANGE` | `AUDIO.INT_CLEAR` + `GICC_EOIR = 8` | 8 |
| `9` | **Sensor Hub** | `ALS_LOW`/`ALS_HIGH`/`PROX_NEAR`/`MOTION_UPDATE` | `SENSOR.INT_CLEAR` + `GICC_EOIR = 9` | 9 |
| `1023` | **Spurious IRQ** | 활성 대기 중인 IRQ 없음 | 정상 대기 (`WFI` 복귀) | - |

### 3.2 표준 GICv3 (`0x0800_0000` / `0x080A_0000`)
| 종류 / INTID | 장치 | DTB 매핑 | 비고 |
| :---: | :--- | :--- | :--- |
| `SGI 0..15` | **Cross-core IPI** | 코어별 `ICC_SGI1R_EL1` | SMP 리스케줄/TLB/함수 호출 IPI |
| `PPI 26` | **CNTHP (Hyp Physical Timer)** | `<1, 10, 0xf04>` | ARM Generic Timer |
| `PPI 27` | **CNTV (Virtual Timer)** | `<1, 11, 0xf04>` | `CNTV_CTL`/`TVAL`/`CVAL` |
| `PPI 29` | **CNTPS (Secure Physical Timer)** | `<1, 13, 0xf04>` | ARM Generic Timer |
| `PPI 30` | **CNTP (NS Physical Timer)** | `<1, 14, 0xf04>` | `CNTP_CTL`/`TVAL`/`CVAL` |
| `SPI 32` | **System Timer (`sys-timer@10000c00`)** | `<0, 0, 4>` | `spiNumberFromIntid(SPI_INTID.TIMER)` · 레거시 `IRQ 1` 이중 발행 |
| `SPI 33` | **UART0 (`pl011@10001000`)** | `<0, 1, 4>` | `WFI` 깨우기(`gic \|\| gicv3`) · 레거시 `IRQ 2` 이중 발행 |
| `SPI 34` | **Touchscreen (`touch@10003000`)** | `<0, 2, 4>` | `WFI` 깨우기(`gic \|\| gicv3`) · 레거시 `IRQ 3` 이중 발행 |
| `SPI 35` | **UFS Storage (`ufs@10005000`)** | `<0, 3, 4>` | `DMA 완료` · 레거시 `IRQ 4` 이중 발행 |
| `SPI 36` | **Display VSync (`framebuffer@2000000`)** | `<0, 4, 4>` | `VSync 카운트다운` · 레거시 `IRQ 6` 이중 발행 |
| `SPI 37` | **Baseband (`baseband@10006000`)** | `<0, 5, 4>` | AT/SMS/망상태 · 레거시 `IRQ 5` 이중 발행 |
| `SPI 38` | **Wi-Fi (`wifi@10008000`)** | `<0, 6, 4>` | 스캔/PSK 인증/Link Down · 레거시 `IRQ 7` 이중 발행 |
| `SPI 39` | **Audio (`audio@10009000`)** | `<0, 7, 4>` | Underrun/Watermark/Host State · 레거시 `IRQ 8` 이중 발행 |
| `SPI 40` | **Sensor Hub (`sensor@1000a000`)** | `<0, 8, 4>` | ALS/Prox 임계값/Motion · 레거시 `IRQ 9` 이중 발행 |
| `SPI 48` | **`virtio-blk` (`virtio_mmio@a000000`)** | `<0, 16, 1>` | `0x0A00_0000` 완료 알림 |
| `SPI 49` | **`virtio-console` (`virtio_mmio@a000200`)** | `<0, 17, 1>` | `0x0A00_0200` RX/TX 알림 |

---

## 4. 코드베이스 모듈 구조 (`/src`)

- **`/src/soc/memoryMap.ts`**: 물리 주소 상수(`GICD_BASE`, `GICR_BASE`, `VIRTIO_BLK_BASE`, `VIRTIO_CONSOLE_BASE`), `SMP_CORE_COUNT=4`, `PPI_ID`/`SPI_INTID`, `VIRTIO_*`, `KERNEL_LOAD_ADDR`, `DTB_LOAD_ADDR`, `PSCI_FN`/`PSCI_RET`, 레지스터 오프셋, `BusFaultCode`.
- **`/src/soc/isa.ts`**: AArch64 32비트 명령어 인코더(`asm`) 및 디스어셈블러(`disassemble`) — `ARCH_SYSREG`(op0=3 포함 15비트 정밀 인코딩), `ADR`/`ADRP`, `CSEL`/`CSINC`/`CSINV`/`CSNEG`, `RBIT`/`REV16`/`REV32`/`REV`/`CLZ`, `SBFM`/`BFM`/`UBFM`/`EXTR`, `LDRH`/`STRH`/`LDRSB`/`LDRSH`/`LDRSW`, `DC ZVA`/`IC IALLU`/`TLBI`, 배리어, `LDXR`/`STXR`/`LDADD`/`CAS`, FP/NEON.
- **`/src/soc/cpu.ts`**: 멀티코어 `CpuCore` (`el: 0|1|2`, `spEl2`, EL2 sysreg, ID/캐시 sysreg, 코어별 Generic Timer PPI 30/27, `ICC_*` 연동) + 공유 `ExclusiveMonitor`(64B 라인), `V0~V31` 128비트 NEON, PSCI 콜백, 4KB MMU, `VBAR_EL1`/`VBAR_EL2` 예외 트랩.
- **`/src/soc/gicv3.ts`**: GICv3 Distributor(`0x0800_0000`) + 4코어 Redistributor(`0x080A_0000`) + `ICC_*` 시스템 레지스터(`SGI1R_EL1` 크로스코어 IPI 포함).
- **`/src/soc/virtio.ts`**: OASIS VirtIO-MMIO v2(Modern) + Split Virtqueue DMA 워커, `VirtioBlkDevice`(`UfsStorageDevice` 백엔드 공유), `VirtioConsoleDevice`(`Uart0Device` 백엔드 공유).
- **`/src/soc/fdt.ts`**: Big-endian Flattened Device Tree(DTB) 빌더/파서(`arm,gic-v3`, 4 PPI `/timer`, `virtio_mmio@a000000`/`@a000200`, 미구현 5칩 `status = "disabled"`) 및 Linux ARM64 `Image` 헤더 파서/래퍼.
- **`/src/soc/bus.ts`**: `SystemBus` MMIO 라우터(`gicv3`, `virtio_blk`, `virtio_console` 포함), 정렬/읽기전용/미구현 Fault 판정 및 트레이스 링 버퍼(최대 256건).
- **`/src/soc/pmic.ts`**: 전원·클럭·하드 리셋·레일 전압·업타임 카운터.
- **`/src/soc/gic.ts`**: 레거시 GICv2 Distributor(`GICD_TYPER` 4코어)/CPU 인터페이스 인터럽트 라우터.
- **`/src/soc/timer.ts`**: 64비트 단조 카운터 + 주기/단발 타이머.
- **`/src/soc/uart.ts`**: PL011 스타일 시리얼 RX/TX FIFO 및 `IRQ 2` 연동 + `writeTxByteDirect`/`popRxByteDirect`.
- **`/src/soc/display.ts`**: 읽기 전용 패널 기하 레지스터(`WIDTH`/`HEIGHT`/`STRIDE`) + RAM 프레임버퍼 스캔아웃 + VSync `IRQ 6`.
- **`/src/soc/touch.ts`**: 포인터 `(X, Y, STATE)` 래치 및 `IRQ 3` 발생.
- **`/src/soc/storage.ts`**: 512B 섹터 DMA 컨트롤러 + 비블로킹 직렬 영속 큐(LBA별 `sectorGen`/`committedGen`/`failedSectors`, `dirtyLbas`/`failedLbas`, `retryDirtySectors()`, `STATUS` bit4, `flushPersistence()`) + `IRQ 4` / `SPI 3`.
- **`/src/soc/baseband.ts`**: Be:Comm 가상 Baseband 모뎀(`0x1000_6000`, TS 27.007-inspired AT 서브셋, `VirtualCellMode` 분리: `NO_SERVICE`/`SEARCHING`/`HOME`/`ROAMING`/`DENIED`, `simulatedNetwork: true`, `CORRUPT`/`UNSUPPORTED_VERSION` 오류 구분).
- **`/src/soc/esim.ts`**: Be:Comm 가상 eSIM Secure Element(`0x1000_7000`, SGP.22-inspired 로컬 시뮬레이션, `validateEsimNvramProfile()`, `activationCode` 미저장, 직렬화 영속 큐 + `persistenceState`/`persistenceError`, 손상/미지원 버전 원본 격리 보존).
- **`/src/soc/indexedDbStorage.ts`**: Web Worker 전용 IndexedDB(`snowboard-m1-ufs` v2) — `tx.oncomplete`/`onerror`/`onabort` 기반 트랜잭션 Promise, UFS `sectors` + eSIM `nvram` 직렬 저장/로드(`EsimLoadResult`).
- **`/src/soc/hydration.ts`**: `BoardHydrationController` + `shouldHydrateForCommand()` (`POWER_ON`/`STEP`/`HARD_RESET`/모든 `PROBE` 게이트) — 단일 `hydrationPromise` 중복 방지, FIFO 명령 큐, `idle`/`hydrating`/`persistent`/`volatile`/`degraded` 명시 상태 보고.
- **`/src/soc/wifi.ts`**: Wi-Fi/WLAN 가상 MAC 상태 머신(`0x1000_8000`), 가상 AP 스캔 버퍼, W-only PSK 검증, `navigator.onLine` 기반 Link Down 연동(`SPI 6 / IRQ 7`).
- **`/src/soc/audio.ts`**: Audio Codec & I2S 16-bit PCM RAM 링 버퍼 DMA(`0x1000_9000`), 44.1/48kHz, 볼륨/음소거, 언더런 IRQ 및 정직한 `AUDIO_SUSPENDED` 반영(`SPI 7 / IRQ 8`).
- **`/src/soc/sensor.ts`**: Sensor Hub(`0x1000_A000`), `×1000` 고정소수점 3축 IMU/방향/ALS/근접, `Z=+9.81 m/s²` 데스크톱 기준선 및 임계값 IRQ(`SPI 8 / IRQ 9`).
- **`/src/soc/firmware.ts`**: 미니 어셈블러 기반 BootROM POST (전체 하드웨어 0 faults, 48샘플 1 kHz 사인파 LUT DMA 재생 검증, `IRQ 1..9` 클리어 핸들러) 및 Core 1 PSCI 트램폴린(`0x0000_1500`).
- **`/src/soc/board.ts`**: Worker와 `node:test` 양쪽에서 동일하게 도는 4코어 보드 조립 클래스(`SnowBoardM1`), ARM PSCI v1.1 핸들러, 전 주변장치 GICv3/레거시 GIC 이중 발행 연결, `gic || gicv3` WFI 깨우기.
- **`/src/soc/worker.ts`**: 메인 UI와 분리된 CPU 실행 루프, `SharedArrayBuffer` 감지, `BoardHydrationController` readiness barrier, `AUDIO_PCM` 제로카피 전송, `WIFI_HOST_LINK`/`AUDIO_HOST_STATE`/`SENSOR_INPUT` 브릿지.
- **`/src/soc/rtc.ts`**: 호스트 UTC 벽시계(`0x1000_4000`).
- **`/src/soc/watchdog.ts`**: 하드웨어 감시 타이머(`0x1000_4400`, 만료 시 하드 리셋).
- **`/src/soc/gpu2d.ts`**: 2D 하드웨어 블리터(`0x1000_4800`: `FILL_RECT`, `ALPHA_FILL_RECT`, `BLIT_COPY`).
- **`/src/soc/battery.ts`**: 배터리 퓨얼 게이지(`0x1000_4C00`, 미연결 시 `0xFFFFFFFF`).
- **`/src/soc/board.test.ts`**: 순수 하드웨어/예외/MMU/FPU·NEON/원자적 연산/SMP·PSCI/DTB(0 disabled)/GICv3 **11-SPI 매트릭스**/EL2/VirtIO-MMIO v2/확장 ISA/하이드레이션 큐·`PROBE READ`/UFS 오류 관측/eSIM 직렬 영속성·격리/Baseband 셀 분리/Wi-Fi·Audio·Sensor Hub 회귀 테스트(**31/31**).
- **`package-lock.json` / `.github/workflows/ci.yml`**: `esbuild ^0.28.0` 정렬 락파일 + Node 22 CI 워크플로(`npm ci`, `npm run lint`, `npm test`, `npm run build`).
- **`/src/hooks/useAudioOutput.ts`**: 메인 스레드 Web Audio API(`AudioBufferSourceNode` 스케줄러) 출력 브릿지 및 정직한 `AudioContext.state` 보고.
- **`/src/hooks/useSensorBridge.ts`**: `DeviceMotionEvent` / `DeviceOrientationEvent` / 선택적 `AmbientLightSensor` 실시간 리스너 브릿지.
- **`/src/hooks/useSnowBoard.ts`**: Worker 생명주기, `navigator.onLine` 리스너, 오디오/센서 브릿지 통합, 명령 전송 및 스냅샷 관리.
- **`/src/components/Win10Icons.tsx`**: MIT 라이선스 Microsoft Windows 10 **Fluent UI MDL2** 공식 시스템 아이콘(`@iconify-json/fluent-mdl2`, `2048×2048` 원본 기하)을 `@iconify/react`로 오프라인 렌더링하는 아이콘 모음.
- **`/src/components/DisplayFramebuffer.tsx`**: 0px 직각 `9:16` 캔버스 렌더링 + 좌표 정규화 포인터 이벤트 전달.
- **`/src/components/UartConsole.tsx`**: 기본 숨김(`>_` 아이콘 토글) 시리얼 콘솔 오버레이. 전체 UI 및 로그 출력 영역 모두 산세리프(`Plus Jakarta Sans` + `tabular-nums`) 사용, 대소문자 무관 태그 색상 매핑.
- **`/src/App.tsx`**: 미니멀 하드웨어 뷰어 셸(캔버스 + 우측 세로 3버튼 바 + `SnowBoard-M1` 워터마크 + 콘솔 토글).

---

## 5. 모듈 연동·상태 공유 흐름 & UI 규약

- **메모리·화면 공유 흐름**: `CpuCore`가 `GPU2D` 레지스터에 명령을 쓰면 `SystemBus`가 `ramBytes`/`ramView`를 직접 수정 → `DisplayController` `CMD=1/2` 플러시 → Worker가 `SharedArrayBuffer`(또는 `ArrayBuffer` 폴백)에서 복사본 프레임을 `DISPLAY_FRAME` 메시지로 UI 스레드 `DisplayFramebuffer` 캔버스에 전달.
- **SMP·PSCI·EL2 연동 흐름**: 리셋 시 `startEl: 2`(선택)로 `EL2`에서 시작해 `HCR_EL2`/`CNTHCTL_EL2` 설정 후 `ERET`으로 `EL1h` 진입 가능. Core 0이 `SMC #0` / `HVC #0`으로 `PSCI CPU_ON` 호출 → 대상 코어(1~3)를 깨우고, 공유 `ExclusiveMonitor` 및 `ICC_SGI1R_EL1` IPI로 동기화.
- **VirtIO·백엔드 공유 흐름**: `VirtioBlkDevice`는 Split Virtqueue DMA로 디스크 읽기/쓰기/플러시를 `UfsStorageDevice`에 직결해 IndexedDB 영속성을 그대로 공유하고, `VirtioConsoleDevice`는 RX/TX를 `Uart0Device`에 직결한다.
- **권한·예외 연동 흐름**: `CpuCore`의 `SCTLR_EL1.M=1`이면 모든 `FETCH`/`READ`/`WRITE`가 `TTBR0_EL1`/`TTBR1_EL1` 4KB 페이지 테이블을 거쳐 권한(`AP[2:1]`, `UXN`/`PXN`)을 검사하고, 위반 시 `ESR_EL1`/`FAR_EL1` 래치 후 `VBAR_EL1` 오프셋(`+0x200`/`+0x280`/`+0x400`/`+0x480`)으로 트랩.
- **인터럽트 연동 흐름**: 레거시 `GicDevice`(`IRQ 1..6`)와 표준 `GicV3Device`(PPI `26/27/29/30`, SGI `0..15`, SPI `32..95`)가 병존해 `CpuCore` 선점 트랩 또는 `WFI` 웨이크업을 구동.
- **UI/아이콘 공통 규약 (보드 컨트롤러 및 향후 Snowstrom OS 공통)**:
  - 아이콘: `@iconify-json/fluent-mdl2` 기반 Microsoft Windows 10 MDL2 시스템 아이콘(`@iconify/react` 로컬 번들링, 외부 CDN 호출 없음) 사용.
  - 타이포그래피: 모노스페이스 폰트 전면 제거(`Plus Jakarta Sans` + `tabular-nums` 통일), 불필요한 대문자(ALL-CAPS) 강조 배제.
