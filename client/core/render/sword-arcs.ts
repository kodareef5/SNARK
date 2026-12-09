// The light along a wielded blade's path (planning/workstreams/greatsword.md, "Second pass: energy"): a crescent of cold
// light that follows the blade through a blow and fades behind it, the mark its tip leaves in the ground, and the light
// both throw on what is near. It comes with the heavy things' code (heavy-late.ts) and adds no shader and no pass.
//
// A blow's path is baked once from its clip (wield-cuts.ts) in its wielder's own space. Each frame it is carried into
// the world by its wielder as drawn: what takes the clip's hips at this tick onto the drawn hips takes the whole path
// with them, so a body leaning on a slope leans its crescent too. Then its newest lengths are pulled onto the blade as
// drawn, so the crescent's head is the blade whatever else moves the head.
//
// The crescent is ribbons (DETAIL_WIRE cards with no light of their own, shown as a display shows them, so they read
// the same at noon and at midnight) laid along the path, tail to head: bands of blue in the plane the blade swept, thin
// bright lines of speed, a white rim along the tip's way, and a dark line outside the rim that holds it against bright
// sand. Over them a little light is added (DETAIL_GLOW), which a tier with bloom spreads.
//
// The bands lie in the plane the blade swept, so an eye near that plane sees them as a hairline: a rider's eye is,
// for a cut that passes over or across its own mount. There the path is drawn as a tube of light that faces the eye,
// in the bands' place.
//
// A cut chained in time draws all of it wider, longer and brighter, with a second pale line past its tip. A glint is a
// small star that runs up the blade's edge at the ticks a cut's timing names.

import type { CreatureAnim } from "../../../shared/anim/creature.ts";
import { Pose } from "../../../shared/anim/clip.ts";
import type { Rig } from "../../../shared/anim/rigs.ts";
import { Solved } from "../../../shared/anim/skeleton.ts";
import { quatMulConj, quatRotate } from "../../../shared/math/quat.ts";
import { detCos, detSin } from "../../../shared/math/scalar.ts";
import type { HeldLocal } from "../../../shared/sim/heavy.ts";
import { TIERS, forTouch, tierOf, type Tier } from "../assets/tiers.ts";
import { BAKE_STEP, PATH_FAST, TIMED_NOT, pathAt, pathEnd, pathGone, pathOf, swordAt, type Cut } from "../wield-cuts.ts";
import type { Camera } from "./camera.ts";
import { BLAST_BY_DAY, type FireLights } from "./fire-lights.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_GLOW, DETAIL_POOL, DETAIL_TIRE, DETAIL_WIRE, DRAW_BLEND, GLOW_STEPS, type FramePacket } from "./packet.ts";
import type { Frame } from "./pass.ts";
import { VehicleCards } from "./vehicle-cards.ts";

/** Ticks a lit point of the path takes to fade. */
export const ARC_FADE = 8;
/** All the arcs and marks together take at most one part in this many of a tier's detail pool. */
export const ARC_SHARE = 8;

/** What a tier draws of a blow. */
export interface ArcLook {
  /** Arcs drawn at once, the cards each may take, and the lengths its path is cut into. */
  readonly arcs: number;
  readonly cards: number;
  readonly segments: number;
  /** Bands of blue inside the rim, lines of speed, and how many lengths one card of added light covers (0 for none). */
  readonly bands: number;
  readonly lines: number;
  readonly glow: number;
  /** Cards a mark in the ground takes, puffs of dust a slam throws, lights thrown, and the size of its sparks. */
  readonly scar: number;
  readonly dust: number;
  readonly lights: number;
  readonly sparks: number;
}

export const ARC_LOOKS: Readonly<Record<Tier["name"], ArcLook>> = {
  lowpoly: { arcs: 1, cards: 32, segments: 7, bands: 1, lines: 0, glow: 0, scar: 0, dust: 0, lights: 0, sparks: 0.5 },
  medium: { arcs: 2, cards: 70, segments: 11, bands: 2, lines: 0, glow: 2, scar: 6, dust: 4, lights: 1, sparks: 1 },
  high: { arcs: 3, cards: 126, segments: 16, bands: 2, lines: 2, glow: 2, scar: 9, dust: 8, lights: 2, sparks: 1.5 },
  ultra: { arcs: 4, cards: 190, segments: 20, bands: 2, lines: 3, glow: 1, scar: 13, dust: 12, lights: 2, sparks: 2 },
};

/** What `tier` draws of a blow: a touch-first device draws as low poly does, whatever its tier. */
export function arcLook(tier: Tier): ArcLook {
  const whole = tierOf(tier.name);
  return ARC_LOOKS[tier !== whole && forTouch(whole, true) === tier ? "lowpoly" : tier.name];
}

const SEGMENTS_MOST = Math.max(...Object.values(ARC_LOOKS).map((l) => l.segments));
const MOST_POOL = Math.max(...TIERS.map((t) => t.details.pool));
/** Marks in the ground kept at once, the seconds one shows, and the seconds its light lasts. */
const SCARS = 6;
export const SCAR_SECONDS = 2.5;
const SCAR_HOT = 2;
/** Metres a mark is long and wide, by halves. */
export const SCAR_LONG = 3.6;
const SCAR_WIDE = 0.36;
/** Crosses of light kept at once where blows land, the cards one takes, and the seconds it lasts. */
const CUTS = 4, CUT_CARDS = 7;
export const CUT_SECONDS = 0.17;

/** Metres each way: the rim's width at its head, the dark line outside it, a line of speed, and the added light. */
const RIM = 0.2, OUTLINE = 0.2, LINE = 0.045, HALO = 0.5;
/** By how well a cut was chained (wield-cuts.ts TIMED_): how many times as wide its lines are, as long its light lasts, and as much its bands show. */
const TIMED_WIDE = [1, 1.45, 1.8], TIMED_LONG = [1, 1.25, 1.4], TIMED_SHOWS = [1, 1.3, 1.5];
/** The share of the blade past its tip a timed cut's second line runs at, for each step of how well it was chained. */
const ECHO = 0.07;
/** Metres each way the tube of light reaches where the swept plane is seen from its edge. It is soft, and half that wide to the eye. */
const TUBE = 1.6;
/**
 * How the eye faces the swept plane, as the cosine of the angle from the plane's normal: from FACED on there is no
 * tube, at EDGE_ON and under all of it, and under THIN the bands go, which are a hairline by then.
 */
