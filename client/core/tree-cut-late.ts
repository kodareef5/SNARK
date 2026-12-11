// A tree cut by a blade, as it is seen (planning/workstreams/tree-cut.md, "The fall and the burn"). The server has cut
// it already: its row, its boxes and its stump changed as the word came. This is the show, and nothing else reads it.
//
// A seam of cold light rings the trunk. For a beat nothing moves. Then the top slides off the face, tips, falls and
// lies: one rigid body in the upright plane of its fall (Fall), stepped as the frames come. Later a glowing front eats
// it from its butt to its tip. The stump's face glows and cools. It comes with the effects' code (effects-late.ts).
//
// The rider's own client does not wait for the server to see its blade cut (wield-late.ts). It guesses the cut: a ring
// of light, the sparks and the light on the ground show at once, and the tree is left as it is. When the server's word
// comes the show counts from the guess. A guess with no word fades.

import { handleIndex } from "../../shared/ids.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { SIZE_UNITS, cutHeight, cutSlopeX, cutSlopeZ, nodeForms, type NodeForms } from "../../shared/world/nodes.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import type { Tier } from "./assets/tiers.ts";
import type { Details } from "./details/details.ts";
import type { Camera } from "./render/camera.ts";
import { COLUMN_FLOATS, FELL_EATEN, FELL_TOP, PALM } from "./render/fell-cut.ts";
import { BLAST_BY_DAY, type FireLights } from "./render/fire-lights.ts";
import type { Frame } from "./render/pass.ts";
import type { ChunkBatch } from "./render/passes/near-store.ts";
import { NODE_BUFFERS, type Scene } from "./render/scene.ts";
import { WIELD } from "./wield-hooks.ts";

/**
 * Seconds after the cut: how long nothing moves, when a top begins to burn and a broad tree's, and how long the burn
 * takes. A top still falling at its time burns once it has lain a moment, `waits` later at the most.
 */
export const CUT_TIMES = { beat: 0.3, lies: 3.3, broadLies: 3.6, burns: 1.3, waits: 1.2 } as const;
/**
 * The show's limits. Tops shown at once, by tier: past it the oldest burns out at once. Metres from the eye within
 * which all of it shows, and within which the top still falls, with no particles and no light. Stumps hot at once.
 */
export const CUT_LIMITS = { tops: { lowpoly: 3, medium: 6, high: 10, ultra: 16 }, whole: 72, far: 120, hot: 32 } as const;
/** Ticks a late cut's show is moved on by at the most, and seconds a cut waits for its cutter's clock before it starts anyway. */
const LATE_MOST = 3, WAITS_MOST = 1;
/** Ticks a guess waits for the server's word. */
export const GUESS_TICKS = 20;
/** The same in ms, and the ms a guess's ring takes to give way to the seam on the mesh once the word has come. */
const GUESS_MS = (GUESS_TICKS * 1000) / TICK_RATE, HANDS_MS = 80;
/** A stump's heat: a flash and a glow, their shares and the seconds each fades over. Under COLD it is drawn in its range again. */
const FLASH = 0.45, FLASH_FADES = 0.12, GLOW_FADES = 0.9, COLD = 0.02;
/** A tree is broad when its mesh reaches this share of its height sideways: it is knocked off its stump whole and lands on its limbs. */
const BROAD = 0.8;
/** How a top leaves its stump, m/s and rad/s: pushed by a level cut, sliding off a steep one; and a broad tree's. */
const PUSH = 2.4, SLIDES = 0.4, SPIN = 0.35, BROAD_PUSH = 4.5, BROAD_SPIN = 0.15;
/** Metres a broad tree's mass centre is at the least ahead of its trunk's line, the way it falls. */
const BROAD_LEANS = 0.5;
/** Radians of tilt from which a top starts to fall down its face, not the way the blade went, and over which it comes to. */
const TILT_FROM = 0.08, TILT_OVER = 0.2;
/** Metres from the trunk's line past which a broad tree's wood bends, and how hard limbs press, as a share of the trunk's. A palm's fronds press on nothing. */
const LIMBS_FROM = 2.5, LIMB_GIVE = 0.05;
/** Friction on the cut faces and on the ground. */
const SLICK = 0.1, GRIP = 0.7;
/** The fall's steps a second, and the most seconds of them a frame takes. */
export const FALL_STEPS = 4000;
const FRAME_MOST = 0.1;
/** The most triangle corners of a level the outline is read from, and the points along a top its embers rise from. */
const OUTLINE_MOST = 600, EMBERS = 56;
/** The power the burn's front goes up the top by: slow at first. The seconds before it in which the front comes up to the cut from under all that hangs below it. The seconds a top lies calm before it burns. */
const BURN_EASE = 1.6, BURN_LEAD = 0.12, CALM_FOR = 0.25;
/** The light of the seam and of the burn's front, as the eye sees each a metre off by night; the seconds the seam's fades over; their colour (sword-arcs.ts LIGHT). */
const SEAM_LIGHT = 30, SEAM_FADES = 0.16, BURN_LIGHT = 8, LIGHT = [0.6, 0.86, 1] as const;
/** What each tier throws: how many times the sparks and embers, and the puffs of dust a hard landing raises. */
const LOOKS: Readonly<Record<Tier["name"], { readonly sparks: number; readonly dust: number }>> = {
  lowpoly: { sparks: 0.5, dust: 0 },
  medium: { sparks: 1, dust: 6 },
  high: { sparks: 1.5, dust: 10 },
  ultra: { sparks: 2, dust: 14 },
};
/** The m/s a top's point must come down at to raise dust. */
const THUD = 0.8;
/** A top's landing is heard this many times at the most, this many ms apart, and at its loudest from this many m/s. A limb's is this share of a trunk's. */
const LANDS_MOST = 2, LANDS_APART = 350, LAND_FULL = 7, LAND_LIMB = 0.6;
const EFFECTS = ["core:details/soul_sparks", "core:details/soul_flash", "core:details/dust_ring"] as const;
const SPARKS = 0, FLARE = 1, DUST = 2;

