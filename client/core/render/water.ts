// The sea on the lit tiers, seen from above (D270): a flat plane at sea level, still the swim surface, roughened by two
// scrolled pictures of wave slopes (assets/source/core/water). It mirrors the sky table where the eye's ray is
// reflected to, by Fresnel's term, and glints where it mirrors the sun and the moon. Under that is the water itself:
// clear in the shallows and the deep blue of open sea, by how deep the water is there, read from the terrain's own
// heights, and see-through over its last 30 cm at the shore, where foam lies on it in a broken line that the wind
// moves and that thins out as the water deepens. Close to a sloping beach the wash retreats over a wet film; at another
// bank the foam is a thin line and the water murkier (bank.ts); nearby
// hulls, swimmers and low flyers leave bounded creases in the reflecting surface. The sun's shadow falls on its glint and on the light in it.
// Then haze, exposure and the tone curve, as everything lit is shown. A lake's surface (lakes.ts) is drawn by the same program:
// the depth is the height of the pixel's own surface over the ground, whatever level that stands at.
//
// The maths is here twice, as GLSL and as functions on numbers, written from the same constants. The rasterizer does
// not draw it (D264): the twins are what the lit probe holds a GPU's pictures to. Under water, and in a plain sky, the
// sea is drawn as it always was. Where the frame holds a dry shell (dry-path.ts), the surface inside one is cut away, and
// the surface seen from under it is lit as the see-through draw lights it from under water, and fogged by the water.

import { type Bank, BANK_FAR, MURK, MURK_CLEAR, bankFade, bankGlsl, bankMurk, bankShade, shoreBank } from "./bank.ts";
import { SWASH_GLSL, swashFrame } from "./swash.ts";
import { WATER_TRAILS_GLSL } from "./water-trails.ts";
import { WATER_HITS_GLSL } from "./water-rings.ts";
import { foamNoise } from "./foam-noise.ts";
import type { Heightfield } from "../../../shared/world/heightfield.ts";
import { AIR, hazed } from "./atmosphere.ts";
import { SEE_THROUGH_SPLIT } from "./glsl.ts";
import { WATER_ALPHA } from "./shading.ts";
import { FIRES_AT, FRAME, SOURCE_MAP, SOURCE_WINDOW, WINDOW_AT } from "./packet.ts";
import { FIRE_NEAREST } from "./fire-lights.ts";
import { SHADOW_GLSL } from "./shadowtext.ts";
import { domeLight, shownSky, trueSun } from "./sky.ts";
import { LIGHT, moonCasts, skyOn } from "./surface.ts";
import { COARSE, type GroundSize } from "./terrain.ts";

/** What water reflects head on, and how rough its surface is between the waves the pictures hold. */
export const SEA_F0 = 0.02;
export const SEA_ROUGH = 0.06;
/** A glint is never narrower than the sun's disc it mirrors: half its radius of a degree, which the half-way vector spreads. */
const DISC = 0.0087;
/** Metres of depth over which the sea fades out at the shore. */
export const SHORE = 0.3;
/** How much light the water lets through, per metre it travels in it: the eye's way to the bottom and the light's way down. */
export const CLEAR = 0.35;
/** What the water's own colour is lit as: turquoise in the shallows, the deep blue of open sea, turning over about TURN metres. */
export const SHALLOW = [0.0, 0.5, 0.56] as const;
const AERATED = [0.095, 0.30, 0.32] as const;
export const DEEP = [0.003, 0.02, 0.07] as const;
export const TURN = 4;
/** How much more light water bends than air: the eye's ray goes steeper into it. */
const BEND = 1.333;
/** Where the map has no ground, past its edges, the sea is this deep. */
const OPEN_SEA = 200;
/** Samples inside the window's edge over which the depth is eased from the window's heights into the whole map's. */
const EASE = 16;
/** Above this light after exposure a glint covers what is under it, wholly by twice it, whatever the water lets through. */
const GLARE = 0.6;
/**
 * How the facets seen low lean toward the eye: by the variance of the slopes not drawn over how low they are seen plus
 * LEAN times their spread; and a facet is always seen at least FACING (a cosine) from its edge.
 */
const LEAN = 0.8;
const FACING = 0.04;

/**
 * A picture of wave slopes (assets/source/core/water/waves.ts): the metres one tile spans, how far it is turned from
 * the world's x, the speed it is blown along its own x in metres a second, and how strong its slopes are drawn.
 */
export interface WaveLayer {
  span: number;
  turn: number;
  speed: number;
  gain: number;
}

/** Long waves and the short ripples on them, each blown along its own way, the two at an angle so their tiles never line up. */
export const LONG: WaveLayer = { span: 61, turn: 0.35, speed: 1.1, gain: 0.6 };
export const SHORT: WaveLayer = { span: 7.3, turn: -0.62, speed: 0.45, gain: 0.55 };
/**
 * The swell: the long waves' picture again, eight times as large and turned another way, which carries SWELL_SHARE of
 * the slope the two pictures lose to distance, so the far sea is as rough as it was and its glint breaks up as near.
 * Near, where nothing is lost, it carries nothing.
 */
export const SWELL: WaveLayer = { span: 488, turn: 1.27, speed: 3.2, gain: 1 };
export const SWELL_SHARE = 0.65;
/** The brightest a glint is shown, after exposure: under where the tone curve whitens it, so it reads as bright water. */
export const GLINT_MOST = 1.6;
/**
 * How strong the waves are by the sun's height, as the keys paint them and a tropical sea breeze blows: calm while the
 * sun is under `calm` degrees, at dawn, dusk and night, so the sea mirrors the glow low on the sky and the sun's path is
 * narrow; a light breeze `breeze` times as strong once it is over `blown`, so the sea by day mirrors higher, bluer sky.
 */
