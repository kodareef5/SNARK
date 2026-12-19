import { NODE_SWAY } from "./node-sway.ts";
// How the lit tiers light what they draw. A mesh with materials has its base colour dyed by the instance's region
// colours; a flat draw (LIT) is its palette colour on a fully rough surface that is not metal. Either is lit in linear
// light by the sun, the moon and the sky as the frame block has them, then exposed, put through the tone curve and
// shown. The maths is here twice: as functions on numbers, which the software rasterizer runs, and as GLSL, which a
// WebGL2 shell compiles as is. Both are written from the constants below, and the GLSL's functions are named as
// their twins here.
//
// Directions are in the world and of length 1. Colours are linear until `shown`.

export { linearToSrgb, srgbToLinear } from "./color-space.ts";
import { TRANSFER_VERTEX, TRANSFER_HEIGHT, TRANSFER_FRAGMENT, TRANSFER_CLIP, TRANSFER_RIM } from "./transfer-cut.ts";
import { MATERIAL_FLARE, MATERIAL_INDICATOR, MATERIAL_NIGHT, type PackMaterial } from "../../../shared/pack/pack.ts";
import { linearToSrgb, srgbToLinear } from "./color-space.ts";
import { EXHAUST_GLSL, POLISHED_SKY, WATER_ABSORPTION } from "./suit-finish.ts";
import { CHANNEL, CHITIN, DROP_ALLOY, DROP_GLOW, DROP_LIGHT, ENAMEL_ARMOR, EXHAUST, EYE, INSTRUMENT, LENS, MACHINED, SKIN } from "../../../content/street-finishes.ts";
import { DROP_ALLOY_GLSL, DROP_GLSL } from "./supply-light.ts";
import { SHIMMER_GLSL } from "./shimmer-glsl.ts";
import { CHANNEL_DIM, CHANNEL_STRIP, EYE_ENERGY_GLSL, EYE_GLINT_GLSL, EYE_STRIKE_GLSL } from "./tide-eye.ts";
import { BURNT_SHEET, visor, SEED_GLSL, STREET_GLSL, WHEEL_FINISH_GLSL } from "./street-finish.ts";
import { VEHICLE_SHADE_GLSL, VEHICLE_SHADE_UNIFORMS } from "./vehicle-shade.ts";
import { VEHICLE_GLASS_GLSL } from "./vehicle-glass.ts";
import type { TextureFormat, TextureRole } from "../../../shared/pack/texture.ts";
import { SIZE_UNITS } from "../../../shared/world/nodes.ts";
import { HAND_GLSL, HAND_VERTEX, SWAP_GLSL } from "./hand.ts";
import { BONES_PER_ROW, CAST_AT, DRAW_BENT, DRAW_GROUND, DRAW_ONE_BONE, DRAW_SIZED, DRAW_SKINNED, FIELDS_AT, FIRES_AT, FRAME, FRAME_BLOCK, LAMP_AT, MAX_TIRE_CONTACTS, OPTIC_AT, ORB_AT, OPTIC_FEED_AT, type FramePacket } from "./packet.ts";
import { FEED_FLOOR, FEED_SATURATION, FEED_TINT } from "./feed.ts";
import { LAMP_SEES, LAMP_WASH, lampAlbedo, lampLight } from "./lamp.ts";
import { ORB_MIRROR_GLSL, orbCast } from "./orb-light.ts";
import { ROAD_WHITE, ROAD_WHITE_GLSL } from "./road-beams.ts";
import { fireCast } from "./fire-lights.ts";
import { fieldCast, FIELD_LINE_GLSL } from "./field-line.ts";
import { CONTACT_GLSL } from "./contact.ts";
import { SHADOW_GLSL } from "./shadowtext.ts";
import { OVER_GROUND_GLSL, SKY_OPEN_GLSL } from "./skyopen.ts";
import { BOUNCE_SUN, ROOF_GLSL } from "./roof.ts";
import { WEAR_GLSL, wearAlpha } from "./wear.ts";
import { BENT_GRAIN, BENT_WEAR_GLSL, BEND_GLSL, STRIP_METRES } from "./bend.ts";
import { PIECE_FIT_GLSL, PIECE_FIT_PLACE, PIECE_STAGE } from "./piece-fit.ts";
import { BASE_KEYED, PIECE_END, PIECE_GLSL, PIECE_PLACE, PIECE_WEAR_SHIFT, WEAR_SHADE } from "./pieces.ts";
import { PRINT_GLSL, PRINT_VERTEX, PRINT_VERTEX_MAIN } from "./print-term.ts";
import { DRY_GLSL, DRY_LIGHT, DRY_SHOWN, dryFog, dryHeld } from "./dry-path.ts";

/** What a surface that is not metal reflects head on. */
export const DIELECTRIC = 0.04;
/** The smoothest a surface is lit as. The sun is a point, and a highlight narrower than this would fall between pixels. */
export const SMOOTHEST = 0.08;
/** The four numbers of `skyShare`'s fit. */
const FIT_ROUGH = 0.7;
const FIT_LEAN = 2.6;
const FIT_EDGE = 4;
const FIT_DULL = 5;
/** A normal map's x and y are stored with 128 of 255 as 0 and 255 as 1. */
const BUMP_SCALE = 255 / 127;
const BUMP_ZERO = 128 / 127;
/** Where the tone curve begins to bend, and how fast what is above it turns toward white: Khronos PBR Neutral's shoulder, without its toe. */
export const KNEE = 0.8;
const WHITEN = 0.15;

/**
 * What a texture a material lacks reads as, in bytes: white, a normal that points straight out (in every variant's
 * channels), no occlusion on a fully rough surface that is not metal, and no colour region. A normal or packed map
 * that has not arrived reads the same.
 */
export const NEUTRAL: Readonly<Record<TextureRole, readonly [number, number, number, number]>> = {
  base: [255, 255, 255, 255],
  normal: [128, 128, 128, 128],
  mro: [255, 255, 0, 255],
  mask: [0, 0, 0, 0],
  mask2: [0, 0, 0, 0],
  layer: [0, 0, 0, 0],
};

/**
 * A body's layer is drawn at a level from 0 to 1: the three hurt stages, a sixth each, then a corpse's three decay
 * stages after the fresh corpse at a half. A draw carries it in LAYER_LEVELS steps (packet.ts `drawLayer`), so a body
 * moving from one stage to the next is drawn through sixteen steps between.
 */
export const LAYER_STAGES = 6;
export const LAYER_LEVELS = LAYER_STAGES * 16;
/**
 * A texel of the layer fades in over the inverse of this share of the level, a little under a quarter of a stage, once
 * the level passes it: so a hurt texel of alpha 191, 106 or 21 is whole by stages 1, 2 and 3, and a decay texel so by decay's.
 */
const LAYER_EDGE = 26;
/** A corpse fully decayed is this much toward grey, a little warm, and this much darker. */
const DULL = 0.55;
const DULL_TINT = [1.04, 0.97, 0.86] as const;
const DARKEN = 0.3;
/** A fresh wound is wet: its roughness goes to this, drying as the corpse decays. */
const WET = 0.32;
const LUMA = [0.2126, 0.7152, 0.0722] as const;
/**
 * A visor's heat view (D1081): a body's heat is HEAT_BODY and HEAT_STEP for each step of its kind's code (cold-blooded 1,
 * warm 2, hot 3); the world's is HEAT_WORLD, and HEAT_SOAK more the more it is lit, at most.
 */
export const HEAT_BODY = 0.12;
export const HEAT_STEP = 0.27;
export const HEAT_WORLD = 0.06;
export const HEAT_SOAK = 0.3;

type Numbers = ArrayLike<number>;
type Out = number[] | Float32Array | Float64Array;

/**
 * Street lamps that still work light at dusk and go out at dawn: wholly on with the true sun (sky.ts `trueSun`) at the
 * horizon or under it, wholly off from LAMPS_OFF up, between the two by smoothstep. So does a material that glows only
 * by night (shared/pack/pack.ts `MATERIAL_NIGHT`), its emissive scaled by this for the frame.
 */
export const LAMPS_OFF = 0.12;

/** How much the lamps are on in this frame, 0 to 1. */
export function lampsOn(frame: Numbers): number {
  // The true sun is the moon's direction turned round.
  return lampPower(-frame[FRAME.moon + 1]!);
}

export function lampPower(sunY: number): number {
  const t = Math.min(1, Math.max(0, (LAMPS_OFF - sunY) / LAMPS_OFF));
  return t * t * (3 - 2 * t);
}

/** How much of a texel glows: all of it, or where its material's glow is held to a region (PackMaterial `glowRegion`), that region's share. */
export function glowShare(region: number, mask: Numbers, mask2: Numbers): number {
  return region < 0 ? 1 : region < 3 ? mask[region]! : mask2[region - 3]!;
}

/**
 * The brightest a glowing surface looks, as its brightest channel after exposure. By day it stays under bloom's
 * threshold (post.ts BLOOM_FROM), so a lens shows its colour and no haze. In the dark it goes a little past it, for a
 * soft halo. A flare (`MATERIAL_FLARE`) is held to neither.
 */
export const GLOW_DAY = 1.3, GLOW_NIGHT = 2.6;
/**
 * A crystal pane (PackMaterial `glassRegion`): smooth and not metal, it keeps GLASS_CLEAR less of its lit colour, wears a
 * clear coat that mirrors the sky at a glance, and is lit from inside by GLASS_GLOW of its material's glow, GLASS_EDGE of
 * that at a glance.
 */
export const GLASS_ROUGH = 0.08, GLASS_CLEAR = 0.7, GLASS_GLOW = 0.8, GLASS_EDGE = 0.25;
/** The least roughness of machined metal (content/street-finishes.ts MACHINED): satin, so it shows its form and not a mirror of the sky. */
export const MACHINED_SATIN = 0.34;

// Plate thickness varies across the metallic mask. The reflected band shifts towards violet at a glance.
export function chitinFilm(albedo: Float64Array | number[], mirror: Float64Array | number[], metal: number, edge: number): number {
  const t = Math.min(1, Math.max(0, (metal-.16)/.13));
  const shell = t*t*(3-2*t), phase = 3.9*edge + 3.2*(metal-.31);
  for (let i = 0; i < 3; i++) {
    const wave = Math.cos(phase - (i === 0 ? 4.1 : i === 1 ? .52 : 2.25));
    albedo[i]! *= 1 + shell*(.32*wave - .035);
    mirror[i]! *= 1 + shell*.72*wave;
  }
  return shell*(.095+.32*edge*edge);
}
/** The exposure from which a glow takes GLOW_NIGHT: a deep dusk's. Between noon's 1 and it, the cap rises with its log. */
const GLOW_DARK = 1000;
const FLARE_CAP = 1e9;

/**
 * The most light a material's glow adds before exposure where its colour is white: the lit program's `uGlowCap`. The
 * whole glow is scaled down by one factor, so its painted pattern and hue are kept.
 */
export function glowCap(material: PackMaterial, exposure: number): number {
  if (material.flags & MATERIAL_FLARE) return FLARE_CAP;
  const e = Math.max(1, exposure), dark = Math.min(1, Math.log(e) / Math.log(GLOW_DARK));
  return (GLOW_DAY + (GLOW_NIGHT - GLOW_DAY) * dark) / e;
}

/** A texel's glow `light`, from a material that glows with strength `glow`, held to `cap` (glowCap): the twin of the lit program's. */
export function capGlow(light: Out, glow: number, cap: number): void {
  const k = Math.min(1, cap / Math.max(glow, 1e-9));
  for (let c = 0; c < 3; c++) light[c] = light[c]! * k;
}

/**
 * A wearable status LED dims in darkness, where the simulated eye can gain over 30,000 times. A material that glows only
 * by night, a working lamp's lens, is given negative, for the lit program to fade with its distance (`glowAt`).
 */
export function materialEmission(material: PackMaterial, night: number, exposure: number): number {
  const light = material.emissive * ((material.flags & MATERIAL_NIGHT) ? night : 1);
  const shown = (material.flags & MATERIAL_INDICATOR) ? light * Math.min(1, 2.8/Math.max(1, exposure)) : light;
  return (material.flags & MATERIAL_NIGHT) && shown > 0 ? -shown : shown;
}

