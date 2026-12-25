# known.md — 스마트폰 SoC 및 모바일 OS 구동을 위한 리서치·검증 노트

> SnowBoard-M1 가상 보드 위에 실제 모바일 OS(**Snowstrom OS**)와 가상 통신사(**Be:Comm**)를 올리기 위해,
> 공식 아키텍처 문서와 실무 스마트폰 보드 브링업(Bring-up) 자료를 직접 검색·검증하고 교차 확인하며 정리한 기술 지식 문서입니다.

---

## 1. 스마트폰 SoC 부팅 체인 (ARM Trusted Firmware-A 기준)

실제 ARMv8-A/v9-A 스마트폰은 전원을 켠 직후 곧바로 OS 커널로 점프하지 않고, 보안과 메모리 초기화를 단계적으로 수행합니다.

| 단계 | 명칭 | 실행 권한 | 역할 |
| :--- | :--- | :--- | :--- |
| **BL1** | AP Trusted ROM | EL3 (Secure) | SoC 내부 마스크 ROM(불변). 최소 CPU·스택 초기화 후 저장소에서 BL2를 내부 SRAM으로 로드 및 서명 검증(RoT). |
| **BL2** | Trusted Boot Firmware | EL3 (Secure) | **외부 DRAM(LPDDR) 초기화**, TrustZone(TZASC/TZPC) 설정, FIP(`fip.bin`)에서 BL31/BL32/BL33 로드·검증. |
| **BL31** | EL3 Runtime Software | EL3 (Secure) | 부팅 후 상주하는 Secure Monitor. `SMC` 처리 및 멀티코어 기동/절전용 **PSCI** 제공. |
| **BL32** | Trusted OS (선택) | S-EL1 (Secure) | OP-TEE 등. 지문, 결제, DRM, 키스토어 등 보안 서비스 담당. |
| **BL33** | Non-trusted Firmware | EL2 / EL1 (Normal) | U-Boot / UEFI / Android ABL. 디스플레이·UFS·UART 초기화 후 OS 커널 + DTB + initrd 로드. |

**배운 점 / SnowBoard-M1 적용:**
- 초기 디버깅 생명줄은 항상 **DRAM 초기화 이전부터 동작하는 UART0 시리얼 콘솔**이다.
- 가상 보드에서는 물리 DRAM 트레이닝과 eFuse 서명은 생략하더라도, **`BootROM -> 커널 로드(UFS) -> DTB/하드웨어 정보 전달 -> 커널 초기화 -> 유저스페이스`**의 논리적 경계는 명확히 유지해야 OS 구조가 꼬이지 않는다.

---

## 2. ARMv8-A (AArch64) 예외·인터럽트 모델

진짜 선점형 멀티태스킹 OS(스케줄러)가 동작하려면 현재 SnowBoard-M1의 단순 `WFI` 깨어나기 방식이 아니라, **비동기 인터럽트 벡터 진입 + 문맥 저장/복귀**가 반드시 필요합니다.

### 2.1 핵심 시스템 레지스터
- **`VBAR_EL1`**: EL1 예외 벡터 테이블 시작 주소. **2KB(`0x800`) 정렬 필수** (하위 11비트 `[10:0]`은 `0`).
- **`ELR_EL1`**: 예외 발생 시 복귀할 명령어 주소(PC). `ERET` 시 `PC`로 복원.
- **`SPSR_EL1`**: 예외 직전 `PSTATE` 저장소. `ERET` 시 **원자적으로(atomically)** `PC`와 함께 복원.
  - `[31:28]` **NZCV**: `N`=`31`, `Z`=`30`, `C`=`29`, `V`=`28`
  - `[9:6]` **DAIF**: `D`=`9`(Debug), `A`=`8`(SError), `I`=`7`(IRQ mask), `F`=`6`(FIQ mask)
  - `[4:0]` **M (Mode)**: 비트 `[4]`=nRW(`0`=AArch64, `1`=AArch32), `[3:2]`=EL(`00`=EL0, `01`=EL1, `10`=EL2, `11`=EL3), `[0]`=SP 선택(`0`=`SP_EL0`, `1`=`SP_ELx`)
    - **`EL0t`** = `0b00000` (`0x0`)
    - **`EL1t`** = `0b00100` (`0x4`)
    - **`EL1h`** = `0b00101` (`0x5`)
- **`ESR_EL1` / `FAR_EL1`**: 예외 원인 코드(EC/ISS)와 오류 유발 주소(Data/Instruction Abort).
- **`ERET`**: `ELR_EL1` → `PC`, `SPSR_EL1` → `PSTATE`를 원자적으로 복원해 예외 핸들러에서 복귀.

### 2.2 `VBAR_EL1` 예외 벡터 테이블 오프셋 (16엔트리 × 128B = 2KB)

| 예외 출처 / 상태 | 스택 포인터 | Sync | IRQ | FIQ | SError |
| :--- | :--- | :---: | :---: | :---: | :---: |
| Current EL (EL1) | `SP_EL0` | `0x000` | `0x080` | `0x100` | `0x180` |
| Current EL (EL1) | `SP_EL1` (`EL1h`) | `0x200` | **`0x280`** | `0x300` | `0x380` |
| Lower EL (EL0) | AArch64 | **`0x400`** | **`0x480`** | `0x500` | `0x580` |
| Lower EL (EL0) | AArch32 | `0x600` | `0x680` | `0x700` | `0x780` |

> **검증으로 바로잡은 점:** 일부 비공식 블로그 글에서는 `EL1h IRQ`를 본문에 `0x400`으로 잘못 적고 있었으나, ARM 공식 문서 기준 **`Current EL with SP_ELx, IRQ`는 `0x280`**이고, **`0x400`은 `Lower EL (AArch64) Synchronous(시스템 콜 SVC 등)`**이다.

### 2.3 선점형 컨텍스트 스위칭과 AAPCS64 ABI
- **비동기 IRQ 진입 시**: 인터럽트가 언제든 끼어들 수 있으므로 **`X0~X30` 전체 + `ELR_EL1` + `SPSR_EL1`**을 인터럽트 당한 스레드의 커널 스택(16바이트 정렬 필수)에 저장.
- **스레드 간 전환(`cpu_switch_to`) 시**: AAPCS64 규약상 피호출자 저장 레지스터(`X19~X29`, `X30(LR)`, `SP`, 필요 시 SIMD `V8~V15`)만 저장/복원하면 충분하다.
- **16바이트 스택 정렬**: C 함수 진입/예외 프레임(예: `34 × 8 = 272`바이트)은 항상 16의 배수로 유지해야 한다.