export const BREEZE = { calm: 5, blown: 30, breeze: 1.3 };
/** The material whose two masks are the long and the short waves. A picture that has not come reads as a calm sea. */
export const WATER_MATERIAL = "core:water/waves";
/** How the waves' pictures are asked for: as large as they are made, and as soon as what is near. */
export const WATER_ASKED = { pixels: 4096, distance: 50 };
/**
 * A picture's red and green are the slopes along its x and y, -SLOPE_MOST at 1 and SLOPE_MOST at 255, 128 level; its
 * blue the mean of their squares, SQUARE_MOST at 255, so that a coarser picture, being the mean of finer ones, also
 * says how much slope it has lost; alpha the height used to break up hull turbulence. Each is made with RMS_SLOPE.
 */
export const SLOPE_MOST = 0.4;
export const SQUARE_MOST = 0.1;
export const RMS_SLOPE = 0.1;
/** The smallest picture of waves drawn: a smaller one is the neutral pixel of a picture that has not come. */
const WAVES_SMALLEST = 16;
/**
 * Foam where the water shoals: within FOAM metres of depth, broken by two noises, each of FOAM_CELLS cells a side to a
 * tile of a wave layer and blown with it, where their mean passes a bar that rises from FOAM_BAR[0] at the water's edge
 * to FOAM_BAR[1] at FOAM, as the root of the depth, over FOAM_SOFT of it: a line at the edge, mostly whole over its
 * first 10 cm of depth, then flecks. It covers as much as FOAM_MOST of what is under it, and is lit as a white of
 * FOAM_WHITE. It fades in over FOAM_EDGE of depth from the edge, or a pixel where that is more, so the edge is not a
 * line of pixels. As a noise's cells shrink from two pixels to one it is flattened to its mean, and the bar is passed
 * over FOAM_SPREAD more, about the spread the noises had, so the foam covers what it covered on average; it fades out
 * as its depth shrinks from three pixels to one, and it is drawn only where the window's heights are, not the whole
 * map's every COARSE-th sample, whose triangles it would show.
 */
export const FOAM = 0.3;
const FOAM_CELLS = { long: 64, short: 16 } as const;
const FOAM_BAR = [0.3, 0.85] as const;
const FOAM_SOFT = 0.06;
const FOAM_SPREAD = 0.2;
const FOAM_MOST = 0.9;
export const FOAM_WHITE = 0.75;
const FOAM_EDGE = 0.02;

type Out = number[] | Float32Array | Float64Array;
type Vec = ArrayLike<number>;

/** Where the camera is over a layer's tiles after `seconds` of its wind, a share of a tile along each of the picture's axes. */
function over(layer: WaveLayer, x: number, z: number, seconds: number, out: Out, at: number): void {
  const c = Math.cos(layer.turn), s = Math.sin(layer.turn);
  const u = (c * x + s * z - layer.speed * seconds) / layer.span;
  const v = (c * z - s * x) / layer.span;
  out[at] = u - Math.floor(u);
  out[at + 1] = v - Math.floor(v);
}

/** How strong the waves are with the sun `height` degrees up (BREEZE). */
export function waveStrength(height: number): number {
  const t = Math.max(0, Math.min(1, (height - BREEZE.calm) / (BREEZE.blown - BREEZE.calm)));
  return 1 + (BREEZE.breeze - 1) * t * t * (3 - 2 * t);
}

/**
 * Fills the sea's part of a frame block, whose sky and eye height must be filled first: where the camera is over the two
 * wave layers, and where it is in the samples of each of the ground's two pairs of pictures (terrain.ts), the window
 * drawn (`window` as the packet's groundWindow has it) and the whole map's, and the window's corner in its pictures'
 * texels; among the heights, the level the eye height is measured from, the sea's or 0 with none, or the camera's own
 * height `y` where that is lower and the eye height holds at 0; how strong the waves are at the hour. Core works these
 * out in double precision.
 */
export function seaFrame(frame: Float32Array, hf: Heightfield, size: GroundSize, window: Int32Array, x: number, z: number, seconds: number, y = Infinity): void {
  swashFrame(frame, x, z, seconds);
  over(LONG, x, z, seconds, frame, FRAME.waves);
  over(SHORT, x, z, seconds, frame, FRAME.waves + 2);
  over(SWELL, x, z, seconds, frame, FRAME.swell);
  const cell = size.cell;
  frame[FRAME.ground] = window[0]! >= 0 ? x / cell[SOURCE_WINDOW]! - window[1]! : -1e6;
  frame[FRAME.ground + 1] = window[0]! >= 0 ? z / cell[SOURCE_WINDOW]! - window[2]! : -1e6;
  frame[FRAME.ground + 2] = x / cell[SOURCE_MAP]!;
  frame[FRAME.ground + 3] = z / cell[SOURCE_MAP]!;
  frame[WINDOW_AT] = window[0]! >= 0 ? window[1]! % size.width[SOURCE_WINDOW]! : 0;
  frame[WINDOW_AT + 1] = window[0]! >= 0 ? window[2]! % size.height[SOURCE_WINDOW]! : 0;
  frame[FRAME.sea] = (Math.min(hf.seaLevel > -Infinity ? hf.seaLevel : 0, y) - hf.minY) / hf.stepY;
  frame[FRAME.sea + 1] = hf.stepY;
  frame[FRAME.sea + 2] = 1 / cell[SOURCE_WINDOW]!;
  frame[FRAME.sea + 3] = waveStrength((Math.asin(Math.max(-1, Math.min(1, -frame[FRAME.moon + 1]!))) * 180) / Math.PI);
}

/**
 * The height, in the field's units, of a pair's ground at (u, v) in its samples, on the triangles collision splits a cell
 * into: the pair whose sample (0, 0) is map sample (i0, j0) and which takes every `step`-th, held to the map.
 */
function floorAt(hf: Heightfield, i0: number, j0: number, step: number, last: [number, number], u: number, v: number): number {
  const cu = Math.max(0, Math.min(last[0], u));
  const cv = Math.max(0, Math.min(last[1], v));
  const i = Math.min(Math.floor(cu), last[0] - 1);
  const j = Math.min(Math.floor(cv), last[1] - 1);
  const fu = cu - i, fv = cv - j;
  const a = Math.min(i0 + i * step, hf.nx - 1), b = Math.min(j0 + j * step, hf.nz - 1);
  const a1 = Math.min(i0 + (i + 1) * step, hf.nx - 1), b1 = Math.min(j0 + (j + 1) * step, hf.nz - 1);
  const g = hf.view(a, b, a1, b1), h = g.heights, o = g.off, s = g.stride;
  const h00 = h[o + b * s + a]!, h11 = h[o + b1 * s + a1]!;
  if (fu >= fv) {
    const h10 = h[o + b * s + a1]!;
    return h00 + (h10 - h00) * fu + (h11 - h10) * fv;
  }
  const h01 = h[o + b1 * s + a]!;
  return h00 + (h11 - h01) * fu + (h01 - h00) * fv;
}

