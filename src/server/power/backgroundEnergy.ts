import fs from 'node:fs';
import { godsEyeDataPath } from '../dataDirectory';

/** How much background work this computer can afford now (owner, 30 Nov 2026: the app drained the battery).
 *
 * Measured on the installed app: the local meaning model drew 3 to 4 W for minutes at a time on battery, and upkeep read
 * 20 MB/s from disk, all with the window hidden. Work the operator did not ask for now waits for a better moment:
 * - `normal`: plugged in (or a computer without a battery, or a server).
 * - `reduced`: on battery. News collection slows down; indexing and storage upkeep wait until the computer is plugged in.
 * - `paused`: the computer reports serious heat. Collection waits too.
 * Anything the operator starts (a search, Collect now, Index now) is not background work and ignores this.
 *
 * The desktop shell reports power and heat (desktop/main.cjs); without a report the answer is `normal`. */
export type BackgroundEnergy = 'normal' | 'reduced' | 'paused';
export interface DesktopPower { battery: boolean; thermal?: string; visible?: boolean }

let power: DesktopPower | undefined, saveOnBattery: boolean | undefined;
const listeners = new Set<() => void>();
const file = () => godsEyeDataPath('background-energy.json');

function accept(value: unknown) {
  if (!value || typeof value !== 'object') return;
  const next = value as Partial<DesktopPower>;
  if (typeof next.battery !== 'boolean') return;
  const before = backgroundEnergy();
  power = { battery: next.battery, ...(typeof next.thermal === 'string' ? { thermal: next.thermal } : {}), ...(typeof next.visible === 'boolean' ? { visible: next.visible } : {}) };
  if (backgroundEnergy() !== before) for (const listener of listeners) listener();
}
// desktop/backendBoot.cjs receives the shell's messages before this module loads, so the latest one is kept there.
accept((globalThis as { __godsEyePower?: unknown }).__godsEyePower);
(process as NodeJS.EventEmitter).on('gods-eye-power', accept);

function savesOnBattery() {
  if (saveOnBattery === undefined) {
    try { saveOnBattery = (JSON.parse(fs.readFileSync(file(), 'utf8')) as { saveOnBattery?: unknown }).saveOnBattery !== false; } catch { saveOnBattery = true; }
  }
  return saveOnBattery;
}

export function backgroundEnergy(): BackgroundEnergy {
  if (power?.thermal === 'serious' || power?.thermal === 'critical') return 'paused';
  return power?.battery && savesOnBattery() ? 'reduced' : 'normal';
}
/** Whether any of the app's windows can be seen; unknown counts as visible. */
export const windowVisible = () => power?.visible !== false;
/** Calls back when the answer changes (plugged in, unplugged, hot, cool). */
export function onBackgroundEnergy(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); }
export const backgroundEnergyStatus = () => ({ energy: backgroundEnergy(), battery: power ? power.battery : null, thermal: power?.thermal ?? null, saveOnBattery: savesOnBattery() });
export function setSaveOnBattery(value: boolean) {
  const before = backgroundEnergy();
  saveOnBattery = value;
  fs.writeFileSync(file(), JSON.stringify({ saveOnBattery: value }), { mode: 0o600 });
  if (backgroundEnergy() !== before) for (const listener of listeners) listener();
  return backgroundEnergyStatus();
}
/** For tests and the desktop boot: the same path the shell's message takes. */
export const reportDesktopPower = (value: DesktopPower | undefined) => { if (value) accept(value); else power = undefined; };
