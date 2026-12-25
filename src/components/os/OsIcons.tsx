/**
 * Snowstrom OS Offline System Icons
 * Unmodified 2048x2048 geometry from MIT-licensed @iconify-json/fluent-mdl2
 * plus accurate hardware-bound inline SVGs for signal bars, Wi-Fi arcs, and battery.
 */

import { Icon, type IconifyIcon } from '@iconify/react';
import type { ComponentProps } from 'react';

type OsIconProps = Omit<ComponentProps<typeof Icon>, 'icon'>;

const mdl2 = (body: string): IconifyIcon => ({ body, width: 2048, height: 2048 });

const PHONE = mdl2('<path fill="currentColor" d="M1607 1213q44 0 84 16t72 48l220 220q31 31 47 71t17 85q0 44-16 84t-48 72l-14 14q-54 54-99 96t-94 70t-109 44t-143 15q-125 0-257-39t-262-108t-256-164t-237-207t-206-238t-162-256T38 775T0 523q0-83 14-142t43-108t70-93t96-99l16-16q31-31 71-48t85-17q44 0 84 17t72 48l220 220q31 31 47 71t17 85q0 44-15 78t-37 63t-48 51t-49 45t-37 44t-15 49q0 38 27 65l551 551q27 27 65 27q26 0 48-15t45-37t45-48t51-49t62-37t79-15m-83 707q72 0 120-13t88-39t76-64t85-86q27-27 27-65q0-18-14-42t-38-52t-51-55t-56-54t-51-47t-37-35q-27-27-66-27q-26 0-48 15t-44 37t-45 48t-52 49t-62 37t-79 15q-44 0-84-16t-72-48L570 927q-31-31-47-71t-17-85q0-44 15-78t37-63t48-51t49-46t37-44t15-48q0-39-27-66q-13-13-34-36t-47-51t-54-56t-56-52t-51-37t-43-15q-38 0-65 27l-85 85q-37 37-64 76t-40 87t-14 120q0 112 36 231t101 238t153 234t192 219t219 190t234 150t236 99t226 36"/>');
const CHAT = mdl2('<path fill="currentColor" d="M0 128h2048v1408H731l-475 475v-475H0zm1920 1280V256H128v1152h256v293l293-293z"/>');
const SETTINGS = mdl2('<path fill="currentColor" d="M1783 988v18q0 9 1 18v18q0 9-1 18l259 161l-159 383l-297-68q-24 26-50 50l68 297l-383 159l-161-259h-18q-9 0-18 1h-18q-9 0-18-1l-161 259l-383-159l68-297q-26-24-50-50l-297 68L6 1221l259-161v-18q0-9-1-18v-18q0-9 1-18L6 827l159-383l297 68q24-26 50-50l-68-297L827 6l161 259h18q9 0 18-1h18q9 0 18 1L1221 6l383 159l-68 297q26 24 50 50l297-68l159 383zm-117 130q2-24 4-47t2-48q0-23-2-47t-4-47l236-147l-86-208l-271 63q-31-38-63-70t-71-64l63-271l-208-86l-148 236q-23-2-47-4t-47-2q-24 0-47 2t-48 4L782 146l-208 86l63 271q-38 31-70 63t-64 71l-271-63l-86 208l236 148q-2 24-4 47t-2 48q0 23 2 47t4 47l-236 147l86 208l271-63q31 38 63 70t71 64l-63 271l208 86l148-236q23 2 47 4t47 2q24 0 47-2t48-4l147 236l208-86l-63-271q38-31 70-63t64-71l271 63l86-208zm-642-470q78 0 146 29t120 81t80 119t30 147q0 78-29 146t-81 120t-119 80t-147 30q-78 0-146-29t-120-81t-80-119t-30-147q0-78 29-146t81-120t119-80t147-30m0 640q55 0 103-20t84-57t56-84t21-103q0-55-20-103t-57-84t-84-56t-103-21q-55 0-103 20t-84 57t-56 84t-21 103q0 55 20 103t57 84t84 56t103 21"/>');
const TERMINAL = mdl2('<path fill="currentColor" d="M2048 128v1664H0V128zM128 256v128h1792V256zm1792 1408V512H128v1152zm-528-896l257 640h-91l-257-640zm-656 76q-53 0-96 16t-74 48t-48 78t-17 106q0 55 15 100t45 76t73 49t98 17q35 0 69-7t58-18l16 62q-22 11-63 19t-96 9q-63 0-117-20t-95-58t-62-95t-23-131q0-70 23-128t64-100t99-65t128-23q57 0 92 9t51 18l-19 63q-22-11-52-18t-69-7m288 52h128v128h-128zm0 256h128v128h-128z"/>');
const AIRPLANE = mdl2('<path fill="currentColor" d="M1792 768q52 0 99 20t81 55t55 82t21 99q0 53-20 99t-55 81t-82 55t-99 21h-448l-384 768H512l256-768H512l-64 128H0l128-384L0 640h448l64 128h256L512 0h448l384 768zm0 384q27 0 50-10t40-27t28-41t10-50q0-27-10-50t-27-40t-41-28t-50-10h-527q-99-192-193-383T881 128H690q64 193 127 384t129 384H433l-64-128H178q21 64 41 128t44 128q-23 64-43 128t-42 128h191l64-128h513q-66 192-129 383t-127 385h191q97-193 191-384t193-384z"/>');
const BRIGHTNESS = mdl2('<path fill="currentColor" d="M960 512q93 0 174 35t143 96t96 142t35 175q0 93-35 174t-96 143t-142 96t-175 35q-93 0-174-35t-143-96t-96-142t-35-175q0-93 35-174t96-143t142-96t175-35m0 768q66 0 124-25t101-68t69-102t26-125t-25-124t-69-101t-102-69t-124-26t-124 25t-102 69t-69 102t-25 124t25 124t68 102t102 69t125 25m64-896H896V0h128zM896 1536h128v384H896zm1024-640v128h-384V896zM384 1024H0V896h384zm123-426L236 326l90-90l272 271zm906 724l271 272l-90 90l-272-271zm0-724l-91-91l272-271l90 90zm-906 724l91 91l-272 271l-90-90z"/>');
const FLASHLIGHT = mdl2('<path fill="currentColor" d="M2048 384v1152h-475l-256-256H0V640h1317l256-256zM128 1152h1152V768H128zm1499 256h37V512h-37l-219 219v458zm293-896h-128v896h128zm-832 384q26 0 45 19t19 45t-19 45t-45 19t-45-19t-19-45t19-45t45-19"/>');
const VOLUME = mdl2('<path fill="currentColor" d="M1402 390q126 128 194 291t68 343t-68 343t-194 291l-91-91q109-109 167-249t58-294t-58-294t-167-249zm-272 272q73 73 111 166t39 196q0 103-38 196t-112 166l-90-90q54-54 83-124t29-148q0-77-29-147t-83-125zM677 256h91v1536h-90l-385-384H0V640h293zm-37 219L347 768H128v512h219l293 293z"/>');
const VOLUME_OFF = mdl2('<path fill="currentColor" d="M1472 896q119 0 224 45t183 124t123 183t46 224q0 119-45 224t-124 183t-183 123t-224 46q-119 0-224-45t-183-124t-123-183t-46-224q0-119 45-224t124-183t183-123t224-46m0 1024q93 0 174-35t142-96t96-142t36-175q0-93-35-174t-96-142t-142-96t-175-36q-93 0-174 35t-142 96t-96 142t-36 175q0 93 35 174t96 142t142 96t175 36M640 768v512h122q-8 32-14 64t-9 64H512V640h293l384-384h91v506q-67 18-128 48V475L858 768zm1069 557l-147 147l147 147l-90 90l-147-146l-147 146l-90-90l146-147l-146-147l90-90l147 147l147-147z"/>');
const BACK = mdl2('<path fill="currentColor" d="M2048 1088H250l787 787l-90 90L6 1024L947 83l90 90l-787 787h1798z"/>');
const CHEVRON_LEFT = mdl2('<path fill="currentColor" d="M1443 2045L421 1024L1443 3l90 90l-930 931l930 931z"/>');
const CHEVRON_RIGHT = mdl2('<path fill="currentColor" d="m515 1955l930-931L515 93l90-90l1022 1021L605 2045z"/>');
const HOME = mdl2('<path fill="currentColor" d="m1024 165l941 942l-90 90l-83-82v805h-640v-640H896v640H256v-805l-83 82l-90-90zm640 1627V987l-640-640l-640 640v805h384v-640h512v640z"/>');
const RECENTS = mdl2('<path fill="currentColor" d="M128 128h1664v1664H128zm1536 768V256h-640v640zM896 256H256v640h640zm-640 768v640h640v-640zm768 640h640v-640h-640z"/>');
const LOCK = mdl2('<path fill="currentColor" d="M1792 896v1152H256V896h256V522q0-108 39-203t108-166T821 41t203-41q109 0 202 41t163 112t108 166t39 203v374zm-1152 0h768V522q0-81-29-152t-80-126t-122-85t-153-31q-82 0-152 31t-122 85t-81 125t-29 153zm1024 128H384v896h1280z"/>');
const UNLOCK = mdl2('<path fill="currentColor" d="M1792 896v1152H256V896h1152V512q0-82-29-152t-81-121t-122-81t-152-30t-152 29t-121 81t-81 122t-30 152H512q0-109 39-202t108-163T821 39t203-39q109 0 202 39t163 108t108 162t39 203v384zm-128 128H384v896h1280z"/>');
const CHECK = mdl2('<path fill="currentColor" d="M1837 557L768 1627l-557-558l90-90l467 466l979-978z"/>');
const CANCEL = mdl2('<path fill="currentColor" d="m1115 1024l690 691l-90 90l-691-690l-691 690l-90-90l690-691l-690-691l90-90l691 690l691-690l90 90z"/>');
const DELETE = mdl2('<path fill="currentColor" d="M1792 384h-128v1472q0 40-15 75t-41 61t-61 41t-75 15H448q-40 0-75-15t-61-41t-41-61t-15-75V384H128V256h512V128q0-27 10-50t27-40t41-28t50-10h384q27 0 50 10t40 27t28 41t10 50v128h512zM768 256h384V128H768zm768 128H384v1472q0 26 19 45t45 19h1024q26 0 45-19t19-45zM768 1664H640V640h128zm256 0H896V640h128zm256 0h-128V640h128z"/>');
const SEND = mdl2('<path fill="currentColor" d="M1997 960L18 1843l220-883L18 77zM206 301l149 598h1190zm147 726l-147 592l1327-592z"/>');
const REFRESH = mdl2('<path fill="currentColor" d="M1297 38q166 45 304 140t237 226t155 289t55 331q0 141-36 272t-103 245t-160 207t-208 160t-245 103t-272 37q-141 0-272-36t-245-103t-207-160t-160-208t-103-244t-37-273q0-140 37-272t105-248t167-212t221-164H256V0h512v512H640V215q-117 56-211 140T267 545T164 773t-36 251q0 123 32 237t90 214t141 182t181 140t214 91t238 32q123 0 237-32t214-90t182-141t140-181t91-214t32-238q0-150-48-289t-136-253t-207-197t-266-124z"/>');
const CELL_PHONE = mdl2('<path fill="currentColor" d="M1536 0q27 0 50 10t40 27t28 41t10 50v1792q0 27-10 50t-27 40t-41 28t-50 10H512q-27 0-50-10t-40-27t-28-41t-10-50V128q0-27 10-50t27-40t41-28t50-10zm0 128H512v1792h1024zM896 1664h256v128H896z"/>');
const INFO = mdl2('<path fill="currentColor" d="M960 1920q-133 0-255-34t-230-96t-194-150t-150-195t-97-229T0 960q0-133 34-255t96-230t150-194t195-150t229-97T960 0q133 0 255 34t230 96t194 150t150 195t97 229t34 256q0 133-34 255t-96 230t-150 194t-195 150t-229 97t-256 34m0-1792q-115 0-221 30t-198 84t-169 130t-130 168t-84 199t-30 221q0 114 30 220t84 199t130 169t168 130t199 84t221 30t220-30t199-84t169-130t130-168t84-199t30-221t-30-220t-84-199t-130-169t-168-130t-199-84t-221-30m-64 640h128v640H896zm0-256h128v128H896z"/>');
const HISTORY = mdl2('<path fill="currentColor" d="M1024 512v549l365 366l-90 90l-403-402V512zm944 113q80 192 80 399t-80 399q-78 183-220 325t-325 220q-192 80-399 80q-174 0-336-57q-158-55-289-156q-130-101-223-238q-47-69-81-144t-57-156l123-34q40 145 123 266t198 208t253 135t289 48q123 0 237-32t214-90t182-141t140-181t91-214t32-238q0-123-32-237t-90-214t-141-182t-181-140t-214-91t-238-32q-130 0-252 36T545 268T355 429T215 640h297v128H0V256h128v274q17-32 37-62t42-60q94-125 220-216Q559 98 710 49t314-49q207 0 399 80q183 78 325 220t220 325"/>');
const DIALPAD = mdl2('<path fill="currentColor" d="M640 384H384V128h256zm512 0H896V128h256zm512 0h-256V128h256zM640 896H384V640h256zm512 0H896V640h256zm512 0h-256V640h256zM640 1408H384v-256h256zm512 0H896v-256h256zm0 512H896v-256h256zm512-512h-256v-256h256z"/>');
const PLUG = mdl2('<path fill="currentColor" d="M256 1216q0-89 34-171t97-146l227-226l633 633l-226 227q-63 63-145 97t-172 34q-73 0-141-22t-127-67l-327 326l-90-90l326-327q-44-58-66-126t-23-142m448 320q64 0 122-24t104-70l136-136l-452-452l-136 136q-45 45-69 103t-25 123q0 66 25 124t68 102t102 69t125 25m871-1100q44 58 66 126t23 142q0 89-34 171t-97 146l-227 226l-633-633l226-227q63-63 145-97t172-34q73 0 141 22t127 67l327-326l90 90zm-133 494q45-45 69-103t25-123q0-66-25-124t-69-101t-102-69t-124-26q-64 0-122 24t-104 70L854 614l452 452z"/>');
const TOWER = mdl2('<path fill="currentColor" d="M1188 794q45-43 69-99t25-119q0-63-24-119t-70-99l89-92q64 62 98 141t35 169q0 89-34 168t-99 142zm267-712q50 48 89 105t67 120t41 131t14 138q0 70-14 138t-41 131t-66 120t-90 105l-89-92q83-80 127-183t45-219q0-115-44-218t-128-184zM643 886q-64-62-98-141t-35-169q0-89 34-168t99-142l89 92q-45 43-69 99t-25 119q0 63 24 119t70 99zm-178 184q-50-48-89-105t-67-120t-41-131t-14-138q0-70 14-138t41-131t66-120t90-105l89 92q-83 80-127 183t-45 219q0 115 44 218t128 184zm687-494q0 45-19 84t-55 67l397 1193h-134l-86-256H665l-86 256H445L842 727q-35-27-54-66t-20-85q0-40 15-75t41-61t61-41t75-15t75 15t61 41t41 61t15 75m-192-64q-26 0-45 19t-19 45t19 45t45 19t45-19t19-45t-19-45t-45-19m0 266l-125 374h250zm253 758l-86-256H793l-86 256z"/>');
const WARNING = mdl2('<path fill="currentColor" d="M1920 1920H0L960 0zM207 1792h1506L960 286zm817-1024v640H896V768zm-128 768h128v128H896z"/>');

