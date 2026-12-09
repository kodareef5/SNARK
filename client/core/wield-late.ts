// A wielded blade's blows as they are seen, felt and heard (planning/workstreams/greatsword.md, "Second pass: energy"
// and "slices in play"): the arc along the blade (render/sword-arcs.ts), the glint that runs up it, the burst and the
// sparks where it lands, the mark and the dust where it bites the ground, the hit stop, the view's shake, kick and
// widening, and what the sounds are cued by. A cut chained in time shows and sounds more. It also owns the fade a
// wielder is drawn through where its pose jumps (render/wield-fade.ts). It comes with the heavy things' code
// (heavy-late.ts).
//
// Two things feed it. The frame part (`step`) reads the session: the rider's own blow as its client predicts it, and the
// blows the server says landed. The pass that draws the swords (render/passes/heavy.ts) tells it each sword drawn in a
// wielder's jaws (`drawn`), with the tick of the blow that body is drawn at, so the arc and the sounds go by what is
// drawn, for the rider's own mount and for any other.

import type { CreatureAnim } from "../../shared/anim/creature.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import type { Solved } from "../../shared/anim/skeleton.ts";
import type { WieldFacet } from "../../shared/content/creature-combat.ts";
import { handleIndex } from "../../shared/ids.ts";
import { TAU, detCos, detSin } from "../../shared/math/scalar.ts";
import { EVENT_CLASH, EVENT_HIT } from "../../shared/net/protocol.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { heldOf, type HeldLocal } from "../../shared/sim/heavy.ts";
import { wieldBits, wieldWord } from "../../shared/sim/wield.ts";
import type { AppFrame } from "./frame.ts";
import { HitStop } from "./render/hit-stop.ts";
import type { Frame } from "./render/pass.ts";
import type { Scene } from "./render/scene.ts";
import { SCAR_LONG, SwordArcs, arcLook } from "./render/sword-arcs.ts";
import { WieldFade } from "./render/wield-fade.ts";
import type { Impact } from "./session.ts";
import { WieldHearing, type WieldHeard, type WieldMoment, type WieldSwing } from "./sound/wield.ts";
import { EDGE, KILL_STOP, TIMED_NOT, WIDEN_MS, cutOf, pathAt, pathOf, ticksInto, timedOf, type Cut } from "./wield-cuts.ts";
import { WIELD } from "./wield-hooks.ts";

/** Metres from a blade's line within which the rider's client takes a body as struck. */
const MEETS = 0.7;
/** Metres from where a blade passes within which a blow told by the server is that blade's. */
const BLADES = 2.6;
/** Milliseconds a blow told is kept for its blade to be drawn reaching it, and the view's kick lasts. */
const WAITS_MS = 400, KICK_MS = 140;
/** The share of its time a blow's widening of the view comes in over. */
const WIDENS = 1 / 6;
/** Ticks a body told struck, and the body that struck it, shudder for one who watches; metres within which a watcher's view shakes. */
const SHUDDER = 2, SHAKES = 25;
/** Frames a body's blow is kept with no sword drawn in its jaws. */
const KEPT = 120;
/** Ticks a glint takes to run from the guard to the tip, and the ticks of the one a cut chained in time begins with. */
export const GLINT_RUN = 5;
export const GLINT_JOINED = 3;
const BLADE_EFFECTS = ["core:details/soul_sparks", "core:details/soul_flash", "core:details/soul_ring", "core:details/dust_ring"] as const;
const SPARKS = 0, FLASH = 1, RING = 2, DUST = 3;

type Blade = { readonly from: number; readonly to: number };

/** A body's blow as it was last drawn. */
class Swing {
  cut: Cut | null = null;
  /** The low byte of the tick its act began on, the tick of the blow it is drawn at, and the frame it was drawn on. */
  start = -1;
  tick = 0;
  frame = -1;
  own = false;
  slammed = false;
  /** How well it was chained (TIMED_), and how far up the blade its glint is, or -1 for none. */
  timed = 0;
  glint = -1;
  anim!: CreatureAnim;
  held!: HeldLocal;
  blade!: Blade;
  /** The sword as drawn in the world (heldIn), its wielder's place, x, y, z, yaw and size, and its hips as drawn: the place, then the turn. */
  readonly sword = new Float64Array(12);
  readonly place = new Float64Array(5);
  readonly root = new Float64Array(7);
  /** Metres from the eye. */
  far = 0;
}

