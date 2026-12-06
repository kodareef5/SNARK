// Ticks and metres in first-person tool space.

import { actElapsed, smooth, type AnimState } from "../../../shared/anim/pose.ts";
import { ACT_SWING, FISTS, HOLD_TOOL } from "../../../shared/sim/weapon.ts";

export type StrikeMaterial = "wood" | "stone" | "plant" | "flesh";

export interface StrikeContact {
  strikeAt: number;
  strikeDistance: number;
  strikeMaterial: StrikeMaterial | null;
}

const BITE = FISTS.strikeTick;
const REACTIONS = {
  wood: { hold: 2, release: 2 },
  stone: { hold: .75, release: 1.25 },
  plant: { hold: 0, release: 0 },
  flesh: { hold: 1, release: 2 },
};

/** A contact belongs to the swing whose predicted strike tick produced it. */
export function hasContact(st: AnimState, tick: number, hit?: StrikeContact): hit is StrikeContact {
  return !!hit?.strikeMaterial && (st.action & 7) === ACT_SWING &&
    tick >= hit.strikeAt && Math.abs(tick - actElapsed(st, tick) + BITE - hit.strikeAt) < .01;
}

export function caughtStrikeTick(tick: number, hit: StrikeContact): number {
  const { hold, release } = REACTIONS[hit.strikeMaterial!];
  const age = tick - hit.strikeAt;
  if (age <= 0 || age >= hold + release) return tick;
  return tick - Math.min(age, hold) * (1 - smooth((age - hold) / release));
}

/** Radians the cutting edge rises as the pick recoils off hard stone. */
export function strikeBounce(tick: number, hit: StrikeContact): number {
  if (hit.strikeMaterial !== "stone") return 0;
  const age = tick - hit.strikeAt - REACTIONS.stone.hold;
  return age <= 0 || age >= 2 ? 0 : Math.sin(Math.PI * age / 2) * (7 * Math.PI / 180);
}

/** The eye leans into a tool swing by five centimetres. */
export function strikeLunge(st: AnimState, tick: number): number {
  if ((st.action & 7) !== ACT_SWING || st.action >>> 3 !== HOLD_TOOL) return 0;
  const age = actElapsed(st, tick);
  return .05 * smooth((age - 2.6) / (BITE - 2.6)) * smooth((8.2 - age) / (8.2 - BITE));
}