const FACED = 0.32, EDGE_ON = 0.1, THIN = 0.25;
/** The cards a glint takes. */
export const GLINT_CARDS = 5;
/** Glints drawn at once, the metres a glint's star is long each way, and its light as the eye sees it a metre off by night. */
const GLINTS = 4, GLINT_LONG = 0.8, GLINT_LIGHT = 3;
/** Metres from the sword's middle line toward its cutting edge a glint and the edge's light run at. */
const EDGE_OUT = 0.55;
/** Ticks after the blade has stopped over which the bands go, ahead of the rim. */
const BANDS_GO = 4;
/** Metres of path under which nothing is drawn. */
const SHORT = 0.3;
/** Pixels no ribbon is drawn thinner than. */
const PIXELS = 1.25;
/** The power of what is left of its life a lit point dims by: 2 leaves a slow blade's crescent too short. */
const DIMS = 1.4;
/** Ticks old up to which a point of the path is pulled toward the blade as drawn. */
const PULLED = 3;
/** Ticks about a blow's fastest tick its flare shows. */
const FLARE = 2.5;
/** A blade's light as the eye sees it a metre off by night, and a slam's flash, which lasts FLASH seconds. */
const BLADE_LIGHT = 6, SLAM_LIGHT = 40, FLASH = 0.25;
/** The colour of the light they throw. */
const LIGHT = [0.6, 0.86, 1] as const;

const word = (r: number, g: number, b: number): number => (r | (g << 8) | (b << 16) | (255 << 24)) >>> 0;
/** Colours as bytes, red lowest: the rim, the pale and the full blue of the bands, the deep blue of the tail, and the dark line. */
const WHITE = word(238, 250, 255), ICE = word(170, 232, 255), CYAN = word(70, 198, 255), DEEP = word(36, 132, 250), INK = word(3, 8, 34);

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** The colour `t` of the way from `a` to `b`. */
function mixed(a: number, b: number, t: number): number {
  const k = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const c = (shift: number): number => Math.round(((a >>> shift) & 255) + (((b >>> shift) & 255) - ((a >>> shift) & 255)) * k) << shift;
  return (c(0) | c(8) | c(16) | (255 << 24)) >>> 0;
}

/** A pose and its solving for one rig, kept: the clip's sword at a frame's tick is worked out in them. */
const scratch = new WeakMap<Rig, { pose: Pose; solved: Solved }>();

export class SwordArcs extends VehicleCards {
  /** Whether anything is drawn (passes.ts "arcs"). */
  on = true;
  /** For a test: arcs drawn this frame, and the first one's rim from tail to head, three numbers a point, in the world. */
  arcs = 0;
  readonly rim = new Float64Array((SEGMENTS_MOST + 1) * 3);
  rimPoints = 0;
  /** For a test: how much the first arc of the frame shows, as the square metres of its cards each by the share of it shown, and glints drawn. */
  shine = 0;
  glints = 0;
  private shown = 0;

  private look: ArcLook = ARC_LOOKS.high;
  private pool = MOST_POOL;
  /** Cards the arc being drawn may still take. */
  private left = 0;
  private readonly eye = new Float64Array(3);
  /** A metre's share of the view's height at a metre off, times PIXELS. */
  private pixel = 0;
  private now = 0;
  /** The turn and move that carry a point of the path into the view, as nine numbers and three. */
  private readonly turn = new Float64Array(9);
  private readonly move = new Float64Array(3);
  private readonly baked = new Float64Array(12);
  private readonly both = new Float64Array(6);
  private readonly q = new Float64Array(4);
  private readonly v = new Float64Array(3);
  /** Each point along the lit path, tail to head: the guard and the tip from the eye, its age, and how much of it shows. */
  private readonly guard = new Float64Array((SEGMENTS_MOST + 1) * 3);
  private readonly tip = new Float64Array((SEGMENTS_MOST + 1) * 3);
  private readonly age = new Float64Array(SEGMENTS_MOST + 1);
  private readonly shows = new Float64Array(SEGMENTS_MOST + 1);
  private readonly far = new Float64Array(SEGMENTS_MOST + 1);
  /** At each point, how much of the tube shows, 1 where the eye sees the swept plane from its edge, and how much of the bands. */
  private readonly edgy = new Float64Array(SEGMENTS_MOST + 1);
  private readonly faced = new Float64Array(SEGMENTS_MOST + 1);
  /** Lengths the arc being drawn is cut into. */
  private nodes = 0;
  /** The lights this frame's arcs throw: where from the eye, and how strong. */
  private readonly lit = new Float64Array(4 * 4);
  private lights = 0;
  /** The marks kept: where in the world, the way each lies, and when it was made (ms). */
  private readonly scars = new Float64Array(SCARS * 6).fill(-Infinity);
  private nextScar = 0;
  /** The crosses kept: where in the world, the unit way the blade went, and when it landed (ms). */
  private readonly cuts = new Float64Array(CUTS * 7).fill(-Infinity);
  private nextCut = 0;

  constructor() {
    super(Math.max(...Object.values(ARC_LOOKS).map((l) => l.arcs * l.cards + SCARS * l.scar)) + CUTS * CUT_CARDS + GLINTS * GLINT_CARDS);
  }

  /** Cards there is room for: the tier's share of its pool, across every arc and mark. */
  private room(): number {
    return Math.min(this.cards.length / DETAIL_FLOATS, Math.floor(this.pool / ARC_SHARE)) - this.count;
  }

  /** A new frame's cards, as `f`'s tier draws them, with the marks still showing. */
  start(f: Frame): void {
    super.begin();
    this.arcs = this.rimPoints = this.lights = this.shine = this.glints = this.shown = 0;
    this.look = arcLook(f.tier);
    this.pool = f.tier.details.pool;
    this.eye[0] = f.cam.x;
    this.eye[1] = f.cam.y;
    this.eye[2] = f.cam.z;
    this.pixel = (PIXELS * 2 * Math.tan(f.cam.fovY / 2)) / Math.max(1, f.viewHeight);
    this.now = f.now;
    if (!this.on) return;
    this.marks(f);
    this.crosses();
  }