/** A blade's blow the server told of, kept until its blade is drawn reaching it. */
interface Told {
  x: number;
  y: number;
  z: number;
  holder: number;
  victim: number;
  /** The tick of the blow its blade comes nearest on, and the unit way the blade goes there. */
  at: number;
  wx: number;
  wy: number;
  wz: number;
  until: number;
}

const st = new AnimState();
const both = new Float64Array(12);
const near = { far: 0, tick: 0, wx: 0, wy: 0, wz: 0 };

/** The nearest point (px, py, pz) comes to the line from `a` to `b` of `p`, three numbers each. */
function off(px: number, py: number, pz: number, p: Float64Array, a: number, b: number): number {
  const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!, l = ux * ux + uy * uy + uz * uz;
  const t = l > 1e-9 ? Math.max(0, Math.min(1, ((px - p[a]!) * ux + (py - p[a + 1]!) * uy + (pz - p[a + 2]!) * uz) / l)) : 0;
  return Math.hypot(p[a]! + ux * t - px, p[a + 1]! + uy * t - py, p[a + 2]! + uz * t - pz);
}

/** The nearest the line from `a` to `b` of `p` comes to the upright line at (x, z) from `low` to `high`. */
function apart(p: Float64Array, a: number, b: number, x: number, low: number, high: number, z: number): number {
  const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!, vy = high - low;
  const wx = p[a]! - x, wy = p[a + 1]! - low, wz = p[a + 2]! - z;
  const aa = ux * ux + uy * uy + uz * uz, bb = uy * vy, cc = vy * vy, dd = ux * wx + uy * wy + uz * wz, ee = vy * wy;
  const clamp = (t: number): number => Math.max(0, Math.min(1, t));
  let t = clamp(aa * cc - bb * bb > 1e-12 ? (bb * ee - cc * dd) / (aa * cc - bb * bb) : 0), k = cc > 1e-12 ? (bb * t + ee) / cc : 0;
  if (k < 0 || k > 1) {
    k = clamp(k);
    t = aa > 1e-12 ? clamp((bb * k - dd) / aa) : 0;
  }
  return Math.hypot(wx + ux * t, wy + uy * t - vy * k, wz + uz * t);
}

/** Puts the six numbers at `at` of `p`, a guard and a tip in a wielder's own space, in the world by its `place`. */
function placed(p: Float64Array, at: number, place: Float64Array): void {
  const c = detCos(place[3]!), s = detSin(place[3]!), size = place[4]!;
  for (let o = at; o < at + 6; o += 3) {
    const x = p[o]!, z = p[o + 2]!;
    p[o] = place[0]! + size * (c * x + s * z);
    p[o + 1] = place[1]! + size * p[o + 1]!;
    p[o + 2] = place[2]! + size * (c * z - s * x);
  }
}

export class WieldShow implements WieldHeard {
  readonly arcs = new SwordArcs();
  readonly stops = new HitStop();
  readonly fade = new WieldFade();
  readonly hearing = new WieldHearing(this);
  /** What the sounds hear from (WieldHeard): the blows drawn this frame, and the moments since they last looked. */
  readonly swings: WieldSwing[] = [];
  readonly moments: WieldMoment[] = [];
  /** For a test, counted since it was made: hit stops begun, blades that met the ground, and blows told that were a blade's. */
  readonly stats = { stops: 0, slams: 0, blows: 0 };

  private readonly bodies = new Map<number, Swing>();
  private readonly drawing: Swing[] = [];
  private readonly spare: WieldSwing[] = [];
  private readonly told: Told[] = [];
  private readonly taken = new WeakSet<object>();
  private readonly seen = new WeakSet<object>();
  private scene: Scene | null = null;
  private readonly effects = new Int32Array(BLADE_EFFECTS.length).fill(-1);
  private found: unknown = null;
  private frame = 0;
  private nowMs = 0;
  /** The rider's own blow: the tick it began on, and what it has done so far. */
  private ownStart = -1;
  private opened = false;
  private grounded = false;
  private struck = false;
  private struckAt = -Infinity;
  private kick = 0;
  private aside = 0;
  private kickAt = -Infinity;
  private widen = 0;
  private widenAt = -Infinity;

  /** Gives `scene` the arcs and the holds, and the other late files what they read of them (wield-hooks.ts). */
  attach(scene: Scene): void {
    this.scene = scene;
    scene.swordArcs = this.arcs;
    scene.characters.holdBack = this.stops.lag;
    scene.characters.fade = this.fade;
    WIELD.taken = this.taken;
    WIELD.hearing = this.hearing;
    WIELD.light = this.arcs.light;
  }