const SIDES = [-1, 1] as const;
const smooth = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
/** A number from 0 to 1 for a whole number, the same every run. */
function hash(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** What a fall begins from. Its plane has `s` along the ground the way the top goes, from the tree's foot, and `y` up from it. */
export interface FallSetup {
  /** The top's stiff outline and the limbs that bend, as points of the plane: s and y each. */
  outline: ArrayLike<number>;
  limbs: ArrayLike<number>;
  /** How hard a limb presses, as a share of the outline's. */
  give: number;
  /** The cut face's two ends, the lower-s first: s and y each. The stump's top corners are the same. */
  butt: readonly [number, number, number, number];
  /** Metres of trunk above the face that is as wide as the face: what rests on the stump's edge. */
  trunk: number;
  /** The mass centre, and its radius of gyration about it, squared. */
  centre: readonly [number, number];
  gyration2: number;
  /** The cut face's speed along s and the top's turn toward s, as the blade leaves it. */
  push: number;
  spin: number;
  /** The ground under the fall: its height at the foot, and its slope along s. */
  ground: number;
  slope: number;
}

const G = 9.81, STIFF = 5000, DAMP = 110, STEP = 1 / FALL_STEPS, SLIP = 0.15;
/** How many times the outline's a limb's spring drags, for what it holds: a crown settles without rocking. */
const LIMB_DRAG = 14;
/** The share of its turning a top loses a second while its limbs bear all its weight: they dig in, so a crown does not roll down a slope as a wheel. */
const LIMBS_HOLD = 4;
/** A top lies still once it has gone slower than this, in m/s, for this many seconds. Under CALM m/s it is calm: lying, if not yet still. */
const STILL = 0.1, STILL_FOR = 0.3, CALM = 0.5;

/**
 * How a cut top falls: one rigid body in the upright plane that holds its fall, with springs where it touches the
 * stump and the ground. Angles turn from s toward y, so a top tipping the way it falls turns the other way.
 */
export class Fall {
  /** Where the mass centre is, and how far the top has tipped toward s, in radians. */
  s: number;
  y: number;
  tip = 0;
  /** Whether it lies still: it is stepped no more. And the seconds it has been calm. */
  still = false;
  calm = 0;
  /** The hardest a point came down on the ground since this was last set to 0, in m/s, where along s, and whether it was of the outline. */
  struck = 0;
  struckAt = 0;
  struckHard = false;
  /** Where it stood. */
  readonly s0: number;
  readonly y0: number;
  private vx: number;
  private vy = 0;
  private w: number;
  /** Each point from the mass centre, s and y: the outline, the butt's two ends, then the limbs. */
  private readonly points: Float64Array;
  private readonly hard: number;
  private readonly down: Uint8Array;
  /** The butt's lower end from the centre, the face's unit way and its length; the trunk's reach; the stump's corners. */
  private readonly ax: number;
  private readonly ay: number;
  private readonly tx: number;
  private readonly ty: number;
  private readonly face: number;
  private readonly trunk: number;
  private readonly corners: Float64Array;
  private readonly give: number;
  private readonly gyration2: number;
  private readonly ground: number;
  private readonly slope: number;
  private readonly level: number;
  private owed = 0;
  private quiet = 0;

  constructor(f: FallSetup) {
    const [cs, cy] = f.centre, hard = (this.hard = f.outline.length / 2 + 2), n = hard + f.limbs.length / 2, p = (this.points = new Float64Array(n * 2));
    for (let k = 0; k < f.outline.length; k++) p[k] = f.outline[k]! - (k % 2 === 0 ? cs : cy);
    for (let k = 0; k < 4; k++) p[f.outline.length + k] = f.butt[k]! - (k % 2 === 0 ? cs : cy);
    for (let k = 0; k < f.limbs.length; k++) p[hard * 2 + k] = f.limbs[k]! - (k % 2 === 0 ? cs : cy);
    this.down = new Uint8Array(n);
    this.corners = Float64Array.from(f.butt);
    this.ax = f.butt[0] - cs;
    this.ay = f.butt[1] - cy;
    this.face = Math.hypot(f.butt[2] - f.butt[0], f.butt[3] - f.butt[1]) || 1;
    this.tx = (f.butt[2] - f.butt[0]) / this.face;
    this.ty = (f.butt[3] - f.butt[1]) / this.face;
    this.trunk = f.trunk;
    this.give = f.give;
    this.gyration2 = Math.max(f.gyration2, 0.05);
    this.ground = f.ground;
    this.slope = f.slope;
    this.level = 1 / Math.hypot(1, f.slope);
    this.s = this.s0 = cs;
    this.y = this.y0 = cy;
    // The push is the cut face's speed: the mass centre, higher up, goes faster by the turn.
    this.vx = f.push + f.spin * (cy - (f.butt[1] + f.butt[3]) / 2);
    this.w = -f.spin;
  }

  /** Steps it `seconds` on, in whole steps: what is left over is owed to the next call. */
  step(seconds: number): void {
    if (this.still) return;
    this.owed += seconds;
    const steps = Math.floor(this.owed / STEP + 1e-9), p = this.points, hard = this.hard, n = p.length / 2, q = this.corners, down = this.down;
    this.owed -= steps * STEP;
    const { ax: bx, ay: by, tx, ty, face, trunk, give, ground, slope, level } = this, nx = -ty, ny = tx;
    const ex = q[2]! - q[0]!, ey = q[3]! - q[1]!, el = Math.hypot(ex, ey) || 1, ox = -ey / el, oy = ex / el;
    let x = this.s, y = this.y, phi = -this.tip, vx = this.vx, vy = this.vy, w = this.w, calm = this.calm;
    for (let step = 0; step < steps; step++) {
      const c = Math.cos(phi), s = Math.sin(phi);
      let fx = 0, fy = -G, turn = 0, borne = 0;
      for (let k = 0; k < n; k++) {
        const lx = p[k * 2]!, ly = p[k * 2 + 1]!, rx = lx * c - ly * s, ry = lx * s + ly * c, px = x + rx, py = y + ry, ux = vx - w * ry, uy = vy + w * rx;
        const under = (ground + slope * px - py) * level;
        if (under > 0) {
          // Out of the ground along its normal, and held along it by friction.
          const un = (uy - slope * ux) * level, ut = (ux + slope * uy) * level;
          const fn = Math.max(0, k < hard ? STIFF * under - DAMP * un : give * (STIFF * under - LIMB_DRAG * DAMP * un)), ft = -GRIP * fn * Math.tanh(ut / SLIP);
          const gx = (ft - slope * fn) * level, gy = (fn + slope * ft) * level;
          fx += gx;
          fy += gy;
          turn += rx * gy - ry * gx;
          if (k >= hard) borne += fn;
          if (down[k] === 0) {
            down[k] = 1;
            if (-un > this.struck) {
              this.struck = -un;
              this.struckAt = px;
              this.struckHard = k < hard;
            }
          }
        }
        if (k >= hard) continue;
        // Inside the stump: out by its nearest face, the top or a wall.
        if (px > q[0]! && px < q[2]! && under < 0) {
          const deep = -((px - q[0]!) * ox + (py - q[1]!) * oy);
          if (deep > 0) {
            const left = px - q[0]!, right = q[2]! - px;
            let gx: number, gy: number;
            if (deep <= left && deep <= right) {
              const fn = Math.max(0, STIFF * deep - DAMP * (ux * ox + uy * oy)), ft = -SLICK * fn * Math.tanh((ux * ex + uy * ey) / el / SLIP);
              gx = ox * fn + (ex / el) * ft;
              gy = oy * fn + (ey / el) * ft;
            } else {
              const dir = left < right ? -1 : 1, fn = Math.max(0, STIFF * Math.min(left, right) - DAMP * ux * dir);
              gx = dir * fn;
              gy = -SLICK * fn * Math.tanh(uy / SLIP);
            }
            fx += gx;
            fy += gy;
            turn += rx * gy - ry * gx;
          }
        }
      }
      // The stump's top corners inside the trunk: out by the trunk's nearest face, the cut face or a side.
      for (let k = 0; k < 4; k += 2) {
        const rx = q[k]! - x, ry = q[k + 1]! - y, lx = rx * c + ry * s, ly = -rx * s + ry * c;
        const along = (lx - bx) * tx + (ly - by) * ty, up = (lx - bx) * nx + (ly - by) * ny;
        if (along <= 0 || along >= face || up <= 0 || up >= trunk) continue;
        const deep = Math.min(up, along, face - along), dx = deep === up ? nx : deep === along ? tx : -tx, dy = deep === up ? ny : deep === along ? ty : -ty;
        const wx = dx * c - dy * s, wy = dx * s + dy * c, ux = vx - w * ry, uy = vy + w * rx;
        const fn = Math.max(0, STIFF * deep - DAMP * (ux * wx + uy * wy)), ft = -SLICK * fn * Math.tanh((uy * wx - ux * wy) / SLIP);
        const gx = wx * fn - wy * ft, gy = wy * fn + wx * ft;
        fx += gx;
        fy += gy;
        turn += rx * gy - ry * gx;
      }
      vx += fx * STEP;
      vy += fy * STEP;
      w += (turn / this.gyration2) * STEP;
      w -= w * Math.min(1, borne / G) * LIMBS_HOLD * STEP;
      x += vx * STEP;
      y += vy * STEP;
      phi += w * STEP;
      // It lies still once it has been slow for a while, and is stepped no more.
      const speed2 = vx * vx + vy * vy + w * w * this.gyration2;
      calm = speed2 < CALM * CALM ? calm + STEP : 0;
      this.quiet = speed2 < STILL * STILL ? this.quiet + STEP : 0;
      if (this.quiet >= STILL_FOR) {
        this.still = true;
        break;
      }
    }
    this.s = x;
    this.y = y;
    this.tip = -phi;
    this.calm = calm;
    this.vx = vx;
    this.vy = vy;
    this.w = w;
  }

  /**
   * Its pose into `out`, three rows of four: how the top has moved from where the tree stood, in the world. The tree's
   * foot is at (x, y, z) and it falls along the level unit way (ux, uz): a turn of `tip` that carries up toward that
   * way about the mass centre as it stood, then the centre's move.
   */
  pose(out: Float64Array, x: number, y: number, z: number, ux: number, uz: number): void {
    // The axis is up crossed with the way.
    const kx = uz, kz = -ux, c = Math.cos(this.tip), s = Math.sin(this.tip), v = 1 - c;
    out[0] = c + kx * kx * v;
    out[1] = -kz * s;
    out[2] = kx * kz * v;
    out[4] = kz * s;
    out[5] = c;
    out[6] = -kx * s;
    out[8] = kx * kz * v;
    out[9] = kx * s;
    out[10] = c + kz * kz * v;
    const cx = x + ux * this.s0, cy = y + this.y0, cz = z + uz * this.s0;
    const mx = x + ux * this.s, my = y + this.y, mz = z + uz * this.s;
    out[3] = mx - (out[0]! * cx + out[1]! * cy + out[2]! * cz);
    out[7] = my - (out[4]! * cx + out[5]! * cy + out[6]! * cz);
    out[11] = mz - (out[8]! * cx + out[9]! * cy + out[10]! * cz);
  }
}

/** The convex hull of `count` points of `p`, s and y each, anticlockwise: written over the front of `p`. Returns how many. */
function hull(p: Float64Array, count: number): number {
  if (count < 3) return count;
  const order = Array.from({ length: count }, (_, k) => k).sort((a, b) => p[a * 2]! - p[b * 2]! || p[a * 2 + 1]! - p[b * 2 + 1]!);
  const turn = (o: number, a: number, b: number): number => (p[a * 2]! - p[o * 2]!) * (p[b * 2 + 1]! - p[o * 2 + 1]!) - (p[a * 2 + 1]! - p[o * 2 + 1]!) * (p[b * 2]! - p[o * 2]!);
  const out: number[] = [];
  for (const k of order) {
    while (out.length >= 2 && turn(out[out.length - 2]!, out[out.length - 1]!, k) <= 0) out.pop();
    out.push(k);
  }
  const lower = out.length + 1;
  for (let i = order.length - 2; i >= 0; i--) {
    const k = order[i]!;
    while (out.length >= lower && turn(out[out.length - 2]!, out[out.length - 1]!, k) <= 0) out.pop();
    out.push(k);
  }
  out.pop();
  const kept = Float64Array.from(out.flatMap((k) => [p[k * 2]!, p[k * 2 + 1]!]));
  p.set(kept);
  return out.length;
}

/** A level of a mesh as the outline reads it: its vertices in metres from its origin, and its triangles' corners. */
type Shape = { positions: Float32Array; indices: Uint32Array };

/** A cut's phases, in order. */
export const CUT_WAITS = 0, CUT_BEAT = 1, CUT_FALLS = 2, CUT_BURNS = 3;

/** A cut the rider's own client guessed, until the server's word of it comes or it has waited too long. */
export class Guess {
  ref = 0;
  word = 0;
  /** The scene's time the blade was drawn in the trunk, in ms, and when the server's word came: NaN until it does. */
  at = 0;
  told = Number.NaN;
  /** Where the trunk's line crosses the guessed plane, in the world, the plane's unit normal, and the trunk's radius there. */
  x = 0;
  y = 0;
  z = 0;
  nx = 0;
  ny = 1;
  nz = 0;
  radius = 0.3;
  /** Whether it is near enough to show (CUT_LIMITS.whole). */
  whole = true;
}

/** One cut tree's show. */
export class Cut {
  phase = CUT_WAITS;
  /** The scene's time its beat is counted from, in ms: NaN while it waits. And when its word came. */
  start = Number.NaN;
  came = 0;
  /** The scene's time its seam lit at: its start, or for a cut the rider's client guessed, the guess's time. */
  lit = Number.NaN;
  /** The tick on the clock others are drawn by that it starts on, or NaN for at once. */
  tick = Number.NaN;
  ref = 0;
  kind = 0;
  form = 0;
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  word = 0;
  /** The level its top holds, the level way it falls, and when its burn begins and how long it takes, in seconds from its start. */
  level = 0;
  ux = 0;
  uz = 1;
  lies = 0;
  burns = 0;
  /** Metres from the eye when last looked at, and whether it throws particles and light. */
  far = 0;
  whole = true;
  /** The cut's light now, and the metres the burn's plane is over the cut's, up the tree. */
  heat = 0;
  rise = 0;
  /** The plane's lowest and highest reach up the tree over what the top holds, in metres up its axis. */
  low = 0;
  high = 0;
  /** Where the trunk's line crosses the cut, from the foot, and the trunk's radius there. */
  cx = 0;
  cy = 0;
  cz = 0;
  radius = 0.3;
  /** The share of its leaves drawn, under 1 while it stands in the rider's view of the mount. */
  leaves = 1;
  fall: Fall | null = null;
  readonly pose = Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0);
  /** Points its embers rise from, from the foot as it stood: x, y, z and metres up the axis over the cut, in that order. How many have risen. */
  readonly embers = new Float32Array(EMBERS * 4);
  embersN = 0;
  risen = 0;
  /** A top with no outline to fall by has no show: its stump's heat alone. */
  top = true;
  /** How many of its landings were heard, and the scene's time of the last. */
  landed = 0;
  landedAt = -Infinity;
}