---

## 3. ARMv8-A MMU (가상 메모리 및 권한 분리)

사용자 앱(EL0)이 커널 메모리(EL1)나 MMIO 장치를 임의로 망가뜨리지 못하게 하려면 MMU가 필요합니다.

### 3.1 핵심 제어 레지스터
- **`TTBR0_EL1`**: 하위 가상주소 영역(유저 공간) 루트 테이블 물리 주소 + `ASID[63:48]`.
- **`TTBR1_EL1`**: 상위 가상주소 영역(커널 공간) 루트 테이블 물리 주소.
- **`TCR_EL1`**: `T0SZ`/`T1SZ`(주소 범위 크기 = $2^{64 - \text{TxSZ}}$), `TG0`/`TG1`(4KB/16KB/64KB 그래뉼), 캐시/공유성 설정.
  - 주의: `TG0`의 4KB 인코딩은 `0b00`이지만, `TG1`의 4KB 인코딩은 `0b10`으로 서로 다르다.
- **`MAIR_EL1`**: 8개의 8비트 슬롯(`Attr0~Attr7`). Normal Memory(캐시 가능) vs Device Memory(`nGnRnE` 등)를 디스크립터의 `AttrIndx`로 간접 참조.
- **`SCTLR_EL1`**: 비트 `[0]`(`M`) = MMU 활성화, 비트 `[2]`(`C`) = D-Cache, 비트 `[12]`(`I`) = I-Cache.

### 3.2 4KB 그래뉼 페이지 테이블 디스크립터 (`bits[1:0]`)
- 테이블 1장 = 4KB = 64비트 엔트리 **512개** ($2^9$). 48비트 VA 기준 `L0[47:39] → L1[38:30](1GB) → L2[29:21](2MB) → L3[20:12](4KB)`.
- **정확한 하위 2비트 `[1:0]` 인코딩:**
  - `0b00`: Invalid / Fault (접근 시 Translation Fault)
  - `0b01`: **Block descriptor** (L1=1GB, L2=2MB; L3에서는 Reserved)
  - `0b10`: Reserved / Invalid
  - **`0b11`**: L0/L1/L2에서는 **Table descriptor**(다음 단계 테이블 주소), L3에서는 **Page descriptor**(4KB 페이지)
- 주요 권한/보안 비트: `AP[2:1]`(EL0/EL1 R/W), `AF[10]`(Access Flag), `PXN[53]`(커널 실행 금지), `UXN[54]`(유저 실행 금지).

> **검증으로 바로잡은 점:** 한 요약 자료에 다음 단계 Table descriptor가 `0b10`으로 잘못 기재되어 있었으나, ARMv8-A 공식 인코딩(교차 검증 완료)에서 **Table descriptor(L0~L2)와 Page descriptor(L3)는 모두 `0b11`**이고 `0b10`은 예약(Reserved)이다.

**SnowBoard-M1 현실화 전략:**
- 64MB RAM 단일 코어 가상 보드에서는 **4단계(48-bit VA) 대신 2단계 또는 3단계 4KB 테이블(예: 32-bit/39-bit VA)**이나 간단한 **MPU/권한 비트 테이블**부터 구현해도 EL0/EL1 격리와 프로세스별 주소 공간 분리를 훨씬 빠르고 정확하게(오버헤드 적게) 달성할 수 있다.

---

## 4. 스마트폰 필수 서브시스템 & 개발 시 보강해야 할 하드웨어

실제 스마트폰 SoC 브링업(Qualcomm/Exynos/MediaTek 및 AOSP Cuttlefish 참고)은 다음 순서로 하드웨어를 세웁니다.

### 4.1 안전·전원·생존 계층 (Phase 1)
- **Watchdog (WDT)**: 커널 행(hang)/데드락 시 강제 리셋. 브링업 초기에 타임아웃을 넉넉히(30~60초) 잡고 패닉/무한루프 복구 테스트를 먼저 통과시킨다.
- **PMIC & Fuel Gauge**: 전력 레일(mV), 배터리 잔량(SoC), 전압/전류/온도(OCV), 충전 제어.
- **RTC (Real-Time Clock)**: 부팅 후에도 이어지는 벽시계 시간(알람·로그·TLS 인증서 시각 검증에 필수).

### 4.2 가상 플랫폼 표준 패턴 (QEMU `virt` / Android Cuttlefish 참고)
- **QEMU ARM64 `virt` 교훈**: 하드코딩된 주소 대신 **Flattened Device Tree(DTB)**로 메모리 크기, UART/GIC/디스크/인터럽트 번호를 커널에 전달한다.
  - QEMU `virt` 참고 매핑: Flash `0x0000_0000`, GICv3 Dist `0x0800_0000` / Redist `0x080A_0000`, PL011 UART `0x0900_0000`, RTC `0x0901_0000`, GPIO `0x0903_0000`, VirtIO-MMIO `0x0A00_0000`(512B×32), RAM `0x4000_0000`.
- **VirtIO-MMIO v2 설계 교훈**: 단순 레지스터 DMA를 넘어 고속 큐 기반 장치(디스크/네트워크/GPU)로 확장할 때는 **`Descriptor Table` + `Available Ring(Driver)` + `Used Ring(Device)`** 3개 링 구조가 업계 표준이다. (`MagicValue=0x74726976`, `Version=2`, `QueueNotify=0x050`, `InterruptStatus=0x060`, `InterruptACK=0x064`).
- **Android Cuttlefish 교훈**: OS 내부 구조(HAL, `SurfaceFlinger`, `rild`, `Binder`)는 실제 폰과 동일하게 유지하고, 물리 장치와 닿는 끝단만 호스트 브릿지(`vsock`/WebRTC/gRPC)로 연결한다.

### 4.3 디스플레이·그래픽 파이프라인 (DRM/KMS, MIPI DSI, HWC/VSync)
- 실제 폰: 앱 버퍼 → **SurfaceFlinger / Compositor** → **HWC / DRM-KMS** → **MIPI DSI PHY** (고속 영상/명령 모드, 백라이트 PWM).
- **필수 요건**:
  - **VSync 인터럽트** (예: 60Hz ≈ 16.6ms 주기)와 **더블 버퍼링(Page Flip)**이 있어야 화면 찢어짐(tearing)이 사라진다.
  - CPU 루프로 매 프레임 픽셀을 하나씩 채우면 JS 에뮬레이터에서는 너무 느리므로, Display Controller에 **하드웨어 2D 가속(FillRect, Blit/Copy, Alpha Blend)** 명령 레지스터를 두는 것이 실용적이다(실제 폰의 2D/GPU 오프로드 역할).