  /** The frame's part: before any body is posed, so a hold begun now is drawn now. */
  step(f: AppFrame): void {
    this.attach(f.scene);
    this.nowMs = f.nowMs;
    this.rider(f);
    this.landed(f);
    // The view: a kick up and aside as the blade lands, and wider for a moment as a blow all round is let go.
    const kicked = (f.nowMs - this.kickAt) / KICK_MS;
    if (f.settings.viewKick && kicked >= 0 && kicked < 1) {
      f.lookPitch += this.kick * (1 - kicked) * (1 - kicked);
      f.lookYaw += this.aside * (1 - kicked) * (1 - kicked);
    }
    const wide = (f.nowMs - this.widenAt) / WIDEN_MS;
    // In over the first sixth of its time, to all of it, and out over the rest.
    if (f.settings.viewShake && wide >= 0 && wide < 1) f.cam.fovY *= 1 + this.widen * (wide < WIDENS ? wide / WIDENS : ((1 - wide) / (1 - WIDENS)) ** 2);
  }

  /** The rider's own blow, as its client predicts it: what the view feels, and the hold as its blade meets a body. */
  private rider(f: AppFrame): void {
    const s = f.session, reg = f.reg, mount = s.driving, kind = s.bodyKind;
    const wield = mount >= 0 && s.mountHold === HOLD_WIELD ? reg.wield[kind] : null;
    const anim = wield ? f.scene.characters.creature(kind) : null;
    const held = anim && wield ? heldOf(anim, wield.def) : null, blade = wield ? reg.heavy[wield.item]?.blade : undefined;
    const cut = anim && wield && held && blade ? cutOf(anim, wield, s.own.act, wieldBits(s.own.creatureSide, s.own.creaturePower)) : null;
    if (!anim || !held || !blade || !cut) {
      this.ownStart = -1;
      return;
    }
    const start = s.simTick - s.own.actTicks, tick = s.tickClock - start;
    if (start !== this.ownStart) {
      this.ownStart = start;
      this.opened = this.grounded = this.struck = false;
    }
    const path = pathOf(anim, cut, held, blade), hit = cut.timing.hit ?? [0, 0], feel = cut.feel, shake = f.scene.fx?.blasts.shake;
    if (!this.opened && tick >= hit[0]) {
      this.opened = true;
      shake?.add(feel.shakeOpen, f.nowMs);
      if (feel.widen > 0) {
        this.widen = feel.widen;
        this.widenAt = f.nowMs;
      }
    }
    // The kick comes as the edge bites the ground, or for a cut through the air as it moves fastest: aside the way it goes.
    if (!this.grounded && tick >= (path.ground >= 0 ? path.ground : path.peak) && tick < hit[1] + 1) {
      this.grounded = true;
      if (path.ground >= 0) shake?.add(feel.shakeGround, f.nowMs);
      this.kick = feel.kick;
      this.aside = cut.side ? feel.aside : -feel.aside;
      this.kickAt = f.nowMs;
    }
    if (this.struck || !f.settings.viewKick || tick < hit[0] || tick >= hit[1] + 1) return;
    // The blade where the clip has it at this tick, by the place the mount is drawn at.
    pathAt(path, tick, both, 0);
    const place = both.subarray(6, 11);
    place[0] = f.bx;
    place[1] = f.by;
    place[2] = f.bz;
    place[3] = (s.own.yaw / 65536) * TAU;
    place[4] = 1;
    placed(both, 0, place);
    const victim = this.meets(f, mount);
    if (victim < 0) return;
    this.struck = true;
    this.struckAt = f.nowMs;
    this.stops.hold(mount, feel.stop, s.tickClock);
    this.stops.hold(victim, feel.stop, f.remote.tick);
    shake?.add(feel.shakeHit, f.nowMs);
    this.stats.stops++;
  }