/** Every cut tree's show in one scene. */
export class TreeCuts {
  /** The cuts in progress, oldest first. */
  readonly cuts: Cut[] = [];
  /** The stumps that are hot, for the near store: each tree's ref and its heat. */
  readonly hot = { count: 0, refs: new Float64Array(CUT_LIMITS.hot), heat: new Float32Array(CUT_LIMITS.hot) };
  /** The rider's own client's guesses, oldest first. */
  readonly guesses: Guess[] = [];
  /**
   * For a test, counted since it was made: cuts begun, tops burnt out past the limit, bursts where a stump was cut again
   * or crushed, landings that raised dust, seams lit with their sparks, guesses made, and guesses dropped with no word.
   */
  readonly stats = { begun: 0, forced: 0, bursts: 0, thuds: 0, lit: 0, guessed: 0, faded: 0 };
  private readonly scene: Scene;
  private readonly forms: NodeForms;
  private readonly details: Details;
  private readonly hf: Heightfield;
  private readonly stumps: { ref: number; start: number; tick: number; came: number }[] = [];
  private readonly shapes = new Map<number, Shape | null>();
  private readonly effects = new Int32Array(EFFECTS.length).fill(-1);
  private found: Details | null = null;
  private readonly spare: Cut[] = [];
  private readonly spareGuesses: Guess[] = [];
  private last = Number.NaN;
  /** One crown as the view's finder takes a chunk's (near-store.ts InTheWay). */
  private readonly crown = { minX: 0, maxX: 0, minZ: 0, maxZ: 0, places: new Float32Array(5) };
  private readonly thinned = new Int32Array(1);
  private readonly share = new Float32Array(1);
  private readonly at = new Float64Array(3);