  /**
   * The arc of one blow: `cut` of the creature `anim` plays, which holds its sword as `held` and cuts along `blade` of
   * it, at tick `tick` of the blow (fractional), chained as `timed` says (TIMED_). `drawn` is the sword as drawn in the
   * world (heldIn), `root` its wielder's hips as drawn, in its own space, the place then the turn, and `place` its
   * wielder's x, y, z, yaw and size. Returns the cards it made: none before the path is lit, once it has faded, or
   * past the tier's arcs.
   */
  swing(anim: CreatureAnim, held: HeldLocal, blade: { readonly from: number; readonly to: number }, cut: Cut, tick: number, timed: number, drawn: Float64Array, root: Float64Array, place: Float64Array): number {
    const size = place[4]!;
    if (!this.on || this.arcs >= this.look.arcs) return 0;
    const path = pathOf(anim, cut, held, blade), last = pathEnd(path);
    const wide = TIMED_WIDE[timed] ?? 1, fade = ARC_FADE * (TIMED_LONG[timed] ?? 1), more = TIMED_SHOWS[timed] ?? 1;
    if (tick < path.from || tick >= last + fade) return 0;
    const head = Math.min(tick, last), tail = Math.max(path.from, tick - fade);
    const from = pathGone(path, tail), long = pathGone(path, head) - from;
    if (long * size < SHORT) return 0;
    const before = this.count, look = this.look, shown = this.shown;
    this.left = Math.min(look.cards, this.room());
    this.carry(anim, cut, held, tick, root, place);
    // How far the blade as drawn is from where the clip has it now: its guard, then its tip.
    const b = this.baked, pull = this.both;
    for (let j = 0; j < 3; j++) {
      pull[j] = b[j]! + b[9 + j]! * blade.from;
      pull[3 + j] = b[j]! + b[9 + j]! * blade.to;
    }
    this.seen(pull, 0, pull, 0);
    this.seen(pull, 3, pull, 3);
    const gx = drawn[0]! + drawn[9]! * blade.from * size - this.eye[0]! - pull[0]!, gy = drawn[1]! + drawn[10]! * blade.from * size - this.eye[1]! - pull[1]!, gz = drawn[2]! + drawn[11]! * blade.from * size - this.eye[2]! - pull[2]!;
    const tx = drawn[0]! + drawn[9]! * blade.to * size - this.eye[0]! - pull[3]!, ty = drawn[1]! + drawn[10]! * blade.to * size - this.eye[1]! - pull[4]!, tz = drawn[2]! + drawn[11]! * blade.to * size - this.eye[2]! - pull[5]!;
    // The lit path cut into equal lengths, so a fast blade's crescent bends as smoothly as a slow one's.
    const n = look.segments, hit = cut.timing.hit ?? [path.from, last];
    const guard = this.guard, tip = this.tip, both = this.both;
    let at = Math.max(0, Math.floor((tail - path.from) / BAKE_STEP));
    for (let k = 0; k <= n; k++) {
      const s = from + (long * k) / n;
      while (at < path.count - 2 && path.along[at + 1]! < s) at++;
      const step = path.along[at + 1]! - path.along[at]!;
      const u = k === n ? head : path.from + (at + (step > 1e-9 ? Math.min(1, Math.max(0, (s - path.along[at]!) / step)) : 0)) * BAKE_STEP;
      pathAt(path, u, both, 0);
      this.seen(both, 0, guard, k * 3);
      this.seen(both, 3, tip, k * 3);
      this.age[k] = (tick - u) / fade;
      const w = smooth(1 - (tick - u) / PULLED);
      guard[k * 3] = guard[k * 3]! + gx * w;
      guard[k * 3 + 1] = guard[k * 3 + 1]! + gy * w;
      guard[k * 3 + 2] = guard[k * 3 + 2]! + gz * w;
      tip[k * 3] = tip[k * 3]! + tx * w;
      tip[k * 3 + 1] = tip[k * 3 + 1]! + ty * w;
      tip[k * 3 + 2] = tip[k * 3 + 2]! + tz * w;
      // Lit from a little before the blow lands to a little after, and only where the blade is fast.
      const opens = hit[0] > path.from ? smooth((u - path.from) / (hit[0] - path.from)) : 1, shuts = last > hit[1] ? smooth((last - u) / (last - hit[1])) : 1;
      this.shows[k] = opens * shuts * smooth(((step / BAKE_STEP) * size) / PATH_FAST);
      this.far[k] = s;
    }
    // While the blade is the crescent's head, the head is the blade as drawn to the last bit: the path between two of
    // its baked samples is a straight line, a hair off a fast blade's curve.
    if (tick <= last) {
      for (let j = 0; j < 3; j++) {
        guard[n * 3 + j] = drawn[j]! + drawn[9 + j]! * blade.from * size - this.eye[j]!;
        tip[n * 3 + j] = drawn[j]! + drawn[9 + j]! * blade.to * size - this.eye[j]!;
      }
    }
    if (this.arcs === 0) {
      for (let k = 0; k <= n; k++) for (let j = 0; j < 3; j++) this.rim[k * 3 + j] = tip[k * 3 + j]! + this.eye[j]!;
      this.rimPoints = n + 1;
    }
    let tubes = 0, banded = 0;
    for (let k = 0; k <= n; k++) {
      // The plane's normal is across the blade and the path. The eye's ray to the point is the point itself.
      const a = k * 3, p = Math.max(0, k - 1) * 3, q = Math.min(n, k + 1) * 3;
      const bx = tip[a]! - guard[a]!, by = tip[a + 1]! - guard[a + 1]!, bz = tip[a + 2]! - guard[a + 2]!;
      const px = tip[q]! - tip[p]!, py = tip[q + 1]! - tip[p + 1]!, pz = tip[q + 2]! - tip[p + 2]!;
      const nx = by * pz - bz * py, ny = bz * px - bx * pz, nz = bx * py - by * px;
      const faces = Math.abs(nx * tip[a]! + ny * tip[a + 1]! + nz * tip[a + 2]!) / (Math.hypot(nx, ny, nz) * Math.hypot(tip[a]!, tip[a + 1]!, tip[a + 2]!) || 1);
      this.edgy[k] = 1 - smooth((faces - EDGE_ON) / (FACED - EDGE_ON));
      this.faced[k] = smooth(faces / THIN);
      if (k > 0 && this.edgy[k]! >= 0.02) tubes++;
      if (k > 0 && this.faced[k]! >= 0.02) banded++;
    }
    this.arcs++;
    const seed = cut.timing.frames * 0.37 + cut.side * 1.9;
    this.nodes = n;
    // The cards left after the rim, its dark line, its light and the blade's own are spent on the rest, the most
    // telling first: the bands, the tube, a timed cut's second line, the tube's core, then each line of speed.
    let spare = this.left - 2 * n - 5 - (look.glow > 0 ? Math.ceil(n / look.glow) : 0);
    const takes = (cards: number): boolean => cards <= spare && ((spare -= cards), true);
    const bands = takes((look.bands > 1 ? 2 : 1) * banded), tube = takes(tubes), echo = timed > TIMED_NOT && look.bands > 1 && takes(n), core = look.bands > 1 && takes(tubes);
    let lines = 0;
    while (lines < look.lines && takes(n)) lines++;
    // Tail to head within each layer, and the layers from what is under to what is over: the added light first, so
    // the dark line darkens it too.
    if (look.glow > 0) for (let k = 0; k < n; k += look.glow) this.haloed(k, Math.min(n, k + look.glow), wide, more);
    for (let k = 0; k < n; k++) this.rimmed(k, 1, RIM * wide, OUTLINE, INK, 0.85, 255, 1.7);
    // Behind a blade that has stopped, in the ground or at its blow's end, the bands go first and leave the rim.
    const stays = (1 - smooth((tick - path.still) / BANDS_GO)) * more;
    if (bands && look.bands > 1) for (let k = 1; k <= n; k++) this.band(k, 0.5, 0.3, mixed(ICE, CYAN, 0.5), 0.36 * stays * (1 - this.age[k]!) * this.faced[k]!);
    for (let k = 1; bands && k <= n; k++) {
      const colour = mixed(CYAN, DEEP, 0.9 * this.age[k]!), faced = this.faced[k]!;
      if (look.bands > 1) this.band(k, 0.84, 0.3, colour, 0.55 * stays * faced);
      else this.band(k, 0.74, 0.4, colour, 0.55 * stays * faced);
    }
    // Seen from nearer the plane's edge, the tube: blue and wide, with a paler core in it.
    for (let k = 1; tube && k <= n; k++) {
      const edge = this.edgy[k]!;
      if (edge < 0.02) continue;
      this.tube(k, 0.94, TUBE * wide, mixed(CYAN, DEEP, 0.9 * this.age[k]!), 0.85 * edge);
      if (core) this.tube(k, 0.97, 0.5 * TUBE * wide, ICE, 0.7 * edge);
    }
    // A cut chained in time has a second, paler line out past its tip.
    if (echo) for (let k = 0; k < n; k++) this.rimmed(k, 1 + ECHO * timed, 0, RIM * 0.5, ICE, 0.8, 200, 1.3);
    for (let line = 0; line < lines; line++) {
      const share = [0.9, 0.72, 0.5][line]!;
      for (let k = 0; k < n; k++) {
        // Broken into streaks that stay where they are on the path as the blade goes on.
        const streak = smooth((0.5 + 0.5 * Math.sin(1.9 * this.middle(this.far, k) + 2.4 * line + seed) - 0.12) / 0.4);
        this.rimmed(k, share, 0, LINE, line === 0 ? WHITE : ICE, 0.85 * streak, 180, 1);
      }
    }
    for (let k = 0; k < n; k++) this.rimmed(k, 1, 0, RIM * wide, WHITE, 1, 150, 1.5);
    // The blade itself while it is the crescent's head, and the flare as it moves fastest.
    const live = this.shows[n]!;
    if (tick <= last && live > 0.02) this.edge(n, drawn, size, live, look.glow > 0);
    const flare = 1 - Math.abs(tick - path.peak) / FLARE;
    if (flare > 0 && tick <= last) this.flare(tip[n * 3]!, tip[n * 3 + 1]!, tip[n * 3 + 2]!, flare, look.glow > 0, 1.5 * wide);
    if (this.lights < look.lights) {
      // Its light is at the blade's middle, and goes as the crescent's head does.
      const o = this.lights++ * 4, h = n * 3, strength = (tick <= last ? live : live * (1 - (tick - last) / fade) ** 2) * BLADE_LIGHT * more;
      for (let j = 0; j < 3; j++) this.lit[o + j] = (guard[h + j]! + tip[h + j]!) / 2;
      this.lit[o + 3] = strength;
    }
    if (this.arcs === 1) this.shine = this.shown - shown;
    return this.count - before;
  }