  /** The body the blade in `both`, guard then tip in the world, meets: not `holder` nor what rides it. -1 for none. */
  private meets(f: AppFrame, holder: number): number {
    const r = f.remote, reg = f.reg;
    const mx = (both[0]! + both[3]!) / 2, mz = (both[2]! + both[5]!) / 2, reach = Math.hypot(both[3]! - both[0]!, both[5]! - both[2]!) / 2 + MEETS;
    for (let i = 0; i < r.count; i++) {
      const id = r.id[i]!, kind = r.kind[i]!, radius = reg.bodyRadius[kind]!, height = reg.bodyHeight[kind]!;
      if (id === holder || r.seat[i] === holder + 1 || !(radius > 0) || reg.defs[kind]?.type !== "species") continue;
      if (Math.hypot(r.x[i]! - mx, r.z[i]! - mz) > reach + radius) continue;
      r.pose(st, i);
      if (st.dead) continue;
      const y = r.y[i]!, low = y + Math.min(radius, height / 2), high = y + Math.max(height - radius, height / 2);
      if (apart(both, 0, 3, r.x[i]!, low, high, r.z[i]!) <= radius + MEETS) return id;
    }
    return -1;
  }

  /** The blows the server told of: those a blade's are kept for it, and thrown as it is drawn reaching them. */
  private landed(f: AppFrame): void {
    const s = f.session, r = f.remote, me = handleIndex(s.ownHandle);
    for (const im of s.impacts as readonly Impact[]) {
      if (im.x === undefined || this.taken.has(im)) continue;
      let x = f.bx, y = f.by, z = f.bz;
      if (im.id !== me) {
        let j = 0;
        while (j < r.count && r.id[j] !== im.id) j++;
        if (j === r.count) continue;
        x = r.x[j]!;
        y = r.y[j]!;
        z = r.z[j]!;
      }
      const px = x + im.x, py = y + im.y!, pz = z + im.z!, by = this.wielder(px, py, pz);
      if (by < 0) continue;
      this.taken.add(im);
      this.told.push({ x: px, y: py, z: pz, holder: by, victim: im.id, at: near.tick, wx: near.wx, wy: near.wy, wz: near.wz, until: f.sceneMs + WAITS_MS });
    }
    for (const e of s.events) {
      if ((e.kind !== EVENT_HIT && e.kind !== EVENT_CLASH) || this.seen.has(e)) continue;
      this.seen.add(e);
      if (e.kind === EVENT_CLASH) this.moments.push({ move: "clash", x: e.x, y: e.y, z: e.z });
      // The blow that kills holds a little longer.
      else if (e.kill && s.driving >= 0 && f.settings.viewKick && f.nowMs - this.struckAt < 2 * WAITS_MS) this.stops.hold(s.driving, KILL_STOP, s.tickClock);
    }
    let kept = 0;
    for (const t of this.told) {
      const swing = this.bodies.get(t.holder);
      if (swing && swing.cut && swing.frame >= this.frame - 1 && swing.tick < t.at - 0.5 && f.sceneMs < t.until) this.told[kept++] = t;
      else this.throw(f, t, swing?.own ?? false, swing?.cut ?? null);
    }
    this.told.length = kept;
  }

  /**
   * The body whose blade passes nearest (x, y, z) through its blow's window, within BLADES: its entity, or -1. `near`
   * has the tick of the blow it is nearest on and the way its tip goes there.
   */
  private wielder(x: number, y: number, z: number): number {
    let best = -1, least = BLADES;
    for (const [id, swing] of this.bodies) {
      const cut = swing.cut;
      if (!cut || swing.frame < this.frame - 12) continue;
      const path = pathOf(swing.anim, cut, swing.held, swing.blade), hit = cut.timing.hit ?? [0, 0];
      for (let tick = hit[0]; tick <= hit[1] + 0.5; tick += 0.5) {
        pathAt(path, tick, both, 0);
        placed(both, 0, swing.place);
        const far = off(x, y, z, both, 0, 3);
        if (far >= least) continue;
        least = far;
        best = id;
        // The way the tip goes over the half tick after.
        pathAt(path, tick + 0.5, both, 6);
        placed(both, 6, swing.place);
        const wx = both[9]! - both[3]!, wy = both[10]! - both[4]!, wz = both[11]! - both[5]!, l = Math.hypot(wx, wy, wz);
        near.tick = tick;
        near.wx = l > 1e-6 ? wx / l : 0;
        near.wy = l > 1e-6 ? wy / l : 1;
        near.wz = l > 1e-6 ? wz / l : 0;
      }
    }
    return best;
  }

  /** The details' effects a blade's blows throw, found once for each details. */
  private thrown(scene: Scene): Int32Array {
    if (this.found !== scene.details) {
      this.found = scene.details;
      BLADE_EFFECTS.forEach((id, k) => (this.effects[k] = scene.details.effectOf(id)));
    }
    return this.effects;
  }