  constructor(scene: Scene, reg: Registry, details: Details, hf: Heightfield) {
    this.scene = scene;
    this.forms = nodeForms(reg);
    this.details = details;
    this.hf = hf;
    scene["nearStore"].hot = this.hot;
  }

  /** The eye of the scene's last frame, or null before its first. */
  private eye(): Camera | null {
    return (this.scene["frame"].cam as Camera | undefined) ?? null;
  }

  /** How many tops the tier shows at once. */
  private most(tier: Tier): number {
    return CUT_LIMITS.tops[tier.name];
  }

  /**
   * The session's word of a used-up tree at `spot`, as it stood (ClientSession.onNode): `word` is its cut now and
   * `before` its cut until now. `fell` is what the blade's event said of it, if anything, and `driving` the body the
   * viewer rides, or -1.
   */
  told(ref: number, spot: { kind: number; form: number; x: number; y: number; z: number; yaw: number }, word: number, before: number, fell: { tick: number; cutter: number; push: number } | null, driving: number, now: number): void {
    // The rider's own cut starts as it comes, or counts from its client's guess of it.
    const own = fell !== null && driving >= 0 && handleIndex(fell.cutter) === driving;
    const tick = fell && !own ? fell.tick : Number.NaN, lit = this.answered(ref, own, now);
    if (before !== 0 || word === 0) this.again(ref, spot.x, spot.y, spot.z, word, before, tick, now, lit);
    else this.cut(ref, spot.kind, spot.form, spot.x, spot.y, spot.z, spot.yaw, word, fell ? (fell.push / 256) * Math.PI * 2 : Number.NaN, tick, now, lit);
  }

  /**
   * The rider's own client guesses that its blade cuts the tree of `ref` at `spot` on `word`, the blade going the way
   * `push`, radians from +z toward +x. The blade was drawn in the trunk at `at`, in the scene's time. The ring, the
   * sparks, the splinters and the light show from then. The tree is not touched: that is the server's word's (told).
   * False for a tree guessed already and one too far to show.
   */
  guess(ref: number, spot: { kind: number; form: number; x: number; y: number; z: number; yaw: number }, word: number, push: number, at: number): boolean {
    if (this.guessOf(ref) !== 0) return false;
    const cam = this.eye(), far = cam ? Math.hypot(spot.x - cam.x, spot.y - cam.y, spot.z - cam.z) : 0;
    if (far > CUT_LIMITS.far) return false;
    const g = this.spareGuesses.pop() ?? new Guess(), sx = cutSlopeX(word), sz = cutSlopeZ(word), l = Math.hypot(sx, 1, sz);
    g.ref = ref;
    g.word = word;
    g.at = at;
    g.told = Number.NaN;
    g.radius = this.crossing(spot.form, spot.yaw, word);
    g.x = spot.x + this.at[0]!;
    g.y = spot.y + this.at[1]!;
    g.z = spot.z + this.at[2]!;
    g.nx = -sx / l;
    g.ny = 1 / l;
    g.nz = -sz / l;
    g.whole = far <= CUT_LIMITS.whole;
    this.guesses.push(g);
    this.stats.guessed++;
    this.hear("fell", g.x, g.y, g.z);
    if (g.whole) this.seam(ref, spot.kind, g.x, g.y, g.z, Math.sin(push), Math.cos(push), g.radius, at, LOOKS[this.scene.assets.tier.name].sparks);
    return true;
  }

  /** The word of the cut guessed for the tree of `ref` that the server has not yet answered, or 0. */
  guessOf(ref: number): number {
    for (let k = 0; k < this.guesses.length; k++) {
      const g = this.guesses[k]!;
      if (g.ref === ref && g.told !== g.told) return g.word;
    }
    return 0;
  }

  /** The server's word of the tree of `ref` has come at `now`: its guess is answered. The guess's time if the cut is the rider's `own`, else NaN. */
  private answered(ref: number, own: boolean, now: number): number {
    for (let k = 0; k < this.guesses.length; k++) {
      const g = this.guesses[k]!;
      if (g.ref !== ref || g.told === g.told) continue;
      g.told = now;
      return own ? g.at : Number.NaN;
    }
    return Number.NaN;
  }

  /**
   * A standing tree of form `form` at (x, y, z), turned `yaw`, is cut on `word`. Its top is pushed along `push`,
   * radians from +z toward +x, or NaN for none known. The show starts when the clock others are drawn by reaches
   * `tick`, or at once for NaN. Until then the top stands at rest on its stump. `lit` is the time the rider's client
   * guessed it at: its seam lit and its sparks flew then, and its beat is counted from then.
   */
  cut(ref: number, kind: number, form: number, x: number, y: number, z: number, yaw: number, word: number, push: number, tick: number, now: number, lit = Number.NaN): void {
    const scene = this.scene, cam = this.eye();
    this.drop(ref);
    const far = cam ? Math.hypot(x - cam.x, y - cam.y, z - cam.z) : 0;
    if (far > CUT_LIMITS.far) return;
    const tier = scene.assets.tier;
    // Past the tier's limit the oldest burns out at once.
    while (this.cuts.length >= this.most(tier)) this.force(this.cuts[0]!, now);
    const c = this.spare.pop() ?? new Cut();
    c.phase = CUT_WAITS;
    c.start = c.lit = Number.NaN;
    c.came = now;
    c.tick = tick;
    c.ref = ref;
    c.kind = kind;
    c.form = form;
    c.x = x;
    c.y = y;
    c.z = z;
    c.yaw = yaw;
    c.word = word;
    c.far = far;
    c.whole = far <= CUT_LIMITS.whole;
    c.heat = c.rise = c.risen = c.landed = 0;
    c.landedAt = -Infinity;
    c.leaves = 1;
    c.fall = null;
    c.pose.fill(0);
    c.pose[0] = c.pose[5] = c.pose[10] = 1;
    c.level = this.levelOf(c, far);
    c.top = this.prepare(c, push, cam);
    if (lit === lit) {
      // The beat is over 0.3 s after the guess, and no sooner than the word: the top never starts part way through its fall.
      c.phase = CUT_BEAT;
      c.lit = lit;
      c.start = Math.max(lit, now - CUT_TIMES.beat * 1000);
    }
    this.cuts.push(c);
    this.stats.begun++;
  }

  /** A cut stump is cut again, lower, or crushed: no top falls. Its slab goes in a burst of embers, and a new face glows, from `lit` if the cut was guessed then. */
  again(ref: number, x: number, y: number, z: number, word: number, before: number, tick: number, now: number, lit = Number.NaN): void {
    this.drop(ref);
    const cam = this.eye(), far = cam ? Math.hypot(x - cam.x, y - cam.y, z - cam.z) : 0;
    if (far > CUT_LIMITS.whole) return;
    this.thrown();
    const high = before !== 0 ? cutHeight(before) : 1, look = LOOKS[this.scene.assets.tier.name];
    if (this.effects[SPARKS]! >= 0) this.details.burst(this.effects[SPARKS]!, x, y + high, z, 0, 1, 0, (ref ^ Math.round(now)) >>> 0, 1.6, Math.round(12 * look.sparks), -1, Number.NaN, Infinity, 0.8, 1.6);
    this.stats.bursts++;
    if (word !== 0 && lit !== lit) this.hear("fell", x, y + cutHeight(word), z);
    if (word !== 0 && this.stumps.length < CUT_LIMITS.hot) this.stumps.push({ ref, start: lit, tick, came: now });
  }