/**
 * Metres from the camera over which a working lamp's lens gives up its glow to the lamp's glow card (street-lamps.ts):
 * past them the lens is a pixel or two, which the camera's least move, or a step of the scene's share, turns on and off
 * between pixels, where the card, held to a size on the screen, shows the lamp's light steadily.
 */
export const LENS_FROM = 120, LENS_TO = 160;

/** The glow of a surface `distance` metres off, of an emission as materialEmission gives it: a lens's faded past LENS_FROM. The twin of the lit program's `glow`. */
export function glowAt(emission: number, distance: number): number {
  if (emission >= 0) return emission;
  const t = Math.min(1, Math.max(0, (distance - LENS_FROM) / (LENS_TO - LENS_FROM)));
  return -emission * (1 - t * t * (3 - 2 * t));
}

/**
 * What each of an instance's six regions dyes with, three numbers a region: its palette colour as light, over the
 * material's grey, so that a dyed surface averages the palette colour. Colour 0 does not dye.
 */
export function regionDyes(out: Out, palette: Uint8Array, regions: Numbers, at: number, grey: number): void {
  for (let k = 0; k < 6; k++) {
    const colour = regions[at + k]!;
    for (let c = 0; c < 3; c++) out[k * 3 + c] = colour === 0 ? 1 : srgbToLinear(palette[colour * 4 + c]! / 255) / grey;
  }
}

/** The base colour under the material's tint and the instance's dye. `mask` and `mask2` are how much of regions 0 to 2 and 3 to 5 the pixel has. */
export function dyed(out: Out, base: Numbers, tint: Numbers, dyes: Numbers, mask: Numbers, mask2: Numbers): void {
  const undyed = 1 - (mask[0]! + mask[1]! + mask[2]! + mask2[0]! + mask2[1]! + mask2[2]!);
  for (let c = 0; c < 3; c++) {
    const dye = undyed + mask[0]! * dyes[c]! + mask[1]! * dyes[3 + c]! + mask[2]! * dyes[6 + c]! + mask2[0]! * dyes[9 + c]! + mask2[1]! * dyes[12 + c]! + mask2[2]! * dyes[15 + c]!;
    out[c] = base[c]! * tint[c]! * dye;
  }
}

/**
 * The dyed colour `albedo` and the packed map `mro` as a body's layer leaves them at `level` (LAYER_STAGES). `layer` is
 * the layer sampled: its colour as light, and in alpha how soon it shows, 1 at once and 0 never. A texel shows once
 * the level passes 1 less its alpha, fading in over a quarter stage; it takes the place of the dyed colour and is wet
 * while the body is fresh. A corpse's decay dulls and darkens all of it. `late` is the stages a road vehicle's wear
 * story holds the texel back where it lies (wear.ts).
 */
export function wounded(albedo: Out, mro: Out, layer: Numbers, level: number, late = 0): void {
  const shows = Math.min(Math.max((level - 1 + wearAlpha(layer[3]!, late, LAYER_STAGES)) * LAYER_EDGE, 0), 1);
  const decay = Math.min(Math.max(level * 2 - 1, 0), 1);
  for (let c = 0; c < 3; c++) albedo[c] = albedo[c]! + (layer[c]! - albedo[c]!) * shows;
  const grey = albedo[0]! * LUMA[0] + albedo[1]! * LUMA[1] + albedo[2]! * LUMA[2];
  for (let c = 0; c < 3; c++) albedo[c] = (albedo[c]! + (grey * DULL_TINT[c]! - albedo[c]!) * decay * DULL) * (1 - decay * DARKEN);
  mro[1] = mro[1]! + (WET - mro[1]!) * shows * (1 - decay);
}

/**
 * The normal to light by. `x` and `y` are the normal map's two channels as sampled, 0 to 1, and the third is what
 * length 1 leaves. They are set on the surface's tangent, its bitangent (the normal crossed with the tangent, on the
 * side the tangent's fourth number says) and its normal, as the vertices carry them. A face seen from behind is lit
 * as its other side.
 */
export function bumped(out: Out, normal: Numbers, tangent: Numbers, x: number, y: number, back: boolean): void {
  const bx = Math.min(Math.max(x * BUMP_SCALE - BUMP_ZERO, -1), 1);
  const by = Math.min(Math.max(y * BUMP_SCALE - BUMP_ZERO, -1), 1);
  const bz = Math.sqrt(Math.max(1 - bx * bx - by * by, 0));
  const nx = normal[0]!, ny = normal[1]!, nz = normal[2]!;
  const tx = tangent[0]!, ty = tangent[1]!, tz = tangent[2]!;
  const side = by * tangent[3]!;
  const ox = bx * tx + side * (ny * tz - nz * ty) + bz * nx;
  const oy = bx * ty + side * (nz * tx - nx * tz) + bz * ny;
  const oz = bx * tz + side * (nx * ty - ny * tx) + bz * nz;
  const scale = (back ? -1 : 1) / Math.hypot(ox, oy, oz);
  out[0] = ox * scale;
  out[1] = oy * scale;
  out[2] = oz * scale;
}

/**
 * The share of a sky of one colour that a surface's highlight sends to the eye. `f0` is what the surface reflects
 * head on and `nv` the cosine between its normal and the eye. Fitted to the integral, over the sky, of the highlight
 * `lit` gives the sun. Without Fresnel's part it is exact at roughness 1.
 */
export function skyShare(f0: number, rough: number, nv: number): number {
  skyParts(rough, nv);
  return f0 * parts[0]! + (1 - f0) * parts[1]!;
}

const parts = new Float64Array(2);

/** `skyShare`'s two parts, which do not hang on `f0`: what a white metal sends, and what is added at the edge. */
function skyParts(rough: number, nv: number): void {
  const a = rough * rough;
  parts[0] = 1 - nv * Math.log(1 + 1 / nv) * Math.pow(a, FIT_ROUGH * rough + FIT_LEAN * (1 - rough) * nv);
  parts[1] = Math.pow(1 - nv, 5 - FIT_EDGE * rough) / ((1 + FIT_DULL * a) * (1 + FIT_DULL * a));
}

/**
 * How the ground's light sent back is changed where the pixel being lit is (roof.ts `roofBounce`): the ground's colour
 * against the sky table's grey, red, green and blue, and the share of the sun's part of that light the ground there has
 * lit. All 1 leaves the frame block's light as it is. The software rasterizer sets it for a pixel and puts it back
 * after; the GLSL twin is LIGHT's gBounce, which a program sets for its pixel.
 */
export const bounce = new Float64Array([1, 1, 1, 1]);

/**
 * The sky's light on a surface whose normal is `up` high, -1 to 1: the frame block's light from above on a surface
 * facing up and from below on one facing down, mixed by how much of each it faces; the light from below as `bounce` has it.
 */
export function skyOn(out: Out, frame: Numbers, up: number): void {
  const t = 0.5 + 0.5 * up;
  const unlit = BOUNCE_SUN * Math.max(frame[FRAME.sun + 1]!, 0) * (1 - bounce[3]!);
  for (let c = 0; c < 3; c++) out[c] = (frame[FRAME.skyBelow + c]! - frame[FRAME.sunColor + c]! * unlit) * bounce[c]! * (1 - t) + frame[FRAME.skyAbove + c]! * t;
}

/**
 * The sky's light on land, on a surface whose normal is `n`: `skyOn`'s, and on a face turned sideways more, from the
 * bright low sky (fSkySide), most when upright; and round from the sun's side, by how far the face is turned toward
 * the sun's way round (fSkySun) and by the square of that (fSkyAlong), which together hold a glow low on the sun's
 * side and a darker far side.
 */
export function skyLight(out: Out, frame: Numbers, n: Numbers): void {
  const y = n[1]!;
  const side = 1 - y * y;
  const sx = -frame[FRAME.moon]!, sz = -frame[FRAME.moon + 2]!;
  const toward = (n[0]! * sx + n[2]! * sz) / Math.sqrt(Math.max(sx * sx + sz * sz, 1e-12));
  skyOn(out, frame, y);
  for (let c = 0; c < 3; c++) out[c]! += frame[FRAME.skySide + c]! * side + (frame[FRAME.skySun + c]! + frame[FRAME.skyAlong + c]! * toward) * toward;
}

/**
 * Adds one light's share: the frame block's direction at `way` and colour at `colour`, `shade` of it reaching the
 * surface. Lambert and a GGX highlight as wide as the roughness squared, shadowed by Smith's term and edged by Schlick's.
 */
export function direct(out: Out, frame: Numbers, way: number, colour: number, albedo: Numbers, metal: number, a2: number, n: Numbers, v: Numbers, nv: number, shade = 1, dielectric = DIELECTRIC): void {
  const lx = frame[way]!, ly = frame[way + 1]!, lz = frame[way + 2]!;
  const nl = Math.max(n[0]! * lx + n[1]! * ly + n[2]! * lz, 0);
  // What the shader works out and adds as nothing.
  if (nl === 0 || shade === 0 || frame[colour]! + frame[colour + 1]! + frame[colour + 2]! === 0) return;
  const hx = lx + v[0]!, hy = ly + v[1]!, hz = lz + v[2]!;
  const hl = Math.max(Math.hypot(hx, hy, hz), 1e-6);
  const nh = Math.min(Math.max((n[0]! * hx + n[1]! * hy + n[2]! * hz) / hl, 0), 1);
  const vh = Math.min(Math.max((v[0]! * hx + v[1]! * hy + v[2]! * hz) / hl, 0), 1);
  // GGX and Smith's term together, times pi.
  const d = nh * nh * (a2 - 1) + 1;
  const gloss = ((a2 / (d * d)) * 0.5) / (nl * Math.sqrt(nv * nv * (1 - a2) + a2) + nv * Math.sqrt(nl * nl * (1 - a2) + a2));
  const edge = Math.pow(1 - vh, 5);
  for (let c = 0; c < 3; c++) {
    const f0 = dielectric + (albedo[c]! - dielectric) * metal;
    out[c]! += shade * frame[colour + c]! * nl * (albedo[c]! * (1 - metal) + gloss * (f0 + (1 - f0) * edge));
  }
}

const sky = new Float64Array(3), sodium = new Float64Array(3);

/**
 * Whether the moon owns the shadow cascades this frame (packet.ts CAST_AT, sky.ts `castLight`), so that their shade
 * falls on the moon's light and not the sun's. The twin of LIGHT's `keyShade`.
 */
export function moonCasts(frame: Numbers): boolean {
  return frame[CAST_AT]! * frame[FRAME.moon]! + frame[CAST_AT + 1]! * frame[FRAME.moon + 1]! + frame[CAST_AT + 2]! * frame[FRAME.moon + 2]! > 0;
}

/**
 * The light a pixel sends to the eye, from the frame block `frame`. `mro` is occlusion, roughness and metalness, `n`
 * the normal, `v` the way to the eye, and `mirror` the sky's light from where the eye's ray is reflected to. The sun
 * and the moon each light by `direct`. The sky lights from all round as `skyLight` has it, less where the surface is
 * occluded: the colour under the highlight, and the highlight itself, which shows `mirror` where the surface is smooth
 * and turns to the same light as the colour's as it roughens. `shade` is how much of the light the shadow cascades are
 * cast from reaches the pixel, the sun's by day and the moon's by night, which only the GPU's shadow maps know
 * (shadowtext.ts), so the rasterizer leaves it 1. `dielectric` is what a surface that is not metal reflects head on: skin's is
 * SKIN_F0. The GLSL's is the global gF0.
 */