/**
 * Metres of water over the ground at a point of its surface `rx`, `ry`, `rz` metres from the camera, read as the WATER
 * program reads it from a frame block `seaFrame` filled: the point's height over the frame's level (the eye height and
 * `ry`, which is on the sea's surface unless said) less the ground's, from the window round the camera, eased into the
 * whole map's pair over the window's last EASE samples, and OPEN_SEA past the map's edges. Under 0 where the ground is
 * above the water. With `share`, its first is set to the share of the depth that is the window's.
 */
export function seaDepth(frame: Float32Array, hf: Heightfield, size: GroundSize, window: Int32Array, rx: number, rz: number, ry = -frame[FRAME.eyeHeight]!, share: number[] = []): number {
  const lastMap: [number, number] = [size.width[SOURCE_MAP]! - 1, size.height[SOURCE_MAP]! - 1];
  const mu = frame[FRAME.ground + 2]! + (rx * frame[FRAME.sea + 2]!) / COARSE;
  const mv = frame[FRAME.ground + 3]! + (rz * frame[FRAME.sea + 2]!) / COARSE;
  share[0] = 0;
  if (mu < 0 || mv < 0 || mu > lastMap[0] || mv > lastMap[1]) return OPEN_SEA;
  const lastWin: [number, number] = window[0]! >= 0 ? [size.width[SOURCE_WINDOW]! - 1, size.height[SOURCE_WINDOW]! - 1] : [-1, -1];
  const wu = frame[FRAME.ground]! + rx * frame[FRAME.sea + 2]!;
  const wv = frame[FRAME.ground + 1]! + rz * frame[FRAME.sea + 2]!;
  const ease = Math.max(0, Math.min(1, Math.min(wu, wv, lastWin[0] - wu, lastWin[1] - wv) / EASE));
  share[0] = ease;
  let h = ease < 1 ? floorAt(hf, 0, 0, COARSE, lastMap, mu, mv) : 0;
  if (ease > 0) h += (floorAt(hf, window[1]!, window[2]!, 1, lastWin, wu, wv) - h) * ease;
  return (frame[FRAME.sea]! - h) * frame[FRAME.sea + 1]! + (frame[FRAME.eyeHeight]! + ry);
}

const corners = [0, 0, 0, 0], cornerTints = [0, 0, 0, 0];

/**
 * The bank round the point of the water `rx`, `rz` metres from the camera, as the WATER program reads it from the
 * window's samples (bank.ts shoreBank), its surface `ry` from the camera as for seaDepth, where `fine` of its depth is
 * the window's.
 */
export function seaBank(frame: Float32Array, hf: Heightfield, size: GroundSize, window: Int32Array, rx: number, rz: number, ry: number, fine: number, out: Bank): Bank {
  out.soft = out.built = out.still = out.muddy = out.grade = 0;
  if (window[0]! < 0 || fine <= 0) return out;
  const last = [size.width[SOURCE_WINDOW]! - 1, size.height[SOURCE_WINDOW]! - 1];
  const cu = Math.max(0, Math.min(last[0]!, frame[FRAME.ground]! + rx * frame[FRAME.sea + 2]!));
  const cv = Math.max(0, Math.min(last[1]!, frame[FRAME.ground + 1]! + rz * frame[FRAME.sea + 2]!));
  const i = Math.min(Math.floor(cu), last[0]! - 1), j = Math.min(Math.floor(cv), last[1]! - 1);
  const a = window[1]! + i, b = window[2]! + j;
  const g = hf.view(a, b, a + 1, b + 1);
  for (let k = 0; k < 4; k++) corners[k] = g.heights[g.off + (b + (k >> 1)) * g.stride + a + (k & 1)]!;
  const t = hf.tints(a, b, a + 1, b + 1);
  for (let k = 0; k < 4; k++) cornerTints[k] = t.tint[t.off + (b + (k >> 1)) * t.stride + a + (k & 1)]!;
  const level = frame[FRAME.sea]! + (frame[FRAME.eyeHeight]! + ry) / frame[FRAME.sea + 1]!;
  return shoreBank(corners, cornerTints, cu - i, cv - j, level, size.cell[SOURCE_WINDOW]!, hf.stepY, fine, out);
}

