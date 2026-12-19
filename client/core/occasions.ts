// What creatures do that others see, read from what a client already has of them: the cue word and pose state their
// snapshots carry (shared/anim/pose.ts), the deaths it saw (ragdoll.ts), the shots it flew (shots.ts) and the gait each
// is drawn with. Nothing is sent for it and nothing here touches the simulation. Small details answer these
// (client/core/details/); sound may answer them too. A body is followed from when it is first seen, and what it was
// doing then is no occasion. A splash is not read here: it is a plunge found by water-hits.ts, which details.ts answers.

import { CreatureAnim, advanceCreature, creatureFootfalls, creatureFootfallDomain, FOOTFALL_NONE, type FootfallGait, idleOf } from "../../shared/anim/creature.ts";
import { Gait } from "../../shared/anim/gait.ts";
import { groundSpeedScale } from "../../shared/anim/ground-conform.ts";
import { socketDips } from "../../shared/anim/moments.ts";
import { AnimState, CUE_DEAD, CUE_LAND, CUE_NONE, CUE_TAKEOFF, CUE_TORPOR, LAYER_FLINCH, SPEED_STEP, bodySeed } from "../../shared/anim/pose.ts";
import type { Occasion } from "../../shared/pack/details.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { MODE_FLYER, MODE_SWIM } from "../../shared/sim/character.ts";
import { youngScale } from "../../shared/sim/breeding.ts";
import { ACT_NONE } from "../../shared/sim/weapon.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { Corpse } from "./ragdoll-load.ts";
import type { RemoteSample } from "./session.ts";

/** A body leaving a survivor's arms in the air at this speed or more is thrown, not put down. Metres a second. */
const THROWN_SPEED = 2.4;
/** A striker is this near a struck body, and began its blow at most this many ticks before the flinch. */
const STRIKE_REACH = 4;
const STRIKE_TICKS = 12;
/** A shot is the blow when it ended this near the body's middle, this many milliseconds before the flinch was seen. */
const SHOT_NEAR = 1.2;
const SHOT_MS = 700;
/** Steps and pecks are followed within these metres of the eye. */
const STEP_REACH = 15;
const PECK_REACH = 12;
/** A remote body flag: a prop, which does nothing. */
const PROP = 8;

export interface Happening {
  occasion: Occasion;
  id: number;
  kind: number;
  /** The tick it happened at, whole or not. */
  tick: number;
  /** Where the body was when it was seen to happen, in the world, its yaw in radians and its size. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  size: number;
  /** Its pose words as they were, and whether it stood on something. */
  anim: number;
  cue: number;
  grounded: boolean;
  /** Its six colour regions, 0 for the species' own. */
  colours: Uint8Array;
  /** For `struck`: where the blow came from, a point in the world, NaN where nobody was seen to strike it. */
  fromX: number;
  fromY: number;
  fromZ: number;
  /** For `step`, the bone of the foot that came down; -1 for any other. */
  foot: number;
  /** For `death`, the body as it falls. */
  corpse: Corpse | null;
}

/** A shot's end as shots.ts saw it: where its last piece began, which way it went, and when, in milliseconds. */
export interface ShotEnd {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  at: number;
}

/** The viewer, who may be the striker. */
export interface Viewer {
  x: number;
  y: number;
  z: number;
  readonly state: AnimState;
}

class Seen {
  frame = 0;
  kind = 0;
  anim = 0;
  cue = 0;
  /** The turn of its idle it stood in, -1 while it was not standing. */
  slot = -1;
  readonly gait = new Gait();
  stepPhase = 0;
  stepTick = Number.NaN;
  stepDomain = FOOTFALL_NONE;
}

/** Only a gait actually used to draw this body at this tick, or null when it was not posed. */
export type DrawnGait = (id: number, kind: number, tick: number) => FootfallGait | null;

