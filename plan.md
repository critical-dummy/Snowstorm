# plan.md — SnowBoard-M1 & Snowstrom OS 개발 로드맵

> 현재 완성된 하드웨어 POST 보드를 **진짜 멀티태스킹 모바일 OS(Snowstrom OS) + 가상 통신사(Be:Comm)**가 구동되는 플랫폼으로 끌어올리기 위한 단계별 실행 계획입니다.

---

## Phase 0 — 핵심 하드웨어 코어 & POST (완료 ✅)
- [x] 순수 TS SoC 코어(RAM 64MiB, CPU, SystemBus, PMIC, UART0)
- [x] GIC(`0x1000_0800`), System Timer(`0x1000_0C00`), 읽기 전용 Display(`0x1000_2000`), Touchscreen(`0x1000_3000`), UFS Storage + IndexedDB(`0x1000_5000`)
- [x] 미구현 5개 주변장치(`0x1000_6000`~`0x1000_A000`) 엄격한 `BUS_FAULT` 격리
- [x] BootROM POST 및 GIC `WFI` 인터럽트 루프 (터치 `IRQ 3`, UART `IRQ 2`)
- [x] 단위 테스트 8/8 통과 및 브라우저 콘솔 에러 0건 검증

---

## Phase 1 — 선점형 CPU 코어 & 필수 ISA 확장 (완료 ✅)
**목표:** 진짜 타이머 선점형 스케줄러와 C 수준 커널 루틴을 돌릴 수 있는 CPU 완성.

1. **ARMv8-A 예외 벡터 진입 & 복귀 (`cpu.ts`, `isa.ts`)**
   - [x] `VBAR_EL1`(2KB 정렬), `ELR_EL1`, `SPSR_EL1`(`NZCV`/`DAIF`/`M`), `SP_EL0`/`SP_EL1` 뱅크드 스택 포인터 추가.
   - [x] `ERET`, `MSR DAIFClr/Set` 구현.
   - [x] 비동기 GIC IRQ가 `I` 마스크 해제 시 현재 명령 경계에서 `VBAR_EL1 + 0x280`(또는 EL0에서 `0x480`)으로 실제 점프하도록 변경.
   - [x] Synchronous Abort(`SVC`, MMU Fault)도 `VBAR_EL1 + 0x200`/`0x400`으로 트랩.
2. **필수 명령어(ISA) 추가 (`isa.ts`, `cpu.ts`)**
   - [x] 산술/비트: `MADD`/`MUL`, `UDIV`, `LSLV`/`LSRV`/`ASRV`.
   - [x] 메모리: `LDP`/`STP` (post/offset/pre-index), `LDR`/`STR` 레지스터 오프셋(`[Xn, Xm]`).
   - [x] 제어: `BR Xn`, `BLR Xn`, `CBZ`/`CBNZ`.
3. **완료 기준 (Exit Criteria)**
   - [x] 두 개의 무한 루프 태스크가 타이머 `IRQ 1`에 의해 선점 교대 실행되며, 각자의 레지스터/스택 값이 손상되지 않음을 `node:test`로 입증.

---

## Phase 2 — 권한 분리(EL0/EL1) & 메모리 보호(MMU) (완료 ✅)
**목표:** 사용자 앱이 커널/MMIO를 무단 접근하면 실제 Permission/Translation Fault로 차단.

1. **2~3단계 4KB 페이지 테이블 MMU 구현**
   - [x] `TTBR0_EL1`, `TTBR1_EL1`, `TCR_EL1`, `MAIR_EL1`, `SCTLR_EL1` (`M` 비트).
   - [x] `0b00`(Invalid), `0b01`(Block), `0b11`(Table/Page) 정확한 인코딩 준수.
   - [x] `AP[2:1]`(EL0/EL1 R/W), `UXN`/`PXN` 검사 → 위반 시 `ESR_EL1`/`FAR_EL1` 래치 후 Sync Abort 트랩.
2. **시스템 콜(`SVC`) 경계 확립**
   - [x] EL0 앱이 `SVC #imm`로 커널(`VBAR_EL1 + 0x400`)에 요청 후 `ERET` 복귀.
3. **완료 기준**
   - [x] EL0 태스크가 EL1 전용 페이지에 쓰면 `MMU_PERMISSION_FAULT` 트랩으로 차단됨을 단위 테스트로 증명.

---

## Phase 3 — OS용 기반 장치 보강 (Display 2D·VSync·RTC·WDT·Battery) (진행 중)
**목표:** 스마트폰 UI를 버벅임 없이 그리고, 시간/복구/파일 저장 기반 완성.