### 4.4 저장소 및 파일시스템 (UFS / Block Device)
- 현재 SnowBoard-M1은 **512B × 2048 섹터(1 MiB) + IndexedDB**가 구현되어 있다.
- **파일시스템 비교 (512B 섹터 기준)**:
  - **LittleFS**: Copy-on-Write + 메타데이터 페어 구조로 **전원 차단(브라우저 강제 새로고침/종료)에도 손상 위험이 거의 없고 `fsck` 불필요**. RAM 사용량 고정/극소(~10~15KB ROM). 임베디드·자체 OS에 가장 적합.
  - **FAT32**: PC 호환성이 좋지만 저널링이 없어 쓰기 도중 종료되면 FAT 체인 손상 위험이 큼.
  - **ext2**: 비저널링 + 큰 RAM/코드 오버헤드. 현대 자체 OS에는 비추천.
- 따라서 **Snowstrom OS의 1차 파일시스템은 LittleFS 스타일(또는 단순 CoW 블록 FS)**로 설계하고, 필요 시 호스트에서 파일을 넣기 쉽게 별도 임포트/익스포트 도구를 두는 것이 이상적이다.

### 4.5 오디오 (I2S / PCM / ALSA) & 센서 허브
- **Audio**: `I2S`(MCLK/BCLK/LRCLK/SDIN/SDOUT, 44.1/48kHz) + 코덱/앰프/DAPM 전력 경로. 가상 보드에서는 **DMA 링 버퍼 → Web Audio API (`AudioWorklet`)**로 실제 PCM 샘플을 출력해야 가짜 효과음이 아닌 진짜 오디오 드라이버가 된다.
- **Sensor Hub**: 저전력 MCU/아일랜드가 가속도·자이로·근접·조도 센서를 수집하고, **IPC(메일박스/rpmsg) + FIFO + wake-up IRQ**로 AP에 전달. 브라우저에서는 실제 `DeviceMotion`/시뮬레이션 입력 레지스터(또는 비어 있으면 미지원 오류)와 명확히 구분해야 한다.

### 4.6 통신·모뎀·eSIM (**Be:Comm** 핵심 영역)
- **GSMA SGP.22 소비자용 eSIM 구조**:
  - **eUICC**: 다중 프로파일을 안전하게 보관하는 칩(ECASD / ISD-R / ISD-P).
  - **LPA (Local Profile Assistant)**: OS/모뎀 단의 소프트웨어. SM-DP+와 **ES9+** 인터페이스로 통신해 프로파일 다운로드·활성화·삭제.
  - **SM-DP+**: 통신사가 암호화된 프로파일 패키지를 발급·배포하는 서버.
  - 핵심 식별자: **ICCID**(프로파일/카드 일련번호), **IMSI**(가입자 식별번호 = MCC+MNC+MSIN).
- **3GPP TS 27.007 AT 명령 기반 모뎀 제어**:
  - `AT+CPIN?`: eUICC/SIM 준비 상태 (`READY`, `SIM PIN` 등)
  - `AT+CIMI`: 활성 프로파일의 **IMSI** 조회
  - `AT+CCID` (또는 벤더 확장): **ICCID** 조회
  - `AT+COPS`: 사업자(PLMN) 검색/선택
  - `AT+CREG?` / `AT+CGREG?` / `AT+CEREG?`: 회선/패킷 망 등록 상태
  - `AT+CSQ`: 신호 강도
- **Be:Comm 엄격한 하드웨어 의존성 원칙**:
  - eSIM NVRAM이 비어 있거나 IMSI/ICCID가 없으면 모뎀은 `AT+CPIN?` → ERROR / `NO SIM`, 망 등록은 **No Service**를 반환해야 한다.
  - Baseband 모뎀이 비활성이거나 펌웨어 핸드셰이크에 실패하면 RIL(Radio Interface Layer)은 반드시 **오프라인/타임아웃**을 반환해야 한다.

### 4.7 OS 내부 IPC와 시스템 아키텍처 (Android Cuttlefish 교훈)
- 현대 모바일 OS는 `커널 드라이버` 위에 **`HAL` → `System Services (IPC / Binder류)` → `Display Compositor` → `Apps`** 계층으로 구성된다.
- **IPC**: 단순하고 빠른 동기 메시지 패싱(예: 고정 크기 구조체 + shared memory 페이지)부터 두면, 모뎀 데몬(`rild`), 파일시스템 서비스, 앱 런처가 커널을 건드리지 않고 깔끔하게 통신할 수 있다.

---

## 5. 브라우저 기반 순수 JS/TS 에뮬레이터의 핵심 설계 사실

1. **컴파일된 커널/OS 또는 정교한 어셈블리 구동을 위한 최소 추가 ISA**
   - 산술/비트: `MUL`, `UDIV`/`SDIV`, `LSL`/`LSR`/`ASR` (immediate & register), `BIC`/`ORN`, `MVN`.
   - 메모리: **레지스터 오프셋**(`LDR/STR [Xn, Xm]`), **하프워드/부호확장**(`LDRH/STRH`, `LDRSB`), **페어 저장/복원**(`LDP`/`STP` — 컨텍스트 스위칭에 필수), **pre/post-index**(`[sp, #-16]!`, `[sp], #16`).
   - 제어/시스템: `BR Xn`, `BLR Xn`, `CBZ`/`CBNZ`, `CSEL`, `ERET`, `MSR DAIFClr/Set`, `VBAR_EL1`, `ELR_EL1`, `SPSR_EL1`, `TTBR0/1_EL1`, `TCR_EL1`, `MAIR_EL1`, `SCTLR_EL1`.
2. **성능 & 메모리 일관성**
   - 32비트 비트 연산은 JS에서 **부호 있는 32비트 정수**로 평가되므로 반드시 `>>> 0`으로 마스킹해야 한다.
   - `SharedArrayBuffer`는 `window.crossOriginIsolated === true`일 때만 생성 가능하므로, 샌드박스 iframe 환경까지 고려한 **`ArrayBuffer` 안전한 폴백**이 필수다.
   - `new Worker`는 Vite `?worker` 표준 import와 `try/catch`를 사용하고, 프레임버퍼 전송 시에는 **`SharedArrayBuffer`를 Transferable 배열에 넣지 않도록** fresh `ArrayBuffer` 복사본을 전달한다.
