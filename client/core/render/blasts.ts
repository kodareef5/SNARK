// What burns: a rocket's flame and the smoke it leaves, a launcher's flash and backblast, and a blast's fire, smoke, dust
// and debris. They are pictures and decide nothing. Shots (client/core/shots.ts) says what flies and what went off, and
// the scene draws what is alight.
//
// Fire is two meshes drawn by the fire program (fire-light.ts): a cone behind each rocket, and up to three lobes a blast,
// every flame in a draw and every blast's lobes in one. Everything soft is the small details' (client/core/details): a
// blast asks them for its smoke, dust, debris, sparks and scorch once, as it goes off, and they fly, land and fade there.
// A rocket's smoke is not kept at all: its path is known from how it left, so each frame it is written along it where
// smoke that old would be, a rope of lengths of it as cards among the details' (`cards`, `write`).
//
// What is see-through costs by the pixels it fills, and the tier's fill of the screen is shared out: the rockets' smoke
// has a fifth of it, the fire's lobes three tenths, and what blasts throw up the half that is left (details.ts
// BURST_SHARE). Each is held to its own, so the whole stays within the tier's.
//
// Nothing here is made in a frame: rockets and blasts are rows of typed arrays, and what is random in a blast comes from
// its seed, which every client has alike.
//
// A blast of energy (the Tek bolt's) burns nothing: it is its flash, its shock, its sparks and the dust or water it
// throws up, in the plasma's cold light.

import type { Registry } from "../../../shared/content/registry.ts";
import { SURFACE_AIR, SURFACE_BODY, SURFACE_BUILT, SURFACE_GROUND, SURFACE_VEHICLE, SURFACE_WATER } from "../../../shared/net/rockets.ts";
import { sortU32 } from "../../../shared/sort.ts";
import type { Heightfield } from "../../../shared/world/heightfield.ts";
import type { Assets } from "../assets/assets.ts";
import type { Tier } from "../assets/tiers.ts";
import { BURST_SHARE, type Details } from "../details/details.ts";
import { SHAKE_LAUNCH, Shake, blastShake } from "../view/shake.ts";
import { LOW } from "./atmosphere.ts";
import type { Camera } from "./camera.ts";
import type { Draws } from "./draws.ts";
import { FIRE_BLAZE, FIRE_FLAME, FIRE_LOBE, blazePhase, flamePhase, lobeSwell, putBlaze, putFlame, putLobe } from "./fire-light.ts";
import { BLAST_BY_DAY, FIRE_BY_DAY, FIRE_COLOUR, FIRE_LIGHT, type FireLights } from "./fire-lights.ts";
import { MIRAGE_REACH, type Mirage } from "./mirage.ts";
import { WIELD } from "../wield-hooks.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_GLOW, DETAIL_SMOKE, SMOKE_STEPS, DRAW_BLEND, DRAW_FIRE, DRAW_PLAIN, GLOW_STEPS, PASS_NEAR, TRANSIENT_BUFFER, type FramePacket } from "./packet.ts";

/** Rounds with a motor kept at once, flying or their smoke still thinning, and blasts whose fire is still alight. */
export const MAX_TRAILS = 64;
export const MAX_BURSTS = 32;
/** Puffs of one rocket's smoke a frame at most, and of every rocket's together. */
export const TRAIL_CARDS = 24;
export const MAX_TRAIL_CARDS = 384;
/** Cards a frame holds in all: the smoke, and each rocket's glow and each far blast's. */
const MAX_CARDS = 512;
/** The near depth range alone, as a draw names its ranges. */
const NEAR = 1 << PASS_NEAR;
/** Seconds a rocket's smoke hangs, and seconds between the lengths of it laid nearest the rocket. */
export const TRAIL_SECONDS = 4.5;
const TRAIL_STEP = 1 / 22;
/**
 * A puff is of a level, the count of twos its place along the path divides by: every other one is of level 0 and is gone
 * soonest, so the smoke is close set by the rocket and thins behind it, and no puff ever slides along it.
 */
const LEVEL_AGES = [0.25, 0.7, 1.9, TRAIL_SECONDS] as const;
/** Of a length's card, the share across that the smoke itself fills (detailtext.ts smokeOf): the card is that much wider than the rope. */
const ROPE_FILLS = 0.62;
/** The share of the tier's fill of the screen the rockets' smoke and glows may take, and the fire's lobes. */
export const TRAIL_SHARE = 0.2;
export const LOBE_SHARE = 0.3;
/** The ground wind is the low clouds' turned down to this share, as the details have it. */
const WIND_SHARE = 0.1;
/** Milliseconds a motor takes to settle after it lights, its flame longer and brighter meanwhile. */
const IGNITE_MS = 350;
/** Metres past which a flame is its glow alone, and a blast its glow alone; and within which a blast has three lobes, and two. */
export const FLAME_REACH = 160;
export const BURST_REACH = 250;
export const LOBES_NEAR = 60;
export const LOBES_MID = 140;
/** Scorches that lie at once, and the milliseconds one lies: a blast past those leaves none, so a fight does not paint the ground over and over. */
export const SCORCHES = 8;
const SCORCH_MS = 32000;
/** Fires a blast leaves burning on the ground at once at the most, the most one blast leaves, and the metres past which they are not drawn. */
export const MAX_LEFT = 12;
const LEFT_MOST = 4, LEFT_REACH = 120;
/** Metres the ground under a fire left burning may be above or below where the blast met it. */
const LEFT_STEP = 1.5;
/** A blast's flash's light before exposure a metre off, for each square metre of its fireball's radius, and the seconds it lasts; and its fireball's glow's. */
const FLASH_LIGHT = 60, FLASH_SECONDS = 0.25, BALL_LIGHT = 14;
/** Seconds a blast's shock takes to cross the air about it as a ring that bends what is seen through it. */
const SHOCK_SECONDS = 0.2;
/** A rocket's reach in metres, which a blast's size is measured against. */
const ROCKET_REACH = 7.5;

const word = (r: number, g: number, b: number): number => (r | (g << 8) | (b << 16) | (255 << 24)) >>> 0;

interface Look {
  /** Its fireball's share of its reach, its seconds, and its share of a tier's particles. */
  ball: number;
  life: number;
  share: number;
  /** Whether it burns: lobes, smoke, soot, debris, scorch, a glow on the ground, fires left and hot air. */
  burns: boolean;
  /** Its light's colour as it fades and at its flash, its glow's far off, and the tint of its flash and sparks (-1 for their own). */
  hot: readonly [number, number, number];
  white: readonly [number, number, number];
  far: readonly [number, number, number];
  flash: number;
  sparks: number;
}

/** A fire's colours: orange as it fades, near white at its flash. */
const FIRE = { burns: true, hot: [1, 0.42, 0.12], white: [1, 0.8, 0.55], far: [255, 170, 80], flash: -1, sparks: -1 } as const;
/** The plasma's cold blue (assets/source/core/items/weapons/plasma/asset.ts), and whiter at its flash. */
const COLD = { burns: false, hot: [0.3, 0.85, 1], white: [0.75, 0.93, 1], far: [77, 217, 255], flash: word(150, 230, 255), sparks: word(40, 190, 255) } as const;

/** How a blast is drawn by what blew, in the order of shared/content/kinds/weapons.ts BURST_LOOKS. */
const LOOKS: readonly Look[] = [
  { ball: 0.36, life: 0.85, share: 0.6, ...FIRE },
  { ball: 0.4, life: 0.9, share: 0.75, ...FIRE },
  { ball: 0.42, life: 1.05, share: 1, ...FIRE },
  { ball: 0.36, life: 0.5, share: 0.6, ...COLD },
];