1. **Display 확장 (`0x1000_2000`) & GPU2D (`0x1000_4800`)**
   - [x] **더블 버퍼링(`BACK_FB_ADDR`, `CMD=2`)** + **VSync `IRQ 6`**.
   - [x] 하드웨어 2D 블리터(`FILL_RECT`, `BLIT_COPY`, `ALPHA_FILL_RECT`) — BootROM 프레임 렌더링에 즉시 적용.
2. **RTC (`0x1000_4000`), Watchdog (`0x1000_4400`), Battery (`0x1000_4C00`)**
   - [x] RTC: 현재 Unix epoch/UTC 날짜·시각 읽기 (읽기 전용).
   - [x] Watchdog: 카운트다운 만료 시 실제 하드 리셋 트리거.
   - [x] Battery: 호스트 텔레메트리 또는 정직한 `0xFFFFFFFF` 미제공 상태 보고.
3. **단순 LittleFS 스타일 CoW 블록 파일시스템 포맷 정의**
   - [ ] UFS 512B 섹터 위에 슈퍼블록·파일 엔트리·원자적 쓰기 포맷 설계 (전원 차단 복원성 검증).

---

## Phase 3b — AArch64 FPU/NEON · Atomics · 4코어 SMP/PSCI · DTB 확장 (완료 ✅)
- [x] 스칼라 FPU(`SCVTF`, `FCVTZS`, `FMOV`, `FADD`, `FSUB`, `FMUL`, `FDIV`, `FSQRT`, `FCMP`) 및 NEON 벡터(`ADD`/`SUB`/`MUL`, `FADD`/`FSUB`/`FMUL`/`FDIV`, `LDR`/`STR` `S`/`D`/`Q`) 구현.
- [x] 배리어(`DSB`/`DMB`/`ISB`), `CLREX`, `WFE`/`SEV`, `HVC`/`SMC`, 배타적/원자적 연산(`LDXR`/`LDAXR`/`STXR`/`STLXR`, `LDADD`, `CAS`) + 공유 `ExclusiveMonitor` 구현.
- [x] 4코어 SMP(`MPIDR_EL1 Aff0=0..3`) 및 ARM PSCI v1.1 (`VERSION`, `PSCI_FEATURES`, `CPU_ON_32/64`, `CPU_OFF`, `AFFINITY_INFO_32/64`, `SYSTEM_OFF`, `SYSTEM_RESET`) 구현.
- [x] Big-endian FDT/DTB(`0x01F0_0000`, `0xD00DFEED`) 및 Linux ARM64 Boot Protocol (`ARM\x64` `Image` 헤더 검증, `X0=DTB`, `X1=X2=X3=0`) 구현.
- [x] 미구현 칩 5종은 DTB에서 `status = "disabled"`로 정직하게 표기하고 버스 접근 시 `BUS_FAULT` / `0xFFFFFFFF` 유지.
- [x] 단위 테스트 16/16 통과.

---

## Phase 3c — GICv3 · Generic Timer(PPI) · EL2 · VirtIO-MMIO v2 · 잔여 ARMv8-A (완료 ✅)
- [x] **GICv3 (`0x0800_0000`/`0x080A_0000`) & ARM Generic Timer (PPI)**: `GICD`(`PIDR2=0x30`, `ARE_NS`, 64 SPI), 4코어 `GICR`(`GICR_TYPER` `Last`, `GICR_WAKER`), `ICC_*` sysregs(`SGI1R_EL1` IPI 포함), 코어별 `CNTP_*`(PPI 30) / `CNTV_*`(PPI 27).
- [x] **EL2 (Hypervisor) 부트 체인**: `startEl: 2`, `CurrentEL=0x8`, `SP_EL2`, `HCR_EL2`/`VBAR_EL2`/`CNTHCTL_EL2` 등 EL2 시스템 레지스터, `ERET`→`EL1h`(`X0` DTB 보존).
- [x] **VirtIO-MMIO v2 (Modern)**: `virtio-blk`(`0x0A00_0000`, `UfsStorageDevice` 백엔드 공유), `virtio-console`(`0x0A00_0200`, `Uart0Device` 백엔드 공유), Split Virtqueue DMA.
- [x] **잔여 ARMv8-A 확장**: `ADR`/`ADRP`, `CSEL`/`CSINC`/`CSINV`/`CSNEG`, `RBIT`/`REV16`/`REV32`/`REV`/`CLZ`, `SBFM`/`BFM`/`UBFM`/`EXTR`, `LDRH`/`STRH`/`LDRSB`/`LDRSH`/`LDRSW`, `DC ZVA`/`IC IALLU`/`TLBI`, `MIDR_EL1`/`ID_AA64*`/`CTR_EL0`/`DCZID_EL0`/`CLIDR_EL1`/`CCSIDR_EL1`.
- [x] 미구현 5칩(`Baseband`/`eSIM`/`Wi-Fi`/`Audio`/`Sensor Hub`)은 여전히 DTB `status = "disabled"` 및 `BUS_FAULT` 격리 유지.
- [x] 단위 테스트 20/20 통과 (`CSEL` 마스크 버그 수정 반영).