export const OsPhoneIcon = (p: OsIconProps) => <Icon icon={PHONE} aria-hidden {...p} />;
export const OsChatIcon = (p: OsIconProps) => <Icon icon={CHAT} aria-hidden {...p} />;
export const OsSettingsIcon = (p: OsIconProps) => <Icon icon={SETTINGS} aria-hidden {...p} />;
export const OsTerminalIcon = (p: OsIconProps) => <Icon icon={TERMINAL} aria-hidden {...p} />;
export const OsAirplaneIcon = (p: OsIconProps) => <Icon icon={AIRPLANE} aria-hidden {...p} />;
export const OsBrightnessIcon = (p: OsIconProps) => <Icon icon={BRIGHTNESS} aria-hidden {...p} />;
export const OsFlashlightIcon = (p: OsIconProps) => <Icon icon={FLASHLIGHT} aria-hidden {...p} />;
export const OsVolumeIcon = (p: OsIconProps) => <Icon icon={VOLUME} aria-hidden {...p} />;
export const OsVolumeOffIcon = (p: OsIconProps) => <Icon icon={VOLUME_OFF} aria-hidden {...p} />;
export const OsBackIcon = (p: OsIconProps) => <Icon icon={BACK} aria-hidden {...p} />;
export const OsChevronLeftIcon = (p: OsIconProps) => <Icon icon={CHEVRON_LEFT} aria-hidden {...p} />;
export const OsChevronRightIcon = (p: OsIconProps) => <Icon icon={CHEVRON_RIGHT} aria-hidden {...p} />;
export const OsHomeIcon = (p: OsIconProps) => <Icon icon={HOME} aria-hidden {...p} />;
export const OsRecentsIcon = (p: OsIconProps) => <Icon icon={RECENTS} aria-hidden {...p} />;
export const OsLockIcon = (p: OsIconProps) => <Icon icon={LOCK} aria-hidden {...p} />;
export const OsUnlockIcon = (p: OsIconProps) => <Icon icon={UNLOCK} aria-hidden {...p} />;
export const OsCheckIcon = (p: OsIconProps) => <Icon icon={CHECK} aria-hidden {...p} />;
export const OsCancelIcon = (p: OsIconProps) => <Icon icon={CANCEL} aria-hidden {...p} />;
export const OsDeleteIcon = (p: OsIconProps) => <Icon icon={DELETE} aria-hidden {...p} />;
export const OsSendIcon = (p: OsIconProps) => <Icon icon={SEND} aria-hidden {...p} />;
export const OsRefreshIcon = (p: OsIconProps) => <Icon icon={REFRESH} aria-hidden {...p} />;
export const OsCellPhoneIcon = (p: OsIconProps) => <Icon icon={CELL_PHONE} aria-hidden {...p} />;
export const OsInfoIcon = (p: OsIconProps) => <Icon icon={INFO} aria-hidden {...p} />;
export const OsHistoryIcon = (p: OsIconProps) => <Icon icon={HISTORY} aria-hidden {...p} />;
export const OsDialpadIcon = (p: OsIconProps) => <Icon icon={DIALPAD} aria-hidden {...p} />;
export const OsPlugIcon = (p: OsIconProps) => <Icon icon={PLUG} aria-hidden {...p} />;
export const OsTowerIcon = (p: OsIconProps) => <Icon icon={TOWER} aria-hidden {...p} />;
export const OsWarningIcon = (p: OsIconProps) => <Icon icon={WARNING} aria-hidden {...p} />;