/** A blast's parts among the details, in the order of PARTS. */
const FLASH = 0, GLOW = 1, SOOT = 2, SMOKE = 3, DUST = 4, DEBRIS = 5, SPARKS = 6, SCORCH = 7, SPRAY = 8, DROPS = 9, RING = 10, LAUNCH_FLASH = 11, BACKBLAST = 12, BACK_DUST = 13, WISPS = 14, MIST = 15, COLUMN = 16, CURTAIN = 17;
/** The pack's effects by their names among its details', and the column and curtain of water (details/water.ts) by their own. */
const PARTS = ["blast_flash", "blast_glow", "blast_soot", "blast_smoke", "blast_dust", "blast_debris", "blast_sparks", "scorch", "blast_spray", "splash_drops", "splash_ring", "launch_flash", "backblast", "backblast_dust", "blast_wisps", "blast_mist", "splash/blast_column", "splash/blast_curtain"] as const;
/** How many of each part a rocket's blast asks for at the most, of the fifty-four a tier's sixty leave after its three single ones and its wisps. */
const SOOT_MOST = 6, SMOKE_MOST = 11, DUST_MOST = 15, DEBRIS_MOST = 7, SPARKS_MOST = 12, PARTS_MOST = 51, WISPS_MOST = 3;
/** By what was hit (shared/net/rockets.ts SURFACE_): the share of its soot, smoke, dust, debris and sparks a blast has. */
const BY_SURFACE: readonly (readonly number[])[] = [
  [1, 1, 0, 0, 1.6],
  [1, 1, 1, 1, 1],
  [1, 1, 0.6, 1.3, 1],
  [0.2, 0.3, 0, 0, 0.3],
  [1, 1, 0, 0.7, 1.5],
  [1, 1, 0, 1, 1.5],
];
/** The share of a lobe's life past which a hundredth of it shows at the most (fire-light.ts lobeLight), and it is not drawn. */
const LOBE_ENDS = 0.88;
/** The share of a blast's fire's life from which the smoke nearer than it is drawn over it. */
const VEIL_FROM = 0.3;
/** The colour of the dust off something built, by what it is made of (MADE_): unknown, thatch, wood, stone, metal; and of its debris, which is darker. */
export const MADE_TINT: readonly number[] = [word(150, 146, 138), word(176, 150, 96), word(128, 96, 64), word(150, 146, 138), word(96, 100, 108)];
const MADE_CHUNK: readonly number[] = [word(84, 80, 74), word(112, 92, 54), word(74, 52, 32), word(88, 84, 78), word(52, 56, 62)];
/** The colour of the clods a blast throws off the ground, and of the shards off a body or a vehicle. */
const CLOD_TINT = word(56, 44, 34);
const SHARD_TINT = word(46, 48, 54);

/** The floats a blast keeps of each of its lobes: where it is from the blast, its radius, the seconds it waits, how far it moves in its life, and its seed. */
const LOBE = 9;
const LOBES = 3;

/** 0 under `a`, 1 over `b`, and eased between. */
function smooth(a: number, b: number, v: number): number {
  const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a);
  return t * t * (3 - 2 * t);
}

export class Blasts {
  /** The owner replaces this when the server's tuning arrives. */
  reg: Registry;
  /** Off, nothing of it is drawn: a page's before and after (client/core/passes.ts "bursts"). */
  on = true;
  /** What its blasts and the viewer's own launches shake the view by (client/core/sight.ts). */
  readonly shake = new Shake();
  /** Pixels the view is high, which a far rocket's glow is sized by. The scene sets it. */
  viewHeight = 720;
  /** Lights handed on with the blasts' own, from the eye: a cut tree's (tree-cut-late.ts). */
  more: ((lights: FireLights, cam: Camera) => void) | null = null;
  /** Flames, blasts' draws and cards put in the last frame, the lobes among them, and the share of the screen they cover. */
  flames = 0;
  draws = 0;
  lobes = 0;
  fill = 0;
  /** Cards written this frame (`cards`), and the share of the screen they cover. */
  count = 0;
  private cardFill = 0;

  private readonly assets: Assets | null;
  private readonly put: Draws | null;
  private readonly details: Details | null;
  private readonly cone: number;
  private readonly lobe: number;
  /** Each part's effect among the details', -1 where the pack has none. */
  private readonly parts = new Int32Array(PARTS.length).fill(-1);

  // Rounds with a motor: 0 free, 1 flying, 2 gone and its smoke thinning.
  private readonly tLive = new Uint8Array(MAX_TRAILS);
  private readonly tKey = new Float64Array(MAX_TRAILS);
  private readonly tOwn = new Uint8Array(MAX_TRAILS);
  private readonly tFrom = new Float64Array(MAX_TRAILS * 3);
  private readonly tWay = new Float32Array(MAX_TRAILS * 3);
  private readonly tFall = new Float32Array(MAX_TRAILS);
  private readonly tFlame = new Float32Array(MAX_TRAILS);
  private readonly tBorn = new Float64Array(MAX_TRAILS);
  private readonly tEnd = new Float64Array(MAX_TRAILS);
  /** Where its tail is and its way, as `at` last said, and the frame it said so in. */
  private readonly tAt = new Float64Array(MAX_TRAILS * 6);
  private readonly tSeen = new Uint32Array(MAX_TRAILS);
  private readonly tSeed = new Float32Array(MAX_TRAILS);

  // Blasts whose fire is alight.
  private readonly bLive = new Uint8Array(MAX_BURSTS);
  private readonly bAt = new Float64Array(MAX_BURSTS * 3);
  private readonly bBorn = new Float64Array(MAX_BURSTS);
  private readonly bLife = new Float32Array(MAX_BURSTS);
  private readonly bBall = new Float32Array(MAX_BURSTS);
  private readonly bLobes = new Uint8Array(MAX_BURSTS);
  /** Its index into LOOKS. */
  private readonly bLook = new Uint8Array(MAX_BURSTS);
  /** Its soot's shade and its heat, and how far under it the ground it stands on is (Infinity for none). */
  private readonly bTone = new Float32Array(MAX_BURSTS);
  private readonly bHeat = new Float32Array(MAX_BURSTS);
  private readonly bFloor = new Float32Array(MAX_BURSTS);
  private readonly bLobe = new Float32Array(MAX_BURSTS * LOBES * LOBE);

  // Fires left burning where a blast met the ground: where, when it was lit, its seconds, its height and its seed.
  private readonly lAt = new Float64Array(MAX_LEFT * 3);
  private readonly lBorn = new Float64Array(MAX_LEFT).fill(-Infinity);
  private readonly lLife = new Float32Array(MAX_LEFT);
  private readonly lHigh = new Float32Array(MAX_LEFT);
  private readonly lSeed = new Float32Array(MAX_LEFT);
  /** Fires left burning that the last frame drew. */
  left = 0;

  /** How far the rockets' smoke is thinned to keep its share of the screen: the levels of its lengths left out, 0 to 3. */
  private thin = 0;
  private calm = 0;
  /** When each of the last scorches was left. */
  private readonly scorched = new Float64Array(SCORCHES).fill(-Infinity);
  private serial = 1;
  private seeded = 0;
  private tier: Tier | null = null;
  private eyeX = NaN;
  private eyeY = NaN;
  private eyeZ = NaN;
  /** This frame's cards, the keys they are put far to near by, and the depths they reach. */
  private readonly held = new Float32Array(MAX_CARDS * DETAIL_FLOATS);
  private readonly heldWords = new Uint32Array(this.held.buffer);
  private readonly keys = new Uint32Array(MAX_CARDS);
  private nearest = Infinity;
  private farthest = -Infinity;
  private readonly order = new Uint8Array(LOBES);
  // The order a frame draws its blasts in, and how far each cooling one in view is (-1 for the rest).
  private readonly turn = new Uint8Array(MAX_BURSTS);
  private readonly away = new Float32Array(MAX_BURSTS);
  /** The ground a blast leaves its fires on: with none they stand at the height the blast met. */
  hf: Heightfield | null = null;
  private readonly depth = new Float32Array(LOBES);