---

## Phase 4 — Be:Comm 통신 스택 (Baseband `0x1000_6000` & eSIM `0x1000_7000`) (완료 ✅)
**목표:** 가짜 "안테나 4칸" 없이, 실제 프로파일과 AT 핸드셰이크 결과로만 서비스 상태가 바뀌는 통신 계층 구현.

1. **eSIM Secure Element / NVRAM 컨트롤러 (`0x1000_7000`)**
   - [x] IndexedDB v2 `nvram` 스토어 연동으로 전원 재투입/하드 리셋 후에도 프로파일 유지.
   - [x] 초기 출하 상태는 `NO_PROFILE`로 비어 있음.
   - [x] LPA/SM-DP+ 활성화 코드 검증 후 고유 `ICCID`(`898205...`)와 `IMSI`(`45005...`, Be:Comm) 저장 및 삭제 지원.
2. **Be:Comm 3GPP TS 27.007 Baseband Modem (`0x1000_6000`)**
   - [x] `AT`, `AT+CPIN?`, `AT+CIMI`, `AT+CCID`, `AT+COPS?`, `AT+CREG?`/`CGREG?`/`CEREG?`, `AT+CSQ`, SMS(`AT+CMGL`/`CMGR`/`CMGD`) 실제 파서 구현.
   - [x] eSIM 비어 있으면 `+CME ERROR: SIM not inserted` / `+COPS: 0` / `+CSQ: 99,99`, 프로비저닝 시 `+CPIN: READY` / `+COPS: 0,0,"Be:Comm",7` / 실시간 RSSI·BER 반환.
   - [x] AT 응답·SMS 도착·망 상태 변경 시 GICv3 `SPI 37`(`SPI 5`) 및 레거시 `IRQ 5` 어서트.
3. **완료 기준**
   - [x] BootROM POST에서 `NO_PROFILE` & `+CME ERROR: SIM not inserted` 실측 출력, `Wi-Fi`/`Audio`/`Sensor Hub` `BUS_FAULT` 격리 유지, 단위 테스트 22/22 통과 (`>>> 0` 부호 버그 수정 반영).

---

## Phase 4b — 리뷰 반영 하드닝 (Hydration · GICv3 매트릭스 · NVRAM 트랜잭션 · 셀 분리 · CI) (완료 ✅)
- [x] **Worker Hydration Barrier & FIFO 큐 (`hydration.ts`, `worker.ts`)**: 중복 로드 방지, `POWER_ON`/`STEP`/`HARD_RESET`/`PROBE` 대기, `volatile`/`degraded` 명시 노출.
- [x] **GICv3 권위 라우팅 & DTB `spiSpecFromIntid()`**: `Timer`/`UART0`/`Touch`/`UFS`/`Display VSync`/`Baseband`/`virtio-blk`/`virtio-console` 8개 SPI 매트릭스 일치 검증 + 레거시 GIC 이중 발행 + `gic || gicv3` WFI 깨우기.
- [x] **eSIM NVRAM 트랜잭션·검증·격리 보존**: `tx.oncomplete`/`onerror`/`onabort` Promise, 직렬 큐, `persistenceState`/`persistenceError`, `activationCode` 미저장, `CORRUPT`/`UNSUPPORTED_VERSION` 원본 보존 격리.
- [x] **Baseband `VirtualCellMode` 분리**: `NO_SERVICE`/`SEARCHING`/`HOME`/`ROAMING`/`DENIED` 독립 제어, `simulatedNetwork: true`, 표준 경계 문구 정리.
- [x] **`npm test` 스크립트 & `.github/workflows/ci.yml` + `package-lock.json`**: 원격 GitHub Actions **CI run #3 (`51770310027`, commit `962c963`) GREEN** (`npm ci` 177 pkgs, `lint`, `test` 28/28, `build`).
- [x] **`PROBE READ` 하이드레이션 게이트 & UFS LBA별 독립 내구성 추적**: `shouldHydrateForCommand()`로 모든 `PROBE` 게이트, `UfsStorageDevice` LBA별 세대/실패 맵(`dirtyLbas`/`failedLbas`), `retryDirtySectors()`, `STATUS` bit4 유지 및 회귀 테스트 5종 검증 — **Elliot 리뷰 PASS & 원격 CI run #5 (`51780669364`, commit `99b70a7`) GREEN** (28/28, `lint`, `build`).
- [ ] *(비차단 후속 과제)* (1) `retryDirtySectors()` Worker 커맨드/UI 복구 액션 노출 여부 결정, (2) eSIM 프로비저닝 UI 연동 후 브라우저 리로드 E2E 검증, (3) `STORAGE_CMD.FLUSH` 보장 의미 명확화 및 `onFlush` 훅 연결, (4) Actions `checkout@v4`/`setup-node@v4` Node 20 경고 호환성 점검 및 회귀 테스트 시나리오별 분리.