  /** The tree of `ref` stands again, or its row changed: its show is over. */
  drop(ref: number): void {
    const at = this.cuts.findIndex((c) => c.ref === ref);
    if (at >= 0) this.spare.push(...this.cuts.splice(at, 1));
    const stump = this.stumps.findIndex((s) => s.ref === ref);
    if (stump >= 0) this.stumps.splice(stump, 1);
  }

  /** A top past the limit burns out at once: embers where it is, and it is gone. Its stump lights and cools as it would have. */
  private force(c: Cut, now: number): void {
    this.cuts.shift();
    this.spare.push(c);
    this.stats.forced++;
    if (this.stumps.length < CUT_LIMITS.hot) this.stumps.push({ ref: c.ref, start: c.lit, tick: c.tick, came: c.came });
    // One whose blade is not yet drawn reaching it goes with no sign.
    if (!c.whole || !c.top || c.phase === CUT_WAITS) return;
    this.thrown();
    const look = LOOKS[this.scene.assets.tier.name], p = c.pose, f = c.fall;
    // The mass centre as it is now.
    const mx = f ? c.x + c.ux * f.s : c.x, my = f ? c.y + f.y : c.y + cutHeight(c.word), mz = f ? c.z + c.uz * f.s : c.z;
    if (this.effects[SPARKS]! >= 0) this.details.burst(this.effects[SPARKS]!, mx, my, mz, p[1]!, p[5]!, p[9]!, (c.ref ^ Math.round(now)) >>> 0, 3, Math.round(16 * look.sparks), -1, Number.NaN, Infinity, 0.9, 1.8);
  }

  /** The details' effects the show throws, found once for each details. */
  private thrown(): void {
    if (this.found === this.details) return;
    this.found = this.details;
    EFFECTS.forEach((id, k) => (this.effects[k] = this.details.effectOf(id)));
  }

  /** The level a cut's top holds for its life: the level its cell is drawn at now, and on the medium tier never the finest. */
  private levelOf(c: Cut, far: number): number {
    const scene = this.scene, mesh = scene["meshOfForm"][c.form]!, errors = scene.assets.table.error[mesh];
    if (!errors) return 0;
    const b = scene.batches.get(NODE_BUFFERS + Math.floor(c.ref / 65536)), i = b?.at[c.ref & 0xffff] ?? -1;
    let level = -1;
    for (let q = 0; b && i >= 0 && q * 3 < b.ranges.length; q++) {
      if (i < b.ranges[q * 3 + 1]! || i >= b.ranges[q * 3 + 1]! + b.ranges[q * 3 + 2]!) continue;
      level = b.crown[q]!;
      // A range drawn by cells: the cell whose trunks' box holds this tree.
      for (let cell = 0; level < 0 && cell < b.cells; cell++) {
        const k = (q * b.cells + cell) * 6, box = b.cellBox;
        if (c.x >= box[k]! - 0.01 && c.x <= box[k + 3]! + 0.01 && c.z >= box[k + 2]! - 0.01 && c.z <= box[k + 5]! + 0.01) level = b.cellCrown[q * b.cells + cell]!;
      }
    }
    const size = scene["sizeOfForm"][c.form]! / SIZE_UNITS, reach = scene["radiusOfMesh"][mesh]! * size;
    if (level < 0) level = scene.assets.choose(errors, Math.max(0, far - reach), -1);
    return scene.assets.tier.name === "medium" ? Math.max(level, Math.min(1, errors.length - 1)) : level;
  }

  /** A mesh's shape for an outline: the finest of its two coarsest levels that is to hand and small. Kept by mesh. */
  private shapeOf(mesh: number): Shape | null {
    let shape = this.shapes.get(mesh);
    if (shape !== undefined) return shape;
    const assets = this.scene.assets, levels = assets.table.error[mesh]?.length ?? 0;
    shape = null;
    for (let level = Math.max(0, levels - 2); level < levels && !shape; level++) {
      if (level < levels - 1 && assets.table.tris[mesh]![level]! * 3 > OUTLINE_MOST) continue;
      shape = assets.residency.heldGeometry(mesh, level);
    }
    // A mesh whose page has not come is asked of again.
    if (shape || assets.known(mesh)) this.shapes.set(mesh, shape);
    return shape;
  }