3. **테스트 가능성과 투명성**
   - OS·보드 로직은 React UI와 분리하여 `node:test` (`npx --yes tsx --test`)로 밀리초 단위로 검증하고, 실제 브라우저(`playwright-cli`)에서는 콘솔 에러 0건과 실입력(터치/UART/재부팅 후 IndexedDB 영속성)을 검증한다.

---

## 6. 구현·디버깅 복습 노트 (직접 겪고 배운 것들)

- **`MSR DAIFSet/Clr, #imm4` 비트 위치 실수 주의**: 비공식 요약에는 `imm4`가 `[19:16]`으로 적혀 있었지만, 실제 ARMv8-A `0xD503_40DF`/`0xD503_40FF` 바이너리를 직접 풀어서 보니 **`CRm = imm4`는 비트 `[11:8]`**, `op2`(`6`=Set, `7`=Clr)는 `[7:5]`, `Rt=31`은 `[4:0]`이었다. 앞으로도 명령어 인코딩은 16진수를 직접 2진수로 쪼개서 교차 확인한다.
- **`LDP`/`STP` 주소 지정 모드 비트**: `bits[24:23]`은 **`0b01`=Post-index**, **`0b10`=Signed offset**, **`0b11`=Pre-index**. 헷갈리면 스택 push(`-16!`)가 잘못된 주소를 덮어쓴다.
- **인터럽트 폭풍(Interrupt Storm) 기아 현상**: 타이머 주기(12사이클)를 ISR 처리 시간(~16사이클)보다 짧게 두니, `ERET`로 복귀하자마자 대기 중이던 다음 IRQ가 즉시 재진입해서 Task B가 영원히 0번 실행되었다. 실제 임베디드 OS에서도 타이머 틱 주기는 반드시 ISR 최악 실행 시간(WCET)보다 넉넉하게 잡아야 한다.
- **Watchdog 만료 직후 사이클 가드**: `cpu.step()` 안에서 `wdt.tick(1)`이 만료되어 `hardReset()`이 호출되면 `pc`와 `cycles`가 즉시 0으로 돌아가므로, `cycles !== nextCycle` 검사로 리셋 전 명령을 이어서 실행하지 않도록 막았다.
- **GPU2D `BLIT_COPY` 영(0) 크기 경계**: `w === 0 || h === 0`일 때 `(h - 1) * stride`가 음수가 되므로 초입에서 바로 종료해야 한다.
- **UI 아이콘·타이포 노트**:
  - Windows 자체 `Segoe MDL2 Assets` 폰트 파일(`Segmdl2.ttf`)은 Microsoft 독점 EULA로 인해 웹 `@font-face` 재배포나 글리프 추출이 제한된다.
  - `@iconify-json/icons8` 패키지는 234개만 포함되어 있어 `pause`/`play`/`console`/`send` 같은 기본 시스템 아이콘이 비어 있었다.
  - 대신 Microsoft가 MIT 라이선스로 공개한 실제 Windows 10 **Fluent UI MDL2** 시스템 아이콘 팩(`@iconify-json/fluent-mdl2`, 1,735개 글리프, `2048×2048` 원본 기하)을 `@iconify/react`로 로컬 인라인 객체 전달해 외부 CDN 요청 없이 오프라인으로 렌더링한다.
  - UI 전반(워터마크, 버튼, UART0 시리얼 콘솔 출력 영역 포함)에서 고정폭(Monospace) 폰트와 불필요한 대문자 강조(`uppercase`)를 모두 제거하고, `Plus Jakarta Sans` + 숫자 열 정렬용 `tabular-nums`만 사용한다.

---

## 7. AArch64 확장 명령어 · SMP/PSCI · DTB · Linux ARM64 부트 규약 검증 노트

### 7.1 공식 검증된 AArch64 인코딩
- **배리어 / 이벤트 / 클리어**: `DSB = 0xD503_309F | (CRm << 8)`, `DMB = 0xD503_30BF | (CRm << 8)`, `ISB = 0xD503_30DF | (CRm << 8)`, `CLREX = 0xD503_3F5F`, `WFE = 0xD503_205F`, `SEV = 0xD503_209F`.
- **보안/하이퍼바이저 호출**: `HVC #imm16 = 0xD400_0002`, `SMC #imm16 = 0xD400_0003`.
- **배타적/원자적 메모리 연산**:
  - `LDXR`/`LDAXR`: base `0x085F_7C00` (size `[31:30]`, `o0` `[15]`).
  - `STXR`/`STLXR`: base `0x0800_7C00` (디스어셈블 시 `0x3FE0_7C00` 마스크로 `bit22` 구분 필수).
  - LSE `LDADD`: base `0x3820_0000` (마스크 `0x3F20_FC00`).
  - LSE `CAS`: base `0x08A0_7C00` (마스크 `0x3FA0_7C00`).
- **스칼라 FP / SIMD(NEON)**:
  - `FMOV s,w = 0x1E27_0000`, `FMOV w,s = 0x1E26_0000`, `SCVTF s,w = 0x1E22_0000`, `FCVTZS w,s = 0x1E38_0000` (비공식 메모의 `0x1E18_0000`은 오기).
  - `FADD = 0x1E20_2800`, `FSUB = 0x1E20_3800`, `FMUL = 0x1E20_0800`, `FDIV = 0x1E20_1800`, `FSQRT = 0x1E21_C000`, `FCMP = 0x1E20_2000`.
  - SIMD/FP `LDR`/`STR` unsigned offset: `S = 0xBD40/0xBD00`, `D = 0xFD40/0xFD00`, `Q = 0x3DC0/0x3D80`.
  - 벡터 연산: `ADD.4S`/`SUB.4S`/`MUL.4S`, `FADD.4S`/`FSUB.4S`/`FMUL.4S`/`FDIV.4S` (`V0~V31` 128비트).