export function lit(out: Out, albedo: Numbers, mro: Numbers, n: Numbers, v: Numbers, frame: Numbers, mirror: Numbers, shade = 1, dielectric = DIELECTRIC, road = 0): void {
  const rough = Math.max(mro[1]!, SMOOTHEST);
  const metal = mro[2]!;
  const a = rough * rough;
  const nv = Math.min(Math.max(n[0]! * v[0]! + n[1]! * v[1]! + n[2]! * v[2]!, 0.001), 1);
  skyLight(sky, frame, n);
  skyParts(rough, nv);
  for (let c = 0; c < 3; c++) {
    const f0 = dielectric + (albedo[c]! - dielectric) * metal;
    out[c] = mro[0]! * (sky[c]! * albedo[c]! * (1 - metal) + (f0 * parts[0]! + (1 - f0) * parts[1]!) * (mirror[c]! * (1 - a) + sky[c]! * a));
  }
  if (road > 0) for (let c = 0; c < 3; c++) out[c]! += road * ROAD_WHITE[c]! * albedo[c]! * (1 - 0.85 * metal);
  // The street lamp's light where it reaches the point being lit (lamp.ts `lampSees`), unshadowed here, on the
  // colour its narrow band finds.
  if (frame[LAMP_AT + 3]! > 0) {
    lampAlbedo(sodium, albedo);
    direct(out, lampLight, 0, 4, sodium, metal, a * a, n, v, nv, 1, dielectric);
  }
  // The orb's light on the point being lit (orb-light.ts `orbSees`): no shadow and no highlight.
  if (frame[ORB_AT + 3]! > 0) for (let c = 0; c < 3; c++) out[c]! += orbCast[c]! * albedo[c]! * (1 - metal);
  // Fire's light on it (fire-lights.ts `fireSees`): no shadow and no highlight.
  if (frame[FIRES_AT + 3]! > 0) for (let c = 0; c < 3; c++) out[c]! += fireCast[c]! * albedo[c]! * (1 - metal);
  // A field's meeting line on it (field-line.ts `fieldSees`), light of its own.
  if (frame[FIELDS_AT + 3]! > 0) for (let c = 0; c < 3; c++) out[c]! += fieldCast[c]!;
  const moon = moonCasts(frame);
  direct(out, frame, FRAME.sun, FRAME.sunColor, albedo, metal, a * a, n, v, nv, moon ? 1 : shade, dielectric);
  direct(out, frame, FRAME.moon, FRAME.moonColor, albedo, metal, a * a, n, v, nv, moon ? shade : 1, dielectric);
}

/**
 * An eye's wet coat: how much of what it mirrors it shows face on, how much more at its edge (by the edge's cube), and
 * the least roughness of what lies under the coat, whose own highlight would otherwise fall between pixels.
 */
export const EYE_COAT = 0.06, EYE_RIM = 0.3, EYE_UNDER = 0.3;

/**
 * Skin's own light fades into its flat level's (LIT: fully rough, no occlusion, no scattering) toward where that level is
 * drawn, so the change of level shows no change of light. A level is drawn where the metres a pixel covers, times the
 * tier's threshold and 1.5 for a textured body (characters.ts TEXTURED_BODY_RELAX), passes its error (assets.ts
 * `choose`): skin is whole while that product is under SKIN_KEEP and gone by SKIN_GONE, about the survivor's last textured
 * level's error and a little under its first flat one's, over 1.5. On the MakeHuman bodies those are 0.0049 and 0.0094 to
 * 0.0098 m, each the mean of its parts' over both sexes.
 */
export const SKIN_KEEP = 0.0032, SKIN_GONE = 0.006;

/** How much a pixel of skin keeps of skin's own light, `pixel` metres across on a tier of threshold `threshold`. The twin of SURFACE's. */
export function skinNear(pixel: number, threshold: number): number {
  const t = Math.min(Math.max((pixel * threshold - SKIN_KEEP) / (SKIN_GONE - SKIN_KEEP), 0), 1);
  return 1 - t * t * (3 - 2 * t);
}

/** What skin reflects head on: water's and oil's, from a refractive index of about 1.4. */
export const SKIN_F0 = 0.028;
/**
 * How far past its shading edge skin takes the sun's and the moon's light, red, green and blue: light scattered under the
 * surface comes out round the edge, and red the furthest. The edge is wrapped to where the light lies this far behind,
 * which near enough follows a head's pre-integrated skin profile: whole face on, a warm band at the edge.
 */
export const SKIN_WRAP = [0.3, 0.1, 0.05] as const;

/**
 * Skin's light scattered under it, added to `out`: for the sun and the moon, a diffuse wrapped by SKIN_WRAP less the
 * Lambert `direct` already gave, `share` of it, where `share` is how much of the pixel is skin. It adds nothing face on to
 * a light, and on the far side of the edge only a warm band. `shade` is as `lit` has it.
 */
export function scattered(out: Out, albedo: Numbers, metal: number, n: Numbers, frame: Numbers, share: number, shade = 1): void {
  if (share <= 0) return;
  const moon = moonCasts(frame);
  wrapped(out, albedo, metal, n, frame, FRAME.sun, FRAME.sunColor, share, moon ? 1 : shade);
  wrapped(out, albedo, metal, n, frame, FRAME.moon, FRAME.moonColor, share, moon ? shade : 1);
}

/** One light's part of `scattered`: the frame block's direction at `way` and colour at `colour`, `cast` of it reaching the skin. */
function wrapped(out: Out, albedo: Numbers, metal: number, n: Numbers, frame: Numbers, way: number, colour: number, share: number, cast: number): void {
  const nl = n[0]! * frame[way]! + n[1]! * frame[way + 1]! + n[2]! * frame[way + 2]!;
  for (let c = 0; c < 3; c++) {
    const w = share * SKIN_WRAP[c]!;
    out[c]! += albedo[c]! * (1 - metal) * frame[colour + c]! * cast * (Math.min(Math.max((nl + w) / (1 + w), 0), 1) - Math.max(nl, 0));
  }
}

const behind = new Float64Array(3);

/**
 * A thin sheet's light from behind, added to `out`: `sheet` of what its other face, facing away from `n`, takes from the
 * sky, the sun and the moon, as a face that is not metal and fully rough would show it (shared/pack/finish.ts). `shade`
 * is how much of the light the cascades are cast from reaches that face, as `lit` has it.
 */
export function through(out: Out, albedo: Numbers, mro: Numbers, n: Numbers, frame: Numbers, sheet: number, shade = 1): void {
  if (sheet <= 0) return;
  for (let c = 0; c < 3; c++) behind[c] = -n[c]!;
  skyLight(sky, frame, behind);
  const owned = moonCasts(frame);
  const sun = Math.max(behind[0]! * frame[FRAME.sun]! + behind[1]! * frame[FRAME.sun + 1]! + behind[2]! * frame[FRAME.sun + 2]!, 0) * (owned ? 1 : shade);
  const moon = Math.max(behind[0]! * frame[FRAME.moon]! + behind[1]! * frame[FRAME.moon + 1]! + behind[2]! * frame[FRAME.moon + 2]!, 0) * (owned ? shade : 1);
  for (let c = 0; c < 3; c++) out[c]! += sheet * mro[0]! * albedo[c]! * (1 - mro[2]!) * (sky[c]! + frame[FRAME.sunColor + c]! * sun + frame[FRAME.moonColor + c]! * moon);
}

/**
 * The tone curve. Light under KNEE is kept as it is. A colour whose brightest channel is over it is brought under 1,
 * keeping its hue, and turned toward white the further over it was. It meets the line with slope 1 at the knee.
 */
export function tone(out: Out, c: Numbers): void {
  const peak = Math.max(c[0]!, c[1]!, c[2]!);
  const d = 1 - KNEE;
  const top = peak <= KNEE ? peak : 1 - (d * d) / (peak + d - KNEE);
  const white = peak <= KNEE ? 0 : 1 - 1 / (WHITEN * (peak - top) + 1);
  for (let k = 0; k < 3; k++) {
    const kept = peak <= KNEE ? c[k]! : (c[k]! * top) / peak;
    out[k] = kept * (1 - white) + top * white;
  }
}

/** `tone` undone, for a toned colour whose brightest channel is under 1: that channel is the curve's top, which says the light's peak. */
export function untone(out: Out, t: Numbers): void {
  const top = Math.max(t[0]!, t[1]!, t[2]!);
  const d = 1 - KNEE;
  const peak = top <= KNEE ? top : (d * d) / (1 - top) - d + KNEE;
  const white = top <= KNEE ? 0 : 1 - 1 / (WHITEN * (peak - top) + 1);
  for (let k = 0; k < 3; k++) out[k] = top <= KNEE ? t[k]! : ((t[k]! - top * white) / (1 - white)) * (peak / top);
}

/**
 * The grade after the tone curve (content/grade.ts), from the frame block's finish: each colour kept `saturation` as far
 * from its grey, then raised to `gamma`; through night vision, that grey in its phosphor's colour (D1080); through a
 * drone's feed, its own cool grade (feed.ts). The twin of the GLSL `graded`.
 */
export function graded(out: Out, frame: Numbers): void {
  const grey = out[0]! * LUMA[0] + out[1]! * LUMA[1] + out[2]! * LUMA[2];
  const saturation = frame[FRAME.saturation]!, gamma = frame[FRAME.gamma]!;
  for (let c = 0; c < 3; c++) out[c] = Math.pow(Math.max(grey + (out[c]! - grey) * saturation, 0), gamma);
  if (frame[OPTIC_AT]! > 1.5) ironbow(out[0]! * LUMA[0] + out[1]! * LUMA[1] + out[2]! * LUMA[2], out);
  else if (frame[OPTIC_AT]! > 0.5) {
    const shown = out[0]! * LUMA[0] + out[1]! * LUMA[1] + out[2]! * LUMA[2];
    for (let c = 0; c < 3; c++) out[c] = shown * frame[OPTIC_AT + 4 + c]!;
  } else if (frame[OPTIC_FEED_AT]! > 0) {
    // A drone's feed: little colour, cool, its blacks lifted (render/feed.ts).
    const grey = out[0]! * LUMA[0] + out[1]! * LUMA[1] + out[2]! * LUMA[2];
    for (let c = 0; c < 3; c++) out[c] = FEED_FLOOR + (grey + (out[c]! - grey) * FEED_SATURATION) * FEED_TINT[c]! * (1 - FEED_FLOOR);
  }
}

/** `graded` undone, for a colour it did not clamp: the gamma taken back, then the colour as far from its grey as it was, which the grey keeps. */
export function ungraded(out: Out, frame: Numbers): void {
  const saturation = frame[FRAME.saturation]!, gamma = frame[FRAME.gamma]!;
  for (let c = 0; c < 3; c++) out[c] = Math.pow(Math.max(out[c]!, 0), 1 / gamma);
  const grey = out[0]! * LUMA[0] + out[1]! * LUMA[1] + out[2]! * LUMA[2];
  for (let c = 0; c < 3; c++) out[c] = grey + (out[c]! - grey) / saturation;
}

/**
 * What is drawn: light times the frame's exposure and the grade's gain, through the tone curve, graded (post.ts), clamped
 * and shown as display values; a frame with no grade (a gamma of 0) is not graded. Under water it is then in the fog
 * `dist` metres off, the frame's `skyShown`. Above water the GLSL puts the air in first (atmosphere.ts `hazed`), which the rasterizer leaves
 * out (D264). A tier with a light target (post.ts) mixes the fog in as light before the tone curve, as its finishing
 * pass does; its bloom, sharpen and dither are the GPU's alone. Where the frame holds a dry shell and the point's place
 * from the eye is given, `rx`, `ry`, `rz`, the fog is the water's along the ray, in the water's colour (dry-path.ts).
 */
let shownHeat = 0;
/** How hot (packet.ts HEAT_) what `shown` shows next is, in a visor's heat view: the rasterizer says so for each draw. */
export function heatOfShown(code: number): void {
  shownHeat = code;
}