  /**
   * A glint on the sword drawn as `drawn` (heldIn, in the world), of a wielder `size` times its kind's: a small star
   * `along` of the way up the cutting edge of `blade`, `shows` of it, and its light on what is near.
   */
  glint(drawn: Float64Array, blade: { readonly from: number; readonly to: number }, size: number, along: number, shows: number): void {
    if (!this.on || this.glints >= GLINTS) return;
    this.glints++;
    this.left = Math.min(GLINT_CARDS, this.room());
    const d = (blade.from + (blade.to - blade.from) * along) * size, e = EDGE_OUT * size, eye = this.eye;
    const x = drawn[0]! + drawn[9]! * d - drawn[6]! * e - eye[0]!, y = drawn[1]! + drawn[10]! * d - drawn[7]! * e - eye[1]!, z = drawn[2]! + drawn[11]! * d - drawn[8]! * e - eye[2]!;
    // A spike along the blade and a shorter one across it, white whatever the hour, then the star of light over them.
    const long = GLINT_LONG * size * (0.6 + 0.4 * shows), thin = Math.max(0.05 * size, 1.2 * Math.hypot(x, y, z) * this.pixel);
    let px = drawn[10]! * z - drawn[11]! * y, py = drawn[11]! * x - drawn[9]! * z, pz = drawn[9]! * y - drawn[10]! * x;
    const pl = Math.hypot(px, py, pz);
    if (pl > 1e-9) {
      px /= pl;
      py /= pl;
      pz /= pl;
      this.card(x, y, z, drawn[9]! * long, drawn[10]! * long, drawn[11]! * long, px * thin, py * thin, pz * thin, WHITE, DETAIL_POOL, 70, shows);
      this.card(x, y, z, px * long * 0.55, py * long * 0.55, pz * long * 0.55, drawn[9]! * thin, drawn[10]! * thin, drawn[11]! * thin, WHITE, DETAIL_POOL, 70, shows);
    }
    this.flare(x, y, z, shows, this.look.glow > 0, GLINT_LONG * size);
    if (this.lights < this.look.lights) {
      const o = this.lights++ * 4;
      this.lit[o] = x;
      this.lit[o + 1] = y;
      this.lit[o + 2] = z;
      this.lit[o + 3] = GLINT_LIGHT * shows;
    }
  }