### 7.2 ARM PSCI v1.1 (4코어 SMP 기동/종료)
- `VERSION = 0x8400_0000` (`0x0001_0001`), `CPU_OFF = 0x8400_0002`, `CPU_ON = 0x8400_0003 / 0xC400_0003`, `AFFINITY_INFO = 0x8400_0004 / 0xC400_0004`, `SYSTEM_OFF = 0x8400_0008`, `SYSTEM_RESET = 0x8400_0009`, `PSCI_FEATURES = 0x8400_000A`.
- `MPIDR_EL1`: 멀티코어 구성이므로 `U=0`, `Aff0 = coreId` (`0..3`).
- `ExclusiveMonitor`: 64바이트 캐시라인 그래뉼로 모든 코어가 공유하며, 다른 코어의 쓰기가 같은 라인을 건드리면 예약(`LDXR`)을 즉시 무효화해 `STXR`이 `1`을 반환한다.

### 7.3 FDT/DTB & Linux ARM64 Boot Protocol
- **DTB(Big-endian)**: 매직 `0xD00DFEED`, 토큰 `BEGIN_NODE=1`, `END_NODE=2`, `PROP=3`, `END=9`. SnowBoard-M1은 `0x01F0_0000`에 적재하며 미구현 칩셋 5종(`baseband`, `esim`, `wifi`, `audio`, `sensor`)은 정직하게 `status = "disabled"`로 선언한다.
- **Linux ARM64 `Image` 규약**: 오프셋 `0x38`에 `"ARM\x64"` (`0x644D5241`) 매직 검증, `code0`에서 헤더(64B)를 건너뛰어 본문 진입. 부트로더는 **EL1h, MMU 비활성, DAIF 마스크, `X0 = DTB 물리 주소`, `X1 = X2 = X3 = 0`** 상태로 커널에 진입한다.

### 7.4 상용 미수정 리눅스/안드로이드 바이너리 부팅을 위해 추가로 필요한 영역 (정직한 한계)
- (참고: 아래 8장에서 GICv3/PPI 타이머, EL2, VirtIO-MMIO v2, 추가 ARMv8-A 명령어/ID 레지스터는 구현 완료. 남은 진짜 격차는 8.5절 참고.)

---

## 8. GICv3 · ARM Generic Timer(PPI) · EL2 · VirtIO-MMIO v2 · 잔여 ARMv8-A 확장 노트

### 8.1 GICv3 Distributor / Redistributor & `ICC_*` 시스템 레지스터
- **GICD (`0x0800_0000`, 64 KiB)**: `PIDR2 = 0x30`(ArchRev=3), `ARE_NS`(bit 4) 고정. 64개 SPI(`INTID 32..95`) 지원 — `IGROUPR`, `ISENABLER`, `ICENABLER`, `ISPENDR`, `ICPENDR`, `ISACTIVER`, `ICACTIVER`, `IPRIORITYR`, `ICFGR`, `IROUTER`.
- **GICR (`0x080A_0000`, 4코어 × `0x20000`)**: 코어당 `RD_base` + `SGI_base(+0x10000)`. `GICR_TYPER`는 `Aff0 = coreId`, 마지막 코어(core 3)에 `Last` 비트를 세팅하고, `GICR_WAKER`는 `ProcessorSleep` 클리어 시 `ChildrenAsleep` 핸드셰이크를 완료한다. `PIDR2 = 0x30`.
- **CPU Interface (`ICC_*` sysregs)**: `ICC_SRE_EL1`/`EL2`, `ICC_PMR_EL1`, `ICC_BPR1_EL1`, `ICC_CTLR_EL1`, `ICC_IGRPEN1_EL1`, `ICC_IAR1_EL1`, `ICC_EOIR1_EL1`, `ICC_RPR_EL1`, `ICC_SGI1R_EL1`(코어 간 IPI).

### 8.2 코어별 ARM Generic Timer (PPI)
- `CNTP_*`(`CTL`/`TVAL`/`CVAL`) → **PPI 30**, `CNTV_*` → **PPI 27**, (`CNTHP=26`, `CNTPS=29`). DTB `/timer` 노드에 4개 PPI를 `<1, ppi-16, 0xf04>` 형식으로 모두 노출한다.
- 기존 레거시 System Timer(`0x1000_0C00`)와 병존하며, `CNTFRQ_EL0 = 62.5MHz` 기준 코어별 `tickGenericTimer()`가 매 사이클 카운트다운 후 GICv3 Redistributor에 PPI를 어서트한다.

### 8.3 EL2 (Hypervisor) 부트 체인
- `CpuCore.reset(entryPc, powered, startEl: 1 | 2 = 1)`로 EL2 진입 지원(`CurrentEL = 0x8`, `SP_EL2` 뱅크).
- `HCR_EL2`, `VBAR_EL2`, `ELR_EL2`, `SPSR_EL2`, `ESR_EL2`, `FAR_EL2`, `SCTLR_EL2`, `TTBR0_EL2`, `TCR_EL2`, `MAIR_EL2`, `CPTR_EL2`, `CNTHCTL_EL2`, `CNTVOFF_EL2`, `TPIDR_EL2`, `SP_EL1` 구현.
- `EL2h`/`EL2t` `SPSR` 인코딩·디코딩 및 `ERET` 시 `EL1h`(`CurrentEL = 0x4`)로 드롭하면서 `X0` DTB 포인터를 그대로 보존한다.

### 8.4 VirtIO-MMIO v2 (Modern) & Split Virtqueue DMA
- **virtio-blk (`0x0A00_0000`, DeviceID=2, SPI 48)**: `READ(0)` / `WRITE(1)` / `FLUSH(4)` 요청을 Split Virtqueue(Descriptor/Available/Used Ring, `NEXT=1`/`WRITE=2`) DMA로 처리해 기존 `UfsStorageDevice` 백엔드(`writeSectorDirect`/`flushDirect` 등)와 같은 디스크 이미지 및 IndexedDB 영속성을 공유한다.
- **virtio-console (`0x0A00_0200`, DeviceID=3, SPI 49)**: Q0(RX), Q1(TX)를 기존 `Uart0Device`와 직접 연결(`writeTxByteDirect`/`popRxByteDirect`).