const unit = (x: number): number => Math.max(0, Math.min(1, x));
function smooth(a: number, b: number, x: number): number {
  const t = unit((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** A layer's noise of `n` cells a tile at the point `rx`, `rz` from the camera, the layer placed at `frame[at]`, its half-spread about the mean, times `k`. */
function foamLayer(frame: Float32Array, layer: WaveLayer, at: number, n: number, rx: number, rz: number, k: number): number {
  const c = Math.cos(layer.turn) / layer.span, s = Math.sin(layer.turn) / layer.span;
  const u = c * rx + s * rz + frame[at]!, v = c * rz - s * rx + frame[at + 1]!;
  return 0.5 * (foamNoise(u * n, v * n, n) - 0.5) * k;
}

/**
 * How much of what is under it the foam covers, as the WATER program has it, over water `depth` metres deep at the point
 * `rx`, `rz` metres from the camera, its depth `fine` the window's (seaDepth), where a pixel spans `wide` metres of the
 * surface (the length of the GPU's fwidth of it) and `deep` metres of depth (its fwidth).
 */
export function seaFoam(frame: Float32Array, rx: number, rz: number, depth: number, fine: number, wide: number, deep: number): number {
  if (depth <= 0 || depth >= FOAM || fine <= 0) return 0;
  const kl = unit(2 - (2 * wide * FOAM_CELLS.long) / LONG.span), ks = unit(2 - (2 * wide * FOAM_CELLS.short) / SHORT.span);
  const mean = 0.5 + foamLayer(frame, LONG, FRAME.waves, FOAM_CELLS.long, rx, rz, kl) + foamLayer(frame, SHORT, FRAME.waves + 2, FOAM_CELLS.short, rx, rz, ks);
  const bar = FOAM_BAR[0] + (FOAM_BAR[1] - FOAM_BAR[0]) * Math.sqrt(depth / FOAM);
  const soft = FOAM_SOFT + FOAM_SPREAD * (1 - 0.5 * (kl + ks));
  const t = unit((mean - bar + soft) / (2 * soft));
  return FOAM_MOST * t * t * (3 - 2 * t) * unit(depth / Math.max(FOAM_EDGE, deep)) * unit((FOAM / Math.max(deep, 1e-6) - 1) * 0.5) * fine;
}

/**
 * The twin of the wake's lace in the WATER program: how much of the water the foam of the wakes and the hits covers, of
 * strength `wake` at the point `rx`, `rz` from the camera, where the short waves' height is `height` (0.5 calm) and a
 * pixel spans `wide` metres.
 */
export function wakeLace(frame: Float32Array, rx: number, rz: number, wake: number, height: number, wide: number, churn: number, slopeX: number, slopeZ: number): number {
  if (wake <= 0.006) return 0;
  const c = Math.cos(SHORT.turn) / SHORT.span, s = Math.sin(SHORT.turn) / SHORT.span;
  const u = c * rx + s * rz + frame[FRAME.waves + 2]!, v = c * rz - s * rx + frame[FRAME.waves + 3]!;
  const x = 32 * u + 1.8 * (height - 0.5 + 0.24 * slopeX) + 0.83 * Math.sin(2 * Math.PI * (3 * u + 2 * v));
  const z = 32 * v + 1.8 * (0.5 - height + 0.24 * slopeZ) + 0.68 * Math.sin(2 * Math.PI * (u - 4 * v));
  const grain = 0.74 * foamNoise(x, z, 32) + 0.26 * foamNoise(2 * x + 7.3, 2 * z - 3.5, 32);
  const edge = Math.abs(grain - (0.48 + 0.16 * (height - 0.5)));
  const strand = 1 - smooth(0.02 + 0.04 * churn, 0.11 + 0.05 * churn, edge);
  const dense = smooth(0.65, 1.3, wake) * (0.22 + 0.24 * height);
  const close = 0.10 + 1.20 * strand + dense;
  const coverage = close + (0.52 + dense - close) * smooth(0.09, 0.28, wide);
  return Math.min(0.79, wake * (coverage + 0.48 * (1 - smooth(0.07, 0.38, wake))));
}

/** What the WATER program makes of a pixel before it is shown: the light it adds over what is under it, and how much of that it covers. */
export interface SeaPixel {
  light: number[];
  cover: number;
  /** Share of the still-visible bed darkened by the drained film. */
  film?: number;
}

const mirror = [0, 0, 0];
const sky = [0, 0, 0];
const NO_BANK: Bank = { soft: 0, built: 0, still: 0, muddy: 0, grade: 0 };
const reflected = [0, 0, 0];
const sun = [0, 0, 0];

/**
 * Adds a light's glint off the sea, from the way `way` in `frame` and its colour at `colour`: the facets' slopes
 * spread as a sea's are, by Gauss (Beckmann's lobe, as Cox and Munk measured sun glitter), with variance `a2`, then
 * Smith's term and Schlick's edge from SEA_F0, as surface.ts `direct` has them.
 */
function glint(out: Out, frame: Vec, way: number, colour: number, a2: number, n: Vec, v: Vec, nv: number): void {
  const lx = frame[way]!, ly = frame[way + 1]!, lz = frame[way + 2]!;
  const nl = Math.max(n[0]! * lx + n[1]! * ly + n[2]! * lz, 0);
  if (nl === 0) return;
  const hx = lx + v[0]!, hy = ly + v[1]!, hz = lz + v[2]!;
  const hl = Math.max(Math.hypot(hx, hy, hz), 1e-6);
  const nh = Math.min(Math.max((n[0]! * hx + n[1]! * hy + n[2]! * hz) / hl, 1e-4), 1);
  const vh = Math.min(Math.max((v[0]! * hx + v[1]! * hy + v[2]! * hz) / hl, 0), 1);
  const c2 = nh * nh;
  const gloss = ((Math.exp((c2 - 1) / (c2 * a2)) / (a2 * c2 * c2)) * 0.5) / (nl * Math.sqrt(nv * nv * (1 - a2) + a2) + nv * Math.sqrt(nl * nl * (1 - a2) + a2));
  const f = SEA_F0 + (1 - SEA_F0) * Math.pow(1 - vh, 5);
  for (let c = 0; c < 3; c++) out[c]! += frame[colour + c]! * nl * gloss * f;
}

/**
 * The facet that mirrors the sky to the eye, on a surface of normal `n` whose waves have `spread` of their mean square
 * of slope too fine to draw. Seen low, facets tilted toward the eye show more of themselves and those tilted away hide,
 * so the facet seen leans toward the eye by the slopes' variance over how low it is seen (by about the slope itself at
 * the horizon), mirroring higher sky with less of Fresnel's edge. It is never seen from behind.
 */
function facing(out: Out, n: Vec, v: Vec, spread: number): void {
  const nv = n[0]! * v[0]! + n[1]! * v[1]! + n[2]! * v[2]!;
  const side = [0, 1, 2].map((k) => v[k]! - n[k]! * nv);
  const along = Math.max(Math.hypot(side[0]!, side[1]!, side[2]!), 1e-6);
  const tilt = spread / 2 / (Math.max(nv, 0) + LEAN * Math.sqrt(spread / 2) + 1e-4);
  for (let k = 0; k < 3; k++) out[k] = n[k]! + (side[k]! / along) * tilt;
  const m = out[0]! * v[0]! + out[1]! * v[1]! + out[2]! * v[2]!;
  const lift = Math.max(0, FACING - m / Math.hypot(out[0]!, out[1]!, out[2]!));
  for (let k = 0; k < 3; k++) out[k] = out[k]! + v[k]! * lift;
  const length = Math.hypot(out[0]!, out[1]!, out[2]!);
  for (let k = 0; k < 3; k++) out[k] = out[k]! / length;
}

const seen = [0, 0, 0];

/**
 * The twin of the WATER program for a pixel whose surface normal is `n` (straight up for a calm sea), seen along `v`,
 * the way to the eye, over water `depth` metres deep, its waves' slopes having lost `spread` of their mean square to
 * distance, `shade` of the light the cascades are cast from reaching it (the sun's, or the moon's by night), `foam` of
 * it foam (seaFoam), at a bank `bank` (seaBank). `table` is the sky table.
 */
export function seaPixel(frame: Float32Array, table: Uint8Array, n: Vec, v: Vec, depth: number, spread: number, shade = 1, foam = 0, bank: Bank = NO_BANK, rel: Vec | null = null, churn = 0): SeaPixel {
  const nv = Math.min(Math.max(n[0]! * v[0]! + n[1]! * v[1]! + n[2]! * v[2]!, 0.001), 1);
  const a2 = Math.pow(SEA_ROUGH, 4) + DISC * DISC + spread;
  facing(seen, n, v, spread);
  const mv = seen[0]! * v[0]! + seen[1]! * v[1]! + seen[2]! * v[2]!;
  const f = SEA_F0 + (1 - SEA_F0) * Math.pow(1 - Math.min(Math.max(mv, 0), 1), 5);
  const r = [0, 1, 2].map((k) => 2 * mv * seen[k]! - v[k]!);
  trueSun(frame, sun);
  domeLight(table, sun, r, reflected);
  skyOn(sky, frame, seen[1]!);
  const a = Math.min(Math.sqrt(a2), 1);
  const wall = 1 - bankShade(bank, depth);
  for (let k = 0; k < 3; k++) mirror[k] = f * (reflected[k]! * frame[FRAME.skyScale]! * (1 - a) + sky[k]! * a) * wall;
  const shine = [0, 0, 0];
  // The shade falls on the light the cascades are cast from: the sun's by day, the moon's by night.
  const owned = moonCasts(frame), sunShade = owned ? 1 : shade, moonShade = owned ? shade : 1;
  const lights = Float64Array.of(sun[0]!, sun[1]!, sun[2]!, 0, ...[0, 1, 2].map((k) => frame[FRAME.sunColor + k]! * frame[FRAME.casting]! * sunShade), ...[0, 1, 2].map((k) => frame[FRAME.moon + k]!), 0, ...[0, 1, 2].map((k) => frame[FRAME.moonColor + k]! * moonShade));
  glint(shine, lights, 0, 4, a2, n, v, nv);
  glint(shine, lights, 7, 11, a2, n, v, nv);
  const most = Math.max(...shine) * frame[FRAME.exposure]!;
  if (most > GLINT_MOST) for (let k = 0; k < 3; k++) shine[k] = (shine[k]! * GLINT_MOST) / most;
  // The strongest fire's, where the point's place from the eye is given: held to its own most, apart from the sun's.
  if (rel && frame[FIRES_AT + 3]! > 0) {
    const dx = frame[FIRES_AT]! - rel[0]!, dy = frame[FIRES_AT + 1]! - rel[1]!, dz = frame[FIRES_AT + 2]! - rel[2]!;
    const d2 = Math.max(dx * dx + dy * dy + dz * dz, 1e-4), r2 = Math.max(d2, (FIRE_NEAREST * frame[FIRES_AT + 3]!) ** 2), s = r2 / frame[FIRES_AT + 3]! ** 2, w = Math.max(1 - s * s, 0), r = Math.sqrt(d2);
    const fire = [0, 0, 0];
    glint(fire, Float64Array.of(dx / r, dy / r, dz / r, 0, ...[0, 1, 2].map((k) => (frame[FIRES_AT + 4 + k]! * w * w) / r2)), 0, 4, a2, n, v, nv);
    const held = Math.min(1, frame[FIRES_AT + 7]! / Math.max(Math.max(...fire) * frame[FRAME.exposure]!, 1e-6));
    for (let k = 0; k < 3; k++) shine[k] = shine[k]! + fire[k]! * held;
  }
  const d = Math.max(depth, 0);
  const up = Math.abs(v[1]!);
  const steep = Math.sqrt(1 - (1 - up * up) / (BEND * BEND));
  const murk = bankMurk(bank);
  const through = Math.exp(-CLEAR * (1 + MURK_CLEAR * murk) * d * (1 + 1 / steep));
  const deep = 1 - Math.exp(-d / TURN);
  skyOn(sky, frame, 1);
  const light = [0, 0, 0];
  const white = [0, 0, 0];
  let peak = 0;
  for (let k = 0; k < 3; k++) {
    const lit = sky[k]! + frame[FRAME.sunColor + k]! * Math.max(frame[FRAME.sun + 1]!, 0) * sunShade + frame[FRAME.moonColor + k]! * Math.max(frame[FRAME.moon + 1]!, 0) * moonShade;
    const water = SHALLOW[k]! + (DEEP[k]! - SHALLOW[k]!) * deep;
    const tinted = water + (MURK[k]! - water) * murk;
    const body = (tinted + (AERATED[k]! - tinted) * 0.26 * churn) * lit;
    light[k] = mirror[k]! + shine[k]! + (1 - f) * (1 - through) * body;
    white[k] = FOAM_WHITE * lit;
    peak = Math.max(peak, (mirror[k]! + shine[k]!) * frame[FRAME.exposure]!);
  }
  const under = 1 - (1 - f) * through;
  const glare = Math.max(0, Math.min(1, (peak - GLARE) / GLARE));
  const cover = under + (1 - under) * glare;
  // The foam lies over the water, which lies over what is under it.
  const shore = Math.max(0, Math.min(1, d / bankFade(bank, SHORE)));
  const held = foam + (1 - foam) * cover * shore;
  return { light: light.map((c, k) => (foam * white[k]! + (1 - foam) * shore * c) / Math.max(held, 1e-4)), cover: held };
}

/**
 * A sea pixel as the screen shows it, 0 to 255, over `below` (what is under it as shown, 0 to 255), `rel` metres from
 * the eye: the light hazed, exposed, toned, graded and shown, then blended over `below` as the GPU blends it.
 */
export function seaShown(px: SeaPixel, rel: Vec, below: Vec, frame: Float32Array, table: Uint8Array): number[] {
  const s = [0, 0, 0];
  trueSun(frame, s);
  const air = [0, 0, 0];
  hazed(air, px.light, rel, frame, table, s);
  const e = frame[FRAME.exposure]!;
  const shown = [0, 0, 0];
  shownSky(air.map((c) => c * e), shown, frame);
  return shown.map((c, k) => c * px.cover + below[k]! * (1 - px.cover) * (1 - (px.film ?? 0)));
}

const g = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));
const vec3 = (c: readonly number[]): string => `vec3(${c.map(g).join(", ")})`;

/** Where a layer's picture is read for the camera-relative point `rel`: in its turned tiles, moved by `at`. */
const tiles = (layer: WaveLayer, at: string): string => {
  const c = Math.cos(layer.turn) / layer.span, s = Math.sin(layer.turn) / layer.span;
  return `vec2(${g(c)} * rel.x + ${g(s)} * rel.y, ${g(c)} * rel.y - ${g(s)} * rel.x) + ${at}`;
};

/** A layer's slopes from its texel `t`, turned back to the world's x and z and drawn at its strength. */
const slopes = (layer: WaveLayer, t: string): string => {
  const c = (Math.cos(layer.turn) * SLOPE_MOST * layer.gain) / 127, s = (Math.sin(layer.turn) * SLOPE_MOST * layer.gain) / 127;
  return `mat2(${g(c)}, ${g(s)}, ${g(-s)}, ${g(c)}) * (${t}.xy * 255.0 - 128.0)`;
};

/**
 * The WATER fragment text, drawn from FLAT's vertex text over tiles of the flat mesh `core:water`: the twins' maths,
 * from the frame block, with the waves' pictures on the units of a material's masks, and the ground's heights, the
 * whole map's and the window's, on theirs.
 */
export const WATER_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vRel;
flat in vec3 vColor;
uniform highp usampler2D uMapHeight, uWindowHeight;
uniform sampler2D uWaveLong, uWaveShort;
out vec4 o;
${LIGHT}${SHADOW_GLSL}${AIR}${SEE_THROUGH_SPLIT}float floorAt(highp usampler2D h, vec2 at, vec2 last, ivec2 wrap) {
  vec2 c = clamp(at, vec2(0.0), last);
  ivec2 k = ivec2(min(floor(c), last - 1.0)) + wrap, n = textureSize(h, 0);
  vec2 f = c - vec2(k - wrap);
  float h00 = float(texelFetch(h, k % n, 0).r), h11 = float(texelFetch(h, (k + 1) % n, 0).r);
  if (f.x >= f.y) {
    float h10 = float(texelFetch(h, (k + ivec2(1, 0)) % n, 0).r);
    return h00 + (h10 - h00) * f.x + (h11 - h10) * f.y;
  }
  float h01 = float(texelFetch(h, (k + ivec2(0, 1)) % n, 0).r);
  return h00 + (h11 - h01) * f.x + (h01 - h00) * f.y;
}
// The twin of glint: a light's glint off facets whose slopes spread by Gauss with variance a2.
vec3 glint(vec3 l, vec3 colour, float a2, vec3 n, vec3 v, float nv) {
  if (colour.r + colour.g + colour.b <= 0.0) return vec3(0.0);
  float nl = max(dot(n, l), 0.0);
  vec3 h = normalize(l + v);
  float c2 = max(dot(n, h), 0.0001);
  c2 *= c2;
  float vh = clamp(dot(v, h), 0.0, 1.0);
  float gloss = exp((c2 - 1.0) / (c2 * a2)) / (a2 * c2 * c2) * 0.5 / (nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2));
  return colour * nl * gloss * (${g(SEA_F0)} + ${g(1 - SEA_F0)} * pow(1.0 - vh, 5.0));
}
// The twin of seaDepth: metres of water over the ground under the surface 'rel' from the camera, and the share of them that is the window's.
float seaDepth(vec3 rel, out float ease) {
  vec2 lastMap = vec2(textureSize(uMapHeight, 0) - 1);
  vec2 m = fGround.zw + rel.xz * (fSea.z / ${g(COARSE)});
  ease = 0.0;
  if (any(lessThan(m, vec2(0.0))) || any(greaterThan(m, lastMap))) return ${g(OPEN_SEA)};
  vec2 lastWin = vec2(textureSize(uWindowHeight, 0) - 1);
  vec2 w = fGround.xy + rel.xz * fSea.z;
  ease = clamp(min(min(w.x, w.y), min(lastWin.x - w.x, lastWin.y - w.y)) / ${g(EASE)}, 0.0, 1.0);
  float h = ease < 1.0 ? floorAt(uMapHeight, m, lastMap, ivec2(0)) : 0.0;
  if (ease > 0.0) h = mix(h, floorAt(uWindowHeight, w, lastWin, ivec2(fWindow.xy)), ease);
  return (fSea.x - h) * fSea.y + (fHaze.z + rel.y);
}
// The twins of foamHash and foamNoise.
float foamHash(ivec2 p, int n) {
  uvec2 q = uvec2(p & ivec2(n - 1));
  uint h = q.x * 1597334677u ^ q.y * 3812015801u;
  h = (h ^ (h >> 16u)) * 2246822519u;
  // A product, not a quotient: NVIDIA's GL through ANGLE makes this quotient 0.
  return float((h ^ (h >> 13u)) >> 8u) * ${g(1 / 16777216)};
}
float foamNoise(vec2 p, int n) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(foamHash(i, n), foamHash(i + ivec2(1, 0), n), f.x), mix(foamHash(i + ivec2(0, 1), n), foamHash(i + ivec2(1, 1), n), f.x), f.y);
}
// The twin of seaFoam, the point 'rel' from the camera.
float seaFoam(vec2 rel, float depth, float fine, float wide, float deep) {
  float kl = clamp(2.0 - wide * ${g((2 * FOAM_CELLS.long) / LONG.span)}, 0.0, 1.0), ks = clamp(2.0 - wide * ${g((2 * FOAM_CELLS.short) / SHORT.span)}, 0.0, 1.0);
  float mean = 0.5 + 0.5 * (foamNoise((${tiles(LONG, "fWaves.xy")}) * ${g(FOAM_CELLS.long)}, ${FOAM_CELLS.long}) - 0.5) * kl
    + 0.5 * (foamNoise((${tiles(SHORT, "fWaves.zw")}) * ${g(FOAM_CELLS.short)}, ${FOAM_CELLS.short}) - 0.5) * ks;
  float bar = ${g(FOAM_BAR[0])} + ${g(FOAM_BAR[1] - FOAM_BAR[0])} * sqrt(depth / ${g(FOAM)});
  float soft = ${g(FOAM_SOFT)} + ${g(FOAM_SPREAD)} * (1.0 - 0.5 * (kl + ks));
  return ${g(FOAM_MOST)} * smoothstep(bar - soft, bar + soft, mean) * clamp(depth / max(${g(FOAM_EDGE)}, deep), 0.0, 1.0) * clamp((${g(FOAM)} / max(deep, 1e-6) - 1.0) * 0.5, 0.0, 1.0) * fine;
}
${SWASH_GLSL}
${bankGlsl(FOAM)}
#ifdef LOCAL_WAKES
${WATER_TRAILS_GLSL}
${WATER_HITS_GLSL}
#endif
void main() {
  dropNearer();
  bool holed = false;
  if (fDry[0].y > 0.5) {
    // Seen from under it: a ceiling of the water's colour, lit as the see-through draw lights it, but where a shell holds it out.
    if (vRel.y > 0.0) {
      if (dryHolds(vRel)) discard;
      vec3 albedo = mix(vColor / 12.92, pow((vColor + 0.055) / 1.055, vec3(2.4)), step(0.04045, vColor));
      o = vec4(shown(albedo * skyOn(-1.0), vRel), ${g(WATER_ALPHA)});
      return;
    }
    holed = dryHolds(vRel);
  }
  float fine;
  float depth = seaDepth(vRel, fine);
  // A pixel's footprint on the surface and in depth, read while every pixel of its quad still runs.
  float deep = fwidth(depth), wide = length(fwidth(vRel.xz));
  vec2 dx=dFdx(vRel.xz), dz=dFdy(vRel.xz), dd=vec2(dFdx(depth),dFdy(depth));
  if (depth <= 0.0 || holed) discard;
  float dist = length(vRel), film=0., lace=1., grade=0.;
  vec2 localSlope=vec2(0.);
  // What the water meets here (bank.ts): the beach keeps its wash and foam, another bank laps in a thin line.
  vec4 bank=vec4(0.);
  if (depth<1.1 && fine>0. && dist<${g(BANK_FAR)}) {
    bank=shoreBank(vRel,fine*(1.-smoothstep(${g(BANK_FAR * 0.75)},${g(BANK_FAR)},dist)),grade);
    if (dist<110.) {
      float det=dx.x*dz.y-dx.y*dz.x;
      vec2 grad=abs(det)>.00000001 ? vec2(dd.x*dz.y-dd.y*dx.y,dx.x*dd.y-dz.x*dd.x)/det : vec2(0.);
      beachWash(vRel.xz,grad,fine*bankWash(bank),dist,depth,localSlope,film,lace);
    }
  }
  float lap=bankFoamScale(bank,grade);
  float foam = depth*lap < ${g(FOAM)} && fine > 0.0 ? lace*bankFoamGain(bank)*seaFoam(vRel.xz, depth*lap, fine, wide, deep*lap) : 0.0;
#ifdef LOCAL_WAKES
  float churn, wakeFoam=0., foamHeight=.5;
  waterTrails(vRel,depth,wide,localSlope,wakeFoam,churn);
  waterHits(vRel,depth,wide,localSlope,wakeFoam,churn);
#endif
  vec3 v = -vRel / dist;
  // The waves: each picture's slopes, and how much of their mean square its coarser pictures have lost to distance.
  vec3 n = vec3(0.0, 1.0, 0.0);
  float spread = 0.0;
  if (textureSize(uWaveLong, 0).x >= ${WAVES_SMALLEST} && textureSize(uWaveShort, 0).x >= ${WAVES_SMALLEST}) {
    vec2 rel = vRel.xz;
    vec4 wl = texture(uWaveLong, ${tiles(LONG, "fWaves.xy")}), ws = texture(uWaveShort, ${tiles(SHORT, "fWaves.zw")});
    vec2 sa = fSea.w * ${slopes(LONG, "wl")}, sb = fSea.w * ${slopes(SHORT, "ws")};
    spread = max(wl.z * ${g(SQUARE_MOST * LONG.gain * LONG.gain)} * fSea.w * fSea.w - dot(sa, sa), 0.0) + max(ws.z * ${g(SQUARE_MOST * SHORT.gain * SHORT.gain)} * fSea.w * fSea.w - dot(sb, sb), 0.0);
    // The swell takes its share of what is lost, as far as it is drawn itself.
    vec4 ww = texture(uWaveLong, ${tiles(SWELL, "fSwell.xy")});
    vec2 sw = ${slopes(SWELL, "ww")};
    float swell = ${g(SWELL_SHARE / (RMS_SLOPE * RMS_SLOPE))} * spread;
    spread = spread * ${g(1 - SWELL_SHARE)} + swell * max(ww.z * ${g(SQUARE_MOST)} - dot(sw, sw), 0.0);
#ifdef LOCAL_WAKES
    // Aerated water roughens the short waves beneath the surface foam.
    foamHeight=.74*ws.a+.26*wl.a;
    if (churn > 0.) {
      sb *= 1.+2.4*churn;
      spread += .014*churn;
      wakeFoam = max(wakeFoam,.22*churn*foamHeight);
    }
#endif
    vec2 s = sa + sb + sqrt(swell) * sw;
    n = normalize(vec3(-s.x, 1.0, -s.y));
  }
#ifdef LOCAL_WAKES
  // Foam gathers into thin moving strands, with darker water between them.
  if (wakeFoam>.006) {
    vec2 rel=vRel.xz;
    vec2 distortion=vec2(foamHeight-.5,.5-foamHeight)+.24*localSlope;
    vec2 uv=${tiles(SHORT, "fWaves.zw")};
    vec2 bend=6.2831853*vec2(dot(uv,vec2(3.,2.)),dot(uv,vec2(1.,-4.)));
    vec2 cells=uv*32.+1.8*distortion+vec2(.83,.68)*sin(bend);
    float grain=.74*foamNoise(cells,32)+.26*foamNoise(2.*cells+vec2(7.3,-3.5),32);
    float edge=abs(grain-(.48+.16*(foamHeight-.5)));
    float strand=1.-smoothstep(.02+.04*churn,.11+.05*churn,edge);
    float denseFoam=smoothstep(.65,1.3,wakeFoam)*(.22+.24*foamHeight);
    float coverage=mix(.10+1.20*strand+denseFoam,.52+denseFoam,smoothstep(.09,.28,wide));
    foam=max(foam,min(.79,wakeFoam*(coverage+.48*(1.-smoothstep(.07,.38,wakeFoam)))));
  }
#endif
  if (any(notEqual(localSlope,vec2(0.)))) n=normalize(n-vec3(localSlope.x,0.,localSlope.y)*n.y);
  float nv = clamp(dot(n, v), 0.001, 1.0);
  float a2 = ${g(Math.pow(SEA_ROUGH, 4) + DISC * DISC)} + spread;
  // The twin of facing: the facet seen, leaning toward the eye, mirrors the sky.
  vec3 side = v - n * dot(n, v);
  vec3 m = n + side / max(length(side), 1e-6) * (spread * 0.5 / (max(dot(n, v), 0.0) + ${g(LEAN)} * sqrt(spread * 0.5) + 1e-4));
  m = normalize(m + v * max(0.0, ${g(FACING)} - dot(m, v) / length(m)));
  float mv = dot(m, v);
  float f = ${g(SEA_F0)} + ${g(1 - SEA_F0)} * pow(1.0 - clamp(mv, 0.0, 1.0), 5.0);
  float a = min(sqrt(a2), 1.0);
  vec3 mirror = f * mix(skyFrom(reflect(-v, m)), skyOn(m.y), a) * (1.0 - bankShade(bank, depth, grade));
  // The sun's glint where the sun is, as much as its disc is up and as it is not in shadow; the moon's; neither past GLINT_MOST.
  vec2 key = keyShade(sunShadow(vRel, vec3(0.0, 1.0, 0.0)));
  vec3 shine = glint(fTrueSun, fSunColor.rgb * (fSun.w * key.x), a2, n, v, nv) + glint(fMoon.xyz, fMoonColor.rgb * key.y, a2, n, v, nv);
  vec3 fire = vec3(0.0);
#ifdef FIRE_LIGHT
  // The strongest fire's glint, which the waves break into a streak toward the eye, never brighter than a fire's is
  // (fire-lights.ts FIRE_GLINT): it is held apart from the sun's and the moon's, which are held to their own most.
  if (fFires[0].w > 0.0) {
    vec3 d = fFires[0].xyz - vRel;
    float d2 = max(dot(d, d), 1.0e-4), r2 = max(d2, ${g(FIRE_NEAREST * FIRE_NEAREST)} * fFires[0].w * fFires[0].w), s = r2 / (fFires[0].w * fFires[0].w), w = max(1.0 - s * s, 0.0);
    fire = glint(d * inversesqrt(d2), fFires[1].rgb * (w * w / r2), a2, n, v, nv);
    fire *= min(1.0, fFires[1].w / max(max(fire.r, max(fire.g, fire.b)) * fSunColor.w, 1e-6));
  }
#endif
  shine *= min(1.0, ${g(GLINT_MOST)} / max(max(shine.r, max(shine.g, shine.b)) * fSunColor.w, 1e-6));
  shine += fire;
  float up = abs(v.y);
  float murk = bankMurk(bank);
  float through = exp(-${g(CLEAR)} * (1.0 + ${g(MURK_CLEAR)} * murk) * depth * (1.0 + 1.0 / sqrt(1.0 - (1.0 - up * up) / ${g(BEND * BEND)})));
  vec3 lit = skyOn(1.0) + fSunColor.rgb * (max(fSun.y, 0.0) * key.x) + fMoonColor.rgb * (max(fMoon.y, 0.0) * key.y);
  vec3 body = mix(mix(${vec3([...SHALLOW])}, ${vec3([...DEEP])}, 1.0 - exp(-depth / ${g(TURN)})), ${vec3([...MURK])}, murk) * lit;
#ifdef LOCAL_WAKES
  body = mix(body,${vec3([...AERATED])}*lit,.26*churn);
#endif
  vec3 light = mirror + shine + (1.0 - f) * (1.0 - through) * body;
  vec3 top = (mirror + shine) * fSunColor.w;
  float under = 1.0 - (1.0 - f) * through;
  float cover = under + (1.0 - under) * clamp((max(top.r, max(top.g, top.b)) - ${g(GLARE)}) / ${g(GLARE)}, 0.0, 1.0);
  // The foam lies over the water, which lies over what is under it.
  float shore = clamp(depth / bankFade(bank, ${g(SHORE)}), 0.0, 1.0);
  float held = foam + (1.0 - foam) * cover * shore;
  vec3 water=shown((foam * ${g(FOAM_WHITE)} * lit + (1.0 - foam) * shore * light) / max(held, 1e-4), vRel);
  o=vec4(water,held);
  if (film>0.) {
    float alpha=held+(1.-held)*film;
    o=vec4(water*(held/max(alpha,.0001)),alpha);
  }
}`;
