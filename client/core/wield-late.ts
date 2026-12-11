// A wielded blade's moves as they are seen, felt and heard (planning/workstreams/greatsword.md, "Second pass: energy",
// "slices in play" and "sweep, toss and guard in play"): the arc along the blade (render/sword-arcs.ts), the glint that
// runs up it, the burst and the sparks where it lands, the mark and the dust where it bites the ground, the hit stop,
// the view's shake, kick and widening, and what the sounds are cued by. A cut chained in time shows and sounds more. A
// wind-up gathers light and glints where a release is perfect; a sweep let go on a glint flashes and throws a crescent;
// a toss turns over with a line of light; a guard shows a blow stopped, parried or too heavy for it. It also owns the
// fade a wielder is drawn through where its pose jumps (render/wield-fade.ts). It comes with the heavy things' code
// (heavy-late.ts).
//
// Two things feed it. The frame part (`step`) reads the session: the rider's own move as its client predicts it, the
// blows the server says landed, and the crescents and guards it tells of. The pass that draws the swords
// (render/passes/heavy.ts) tells it each sword drawn in a wielder's jaws (`drawn`), with the tick of the move that body
// is drawn at, so the arc and the sounds go by what is drawn, for the rider's own mount and for any other.
//
// A crescent is flown by the rules' own functions (shared/sim/wield-late.ts) from the tick it left, so a client sees it
// where the server has it. The thrower's own client does not wait for the server: it throws its own as its predicted
// sweep reaches the tick, from where the rider's body stands, and takes the server's word of it as told already.
//
// The rider's client guesses the trees its own blade and its own crescent fell (planning/workstreams/tree-cut.md, "The
// rider's prediction"). It poses its mount tick by tick as the server will and walks the trees with the server's own
// function, a tick ahead of its prediction, so a tree's seam lights as the blade is drawn in its trunk
// (tree-cut-late.ts `guess`). Only the show is guessed: the tree changes on the server's word.