### 8.5 MRS/MSR `op0=3` 인코딩 및 방금 잡은 버그 메모
- `MRS`=`0xD530_0000`(op0=2)/`0xD538_0000`(op0=3), `MSR`=`0xD510_0000`/`0xD518_0000`. `(insn >>> 5) & 0x7fff`에서 `op0[0]`이 비트 14에 위치하므로 레거시 `SYSREG`(1..18)와 실제 ARMv8-A `ARCH_SYSREG`(≥ `0x4000`)는 겹치지 않는다.
- **CSEL/CSINC/CSINV/CSNEG 디코드 마스크 교훈**: `0x1fe0_0c00`을 쓰면 비트 10(`op2[0]`)까지 `0`으로 강제해 `CSINC`/`CSNEG`가 조용히 미매칭되어 `0n`이 남았다. **`0x3fe0_0800`**으로 고쳐 비트 29(`S=0`)와 비트 11(`op2[1]=0`)만 고정하고 비트 10(`op2[0]`)은 자유롭게 열어야 정상이다. (진짜 1비트 때문에 한참 멍때릴 뻔했네. 역시 단위 테스트가 살렸다.)
- **정직한 남은 격차 (외부 30MB급 미수정 Linux/AOSP 실바이너리 기준)**:
  - 아직 미구현된 잔여 ARMv8-A SIMD/Crypto/SVE/LSE/Atomic 세부 변종 전체 매트릭스, EL2 Stage-2 MMU 및 완전한 하드웨어 캐시/TLB 유지보수 시맨틱, virtio-net/GPU/PCIe, 그리고 **실제 외부 30MB급 상용 Linux/AOSP 커널 바이너리를 올려 끝까지 실행해 본 실측 검증**은 아직 남아 있다. (미구현 3칩 `Wi-Fi`/`Audio`/`Sensor Hub`는 여전히 DTB `status = "disabled"` + `BUS_FAULT` 격리 유지.)

---

## 9. Be:Comm 전용 통신 하드웨어 2종 (eSIM `0x1000_7000` & 3GPP Baseband `0x1000_6000`)

### 9.1 eSIM Secure Element (`0x1000_7000`, `ID=0x4553494D`)
- **초기 출하 상태**: `NO_PROFILE` (`PROFILE_STATE=0`, `ICCID_LEN=0`, `IMSI_LEN=0`).
- **LPA / SM-DP+ 프로비저닝**: `ACT_CODE_DATA`(`0x28`)/`ACT_CODE_BUF`(`0x40..0x7F`)에 `LPA:1$smdp.becomm...` 또는 `BECOMM-...` 코드를 적재 후 `CMD=1` 실행 → 유효성 검사 실패 시 `LAST_ERR=1` 반환, 성공 시 결정론적 **20자리 Luhn 검증 `ICCID`(`898205...`)**와 **15자리 `IMSI`(`45005...`, Be:Comm 가상 PLMN)**를 생성해 `nvram` 스토어에 기록.
- **비휘발성 NVRAM**: `indexedDbStorage.ts`를 `DB_VERSION = 2`로 올려 기존 `sectors` 스토어를 건드리지 않고 `nvram` 스토어를 추가. 하드 리셋(`hardReset`)이나 전원 재투입 시 `esim.reset(false)`로 프로파일을 유지하고, `CMD=2`(`DELETE_PROFILE`)일 때만 지워 `NO_PROFILE`로 돌아간다.

### 9.2 3GPP TS 27.007 Baseband Modem (`0x1000_6000`, `ID=0x42434D31`)
- **실시간 eSIM 의존성**: eSIM이 비어 있으면 `AT+CPIN?`, `AT+CIMI`, `AT+CCID`, `AT+CMGL`/`CMGR`는 모두 `+CME ERROR: SIM not inserted`, `AT+COPS?`는 `+COPS: 0`, `AT+CSQ`는 `+CSQ: 99,99`를 반환.
- **프로파일 활성 시**: `+CPIN: READY`, eSIM의 실제 `IMSI`/`ICCID`, `+COPS: 0,0,"Be:Comm",7`, `+CREG: 0,1`, 실시간 `RSSI/BER` 반환.
- **하드웨어 인터럽트**: AT 응답 수신(`AT_RESP_READY`), SMS 수신(`SMS_RECEIVED`, `+CMTI: "SM",idx`), 망/신호 변화(`NET_STATE_CHANGED`, `+CREG: stat`) 시 **GICv3 `SPI 37` (`SPI 5`) 및 레거시 `IRQ 5`**를 동시에 어서트한다.
- **버스 바이트 단위 주의**: `SystemBus.read8`/`write8`이 `baseband`/`esim`을 직접 위임해야 `TX_DATA`(`0x14`), `RX_DATA`(`0x1C`), 문자열 버퍼의 바이트 단위 스트리밍이 안 깨진다.

### 9.3 또 잡은 JS 비트 연산 함정 (반성 노트)
- `(h1 ^ h2) % 100_000`을 썼더니 JS의 비트 XOR가 **부호 있는 32비트 정수**를 뱉어서 IMSI가 `'4500587915-43668'`로 나왔다ㅋㅋ 5.2절에 내가 직접 `>>> 0` 쓰라고 적어놓고 또 당했네. `((h1 ^ h2) >>> 0) % 100_000`으로 바로 수정했다.
- **여전히 미구현인 3칩**: `Wi-Fi (0x1000_8000)`, `Audio (0x1000_9000)`, `Sensor Hub (0x1000_A000)`는 DTB `status = "disabled"` 및 `BUS_FAULT / 0xFFFFFFFF` 격리 유지.

---

## 10. Elliot 정적 리뷰 반영 & 신뢰성/표준 경계 하드닝 (2026-12-25)