export function shown(out: Out, light: Numbers, dist: number, p: FramePacket, rx = NaN, ry = 0, rz = 0): void {
  const f = p.frame, exposure = f[FRAME.exposure]!, post = p.tier.post !== null, grading = f[FRAME.gamma]! > 0;
  // A visor's heat view (D1081), the twin of the GLSL heatShown: through no air, a body by its kind, the world by its light.
  if (f[OPTIC_AT]! > 1.5) {
    const l = (light[0]! * LUMA[0] + light[1]! * LUMA[1] + light[2]! * LUMA[2]) * exposure;
    const h = shownHeat > 0 ? HEAT_BODY + HEAT_STEP * shownHeat : HEAT_WORLD + (HEAT_SOAK * l) / (1 + l);
    out[0] = out[1] = out[2] = h;
    tone(out, out);
    graded(out, f);
    for (let c = 0; c < 3; c++) out[c] = linearToSrgb(Math.min(Math.max(out[c]!, 0), 1));
    return;
  }
  const dry = dryHeld(f) && !Number.isNaN(rx);
  let fog = dry ? dryFog(f, rx, ry, rz) : f[FRAME.eyeHeight]! >= 0 ? 0 : (dist - p.fogStart) / (p.fogEnd - p.fogStart);
  fog = dry ? fog : fog < 0 ? 0 : fog > 1 ? 1 : fog * fog;
  const air = [0, 0, 0];
  for (let c = 0; c < 3; c++) air[c] = (dry ? f[DRY_LIGHT + c]! : srgbToLinear(p.sky[c]!)) * (grading ? f[FRAME.grade + c]! : 1);
  for (let c = 0; c < 3; c++) out[c] = light[c]! * exposure * (grading ? f[FRAME.grade + c]! : 1) * (post ? 1 - fog : 1) + (post ? air[c]! * fog : 0);
  tone(out, out);
  if (grading) graded(out, f);
  for (let c = 0; c < 3; c++) out[c] = linearToSrgb(Math.min(Math.max(out[c]!, 0), 1)) * (post ? 1 : 1 - fog) + (post ? 0 : (dry ? f[DRY_SHOWN + c]! : p.skyShown[c]!) * fog);
}

/**
 * The fog's colour of a frame drawn with no light target, `skyShown`: the sky's colour taken as light, graded and shown
 * as everything else is where the frame is graded, and the sky's colour itself where it is not. Once a frame, so a
 * shader is told it (uSky) and does not grade it again each fragment. `from` and `out` give another colour the same way.
 */
export function skyShown(p: FramePacket, from: Numbers = p.sky, out: Out = p.skyShown): void {
  const f = p.frame;
  if (!(f[FRAME.gamma]! > 0)) {
    for (let c = 0; c < 3; c++) out[c] = from[c]!;
    return;
  }
  for (let c = 0; c < 3; c++) out[c] = srgbToLinear(from[c]!) * f[FRAME.grade + c]!;
  tone(out, out);
  graded(out, f);
  for (let c = 0; c < 3; c++) out[c] = linearToSrgb(Math.min(Math.max(out[c]!, 0), 1));
}

/**
 * How a draw's vertices are placed, which is `uSkin`: 0 a rigid mesh turned by its yaw, -1 the same at the size its instance
 * carries (DRAW_SIZED), -2 the same each vertex on the ground under it (DRAW_GROUND, which only a textured draw follows), -3
 * the same bent along its instance's bend first (DRAW_BENT, bend.ts),
 * 1 each vertex on its own bone, 2 each on its own bone of the pose the draw stands in (DRAW_ONE_BONE) and then on the
 * instance's first bone, 3 each on up to four bones by its skin entry. `entries` says the level has those.
 */
export function skinMode(flags: number, entries: boolean): number {
  if ((flags & DRAW_SKINNED) === 0) return (flags & DRAW_SIZED) !== 0 ? -1 : (flags & DRAW_GROUND) !== 0 ? -2 : (flags & DRAW_BENT) !== 0 ? -3 : 0;
  return (flags & DRAW_ONE_BONE) !== 0 ? 2 : entries ? 3 : 1;
}

/**
 * A normal `n` carried through the bone rows `m` (three rows of four, as the bone texture holds them), into `out`
 * unnormalised: by the inverse transpose of their turn, up to its determinant, which a body's look stretching a bone
 * more along one axis than another needs and a turn alone leaves as the turn. Its rows are the cross products of the
 * turn's rows. The GLSL twin is NORMAL_UNDER.
 */
export function normalUnder(out: Out, m: Numbers, x: number, y: number, z: number): void {
  const a0 = m[0]!, a1 = m[1]!, a2 = m[2]!, b0 = m[4]!, b1 = m[5]!, b2 = m[6]!, c0 = m[8]!, c1 = m[9]!, c2 = m[10]!;
  out[0] = (b1 * c2 - b2 * c1) * x + (b2 * c0 - b0 * c2) * y + (b0 * c1 - b1 * c0) * z;
  out[1] = (c1 * a2 - c2 * a1) * x + (c2 * a0 - c0 * a2) * y + (c0 * a1 - c1 * a0) * z;
  out[2] = (a1 * b2 - a2 * b1) * x + (a2 * b0 - a0 * b2) * y + (a0 * b1 - a1 * b0) * z;
}

/** `normalUnder` as GLSL, for a vertex text's bone rows. */
export const NORMAL_UNDER = `vec3 normalUnder(mat3x4 m, vec3 n) {
  vec3 a = m[0].xyz, b = m[1].xyz, c = m[2].xyz;
  return vec3(dot(cross(b, c), n), dot(cross(c, a), n), dot(cross(a, b), n));
}
`;

/** A number as GLSL writes it. */
const f = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/**
 * How a SURFACE program is made: `dyed` reads the instance's region colours and the material's masks, which a
 * material without masks does without; `drops` may leave a fragment out, by a cut-out draw's cutoff or a node's
 * hand-over (hand.ts), which every other draw does without, so a GPU can skip what is hidden before shading it.
 */
export interface SurfaceVariant {
  readonly dyed: boolean;
  readonly drops: boolean;
  /** A body's hurt and decay layer, at `uLevel`. */
  readonly layered: boolean;
  /** Prints on its instances (print-term.ts), the layer in the third region byte, which then dyes nothing. Dyed only. */
  readonly printed?: boolean;
  /** Hair's shifted highlight (hairBand), in a program of its own so no other draw's holds it. */
  readonly hair?: boolean;
}

export const SURFACE_ANY: SurfaceVariant = { dyed: true, drops: true, layered: false };

/**
 * In the fragment text, under PIECE_SPALL: where the spall mask's text goes, and how much darker its rim is. The
 * programs put world-surfaces.ts's in (programs.ts), which this file cannot read: that file reads this one.
 */
export const PIECE_SPALL_TEXT = "PIECE_SPALL_TEXT", PIECE_SPALL_RIM = "PIECE_SPALL_RIM";

/**
 * The vertex text. Its attributes 0 and 2 to 6 are the flat program's, `uSkin` is what `skinMode` gives, and `uUv` is
 * what the mesh's stored texture coordinates span (PackMesh.uv): 0, 0, 1, 1 for a mesh that does not say. A layered
 * one passes on where the vertex lies at rest in its mesh's bounds, -1 to 1, for the wear story (wear.ts).
 */
export const surfaceVertex = ({ dyed, drops, layered, printed = false }: SurfaceVariant): string => `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=2) in vec3 iPos;
layout(location=3) in float iYaw;
layout(location=4) in uvec4 iRegA;
layout(location=5) in uvec2 iRegB;
layout(location=6) in uint aBone;
layout(location=7) in vec2 aUv;
layout(location=8) in vec3 aNormal;
layout(location=9) in vec4 aTangent;

layout(location=12) in uint iEntity;
flat out float vFinishSeed;
out vec3 vWheelPoint;
out vec4 vWheel;
uniform vec3 uWheelCenters[32];
uniform highp uint uWheelBones;
uniform vec3 uWorldEye;
${SEED_GLSL}
layout(location=10) in uvec4 aBones;
layout(location=11) in vec4 aWeights;
uniform mat4 uViewProj;
uniform vec3 uOffset, uCenter, uHalf;
uniform vec4 uUv;
uniform float uSkin${dyed ? ", uGrey" : ""};
uniform highp sampler2D ${dyed ? "uPalette, " : ""}uBones;
uniform highp usampler2D uWindowHeight;
${drops ? TRANSFER_VERTEX : ""}out vec3 vRel, vNormal;
out vec4 vTangent;
out vec2 vUv;
${layered ? "out vec3 vBox;\n" : ""}${printed ? PRINT_VERTEX : ""}${dyed ? "flat out mat3 vDye, vDye2;\n" : ""}${drops ? "flat out float vAt;\n" : ""}${FRAME_BLOCK}${drops ? HAND_VERTEX : ""}mat3x4 bone(int i) {
  int n = i * 3;
  ivec2 at = ivec2(n % ${BONES_PER_ROW * 3}, n / ${BONES_PER_ROW * 3});
  return mat3x4(texelFetch(uBones, at, 0), texelFetch(uBones, at + ivec2(1, 0), 0), texelFetch(uBones, at + ivec2(2, 0), 0));
}
${NORMAL_UNDER}${dyed ? DYE : ""}${ON_GROUND}${BEND_GLSL}${PIECE_GLSL}${PIECE_FIT_GLSL}void main() {
${PIECE_PLACE}  bool base = (aPiece & ${BASE_KEYED}u) != 0u;

  // A body's rest normal, which its own shade reads (vehicle-shade.ts); on a wheel, its way out from the hub.
  vWheel = vec4(aNormal, 0.0);
  vWheel.w = uSkin > 0.5 && uSkin < 1.5 && aBone < 32u && (uWheelBones & (1u << aBone)) != 0u ? 1.0 : 0.0;
  vFinishSeed = uSkin > 0.5 ? finishSeed(vWheel.w > 0.5 ? iEntity ^ (aBone*2654435761u) : iEntity,vec3(0.0)) : finishSeed(0u,iPos+uOffset+uWorldEye);
  vec3 l = uCenter + aPos * uHalf;
  vWheelPoint = l;
  if (vWheel.w > 0.5) {
    vec3 center = uWheelCenters[aBone];
    vWheelPoint = (l-center)/max(0.12,center.y);
    vWheel.w = center.x < 0.0 ? 1.0 : 2.0;
  }
  vec3 p, n, t;
  if (uSkin > 0.5) {
    int first = int(iYaw * 65535.0 + 0.5);
    mat3x4 m;
    if (uSkin > 2.5) m = bone(first + int(aBones.x)) * aWeights.x + bone(first + int(aBones.y)) * aWeights.y + bone(first + int(aBones.z)) * aWeights.z + bone(first + int(aBones.w)) * aWeights.w;
    else m = bone(first + (uSkin > 1.5 ? 0 : int(aBone)));
    vec4 v = vec4(l + iPos, 1.0), nv = vec4(aNormal, 0.0), tv = vec4(aTangent.xyz, 0.0);
    if (uSkin > 1.5 && uSkin < 2.5) {
      // Standing in a pose: first its bone of that pose, whose first bone is uOffset.x, about the body's origin.
      mat3x4 s = bone(int(uOffset.x) + int(aBone));
      v = vec4(v * s, 1.0);
      nv = vec4(normalUnder(s, nv.xyz), 0.0);
      tv = vec4(tv * s, 0.0);
    }
    p = v * m;
    if (vWheel.w > 0.5) vWheel.xyz = vec4(0.0,vWheelPoint.yz,0.0)*m/max(0.001,length(vec4(1,0,0,0)*m));
    if (vWheel.w > 0.5 && length(vWheelPoint.yz) > 0.67) {
      for (int j=0; j<${MAX_TIRE_CONTACTS}; j++) {
        vec4 floorHit = fTireContacts[j];
        if (floorHit.w == 0.0) break;
        if (!(int(floorHit.w) != first+int(aBone)+1)) {
          vec3 up = vec3(floorHit.x,sqrt(max(0.0,1.0-dot(floorHit.xy,floorHit.xy))),floorHit.y);
          vec3 center = uWheelCenters[aBone], hub = vec4(center+iPos,1.0)*m;
          vec3 axle = vec4(1,0,0,0)*m;
          float scale = length(axle), radius = max(0.12,center.y)*scale;
          float height = dot(hub,up)-floorHit.z, above = dot(p,up)-floorHit.z;
          float load = clamp((1.20-height/radius)/0.17,0.0,1.0)*clamp((16.0-length(hub))/5.0,0.0,1.0);
          float low = smoothstep(0.5,0.94,(height-above)/radius)*smoothstep(0.67,0.89,length(vWheelPoint.yz))*load;
          p += (axle/scale)*(clamp(vWheelPoint.x/0.2,-1.0,1.0)*0.095*radius*low);
          float drop = min(0.16*radius,max(0.0,height-radius)+0.055*radius);
          p += up*((max(0.0015,above-drop)-above)*low);
          break;
        }
      }
    }
    n = normalUnder(m, nv.xyz);
    t = tv * m;
  } else {
    float a = meshYaw(iYaw);
    float s = sin(a), c = cos(a);
${PIECE_FIT_PLACE}    mat3 r = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
    vec3 bn = aNormal, bt = aTangent.xyz;
    if (uSkin < -2.5) l = bent(l, bn, bt);
    p = r * (uSkin < -0.5 && uSkin > -1.5 ? l * (float(iRegB.y) / ${f(SIZE_UNITS)}) : l) + iPos + uOffset;
${NODE_SWAY}    if (uSkin < -1.5 && uSkin > -2.5) p.y = onGround(p, l.y);
    r = onDeck(p) * r;
    n = r * bn;
    t = r * bt;
  }
${printed ? PRINT_VERTEX_MAIN : ""}${dyed ? `  uvec3 regions = base ? piece.gba : iRegA.xyz;\n  vDye = mat3(dye(regions.x), dye(regions.y), ${printed ? "vec3(1.0)" : "dye(regions.z)"});\n  vDye2 = uPiece > 0.5 || base ? mat3(1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0) : mat3(dye(iRegA.w), dye(uSkin == -1.0 ? 0u : iRegB.x), dye(uSkin < -0.5 && uSkin > -1.5 ? 0u : iRegB.y));\n` : ""}  // A built piece's stage goes with the wheel's side, under 0, where a wheel's is over it: no varying is added for it.
  if (base) vWheel.w = -float((piece.r >> ${PIECE_WEAR_SHIFT}u) & ${PIECE_STAGE}u);
  else if (uPiece > 0.5) vWheel.w = -float(iRegB.x & ${PIECE_STAGE}u);
${drops ? TRANSFER_HEIGHT : ""}  vRel = p;
${drops ? "  vAt = length(iPos + uOffset);\n" : ""}  vNormal = normalize(n);
  vTangent = vec4(normalize(t), aTangent.w);
  vUv = uUv.xy + aUv * uUv.zw;
  // A bent piece's faces along it take the strip by the station, and its wear what it is and where (BENT_WEAR_GLSL).
  if (uSkin < -2.5) {
    if (abs(aNormal.x) < 0.5) vUv.x = gBent.x / ${f(STRIP_METRES)};
    vWheelPoint = gBent;
    vWheel = vec4(gLook, 0.0);
    vFinishSeed = iBendB.w;
  }
${layered ? "  vBox = aPos;\n" : ""}  gl_Position = ${drops ? "handGone(vAt) ? vec4(0.0, 0.0, 2.0, 1.0) : " : ""}uViewProj * vec4(p, 1.0);
${PIECE_END}}`;