---

## Phase 5 — Wi-Fi (`0x1000_8000`), Audio (`0x1000_9000`), Sensor Hub (`0x1000_A000`) (완료 ✅)
- [x] **Wi-Fi / WLAN (`wifi.ts`, `SPI 6 / IRQ 7`)**: `POWER_OFF -> IDLE -> SCANNING -> AUTHENTICATING -> CONNECTED` 상태 머신, 가상 AP 스캔 버퍼(`SCAN_BUF`), 쓰기 전용 PSK 검증(`AUTH_FAILED` IRQ), IP 임대 레지스터, 브라우저 실제 `navigator.onLine` / `online`/`offline` 기반 Link Down 연동.
- [x] **Audio Codec & I2S PCM DSP (`audio.ts`, `useAudioOutput.ts`, `SPI 7 / IRQ 8`)**: RAM 링 버퍼(`0x01E0_0000`) 16-bit PCM DMA → 제로카피 `AUDIO_PCM` → Web Audio API(`AudioBufferSourceNode`) 실제 소리 출력, 44.1/48kHz·볼륨·음소거·언더런 IRQ, `AUDIO_SUSPENDED` 정직 반영, BootROM POST 1 kHz 사인파 부팅 차임 검증.
- [x] **Sensor Hub (`sensor.ts`, `useSensorBridge.ts`, `SPI 8 / IRQ 9`)**: `×1000` 고정소수점 3축 가속도·자이로·방향, 실제 `DeviceMotionEvent`/`DeviceOrientationEvent`/`AmbientLightSensor` 브릿지 + PC 데스크톱 `Z=+9.81 m/s²` 기준선(`DESKTOP_BASELINE`), ALS/근접 임계값 IRQ.
- [x] **완료 기준**: DTB `disabled` 노드 0개, BootROM POST `0 faults`, 11-SPI GICv3 매트릭스 포함 단위 테스트 **31/31 통과**, `tsc --noEmit` 0 에러, `compile_applet` 및 라이브 브라우저 검증 통과.

---

## Phase 6 — Snowstrom OS 실제 부팅 & 사용자 환경
1. **Bootloader (`BL`)**: UFS 섹터에서 커널 이미지 로드 → `X0=DTB` 규약으로 RAM 점프.
2. **Kernel**: 물리 메모리 할당자, 선점형 스케줄러, IPC, LittleFS 스타일 VFS, `UART`/`Display`/`Touch`/`UFS`/`RIL` 드라이버.
3. **UI Compositor & Shell**: 최소 부팅 로그 → 상태바(실제 Be:Comm 망 상태/RTC 시각/배터리) → 홈 런처 & 터치 앱 실행.
   - **디자인/아이콘 방침**: 보드 컨트롤러와 동일한 `@iconify-json/fluent-mdl2` (MIT 라이선스 실제 Windows 10 MDL2 시스템 아이콘, `@iconify/react` 오프라인 번들링)을 사용하고, 모노스페이스 폰트와 불필요한 대문자(ALL-CAPS) 강조는 전면 배제한다.
4. **지속 검증**: 각 Phase마다 `node:test` + `compile_applet` + `lint_applet` + `playwright-cli` 에러 0건 확인.

---

## 앞으로 고안해볼 설계 과제 (및 상용 커널 부팅 추가 과제)
- UFS 1 MiB 공간 안에서 **커널 바이너리 파티션 / eSIM NVRAM 영역 / CoW 파일시스템** 구획을 어떻게 나눌지 설계.
- 실제 미수정 외부 30MB급 상용 ARM64 Linux/Android 바이너리를 `init`까지 부팅하기 위한 추가 검증 및 보완: 잔여 ARMv8-A SIMD/Crypto/LSE 변종, EL2 Stage-2 MMU, `virtio-net`/`virtio-gpu` 등, 그리고 실제 커널 바이너리 부팅 테스트.
- `Snowstrom OS`의 `Display` 해상도를 `144×256` 그대로 둘지, `GPU2D` 성능을 고려해 `180×320` 또는 `270×480`으로 올릴지 결정.
- `Be:Comm` 가상 eSIM 프로파일 설치 흐름을 시리얼(`UART0`) 명령으로 제공할지, 별도 OS 설정 앱 화면에서 제공할지 결정.