  /**
   * A blade's tip came down at (x, y, z) of the world, the blade lying along (dx, dz) across the ground: its mark is
   * drawn there from now, by a tier that draws marks.
   */
  scar(x: number, y: number, z: number, dx: number, dz: number, now: number): void {
    const l = Math.hypot(dx, dz), o = this.nextScar * 6, s = this.scars;
    this.nextScar = (this.nextScar + 1) % SCARS;
    s[o] = x;
    s[o + 1] = y;
    s[o + 2] = z;
    s[o + 3] = l > 1e-6 ? dx / l : 0;
    s[o + 4] = l > 1e-6 ? dz / l : 1;
    s[o + 5] = now;
  }

  /** A blade landed at (x, y, z) of the world going the unit way (wx, wy, wz): a cross of light there from now, along its way. */
  cut(x: number, y: number, z: number, wx: number, wy: number, wz: number, now: number): void {
    const o = this.nextCut * 7, c = this.cuts;
    this.nextCut = (this.nextCut + 1) % CUTS;
    c[o] = x;
    c[o + 1] = y;
    c[o + 2] = z;
    c[o + 3] = wx;
    c[o + 4] = wy;
    c[o + 5] = wz;
    c[o + 6] = now;
  }

  /** Hands `lights` what the frame's arcs and fresh marks throw, from the eye at `cam`. */
  readonly light = (lights: FireLights, cam: Camera): void => {
    if (!this.on) return;
    for (let k = 0; k < this.lights; k++) {
      const o = k * 4;
      lights.add(this.lit[o]!, this.lit[o + 1]!, this.lit[o + 2]!, this.lit[o + 3]!, LIGHT[0], LIGHT[1], LIGHT[2], BLAST_BY_DAY, 0, 0, true);
    }
    if (this.look.lights === 0) return;
    for (let k = 0; k < CUTS; k++) {
      const o = k * 7, u = (this.now - this.cuts[o + 6]!) / (1000 * CUT_SECONDS);
      if (u >= 0 && u < 1) lights.add(this.cuts[o]! - cam.x, this.cuts[o + 1]! - cam.y, this.cuts[o + 2]! - cam.z, SLAM_LIGHT * (1 - u) ** 3, LIGHT[0], LIGHT[1], LIGHT[2], BLAST_BY_DAY, 0, 0, true);
    }
    for (let k = 0; k < SCARS; k++) {
      const o = k * 6, age = (this.now - this.scars[o + 5]!) / 1000;
      if (age >= 0 && age < FLASH) lights.add(this.scars[o]! - cam.x, this.scars[o + 1]! + 0.5 - cam.y, this.scars[o + 2]! - cam.z, SLAM_LIGHT * (1 - age / FLASH) ** 3, LIGHT[0], LIGHT[1], LIGHT[2], BLAST_BY_DAY, 0, 0, true);
    }
  };

  /** Writes the cards and draws them, in the room the frame kept for them. */
  draw(f: Frame): void {
    if (this.count === 0) return;
    const first = f.packet.detailCount;
    this.write(f.packet);
    f.put.drawDetails(first, this.count, DRAW_BLEND, this.passes(f.cam));
  }

  /** In the order made: the dark under the blue under the white. */
  override write(p: FramePacket): void {
    const first = p.detailCount * DETAIL_FLOATS, words = this.count * DETAIL_FLOATS;
    for (let i = 0; i < words; i++) p.detailWords[first + i] = this.words[i]!;
    p.detailCount += this.count;
  }

  /**
   * Sets `turn` and `move` to what carries a point of `cut`'s baked path into the view, and `baked` to the clip's own
   * sword at `tick`: the clip's pose is worked out, and what takes its hips onto the hips as drawn (`root`), then its
   * wielder's own space into the world (`place`), takes every point with it.
   */
  private carry(anim: CreatureAnim, cut: Cut, held: HeldLocal, tick: number, root: Float64Array, place: Float64Array): void {
    const rig = anim.rig;
    let own = scratch.get(rig);
    if (!own) scratch.set(rig, (own = { pose: new Pose(rig.bones), solved: new Solved(rig.bones) }));
    swordAt(anim, cut, held, Math.min(tick, cut.timing.frames - 1), own.pose, own.solved, this.baked);
    const q = this.q, v = this.v, m = this.turn, clip = own.solved;
    const c = detCos(place[3]!), s = detSin(place[3]!), size = place[4]!;
    // The turn from the clip's hips to the drawn ones, then the body's yaw and size.
    quatMulConj(q, 0, root, 3, clip.rot, 0);
    for (let col = 0; col < 3; col++) {
      quatRotate(q, 0, col === 0 ? 1 : 0, col === 1 ? 1 : 0, col === 2 ? 1 : 0, v, 0);
      m[col] = size * (c * v[0]! + s * v[2]!);
      m[3 + col] = size * v[1]!;
      m[6 + col] = size * (c * v[2]! - s * v[0]!);
    }
    // The drawn hips' place, less the clip's turned onto them.
    quatRotate(q, 0, clip.pos[0]!, clip.pos[1]!, clip.pos[2]!, v, 0);
    const x = root[0]! - v[0]!, y = root[1]! - v[1]!, z = root[2]! - v[2]!;
    this.move[0] = place[0]! - this.eye[0]! + size * (c * x + s * z);
    this.move[1] = place[1]! - this.eye[1]! + size * y;
    this.move[2] = place[2]! - this.eye[2]! + size * (c * z - s * x);
  }