  /**
   * Works out once what a cut's fall needs: the way it falls, the top's outline, limbs and mass centre from its mesh's
   * coarse shape over the plane, the ground under it, and the points its embers rise from. False where there is no
   * shape to hand: the top is not shown.
   */
  private prepare(c: Cut, push: number, cam: Camera | null): boolean {
    const scene = this.scene, mesh = scene["meshOfForm"][c.form]!, table = scene.assets.table, shape = table.error[mesh] ? this.shapeOf(mesh) : null;
    // With no shape its seam is taken to be on the tree's upright, at the cut's height.
    c.cx = c.cz = 0;
    c.cy = cutHeight(c.word);
    if (!shape) return false;
    const size = scene["sizeOfForm"][c.form]! / SIZE_UNITS, turn = (c.yaw / 65536) * Math.PI * 2, tc = Math.cos(turn) * size, ts = Math.sin(turn) * size;
    const sx = cutSlopeX(c.word), sz = cutSlopeZ(c.word), h = cutHeight(c.word), slope = Math.hypot(sx, sz);
    const col = scene["fellOfMesh"], o = mesh * COLUMN_FLOATS, lineX = col[o]!, lineZ = col[o + 1]!, leanX = col[o + 2]!, leanZ = col[o + 3]!;
    /** The column's radius at a height, and how far a point is from its line, both in the mesh's own space. */
    const wide = (y: number): number => Math.max(col[o + 4]!, col[o + 5]! + col[o + 6]! * y);
    const off = (x: number, y: number, z: number): number => Math.hypot(x - lineX - leanX * y, z - lineZ - leanZ * y);
    /** A point of the mesh from the tree's foot in the world, into `at`. Returns its metres over the plane, straight up. */
    const at = this.at;
    const placed = (x: number, y: number, z: number): number => {
      at[0] = x * tc + z * ts;
      at[1] = y * size;
      at[2] = z * tc - x * ts;
      return at[1] - h - sx * at[0] - sz * at[2];
    };
    // The way it falls: down the face where it is tilted, the way the blade went where it is level, else away from the eye.
    let px = push === push ? Math.sin(push) : cam ? c.x - cam.x : 0, pz = push === push ? Math.cos(push) : cam ? c.z - cam.z : 1;
    const pl = Math.hypot(px, pz) || 1, share = smooth((Math.atan(slope) - TILT_FROM) / TILT_OVER);
    px = (px / pl) * (1 - share) + (slope > 0 ? -sx / slope : 0) * share;
    pz = (pz / pl) * (1 - share) + (slope > 0 ? -sz / slope : 0) * share;
    const ul = Math.hypot(px, pz) || 1, ux = (c.ux = px / ul), uz = (c.uz = pz / ul);
    // Where the trunk's line crosses the plane, and the trunk's radius there.
    const radius = (c.radius = this.crossing(c.form, c.yaw, c.word));
    c.cx = at[0]!;
    c.cy = at[1]!;
    c.cz = at[2]!;
    // A palm is a mesh whose column says so (fell-cut.ts PALM).
    const broad = table.side[mesh]! > BROAD * table.high[mesh]!, palm = col[o + 7]! >= PALM, from = broad ? LIMBS_FROM : Math.max(0.6, 2 * radius);
    // Every vertex the top keeps, as a point of the fall's plane: stiff near the trunk's line, a limb past it. A limb is
    // taken as far to each side of the line as it is from it, so the top falls alike whichever way the tree is turned.
    const p = shape.positions, count = p.length / 3, stiff = new Float64Array(count * 2), limbs = new Float64Array(count * 4), over = new Float32Array(count);
    let nStiff = 0, nLimbs = 0, high = 0, top = 0;
    for (let v = 0; v < count; v++) {
      const x = p[v * 3]!, y = p[v * 3 + 1]!, z = p[v * 3 + 2]!, above = placed(x, y, z), far = off(x, y, z);
      // What hangs under the plane outside the column is the top's too.
      over[v] = above < 0 && far >= wide(y) ? 0 : above;
      if (over[v]! < 0) continue;
      high = Math.max(high, above);
      const s = at[0]! * ux + at[2]! * uz;
      if (far * size <= from) {
        stiff[nStiff * 2] = s;
        stiff[nStiff++ * 2 + 1] = at[1]!;
        top = Math.max(top, at[1]!);
      } else {
        const wy = at[1]!;
        placed(lineX + leanX * y, y, lineZ + leanZ * y);
        const on = at[0]! * ux + at[2]! * uz;
        for (const side of SIDES) {
          limbs[nLimbs * 2] = on + side * far * size;
          limbs[nLimbs++ * 2 + 1] = wy;
        }
      }
    }
    if (nStiff + nLimbs === 0) return false;
    // The burn's plane begins under everything the standing mesh could hold, and ends over the shape's top.
    c.low = table.low[mesh]! * size - h - slope * table.side[mesh]! * size - 0.05;
    c.high = high + 0.3;
    // Each triangle's part the top keeps: its area, and its middle in the mesh's own space.
    const ix = shape.indices, part = new Float64Array(4), poly = new Float64Array(12);
    const partOf = (t: number): void => {
      let n = 0;
      for (let e = 0; e < 3; e++) {
        const a = ix[t + e]!, b = ix[t + ((e + 1) % 3)]!, ka = over[a]!, kb = over[b]!;
        if (ka >= 0) poly.set(p.subarray(a * 3, a * 3 + 3), n++ * 3);
        if (ka >= 0 !== kb >= 0) {
          const u = ka / (ka - kb);
          for (let i = 0; i < 3; i++) poly[n * 3 + i] = p[a * 3 + i]! + (p[b * 3 + i]! - p[a * 3 + i]!) * u;
          n++;
        }
      }
      part.fill(0);
      for (let k = 1; k + 1 < n; k++) {
        const e1x = poly[k * 3]! - poly[0]!, e1y = poly[k * 3 + 1]! - poly[1]!, e1z = poly[k * 3 + 2]! - poly[2]!, e2x = poly[k * 3 + 3]! - poly[0]!, e2y = poly[k * 3 + 4]! - poly[1]!, e2z = poly[k * 3 + 5]! - poly[2]!;
        const area = (Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x) / 2) * size * size;
        part[0]! += area;
        part[1]! += (poly[0]! + (e1x + e2x) / 3) * area;
        part[2]! += (poly[1]! + (e1y + e2y) / 3) * area;
        part[3]! += (poly[2]! + (e1z + e2z) / 3) * area;
      }
      if (part[0]! > 0) for (let i = 1; i < 4; i++) part[i]! /= part[0]!;
    };
    // The mass centre and the spread about it: wood by the trunk's line weighs four times a crown.
    let mass = 0, cs = 0, cy = 0, spread = 0, areas = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let t = 0; t < ix.length; t += 3) {
        partOf(t);
        if (part[0] === 0) continue;
        const weight = part[0]! * (off(part[1]!, part[2]!, part[3]!) < wide(part[2]!) ? 4 : 1);
        placed(part[1]!, part[2]!, part[3]!);
        const s = at[0]! * ux + at[2]! * uz;
        if (pass === 0) {
          mass += weight;
          cs += s * weight;
          cy += at[1]! * weight;
          areas += part[0]!;
        } else spread += ((s - cs) ** 2 + (at[1]! - cy) ** 2) * weight;
      }
      if (mass === 0) return false;
      if (pass === 0) {
        cs /= mass;
        cy /= mass;
        // A broad crown's weight is taken no further back than its trunk's line: else, landed on its front limbs, it rocks back over seconds.
        placed(lineX + leanX * (cy / size), cy / size, lineZ + leanZ * (cy / size));
        if (broad) cs = Math.max(cs, at[0]! * ux + at[2]! * uz + BROAD_LEANS);
      }
    }
    // The cut face's two ends along the fall, on the plane.
    const along = sx * ux + sz * uz, mid = c.cx * ux + c.cz * uz, butt = [mid - radius, c.cy - along * radius, mid + radius, c.cy + along * radius] as const;
    // The ground is a line through its height at the foot and where the top will lie.
    const hf = this.hf, reach = Math.max(4, top - c.cy), g0 = hf.heightAt(c.x, c.z) - c.y, g1 = hf.heightAt(c.x + ux * reach, c.z + uz * reach) - c.y;
    const nOutline = hull(stiff, nStiff), nSoft = hull(limbs, nLimbs);
    c.fall = new Fall({
      outline: stiff.subarray(0, nOutline * 2), limbs: limbs.subarray(0, palm ? 0 : nSoft * 2), give: LIMB_GIVE, butt,
      trunk: Math.min(2.5, Math.max(0.2, (top - butt[1]) * 0.5)), centre: [cs, cy], gyration2: spread / mass,
      push: broad ? BROAD_PUSH : PUSH * (1 - share) + SLIDES * share, spin: broad ? BROAD_SPIN : SPIN * (1 - share),
      ground: g0, slope: Math.max(-1, Math.min(1, (g1 - g0) / reach)),
    });
    c.lies = broad ? CUT_TIMES.broadLies : CUT_TIMES.lies;
    c.burns = CUT_TIMES.burns;
    // The points its embers rise from, spread over what the top keeps by area, in the order the front reaches them.
    const e = c.embers, found: number[] = [];
    let walked = 0;
    for (let t = 0; t < ix.length && found.length < EMBERS * 4; t += 3) {
      partOf(t);
      const before = walked;
      walked += part[0]!;
      for (let k = Math.ceil((before / areas) * EMBERS - 0.5); k + 0.5 <= (walked / areas) * EMBERS && found.length < EMBERS * 4; k++) {
        // Somewhere about the part's middle.
        const j = 0.3 * (hash(t * 31 + k) - 0.5);
        found.push(c.cx, c.cy, c.cz, placed(part[1]! + j, part[2]! + j, part[3]! - j));
        for (let i = 0; i < 3; i++) found[found.length - 4 + i] = at[i]!;
      }
    }
    const order = Array.from({ length: found.length / 4 }, (_, k) => k).sort((a, b) => found[a * 4 + 3]! - found[b * 4 + 3]!);
    order.forEach((k, n) => e.set(found.slice(k * 4, k * 4 + 4), n * 4));
    c.embersN = order.length;
    return true;
  }

  /**
   * Where the trunk's line of a tree of form `form`, turned `yaw`, crosses the plane of the cut `word`: from the tree's
   * foot, into `at`. Returns the trunk's radius there.
   */
  private crossing(form: number, yaw: number, word: number): number {
    const scene = this.scene, mesh = scene["meshOfForm"][form]!, size = scene["sizeOfForm"][form]! / SIZE_UNITS, turn = (yaw / 65536) * Math.PI * 2, tc = Math.cos(turn) * size, ts = Math.sin(turn) * size;
    const sx = cutSlopeX(word), sz = cutSlopeZ(word), h = cutHeight(word), at = this.at;
    const col = scene["fellOfMesh"], o = mesh * COLUMN_FLOATS, lineX = col[o]!, lineZ = col[o + 1]!, leanX = col[o + 2]!, leanZ = col[o + 3]!;
    const my = (h + sx * (lineX * tc + lineZ * ts) + sz * (lineZ * tc - lineX * ts)) / (size - sx * (leanX * tc + leanZ * ts) - sz * (leanZ * tc - leanX * ts));
    const x = lineX + leanX * my, z = lineZ + leanZ * my;
    at[0] = x * tc + z * ts;
    at[1] = my * size;
    at[2] = z * tc - x * ts;
    // The trunk's radius there is its narrowest box's at the cut's height.
    const boxes = this.forms.parts, box = boxes.box;
    let radius = Infinity;
    for (let b = boxes.start[form]! * 6; b < boxes.start[form + 1]! * 6; b += 6) if (Math.abs(h - box[b + 1]!) <= box[b + 4]! + 0.05) radius = Math.min(radius, Math.max(box[b + 3]!, box[b + 5]!));
    return radius < Infinity ? Math.max(0.08, radius) : 0.3;
  }

  /** The cut's light `seconds` after it. */
  private heatAt(seconds: number): number {
    return seconds < 0 ? 0 : FLASH * Math.exp(-seconds / FLASH_FADES) + (1 - FLASH) * Math.exp(-seconds / GLOW_FADES);
  }

  /** When a cut that waits starts, at `now` ms with others drawn at tick `drawn`: NaN while it still waits. A late one is moved on, by LATE_MOST ticks at the most. */
  private startOf(tick: number, came: number, now: number, drawn: number): number {
    if (tick !== tick || drawn !== drawn) return now;
    if (drawn >= tick) return now - (Math.min(LATE_MOST, drawn - tick) * 1000) / TICK_RATE;
    return now - came > WAITS_MOST * 1000 ? now : Number.NaN;
  }

  /** The frame's step: each cut is moved on to the scene's time, and the stumps that are hot are told to the near store. */
  update(f: Frame): void {
    const now = f.now, cam = f.cam, drawn = f.remote ? f.remote.tick : Number.NaN, look = LOOKS[f.tier.name];
    const dt = this.last === this.last ? Math.max(0, now - this.last) / 1000 : 0;
    this.last = now;
    // A tier with no light draws no glow: its stumps stay in their ranges.
    const hot = this.hot, most = f.tier.lit ? CUT_LIMITS.hot : 0;
    hot.count = 0;
    if (this.cuts.length + this.stumps.length + this.guesses.length === 0) return;
    this.thrown();
    let kept = 0;
    // A guess goes once the seam on the mesh has taken its place, or with no word in its time: its light has gone by then.
    for (let k = 0; k < this.guesses.length; k++) {
      const g = this.guesses[k]!, answered = g.told === g.told;
      if (answered ? now - g.told < HANDS_MS : now - g.at < GUESS_MS) {
        this.guesses[kept++] = g;
        continue;
      }
      if (!answered) this.stats.faded++;
      this.spareGuesses.push(g);
    }
    this.guesses.length = kept;
    kept = 0;
    for (let k = 0; k < this.cuts.length; k++) {
      const c = this.cuts[k]!;
      c.far = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z);
      c.whole = c.far <= CUT_LIMITS.whole;
      if (c.phase === CUT_WAITS) {
        c.start = this.startOf(c.tick, c.came, now, drawn);
        if (c.start === c.start) {
          c.phase = CUT_BEAT;
          c.lit = c.start;
          this.begin(c, f, look.sparks);
        }
      }
      const t = (now - c.start) / 1000, fall = c.fall;
      if (c.phase !== CUT_WAITS) {
        c.heat = this.heatAt((now - c.lit) / 1000);
        if (c.heat >= COLD && hot.count < most) {
          hot.refs[hot.count] = c.ref;
          hot.heat[hot.count++] = c.heat;
        }
      }
      if (!c.top || !fall) {
        // No top is shown: the cut is kept while its stump is hot.
        if (c.phase === CUT_WAITS || c.heat >= COLD) this.cuts[kept++] = c;
        else this.spare.push(c);
        continue;
      }
      if (c.phase === CUT_BEAT && t >= CUT_TIMES.beat) {
        c.phase = CUT_FALLS;
        this.hear("slide", c.x + c.cx, c.y + c.cy, c.z + c.cz);
        // What of this frame is past the beat is its first step.
        fall.step(Math.min(FRAME_MOST, t - CUT_TIMES.beat));
      } else if (c.phase >= CUT_FALLS) fall.step(Math.min(FRAME_MOST, dt));
      if (c.phase >= CUT_FALLS) {
        fall.pose(c.pose, c.x, c.y, c.z, c.ux, c.uz);
        if (fall.struck > THUD) this.thud(c, fall, f, look.dust);
        fall.struck = 0;
      }
      // The front leaves just before the burn's time, to come up to the cut by it: later for a top that has not yet lain calm a moment.
      if (c.phase === CUT_FALLS && t >= c.lies - BURN_LEAD && (fall.still || fall.calm >= CALM_FOR || t >= c.lies - BURN_LEAD + CUT_TIMES.waits)) {
        c.phase = CUT_BURNS;
        c.lies = t + BURN_LEAD;
        this.hear("burn", c.x + c.ux * fall.s, c.y + fall.y, c.z + c.uz * fall.s);
      }
      const burnt = t - c.lies;
      if (c.phase === CUT_BURNS) {
        if (burnt >= c.burns) {
          this.spare.push(c);
          continue;
        }
        const was = c.rise;
        c.rise = burnt < 0 ? (c.low * -burnt) / BURN_LEAD : c.high * (burnt / c.burns) ** BURN_EASE;
        if (c.whole && this.effects[SPARKS]! >= 0) this.embers(c, was, c.rise, now, look.sparks);
      }
      c.leaves = this.thin(c, cam);
      this.cuts[kept++] = c;
    }
    this.cuts.length = kept;
    // Stumps with no top of their own: cut again, or their top burnt out past the limit.
    kept = 0;
    for (let k = 0; k < this.stumps.length; k++) {
      const s = this.stumps[k]!;
      if (s.start !== s.start) s.start = this.startOf(s.tick, s.came, now, drawn);
      const heat = s.start === s.start ? this.heatAt((now - s.start) / 1000) : 1;
      if (heat < COLD) continue;
      if (s.start === s.start && hot.count < most) {
        hot.refs[hot.count] = s.ref;
        hot.heat[hot.count++] = heat;
      }
      this.stumps[kept++] = s;
    }
    this.stumps.length = kept;
  }

  /** A cut's seam lights, where the trunk's line crosses it, and the blade is heard through it. */
  private begin(c: Cut, f: Frame, sparks: number): void {
    const x = c.x + c.cx, y = c.y + c.cy, z = c.z + c.cz;
    this.hear("fell", x, y, z);
    if (c.whole) this.seam(c.ref, c.kind, x, y, z, c.ux, c.uz, c.radius, f.now, sparks);
  }

  /** A moment of the show for the sword's sounds (sound/wield.ts WIELD_CUES), where it happens. None is heard until the sword's code has come. */
  private hear(move: string, x: number, y: number, z: number, level = 1): void {
    WIELD.moments?.push({ move, x, y, z, level });
  }

  /** The seam lights at (x, y, z) on a trunk of radius `radius`: sparks from it the level way (ux, uz), and the wood's own splinters. */
  private seam(ref: number, kind: number, x: number, y: number, z: number, ux: number, uz: number, radius: number, now: number, sparks: number): void {
    const seed = (ref ^ Math.round(now)) >>> 0, effects = this.effects;
    this.thrown();
    if (effects[SPARKS]! >= 0) this.details.burst(effects[SPARKS]!, x, y, z, ux, 0.25, uz, seed, 2.2, Math.round(12 * sparks), -1, Number.NaN, Infinity, 1.4, 1.2);
    if (effects[FLARE]! >= 0) this.details.burst(effects[FLARE]!, x, y, z, ux, 0, uz, seed, 1 + 2 * radius, 1);
    WIELD.impacts?.melee(kind, x, y, z, ux, 0.2, uz, now, true, 2);
    this.stats.lit++;
  }

  /** The top came down on the ground: it is heard, and dust rises where it struck, more for a harder blow, and a limb's less. */
  private thud(c: Cut, fall: Fall, f: Frame, dust: number): void {
    const x = c.x + c.ux * fall.struckAt, z = c.z + c.uz * fall.struckAt, y = this.hf.heightAt(x, z), hard = fall.struckHard ? 1 : 0.5;
    // Its landing is heard: louder for a harder blow, softer for a limb's, and not for every bounce.
    if (c.landed < LANDS_MOST && f.now - c.landedAt >= LANDS_APART) {
      c.landed++;
      c.landedAt = f.now;
      this.hear("land", x, y, z, Math.min(1, Math.max(0.2, fall.struck / LAND_FULL)) * (fall.struckHard ? 1 : LAND_LIMB));
    }
    if (!c.whole || dust === 0 || this.effects[DUST]! < 0) return;
    const made = this.details.burst(this.effects[DUST]!, x, y + 0.05, z, 0, 1, 0, (c.ref ^ Math.round(f.now)) >>> 0, Math.min(5, 1.5 + fall.struck * 0.45) * hard, Math.round(Math.min(1, fall.struck / 6) * dust * hard));
    if (made > 0) this.stats.thuds++;
  }

  /** Embers from the points the burn's front passed this frame, where the top lies now. */
  private embers(c: Cut, from: number, to: number, now: number, sparks: number): void {
    const e = c.embers, p = c.pose;
    let made = 0;
    for (; c.risen < c.embersN && e[c.risen * 4 + 3]! < to; c.risen++) {
      // A frame that passes many takes a few of them.
      if (e[c.risen * 4 + 3]! < from - 1 || made >= 4) continue;
      const x = c.x + e[c.risen * 4]!, y = c.y + e[c.risen * 4 + 1]!, z = c.z + e[c.risen * 4 + 2]!;
      const wx = p[0]! * x + p[1]! * y + p[2]! * z + p[3]!, wy = p[4]! * x + p[5]! * y + p[6]! * z + p[7]!, wz = p[8]! * x + p[9]! * y + p[10]! * z + p[11]!;
      this.details.burst(this.effects[SPARKS]!, wx, Math.max(wy, this.hf.heightAt(wx, wz) + 0.05), wz, 0, 1, 0, (c.ref * 131 + c.risen * 17 + Math.round(now)) >>> 0, 0.9, Math.max(1, Math.round(2.5 * sparks)), -1, Number.NaN, Infinity, 0.35, 2);
      made++;
    }
  }

  /** The share of a top's leaves drawn: fewer where its crown is between the rider's raised view and the mount (view/wield-view.ts). */
  private thin(c: Cut, cam: Camera): number {
    const find = this.scene["nearStore"].inTheWay;
    if (!find) return 1;
    const scene = this.scene, mesh = scene["meshOfForm"][c.form]!, size = scene["sizeOfForm"][c.form]! / SIZE_UNITS, high = scene.assets.table.high[mesh]! * size, p = c.pose, crown = this.crown;
    // The crown's middle as it lies, taken as a crown standing there.
    const x = c.x, y = c.y + high * 0.775, z = c.z;
    const wx = p[0]! * x + p[1]! * y + p[2]! * z + p[3]!, wy = p[4]! * x + p[5]! * y + p[6]! * z + p[7]!, wz = p[8]! * x + p[9]! * y + p[10]! * z + p[11]!;
    crown.minX = crown.maxX = wx;
    crown.minZ = crown.maxZ = wz;
    return find(crown as unknown as ChunkBatch, 0, 1, mesh, size, wx - cam.x, wy - high * 0.775 - cam.y, wz - cam.z, this.thinned, this.share) > 0 ? this.share[0]! : 1;
  }

  /** Draws each top: at rest on its stump while it waits and through the beat, then as it falls and lies, then eaten. And each guess's ring. */
  draw(f: Frame): void {
    const scene = this.scene, arcs = scene.swordArcs;
    for (let k = 0; arcs && k < this.guesses.length; k++) {
      const g = this.guesses[k]!, t = f.now - g.at;
      if (!g.whole) continue;
      // It fades through its wait, and gives way to the seam on the mesh once the word has come.
      const shows = this.heatAt(t / 1000) * (1 - smooth(t / GUESS_MS)) * (g.told === g.told ? Math.max(0, 1 - (f.now - g.told) / HANDS_MS) : 1);
      arcs.seam(g.x, g.y, g.z, g.nx, g.ny, g.nz, g.radius, shows);
    }
    for (let k = 0; k < this.cuts.length; k++) {
      const c = this.cuts[k]!;
      if (!c.top || c.far > CUT_LIMITS.far) continue;
      if (c.phase === CUT_BURNS) scene.showFelled(f.cam, c.form, c.x, c.y, c.z, c.yaw, c.word, c.pose, FELL_EATEN, 1, c.level, c.rise, c.leaves);
      else scene.showFelled(f.cam, c.form, c.x, c.y, c.z, c.yaw, c.word, c.pose, FELL_TOP, c.heat, c.level, 0, c.leaves);
    }
  }

  /** Hands `lights` the seam's light as it is cut and the light of each burn's front, from the eye at `cam`. */
  readonly light = (lights: FireLights, cam: Camera): void => {
    const now = this.last, at = this.at;
    // A guess's seam lights the ground until its word comes: then its cut's does, by the same clock.
    for (let k = 0; k < this.guesses.length; k++) {
      const g = this.guesses[k]!, t = (now - g.at) / 1000;
      if (g.whole && g.told !== g.told && t < 3 * SEAM_FADES) lights.add(g.x - cam.x, g.y - cam.y, g.z - cam.z, SEAM_LIGHT * Math.exp(-Math.max(0, t) / SEAM_FADES), LIGHT[0], LIGHT[1], LIGHT[2], BLAST_BY_DAY, 0, 0, true);
    }
    for (let k = 0; k < this.cuts.length; k++) {
      const c = this.cuts[k]!;
      if (c.phase === CUT_WAITS || !c.whole) continue;
      const t = (now - c.lit) / 1000;
      if (t < 3 * SEAM_FADES) lights.add(c.x + c.cx - cam.x, c.y + c.cy - cam.y, c.z + c.cz - cam.z, SEAM_LIGHT * Math.exp(-t / SEAM_FADES), LIGHT[0], LIGHT[1], LIGHT[2], BLAST_BY_DAY, 0, 0, true);
      if (c.phase !== CUT_BURNS) continue;
      // The front's middle: the trunk's line carried up the tree, where the top lies.
      const p = c.pose, x = c.x + c.cx, y = c.y + c.cy + Math.max(0, c.rise), z = c.z + c.cz;
      at[0] = p[0]! * x + p[1]! * y + p[2]! * z + p[3]!;
      at[1] = p[4]! * x + p[5]! * y + p[6]! * z + p[7]!;
      at[2] = p[8]! * x + p[9]! * y + p[10]! * z + p[11]!;
      lights.add(at[0] - cam.x, at[1] + 0.5 - cam.y, at[2] - cam.z, BURN_LIGHT, LIGHT[0], LIGHT[1], LIGHT[2], BLAST_BY_DAY, 0, 0, true);
    }
  };
}