### 10.1 직접 고친 핵심 버그 (P1 3건 + P2 4건 + 추가 감사)
- **Worker IndexedDB 하이드레이션 경쟁 상태**: `BoardHydrationController`(`src/soc/hydration.ts`)를 도입해 보드당 단일 `hydrationPromise`로 중복 로드를 제거하고, `POWER_ON`/`STEP`/`HARD_RESET`/`PROBE`(쓰기)를 readiness barrier 뒤의 FIFO 큐로 직렬화했다. IndexedDB 미지원·거절 시 조용히 삼키지 않고 `volatile` / `degraded` 상태를 스냅샷(`storageHydration`)으로 노출한다.
- **GICv3 SPI 매핑 불일치 & 누락된 4개 장치 연결**: `fdt.ts`에서 `IRQ_ID` 사용을 전면 제거하고 `spiSpecFromIntid(intid)`(`spiNumberFromIntid` 강제)로 통일했다. `Timer`(SPI 0 / INTID 32), `Display VSync`(SPI 4 / INTID 36), `Touch`(SPI 2 / INTID 34), `UFS`(SPI 3 / INTID 35)를 모두 단일 pending 상태에서 **GICv3 + 레거시 GIC 이중 발행**으로 연결했고, `CTRL`에서 `IRQ_ENABLE` 해제 시 양쪽 모두 즉시 deassert되도록 고쳤다. `sendUartRx`/`sendTouchEvent`의 WFI 깨우기 조건도 `gic || gicv3`로 수정했다.
- **eSIM NVRAM 트랜잭션 보장 & 손상 레코드 보존**: `saveEsimProfile`/`clearEsimProfile`/`loadAllSectors`/`putSector`가 `tx.oncomplete`/`onerror`/`onabort`에 맞춰 settle되는 Promise를 반환하고, `EsimSecureElement` 내부 직렬 큐(`persistChain`)로 쓰기·삭제 순서를 보장한다. RAM 반영 상태(`READY`)와 NVRAM 커밋 상태(`volatile`/`idle`/`pending`/`committed`/`error`, `PERSISTENCE_ERROR`)를 분리했다. `activationCode`는 파생 후 영속 저장하지 않으며, 단일 검증기 `validateEsimNvramProfile()`가 `CORRUPT`/`UNSUPPORTED_VERSION` 레코드를 **자동 삭제하지 않고 원본 그대로 보존 격리**한다(사용자의 명시적 삭제 전까지 모뎀은 SIM 불가 반환).
- **SIM 준비 상태와 가상 기지국 분리**: `BasebandModemDevice`에 `VirtualCellMode`(`'NO_SERVICE' | 'SEARCHING' | 'HOME' | 'ROAMING' | 'DENIED'`, 기본 데모 `'HOME'`)를 도입해 eSIM이 `READY`여도 무선 상태에 따라 미등록/`CSQ: 99,99`/로밍(`CREG: 0,5`, `"Be:Comm (Roaming)"`)이 정직하게 반영된다.
- **테스트 & CI**: `package.json`에 `"test": "tsx --test src/soc/board.test.ts"` 추가, `.github/workflows/ci.yml`(Node 22: `npm ci`, `npm run lint`, `npm test`, `npm run build`) 추가. 단위 테스트는 **26/26 통과**, `tsc --noEmit` 0 에러.

### 10.2 Be:Comm 가상 시뮬레이션의 정직한 경계
- 본 구현은 **SGP.22-inspired local provisioning simulation** 및 **TS 27.007-inspired AT command subset**이다.
- 실제 SM-DP+, ES9+ TLS 통신, eUICC 암호화 인증(SCP03/ECDSA), 무선 RF 물리 계층, 외부 인터넷/통신망 연결은 지원하지 않는다.
- 또한 현재 컨테이너 환경에서는 **실제 브라우저 eSIM 프로비저닝 UI 리로드 자동화**와 **원격 GitHub Actions CI 실행**은 아직 직접 검증되지 않았다(단, UFS 섹터의 실제 브라우저 IndexedDB 리로드 영속성은 `boot#1` → `boot#2`로 실측 확인 완료).

### 10.3 후속 리뷰(`ebe840b`) 반영 메모
- **CI 락파일 블로커 (`package-lock.json`)**: `package.json`의 루트 `"esbuild": "^0.25.0"`이 `vite@8.4.6`/`tsx@4` 요구 범위(`^0.28.0`)와 충돌하고 있었고, `package-lock.json` 자체가 없어 GitHub Actions `setup-node@v4` 캐시 단계에서 실패했다. `"esbuild": "^0.28.0"`으로 정렬한 뒤 `npm install --package-lock-only`로 `package-lock.json`을 생성해 `npm ci --dry-run` 통과를 확인했다.
- **`PROBE READ` 하이드레이션 게이트**: `shouldHydrateForCommand()`(`src/soc/hydration.ts`)를 도입해 `worker.ts`가 `PROBE`의 `READ`/`WRITE` 모두 hydration 완료 이후 실행하도록 통일했다.
- **UFS 영속화 오류 관측성**: `hydration.ts`의 빈 `.catch(() => {})`를 제거하고, `UfsStorageDevice`에 직렬 비동기 큐(`persistChain`), `pendingWrites`, `persistenceState`, `persistenceError`, `STORAGE_REG.STATUS` bit 4(`STATUS_PERSISTENCE_ERROR`), `flushPersistence()`, `setOnPersistenceUpdate()`를 추가해 CPU 비블로킹을 유지하면서 스냅샷에 오류를 즉시 반영한다.
- **검증 현황**: 원격 GitHub Actions **CI run #3 (`51770310027`, commit `962c963`) GREEN** (`npm ci`, `npm run lint`, `npm test` 28/28, `npm run build`).

### 10.4 후속 리뷰(`962c963`) 반영 — UFS LBA별 독립 내구성 추적
- 기존 전역 `persistOpSeq` 모델은 LBA 4 쓰기 실패 후 무관한 LBA 5 쓰기가 성공해도 장치 전체를 `'committed'`로 덮어쓰는 의미적 버그가 있었다(블록 장치는 단일 레코드인 eSIM과 다름).
- `UfsStorageDevice`를 LBA별 세대 맵(`sectorGen`, `committedGen`, `failedSectors`, `flushError`)과 `dirtyLbas`/`failedLbas` 노출, 최신 RAM 내용을 다시 쓰는 `retryDirtySectors()` 구조로 교체했다.
- 어떤 LBA든 미커밋 실패 상태로 남아 있는 한 `persistenceState === 'error'`와 `STORAGE_REG.STATUS` bit 4가 유지되며, 모든 실패 LBA가 재시도 또는 최신 세대 덮어쓰기로 커밋되어야만 `'committed'`로 돌아간다.
- **리뷰 & 원격 검증 결과**: Elliot 리뷰 **PASS** (P1/P2 차단 결함 0건), 원격 GitHub Actions **CI run #5 (`51780669364`, commit `99b70a7`) SUCCESS** (`npm ci`, `npm run lint`, `npm test` 28/28, `npm run build`).
- **비차단 후속 메모**: (1) `retryDirtySectors()` Worker/UI 복구 액션 연결 여부, (2) eSIM 프로비저닝 UI 연동 후 브라우저 리로드 E2E, (3) `actions/checkout@v4`·`actions/setup-node@v4` Node 20 경고 향후 버전 확인, (4) `STORAGE_CMD.FLUSH` 지속성 보장 계약 및 `onFlush` 훅 연결 명확화.

---