  /** The point at `from` of `p`, in its wielder's space, into `out` at `to`, from the eye. `out` may be `p`. */
  private seen(p: Float64Array, from: number, out: Float64Array, to: number): void {
    const m = this.turn, x = p[from]!, y = p[from + 1]!, z = p[from + 2]!;
    out[to] = m[0]! * x + m[1]! * y + m[2]! * z + this.move[0]!;
    out[to + 1] = m[3]! * x + m[4]! * y + m[5]! * z + this.move[1]!;
    out[to + 2] = m[6]! * x + m[7]! * y + m[8]! * z + this.move[2]!;
  }

  /** The mean of `values` at the two ends of length `k`. */
  private middle(values: Float64Array, k: number): number {
    return (values[k]! + values[k + 1]!) / 2;
  }

  /** How bright length `k` is: all of it at the head, less as it ages, and none where the path is not lit. Its first lengths come in from nothing. */
  private bright(k: number): number {
    const a = Math.min(1, Math.max(0, this.middle(this.age, k)));
    return this.middle(this.shows, k) * (1 - a) ** DIMS * smooth((k + 0.5) / 2.5);
  }

  /**
   * Length `k` of a ribbon that faces the eye, along the path `share` of the way from guard to tip: `half` metres wide
   * each way at the head, narrowing with age. With `beside` it lies outside a ribbon that wide, on the tip's side.
   * `gain` is how many times its brightness shows by, and `grey` its byte, under 255 for brighter than white.
   */
  private rimmed(k: number, share: number, beside: number, half: number, colour: number, shows: number, grey: number, gain: number): void {
    const g = this.guard, t = this.tip, a = k * 3, b = a + 3;
    const px = g[a]! + (t[a]! - g[a]!) * share, py = g[a + 1]! + (t[a + 1]! - g[a + 1]!) * share, pz = g[a + 2]! + (t[a + 2]! - g[a + 2]!) * share;
    const qx = g[b]! + (t[b]! - g[b]!) * share, qy = g[b + 1]! + (t[b + 1]! - g[b + 1]!) * share, qz = g[b + 2]! + (t[b + 2]! - g[b + 2]!) * share;
    let mx = (px + qx) / 2, my = (py + qy) / 2, mz = (pz + qz) / 2;
    const hx = (qx - px) / 2, hy = (qy - py) / 2, hz = (qz - pz) / 2;
    // Across both its length and the eye's ray to it.
    let wx = hy * mz - hz * my, wy = hz * mx - hx * mz, wz = hx * my - hy * mx;
    const wl = Math.hypot(wx, wy, wz);
    if (wl < 1e-9) return;
    const age = Math.min(1, Math.max(0, this.middle(this.age, k))), narrows = 1 - 0.6 * age, least = Math.hypot(mx, my, mz) * this.pixel;
    const wide = Math.max(half * narrows, beside > 0 ? 1.6 * least : least);
    wx /= wl;
    wy /= wl;
    wz /= wl;
    if (beside > 0) {
      // Out past the tip along the blade: seen from in the plane the blade swept, no side of the path is the tip's.
      const bx = t[a]! - g[a]! + t[b]! - g[b]!, by = t[a + 1]! - g[a + 1]! + t[b + 1]! - g[b + 1]!, bz = t[a + 2]! - g[a + 2]! + t[b + 2]! - g[b + 2]!;
      const off = (0.8 * Math.max(beside * narrows, least) + 0.75 * wide) / (Math.hypot(bx, by, bz) || 1);
      mx += bx * off;
      my += by * off;
      mz += bz * off;
    }
    // End to end with the next: a ribbon that shows through would show two where they lapped. The dark line laps a
    // hair, as a slit of light between two of its lengths shows more than a darker tick.
    const reach = beside > 0 ? 1.04 : 1;
    this.card(mx, my, mz, hx * reach, hy * reach, hz * reach, wx * wide, wy * wide, wz * wide, colour, DETAIL_WIRE, grey, shows * Math.min(1, gain * this.bright(k)));
  }

  /**
   * A soft patch of a band at point `k`, in the plane the blade swept: its middle `share` of the way from guard to tip,
   * `half` of the blade wide each way, and as long each way as two lengths of the path there, so it runs into the
   * patches beside it with no seam. `shows` is how much one patch shows: where they lap, more.
   */
  private band(k: number, share: number, half: number, colour: number, shows: number): void {
    const g = this.guard, t = this.tip, a = k * 3, p = Math.max(0, k - 1) * 3, q = Math.min(this.nodes, k + 1) * 3;
    const bx = t[a]! - g[a]!, by = t[a + 1]! - g[a + 1]!, bz = t[a + 2]! - g[a + 2]!;
    // The path's way here, from the point before to the point after, at this share of the blade.
    const span = 4 / ((q - p) / 3);
    const lx = (g[q]! + (t[q]! - g[q]!) * share - g[p]! - (t[p]! - g[p]!) * share) * span / 2, ly = (g[q + 1]! + (t[q + 1]! - g[q + 1]!) * share - g[p + 1]! - (t[p + 1]! - g[p + 1]!) * share) * span / 2, lz = (g[q + 2]! + (t[q + 2]! - g[q + 2]!) * share - g[p + 2]! - (t[p + 2]! - g[p + 2]!) * share) * span / 2;
    const age = Math.min(1, Math.max(0, this.age[k]!));
    this.card(g[a]! + bx * share, g[a + 1]! + by * share, g[a + 2]! + bz * share, lx, ly, lz, bx * half, by * half, bz * half, colour, DETAIL_POOL, 255, shows * this.shows[k]! * (1 - age) ** DIMS * smooth(k / 2.5));
  }