/**
 * The ground under a camera-relative point, camera-relative, by the triangles the terrain draws from the window's samples
 * (heightfield.ts heightAt), `lift` over it; where the window does not reach, the point's own height. Its twin is the
 * rasterizer's (tools/snap/raster.ts `pose`).
 */
const ON_GROUND = `float onGround(vec3 rel, float lift) {
  vec2 last = vec2(textureSize(uWindowHeight, 0) - 1);
  vec2 c = fGround.xy + rel.xz * fSea.z;
  if (any(lessThan(c, vec2(0.0))) || any(greaterThan(c, last))) return rel.y;
  ivec2 k = ivec2(min(floor(c), last - 1.0));
  vec2 f = c - vec2(k);
  // The window's picture holds its samples wrapped round its size from its corner (fWindow).
  ivec2 n = textureSize(uWindowHeight, 0), w = ivec2(fWindow.xy);
  float h00 = float(texelFetch(uWindowHeight, (k + w) % n, 0).r), h11 = float(texelFetch(uWindowHeight, (k + 1 + w) % n, 0).r);
  float h;
  if (f.x >= f.y) {
    float h10 = float(texelFetch(uWindowHeight, (k + ivec2(1, 0) + w) % n, 0).r);
    h = h00 + (h10 - h00) * f.x + (h11 - h10) * f.y;
  } else {
    float h01 = float(texelFetch(uWindowHeight, (k + ivec2(0, 1) + w) % n, 0).r);
    h = h00 + (h11 - h01) * f.x + (h01 - h00) * f.y;
  }
  return (h - fSea.x) * fSea.y - fHaze.z + lift;
}
`;

const DYE = `vec3 dye(uint i) {
  if (i == 0u) return vec3(1.0);
  vec3 c = texelFetch(uPalette, ivec2(int(i), 0), 0).rgb;
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)) / uGrey;
}
`;

export const SURFACE_VERTEX = surfaceVertex(SURFACE_ANY);

/** `graded` as GLSL, after the frame block. */
/**
 * The heat view's palette (D1081), "ironbow": from black at the coldest through violet, red and orange to yellow and white
 * at the hottest. The twin of the GLSL `ironbow`.
 */
export function ironbow(t: number, out: Out): void {
  const s = (a: number, b: number, x: number): number => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
  const v = Math.min(1, Math.max(0, t));
  out[0] = s(0.05, 0.55, v);
  out[1] = s(0.4, 0.92, v);
  out[2] = 0.55 * s(0, 0.3, v) * (1 - s(0.3, 0.6, v)) + s(0.82, 1, v);
}
const IRONBOW = `vec3 ironbow(float t) {
  float v = clamp(t, 0.0, 1.0);
  return vec3(smoothstep(0.05, 0.55, v), smoothstep(0.4, 0.92, v), 0.55 * smoothstep(0.0, 0.3, v) * (1.0 - smoothstep(0.3, 0.6, v)) + smoothstep(0.82, 1.0, v));
}
`;
export const GRADED = `${IRONBOW}vec3 graded(vec3 c) {
  float grey = dot(c, vec3(${LUMA.map(f).join(", ")}));
  vec3 g = pow(max(mix(vec3(grey), c, fGrade.a), 0.0), vec3(fFinish.x));
  if (fOptic.x > 1.5) return ironbow(dot(g, vec3(${LUMA.map(f).join(", ")})));
  if (fOptic.x > 0.5) return dot(g, vec3(${LUMA.map(f).join(", ")})) * fPhosphor.rgb;
  if (fOptic.w > 0.0) {
    float l = dot(g, vec3(${LUMA.map(f).join(", ")}));
    return ${f(FEED_FLOOR)} + mix(vec3(l), g, ${f(FEED_SATURATION)}) * vec3(${FEED_TINT.map(f).join(", ")}) * ${f(1 - FEED_FLOOR)};
  }
  return g;
}
`;

/** `tone` as GLSL, and `encoded`, light as a display value on the sRGB curve: what LIGHT shows by, and the finishing pass (post.ts). */
export const TONE = `vec3 tone(vec3 c) {
  float peak = max(c.r, max(c.g, c.b));
  if (peak <= ${f(KNEE)}) return c;
  float d = 1.0 - ${f(KNEE)};
  float top = 1.0 - d * d / (peak + d - ${f(KNEE)});
  float white = 1.0 - 1.0 / (${f(WHITEN)} * (peak - top) + 1.0);
  return mix(c * (top / peak), vec3(top), white);
}
vec3 encoded(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
`;

/**
 * The light's GLSL, which LIT, SURFACE and the dome share: the frame block, the fog's two uniforms, and the twins of
 * `skyShare`, `skyOn`, `skyLight`, `direct`, `lit`, `tone` and `shown`; `keyShade` is `moonCasts` as the sun's share
 * of a shade and the moon's, and `lit`'s `sodium` is lamp.ts `lampAlbedo`, its gOrb orb-light.ts `orbCast`; `orbMirror`
 * is that file's too, for what mirrors. `shown` takes where the point is from the
 * eye, and the air between (atmosphere.ts `hazed`, which a program defines after this) above water; under water,
 * today's fog. What lights includes SHADOW_GLSL after it, for `lit`'s shade. With LIGHT_TARGET defined (post.ts) it
 * shows light as it is after exposure, for the finishing pass to tone and grade, and the fog's colour as light;
 * `SHOWN_STEP` is a display step, which a text dithering what it shows takes, and 0 there.
 */
export const LIGHT = `${FRAME_BLOCK}${ORB_MIRROR_GLSL}${CONTACT_GLSL}uniform vec3 uSky;
uniform vec2 uFog;
vec3 skyShare(vec3 f0, float rough, float nv) {
  float a = rough * rough;
  float whole = 1.0 - nv * log(1.0 + 1.0 / nv) * pow(a, ${f(FIT_ROUGH)} * rough + ${f(FIT_LEAN)} * (1.0 - rough) * nv);
  float edge = pow(1.0 - nv, 5.0 - ${f(FIT_EDGE)} * rough) / ((1.0 + ${f(FIT_DULL)} * a) * (1.0 + ${f(FIT_DULL)} * a));
  return f0 * whole + (1.0 - f0) * edge;
}
vec4 gBounce = vec4(1.0);
vec3 skyOn(float up) {
  return mix((fSkyBelow.rgb - fSunColor.rgb * (${f(BOUNCE_SUN)} * max(fSun.y, 0.0) * (1.0 - gBounce.a))) * gBounce.rgb, fSkyAbove.rgb, 0.5 + 0.5 * up);
}
vec3 skyLight(vec3 n) {
  float toward = dot(n.xz, fLook.xy);
  return skyOn(n.y) + fSkySide.rgb * (1.0 - n.y * n.y) + (fSkySun.rgb + fSkyAlong.rgb * toward) * toward;
}
float gF0 = ${f(DIELECTRIC)};
vec3 direct(vec3 l, vec3 colour, vec3 albedo, float metal, float a2, vec3 n, vec3 v, float nv) {
  if (colour.r + colour.g + colour.b <= 0.0) return vec3(0.0);
  float nl = max(dot(n, l), 0.0);
  vec3 h = l + v;
  h /= max(length(h), 0.000001);
  float nh = clamp(dot(n, h), 0.0, 1.0);
  float vh = clamp(dot(v, h), 0.0, 1.0);
  float d = nh * nh * (a2 - 1.0) + 1.0;
  float gloss = a2 / (d * d) * 0.5 / (nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2));
  vec3 f0 = mix(vec3(gF0), albedo, metal);
  return colour * nl * (albedo * (1.0 - metal) + gloss * (f0 + (1.0 - f0) * pow(1.0 - vh, 5.0)));
}
vec2 keyShade(float shade) {
  return dot(fCast.xyz, fMoon.xyz) > 0.0 ? vec2(1.0, shade) : vec2(shade, 1.0);
}
#ifdef LAMP
vec4 gLamp = vec4(0.0);
#endif
#ifdef ORB_LIGHT
vec3 gOrb = vec3(0.0);
#endif
#ifdef ROAD_LIGHT_CARS
float gRoad = 0.0;
#endif
#ifdef FIRE_LIGHT
vec3 gFire = vec3(0.0);
#endif
${FIELD_LINE_GLSL}vec3 lit(vec3 albedo, vec3 mro, vec3 n, vec3 v, vec3 mirrored, float shade) {
  float rough = max(mro.g, ${f(SMOOTHEST)});
  float a = rough * rough;
  float nv = clamp(dot(n, v), 0.001, 1.0);
  vec3 sky = skyLight(n);
  vec3 f0 = mix(vec3(gF0), albedo, mro.b);
  vec3 light = mro.r * (sky * albedo * (1.0 - mro.b) + skyShare(f0, rough, nv) * mix(mirrored, sky, a));
#ifdef LAMP
  if (gLamp.w > 0.0) {
    vec3 sodium = mix(albedo, vec3(dot(albedo, vec3(${LAMP_SEES.map(f).join(", ")}))), ${f(LAMP_WASH)});
    light += direct(gLamp.xyz, fLampColor.rgb * gLamp.w, sodium, mro.b, a * a, n, v, nv);
  }
#endif
#ifdef ROAD_LIGHT_CARS
  light += gRoad * ${ROAD_WHITE_GLSL} * albedo * (1.0 - 0.85 * mro.b);
#endif
#ifdef FIRE_LIGHT
  light += gFire * albedo * (1.0 - mro.b);
#endif
#ifdef ORB_LIGHT
  light += gOrb * albedo * (1.0 - mro.b);
#endif
#ifdef FIELD_LINE
  light += gField;
#endif
  vec2 key = keyShade(shade);
  return light + direct(fSun.xyz, fSunColor.rgb, albedo, mro.b, a * a, n, v, nv) * key.x + direct(fMoon.xyz, fMoonColor.rgb, albedo, mro.b, a * a, n, v, nv) * key.y;
}
${TONE}${GRADED}vec3 skyAsLight() {
  return mix(uSky / 12.92, pow((uSky + 0.055) / 1.055, vec3(2.4)), step(0.04045, uSky));
}
#ifdef LIGHT_TARGET
vec3 display(vec3 c) {
  return c;
}
vec3 fogShown() {
  return skyAsLight();
}
const float SHOWN_STEP = 0.0;
#else
vec3 display(vec3 c) {
  return encoded(clamp(fFinish.x > 0.0 ? graded(tone(c * fGrade.rgb)) : tone(c), 0.0, 1.0));
}
vec3 fogShown() {
  return uSky;
}
const float SHOWN_STEP = ${f(1 / 255)};
#endif
vec3 hazed(vec3 light, vec3 rel);
${DRY_GLSL}uniform float uHeat;
// What a visor's heat view shows (D1081), through no air: a body's own heat by its kind (uHeat, packet.ts DRAW_HEAT_SHIFT);
// else the world's, cold, warmer the more the sun or a lamp lights it. As light, so the grade and the finish take it as
// they take light, and the palette is the grade's (graded).
vec3 heatShown(vec3 light) {
  float l = dot(light * fSunColor.w, vec3(${LUMA.map(f).join(", ")}));
  float h = uHeat > 0.5 ? ${f(HEAT_BODY)} + ${f(HEAT_STEP)} * uHeat : ${f(HEAT_WORLD)} + ${f(HEAT_SOAK)} * l / (1.0 + l);
  return display(vec3(h) / max(fGrade.rgb, vec3(0.001)));
}
vec3 shown(vec3 light, vec3 rel) {
#ifdef PROBE_NO_SHOWN
  return light * fSunColor.w;
#endif
  if (fOptic.x > 1.5) return heatShown(light);
  if (fDry[0].y > 0.5) return mix(fHaze.z >= 0.0 ? display(hazed(light, rel) * fSunColor.w) : display(light * fSunColor.w), dryShown(), dryFog(rel));
  if (fHaze.z >= 0.0) return display(hazed(light, rel) * fSunColor.w);
  float fog = clamp((length(rel) - uFog.x) / (uFog.y - uFog.x), 0.0, 1.0);
  return mix(display(light * fSunColor.w), fogShown(), fog * fog);
}
`;