  /** A blade's blow lands at `t`: the cold burst and its ring, the struck thing's own sparks thrown the blade's way, and a shudder for one who watches. */
  private throw(f: AppFrame, t: Told, own: boolean, cut: Cut | null): void {
    const scene = f.scene, details = scene.details, effects = this.thrown(scene), look = arcLook(scene.assets.tier);
    const seed = (Math.imul(Math.round(t.x * 64), 0x9e3779b1) ^ Math.imul(Math.round(t.z * 64), 0x85ebca6b) ^ Math.round(f.sceneMs)) >>> 0;
    if (this.arcs.on) {
      this.arcs.cut(t.x, t.y, t.z, t.wx, t.wy, t.wz, f.sceneMs);
      if (effects[FLASH]! >= 0) details.burst(effects[FLASH]!, t.x, t.y, t.z, t.wx, t.wy, t.wz, seed, 1, 1);
      // Large sparks that go no faster for it, and live a little longer: thrown at their size's speed they are gone at once.
      if (effects[SPARKS]! >= 0) details.burst(effects[SPARKS]!, t.x, t.y, t.z, t.wx, t.wy, t.wz, seed, 2.8, Math.round(12 * look.sparks), -1, Number.NaN, Infinity, 1.6, 1.3);
      if (effects[RING]! >= 0) details.burst(effects[RING]!, t.x, t.y, t.z, t.wx, t.wy, t.wz, seed + 1, 2.6, Math.round(10 * look.sparks), -1, Number.NaN, Infinity, 1.8);
    }
    WIELD.impacts?.melee(0, t.x, t.y, t.z, t.wx, t.wy, t.wz, f.sceneMs, own, cut?.feel.weight ?? 2.2);
    this.moments.push({ move: "hit", x: t.x, y: t.y, z: t.z });
    this.stats.blows++;
    if (own) return;
    // One who watches gets no hold of its own making: the two bodies shudder as the blow is told, and a near view shakes.
    if (f.settings.viewKick) {
      this.stops.hold(t.victim, SHUDDER, f.remote.tick);
      this.stops.hold(t.holder, SHUDDER, f.remote.tick);
    }
    const far = Math.hypot(t.x - f.cam.x, t.y - f.cam.y, t.z - f.cam.z);
    if (far < SHAKES) scene.fx?.blasts.shake.add((cut?.feel.shakeHit ?? 0.25) * (1 - far / SHAKES) ** 2, f.nowMs);
  }

  /** The pass that draws the swords begins a frame. */
  begin(f: Frame): void {
    this.frame++;
    this.fade.start();
    this.arcs.start(f);
    this.drawing.length = 0;
    while (this.swings.length > 0) this.spare.push(this.swings.pop()!);
  }

  /**
   * A sword is drawn in the jaws of creature `holder`, which wields it by `wield` and holds it as `held`: `state` and
   * `tick` are what that body is posed by this frame, a blow's hold taken off, `solved` the pose it is drawn in,
   * `sword` the sword in the world (heldIn) and `place` its wielder's x, y, z, yaw and size.
   */
  drawn(f: Frame, holder: number, anim: CreatureAnim, wield: WieldFacet, held: HeldLocal, blade: Blade, state: AnimState, tick: number, own: boolean, solved: Solved, sword: Float64Array, place: Float64Array): void {
    let swing = this.bodies.get(holder);
    if (!swing) this.bodies.set(holder, (swing = new Swing()));
    const act = state.action & 7, word = wieldWord(state), cut = cutOf(anim, wield, act, word);
    swing.frame = this.frame;
    if (!cut) {
      swing.cut = null;
      return;
    }
    if (swing.cut !== cut || swing.start !== state.actionStart) {
      swing.cut = cut;
      swing.start = state.actionStart;
      swing.slammed = false;
    }
    swing.anim = anim;
    swing.held = held;
    swing.blade = blade;
    swing.own = own;
    swing.timed = timedOf(cut, act, word);
    swing.tick = ticksInto(tick, state.actionStart);
    // A glint runs up the blade from each tick the cut's timing names.
    swing.glint = -1;
    for (const from of cut.timing.glints ?? []) if (swing.tick >= from && swing.tick < from + GLINT_RUN) swing.glint = (swing.tick - from) / GLINT_RUN;
    // A cut chained in time begins with one of its own, quicker.
    if (swing.timed !== TIMED_NOT && swing.tick < GLINT_JOINED) swing.glint = swing.tick / GLINT_JOINED;
    swing.sword.set(sword);
    swing.place.set(place);
    for (let k = 0; k < 3; k++) swing.root[k] = solved.pos[k]!;
    for (let k = 0; k < 4; k++) swing.root[3 + k] = solved.rot[k]!;
    swing.far = Math.hypot(sword[0]! - f.cam.x, sword[1]! - f.cam.y, sword[2]! - f.cam.z);
    this.drawing.push(swing);
    const path = pathOf(anim, cut, held, blade);
    if (!swing.slammed && path.ground >= 0 && swing.tick >= path.ground && swing.tick < path.ground + 6) {
      swing.slammed = true;
      this.slam(f, swing, cut);
    }
    const heard = this.spare.pop() ?? { id: 0, move: "", start: 0, tick: 0, x: 0, y: 0, z: 0, cues: cut.cues, timed: 0 };
    heard.id = holder;
    heard.move = cut.move;
    heard.cues = cut.cues;
    heard.timed = swing.timed;
    heard.start = swing.start;
    heard.tick = swing.tick;
    const middle = (blade.from + blade.to) / 2;
    heard.x = sword[0]! + sword[9]! * middle;
    heard.y = sword[1]! + sword[10]! * middle;
    heard.z = sword[2]! + sword[11]! * middle;
    this.swings.push(heard);
  }