export class Occasions {
  /** What happened since the last update. Read it before the next. */
  readonly happened: Happening[] = [];
  private readonly bodies = new Map<number, Seen>();
  private readonly corpses = new WeakSet<Corpse>();
  private readonly st = new AnimState();
  private readonly was = new AnimState();
  private readonly other = new AnimState();
  private frame = 0;
  /** By kind, the occasions anything answers, a bit each in OCCASIONS's order; 0 leaves the kind alone. */
  private readonly listens: Uint16Array;
  private readonly anims: (CreatureAnim | null)[];
  /** By kind and idle variant (CreatureAnim.idles), the seconds into it its beak meets the ground. */
  private readonly pecks: (readonly (readonly number[])[] | null)[];
  private readonly bit: (o: Occasion) => number;
  private readonly birth: Float32Array | null;
  private readonly drawnGait: DrawnGait | null;
  private readonly footfalls = new Float64Array(16);

  /** `bit` gives an occasion's bit in `listens`. */
  constructor(anims: readonly (CreatureAnim | null)[], listens: Uint16Array, bit: (o: Occasion) => number, birth: Float32Array | null = null, drawnGait: DrawnGait | null = null) {
    this.anims = [...anims];
    this.listens = listens;
    this.bit = bit;
    this.birth = birth;
    this.drawnGait = drawnGait;
    this.pecks = anims.map((a, kind) => this.pecksOf(a, kind));
  }

  private pecksOf(a: CreatureAnim | null, kind: number): (readonly number[])[] | null {
    return a && (this.listens[kind]! & this.bit("peck")) !== 0 ? a.idles.map((clip) => (/\/idle_peck$/.test(clip.id) ? socketDips(a.rig, clip, "beak_tip") : [])) : null;
  }

  /** A kind whose skeleton's clips have come plays `anim` from now: each body of it is followed afresh, as one first seen. */
  renew(kind: number, anim: CreatureAnim): void {
    this.anims[kind] = anim;
    this.pecks[kind] = this.pecksOf(anim, kind);
    for (const [id, b] of this.bodies) if (b.kind === kind) this.bodies.delete(id);
  }

  /**
   * Reads what the bodies of `remote` did since the last update, and the deaths among `corpses`, seen from (ex, ey, ez).
   * `shots` are the ends of shots lately flown and `viewer` the viewer's own body, either of which may have struck one.
   */
  update(remote: RemoteSample, corpses: readonly Corpse[], shots: readonly ShotEnd[], viewer: Viewer | null, ex: number, ey: number, ez: number, nowMs: number, world?: CollisionWorld): void {
    const out = this.happened;
    out.length = 0;
    const frame = ++this.frame;
    const st = this.st;
    const was = this.was;
    const tick = remote.tick;
    for (let i = 0; i < remote.count; i++) {
      const kind = remote.kind[i]!;
      const listens = this.listens[kind] ?? 0;
      if (listens === 0 || (remote.flags[i]! & PROP) !== 0 || (remote.cue[i]! & CUE_DEAD) !== 0) continue;
      const id = remote.id[i]!;
      let b = this.bodies.get(id);
      const first = !b;
      if (!b) this.bodies.set(id, (b = new Seen()));
      b.frame = frame;
      b.kind = kind;
      st.unpack(remote.anim[i]!, remote.cue[i]!);
      st.seed = bodySeed(id);
      if (!first) {
        was.unpack(b.anim, b.cue);
        const cueChanged = (remote.cue[i]! & 0xffe) !== (b.cue & 0xffe);
        const landed = cueChanged && st.cue === CUE_LAND;
        if (landed) this.happen("land", started(tick, st.cueStart), remote, i);
        else if (cueChanged && st.cue === CUE_TAKEOFF && st.mode === MODE_FLYER) this.happen("take_off", started(tick, st.cueStart), remote, i);
        // Knocked out off the ground, it goes down where it lands.
        else if (cueChanged && st.cue === CUE_TORPOR && !(st.out && !st.grounded && st.mode !== MODE_SWIM)) this.happen(st.out ? "down" : "up", started(tick, st.cueStart), remote, i);
        // One knocked out has a landing cue only where its kind falls limp on a clip, so its landing is read from its state.
        if (!landed && st.out && st.grounded && !was.grounded && was.out) this.happen("land", tick, remote, i);
        if (((remote.cue[i]! >>> 12) & 0x3ff) !== ((b.cue >>> 12) & 0x3ff) && st.layer === LAYER_FLINCH) {
          const h = this.happen("struck", started(tick, st.layerStart), remote, i);
          if (h) this.striker(h, remote, i, shots, viewer, nowMs);
        }
        if (was.held && !st.held && !st.grounded && st.speed * SPEED_STEP >= THROWN_SPEED) this.happen("thrown", tick, remote, i);
      }
      b.anim = remote.anim[i]!;
      b.cue = remote.cue[i]!;
      const anim = this.anims[kind];
      if (!anim) continue;
      const d = Math.hypot(remote.x[i]! - ex, remote.y[i]! - ey, remote.z[i]! - ez);
      if ((listens & this.bit("peck")) !== 0) this.peck(kind, anim, b, st, tick, first || d > PECK_REACH, remote, i);
      if ((listens & this.bit("step")) !== 0 && d < STEP_REACH) this.step(anim, b, st, tick, remote, i, world);
    }
    for (const id of this.bodies.keys()) if (this.bodies.get(id)!.frame !== frame) this.bodies.delete(id);
    for (const c of corpses) {
      if (this.corpses.has(c)) continue;
      // One that died in its own flight is met where it comes down, as it lands.
      if (c.air && c.falling) continue;
      this.corpses.add(c);
      const occasion = c.air ? "land" : "death";
      if (!c.watched || c.lying || (this.listens[c.kind]! & this.bit(occasion)) === 0) continue;
      out.push({ occasion, id: c.id, kind: c.kind, tick: c.air ? Math.max(c.landed, c.born) : c.born, x: c.x, y: c.y, z: c.z, yaw: c.yaw, size: c.size, anim: 0, cue: 0, grounded: true, colours: c.colors.slice(), fromX: NaN, fromY: NaN, fromZ: NaN, foot: -1, corpse: c });
    }
  }