/**
 * `through` as GLSL, after LIGHT, and `sunward`, the face of a sheet the shadow is looked up from: the one the light the
 * cascades are cast from is on, which for a sheet lit from behind is its far face.
 */
export const THROUGH = `vec3 through(vec3 albedo, vec3 mro, vec3 n, float sheet, float shade) {
  if (sheet <= 0.0) return vec3(0.0);
  vec3 b = -n;
  vec2 key = keyShade(shade);
  return sheet * mro.r * albedo * (1.0 - mro.b) * (skyLight(b) + fSunColor.rgb * max(dot(b, fSun.xyz), 0.0) * key.x + fMoonColor.rgb * max(dot(b, fMoon.xyz), 0.0) * key.y);
}
vec3 sunward(vec3 n, float sheet) {
  return sheet > 0.0 && dot(n, fCast.xyz) < 0.0 ? -n : n;
}
`;

/** `skinNear`, and `scattered` as GLSL after LIGHT, by `wrapped`, one light's part of it. */
/**
 * Hair's shifted highlight (street-finishes.ts HAIR): a band across the strands where the sun's half way lies square to
 * them, tilted a little to the root, tinted part by the hair's colour. A strand runs along the bitangent, as the sheet's
 * streaks run down it. `share` of the sun at `sharp`, `shift` of the normal added to the strand, `tint` its share of colour.
 */
export const HAIR_SHINE = { share: 0.12, shift: -0.08, sharp: 24, tint: 0.6 } as const;

/**
 * The band of `hairShine` before the sun's colour, the hair's and the shadow: at the pixel with bumped normal `n`, its
 * surface's normal `face` and tangent `tangent` as the triangle carries them (fourth number the bitangent's side), seen
 * from `v`.
 */
export function hairBand(n: Numbers, face: Numbers, tangent: Numbers, v: Numbers, frame: Numbers): number {
  const w = tangent[3]!;
  let sx = w * (face[1]! * tangent[2]! - face[2]! * tangent[1]!), sy = w * (face[2]! * tangent[0]! - face[0]! * tangent[2]!), sz = w * (face[0]! * tangent[1]! - face[1]! * tangent[0]!);
  const sl = Math.hypot(sx, sy, sz) || 1;
  sx = sx / sl + HAIR_SHINE.shift * n[0]!; sy = sy / sl + HAIR_SHINE.shift * n[1]!; sz = sz / sl + HAIR_SHINE.shift * n[2]!;
  const lx = frame[FRAME.sun]!, ly = frame[FRAME.sun + 1]!, lz = frame[FRAME.sun + 2]!;
  const hx = lx + v[0]!, hy = ly + v[1]!, hz = lz + v[2]!;
  const d = (sx * hx + sy * hy + sz * hz) / ((Math.hypot(sx, sy, sz) || 1) * (Math.hypot(hx, hy, hz) || 1));
  const facing = Math.min(Math.max((n[0]! * lx + n[1]! * ly + n[2]! * lz) * 2 + 0.5, 0), 1);
  return facing * HAIR_SHINE.share * Math.max(1 - d * d, 0) ** HAIR_SHINE.sharp;
}

/** `hairBand`'s light added to `out`, `cast` of the sun reaching it as `lit` has it. */
export function hairShine(out: Out, albedo: Numbers, band: number, frame: Numbers, cast: number): void {
  const k = band * (moonCasts(frame) ? 1 : cast);
  for (let c = 0; c < 3; c++) out[c]! += frame[FRAME.sunColor + c]! * k * (1 - HAIR_SHINE.tint + HAIR_SHINE.tint * albedo[c]!);
}

const HAIR_GLSL = `float hairBand(vec3 n, vec3 v) {
  vec3 s = normalize(vTangent.w * cross(vNormal, vTangent.xyz)) + ${f(HAIR_SHINE.shift)} * n;
  float d = dot(normalize(s), normalize(fSun.xyz + v));
  return clamp(dot(n, fSun.xyz) * 2.0 + 0.5, 0.0, 1.0) * ${f(HAIR_SHINE.share)} * pow(max(1.0 - d * d, 0.0), ${f(HAIR_SHINE.sharp)});
}
`;

export const SKIN_GLSL = `float skinNear(float pixel, float threshold) {
  return 1.0 - smoothstep(${f(SKIN_KEEP)}, ${f(SKIN_GONE)}, pixel * threshold);
}
vec3 wrapped(vec3 l, vec3 colour, vec3 n, vec3 w) {
  float nl = dot(n, l);
  return colour * (clamp((nl + w) / (1.0 + w), 0.0, 1.0) - max(nl, 0.0));
}
vec3 scattered(vec3 albedo, float metal, vec3 n, float share, float shade) {
  vec3 w = share * vec3(${SKIN_WRAP.map(f).join(", ")});
  vec2 key = keyShade(shade);
  return albedo * (1.0 - metal) * (wrapped(fSun.xyz, fSunColor.rgb, n, w) * key.x + wrapped(fMoon.xyz, fMoonColor.rgb, n, w) * key.y);
}
`;

/**
 * The sky's light from direction `r` into `out`: the sky table read by `look` (sky.ts domeLight on the table, at
 * where the sun is, sky.ts trueSun) and scaled to light. It is what a smooth surface mirrors, and the dome. The GLSL
 * twin is below.
 */
export function skyFrom(out: Out, frame: Float32Array, r: Numbers, look: (view: Numbers, out: Out) => void): void {
  look(r, out);
  for (let c = 0; c < 3; c++) out[c]! *= frame[FRAME.skyScale]!;
}

/**
 * A body's mirror (a draw on four-bone skin, skinMode 3) turns from the sky table's to the sky's light that way
 * (`skyLight`) as it roughens, from BODY_ROUGH's first to its second, and as the way goes BODY_BELOW under the
 * horizon. The table holds its bright horizon below the horizon too: a limb turned down mirrored it, and a rough limb's
 * curve swept the horizon's sharp band across it, both pale as the haze behind, so the body looked see-through.
 */
export const BODY_ROUGH = [0.3, 0.5] as const;
export const BODY_BELOW = 0.1;

const step = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** How much of a body's mirror is the sky's light, at roughness `rough` along a way `up` high. The twin of BODY_MIRROR_GLSL's. */
export function bodyBlur(rough: number, up: number): number {
  return Math.max(step(BODY_ROUGH[0], BODY_ROUGH[1], rough), step(0, BODY_BELOW, -up));
}

const blurred = new Float64Array(3);

/** Turns `out`, what `skyFrom` gave along `r`, into a body's mirror at roughness `rough`. */
export function bodyMirror(out: Out, frame: Numbers, r: Numbers, rough: number): void {
  const t = bodyBlur(rough, r[1]!);
  if (t <= 0) return;
  skyLight(blurred, frame, r);
  for (let c = 0; c < 3; c++) out[c] = out[c]! + (blurred[c]! - out[c]!) * t;
}

/** `bodyBlur` as GLSL. */
export const BODY_MIRROR_GLSL = `float bodyBlur(float rough, float up) {
  return max(smoothstep(${f(BODY_ROUGH[0])}, ${f(BODY_ROUGH[1])}, rough), smoothstep(0.0, ${f(BODY_BELOW)}, -up));
}
`;

/** `skyFrom` as GLSL, with the sky table on its unit: `sky` is the table's lookup (sky.ts SKY_GLSL). */
export const skyFromGlsl = (sky: string): string => `uniform highp sampler3D uSkyTable;
${sky}
vec3 skyFrom(vec3 r) {
  return skyLook(uSkyTable, r) * fSkyScale;
}
`;

/**
 * In a cut-out draw, a texel of a pane of a vehicle's glass (vehicle-glass.ts) covers half the pixel. `reflected` is what
 * the glass sends back of the light by the angle it is seen at, and -1 off a pane.
 */
const GLASS_COVER = `  float reflected = -1.0;
  if (uOptics > 1.5 && vWheel.w < 0.5 && cover > 0.0 && glassAt((int(uOptics) >> 1) & 63, vUv, vWheel.z)) {
    reflected = glassReflected(dot(normalize(vNormal), v));
    cover = glassCovers();
  }
`;