  /** The pass has told every sword: the arcs are drawn, the rider's own first and then the nearest, as many as the tier draws. */
  end(): void {
    const drawing = this.drawing;
    drawing.sort((a, b) => (a.own === b.own ? a.far - b.far : a.own ? -1 : 1));
    for (const swing of drawing) {
      this.arcs.swing(swing.anim, swing.held, swing.blade, swing.cut!, swing.tick, swing.timed, swing.sword, swing.root, swing.place);
      // It swells and goes as it runs.
      if (swing.glint >= 0) this.arcs.glint(swing.sword, swing.blade, swing.place[4]!, swing.glint, Math.sin(Math.PI * Math.min(1, swing.glint * 1.15)) ** 0.5);
    }
    if ((this.frame & 63) === 0) for (const [id, swing] of this.bodies) if (this.frame - swing.frame > KEPT) this.bodies.delete(id);
  }

  /** A blade's edge bites the ground: its mark, dust and sparks, its sound, and a shake for those near who do not ride it. */
  private slam(f: Frame, swing: Swing, cut: Cut): void {
    this.stats.slams++;
    const scene = this.scene;
    // Where the edge is deepest, as the sword is drawn: the edge is the sword's -Y.
    const m = swing.sword, size = swing.place[4]!, d = pathOf(swing.anim, cut, swing.held, swing.blade).bite * size, e = EDGE * size;
    const tx = m[0]! + m[9]! * d - m[6]! * e, tz = m[2]! + m[11]! * d - m[8]! * e, l = Math.hypot(m[9]!, m[11]!) || 1, dx = m[9]! / l, dz = m[11]! / l;
    this.moments.push({ move: "ground", x: tx, y: f.world.hf.heightAt(tx, tz), z: tz });
    if (!scene || !this.arcs.on) return;
    // The mark runs on along the blade from a metre behind the bite, out past the tip, where a rider sees it over its mount's head.
    const x = tx + dx * (SCAR_LONG - 1) * size, z = tz + dz * (SCAR_LONG - 1) * size, y = f.world.hf.heightAt(x, z);
    this.arcs.scar(x, y, z, dx, dz, f.now);
    const details = scene.details, effects = this.thrown(scene), look = arcLook(f.tier);
    const seed = (Math.imul(Math.round(x * 64), 0x9e3779b1) ^ Math.imul(Math.round(z * 64), 0x85ebca6b) ^ Math.round(f.now)) >>> 0;
    if (effects[DUST]! >= 0 && look.dust > 0) details.burst(effects[DUST]!, tx, y + 0.05, tz, 0, 1, 0, seed, 5, look.dust);
    if (effects[FLASH]! >= 0) details.burst(effects[FLASH]!, tx, y + 0.5, tz, 0, 1, 0, seed, 1.5, 1);
    if (effects[SPARKS]! >= 0) details.burst(effects[SPARKS]!, tx, y + 0.3, tz, dx * 0.5, 0.86, dz * 0.5, seed, 2.6, Math.round(8 * look.sparks), -1, Number.NaN, Infinity, 1.6, 1.3);
    if (!swing.own && swing.far < SHAKES) scene.fx?.blasts.shake.add(cut.feel.shakeGround * (1 - swing.far / SHAKES) ** 2, this.nowMs);
  }
}
