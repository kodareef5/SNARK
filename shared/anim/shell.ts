// The Carbonemys uses its creature mode for the owner's order and its layer clock for the transition.
import { ANIM_ACTION_SHIFT, CUE_OUT, CUE_TORPOR, LAYER_SHELL } from "./pose.ts";

export const SHELL_SPECIES = "core:carbonemys";
export const SHELL_TICKS = 84;
export { LAYER_SHELL };
export const SHELL_MODE = 1;
export const SHELL_ACTION = SHELL_MODE << 4;

export function shellChanging(cue: number): boolean {
  return ((cue >>> 12) & 3) === LAYER_SHELL;
}

export function shellBusy(species: string | undefined, mode: number, cue: number): boolean {
  return species === SHELL_SPECIES && (mode === SHELL_MODE || shellChanging(cue));
}

export function shellFrame(closed: boolean, changing: boolean, start: number, tick: number): number {
  if (!changing) return closed ? SHELL_TICKS : 0;
  const whole = Math.floor(tick);
  const since = (whole - start) & 255;
  const elapsed = since > 250 ? 0 : Math.min(SHELL_TICKS, since + tick - whole);
  return closed ? elapsed : SHELL_TICKS - elapsed;
}

/** Closure of the native retraction, from the replicated pose at this tick. */
export function shellClosure(anim: number, cue: number, tick: number): number {
  const asleep = !!(cue & CUE_OUT), tucked = !!(anim & (SHELL_ACTION << ANIM_ACTION_SHIFT));
  const torpor = ((cue >>> 1) & 7) === CUE_TORPOR;
  if (asleep || (torpor && !tucked && !shellChanging(cue))) return shellFrame(asleep, torpor, (cue >>> 4) & 255, tick) / SHELL_TICKS;
  return shellFrame(tucked, shellChanging(cue), (cue >>> 14) & 255, tick) / SHELL_TICKS;
}