/**
 * The fragment text for a variant of the textures: `astc` keeps a normal's x in the colour channels and its y in
 * alpha, the others keep them in red and green. The base colour is an sRGB texture, so it is sampled as light, and
 * every texture repeats, since a material may run along a mesh more than once. `uCutoff` is the material's for a
 * cut-out draw and 0 for any other. A cut-out draw writes as alpha how much of the pixel lies on the solid side, for
 * alpha to coverage to take as samples. The rasterizer tests each pixel's middle, so the two differ only along a cut.
 * `air` is the sky table's lookup, which smooth surfaces mirror, and the air (atmosphere.ts AIR). The sun's shadow is
 * looked up off the surface along the mesh's normal, turned to the side seen, and so is the sky's openness, which with
 * the foot of what stands but a body takes the sky's light down (skyopen.ts). A node's draw first drops what its
 * hand-over between the near store and the far one says (hand.ts). With `layered` it draws a body's hurt and decay
 * layer as `wounded` has it, at `uLevel`; without, its text is the one every unhurt body is drawn with. Undyed, the
 * albedo is the base colour under the tint, which is what `dyed` gives with no mask; one that never drops writes alpha 1.
 * A person's skin (street-finishes.ts SKIN) takes skin's reflectance and its scattered light where its first region is,
 * fading into its flat level's light as a pixel widens (skinNear); an eye (EYE) wears a wet coat. With `printed` the
 * instance's print lies over the dyed colour, under any wound (print-term.ts `printedOver`).
 */