  /**
   * A soft patch of the tube at point `k`: its middle `share` of the way from guard to tip, as long each way as two
   * lengths of the path there, as a band's is, and `half` metres wide each way across the eye's ray to it.
   */
  private tube(k: number, share: number, half: number, colour: number, shows: number): void {
    const g = this.guard, t = this.tip, a = k * 3, p = Math.max(0, k - 1) * 3, q = Math.min(this.nodes, k + 1) * 3;
    const x = g[a]! + (t[a]! - g[a]!) * share, y = g[a + 1]! + (t[a + 1]! - g[a + 1]!) * share, z = g[a + 2]! + (t[a + 2]! - g[a + 2]!) * share;
    const span = 4 / ((q - p) / 3);
    const lx = (g[q]! + (t[q]! - g[q]!) * share - g[p]! - (t[p]! - g[p]!) * share) * span / 2, ly = (g[q + 1]! + (t[q + 1]! - g[q + 1]!) * share - g[p + 1]! - (t[p + 1]! - g[p + 1]!) * share) * span / 2, lz = (g[q + 2]! + (t[q + 2]! - g[q + 2]!) * share - g[p + 2]! - (t[p + 2]! - g[p + 2]!) * share) * span / 2;
    const wx = ly * z - lz * y, wy = lz * x - lx * z, wz = lx * y - ly * x, wl = Math.hypot(wx, wy, wz);
    if (wl < 1e-9) return;
    const age = Math.min(1, Math.max(0, this.age[k]!)), wide = Math.max(half * (1 - 0.6 * age), Math.hypot(x, y, z) * this.pixel) / wl;
    this.card(x, y, z, lx, ly, lz, wx * wide, wy * wide, wz * wide, colour, DETAIL_POOL, 255, shows * this.shows[k]! * (1 - age) ** DIMS * smooth(k / 2.5));
  }

  /** Light added along the rim from point `k` to point `to`, `wide` times as wide and `more` times as bright. */
  private haloed(k: number, to: number, wide: number, more: number): void {
    const t = this.tip, a = k * 3, b = to * 3;
    const mx = (t[a]! + t[b]!) / 2, my = (t[a + 1]! + t[b + 1]!) / 2, mz = (t[a + 2]! + t[b + 2]!) / 2;
    const hx = (t[b]! - t[a]!) / 2, hy = (t[b + 1]! - t[a + 1]!) / 2, hz = (t[b + 2]! - t[a + 2]!) / 2;
    let bright = 0;
    for (let j = k; j < to; j++) bright += this.bright(j) / (to - k);
    this.streak(mx, my, mz, hx, hy, hz, HALO * wide * (1 - 0.5 * Math.min(1, this.age[k]!)), CYAN, 2, 0.4 * more * bright);
  }

  /** The blade at point `k`, the crescent's head: a line of light along its cutting edge. */
  private edge(k: number, drawn: Float64Array, size: number, shows: number, glow: boolean): void {
    const g = this.guard, t = this.tip, o = k * 3;
    // From the guard, out toward the edge, to the tip: the edge is the sword's -Y.
    const ex = -drawn[6]! * EDGE_OUT * size, ey = -drawn[7]! * EDGE_OUT * size, ez = -drawn[8]! * EDGE_OUT * size;
    const px = g[o]! + ex, py = g[o + 1]! + ey, pz = g[o + 2]! + ez;
    const mx = (px + t[o]!) / 2, my = (py + t[o + 1]!) / 2, mz = (pz + t[o + 2]!) / 2, hx = (t[o]! - px) / 2, hy = (t[o + 1]! - py) / 2, hz = (t[o + 2]! - pz) / 2;
    let wx = hy * mz - hz * my, wy = hz * mx - hx * mz, wz = hx * my - hy * mx;
    const wl = Math.hypot(wx, wy, wz);
    if (wl < 1e-9) return;
    const wide = Math.max(0.07, Math.hypot(mx, my, mz) * this.pixel) / wl;
    wx *= wide;
    wy *= wide;
    wz *= wide;
    this.card(mx, my, mz, hx, hy, hz, wx, wy, wz, WHITE, DETAIL_WIRE, 104, 0.9 * shows);
    if (glow) this.streak(mx, my, mz, hx, hy, hz, 0.32, ICE, 2.6, 0.55 * shows);
  }

  /** A four-pointed star at (x, y, z) from the eye, `shows` of it, `reach` metres long each way when all of it shows. */
  private flare(x: number, y: number, z: number, shows: number, glow: boolean, reach: number): void {
    // Level across the eye's ray, and up across both.
    let rx = -z, rz = x;
    const rl = Math.hypot(rx, rz), d = Math.hypot(x, y, z) || 1;
    if (rl < 1e-9) return;
    rx /= rl;
    rz /= rl;
    const ux = (-rz * y) / d, uy = (rz * x - rx * z) / d, uz = (rx * y) / d;
    const long = reach * (0.5 + 0.5 * shows), round = 0.37 * reach;
    this.streak(x, y, z, rx * long, 0, rz * long, 0.047 * reach, WHITE, 8, shows);
    this.streak(x, y, z, ux * 0.7 * long, uy * 0.7 * long, uz * 0.7 * long, 0.047 * reach, WHITE, 8, shows);
    if (glow) this.card(x, y, z, rx * round, 0, rz * round, ux * round, uy * round, uz * round, ICE, DETAIL_GLOW, Math.round(2 * GLOW_STEPS), 0.5 * shows);
  }

