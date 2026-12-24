/**
 * Official Microsoft Windows 10 Fluent UI MDL2 System Icons (MIT License).
 * Exact unmodified 2048x2048 icon geometry sourced from `@iconify-json/fluent-mdl2`
 * and rendered locally via `@iconify/react` with zero external CDN requests.
 */

import { Icon, type IconifyIcon } from '@iconify/react';
import type { ComponentProps } from 'react';

export type Win10IconProps = Omit<ComponentProps<typeof Icon>, 'icon'>;

const makeMdl2Icon = (body: string): IconifyIcon => ({
  body,
  width: 2048,
  height: 2048,
});

// fluent-mdl2:power-button
const POWER_ICON = makeMdl2Icon(
  '<path fill="currentColor" d="M1088 1024H960V0h128zm212-724q138 44 252 128t196 197t127 248t45 279q0 124-32 238t-90 214t-140 181t-181 140t-214 91t-239 32t-238-32t-214-90t-181-140t-140-181t-91-214t-32-239q0-144 45-279t126-248t196-197t253-128l40 121q-119 39-217 111T403 700T295 911t-39 241q0 106 27 204t78 183t120 156t155 120t184 77t204 28t204-27t183-78t156-120t120-155t77-184t28-204q0-125-38-240t-109-212t-168-168t-217-111z"/>'
);

// fluent-mdl2:pause
const PAUSE_ICON = makeMdl2Icon(
  '<path fill="currentColor" d="M640 256h128v1536H640zm768 0v1536h-128V256z"/>'
);

// fluent-mdl2:play
const PLAY_ICON = makeMdl2Icon(
  '<path fill="currentColor" d="M1792 1024L512 1920V128zM640 1674l929-650l-929-650z"/>'
);

// fluent-mdl2:refresh
const RESET_ICON = makeMdl2Icon(
  '<path fill="currentColor" d="M1297 38q166 45 304 140t237 226t155 289t55 331q0 141-36 272t-103 245t-160 207t-208 160t-245 103t-272 37q-141 0-272-36t-245-103t-207-160t-160-208t-103-244t-37-273q0-140 37-272t105-248t167-212t221-164H256V0h512v512H640V215q-117 56-211 140T267 545T164 773t-36 251q0 123 32 237t90 214t141 182t181 140t214 91t238 32q123 0 237-32t214-90t182-141t140-181t91-214t32-238q0-150-48-289t-136-253t-207-197t-266-124z"/>'
);

// fluent-mdl2:command-prompt
const CONSOLE_ICON = makeMdl2Icon(
  '<path fill="currentColor" d="M2048 128v1664H0V128zM128 256v128h1792V256zm1792 1408V512H128v1152zm-528-896l257 640h-91l-257-640zm-656 76q-53 0-96 16t-74 48t-48 78t-17 106q0 55 15 100t45 76t73 49t98 17q35 0 69-7t58-18l16 62q-22 11-63 19t-96 9q-63 0-117-20t-95-58t-62-95t-23-131q0-70 23-128t64-100t99-65t128-23q57 0 92 9t51 18l-19 63q-22-11-52-18t-69-7m288 52h128v128h-128zm0 256h128v128h-128z"/>'
);

// fluent-mdl2:copy
const COPY_ICON = makeMdl2Icon(
  '<path fill="currentColor" d="M1920 805v1243H640v-384H128V0h859l384 384h128zm-384-37h165l-165-165zM640 384h549L933 128H256v1408h384zm1152 512h-384V512H768v1408h1024z"/>'
);

// fluent-mdl2:delete
const TRASH_ICON = makeMdl2Icon(
  '<path fill="currentColor" d="M1792 384h-128v1472q0 40-15 75t-41 61t-61 41t-75 15H448q-40 0-75-15t-61-41t-41-61t-15-75V384H128V256h512V128q0-27 10-50t27-40t41-28t50-10h384q27 0 50 10t40 27t28 41t10 50v128h512zM768 256h384V128H768zm768 128H384v1472q0 26 19 45t45 19h1024q26 0 45-19t19-45zM768 1664H640V640h128zm256 0H896V640h128zm256 0h-128V640h128z"/>'
);

// fluent-mdl2:send
const SEND_ICON = makeMdl2Icon(
  '<path fill="currentColor" d="M1997 960L18 1843l220-883L18 77zM206 301l149 598h1190zm147 726l-147 592l1327-592z"/>'
);

// fluent-mdl2:chrome-close
const CLOSE_ICON = makeMdl2Icon(
  '<path fill="currentColor" d="m1169 1024l879 879l-145 145l-879-879l-879 879L0 1903l879-879L0 145L145 0l879 879L1903 0l145 145z"/>'
);

export function Win10PowerIcon(props: Win10IconProps) {
  return <Icon icon={POWER_ICON} aria-hidden {...props} />;
}

export function Win10PauseIcon(props: Win10IconProps) {
  return <Icon icon={PAUSE_ICON} aria-hidden {...props} />;
}

export function Win10PlayIcon(props: Win10IconProps) {
  return <Icon icon={PLAY_ICON} aria-hidden {...props} />;
}

export function Win10ResetIcon(props: Win10IconProps) {
  return <Icon icon={RESET_ICON} aria-hidden {...props} />;
}

export function Win10ConsoleIcon(props: Win10IconProps) {
  return <Icon icon={CONSOLE_ICON} aria-hidden {...props} />;
}

export function Win10CopyIcon(props: Win10IconProps) {
  return <Icon icon={COPY_ICON} aria-hidden {...props} />;
}

export function Win10TrashIcon(props: Win10IconProps) {
  return <Icon icon={TRASH_ICON} aria-hidden {...props} />;
}

export function Win10SendIcon(props: Win10IconProps) {
  return <Icon icon={SEND_ICON} aria-hidden {...props} />;
}

export function Win10CloseIcon(props: Win10IconProps) {
  return <Icon icon={CLOSE_ICON} aria-hidden {...props} />;
}