import { poseCreatureOn, type CreatureAnim } from "../../shared/anim/creature.ts";
import { AnimState, bodySeed } from "../../shared/anim/pose.ts";
import { Solved } from "../../shared/anim/skeleton.ts";
import { wieldNow } from "../../shared/anim/wielded.ts";
import type { WieldFacet } from "../../shared/content/creature-combat.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { handleIndex } from "../../shared/ids.ts";
import { TAU, detCos, detSin } from "../../shared/math/scalar.ts";
import { EVENT_CLASH, EVENT_CRESCENT, EVENT_GUARD, EVENT_HIT } from "../../shared/net/protocol.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { heldOf, heldWorld, type HeldLocal } from "../../shared/sim/heavy.ts";
import { ACT_COOL, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { GUARD_BLOCKED, GUARD_BROKEN, GUARD_PARRIED, POWER_STEP, RECOVER_REEL, RECOVER_THROWN, wieldBits, wieldWord, wordStep } from "../../shared/sim/wield.ts";
import { crescentFlown, crescentLine, crescentReach, type Crescent } from "../../shared/sim/wield-late.ts";
import { FELL_CRESCENT, FELL_SWING, fellJumped, fellShare, fellSweep, woodForms, type FellTake } from "../../shared/world/fell.ts";
import { CUT_STEP, cutHeight } from "../../shared/world/nodes.ts";
import { HIT_NONE, castWorld } from "../../shared/world/ray.ts";
import { Found } from "../../shared/world/structures.ts";
import type { AppFrame } from "./frame.ts";
import type { Shake } from "./view/shake.ts";
import { FOLLOW, wieldRest } from "./view/wield-view.ts";
import { askFell } from "./render/fell-cut.ts";
import { HitStop } from "./render/hit-stop.ts";
import type { Frame } from "./render/pass.ts";
import type { Scene } from "./render/scene.ts";
import { FLASH_BREAK, FLASH_BROKEN, FLASH_GLINT, FLASH_PARRY, FLASH_PERFECT, SCAR_LONG, SwordArcs, arcLook } from "./render/sword-arcs.ts";
import { WieldFade } from "./render/wield-fade.ts";
import type { Impact } from "./session.ts";
import { WieldHearing, type WieldHeard, type WieldMoment, type WieldSwing } from "./sound/wield.ts";
import { EDGE, KILL_STOP, TIMED_NOT, WIDEN_MS, cutOf, glintAt, glintTicks, pathAt, pathOf, ticksInto, timedOf, type Cut } from "./wield-cuts.ts";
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
/** How many times a glint's own size a wind-up's is, which a rider lets go on, and a tossed sword's, which turns. */
const WIND_GLINT = 3.2, TOSS_GLINT = 1.3;
/** The share the rider's view narrows by through a wind-up, by the time it is wound. */
const NARROW = 0.03;
/** Ticks a parry holds both bodies, the view's shake and kick on one, and the shakes a stopped blow and a broken guard give its rider. */
const PARRY_STOP = 4, PARRY_SHAKE = 0.6, PARRY_KICK = 0.6 * (Math.PI / 180), BLOCK_SHAKE = 0.15, BROKEN_SHAKE = 1;
/** The shake a rider thrown by a parry, or reeling from a heavy blow, feels as it begins. */
const THROWN_SHAKE = 1, REEL_SHAKE = 0.6;
/** Ticks apart within which the server's word of the rider's own crescent is the one its client threw. */
const OWN_SLACK = 15;
/** Metres a crescent flies between the sparks it sheds, and metres from its line within which a body it struck is told by it. */
const SHED = 2.5, CRESCENT_MEETS = 2;
/** Ticks before its launch and after it past which a crescent told is dropped as out of step. */
const STALE = 90;
/** Moments kept for the sounds at most. */
const MOMENTS = 64;
/** Guesses of felled trees kept until the blade is drawn at them, at the most, and the numbers one is kept as: its node, its word, its push, the clock it is due on, and whether that clock is the mount's as drawn. */
const DUE_MOST = 48, DUE = 5;
/** Ticks of a long frame's sweeps that are still tried, and the ticks a guess's time is put back by at the most. */
const SWEEPS_MOST = 3, DUE_LATE = 2;
const BLADE_EFFECTS = ["core:details/soul_sparks", "core:details/soul_flash", "core:details/soul_ring", "core:details/dust_ring", "core:details/blast_sparks"] as const;
const SPARKS = 0, FLASH = 1, RING = 2, DUST = 3, METAL = 4;
/** A colour word, red lowest: the pale cold blue shards are thrown in. */
const ICE_WORD = (170 | (232 << 8) | (255 << 16)) >>> 0;

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// A blade cuts trees: what draws a cut tree is asked for now, so the first top falls with no gap (render/fell-late.ts).
askFell();

type Blade = { readonly from: number; readonly to: number };

/** A body's move as it was last drawn. */
class Swing {
  cut: Cut | null = null;
  /** The low byte of the tick its act began on, the tick of the move it is drawn at, the clock it is drawn by then, and the frame it was drawn on. */
  start = -1;
  tick = 0;
  clock = 0;
  frame = -1;
  own = false;
  slammed = false;
  /** Whether what its move shows once as it begins has been shown: a perfect sweep's flash, a throw's dust. */
  shown = false;
  /** How well it was chained (TIMED_), how far up the blade its glint is, or -1 for none, how much of it shows, and how large it is. */
  timed = 0;
  glint = -1;
  glintShows = 0;
  big = 1;
  /** How much light a wind-up's blade has gathered, 0 to 1. */
  gather = 0;
  /** The wind-up's glints begun so far: each begins with a flash. */
  glinted = 0;
  anim!: CreatureAnim;
  held!: HeldLocal;
  blade!: Blade;
  /** The sword as drawn in the world (heldIn), its wielder's place, x, y, z, yaw and size, and its hips as drawn: the place, then the turn. */
  readonly sword = new Float64Array(12);
  readonly place = new Float64Array(5);
  readonly root = new Float64Array(7);
  /** Metres from the eye. */
  far = 0;
  /** The arc of the move before, fading on behind this one: its move, how it was chained, its tick and clock when last drawn, and where. */
  after: Cut | null = null;
  afterTimed = 0;
  afterTick = 0;
  afterClock = 0;
  readonly afterSword = new Float64Array(12);
  readonly afterPlace = new Float64Array(5);
  readonly afterRoot = new Float64Array(7);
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

/** A crescent in flight. */
interface Flight {
  c: Crescent;
  /** Its middle as it left, the level unit way it flies, the metres it flies, and the tick it left on. */
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  reach: number;
  launch: number;
  /** Whether it is flown by the rider's own clock: its own mount threw it. */
  own: boolean;
  /** The metres it had flown when it last shed sparks, whether it was heard leaving, and whether it has broken. */
  shed: number;
  heard: boolean;
  broke: boolean;
  /** The rider's own that fells: the trees it has met, how many of them were guessed felled, and the ticks of its flight tried. Else null. */
  met: Set<number> | null;
  felled: number;
  swept: number;
  /** This frame: metres flown, its middle, and how much of it shows. */
  flown: number;
  px: number;
  py: number;
  pz: number;
  shows: number;
}

const st = new AnimState();
const both = new Float64Array(12);
const spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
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

/**
 * Shakes the rider's view by `hard` without a pad feeling it again: the view's own code (view/wield-view.ts) feels the
 * rider's block, parry, break, reel and throw from its body.
 */
function seen(shake: Shake | undefined, hard: number, nowMs: number): void {
  if (!shake) return;
  const felt = shake.felt;
  shake.add(hard, nowMs);
  shake.felt = felt;
}

/** A seed from a place and a time, for a burst's random numbers. */
const seedOf = (x: number, z: number, ms: number): number => (Math.imul(Math.round(x * 64), 0x9e3779b1) ^ Math.imul(Math.round(z * 64), 0x85ebca6b) ^ Math.round(ms)) >>> 0;

export class WieldShow implements WieldHeard {
  readonly arcs = new SwordArcs();
  readonly stops = new HitStop();
  readonly fade = new WieldFade();
  readonly hearing = new WieldHearing(this);
  /** What the sounds hear from (WieldHeard): the moves drawn this frame, and the moments since they last looked. */
  readonly swings: WieldSwing[] = [];
  readonly moments: WieldMoment[] = [];
  /**
   * For a test, counted since it was made: hit stops begun, blades that met the ground, blows told that were a blade's,
   * crescents flown and how many of those the rider's own client threw, crescents broken at their end, blows on a
   * guard shown, of them parries, and felled trees guessed.
   */
  readonly stats = { stops: 0, slams: 0, blows: 0, crescents: 0, owned: 0, broke: 0, guards: 0, parries: 0, guessed: 0 };
  /** The crescents in flight. */
  readonly flights: Flight[] = [];
  /** Blows a crescent struck that the server told of, kept until it is drawn reaching them: where, and how far along its way. */
  private readonly passing: { fl: Flight; x: number; y: number; z: number; along: number; until: number }[] = [];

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
  /** The rider's own move: the tick it began on, and what it has done so far. */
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
  /** The share the rider's view is narrowed by this frame, as its mount winds up. */
  private narrow = 0;
  /** The tick the rider's own client last threw a crescent on, and the start of the sweep that threw it. */
  private ownTick = -Infinity;
  private ownThrew = -1;
  /** The rider's own blade against trees: the last tick whose sweep was tried, the trees this swing has met, and how many of them it guessed felled. */
  private fellTo = -Infinity;
  private readonly met = new Set<number>();
  private felled = 0;
  private readonly trees = new Found();
  /** The mount as the server poses it on a tick: its state, and its pose, kept for one rig. */
  private readonly posed = new AnimState();
  private solved: Solved | null = null;
  private solvedOf: CreatureAnim | null = null;
  private readonly grip = new Float64Array(12);
  /** A felling blade's root and tip, a tick ago and now, and where its wielder stands now. */
  private readonly rootWas = new Float64Array(3);
  private readonly tipWas = new Float64Array(3);
  private readonly rootNow = new Float64Array(3);
  private readonly tipNow = new Float64Array(3);
  private readonly stands = new Float64Array(3);
  /** The sweep being tried: the frame, where a tree must be in sight of, the clock its tick begins on, whether that is the mount's as drawn, and the forms sight passes over. */
  private trying: AppFrame | null = null;
  private readonly sight = new Float64Array(3);
  private sweepClock = 0;
  private sweepDrawn = 0;
  private wood: Uint8Array | undefined;
  /** The guesses not yet shown, DUE numbers each. */
  private readonly due = new Float64Array(DUE_MOST * DUE);
  private dues = 0;

  /** Gives `scene` the arcs and the holds, and the other late files what they read of them (wield-hooks.ts). */
  attach(scene: Scene): void {
    this.scene = scene;
    scene.swordArcs = this.arcs;
    scene.characters.holdBack = this.stops.lag;
    scene.characters.fade = this.fade;
    WIELD.taken = this.taken;
    WIELD.hearing = this.hearing;
    WIELD.moments = this.moments;
    WIELD.light = this.arcs.light;
  }

  /** The frame's part: before any body is posed, so a hold begun now is drawn now. */
  step(f: AppFrame): void {
    this.attach(f.scene);
    this.nowMs = f.nowMs;
    // A client that hears nothing takes no moments: the newest are kept.
    if (this.moments.length > MOMENTS) this.moments.splice(0, this.moments.length - MOMENTS);
    this.rider(f);
    this.landed(f);
    this.fly(f);
    if (this.dues > 0) this.guessed(f);
    // The view: a kick up and aside as the blade lands, and wider for a moment as a blow all round is let go.
    const kicked = (f.nowMs - this.kickAt) / KICK_MS;
    if (f.settings.viewKick && kicked >= 0 && kicked < 1) {
      f.lookPitch += this.kick * (1 - kicked) * (1 - kicked);
      f.lookYaw += this.aside * (1 - kicked) * (1 - kicked);
    }
    const wide = (f.nowMs - this.widenAt) / WIDEN_MS;
    // In over the first sixth of its time, to all of it, and out over the rest. A wind-up narrows it as it winds.
    if (f.settings.viewShake && wide >= 0 && wide < 1) f.cam.fovY *= 1 + this.widen * (wide < WIDENS ? wide / WIDENS : ((1 - wide) / (1 - WIDENS)) ** 2);
    if (f.settings.viewShake && this.narrow > 0) f.cam.fovY *= 1 - this.narrow;
    // The director leans the view only while a mount is ridden (view/place.ts), so what it kept is let go otherwise.
    if (!f.alive || f.session.driving < 0) wieldRest();
    // After a perfect sweep's crescent, as the view goes after it (view/wield-view.ts).
    if (f.settings.viewShake) f.cam.fovY *= 1 - FOLLOW.zoom;
  }

  /** The rider's own move, as its client predicts it: what the view feels, its crescent, and the hold as its blade meets a body. */
  private rider(f: AppFrame): void {
    const s = f.session, reg = f.reg, mount = s.driving, kind = s.bodyKind;
    const wield = mount >= 0 && s.mountHold === HOLD_WIELD ? reg.wield[kind] : null;
    const anim = wield ? f.scene.characters.creature(kind) : null;
    const held = anim && wield ? heldOf(anim, wield.def) : null, blade = wield ? reg.heavy[wield.item]?.blade : undefined;
    const cut = anim && wield && held && blade ? cutOf(anim, wield, s.own.act, wieldBits(s.own.creatureSide, s.own.creaturePower)) : null;
    this.narrow = 0;
    if (!anim || !wield || !held || !blade || !cut) {
      this.ownStart = -1;
      return;
    }
    const start = s.simTick - s.own.actTicks, tick = s.tickClock - start, feel = cut.feel, shake = f.scene.fx?.blasts.shake;
    if (start !== this.ownStart) {
      this.ownStart = start;
      this.opened = this.grounded = this.struck = false;
      this.fellTo = -Infinity;
      this.felled = 0;
      this.met.clear();
    }
    this.fells(f, anim, wield, held, blade, start);
    if (cut.move === "wind") this.narrow = NARROW * smooth(tick / cut.timing.frames);
    // A toss: the view settles as the jaws take the sword again.
    if (feel.settle > 0 && !this.grounded && tick >= (cut.timing.regrip?.to ?? Infinity)) {
      this.grounded = true;
      this.kick = -feel.settle;
      this.aside = 0;
      this.kickAt = f.nowMs;
    }
    const hit = cut.timing.hit;
    if (!cut.lit || !hit) return;
    const path = pathOf(anim, cut, held, blade);
    // A sweep is felt as it is let go, a cut as its window opens.
    if (!this.opened && tick >= (feel.release ? 0 : hit[0])) {
      this.opened = true;
      shake?.add(feel.shakeOpen, f.nowMs);
      if (feel.widen > 0) {
        this.widen = feel.widen;
        this.widenAt = f.nowMs;
      }
    }
    const crescent = wield.actions.wield?.sweep?.crescent;
    if (cut.move === "perfect" && crescent && this.ownThrew !== start && s.own.actTicks >= crescent.at) this.throwOwn(f, path, crescent, start);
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

  /**
   * The rider's own sweep has reached the tick its crescent leaves on: thrown from the middle of the blade as the clip
   * has it on that tick, where the rider's body stands and faces, as the server throws it. Its sweep is braced, so the
   * body stands there still.
   */
  private throwOwn(f: AppFrame, path: ReturnType<typeof pathOf>, c: Crescent, start: number): void {
    const s = f.session, yaw = s.own.yaw, turn = (yaw / 65536) * TAU, cs = detCos(turn), sn = detSin(turn);
    this.ownThrew = start;
    pathAt(path, c.at, both, 0);
    const mx = (both[0]! + both[3]!) / 2, my = (both[1]! + both[4]!) / 2, mz = (both[2]! + both[5]!) / 2;
    const x = s.own.x + cs * mx + sn * mz, y = s.own.y + my, z = s.own.z + cs * mz - sn * mx;
    const launch = start + c.at;
    this.ownTick = launch;
    // Through trees, as the server flies it.
    const field = s.nodeField, wood = field ? woodForms(field.forms, s.registry) : undefined;
    this.launch(c, x, y, z, yaw, crescentReach(f.world, c, x, y, z, yaw, wood), launch, true, c.fells === true);
    this.stats.owned++;
  }

  /**
   * A crescent leaves from (x, y, z) along `yaw` (65536 to a turn), to fly `reach` metres from tick `launch`. With
   * `guesses` it is the rider's own client's, and the trees it fells are guessed as it flies.
   */
  private launch(c: Crescent, x: number, y: number, z: number, yaw: number, reach: number, launch: number, own: boolean, guesses = false): void {
    const turn = (yaw / 65536) * TAU;
    this.flights.push({ c, x, y, z, dx: detSin(turn), dz: detCos(turn), reach, launch, own, shed: 0, heard: false, broke: false, met: guesses ? new Set() : null, felled: 0, swept: 0, flown: 0, px: x, py: y, pz: z, shows: 0 });
    this.stats.crescents++;
  }

  /**
   * The rider's mount's blade as the server will pose it on tick `tick`: its root into `root` and its tip into `tip`,
   * and where the mount stands then into `stands`. The mount is taken to go on as it went in its last tick.
   */
  private bladeOn(f: AppFrame, anim: CreatureAnim, held: HeldLocal, blade: Blade, size: number, tick: number, root: Float64Array, tip: Float64Array): void {
    const s = f.session, o = s.own, p = s.ownPrev, k = tick - s.simTick, g = this.grip, at = this.stands;
    const x = (at[0] = o.x + (o.x - p.x) * k), y = (at[1] = o.y + (o.y - p.y) * k), z = (at[2] = o.z + (o.z - p.z) * k);
    const turned = ((o.yaw - p.yaw + 32768) & 65535) - 32768;
    let turn = turned * k;
    if (k > 0) {
      // It turns to its rider's look and no further.
      const left = ((Math.round((s.ownYaw / TAU) * 65536) - o.yaw + 32768) & 65535) - 32768;
      if (turned > 0 ? left >= 0 && left < turn : turned < 0 && left <= 0 && left > turn) turn = left;
    }
    const yaw = ((o.yaw + turn) / 65536) * TAU;
    if (this.solvedOf !== anim) {
      this.solvedOf = anim;
      this.solved = new Solved(anim.rig.bones);
    }
    const solved = this.solved!;
    poseCreatureOn(anim, this.posed, tick, f.world, x, y, z, yaw, size, null, solved);
    wieldNow(anim, this.posed, tick, solved, held, g);
    heldWorld(g, size, x, y, z, yaw, g);
    for (let j = 0; j < 3; j++) {
      root[j] = g[j]! + g[9 + j]! * blade.from;
      tip[j] = g[j]! + g[9 + j]! * blade.to;
    }
  }

  /**
   * The trees the rider's own blade fells, guessed as the server finds them (shared/world/fell.ts fellSweep). The
   * server's sweep of a tick is from its blade a tick before to its blade then, and the mount is drawn through that
   * sweep over the tick before. So each sweep is tried as the clock comes to it, a tick ahead of the prediction, and a
   * tree it fells is due at the share of the tick the blade met it at. Nothing is done outside a felling blow's ticks.
   */
  private fells(f: AppFrame, anim: CreatureAnim, wield: WieldFacet, held: HeldLocal, blade: Blade, start: number): void {
    const s = f.session, o = s.own, c = wield.actions, field = s.nodeField;
    const attack = o.act === ACT_SWING ? c.wield?.string[(o.creaturePower & POWER_STEP) - 1] : o.act === ACT_RELOAD ? c.secondary : undefined;
    if (!attack?.fells || !field) return;
    const to = Math.min(s.simTick + 1, start + attack.through);
    let tick = Math.max(this.fellTo + 1, start + attack.lands, to - SWEEPS_MOST + 1);
    if (tick > to || this.felled >= FELL_SWING || !f.scene.fx) return;
    const mount = s.driving, kind = s.bodyKind, size = this.bodies.get(mount)?.place[4] ?? 1, st = this.posed, body = f.riding ? f.body : undefined;
    // The state the server poses it from: what its own body was last drawn from, with the act as it is now.
    if (body) st.unpack(body.state.pack(), body.state.packCue());
    st.seed = bodySeed(mount);
    st.ridden = true;
    st.setAction(o.act, HOLD_WIELD, start);
    st.pitch = wieldBits(o.creatureSide, o.creaturePower);
    this.trying = f;
    this.wood = woodForms(field.forms, s.registry);
    this.sweepDrawn = 1;
    const reach = attack.reach * size, at = this.stands, sight = this.sight;
    for (; tick <= to && this.felled < FELL_SWING; tick++) {
      this.fellTo = tick;
      this.bladeOn(f, anim, held, blade, size, tick - 1, this.rootWas, this.tipWas);
      this.bladeOn(f, anim, held, blade, size, tick, this.rootNow, this.tipNow);
      if (fellJumped(this.rootWas, this.rootNow, at[0]!, at[1]!, at[2]!, reach) || fellJumped(this.tipWas, this.tipNow, at[0]!, at[1]!, at[2]!, reach)) continue;
      sight[0] = at[0]!;
      sight[1] = at[1]! + f.reg.bodyHeight[kind]! * 0.5 * size;
      sight[2] = at[2]!;
      this.sweepClock = tick - 1;
      this.felled += fellSweep(field, this.trees, this.rootWas, this.tipWas, this.rootNow, this.tipNow, attack.radius * size, this.met, FELL_SWING - this.felled, this.takes);
    }
    this.trying = null;
  }

  /** The trees the rider's own crescent `fl` fells, guessed as the server flies it: a tick's flight at a time, a tick ahead, as the blade's. */
  private flies(f: AppFrame, fl: Flight): void {
    const s = f.session, field = s.nodeField, c = fl.c, step = c.speed / TICK_RATE, met = fl.met;
    if (!met || !field || !f.scene.fx) return;
    this.trying = f;
    this.wood = woodForms(field.forms, s.registry);
    this.sweepDrawn = 0;
    for (let k = Math.max(fl.swept + 1, s.simTick + 2 - fl.launch - SWEEPS_MOST); k <= s.simTick + 1 - fl.launch && fl.felled < FELL_CRESCENT; k++) {
      const from = Math.min(fl.reach, (k - 1) * step), to = Math.min(fl.reach, k * step);
      fl.swept = k;
      if (to <= from) break;
      crescentLine(c, fl.x, fl.y, fl.z, fl.dx, fl.dz, from, to, this.rootWas, this.tipWas, this.rootNow, this.tipNow);
      // What it fells is in sight of its own middle a tick ago.
      this.sight[0] = fl.x + fl.dx * from;
      this.sight[1] = fl.y;
      this.sight[2] = fl.z + fl.dz * from;
      this.sweepClock = fl.launch + k - 1;
      fl.felled += fellSweep(field, this.trees, this.rootWas, this.tipWas, this.rootNow, this.tipNow, c.radius, met, FELL_CRESCENT - fl.felled, this.takes);
    }
    this.trying = null;
  }

  /**
   * A tree the sweep being tried met: guessed felled if it is in sight and the server would take the cut. It is kept
   * until the blade is drawn at it.
   */
  private readonly takes: FellTake = (ref, word, push, x, y, z) => {
    const f = this.trying!, field = f.session.nodeField!, from = this.sight, due = this.due;
    const dx = x - from[0]!, dy = y + cutHeight(word) - from[1]!, dz = z - from[2]!, length = Math.hypot(dx, dy, dz);
    // Past ground, rock and built pieces, as the server's blade sees.
    if (length >= 0.001 && castWorld(f.world, from[0]!, from[1]!, from[2]!, dx / length, dy / length, dz / length, length, true, -1, undefined, this.wood) !== HIT_NONE) return false;
    // A stump is cut again only lower, as Harvest.fell takes it.
    const prior = field.cutAt(Math.floor(ref / 65536), ref & 65535);
    if (prior !== 0 && cutHeight(word) > cutHeight(prior) - CUT_STEP) return false;
    // One guessed already, its word not yet come, is not guessed again.
    if (f.scene.fx!.treeCuts.guessOf(ref) !== 0) return false;
    for (let k = 0; k < this.dues; k++) if (due[k * DUE] === ref) return false;
    if (this.dues < DUE_MOST) {
      const o = this.dues++ * DUE;
      due[o] = ref;
      due[o + 1] = word;
      due[o + 2] = push;
      due[o + 3] = this.sweepClock + fellShare();
      due[o + 4] = this.sweepDrawn;
    }
    return true;
  };

  /** Shows each guess whose tree the blade, or the crescent, is drawn at by now: counted from the moment it was. */
  private guessed(f: AppFrame): void {
    const s = f.session, field = s.nodeField, cuts = f.scene.fx?.treeCuts, due = this.due;
    // The mount's blade is drawn held back through a blow's hold.
    const drawn = s.tickClock - (s.driving >= 0 ? this.stops.lag(s.driving, s.tickClock) : 0);
    let kept = 0;
    for (let k = 0; k < this.dues; k++) {
      const o = k * DUE, late = (due[o + 4] ? drawn : s.tickClock) - due[o + 3]!;
      if (late < 0 && field && cuts) {
        if (kept !== k) due.copyWithin(kept * DUE, o, o + DUE);
        kept++;
        continue;
      }
      if (!field || !cuts) continue;
      const ref = due[o]!;
      field.source.at(Math.floor(ref / 65536), ref & 65535, spot);
      if (cuts.guess(ref, spot, due[o + 1]!, (due[o + 2]! / 256) * TAU, f.sceneMs - (Math.min(DUE_LATE, late) * 1000) / TICK_RATE)) this.stats.guessed++;
    }
    this.dues = kept;
  }

  /** Each crescent a frame on, by the clock its thrower is drawn by: its place, the sparks it sheds, and where it ends, its break. */
  private fly(f: AppFrame): void {
    const s = f.session, scene = f.scene, details = scene.details, effects = this.thrown(scene), look = arcLook(scene.assets.tier);
    let kept = 0;
    for (const fl of this.flights) {
      const ticks = (fl.own ? s.tickClock : f.remote.tick) - fl.launch;
      fl.shows = 0;
      if (ticks < -STALE || ticks > STALE) continue;
      this.flights[kept++] = fl;
      if (ticks < 0) continue;
      if (!fl.heard) {
        fl.heard = true;
        this.moments.push({ move: "fly", x: fl.x, y: fl.y, z: fl.z });
      }
      if (fl.met) this.flies(f, fl);
      fl.flown = crescentFlown(fl.c, fl.reach, ticks);
      fl.px = fl.x + fl.dx * fl.flown;
      fl.py = fl.y;
      fl.pz = fl.z + fl.dz * fl.flown;
      if (fl.broke) {
        kept--;
        continue;
      }
      if (fl.flown >= fl.reach) {
        this.broken(f, fl);
        continue;
      }
      fl.shows = 1;
      // It sheds cold sparks from its two ends as it goes.
      if (this.arcs.on && fl.flown - fl.shed >= SHED && effects[SPARKS]! >= 0) {
        fl.shed = fl.flown;
        const half = fl.c.width / 2 - fl.c.radius;
        for (const side of [-1, 1]) {
          const x = fl.px + fl.dz * half * side - fl.dx * 1.2, z = fl.pz - fl.dx * half * side - fl.dz * 1.2;
          details.burst(effects[SPARKS]!, x, fl.py, z, -fl.dx, 0.3, -fl.dz, seedOf(x, z, f.sceneMs), 1.4, Math.max(1, Math.round(3 * look.sparks)), -1, Number.NaN, Infinity, 0.8, 1.2);
        }
      }
    }
    this.flights.length = kept;
  }

  /** A crescent at the end of its flight breaks: a cold burst and a flash, shards that fall on, its sound, and a shake for one near. */
  private broken(f: AppFrame, fl: Flight): void {
    fl.broke = true;
    this.stats.broke++;
    const scene = f.scene, details = scene.details, effects = this.thrown(scene), look = arcLook(scene.assets.tier);
    const x = fl.px, y = fl.py, z = fl.pz, seed = seedOf(x, z, f.sceneMs);
    this.moments.push({ move: "break", x, y, z });
    if (this.arcs.on) {
      this.arcs.flash(x, y, z, FLASH_BREAK, 1, f.sceneMs);
      if (effects[FLASH]! >= 0) details.burst(effects[FLASH]!, x, y, z, fl.dx, 0, fl.dz, seed, 2.4, 1);
      if (effects[RING]! >= 0) details.burst(effects[RING]!, x, y, z, fl.dx, 0, fl.dz, seed + 1, 3, Math.round(12 * look.sparks), -1, Number.NaN, Infinity, 2);
      // Shards thrown on the way it flew, which fall.
      if (effects[METAL]! >= 0) details.burst(effects[METAL]!, x, y, z, fl.dx, 0.35, fl.dz, seed + 2, 0.6, Math.round(10 * look.sparks), ICE_WORD, Number.NaN, Infinity, 0.3, 1.4, 0.7);
    }
    const far = Math.hypot(x - f.cam.x, y - f.cam.y, z - f.cam.z);
    if (far < SHAKES) scene.fx?.blasts.shake.add(0.4 * (1 - far / SHAKES) ** 2, f.nowMs);
  }

  /**
   * The body the blade in `both`, guard then tip in the world, meets: not `holder` nor what rides it, nor a body of its
   * own tribe, which the server spares unless its rules say otherwise. -1 for none.
   */
  private meets(f: AppFrame, holder: number): number {
    const r = f.remote, reg = f.reg;
    const mx = (both[0]! + both[3]!) / 2, mz = (both[2]! + both[5]!) / 2, reach = Math.hypot(both[3]! - both[0]!, both[5]! - both[2]!) / 2 + MEETS;
    let team = 0;
    for (let i = 0; i < r.count && team === 0; i++) if (r.id[i] === holder) team = r.team[i]!;
    for (let i = 0; i < r.count; i++) {
      const id = r.id[i]!, kind = r.kind[i]!, radius = reg.bodyRadius[kind]!, height = reg.bodyHeight[kind]!;
      if (id === holder || r.seat[i] === holder + 1 || !(radius > 0) || reg.defs[kind]?.type !== "species" || (team !== 0 && r.team[i] === team)) continue;
      if (Math.hypot(r.x[i]! - mx, r.z[i]! - mz) > reach + radius) continue;
      r.pose(st, i);
      if (st.dead) continue;
      const y = r.y[i]!, low = y + Math.min(radius, height / 2), high = y + Math.max(height - radius, height / 2);
      if (apart(both, 0, 3, r.x[i]!, low, high, r.z[i]!) <= radius + MEETS) return id;
    }
    return -1;
  }

  /** The blows, crescents and guards the server told of: a blade's blows are kept for it, and thrown as it is drawn reaching them. */
  private landed(f: AppFrame): void {
    const s = f.session, r = f.remote, me = handleIndex(s.ownHandle);
    // The events first, so a crescent told in the frame its first blow is told in flies for it.
    for (const e of s.events) {
      const kind = e.kind;
      if ((kind !== EVENT_HIT && kind !== EVENT_CLASH && kind !== EVENT_CRESCENT && kind !== EVENT_GUARD) || this.seen.has(e)) continue;
      this.seen.add(e);
      if (kind === EVENT_CLASH) this.moments.push({ move: "clash", x: e.x, y: e.y, z: e.z });
      else if (kind === EVENT_CRESCENT) this.toldCrescent(f, e.x, e.y, e.z, e.seed, e.thrower ?? 0, e.far, e.id, e.item);
      else if (kind === EVENT_GUARD) this.guarded(f, e.x, e.y, e.z, handleIndex(e.seed), e.thrower ? handleIndex(e.thrower) : -1, e.id);
      // The blow that kills holds a little longer.
      else if (e.kill && s.driving >= 0 && f.settings.viewKick && f.nowMs - this.struckAt < 2 * WAITS_MS) this.stops.hold(s.driving, KILL_STOP, s.tickClock);
    }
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
      if (by >= 0) {
        this.taken.add(im);
        this.told.push({ x: px, y: py, z: pz, holder: by, victim: im.id, at: near.tick, wx: near.wx, wy: near.wy, wz: near.wz, until: f.sceneMs + WAITS_MS });
        continue;
      }
      // A crescent's blow is its cold burst, as the crescent drawn passes there.
      const fl = this.crescentAt(px, py, pz);
      if (!fl) continue;
      this.taken.add(im);
      this.passing.push({ fl, x: px, y: py, z: pz, along: (px - fl.x) * fl.dx + (pz - fl.z) * fl.dz, until: f.sceneMs + WAITS_MS });
    }
    let waiting = 0;
    for (const p of this.passing) {
      if (!p.fl.broke && p.fl.flown < p.along && f.sceneMs < p.until) this.passing[waiting++] = p;
      else this.struckBy(f, p.fl, p.x, p.y, p.z);
    }
    this.passing.length = waiting;
    let kept = 0;
    for (const t of this.told) {
      const swing = this.bodies.get(t.holder);
      if (swing && swing.cut && swing.frame >= this.frame - 1 && swing.tick < t.at - 0.5 && f.sceneMs < t.until) this.told[kept++] = t;
      else this.throw(f, t, swing?.own ?? false, swing?.cut ?? null);
    }
    this.told.length = kept;
  }

  /**
   * A crescent the server told of: from (x, y, z), on tick `tick`, by the body of handle `thrower`, `far` metres along
   * `yaw`, by a wielder of kind `kind`. The rider's own client threw its own already, and does not throw it twice.
   */
  private toldCrescent(f: AppFrame, x: number, y: number, z: number, tick: number, thrower: number, far: number, yaw: number, kind: number): void {
    const c = f.reg.wield[kind]?.actions.wield?.sweep?.crescent, own = thrower !== 0 && handleIndex(thrower) === f.session.driving;
    if (!c || (own && Math.abs(tick - this.ownTick) <= OWN_SLACK)) return;
    this.launch(c, x, y, z, yaw, far, tick, own);
  }

  /** The crescent in flight whose way passes within reach of (x, y, z), or null. */
  private crescentAt(x: number, y: number, z: number): Flight | null {
    for (const fl of this.flights) {
      // Across its line, and along its way from where it left to where it ends.
      const ax = x - fl.x, ay = y - fl.y, az = z - fl.z, along = ax * fl.dx + az * fl.dz, across = Math.abs(ax * fl.dz - az * fl.dx);
      // Not behind where it has flown to: the server's is ahead of the one drawn, never behind it.
      if (across <= fl.c.width / 2 + CRESCENT_MEETS && along >= fl.flown - 2 * CRESCENT_MEETS && along <= fl.reach + CRESCENT_MEETS && Math.abs(ay) <= CRESCENT_MEETS + 2) return fl;
    }
    return null;
  }

  /** A crescent struck a body at (x, y, z): a cold flash and the struck thing's sparks, thrown the way it flies. */
  private struckBy(f: AppFrame, fl: Flight, x: number, y: number, z: number): void {
    const scene = f.scene, details = scene.details, effects = this.thrown(scene), look = arcLook(scene.assets.tier), seed = seedOf(x, z, f.sceneMs);
    if (this.arcs.on) {
      this.arcs.cut(x, y, z, fl.dx, 0, fl.dz, f.sceneMs);
      if (effects[FLASH]! >= 0) details.burst(effects[FLASH]!, x, y, z, fl.dx, 0, fl.dz, seed, 1.2, 1);
      if (effects[SPARKS]! >= 0) details.burst(effects[SPARKS]!, x, y, z, fl.dx, 0.2, fl.dz, seed, 2.4, Math.round(10 * look.sparks), -1, Number.NaN, Infinity, 1.6, 1.3);
    }
    WIELD.impacts?.melee(0, x, y, z, fl.dx, 0, fl.dz, f.sceneMs, fl.own, 2);
    this.moments.push({ move: "hit", x, y, z });
  }

  /**
   * A blow met guard `guard` at (x, y, z), by body `by` or -1, and came to `what` (GUARD_): a block throws metal sparks
   * along the blade's flat, quietly; a parry flashes hard and white with a ring, holds both bodies and shakes; a guard
   * too weak for the blow breaks with a dull flash and falling sparks.
   */
  private guarded(f: AppFrame, x: number, y: number, z: number, guard: number, by: number, what: number): void {
    const s = f.session, scene = f.scene, details = scene.details, effects = this.thrown(scene), look = arcLook(scene.assets.tier), seed = seedOf(x, z, f.sceneMs);
    const mine = s.driving >= 0 && (guard === s.driving || by === s.driving), shake = scene.fx?.blasts.shake, far = Math.hypot(x - f.cam.x, y - f.cam.y, z - f.cam.z);
    const felt = (amount: number): void => {
      if (mine) seen(shake, amount, f.nowMs);
      else if (far < SHAKES) shake?.add(amount * (1 - far / SHAKES) ** 2, f.nowMs);
    };
    this.stats.guards++;
    // Along the guard's blade as it was last drawn: its length is its +Z.
    const m = this.bodies.get(guard)?.sword, lx = m ? m[9]! : 0, ly = m ? m[10]! : 1, lz = m ? m[11]! : 0;
    if (what === GUARD_PARRIED) {
      this.stats.parries++;
      this.moments.push({ move: "parry", x, y, z });
      if (this.arcs.on) {
        this.arcs.flash(x, y, z, FLASH_PARRY, 1, f.sceneMs);
        if (effects[FLASH]! >= 0) details.burst(effects[FLASH]!, x, y, z, 0, 1, 0, seed, 2.6, 1);
        if (effects[RING]! >= 0) details.burst(effects[RING]!, x, y, z, 0, 1, 0, seed + 1, 3.2, Math.round(16 * look.sparks), -1, Number.NaN, Infinity, 2.2);
        if (effects[SPARKS]! >= 0) details.burst(effects[SPARKS]!, x, y, z, lx, ly, lz, seed + 2, 2.6, Math.round(14 * look.sparks), -1, Number.NaN, Infinity, 1.8, 1.3);
      }
      if (f.settings.viewKick) {
        for (const body of [guard, by]) if (body >= 0) this.stops.hold(body, PARRY_STOP, body === s.driving ? s.tickClock : f.remote.tick);
        if (mine) {
          this.kick = PARRY_KICK;
          this.aside = 0;
          this.kickAt = f.nowMs;
        }
      }
      felt(PARRY_SHAKE);
    } else if (what === GUARD_BLOCKED) {
      this.moments.push({ move: "block", x, y, z });
      if (this.arcs.on && effects[METAL]! >= 0) for (const way of [1, -1]) details.burst(effects[METAL]!, x, y, z, lx * way, ly * way + 0.2, lz * way, seed + way, 0.22, Math.max(2, Math.round(5 * look.sparks)), -1, Number.NaN, Infinity, 0.45, 0.7);
      if (mine) seen(shake, BLOCK_SHAKE, f.nowMs);
    } else if (what === GUARD_BROKEN) {
      this.moments.push({ move: "broken", x, y, z });
      if (this.arcs.on) {
        this.arcs.flash(x, y, z, FLASH_BROKEN, 1, f.sceneMs);
        if (effects[METAL]! >= 0) details.burst(effects[METAL]!, x, y, z, 0, -0.4, 0, seed, 0.35, Math.round(14 * look.sparks), -1, Number.NaN, Infinity, 0.5, 1.2);
        if (effects[SPARKS]! >= 0) details.burst(effects[SPARKS]!, x, y, z, lx, ly, lz, seed + 1, 1.6, Math.round(6 * look.sparks));
      }
      felt(BROKEN_SHAKE);
    }
  }

  /**
   * The body whose blade passes nearest (x, y, z) through its blow's window, within BLADES: its entity, or -1. `near`
   * has the tick of the blow it is nearest on and the way its tip goes there.
   */
  private wielder(x: number, y: number, z: number): number {
    let best = -1, least = BLADES;
    for (const [id, swing] of this.bodies) {
      const cut = swing.cut, hit = cut?.lit && cut.timing.hit;
      if (!cut || !hit || swing.frame < this.frame - 12) continue;
      const path = pathOf(swing.anim, cut, swing.held, swing.blade);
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

  /** The details' effects a blade's moves throw, found once for each details. */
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
    const seed = seedOf(t.x, t.z, f.sceneMs);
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
    const act = state.action & 7, word = wieldWord(state), cut = cutOf(anim, wield, act, word), recent = swing.frame >= this.frame - 2;
    swing.frame = this.frame;
    if (swing.cut !== cut || swing.start !== state.actionStart) {
      // The arc of the move before fades on behind this one: a cut chained in time begins before it has faded.
      if (recent && swing.cut?.lit) {
        swing.after = swing.cut;
        swing.afterTimed = swing.timed;
        swing.afterTick = swing.tick;
        swing.afterClock = swing.clock;
        swing.afterSword.set(swing.sword);
        swing.afterPlace.set(swing.place);
        swing.afterRoot.set(swing.root);
      }
      swing.cut = cut;
      swing.start = state.actionStart;
      swing.slammed = swing.shown = false;
      swing.glinted = 0;
    }
    swing.anim = anim;
    swing.held = held;
    swing.blade = blade;
    swing.own = own;
    swing.clock = tick;
    swing.tick = ticksInto(tick, state.actionStart);
    swing.timed = cut ? timedOf(cut, act, word) : TIMED_NOT;
    swing.glint = -1;
    swing.gather = 0;
    swing.sword.set(sword);
    swing.place.set(place);
    for (let k = 0; k < 3; k++) swing.root[k] = solved.pos[k]!;
    for (let k = 0; k < 4; k++) swing.root[3 + k] = solved.rot[k]!;
    swing.far = Math.hypot(sword[0]! - f.cam.x, sword[1]! - f.cam.y, sword[2]! - f.cam.z);
    if (act === ACT_COOL) this.reeled(f, swing, wordStep(word));
    if (!cut) {
      if (swing.after) this.drawing.push(swing);
      return;
    }
    this.glints(swing, cut, wield);
    this.drawing.push(swing);
    if (cut.lit) {
      const path = pathOf(anim, cut, held, blade);
      if (!swing.slammed && path.ground >= 0 && swing.tick >= path.ground && swing.tick < path.ground + 6) {
        swing.slammed = true;
        this.slam(f, swing, cut);
      }
    }
    // A sweep let go on a glint flashes from its blade as it goes, and each glint of a wind-up begins with a flash of its own.
    if (cut.move === "perfect" && !swing.shown && swing.tick < 3) {
      swing.shown = true;
      this.perfect(f, swing, FLASH_PERFECT);
    }
    const sweep = wield.actions.wield?.sweep;
    if (cut.move === "wind" && sweep && swing.glint >= 0) {
      const count = glintTicks(sweep).filter((g) => g <= swing.tick).length;
      if (count > swing.glinted) {
        swing.glinted = count;
        this.perfect(f, swing, FLASH_GLINT);
      }
    }
    const heard = this.spare.pop() ?? { id: 0, move: "", start: 0, tick: 0, x: 0, y: 0, z: 0, cues: cut.cues, timed: 0, wind: -1 };
    heard.id = holder;
    heard.move = cut.move;
    heard.cues = cut.cues;
    heard.timed = swing.timed;
    heard.start = swing.start;
    heard.tick = swing.tick;
    const full = sweep?.wind.timing.frames ?? 1;
    heard.wind = cut.move === "wind" && sweep ? (swing.tick < full ? swing.tick / full : 1 + Math.min(1, (swing.tick - full) / (sweep.most - full))) : -1;
    const middle = (blade.from + blade.to) / 2;
    heard.x = sword[0]! + sword[9]! * middle;
    heard.y = sword[1]! + sword[10]! * middle;
    heard.z = sword[2]! + sword[11]! * middle;
    this.swings.push(heard);
  }

  /**
   * What runs up the blade of `swing`, playing `cut`: a glint from each tick a cut's timing names, and a quicker one as a
   * cut chained in time begins; through a wind-up, the light it gathers and a large glint where a release is perfect;
   * through a toss, a glint at the tip each time the blade turns over.
   */
  private glints(swing: Swing, cut: Cut, wield: WieldFacet): void {
    const s = swing.tick, sweep = wield.actions.wield?.sweep;
    swing.big = 1;
    if (cut.move === "wind" && sweep) {
      const full = sweep.wind.timing.frames;
      // A faint glow as it winds, which grows as it is held.
      swing.gather = 0.15 + 0.4 * smooth(s / full) + 0.45 * Math.min(1, Math.max(0, (s - full) / (sweep.most - full)));
      const at = glintAt(sweep, s);
      if (at >= 0) {
        // On at once and whole, so a release can be timed on its first frame, and gone as the rules' window shuts.
        swing.glint = at;
        swing.glintShows = at < 0.8 ? 1 : (1 - at) / 0.2;
        swing.big = WIND_GLINT;
        swing.gather = Math.min(1, swing.gather + 0.35 * (1 - at));
      }
      return;
    }
    const flight = cut.move === "toss" ? cut.timing.regrip : undefined;
    if (flight && s >= flight.from && s < flight.to) {
      // Its flat catches the light twice a turn.
      const turned = ((s - flight.from) / (flight.to - flight.from)) * flight.turns;
      swing.glint = 1;
      swing.glintShows = 0.3 + 0.7 * Math.abs(Math.cos(Math.PI * turned));
      swing.big = TOSS_GLINT;
      return;
    }
    for (const from of cut.timing.glints ?? []) if (s >= from && s < from + GLINT_RUN) swing.glint = (s - from) / GLINT_RUN;
    // A cut chained in time begins with one of its own, quicker.
    if (swing.timed !== TIMED_NOT && s < GLINT_JOINED) swing.glint = s / GLINT_JOINED;
    // It swells and goes as it runs.
    if (swing.glint >= 0) swing.glintShows = Math.sin(Math.PI * Math.min(1, swing.glint * 1.15)) ** 0.5;
  }

  /** A flash of kind `kind` (FLASH_) at the middle of the blade: as a sweep is let go on a glint, with a cold burst, or as a glint begins. */
  private perfect(f: Frame, swing: Swing, kind: number): void {
    const scene = this.scene, m = swing.sword, size = swing.place[4]!, d = ((swing.blade.from + swing.blade.to) / 2) * size;
    const x = m[0]! + m[9]! * d, y = m[1]! + m[10]! * d, z = m[2]! + m[11]! * d;
    if (!scene || !this.arcs.on) return;
    this.arcs.flash(x, y, z, kind, size, f.now);
    if (kind !== FLASH_PERFECT) return;
    const effects = this.thrown(scene), seed = seedOf(x, z, f.now);
    if (effects[FLASH]! >= 0) scene.details.burst(effects[FLASH]!, x, y, z, 0, 1, 0, seed, 2, 1);
    if (effects[RING]! >= 0) scene.details.burst(effects[RING]!, x, y, z, 0, 1, 0, seed + 1, 2.6, Math.round(12 * arcLook(f.tier).sparks), -1, Number.NaN, Infinity, 1.8);
  }

  /** A wielder thrown by a parry, or reeling from a heavy blow, as its recovery begins: dust at its feet, and its rider's view shaken. */
  private reeled(f: Frame, swing: Swing, step: number): void {
    if (swing.shown || (step !== RECOVER_THROWN && step !== RECOVER_REEL)) return;
    swing.shown = true;
    const scene = this.scene, p = swing.place;
    if (swing.own) seen(scene?.fx?.blasts.shake, step === RECOVER_THROWN ? THROWN_SHAKE : REEL_SHAKE, this.nowMs);
    if (!scene || !this.arcs.on) return;
    const effects = this.thrown(scene), look = arcLook(f.tier);
    if (effects[DUST]! >= 0 && look.dust > 0) scene.details.burst(effects[DUST]!, p[0]!, f.world.hf.heightAt(p[0]!, p[2]!) + 0.05, p[2]!, 0, 1, 0, seedOf(p[0]!, p[2]!, f.now), 4, look.dust);
  }

  /** The pass has told every sword: the crescents, then the arcs, the rider's own first and then the nearest, as many as the tier draws. */
  end(): void {
    // A crescent is a reward, and takes its cards before the arcs.
    for (const fl of this.flights) if (fl.shows > 0) this.arcs.crescent(fl.px, fl.py, fl.pz, fl.dx, fl.dz, fl.c.width, fl.shows, fl.flown);
    const drawing = this.drawing;
    drawing.sort((a, b) => (a.own === b.own ? a.far - b.far : a.own ? -1 : 1));
    for (const swing of drawing) {
      const cut = swing.cut, size = swing.place[4]!;
      if (cut?.lit) this.arcs.swing(swing.anim, swing.held, swing.blade, cut, swing.tick, swing.timed, swing.sword, swing.root, swing.place);
      if (swing.gather > 0) this.arcs.gather(swing.sword, swing.blade, size, swing.gather);
      if (swing.glint >= 0) this.arcs.glint(swing.sword, swing.blade, size, swing.glint, swing.glintShows, swing.big);
    }
    // The arcs of moves given way to, behind the ones that took their place.
    for (const swing of drawing) {
      const after = swing.after;
      if (!after) continue;
      const tick = swing.afterTick + (swing.clock - swing.afterClock);
      const cards = this.arcs.swing(swing.anim, swing.held, swing.blade, after, tick, swing.afterTimed, swing.afterSword, swing.afterRoot, swing.afterPlace, swing.afterTick);
      if (cards === 0 && tick > swing.afterTick + 2) swing.after = null;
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
    const seed = seedOf(x, z, f.now);
    if (effects[DUST]! >= 0 && look.dust > 0) details.burst(effects[DUST]!, tx, y + 0.05, tz, 0, 1, 0, seed, 5, look.dust);
    if (effects[FLASH]! >= 0) details.burst(effects[FLASH]!, tx, y + 0.5, tz, 0, 1, 0, seed, 1.5, 1);
    if (effects[SPARKS]! >= 0) details.burst(effects[SPARKS]!, tx, y + 0.3, tz, dx * 0.5, 0.86, dz * 0.5, seed, 2.6, Math.round(8 * look.sparks), -1, Number.NaN, Infinity, 1.6, 1.3);
    if (!swing.own && swing.far < SHAKES) scene.fx?.blasts.shake.add(cut.feel.shakeGround * (1 - swing.far / SHAKES) ** 2, this.nowMs);
  }
}

