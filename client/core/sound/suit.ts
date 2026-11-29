// What the flight suit is heard by (planning/workstreams/suit-flight.md): its thrust and its boost as loops on the body that
// flies, a burst as an up-burst or a punch's lunge leaves, a rising whine as a punch winds, and the air at the ear as the
// own body flies fast. Every other survivor is heard from its pose word alone, the own body from its prediction.

import { AnimState } from "../../../shared/anim/pose.ts";
import { JET_BOOST, JET_CUIRASS, JET_FIST, JET_UP, MODE_SWIM } from "../../../shared/sim/character.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import type { RemoteSample } from "../session.ts";
import type { Hear } from "./bodies.ts";

const K = {
  thrust: cueKey("suit/thrust"),
  boost: cueKey("suit/boost"),
  burst: cueKey("suit/burst"),
  charge: cueKey("suit/charge"),
  air: cueKey("suit/air"),
};
/** The air's cue, which is the world's, not the survivor's. */
export const SUIT_AIR = K.air;

/** The first of the loops' numbers that are the suit's: three a body, by its entity, and the own body's below them. */
export const SUIT_LOOPS = 600000;
const OWN = SUIT_LOOPS - 4;
/** Metres a second from which the air is heard at the ear, and at which it is at its loudest. */
export const AIR_FROM = 8;
export const AIR_LOUD = 24;
/** Ticks a punch's whine rises over to its full: the default charge (shared/sim/suit-params.ts punchCharge). */
const CHARGE_TICKS = 15;
/** Metres over the feet a body's jets are heard from: its back. */
const BACK = 1.1;
/** Metres a body's jets are heard to at most, whatever their sound says. */
const REACH = 120;

export type SuitLoop = (id: number, key: number, x: number, y: number, z: number, level: number, on: boolean, flat: boolean) => void;

/** The parts of the own predicted body heard here: shared/sim/character.ts Body has them. */
export interface SuitBody {
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
  mode: number;
  seat: number;
  jetGear: number;
  jetThrust: number;
  jetCharge: number;
  /** An open glider has its own air (world.ts). */
  glide: number;
}

export class SuitSounds {
  private readonly st = new AnimState();
  /** The jet mode each body was last heard in, so a burst is heard once as it begins. */
  private readonly modes = new Map<number, number>();
  private readonly seen = new Map<number, number>();
  private ownMode = 0;
  private frame = 0;

  /**
   * One frame heard from (ex, ey, ez): the survivors of `remote` but `ownId`, and `self` at the ear, or null. `tick` is the
   * clock the poses are read at; `survivor` the survivor species' owner number.
   */
  update(remote: RemoteSample, ex: number, ey: number, ez: number, ownId: number, self: SuitBody | null, tick: number, survivor: number, isSurvivor: (kind: number) => boolean, hear: Hear, loop: SuitLoop): void {
    const frame = ++this.frame, st = this.st;
    for (let i = 0; i < remote.count; i++) {
      const id = remote.id[i]!;
      if (id === ownId || !isSurvivor(remote.kind[i]!) || remote.seat[i] !== 0) continue;
      const x = remote.x[i]!, y = remote.y[i]!, z = remote.z[i]!;
      if (Math.hypot(x - ex, y - ey, z - ez) > REACH) continue;
      st.unpack(remote.anim[i]!, remote.cue[i]!);
      const mode = st.jet && !st.grounded ? st.jetMode : 0;
      this.body(SUIT_LOOPS + id * 3, mode, st.wind && !st.grounded ? (Math.floor(tick) - st.actionStart) & 255 : -1, this.modes.get(id) ?? mode, id, x, y, z, false, survivor, hear, loop);
      this.modes.set(id, mode);
      this.seen.set(id, frame);
    }
    for (const [id, at] of this.seen) if (at !== frame) { this.seen.delete(id); this.modes.delete(id); }
    const suited = self !== null && (self.jetGear & JET_CUIRASS) !== 0 && !self.seat && !self.grounded && self.mode !== MODE_SWIM && self.glide === 0;
    const mode = suited ? self!.jetThrust : 0;
    this.body(OWN, mode, suited && self!.jetCharge > 0 ? self!.jetCharge - 1 : -1, this.ownMode, -1, 0, 0, 0, true, survivor, hear, loop);
    this.ownMode = mode;
    const speed = suited ? Math.hypot(self!.vx, self!.vy, self!.vz) : 0;
    loop(OWN + 3, K.air, 0, 0, 0, Math.min(1, 0.2 + (0.8 * (speed - AIR_FROM)) / (AIR_LOUD - AIR_FROM)), suited && speed > AIR_FROM, true);
  }

  /** One body's suit, in jet `mode`, winding a punch `wound` ticks (-1 for none), and in `was` the frame before. */
  private body(at: number, mode: number, wound: number, was: number, entity: number, x: number, y: number, z: number, flat: boolean, survivor: number, hear: Hear, loop: SuitLoop): void {
    const held = mode !== 0 && mode < JET_UP, lift = flat ? 0 : BACK;
    loop(at, K.thrust, x, y + lift, z, 0.7, held && mode !== JET_BOOST, flat);
    loop(at + 1, K.boost, x, y + lift, z, 1, mode === JET_BOOST, flat);
    loop(at + 2, K.charge, x, y + lift, z, 0.25 + 0.75 * Math.min(1, wound / CHARGE_TICKS), wound >= 0, flat);
    if ((mode === JET_UP || mode === JET_FIST) && mode !== was) hear(survivor, K.burst, entity, x, y, z, lift, 1, flat);
  }
}