/** Accurate 4-bar cellular meter bound directly to AT+CSQ RSSI bars (0..4) */
export function SignalBarsSvg({ bars, className = 'w-3.5 h-3.5' }: { bars: number; className?: string }) {
  return (
    <svg viewBox="0 0 16 14" fill="none" className={className} aria-hidden>
      {[0, 1, 2, 3].map((i) => {
        const h = 3 + i * 3;
        const active = i < bars;
        return (
          <rect
            key={i}
            x={1 + i * 4}
            y={13 - h}
            width={2.5}
            height={h}
            rx={0.5}
            fill="currentColor"
            opacity={active ? 1 : 0.25}
          />
        );
      })}
      {bars === 0 && (
        <path d="M1 12L15 2" stroke="#ef4444" strokeWidth="1.6" strokeLinecap="round" />
      )}
    </svg>
  );
}

/** Accurate Wi-Fi indicator bound to WifiDevice state (off / idle / offline / connected) */
export function WifiArcsSvg({
  powered,
  linkUp,
  connected,
  className = 'w-3.5 h-3.5',
}: {
  powered: boolean;
  linkUp: boolean;
  connected: boolean;
  className?: string;
}) {
  const opacity = !powered ? 0.28 : linkUp ? 1 : connected ? 0.65 : 0.45;
  return (
    <svg viewBox="0 0 16 14" fill="none" className={className} aria-hidden style={{ opacity }}>
      <path d="M1.5 4.8C5 1.5 11 1.5 14.5 4.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M4 7.7C6.2 5.7 9.8 5.7 12 7.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="8" cy="11" r="1.4" fill="currentColor" />
      {!powered && <path d="M2 12L14 2" stroke="#999999" strokeWidth="1.4" strokeLinecap="round" />}
      {powered && connected && !linkUp && (
        <path d="M12.5 8.5V12.5" stroke="#f59e0b" strokeWidth="1.6" strokeLinecap="round" />
      )}
    </svg>
  );
}