  /** Who struck the body at `i`: the nearest body or the viewer whose blow began just before, else a shot that ended at it. */
  private striker(h: Happening, remote: RemoteSample, i: number, shots: readonly ShotEnd[], viewer: Viewer | null, nowMs: number): void {
    const o = this.other;
    const [x, y, z] = [remote.x[i]!, remote.y[i]!, remote.z[i]!];
    const flinch = Math.floor(h.tick) & 255;
    let best = STRIKE_REACH;
    const consider = (sx: number, sy: number, sz: number, act: number, start: number, slack: number): void => {
      if (act === ACT_NONE || ((flinch - start) & 255) > STRIKE_TICKS + slack) return;
      const d = Math.hypot(sx - x, sz - z);
      if (d >= best) return;
      best = d;
      [h.fromX, h.fromY, h.fromZ] = [sx, sy + 1, sz];
    };
    for (let k = 0; k < remote.count; k++) {
      if (k === i) continue;
      o.unpack(remote.anim[k]!, remote.cue[k]!);
      consider(remote.x[k]!, remote.y[k]!, remote.z[k]!, o.action & 7, o.actionStart, 0);
    }
    // The viewer's own blow is on its own clock, ahead of the bodies it sees.
    if (viewer) consider(viewer.x, viewer.y, viewer.z, viewer.state.action & 7, viewer.state.actionStart, 8);
    if (h.fromX === h.fromX) return;
    for (const s of shots) {
      if (nowMs - s.at > SHOT_MS) continue;
      // The nearest the shot came to the body's middle.
      const [cx, cy, cz] = [x - s.x, y + 0.4 - s.y, z - s.z];
      const along = Math.max(0, cx * s.dx + cy * s.dy + cz * s.dz);
      if (Math.hypot(cx - s.dx * along, cy - s.dy * along, cz - s.dz * along) > SHOT_NEAR) continue;
      [h.fromX, h.fromY, h.fromZ] = [s.x, s.y, s.z];
      return;
    }
  }