  /**
   * `assets` holds the fire's meshes, `put` writes its draws, and `details` takes what a blast throws up. Without them
   * it keeps what it is told and draws nothing.
   */
  constructor(reg: Registry, assets: Assets | null = null, put: Draws | null = null, details: Details | null = null) {
    this.reg = reg;
    this.assets = assets;
    this.put = put;
    this.details = details;
    this.cone = assets ? assets.table.find("core:fire_cone") : -1;
    this.lobe = assets ? assets.table.find("core:fire_lobe") : -1;
    PARTS.forEach((name, k) => {
      const effect = details ? details.effectOf(name.includes("/") ? name : `core:details/${name}`) : -1;
      this.parts[k] = effect;
      // The splashes are a body's too, and are drawn when this is off.
      if (effect >= 0 && k !== DROPS && k !== RING) details!.muted[effect] = 1;
    });
  }

  /** The next of a blast's random numbers, 0 to 1 (mulberry32, as shared/rng.ts has it). */
  private next(): number {
    let t = (this.seeded = (this.seeded + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** The row of round `key`, or -1. */
  private trail(key: number): number {
    for (let t = 0; t < MAX_TRAILS; t++) if (this.tLive[t] === 1 && this.tKey[t] === key) return t;
    return -1;
  }

  /**
   * A round with a motor left (ox, oy, oz) at `bornMs`, which may be past, at the velocity (vx, vy, vz), falling at
   * `gravity`, with `flame` metres of fire behind it. `key` names it until `end`: any whole number no other flying round has.
   * Its smoke is laid along that path from then on.
   */
  fly(key: number, ox: number, oy: number, oz: number, vx: number, vy: number, vz: number, gravity: number, flame: number, bornMs: number, own = false): void {
    let t = this.trail(key);
    if (t < 0) {
      // A free row, else the one whose smoke is oldest, else the round longest in the air.
      let gone = -1;
      for (let k = 0; k < MAX_TRAILS && t < 0; k++) {
        if (this.tLive[k] === 0) t = k;
        else if (this.tLive[k] === 2 && (gone < 0 || this.tEnd[k]! < this.tEnd[gone]!)) gone = k;
      }
      if (t < 0) t = gone;
      if (t < 0) {
        t = 0;
        for (let k = 1; k < MAX_TRAILS; k++) if (this.tBorn[k]! < this.tBorn[t]!) t = k;
      }
    }
    this.tLive[t] = 1;
    this.tKey[t] = key;
    this.tOwn[t] = own ? 1 : 0;
    this.tFrom[t * 3] = ox;
    this.tFrom[t * 3 + 1] = oy;
    this.tFrom[t * 3 + 2] = oz;
    this.tWay[t * 3] = vx;
    this.tWay[t * 3 + 1] = vy;
    this.tWay[t * 3 + 2] = vz;
    this.tFall[t] = gravity;
    this.tFlame[t] = flame;
    this.tBorn[t] = bornMs;
    this.tEnd[t] = NaN;
    this.tSeen[t] = 0;
    const s = key * 0.618034 + ox * 0.0137 + oz * 0.0071;
    this.tSeed[t] = s - Math.floor(s);
  }

  /** Where round `key`'s tail is this frame and its unit way: its flame is drawn there. Once a frame while it flies. */
  at(key: number, x: number, y: number, z: number, dx: number, dy: number, dz: number): void {
    const t = this.trail(key);
    if (t < 0) return;
    const o = t * 6, a = this.tAt;
    a[o] = x;
    a[o + 1] = y;
    a[o + 2] = z;
    a[o + 3] = dx;
    a[o + 4] = dy;
    a[o + 5] = dz;
    this.tSeen[t] = this.serial;
  }

  /** Round `key` is gone: its flame is out, and its smoke ends where it was at `nowMs` and thins away. */
  end(key: number, nowMs: number): void {
    const t = this.trail(key);
    if (t < 0) return;
    this.tLive[t] = 2;
    this.tEnd[t] = nowMs;
  }

  /** How many of a part a blast asks for: from `least` to `most` of it by its seed, times the tier's `unit` and what was hit's share of it. */
  private part(most: number, least: number, unit: number): number {
    return Math.floor((least + (most - least) * this.next()) * unit);
  }

  /**
   * Asks the details for `count` of a part at a place, along the unit way out (nx, ny, nz): how many they made. `share`
   * is the most the part may take of what bursts may fill of the screen, so that each part of a blast leaves room for the next.
   */
  private ask(part: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, seed: number, scale: number, count: number, tint = -1, share = 1, speed = scale, life = 1): number {
    const effect = this.parts[part]!;
    if (effect < 0 || count <= 0) return 0;
    return this.details!.burst(effect, x, y, z, nx, ny, nz, (seed + part * 0x9e3779b1) >>> 0, scale, count, tint, Number.NaN, share * BURST_SHARE * (this.tier?.details.fill ?? 1), speed, life);
  }

  /**
   * A launcher fired: a flash at its muzzle (mx, my, mz) along the unit way (dx, dy, dz), and a backblast from its vent
   * (vx, vy, vz) against it. `own` is the viewer's own shot, which shakes its view.
   */
  launch(mx: number, my: number, mz: number, vx: number, vy: number, vz: number, dx: number, dy: number, dz: number, seed: number, own: boolean, nowMs: number): void {
    if (own) this.shake.add(SHAKE_LAUNCH, nowMs);
    if (!this.details) return;
    this.seeded = seed >>> 0;
    const cap = (this.tier?.bursts.particles ?? 60) / 60;
    this.ask(LAUNCH_FLASH, mx, my, mz, dx, dy, dz, seed, 1, 1);
    this.ask(BACKBLAST, vx, vy, vz, -dx, -dy, -dz, seed, 1, Math.max(2, Math.round((6 + 2 * this.next()) * cap)), -1, 0.3);
    // Dust off the ground behind the shooter, where the blast of gas meets it.
    this.ask(BACK_DUST, vx - dx * 2.2, vy, vz - dz * 2.2, 0, 1, 0, seed, 1, Math.max(1, Math.round((4 + 2 * this.next()) * cap)), -1, 0.15);
  }

  /**
   * A blast at (x, y, z) reaching `radius` metres, on a surface whose unit way out is (nx, ny, nz). `look` is an index
   * into BURST_LOOKS, `surface` and `made` what it met (shared/net/rockets.ts SURFACE_, MADE_), and `seed` what every
   * client draws it from (blastSeed).
   */
  burst(look: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, radius: number, surface: number, made: number, seed: number, nowMs: number): void {
    if (!LOOKS[look]) look = 0;
    const recipe = LOOKS[look]!, burns = recipe.burns;
    const scale = radius / ROCKET_REACH;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 0.5 || surface === SURFACE_AIR) {
      nx = 0;
      ny = 1;
      nz = 0;
    } else {
      nx /= nl;
      ny /= nl;
      nz /= nl;
    }
    const far = Math.hypot(x - this.eyeX, y - this.eyeY, z - this.eyeZ);
    this.shake.add(blastShake(far, radius), nowMs);
    this.seeded = seed >>> 0;
    // The fire: a row of its own, the oldest blast's if none is free.
    let b = 0;
    for (let k = 0; k < MAX_BURSTS; k++) {
      if (this.bLive[k] === 0) {
        b = k;
        break;
      }
      if (this.bBorn[k]! < this.bBorn[b]!) b = k;
    }
    const ball = radius * recipe.ball * (surface === SURFACE_WATER ? 0.7 : surface === SURFACE_BODY ? 0.85 : 1);
    const round = surface === SURFACE_AIR || surface === SURFACE_BODY || surface === SURFACE_VEHICLE;
    const count = surface === SURFACE_WATER ? 1 : 2 + (this.next() > 0.3 ? 1 : 0);
    this.bLive[b] = 1;
    this.bAt[b * 3] = x;
    this.bAt[b * 3 + 1] = y;
    this.bAt[b * 3 + 2] = z;
    this.bBorn[b] = nowMs;
    this.bLife[b] = recipe.life * (0.9 + 0.2 * this.next()) * Math.sqrt(Math.max(0.4, scale));
    this.bBall[b] = ball;
    this.bLobes[b] = burns ? count : 0;
    this.bLook[b] = look;
    this.bTone[b] = 0.02 + 0.035 * this.next();
    this.bHeat[b] = surface === SURFACE_WATER ? 0.8 : 1;
    // Fire that stands on the ground or the water fades into it.
    this.bFloor[b] = (surface === SURFACE_GROUND || surface === SURFACE_WATER) && ny > 0.7 ? 0 : Infinity;
    // Two ways across the way out, for the lobes beside the first.
    let ax = nz, ay = 0, az = -nx;
    if (Math.abs(ny) > 0.9) {
      ax = 1;
      az = 0;
      ay = -nx / ny;
    }
    const al = Math.hypot(ax, ay, az);
    ax /= al;
    ay /= al;
    az /= al;
    const bx = ny * az - nz * ay, by = nz * ax - nx * az, bz = nx * ay - ny * ax;
    const rise = surface === SURFACE_BUILT ? 0.45 : 0.25;
    const first = this.next() * Math.PI * 2;
    for (let k = 0; burns && k < LOBES; k++) {
      const o = (b * LOBES + k) * LOBE, l = this.bLobe;
      // The second leans out one way and the third the other, so the three are never one ball.
      const turn = first + (k === 2 ? Math.PI * (0.7 + 0.6 * this.next()) : 0.4 * (this.next() - 0.5));
      const out = this.next(), up = this.next(), size = this.next(), wait = this.next();
      const cx = ax * Math.cos(turn) + bx * Math.sin(turn), cy = ay * Math.cos(turn) + by * Math.sin(turn), cz = az * Math.cos(turn) + bz * Math.sin(turn);
      // The first is the largest and stands on what was hit, or is the middle of a blast in the air. The second is
      // beside it; the third is small, begins over it, and rolls up and over as it burns.
      const r = ball * (k === 0 ? 0.92 + 0.16 * size : k === 1 ? 0.52 + 0.2 * size : 0.4 + 0.18 * size);
      const side = k === 0 ? 0 : k === 1 ? 0.8 + 0.25 * out : 0.25 + 0.2 * out;
      const along = round ? (k === 0 ? 0 : k === 1 ? 0.3 * (up - 0.5) : 0.75 + 0.2 * up) : k === 0 ? 0.72 : k === 1 ? 0.4 + 0.2 * up : 1.05 + 0.25 * up;
      l[o] = (cx * side + nx * along) * ball;
      l[o + 1] = (cy * side + ny * along) * ball;
      l[o + 2] = (cz * side + nz * along) * ball;
      l[o + 3] = r;
      l[o + 4] = k === 0 ? 0 : k === 1 ? 0.03 + 0.05 * wait : 0.08 + 0.07 * wait;
      // It is thrown out along the surface's way out, and rises.
      const thrown = (round ? 0.15 : k === 2 ? 0.7 + 0.3 * up : 0.3 + 0.2 * up) * ball, drift = (k === 0 ? 0 : k === 1 ? 0.4 : 0.65) * ball;
      l[o + 5] = cx * drift + nx * thrown;
      l[o + 6] = cy * drift + ny * thrown + rise * ball * (k === 2 ? 1.6 : 1);
      l[o + 7] = cz * drift + nz * thrown;
      l[o + 8] = this.next();
    }
    if (!this.details) return;
    // What it throws up, within the tier's particles for a blast: its three single ones, then each part's share.
    const cap = (this.tier?.bursts.particles ?? 60) * recipe.share;
    const unit = Math.max(0, cap - 3 - WISPS_MOST) / PARTS_MOST;
    const shares = BY_SURFACE[surface] ?? BY_SURFACE[SURFACE_GROUND]!;
    const lift = 0.25 * scale;
    const px = x + nx * lift, py = y + ny * lift, pz = z + nz * lift;
    // A flash is at the fireball's middle, so the ground does not cut it; by the eye it is no wider than the view.
    this.ask(FLASH, x + nx * 0.55 * ball, y + ny * 0.55 * ball, z + nz * 0.55 * ball, nx, ny, nz, seed, far < ROCKET_REACH * scale ? Math.max(0.15, far / ROCKET_REACH) : scale, 1, recipe.flash);
    // Each part has its share of what a blast may fill of the screen, so one by the eye is still all of them: the
    // scorch, which is little; the ring of dust, which is the blast's reach and what a player must read; then the smoke.
    if (burns && surface === SURFACE_GROUND) {
      let oldest = 0;
      for (let k = 1; k < SCORCHES; k++) if (this.scorched[k]! < this.scorched[oldest]!) oldest = k;
      if (nowMs - this.scorched[oldest]! > SCORCH_MS && this.ask(SCORCH, x, y + 0.05, z, 0, 1, 0, seed, scale, 1) > 0) this.scorched[oldest] = nowMs;
    }
    const built = surface === SURFACE_BUILT;
    if (surface === SURFACE_WATER) {
      // A column of water and the curtain it falls as, and a thin wave of mist on the water, which are most of it; no
      // dust and no scorch, and little smoke. A pack without the water's sheets throws up its spray of smoke instead.
      if (this.parts[COLUMN]! >= 0) {
        this.ask(COLUMN, x, y + 0.1, z, 0, 1, 0, seed, scale, this.part(7, 5, unit), -1, 0.25, Math.sqrt(scale), Math.sqrt(scale));
        this.ask(CURTAIN, x, y + 0.1, z, 0, 1, 0, seed, scale, this.part(7, 5, unit), -1, 0.2, Math.sqrt(scale), Math.sqrt(scale));
      } else this.ask(SPRAY, x, y + 0.1, z, 0, 1, 0, seed, scale, this.part(13, 9, unit), -1, 0.4);
      this.ask(MIST, x, y + 0.1, z, 0, 1, 0, seed, 0.85 * scale, this.part(6, 4, unit), -1, 0.15);
      this.ask(DROPS, x, y + 0.05, z, 0, 1, 0, seed, 6 * scale, this.part(14, 10, unit));
      this.ask(RING, x, y + 0.03, z, 0, 1, 0, seed, 6.5 * scale, 2);
    } else this.ask(DUST, px, py, pz, nx, ny, nz, seed, scale, this.part(DUST_MOST, 12, unit * shares[2]!), built ? MADE_TINT[made] ?? MADE_TINT[0]! : -1, 0.3);
    if (burns) {
      // Off water its smoke is small beside its spray.
      const dark = surface === SURFACE_WATER ? 0.55 * scale : scale;
      this.ask(SMOKE, px, py, pz, nx, ny, nz, seed, dark, this.part(SMOKE_MOST, 7, unit * shares[1]!), -1, 0.5);
      this.ask(SOOT, px, py, pz, nx, ny, nz, seed, dark, this.part(SOOT_MOST, 4, unit * shares[0]!), -1, 0.2);
      // Clods off the ground, pieces of what was built in its own colour, shards off a body or a vehicle; a few trail smoke.
      const chunk = built ? MADE_CHUNK[made] ?? MADE_CHUNK[0]! : surface === SURFACE_GROUND ? CLOD_TINT : SHARD_TINT;
      const chunks = this.ask(DEBRIS, px, py, pz, nx, ny, nz, seed, scale, this.part(DEBRIS_MOST, 5, unit * shares[3]!), chunk);
      if (chunks > 0) this.ask(WISPS, px, py, pz, nx, ny, nz, seed, scale, Math.min(WISPS_MOST, chunks), -1, 0.1);
    }
    this.ask(SPARKS, px, py, pz, nx, ny, nz, seed, scale, this.part(SPARKS_MOST, 9, unit * shares[4]!), recipe.sparks);
    // Energy leaves nothing glowing on the ground and nothing burning.
    if (!burns) return;
    if (surface === SURFACE_GROUND) this.ask(GLOW, x, y + 0.06, z, 0, 1, 0, seed, scale, 1);
    // What it leaves burning on level ground: a few small fires within its scorch, each for some seconds, by its seed.
    if (surface === SURFACE_GROUND && ny > 0.7) {
      const count = Math.min(LEFT_MOST, Math.max(1, Math.round((2 + 2 * this.next()) * Math.min(1, cap / 60))));
      for (let k = 0; k < count; k++) {
        // The oldest gives up its place.
        let slot = 0;
        for (let j = 1; j < MAX_LEFT; j++) if (this.lBorn[j]! < this.lBorn[slot]!) slot = j;
        const turn = this.next() * Math.PI * 2, out = (0.12 + 0.3 * Math.sqrt(this.next())) * radius;
        const lx = x + Math.cos(turn) * out, lz = z + Math.sin(turn) * out;
        // Lit as the fireball passes, not all at once.
        const born = nowMs + 150 + 350 * this.next(), life = 4 + 4 * this.next(), high = (0.35 + 0.5 * this.next()) * Math.sqrt(Math.max(0.4, scale)), own = this.next();
        // It stands on the ground under it, and there is none over water or past a drop or a bank.
        const hf = this.hf, ly = hf ? hf.heightAt(lx, lz) : y;
        if (hf && (hf.waterTop(lx, ly, lz) >= ly || Math.abs(ly - y) > LEFT_STEP)) continue;
        this.lAt[slot * 3] = lx;
        this.lAt[slot * 3 + 1] = ly;
        this.lAt[slot * 3 + 2] = lz;
        this.lBorn[slot] = born;
        this.lLife[slot] = life;
        this.lHigh[slot] = high;
        this.lSeed[slot] = own;
      }
    }
  }

  /**
   * This frame's cards, before the details are written, so that room is kept for them (`count`): each rocket's smoke
   * along its path, its glow, and the glow that is all of a blast too far off for its fire.
   */
  cards(cam: Camera, nowMs: number, firstPerson = false): void {
    this.count = 0;
    this.nearest = Infinity;
    this.farthest = -Infinity;
    this.cardFill = 0;
    if (!this.on) return;
    const screen = 4 * Math.tan(cam.fovY / 2) ** 2 * cam.aspect;
    const pixel = (2 * Math.tan(cam.fovY / 2)) / this.viewHeight;
    const wx = LOW.wind[0] * WIND_SHARE, wz = LOW.wind[1] * WIND_SHARE;
    // What the smoke may fill of the screen, what it would have filled had none been left out, and what it has.
    const most = TRAIL_SHARE * (this.tier?.details.fill ?? 1);
    let smoke = 0, wanted = 0;
    for (let t = 0; t < MAX_TRAILS; t++) {
      const live = this.tLive[t]!;
      if (live === 0) continue;
      const now = (nowMs - this.tBorn[t]!) / 1000;
      const until = live === 2 ? (this.tEnd[t]! - this.tBorn[t]!) / 1000 : now;
      if (now - until > TRAIL_SECONDS) {
        this.tLive[t] = 0;
        continue;
      }
      const f = t * 3;
      const ox = this.tFrom[f]! - cam.x, oy = this.tFrom[f + 1]! - cam.y, oz = this.tFrom[f + 2]! - cam.z;
      const vx = this.tWay[f]!, vy = this.tWay[f + 1]!, vz = this.tWay[f + 2]!, fall = this.tFall[t]!;
      const speed = Math.hypot(vx, vy, vz);
      const seed = this.tSeed[t]!;
      // Its glow, a few pixels at least however far, and the hot gas just behind its flame.
      if (live === 1 && this.tSeen[t] === this.serial) {
        const a = this.tAt, o = t * 6;
        const x = a[o]! - cam.x, y = a[o + 1]! - cam.y, z = a[o + 2]! - cam.z;
        const d = Math.hypot(x, y, z);
        const ignite = Math.max(0, 1 - (nowMs - this.tBorn[t]!) / IGNITE_MS);
        if (d > 0.5) {
          const half = Math.max(0.5 * (1 + ignite), 5 * pixel * d);
          this.glow(cam, x, y, z, half, 0, 1, 0, half, 255, 200, 120, 5, 1, screen);
          // Two metres of hot gas behind the flame, before it is smoke.
          const long = 1 + 0.5 * ignite;
          this.glow(cam, x - a[o + 3]! * long, y - a[o + 4]! * long, z - a[o + 5]! * long, 0.3 * (1 + ignite), -a[o + 3]!, -a[o + 4]!, -a[o + 5]!, long, 255, 130, 45, 1.5, Math.min(1, d / 2), screen);
        }
      }
      // Fewer lengths far off, and fewer while the smoke is over its share.
      const head = Math.min(now, until);
      const hx = ox + vx * head, hy = oy + vy * head - 0.5 * fall * head * head, hz = oz + vz * head;
      const hd = Math.hypot(hx, hy, hz);
      const down = hd > 0 && speed > 0 ? Math.abs(hx * vx + hy * (vy - fall * head) + hz * vz) / (hd * speed) : 0;
      const far = (hd > 160 ? 2 : hd > 80 ? 1 : 0) + this.thin;
      // Level and square to the path, for the way each length is off the line.
      const sl = Math.hypot(vx, vz) || 1, sx = -vz / sl, sz = vx / sl;
      let written = 0;
      // From the newest length back: every one within the first age, every other within the second, and so on.
      for (let next = Math.floor(until / TRAIL_STEP); next >= 0 && written < TRAIL_CARDS && smoke < MAX_TRAIL_CARDS; ) {
        const age = now - next * TRAIL_STEP;
        if (age >= TRAIL_SECONDS) break;
        // Seen down the path, the lengths far along it lie over one another, and those near the eye do not.
        const at = next * TRAIL_STEP;
        const nd = Math.hypot(ox + vx * at, oy + vy * at, oz + vz * at);
        const least = Math.min(3, far + (down > 0.97 ? (nd > 24 ? 2 : nd > 9 ? 1 : 0) : down > 0.85 && nd > 24 ? 1 : 0));
        const need = Math.max(age < LEVEL_AGES[0] ? 0 : age < LEVEL_AGES[1] ? 1 : age < LEVEL_AGES[2] ? 2 : 3, least);
        const step = 1 << need;
        if ((next & (step - 1)) !== 0) {
          next &= ~(step - 1);
          continue;
        }
        const j = next, then = j * TRAIL_STEP;
        next -= step;
        const level = j === 0 ? 3 : (j & 1) !== 0 ? 0 : (j & 2) !== 0 ? 1 : (j & 4) !== 0 ? 2 : 3;
        const lasts = LEVEL_AGES[level]!;
        // Dense as it comes out of the flame, thinner as it ages, going as its level's time comes and at the last.
        let shows = (0.92 - 0.17 * smooth(1, 3, age)) * Math.min(1, age / 0.05) * (1 - smooth(3.4, TRAIL_SECONDS, age)) * (level < 3 ? Math.min(1, (lasts - age) / (lasts * 0.35)) : 1);
        if (shows <= 0.01) continue;
        // Each length its own size and its own way off the line, so the rope is lumpy and no tube.
        const k1 = (j * 0.618034 + seed * 7.13) % 1, k2 = (j * 0.381966 + seed * 3.71) % 1;
        const rope = (0.2 + 1.3 * Math.min(1.25, age / 3) ** 0.7) * (0.78 + 0.44 * k1);
        const wide = rope / ROPE_FILLS;
        // Carried by the wind, rising a little, and spreading.
        const off = (k2 - 0.5) * 1.3 * rope;
        const x = ox + vx * then + wx * age + sx * off;
        const y = oy + vy * then - 0.5 * fall * then * then + 0.22 * age + (k1 - 0.5) * 0.8 * rope;
        const z = oz + vz * then + wz * age + sz * off;
        const d = Math.hypot(x, y, z);
        shows *= Math.min(1, Math.max(0, (d - 0.4 - rope) / 1.5));
        if (shows <= 0.01) continue;
        // Drawn out along the path as far as the next length of its level, as the eye sees it.
        let tx = vx, ty = vy - fall * then, tz = vz;
        const tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl;
        ty /= tl;
        tz /= tl;
        const ex = x / d, ey = y / d, ez = z / d, dot = tx * ex + ty * ey + tz * ez;
        // The shooter's own lengths overlap the sight when viewed along the departing rocket.
        if (firstPerson && this.tOwn[t]) shows *= 1 - 0.92 * smooth(0.9, 0.99, dot);
        let ax = tx - ex * dot, ay = ty - ey * dot, az = tz - ez * dot;
        const seen = Math.hypot(ax, ay, az);
        if (seen < 1e-3) {
          ax = ey;
          ay = -ex;
          az = 0;
        }
        const al = Math.hypot(ax, ay, az) || 1;
        ax /= al;
        ay /= al;
        az /= al;
        // A card holds a length of at most sixteen of its widths less a step (packet.ts SMOKE_STEPS).
        const long = Math.min(15.9 * wide, Math.max(wide, TRAIL_STEP * step * speed * 0.62 * seen));
        if (!cam.boxVisible(x - long, y - long, z - long, x + long, y + long, z + long)) continue;
        const share = Math.min(1, (4 * long * wide * ROPE_FILLS) / (Math.max(d, 0.5) ** 2 * screen)) * shows;
        wanted += share;
        if (this.cardFill + share > most) continue;
        const n = this.card(cam, x, y, z, ax * long, ay * long, az * long, (ey * az - ez * ay) * wide, (ez * ax - ex * az) * wide, (ex * ay - ey * ax) * wide);
        if (n < 0) break;
        // Near white for its first second, then greying; torn from then on.
        const grey = Math.round(240 - 62 * smooth(0.8, 3.2, age) - 12 * seed);
        this.heldWords[n + DETAIL.colourA] = word(grey, grey, grey - 3);
        this.heldWords[n + DETAIL.colourB] = ((j * 97 + t * 31) & 255) | (Math.round(230 * Math.min(1, Math.max(0, (age - 1) / 3))) << 8);
        this.heldWords[n + DETAIL.misc] = ((DETAIL_SMOKE << 8) | (Math.round(shows * 255) << 16) | (Math.max(SMOKE_STEPS, Math.min(255, Math.round((long / wide) * SMOKE_STEPS))) << 24)) >>> 0;
        this.cardFill += share;
        written++;
        smoke++;
      }
    }
    // Over its share, the smoke is laid a level coarser from the next frame; well under it for a while, a level finer again.
    if (wanted > most) {
      this.thin = Math.min(3, this.thin + 1);
      this.calm = 0;
    } else if (wanted < 0.45 * most && this.thin > 0 && ++this.calm > 20) {
      this.thin--;
      this.calm = 0;
    }
    // A blast too far off for its fire is one glow.
    for (let b = 0; b < MAX_BURSTS; b++) {
      if (this.bLive[b] === 0) continue;
      const x = this.bAt[b * 3]! - cam.x, y = this.bAt[b * 3 + 1]! - cam.y, z = this.bAt[b * 3 + 2]! - cam.z;
      const age = (nowMs - this.bBorn[b]!) / (1000 * this.bLife[b]!);
      if (Math.hypot(x, y, z) <= BURST_REACH || age >= 0.6 || age < 0) continue;
      const half = this.bBall[b]! * 1.6 * lobeSwell(age), [r, g, bl] = LOOKS[this.bLook[b]!]!.far;
      this.glow(cam, x, y + this.bBall[b]! * 0.5, z, half, 0, 1, 0, half, r, g, bl, 3 * (1 - age / 0.6), 1, screen);
    }
  }

  /** Room for one more card at (x, y, z) from the eye with those half axes: where its words begin, or -1. */
  private card(cam: Camera, x: number, y: number, z: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    if (this.count >= MAX_CARDS) return -1;
    const k = this.count++, n = k * DETAIL_FLOATS, c = this.held;
    c[n] = x;
    c[n + 1] = y;
    c[n + 2] = z;
    c[n + DETAIL.along] = ax;
    c[n + DETAIL.along + 1] = ay;
    c[n + DETAIL.along + 2] = az;
    c[n + DETAIL.across] = bx;
    c[n + DETAIL.across + 1] = by;
    c[n + DETAIL.across + 2] = bz;
    // No floor to fade toward.
    c[n + DETAIL.floor] = -1e6;
    const d = Math.hypot(x, y, z);
    this.keys[k] = (0x7ffff - Math.min(0x7ffff, Math.floor(d * 64))) * MAX_CARDS + k;
    const depth = cam.depth(x, y, z), reach = Math.abs(cam.depth(ax, ay, az)) + Math.abs(cam.depth(bx, by, bz));
    if (depth - reach < this.nearest) this.nearest = depth - reach;
    if (depth + reach > this.farthest) this.farthest = depth + reach;
    return n;
  }

  /** A card of light with no surface: `half` across, and `wide` along the unit way (ax, ay, az) as the eye sees it, of a colour `bright` times as bright, `shows` of it. */
  private glow(cam: Camera, x: number, y: number, z: number, half: number, ax: number, ay: number, az: number, wide: number, r: number, g: number, b: number, bright: number, shows: number, screen: number): void {
    const d = Math.hypot(x, y, z);
    if (d < 0.3 || shows <= 0 || !cam.boxVisible(x - wide - half, y - wide - half, z - wide - half, x + wide + half, y + wide + half, z + wide + half)) return;
    const ex = x / d, ey = y / d, ez = z / d, dot = ax * ex + ay * ey + az * ez;
    // Square to the eye: its way less the part toward the eye, and across that.
    let px = ax - ex * dot, py = ay - ey * dot, pz = az - ez * dot;
    const seen = Math.hypot(px, py, pz);
    if (seen < 1e-3) {
      px = ey;
      py = -ex;
      pz = 0;
    }
    const pl = Math.hypot(px, py, pz) || 1;
    px /= pl;
    py /= pl;
    pz /= pl;
    const long = Math.max(half, wide * seen);
    const n = this.card(cam, x, y, z, px * long, py * long, pz * long, (ey * pz - ez * py) * half, (ez * px - ex * pz) * half, (ex * py - ey * px) * half);
    if (n < 0) return;
    this.heldWords[n + DETAIL.colourA] = this.heldWords[n + DETAIL.colourB] = word(r, g, b);
    this.heldWords[n + DETAIL.misc] = ((DETAIL_GLOW << 8) | (Math.round(Math.min(1, shows) * 255) << 16) | (Math.max(1, Math.min(255, Math.round(bright * GLOW_STEPS))) << 24)) >>> 0;
    this.cardFill += Math.min(1, (4 * long * half) / (Math.max(d, 0.5) ** 2 * screen)) * Math.min(1, shows);
  }

  /** Writes the frame's cards into `p` after what is there, far to near. */
  write(p: FramePacket): void {
    if (this.count === 0) return;
    sortU32(this.keys, this.count);
    for (let k = 0; k < this.count; k++) {
      const from = (this.keys[k]! % MAX_CARDS) * DETAIL_FLOATS, to = p.detailCount++ * DETAIL_FLOATS;
      for (let f = 0; f < DETAIL_FLOATS; f++) p.detailWords[to + f] = this.heldWords[from + f]!;
    }
  }

  /** The depth ranges the frame's cards are drawn in. */
  passes(cam: Camera): number {
    return cam.passesOf(this.nearest, this.farthest);
  }

  /** Queues what is alight into the frame. */
  draw(p: FramePacket, cam: Camera, nowMs: number, smoke: ((far: number) => void) | null = null): void {
    this.tier = p.tier;
    this.eyeX = cam.x;
    this.eyeY = cam.y;
    this.eyeZ = cam.z;
    this.flames = this.draws = this.lobes = this.fill = 0;
    const serial = this.serial++;
    const assets = this.assets, put = this.put;
    if (!assets || !put || !this.on) return this.expire(nowMs);
    const bytes = p.transient, ids = p.transientIds;
    const screen = 4 * Math.tan(cam.fovY / 2) ** 2 * cam.aspect;
    let fill = 0;
    // What the fire's lobes may fill of the screen: one that would pass it is drawn thinner, not left out.
    let room = LOBE_SHARE * p.tier.details.fill;
    // Every flame in a draw for each depth range it is in: the near, the far, and both.
    for (let range = 1; this.cone >= 0 && range <= 3; range++) {
      const first = p.transientCount;
      let n = 0, nearest = Infinity, x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let t = 0; t < MAX_TRAILS; t++) {
        if (this.tLive[t] !== 1 || this.tSeen[t] !== serial) continue;
        const a = this.tAt, o = t * 6, long = this.tFlame[t]!;
        const x = a[o]! - cam.x, y = a[o + 1]! - cam.y, z = a[o + 2]! - cam.z;
        const d = Math.hypot(x, y, z), reach = long * 2.2;
        if (d > FLAME_REACH || d < 0.6 || first + n >= ids.length) continue;
        if (!cam.boxVisible(x - reach, y - reach, z - reach, x + reach, y + reach, z + reach) || cam.passes(x - reach, y - reach, z - reach, x + reach, y + reach, z + reach) !== range) continue;
        const ignite = Math.max(0, 1 - (nowMs - this.tBorn[t]!) / IGNITE_MS);
        // It blows back along the way the round came.
        putFlame(bytes, first + n, x, y, z, -a[o + 3]!, -a[o + 4]!, -a[o + 5]!, long, 1, ignite, this.tSeed[t]!);
        ids[first + n] = 0;
        n++;
        if (d < nearest) nearest = d;
        x0 = Math.min(x0, x - reach);
        y0 = Math.min(y0, y - reach);
        z0 = Math.min(z0, z - reach);
        x1 = Math.max(x1, x + reach);
        y1 = Math.max(y1, y + reach);
        z1 = Math.max(z1, z + reach);
        fill += (long * long * 0.4) / (Math.max(d, 0.5) ** 2 * screen);
      }
      if (n === 0) continue;
      p.transientCount = first + n;
      const errors = assets.table.error[this.cone]!;
      const level = assets.choose(errors, Math.max(1, nearest), -1);
      assets.want(this.cone, level, nearest);
      put.effect[0] = FIRE_FLAME;
      put.effect[1] = flamePhase(nowMs);
      put.effect[2] = put.effect[3] = 0;
      const before = p.drawCount;
      put.draw(this.cone, level, TRANSIENT_BUFFER, first, n, 0, 0, 0, DRAW_BLEND | DRAW_PLAIN | DRAW_FIRE, range);
      if (p.drawCount > before) {
        this.flames += n;
        this.draws++;
      }
    }
    // The cooling fires in view first, the farthest first, each after the smoke behind it; then the rest, over all the smoke.
    const turn = this.turn, away = this.away;
    let cooling = 0;
    for (let b = 0; b < MAX_BURSTS; b++) if ((away[b] = this.cooling(b, cam, nowMs)) >= 0) turn[cooling++] = b;
    for (let i = 1; i < cooling; i++) for (let j = i; j > 0 && away[turn[j]!]! > away[turn[j - 1]!]!; j--) {
      const swap = turn[j]!;
      turn[j] = turn[j - 1]!;
      turn[j - 1] = swap;
    }
    for (let b = 0, rest = cooling; b < MAX_BURSTS; b++) if (away[b]! < 0) turn[rest++] = b;
    // Each blast's lobes in a draw, the farthest first: three near, two farther, one far off, and one where the tier says.
    for (let at = 0; this.lobe >= 0 && at < MAX_BURSTS; at++) {
      const b = turn[at]!;
      if (at === cooling) smoke?.(0);
      if (this.bLive[b] === 0) continue;
      const seconds = (nowMs - this.bBorn[b]!) / 1000, life = this.bLife[b]!;
      if (seconds >= life || seconds < 0) continue;
      const cx = this.bAt[b * 3]! - cam.x, cy = this.bAt[b * 3 + 1]! - cam.y, cz = this.bAt[b * 3 + 2]! - cam.z;
      const far = Math.hypot(cx, cy, cz), ball = this.bBall[b]!, reach = ball * 3;
      if (far > BURST_REACH || !cam.boxVisible(cx - reach, cy - reach, cz - reach, cx + reach, cy + reach, cz + reach)) continue;
      const count = Math.min(this.bLobes[b]!, p.tier.bursts.lobes, far < LOBES_NEAR ? 3 : far < LOBES_MID ? 2 : 1);
      const first = p.transientCount;
      if (first + count > ids.length) continue;
      // Which lobe is farthest: a few, so put in order by hand.
      const l = this.bLobe, order = this.order, depth = this.depth;
      for (let k = 0; k < count; k++) {
        const o = (b * LOBES + k) * LOBE;
        const age = Math.min(1, Math.max(0, (seconds - l[o + 4]!) / (life - l[o + 4]!)));
        depth[k] = Math.hypot(cx + l[o]! + l[o + 5]! * age, cy + l[o + 1]! + l[o + 6]! * age, cz + l[o + 2]! + l[o + 7]! * age);
        order[k] = k;
      }
      for (let i = 1; i < count; i++) for (let j = i; j > 0 && depth[order[j]!]! > depth[order[j - 1]!]!; j--) {
        const swap = order[j]!;
        order[j] = order[j - 1]!;
        order[j - 1] = swap;
      }
      let n = 0, widest = 0;
      for (let i = 0; i < count; i++) {
        const k = order[i]!, o = (b * LOBES + k) * LOBE;
        const age = (seconds - l[o + 4]!) / (life - l[o + 4]!);
        if (age <= 0 || age >= LOBE_ENDS) continue;
        const x = cx + l[o]! + l[o + 5]! * age, y = cy + l[o + 1]! + l[o + 6]! * age, z = cz + l[o + 2]! + l[o + 7]! * age;
        // One lobe standing for three is a little larger.
        const r = l[o + 3]! * lobeSwell(age) * (count === 1 && this.bLobes[b]! > 1 ? 1.2 : 1);
        // A blast in the viewer's face is not a screen of fire: a lobe goes as the eye comes into it.
        let fade = Math.min(1, Math.max(0, (depth[k]! - 1.15 * r) / (0.7 * r)));
        const share = Math.min(1, (Math.PI * r * r) / (Math.max(depth[k]!, 0.5) ** 2 * screen));
        if (share * fade > room) fade = Math.max(0, room) / share;
        if (fade <= 0.02) continue;
        room -= share * fade;
        putLobe(bytes, first + n, x, y, z, r, age, l[o + 8]!, this.bFloor[b] === 0 ? y - cy : Infinity, fade);
        ids[first + n] = 0;
        n++;
        if (r > widest) widest = r;
        fill += share * fade;
      }
      if (n === 0) continue;
      p.transientCount = first + n;
      const errors = assets.table.error[this.lobe]!;
      const near = Math.max(1, far - reach) / Math.max(widest, 0.1);
      const level = assets.choose(errors, near, -1);
      assets.want(this.lobe, level, near);
      put.effect[0] = FIRE_LOBE;
      put.effect[1] = 0;
      put.effect[2] = this.bTone[b]!;
      put.effect[3] = this.bHeat[b]!;
      // The smoke behind a cooling fire goes before it.
      if (at < cooling) smoke?.(away[b]!);
      const before = p.drawCount;
      put.draw(this.lobe, level, TRANSIENT_BUFFER, first, n, 0, 0, 0, DRAW_BLEND | DRAW_PLAIN | DRAW_FIRE, cam.passes(cx - reach, cy - reach, cz - reach, cx + reach, cy + reach, cz + reach));
      if (p.drawCount > before) {
        this.lobes += n;
        this.draws++;
      }
    }
    // The fires left burning, in a draw of the cone as a fire that stands has (fires.ts), near ones alone.
    this.left = 0;
    const first = p.transientCount;
    let n = 0, nearest = Infinity;
    for (let k = 0; this.cone >= 0 && k < MAX_LEFT; k++) {
      const shows = this.leftShows(k, nowMs);
      if (shows <= 0.01 || first + n >= ids.length) continue;
      const x = this.lAt[k * 3]! - cam.x, y = this.lAt[k * 3 + 1]! - cam.y, z = this.lAt[k * 3 + 2]! - cam.z, d = Math.hypot(x, y, z), high = this.lHigh[k]!;
      if (d > LEFT_REACH || !cam.boxVisible(x - high, y, z - high, x + high, y + 2 * high, z + high) || cam.passes(x - high, y, z - high, x + high, y + 2 * high, z + high) !== NEAR) continue;
      // It burns down: lower as it goes, and out.
      putBlaze(bytes, first + n, x, y, z, high * (0.55 + 0.45 * shows), 0.6 * high, 0, 0, Math.min(1, 1.6 * shows), high < 0.5 ? 3 : 2, this.lSeed[k]!);
      ids[first + n] = 0;
      n++;
      nearest = Math.min(nearest, d / high);
      fill += Math.min(1, (0.8 * high * high) / (Math.max(d, 0.5) ** 2 * screen)) * shows;
    }
    if (n > 0) {
      p.transientCount = first + n;
      const level = assets.choose(assets.table.error[this.cone]!, Math.max(1, nearest), -1);
      assets.want(this.cone, level, nearest);
      put.effect[0] = FIRE_BLAZE;
      put.effect[1] = blazePhase(nowMs);
      put.effect[2] = put.effect[3] = 0;
      const before = p.drawCount;
      put.draw(this.cone, level, TRANSIENT_BUFFER, first, n, 0, 0, 0, DRAW_BLEND | DRAW_PLAIN | DRAW_FIRE, NEAR);
      if (p.drawCount > before) {
        this.left = n;
        this.draws++;
      }
    }
    put.effect.fill(0);
    // The fire and the smoke fill pixels as the dust does: the ledger the details thin their bursts by holds them too.
    this.fill = fill + this.cardFill;
    p.detailFill += this.fill;
    if (this.details) this.details.fill += this.fill;
    this.expire(nowMs);
  }

  /**
   * How far from the eye at `cam` the middle of blast `b` is, in metres, if its fire is cooling at `nowMs` and may be
   * seen; -1 if not. In its first three tenths it is not cooling: its flash is seen bare.
   */
  private cooling(b: number, cam: Camera, nowMs: number): number {
    const seconds = (nowMs - this.bBorn[b]!) / 1000, life = this.bLife[b]!;
    if (this.bLive[b] === 0 || this.bLobes[b] === 0 || seconds < life * VEIL_FROM || seconds >= life * LOBE_ENDS) return -1;
    const x = this.bAt[b * 3]! - cam.x, y = this.bAt[b * 3 + 1]! - cam.y, z = this.bAt[b * 3 + 2]! - cam.z, reach = this.bBall[b]! * 3;
    const far = Math.hypot(x, y, z);
    return far <= BURST_REACH && cam.boxVisible(x - reach, y - reach, z - reach, x + reach, y + reach, z + reach) ? far : -1;
  }

  /**
   * Metres from the eye at `cam` to the farthest blast in view whose fire is cooling at `nowMs`, and Infinity with none.
   * The smoke nearer than that is held back (scene.ts) and drawn between the fires and before them by `draw`, so a
   * fire is seen in its smoke and not laid over it. A blast out of view decides nothing.
   */
  veilFrom(cam: Camera, nowMs: number): number {
    let farthest = -1;
    for (let b = 0; this.on && this.lobe >= 0 && b < MAX_BURSTS; b++) farthest = Math.max(farthest, this.cooling(b, cam, nowMs));
    return farthest >= 0 ? farthest : Infinity;
  }

  /** How much of the fire left burning in slot `k` shows at `nowMs`, 0 to 1: up in a quarter of a second, and burning down over its last half. */
  private leftShows(k: number, nowMs: number): number {
    const age = (nowMs - this.lBorn[k]!) / 1000, life = this.lLife[k]!;
    if (!this.on || age <= 0 || age >= life) return 0;
    return Math.min(1, age / 0.25) * Math.min(1, (2 * (life - age)) / life);
  }

  /**
   * Hands `lights` each blast's light from the eye at `cam`: a white flash gone in a quarter of a second, then its
   * fireball's glow while it burns, orange or its look's cold blue, each as strong as its fireball is large.
   */
  light(lights: FireLights, cam: Camera, nowMs: number): void {
    // A wielded blade's light goes with the blasts': its code has no call of its own in the frame. So does a cut tree's.
    WIELD.light?.(lights, cam);
    this.more?.(lights, cam);
    if (!this.on) return;
    for (let b = 0; b < MAX_BURSTS; b++) {
      if (this.bLive[b] === 0) continue;
      const age = (nowMs - this.bBorn[b]!) / 1000, life = this.bLife[b]!;
      if (age < 0 || age >= life) continue;
      const ball = this.bBall[b]!, area = ball * ball;
      const flash = FLASH_LIGHT * area * Math.max(0, 1 - age / FLASH_SECONDS) ** 3, fire = BALL_LIGHT * area * (1 - age / life) ** 2, all = flash + fire;
      const white = flash / Math.max(all, 1e-6), { hot, white: w } = LOOKS[this.bLook[b]!]!;
      lights.add(this.bAt[b * 3]! - cam.x, this.bAt[b * 3 + 1]! + 0.6 * ball - cam.y, this.bAt[b * 3 + 2]! - cam.z, all, hot[0] + (w[0] - hot[0]) * white, hot[1] + (w[1] - hot[1]) * white, hot[2] + (w[2] - hot[2]) * white, BLAST_BY_DAY, 0, 0, true);
    }
    // And each fire it left burning, as a small fire that stands gives its own.
    const [r, g, bl] = FIRE_COLOUR;
    for (let k = 0; k < MAX_LEFT; k++) {
      const shows = this.leftShows(k, nowMs), high = this.lHigh[k]!;
      if (shows > 0.01) lights.add(this.lAt[k * 3]! - cam.x, this.lAt[k * 3 + 1]! + 0.5 * high - cam.y, this.lAt[k * 3 + 2]! - cam.z, FIRE_LIGHT * 0.8 * high * high * shows, r, g, bl, FIRE_BY_DAY, 0.16, this.lSeed[k]!);
    }
  }

  /**
   * Hands `mirage` each blast's hot air from the eye at `cam`: its shock, a ring thrown out to twice its fireball's reach
   * in SHOCK_SECONDS, and the air over its fireball while it burns, which a blast of energy has none of.
   */
  waver(mirage: Mirage, cam: Camera, nowMs: number): void {
    if (!this.on) return;
    for (let b = 0; b < MAX_BURSTS; b++) {
      if (this.bLive[b] === 0) continue;
      const age = (nowMs - this.bBorn[b]!) / 1000, life = this.bLife[b]!;
      if (age < 0 || age >= life) continue;
      const ball = this.bBall[b]!, x = this.bAt[b * 3]! - cam.x, y = this.bAt[b * 3 + 1]! - cam.y, z = this.bAt[b * 3 + 2]! - cam.z;
      if (Math.hypot(x, y, z) > MIRAGE_REACH) continue;
      const t = age / SHOCK_SECONDS;
      if (t < 1) mirage.ring(x, y + 0.5 * ball, z, ball * (0.6 + 5 * (1 - (1 - t) * (1 - t))), (1 - t) * (1 - t));
      if (LOOKS[this.bLook[b]!]!.burns) mirage.over(x, y + 2.2 * ball, z, 1.3 * ball, 2 * ball, 0.9 * (1 - age / life), (b * 0.37) % 1);
    }
  }

  /** Lets go of the blasts whose fire is out. */
  private expire(nowMs: number): void {
    for (let b = 0; b < MAX_BURSTS; b++) if (this.bLive[b] === 1 && nowMs - this.bBorn[b]! >= this.bLife[b]! * 1000) this.bLive[b] = 0;
  }

  /** Blasts whose fire is alight, and rounds kept, flying or their smoke thinning. */
  get alight(): number {
    let n = 0;
    for (let b = 0; b < MAX_BURSTS; b++) n += this.bLive[b]!;
    return n;
  }

  get trails(): number {
    let n = 0;
    for (let t = 0; t < MAX_TRAILS; t++) if (this.tLive[t] !== 0) n++;
    return n;
  }
}