  /** The crosses kept, each for CUT_SECONDS: a line of light that shoots out along the blade's way and thins, and a shorter one across it. */
  private crosses(): void {
    for (let k = 0; k < CUTS; k++) {
      const o = k * 7, c = this.cuts, u = (this.now - c[o + 6]!) / (1000 * CUT_SECONDS);
      if (!(u >= 0 && u < 1)) continue;
      this.left = Math.min(CUT_CARDS, this.room());
      const x = c[o]! - this.eye[0]!, y = c[o + 1]! - this.eye[1]!, z = c[o + 2]! - this.eye[2]!;
      const out = 1 - (1 - u) * (1 - u), fade = (1 - u) * (1 - u), long = 1.2 + 2.2 * out;
      const wx = c[o + 3]!, wy = c[o + 4]!, wz = c[o + 5]!;
      // Across its way and the eye's ray.
      let px = wy * z - wz * y, py = wz * x - wx * z, pz = wx * y - wy * x;
      const pl = Math.hypot(px, py, pz);
      if (pl < 1e-9) continue;
      px /= pl;
      py /= pl;
      pz /= pl;
      // Two spikes that taper to their points, each a dark one under a white one: along the blade's way, and a shorter one across.
      const wide = Math.max(0.2 * (1 - 0.7 * u), 1.6 * Math.hypot(x, y, z) * this.pixel), short = 0.5 * long;
      this.card(x, y, z, wx * long * 1.08, wy * long * 1.08, wz * long * 1.08, px * wide * 1.9, py * wide * 1.9, pz * wide * 1.9, INK, DETAIL_TIRE, 255, 0.7 * fade);
      this.card(x, y, z, px * short * 1.08, py * short * 1.08, pz * short * 1.08, wx * wide * 1.6, wy * wide * 1.6, wz * wide * 1.6, INK, DETAIL_TIRE, 255, 0.7 * fade);
      if (this.look.glow > 0) {
        this.streak(x, y, z, wx * long, wy * long, wz * long, 0.45, CYAN, 2.4, 0.5 * fade);
        this.card(x, y, z, px * 0.6, py * 0.6, pz * 0.6, wx * 0.6, wy * 0.6, wz * 0.6, ICE, DETAIL_GLOW, Math.round(2.2 * GLOW_STEPS), 0.6 * fade);
      }
      this.card(x, y, z, wx * long, wy * long, wz * long, px * wide, py * wide, pz * wide, WHITE, DETAIL_POOL, 70, fade);
      this.card(x, y, z, px * short, py * short, pz * short, wx * wide * 0.8, wy * wide * 0.8, wz * wide * 0.8, WHITE, DETAIL_POOL, 70, fade);
    }
  }

  /** The marks kept, each for SCAR_SECONDS: a dark line in the ground, light that goes at once, and embers that cool. */
  private marks(f: Frame): void {
    const cards = this.look.scar, hf = f.world.hf;
    if (cards === 0) return;
    for (let k = 0; k < SCARS; k++) {
      const o = k * 6, age = (this.now - this.scars[o + 5]!) / 1000;
      if (!(age >= 0 && age < SCAR_SECONDS)) continue;
      this.left = Math.min(cards, this.room());
      const x = this.scars[o]!, z = this.scars[o + 2]!, dx = this.scars[o + 3]!, dz = this.scars[o + 4]!;
      // It lies on the ground under its two ends.
      const back = hf.heightAt(x - dx * SCAR_LONG, z - dz * SCAR_LONG), ahead = hf.heightAt(x + dx * SCAR_LONG, z + dz * SCAR_LONG);
      const mx = x - this.eye[0]!, my = (back + ahead) / 2 + 0.05 - this.eye[1]!, mz = z - this.eye[2]!, rise = (ahead - back) / 2;
      const lx = dx * SCAR_LONG, lz = dz * SCAR_LONG;
      this.card(mx, my, mz, lx, rise, lz, -dz * SCAR_WIDE, 0, dx * SCAR_WIDE, INK, DETAIL_WIRE, 255, 0.72 * (1 - smooth((age - 1.4) / (SCAR_SECONDS - 1.4))));
      const flash = 1 - age / 0.4;
      if (flash > 0) this.card(mx, my + 0.04, mz, lx * 1.15, rise * 1.15, lz * 1.15, -dz * 0.6, 0, dx * 0.6, CYAN, DETAIL_GLOW, 3 * GLOW_STEPS, flash * flash);
      // The embers: pale and wide at first, deep blue and thin as they cool.
      const hot = 1 - age / SCAR_HOT, embers = cards - 2;
      for (let j = 0; hot > 0 && j < embers; j++) {
        const u = ((j + 0.5) / embers) * 2 - 1, edge = 1 - 0.5 * u * u;
        const wide = SCAR_WIDE * (0.25 + 0.3 * hot) * edge, long = (1.25 * SCAR_LONG) / embers;
        this.card(mx + lx * u * 0.9, my + rise * u * 0.9 + 0.02, mz + lz * u * 0.9, dx * long, rise / SCAR_LONG * long, dz * long, -dz * wide, 0, dx * wide, mixed(DEEP, ICE, hot * hot * edge), DETAIL_POOL, 255, 0.9 * hot ** 1.5 * edge);
      }
    }
  }

  /** A thin light from the eye at (x, y, z), half its length (hx, hy, hz), `half` metres wide each way. */
  private streak(x: number, y: number, z: number, hx: number, hy: number, hz: number, half: number, colour: number, glow: number, shows: number): void {
    let wx = hy * z - hz * y, wy = hz * x - hx * z, wz = hx * y - hy * x;
    const wl = Math.hypot(wx, wy, wz), hl = Math.hypot(hx, hy, hz);
    if (wl < 1e-9 || hl < 1e-6) return;
    const wide = Math.max(half, Math.hypot(x, y, z) * this.pixel) / wl, reach = 1 + half / hl;
    wx *= wide;
    wy *= wide;
    wz *= wide;
    this.card(x, y, z, hx * reach, hy * reach, hz * reach, wx, wy, wz, colour, DETAIL_GLOW, Math.max(1, Math.min(255, Math.round(glow * GLOW_STEPS))), shows);
  }

  /** One card: its middle from the eye, half its length, half its width, and how much of it shows. None once the arc's cards are spent. */
  private card(x: number, y: number, z: number, lx: number, ly: number, lz: number, wx: number, wy: number, wz: number, colour: number, kind: number, grey: number, shows: number): void {
    const shown = Math.round(255 * Math.min(1, shows));
    if (shown < 1 || this.left <= 0) return;
    this.left--;
    this.shown += (shown / 255) * 4 * Math.hypot(lx, ly, lz) * Math.hypot(wx, wy, wz);
    const n = this.next(), c = this.cards;
    c[n] = x;
    c[n + 1] = y;
    c[n + 2] = z;
    c[n + DETAIL.across] = lx;
    c[n + DETAIL.across + 1] = ly;
    c[n + DETAIL.across + 2] = lz;
    c[n + DETAIL.along] = wx;
    c[n + DETAIL.along + 1] = wy;
    c[n + DETAIL.along + 2] = wz;
    c[n + DETAIL.floor] = 0;
    this.words[n + DETAIL.colourA] = colour;
    this.words[n + DETAIL.colourB] = colour;
    this.words[n + DETAIL.misc] = ((grey << 24) | (shown << 16) | (kind << 8)) >>> 0;
  }
}