## 11. 하드웨어 100% 온라인 완결 — Wi-Fi / Audio I2S PCM / Sensor Hub (2026-12-25)

기존에 `DEV_NOT_IMPLEMENTED`로 격리되어 있던 마지막 3개 칩셋이 모두 실제 MMIO 레지스터, GICv3/레거시 GIC 이중 인터럽트, 브라우저 네이티브 API 브릿지와 함께 `ONLINE`으로 전환되었다.

### 11.1 Wi-Fi / WLAN Controller (`0x1000_8000`, `ID=0x574C414E "WLAN"`, `SPI 6 / INTID 38`, `IRQ 7`)
- **상태 머신**: `POWER_OFF(0) -> IDLE(1) -> SCANNING(2) -> AUTHENTICATING(3) -> CONNECTED(4)`.
- **스캔 버퍼 & 인증**: `SCAN_DELAY` 카운트다운 후 `SCAN_DONE` IRQ와 함께 `SCAN_BUF`(`0x100..0x2FF`, 64B × 8)에 가상 AP 3종(`SnowBoard-Lab-5G` WPA3 ch36, `BeComm-Hotspot` WPA2 ch6, `Cafe-Guest-Open` Open ch1)을 적재한다. `PSK_BUF`(`0xA0..0xDF`)는 **쓰기 전용**(읽기 항상 `0`, 연결 시도 직후 즉시 0 초기화)이며 오입력 시 `LAST_ERR=AUTH_FAILED(4)` + `INT.AUTH_FAILED`, 일치 시 `CONNECTED` + IP 임대 레지스터(`192.168.42.100`/`255.255.255.0`/`192.168.42.1`/`1.1.1.1`) 활성화.
- **실제 호스트 네트워크 연동**: 브라우저 `navigator.onLine` 및 `online`/`offline` 이벤트를 Worker(`WIFI_HOST_LINK`)로 실시간 전달한다. 오프라인 시 `STATUS.HOST_ONLINE=0`, `LINK_UP=0`, `IP_VALID=0`, IP 레지스터 `0`, `LAST_ERR=HOST_OFFLINE`, `INT.LINK_DOWN` IRQ가 발생한다.
- **정직한 경계**: AP 목록/PSK 검증/IP 임대는 가상(`snowboard,wifi-virtual-v1`)이며, 외부 라우팅 링크 상태만 실제 `navigator.onLine`을 따른다.

### 11.2 Audio Codec & I2S PCM DSP (`0x1000_9000`, `ID=0x41554431 "AUD1"`, `SPI 7 / INTID 39`, `IRQ 8`)
- **실제 Web Audio API 출력 파이프라인**: System RAM 링 버퍼(`AUDIO_RING_ADDR = 0x01E0_0000`, DTB 직전 1 MiB 영역)에서 16-bit signed LE PCM 샘플을 DMA로 읽어 `Float32Array` 제로카피 `Transferable`(`AUDIO_PCM`)로 메인 스레드 `useAudioOutput`(`AudioBufferSourceNode` 스케줄러)에 전달해 실제 스피커로 출력한다(CSP/비권장 API 이슈가 있는 `ScriptProcessorNode`/blob `AudioWorklet` 미사용).
- **하드웨어 레지스터**: `SAMPLE_RATE`(`44100`/`48000`, 이외 거부), `BIT_DEPTH`(`16`), `CHANNELS`(`1`/`2`), `VOLUME`(`0..100`), `CTRL.MUTE`/`LOOP`, `RING_ADDR`/`RING_SIZE`/`WRITE_PTR`/`READ_PTR`/`AVAIL_BYTES`/`FRAMES_PLAYED`/`UNDERRUN_CNT`/`WATERMARK`, `INT.UNDERRUN`/`LOW_WATERMARK`/`HOST_STATE_CHANGE`.
- **정직한 자동재생 상태**: `HOST_STATE`(`0=UNAVAILABLE`, `1=SUSPENDED`, `2=RUNNING`, `3=CLOSED`) 및 `STATUS.AUDIO_SUSPENDED`(bit 3)를 실시간 반영한다. BootROM POST는 실제 48샘플 1 kHz 사인파 LUT를 RAM에 10회 반복(960B, 10 ms @ 48 kHz) 적재하고 DMA 재생을 시작해 실제 호스트 상태(`running` / `AUDIO_SUSPENDED` / `unavailable`)를 UART0에 출력한다.

### 11.3 Sensor Hub — IMU / ALS / Proximity (`0x1000_A000`, `ID=0x534E5331 "SNS1"`, `SPI 8 / INTID 40`, `IRQ 9`)
- **고정소수점(`× 1000`) 레지스터**: 3축 `ACCEL_X/Y/Z`(m/s²), `GYRO_X/Y/Z`(deg/s), `ORIENT_ALPHA/BETA/GAMMA`(deg), `ALS_LUX`/`ALS_LOW_THR`/`ALS_HIGH_THR`, `PROXIMITY`(`0`/`1`)/`PROX_THR`, `INT.ALS_LOW`/`ALS_HIGH`/`PROX_NEAR`/`MOTION_UPDATE`.
- **실제 센서 브릿지**: 메인 스레드 `useSensorBridge`가 `DeviceMotionEvent`, `DeviceOrientationEvent`, 지원 시 `AmbientLightSensor` 이벤트를 Worker(`SENSOR_INPUT`)로 전달(`DATA_SOURCE=1 HOST_SENSOR`). 센서가 없는 PC 데스크톱 환경에서는 정직하게 `DATA_SOURCE=0 DESKTOP_BASELINE`과 중력 벡터 `ACCEL_Z=+9810` (`+9.81 m/s²`)을 유지하며, 단위 테스트/검증용 주입(`source: 'test'`, `DATA_SOURCE=2 TEST_INJECTED`)을 구분한다.

### 11.4 검증 결과
- `npm test`: **31/31 통과** (기존 격리/DTB/POST 테스트 갱신 + 11-SPI GICv3/DTB 매트릭스 확장 + Wi-Fi/Audio/Sensor Hub 전용 테스트 3종 추가).
- `tsc --noEmit` 0 에러, `compile_applet` 빌드 성공.
- Playwright 라이브 브라우저(`1440×900`): `Power On` 클릭 후 `SharedArrayBuffer · 0 faults`, 콘솔 `Errors: 0, Warnings: 0`, BootROM POST에서 Wi-Fi/Audio(`host=running`)/Sensor Hub 전 항목 통과 확인.