export function surfaceFragment(format: TextureFormat, air: string, { dyed, drops, layered, printed = false, hair = false }: SurfaceVariant = SURFACE_ANY): string {
  const cloth = dyed ? "dyed(base.rgb, mask, mask2)" : "base.rgb * uTint";
  const albedo = printed ? `printedOver(${cloth}, base.rgb, uv)` : cloth;
  return `#version 300 es
precision highp float;
precision highp sampler2D;
${drops ? TRANSFER_FRAGMENT : ""}in vec3 vRel, vNormal;
in vec4 vTangent;
in vec2 vUv;
${dyed ? "flat in mat3 vDye, vDye2;\n" : ""}uniform sampler2D uBase, uNormal, uMro${dyed ? ", uMask, uMask2" : ""};
uniform vec3 uTint;
uniform float uCutoff, uSheet, uSpray, uSkin, uEmissive, uGlowCap, uThreshold;
${dyed ? "uniform float uGlowRegion, uGlassRegion;\n" : ""}
flat in float vFinishSeed;
in vec3 vWheelPoint;
in vec4 vWheel;
uniform float uStreetMaterial, uOptics, uFrom;
uniform vec4 uEffect;
${layered ? "uniform sampler2D uLayer;\nuniform float uLevel;\n" : ""}${printed ? PRINT_GLSL : ""}${SHIMMER_GLSL}out vec4 o;
${LIGHT}${THROUGH}${SKIN_GLSL}${hair ? HAIR_GLSL : ""}${BODY_MIRROR_GLSL}${drops ? HAND_GLSL + SWAP_GLSL + VEHICLE_GLASS_GLSL : ""}${SHADOW_GLSL}${SKY_OPEN_GLSL}${ROOF_GLSL}${OVER_GROUND_GLSL}${air}${STREET_GLSL}${POLISHED_SKY}${EYE_GLINT_GLSL}${EYE_STRIKE_GLSL}${EYE_ENERGY_GLSL}${EXHAUST_GLSL}${DROP_GLSL}${DROP_ALLOY_GLSL}${WHEEL_FINISH_GLSL}${VEHICLE_SHADE_UNIFORMS}${VEHICLE_SHADE_GLSL}${dyed ? DYED : ""}${layered ? WEAR_GLSL + WOUNDED : ""}${BENT_WEAR_GLSL}#ifdef PIECE_SPALL
uniform vec3 uWorldEye;
${PIECE_SPALL_TEXT}
#endif
vec3 bumped(vec2 b) {
  b = clamp(b * ${f(BUMP_SCALE)} - ${f(BUMP_ZERO)}, -1.0, 1.0);
  vec3 n = normalize(b.x * vTangent.xyz + b.y * vTangent.w * cross(vNormal, vTangent.xyz) + sqrt(max(1.0 - dot(b, b), 0.0)) * vNormal);
  return gl_FrontFacing || uSpray > 0.0 ? n : -n;
}
void main() {
  vec3 relX = dFdx(vRel), relY = dFdy(vRel);
#ifdef FIELD_LINE
  fieldSees(vRel);
#endif
  vec2 uvX = dFdx(vUv), uvY = dFdy(vUv);
  vec3 acrossX = dFdx(vWheelPoint), acrossY = dFdy(vWheelPoint);
  vec3 dx = dFdx(vNormal), dy = dFdy(vNormal);
  float normalSpread = dot(dx,dx)+dot(dy,dy);
  vec3 v = -normalize(vRel);
  float viewStep = max(length(dFdx(v)), length(dFdy(v)));
  float depth = 1.0/gl_FragCoord.w, depthStep = fwidth(depth);
  ${BENT_GRAIN}  vec4 base = texture(uBase, uv);
${drops ? `  float cover = uCutoff > 0.0 ? clamp((base.a - uCutoff) / max(fwidth(base.a), 0.0001) + 0.5, 0.0, 1.0) : 1.0;
${TRANSFER_CLIP}  if (handDrops() || swapDrops()) discard;
` : ""}  if (int(uStreetMaterial) == ${CHANNEL}) {
    // An instrument's own light (tide-eye.ts eyeEnergy). Its strip's row is the band that says how it is lit across, a
    // tube by how it faces the eye, a band across its width; along a tube it is metres along the run, in strips of 32.
    float row = 8.0*vUv.y, band = floor(row), strip = clamp((row-band-0.04)/0.92,0.0,1.0);
    float facing = abs(dot(normalize(vNormal), normalize(vRel)));
    vec3 e = eyeEnergy(vRel, band == ${CHANNEL_STRIP}.0 ? -2.0e9 : vUv.x*32.0, band == ${CHANNEL_STRIP}.0 ? 2.0*strip-1.0 : sqrt(max(0.0,1.0-facing*facing)), length(abs(relX) + abs(relY)));
    e *= band == ${CHANNEL_DIM}.0 ? 0.3 : 1.0;
#ifdef LIGHT_TARGET
    o = vec4(e,1.0);
#else
    o = vec4(1.0-exp(-e),1.0);
#endif
    return;
  }
  if (int(uStreetMaterial) == ${EXHAUST}) {
    vec4 gas = exhaustLight(vUv,dot(normalize(vNormal),-normalize(vRel)),fEffects.x,fSunColor.w);
    o = vec4(shown(gas.rgb,vRel),gas.a);
    return;
  }
  bool dropAlloy = int(uStreetMaterial) == ${DROP_ALLOY};
  if (dropAlloy && vUv.y >= 6.0) {
    vec3 current = dropGlass(vUv, abs(dot(normalize(vNormal),normalize(vRel))), uEffect);
#ifdef LIGHT_TARGET
    o = vec4(current,1.0);
#else
    o = vec4(1.0-exp(-current),1.0);
#endif
    return;
  }
  if (int(uStreetMaterial) == ${DROP_LIGHT}) {
    // A supply capsule's lit strip (supply-light.ts dropLight): its row says which, and where the point is across it.
    float row = 8.0*vUv.y, band = floor(row);
    vec3 e = dropLight(band, 2.0*clamp((row-band-0.04)/0.92,0.0,1.0)-1.0, uEffect);
#ifdef LIGHT_TARGET
    o = vec4(e,1.0);
#else
    o = vec4(1.0-exp(-e),1.0);
#endif
    return;
  }
  if (int(uStreetMaterial) == ${DROP_GLOW}) {
    // Its light with no surface: a tube seen by how its side faces the eye, blended over what is behind it. Across
    // the two depth ranges it is drawn in each, and in the far one what the near one drew adds nothing (glsl.ts
    // SEE_THROUGH_SPLIT, without the drop: this program never drops a fragment).
    vec4 g = dropGlow(floor(8.0*vUv.y), vUv.x, abs(dot(normalize(vNormal), normalize(vRel))), uEffect);
    if (depth + 0.5*depthStep < uFrom) g = vec4(0.0);
#ifdef LIGHT_TARGET
    o = vec4(g.rgb, g.a);
#else
    o = vec4(1.0-exp(-g.rgb), g.a);
#endif
    return;
  }
${dyed ? "  vec3 mask = texture(uMask, uv).rgb;\n  vec3 mask2 = texture(uMask2, uv).rgb;\n  float glowWhere = uGlowRegion < 0.0 ? 1.0 : uGlowRegion < 2.5 ? mask[int(uGlowRegion)] : mask2[int(uGlowRegion) - 3];\n  float glassWhere = uGlassRegion < 0.0 ? 0.0 : uGlassRegion < 2.5 ? mask[int(uGlassRegion)] : mask2[int(uGlassRegion) - 3];\n" : "  float glowWhere = 1.0, glassWhere = 0.0;\n"}  vec3 mro = texture(uMro, uv).rgb;
  vec2 bump = texture(uNormal, uv).${format === "astc" ? "ra" : "rg"};
${drops ? GLASS_COVER + "  if (cover == 0.0) discard;\n" : "  float cover = 1.0, reflected = -1.0;\n"}
  // The colour first, so the masks are let go before the shadow's loop: held past it they spilled on the Intel GPU.
  vec3 albedo = ${layered ? `wounded(${albedo}, mro)` : albedo};
  if (dropAlloy) albedo *= dropMetal(floor(vUv.y));
  vec3 n = bumped(bump);
  vec3 face = normalize(gl_FrontFacing || uSpray > 0.0 ? vNormal : -vNormal);
  float shade = sunShadow(vRel, sunward(face, uSheet));
  float over = overGround(vRel);
  float open = skyOpen(vRel, face, over, uSkin > 0.5 ? 0.0 : 1.0) * contact(vRel, face, uSkin > 0.5 ? 0.0 : 1.0) * roofOpen(vRel, face, over);
  roofBounce(vRel, face, over);
  // A built piece is darker by its stage (piece-fit.ts), as it is drawn flat.
  float pieceWear = max(-vWheel.w, 0.0);
  albedo *= 1.0 - ${WEAR_SHADE} * pieceWear;
#ifdef PIECE_SPALL
  // Past worn it is lost to its core in patches, by the mask a city piece is (world-surfaces.ts spalled).
  if (pieceWear > 1.5) {
    vec2 lost = spalled(vRel + uWorldEye, face, int(pieceWear + 0.5));
    if (lost.x > 0.5) {
      albedo = SPALL_COLOUR;
      mro = vec3(1.0, 1.0, 0.0);
      n = face;
    }
    albedo *= 1.0 - PIECE_SPALL_RIM * lost.y;
  }
#endif
  // The fractional quarter of the material code carries the static vehicle's weather exposure.
  float age = fract(uStreetMaterial)*4.0;
  bool burntSheet = int(uStreetMaterial) == ${BURNT_SHEET};
  if (age > 0.0) weatherVehicle(albedo,mro,vWheelPoint,vFinishSeed,age,burntSheet);
#ifdef BENT_WEAR
  if (uSkin < -2.5 && fFacade.w < 7.5) bentWear(albedo, mro, vWheelPoint, face.y, vFinishSeed, vWheel.xyz, abs(acrossX.x)+abs(acrossY.x));
#endif
  float coat = 0.0, chrome = 0.0;
  // How much of the sky a wheeled body's own arches, floor and tyres leave it (vehicle-shade.ts).
  float own = 1.0;

  float footprint = max(length(uvX),length(uvY));
  if (vWheel.w > 0.5) {
    float near = (1.0-smoothstep(8.0,24.0,length(vRel)))${layered ? "*(1.0-smoothstep(0.15,0.85,uLevel))" : ""};
    float radial = length(vWheelPoint.yz);
    float outboard = vWheelPoint.x*(vWheel.w < 1.5 ? -1.0 : 1.0);
    float width = max(length(acrossX),length(acrossY));
    float rubber = rubberShare(mro,radial);
    // A bake of the tyre in place would turn with it: on rubber the shade under the arch is worked out instead.
    own = tyreOpen(vWheel.y,outboard,rubber);
    mro.r = mix(mro.r,1.0,rubber);
    rubber *= near;
    chrome = wheelFinish(albedo,mro,${dyed ? "mask.b" : "0.0"},rubber,near,vWheelPoint,vFinishSeed,width,outboard);
    if (rubber > 0.0 && width < 0.023) {
      // The mould's ribs and grooves in the normal. The wheel-local point runs evenly across a triangle, so its change
      // to the next pixel turns the relief's slope there into the world's, along the face.
      vec3 slope = tireRelief(vWheelPoint,width), m = cross(relX,relY);
      float metres = length(relX)/max(length(acrossX),0.000001);
      n = normalize(n-rubber*metres*(dot(slope,acrossX)*cross(relY,m)+dot(slope,acrossY)*cross(m,relX))/max(dot(m,m),1e-20));
    }
    if (chrome > 0.0) {
      // A gently crowned face turns a flat spoke through a range of real reflection directions.
      vec3 crown = 0.88*(vWheel.xyz - n*dot(vWheel.xyz,n));
      // The compact's five flat castings are 44 mm wide on a 300 mm wheel.
      // Curve the specular normal across each face between the authored bevels.
      float r = radial;
      if (mod(uOptics, 2.0) > 0.5 && r > 0.18 && r < 0.64) {
        float phase = 5.0*atan(vWheelPoint.z,vWheelPoint.y);
        float across = clamp(sin(phase)*r/0.3667,-1.0,1.0);
        float ends = smoothstep(0.18,0.25,r)*(1.0-smoothstep(0.57,0.64,r));
        crown += cross(n,vWheel.xyz)*(0.70*sign(vWheelPoint.x)*across*ends/r);
      }
      n = normalize(n + chrome*crown);
    }
  } else if (uWheelBones != 0u && uSkin > 0.5 && uSkin < 1.5) own = bodyOpen(vWheelPoint,gl_FrontFacing ? vWheel.xyz : -vWheel.xyz,-face.y);
  // Where the art has its occlusion baked in, the darker of the two.
  mro.r = min(mro.r,own);
  bool lens = int(uStreetMaterial) == ${LENS};
  bool armor = int(uStreetMaterial) == ${ENAMEL_ARMOR};
  // An instrument's glaze, enamel and glass wear the same clear coat, and its metal the same sky, but keep their own colour.
  bool instrument = int(uStreetMaterial) == ${INSTRUMENT};
  bool machined = dropAlloy || int(uStreetMaterial) == ${MACHINED};
  bool glazed = instrument || machined;
  // An eye wears a wet coat over the geometry's smooth face; skin is skin where its first region is (scattered).
  bool eye = int(uStreetMaterial) == ${EYE};
  float skin = 0.0;
  if (int(uStreetMaterial) == ${SKIN}) {
    // The pixel's width in metres across the view, as skinNear takes it.
    float near = skinNear(viewStep * length(vRel), uThreshold);
    skin = ${dyed ? "mask.r" : "1.0"} * near;
    mro.rg = mix(vec2(1.0), mro.rg, near);
  }
  // A crystal pane is smooth and not metal whatever its packed map says.
  mro = mix(mro, vec3(mro.r, ${f(GLASS_ROUGH)}, 0.0), glassWhere);
  float polished = max(glassWhere, lens || eye ? 1.0 : armor || glazed ? polishMask(mro.g) : 0.0);
  float specularLayer = 0.0;
  float coatA2 = 0.00104976; // 0.18 perceptual roughness, to the fourth power for GGX.
  if (armor || lens || glazed || eye) {
    coatA2 += min(0.024,0.16*normalSpread);
  }
  vec3 coatNormal = n;
  if (polished > 0.0) {
    float metal = smoothstep(0.45,0.86,mro.b);
    specularLayer = polished*(1.0-metal);
    // The clear outer varnish bridges fine engravings in the substrate.
    vec3 shell = normalize(gl_FrontFacing ? vNormal : -vNormal);
    coatNormal = normalize(mix(n,shell,lens ? 0.0 : eye ? 1.0 : 0.72*specularLayer));
    if (eye) mro.g = max(mro.g,${f(EYE_UNDER)});
    if (armor) {
      albedo = mix(albedo*(1.0-0.12*specularLayer),mix(albedo,vec3(0.85,0.89,0.94),0.77),polished*metal);
      mro.g = mix(mro.g,glossRoughness(max(0.095,mro.g*0.58),1.0),polished*metal);
    }
    if (instrument) mro.g = mix(mro.g,glossRoughness(max(0.095,mro.g*0.7),1.0),polished*metal);
    if (machined) mro.g = max(mro.g,${f(MACHINED_SATIN)}*metal);
  }
  vec3 ray = reflect(-v,coatNormal), mirror = skyFrom(ray);
  // A body's mirror turns to the sky's light that way as it roughens and below the horizon (BODY_ROUGH).
  if (uSkin > 2.5) mirror = mix(mirror, skyLight(ray), bodyBlur(mro.g, ray.y));
  float edge = 1.0-clamp(dot(coatNormal,v),0.0,1.0);
  // Its own display overhead shows in it, in the site's colour.
  if (instrument) mirror += eyeGlint(vRel,ray);
  if (int(uStreetMaterial) == ${CHITIN}) {
    float shell = smoothstep(0.16,0.29,mro.b);
    vec3 wave = cos(vec3(3.9*edge + 3.2*(mro.b-0.31)) - vec3(4.1,0.52,2.25));
    albedo *= 1.0 + shell*(0.32*wave - 0.035);
    mirror *= 1.0 + shell*0.72*wave;
    coat = shell*(0.095+0.32*edge*edge);
  } else if (polished > 0.0) {
    float coatRough = glossRoughness(lens ? 0.12 : mix(mro.g,0.20,specularLayer),1.0);
    vec3 banded = polishedSky(mirror,ray,coatRough);
    // Machined metal mirrors the sky as it is, without the lacquer's bright horizon.
    if (machined) banded = mix(banded,mirror,smoothstep(0.45,0.86,mro.b));
    mirror = streetMirror(banded,ray,vRel,coatRough,polished);
    if (lens) {
      cover = mix(${f(visor.cover)},${f(visor.edgeCover)},edge*edge);
      coat = mix(${f(visor.coat)},${f(visor.edgeCoat)},edge*edge);
      // A blue optical coating transmits the dark liner through the middle and silvers at its edge.
      mirror *= mix(vec3(0.21,0.70,1.30),vec3(0.85,0.94,1.08),edge*edge);
    } else {
      mirror = mix(mirror,vec3(dot(mirror,vec3(0.2126,0.7152,0.0722))),0.18*specularLayer);
      // An instrument's glaze is a thinner coat than the suit's lacquer: its colour holds face on, and it mirrors at a glance.
      coat = specularLayer*(eye ? ${f(EYE_COAT)}+${f(EYE_RIM)}*edge*edge*edge : glazed ? 0.055+0.45*edge*edge*edge : 0.16+0.51*edge*edge);
    }
  } else if (!armor && !glazed && int(uStreetMaterial) != ${SKIN} && uStreetMaterial > 0.5) {
    float paint = ${dyed ? "(uStreetMaterial < 1.5 || burntSheet) ? mask.r * clamp((0.72-mro.g)*3.5,0.0,1.0) : 0.0" : "0.0"};
    float receives = max(paint,max(clamp(mro.b*1.5,0.0,1.0)*clamp((0.85-mro.g)*3.0,0.0,1.0),clamp((0.34-mro.g)*5.0,0.0,1.0)));
    if (receives > 0.0) {
      float wear = coatWear(vUv,vFinishSeed,footprint);
      mro.g = clamp(mro.g+wear*receives*(1.0-0.96*chrome)-0.19*paint,0.07,1.0);
      mro.g = glossRoughness(mro.g,receives);
      mirror = streetMirror(mirror,ray,vRel,mro.g,receives);
      coat = (1.0+0.5*fStreetLook.x)*paint*(0.045+0.22*pow(1.0-clamp(dot(n,v),0.0,1.0),5.0))*(1.0-mro.g);
    }
  }
  // Water filters the reflected environment along the path from the surface to the armor.
  if (machined && fShore.x != 0.0 && vRel.y < -fHaze.z) {
    float path = -(vRel.y + fHaze.z) / max(0.3, ray.y);
    mirror *= exp(-vec3(${WATER_ABSORPTION.map(f).join(",")}) * path);
  }
  // Let a dark reflected object interrupt the horizon highlight as it crosses a polished face.
  if (chrome > 0.0) {
    vec3 fill = mix(fSkyAbove.rgb,vec3(dot(fSkyAbove.rgb,vec3(0.2126,0.7152,0.0722))),0.45);
    float incident = dot(mirror,vec3(0.2126,0.7152,0.0722));
    float skyEnergy = dot(fill,vec3(0.2126,0.7152,0.0722));
    float visibility = incident/(incident+0.26*skyEnergy+0.00001);
    // A passing coloured panel also colours its highlight. Normalizing by luminance preserves the exposure.
    float neutral = 0.06*skyEnergy+0.00001;
    fill *= mix(vec3(1.0),(mirror+neutral)/(incident+neutral),0.65);
    mirror *= 1.0+0.85*chrome*visibility;
    mirror += chrome*fill*(0.12+1.15*exp2(-9.0*abs(ray.y-0.12)))*(0.40+2.20*visibility);
  }
  gF0 = mix(${f(DIELECTRIC)}, ${f(SKIN_F0)}, skin);
  vec3 radiance = lit(albedo, mro * vec3(open, 1.0, 1.0), n, v, mirror, shade);
  radiance *= 1.0 - ${f(GLASS_CLEAR)} * glassWhere;
  if (skin > 0.0) radiance += scattered(albedo, mro.b, n, skin, shade);
${hair ? `  radiance += fSunColor.rgb * (keyShade(shade).x * hairBand(n, v)) * (${f(1 - HAIR_SHINE.tint)} + ${f(HAIR_SHINE.tint)} * albedo);
` : ""}
  radiance = mix(radiance,mirror*open*own,coat);
  if (specularLayer > 0.0) {
    radiance += specularLayer*keyShade(shade).x*direct(fSun.xyz,fSunColor.rgb,vec3(0.065),1.0,coatA2,coatNormal,v,max(0.001,1.0-edge));
  }
  // A pane's half shows the glass as lit, and the mirror by what the glass sends back over the half it covers.
  if (reflected >= 0.0) radiance = mix(radiance,mirror*open,min(1.0,2.0*reflected));
  // A working lamp's lens gives up its glow far off (glowAt), where its glow card shows it.
  float glow = uEmissive >= 0.0 ? uEmissive : -uEmissive * (1.0 - smoothstep(${f(LENS_FROM)}, ${f(LENS_TO)}, length(vRel)));
  vec3 glowLight = albedo * glow * (glowWhere + glassWhere * ${f(GLASS_GLOW)} * mix(1.0, ${f(GLASS_EDGE)}, edge));
  glowLight *= min(1.0, uGlowCap / max(glow, 1e-9));
  o = vec4(shown(shimmer(radiance + through(albedo, mro, n, uSheet, shade) + glowLight, n, v, vRel, max(fSunColor.w, 1e-6)), vRel), cover);
${drops ? TRANSFER_RIM : ""}}`;
}

const DYED = `vec3 dyed(vec3 base, vec3 mask, vec3 mask2) {
  return base * uTint * (1.0 - dot(mask + mask2, vec3(1.0)) + vDye * mask + vDye2 * mask2);
}
`;

/** `wounded` as GLSL, reading the layer on its unit at the draw's level, held back as the draw's wear story says. */
const WOUNDED = `vec3 wounded(vec3 albedo, inout vec3 mro) {
  vec4 layer = texture(uLayer, vUv);
  float shows = clamp((uLevel - 1.0 + wearAlpha(layer.a, wearLate(), ${f(LAYER_STAGES)})) * ${f(LAYER_EDGE)}, 0.0, 1.0);
  float decay = clamp(uLevel * 2.0 - 1.0, 0.0, 1.0);
  albedo = mix(albedo, layer.rgb, shows);
  float grey = dot(albedo, vec3(${LUMA.map(f).join(", ")}));
  albedo = mix(albedo, grey * vec3(${DULL_TINT.map(f).join(", ")}), decay * ${f(DULL)}) * (1.0 - decay * ${f(DARKEN)});
  mro.g = mix(mro.g, ${f(WET)}, shows * (1.0 - decay));
  return albedo;
}
`;