  /** Records that `occasion` happened at `at` to body `i`, as `this.st` has it, if its kind answers it. */
  private happen(occasion: Occasion, at: number, remote: RemoteSample, i: number): Happening | null {
    const kind = remote.kind[i]!;
    if (((this.listens[kind] ?? 0) & this.bit(occasion)) === 0) return null;
    const h: Happening = {
      occasion, id: remote.id[i]!, kind, tick: at, x: remote.x[i]!, y: remote.y[i]!, z: remote.z[i]!, yaw: remote.yaw[i]!, size: this.sizeOf(remote, i), anim: remote.anim[i]!, cue: remote.cue[i]!,
      grounded: this.st.grounded, colours: remote.colors.slice(i * 6, i * 6 + 6), fromX: NaN, fromY: NaN, fromZ: NaN, foot: -1, corpse: null,
    };
    this.happened.push(h);
    return h;
  }

  /** At each turn of its idle that it stands through, the idle chosen may be a peck at the ground. */
  private peck(kind: number, a: CreatureAnim, b: Seen, st: AnimState, tick: number, quiet: boolean, remote: RemoteSample, i: number): void {
    const standing = st.speed === 0 && st.grounded && !st.out && !st.held && st.mode !== MODE_SWIM && (st.action & 7) === ACT_NONE && st.cue === CUE_NONE;
    if (!standing || a.idles.length === 0) {
      b.slot = -1;
      return;
    }
    const t = Math.floor(tick) + st.seed;
    const slot = Math.floor(t / a.slot);
    if (slot !== b.slot && b.slot >= 0 && !quiet) {
      const which = idleOf(a, st.seed, t);
      const dips = which >= 0 ? (this.pecks[kind]?.[which] ?? []) : [];
      // The turn began at slot * a.slot in its own clock, which is the tick plus its seed.
      for (const s of dips) this.happen("peck", slot * a.slot - st.seed + s * TICK_RATE, remote, i);
    }
    b.slot = slot;
  }

  /** The visible creature scale, also used by its distance-driven gait. */
  private sizeOf(remote: RemoteSample, i: number): number {
    return this.birth && remote.grown[i] !== 0 ? youngScale(this.birth[remote.kind[i]!]!, remote.span[i]!, remote.grown[i]!, remote.tick) : 1;
  }

  private step(a: CreatureAnim, b: Seen, st: AnimState, tick: number, remote: RemoteSample, i: number, world?: CollisionWorld): void {
    const drawn = this.drawnGait?.(remote.id[i]!, remote.kind[i]!, tick), g = drawn ?? b.gait;
    const before = b.stepPhase, gap = tick - b.stepTick, previousDomain = b.stepDomain;
    if (!drawn) {
      const size = this.sizeOf(remote, i);
      const metric = groundSpeedScale(a.rig, st, world, remote.x[i]!, remote.y[i]!, remote.z[i]!, remote.yaw[i]!, size, a.turns);
      advanceCreature(a, b.gait, st, tick, remote.x[i]!, remote.z[i]!, remote.yaw[i]!, size, metric, remote.y[i]!);
    }
    const domain = drawn ? drawn.domain : creatureFootfallDomain(a, st, tick);
    b.stepPhase = g.phase; b.stepTick = tick; b.stepDomain = domain;
    if (!(gap > 0 && gap <= 4) || domain === FOOTFALL_NONE || domain !== previousDomain || !(g.speed > 0) || a.rig.feet.length < 2) return;
    const moved = g.phase - before + (g.phase < before ? 1 : 0);
    if (moved <= 0 || moved >= 0.5) return;
    const count = creatureFootfalls(a, domain, g.speed, this.footfalls);
    if (count > 0) {
      for (let foot = 0; foot < count; foot++) {
        let distance = this.footfalls[foot * 2 + 1]! - before;
        if (distance <= 0) distance += 1;
        if (distance > moved + 1e-9) continue;
        const h = this.happen("step", tick, remote, i);
        if (h) h.foot = this.footfalls[foot * 2]!;
      }
      return;
    }
    if (g.speed < a.runAt) return;
    const second = before < 0.5 && before + moved >= 0.5;
    if (!second && before + moved < 1) return;
    const h = this.happen("step", tick, remote, i);
    if (h) h.foot = a.rig.feet[second ? 1 : 0]!;
  }
}

/** The whole tick a cue began at, from the low byte `start` of it and the tick now. */
function started(tick: number, start: number): number {
  const whole = Math.floor(tick);
  const s = ((whole & 255) - start) & 255;
  return whole - (s > 250 ? 0 : s);
}
