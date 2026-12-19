import { contactAt } from "../../client/core/render/contact.ts";
import { deflectTire, tireShadow } from "../../client/core/render/tire-contact.ts";
// Software rasterizer that executes a frame packet on the CPU, so rendering can be looked at and tested without a browser.
// It reads the same packet, pack bytes and shading constants as the WebGL2 shell, and records what is under every pixel.

import { paneOptics } from "../../client/core/render/windscreens.ts";
import { glassAt, glassCovers, glassReflected, opticsGlass } from "../../client/core/render/vehicle-glass.ts";
import { CHANNEL, CHITIN, DROP_ALLOY, DROP_GLOW, DROP_LIGHT, ENAMEL_ARMOR, EXHAUST, EYE, HAIR, INSTRUMENT, LENS, MACHINED, SKIN } from "../../content/street-finishes.ts";
import { dropGlass, dropGlow, dropLight, dropMetal, flatVault } from "../../client/core/render/supply-light.ts";
import { dropStreaks } from "../../client/core/render/supply-sky.ts";
import { exhaustLight, polishedSky, polishMask, submergedMirror } from "../../client/core/render/suit-finish.ts";
import { visor, weatherVehicle, BURNT_SHEET, PAINT, coatWear, glossRoughness, wheelFinish, rubberShare, tireRelief, finishSeed, fixtureFace, receiver, streetMirror, worldReceiver } from "../../client/core/render/street-finish.ts";
import { bodyOpen, tyreOpen } from "../../client/core/render/vehicle-shade.ts";
import type { RoadSectors } from "../../shared/world/roadframe.ts";
import { rockGrainKind } from "../../content/rock-grain.ts";
import { RockPaint } from "../../client/core/render/rock-grain.ts";
import { drawProgram, PROGRAM } from "../../client/core/render/programs.ts";
import { rockLook, rockGrain, type RockLook } from "./rock-grain.ts";
import { decodeTexture, sample, type Texture } from "../../client/core/render/cpu-texture.ts";
import { DRY_ASPHALT, MASK_LAYER, MASK_MATERIALS, SURFACE_NAMES, surfaceIndex, surfaceMaterial } from "../../content/surfaces.ts";
import { FACADE_COLOURS, FACADE_TIERS, KIND, ROOM_OPEN_LEAST, ROOM_OUT, facadeFarColour, facadeKind, facadeMarks, facadeOut, facadeSurface, type FacadeSample, type FacadeTier } from "../../client/core/render/facade.ts";
import { TEK_WALL } from "../../content/building/tek-wall.ts";
import { rippleOf } from "../../client/core/render/tek-ripple.ts";
import { TEK_INLAY_COLOUR, TEK_RAIL_COLOUR } from "../../content/building/tek-wall.ts";
import { tekCasting, tekGlass, tekDeckLight, tekInlayLight } from "../../client/core/render/tek-inlay.ts";
import { tekFinishNormal, tekFrameSurface, tekIndicator, tekPlateSurface, tekRailLight } from "../../client/core/render/tek-frame.ts";
import { tekPhaseColour, tekPhaseRim, tekSpanLight } from "../../client/core/render/tek-phase.ts";
import { TEK_WALL_INSTANCE } from "../../client/core/render/tek-wall-view.ts";
import { FIELD_PHASE, TEK_FIELD, tekFieldLight } from "../../client/core/render/tek-field.ts";
import { texgenSide } from "../../client/core/texgen/layers.ts";
import { weatherTwin } from "../../client/core/texgen/weather.ts";
import { TWIN_SLOTS, madeTwin } from "../../client/core/texgen/materials.ts";
import { fieldConductor, fieldRelief, MADE_MARK, PIECE_ALLOY, PIECE_FIXED, PIECE_OWN, PIECE_PLAIN, PIECE_SEED, ownFace, pieceSeed, type PiecePixel, SPALL_LINEAR, SPALL_PALETTE, SPALL_RIM, SPALL_SURFACE, spalled, coatLost, GROUND_BAND, GROUND_SCALE, GROUND_WALK, ROAD_FRAME, alongOf, edgeOf, edged, groundCover, groundMeet, groundWander, higher, roadFrameAt, roadWorn, streetCover, walkMeet, walkWorn, staticPlace, weathered, worldSharp, worldSurface, type WorldSample } from "../../client/core/render/world-surfaces.ts";
import { STREET_CHUNKS, StreetPlanes } from "../../client/core/render/streets.ts";
import { PAVED_VERGE, kerbOf, type StreetSectors } from "../../shared/world/streets.ts";
import { FAR_BUFFER, FAR_SLOTS, fadeKeeps } from "../../client/core/render/far.ts";
import { CITY_BUFFER } from "../../client/core/render/farcity.ts";
import { LANDMARK_BUFFER } from "../../client/core/render/farlandmarks.ts";
import { nearKeeps, swapKeeps } from "../../client/core/render/hand.ts";
import { COARSE, groundNormal, groundSize, tilePicture, type GroundPicture } from "../../client/core/render/terrain.ts";
import { orbLight, orbShown } from "../../client/core/render/orb.ts";
import { CHANNEL_DIM, CHANNEL_STRIP, EYE_FLOATS, EYE_SLOTS, STORM_DEPTH, eyeEnergy, eyeGlint, eyeRadiance, type StormLit } from "../../client/core/render/tide-eye.ts";
import { cloudLights, cloudLit } from "../../client/core/render/atmosphere.ts";

const eyeBehind = [0, 0, 0], energy = [0, 0, 0];
import { OPEN_BYTES, overGround, skyOpen } from "../../client/core/render/skyopen.ts";
import { roofBounce, roofOpen } from "../../client/core/render/roof.ts";
import { lampSees, lensOfWord, poolShade } from "../../client/core/render/lamp.ts";
import { orbMirror, orbSees, orbShade } from "../../client/core/render/orb-light.ts";
import { ROAD_WHITE, roadLight } from "../../client/core/render/road-beams.ts";
import { SMOKE_FIRE, fireCast, fireSees } from "../../client/core/render/fire-lights.ts";
import { MOST_LOD, SHEET_SINK, WATER_THIN, beaconLight, detailKeeps, lampOf, poolOf, rotorOf, scorchOf, shapeOf, smokeBillows, smokeOf, wakeFoam, waterScatter, waterSheet, waterSpray, wireOf } from "../../client/core/render/detailtext.ts";
import { drawFire, type FireLook, type FireTarget } from "./fire.ts";
import { drawField } from "./field.ts";
import { MiragePicture } from "./mirage.ts";
import { MIRAGE_AT, STEP_NEAR, STEP_NEAR_SEE } from "../../client/core/render/packet.ts";
import { fieldSees } from "../../client/core/render/field-line.ts";
import { drawSplash } from "./splash.ts";
import { FACE_PLAIN, FACE_WEARS, PIECE_MADE_AT, PIECE_MADE_BITS, PIECE_STAGE, PIECE_STATE_AT, PieceFit } from "../../client/core/render/piece-fit.ts";
import { WEAR_OVER_MADE, WEAR_STAGE, pieceMade, pieceShown, pieceWear, wearShade } from "../../client/core/render/pieces.ts";
import { FAR_LOOK_AT, FAR_LOOK_NONE, MADE_AT, DROPS_AT, DROP_STREAKS, ATLAS_REGION, ATLAS_WIDTH, BEND_BUFFERS, BONE_FLOATS, DRAW_BENT, DRAW_HEAT_SHIFT, GLASS_AT, DETAIL, DETAIL_FLOATS, DETAIL_SWEEP, DETAIL_BEACON, DETAIL_TEK, DETAIL_MATRIX, DETAIL_DIGITS, DETAIL_GLOW, DETAIL_SCORCH, DETAIL_SHEET, DETAIL_SMOKE, DETAIL_SPRAY, GLOW_STEPS, SMOKE_STEPS, DRAW_FIELD, DRAW_FIRE, DRAW_SPLASH, DETAIL_GLASS, DETAIL_TIRE, DETAIL_LAMP, DETAIL_LIT, DETAIL_POOL, DETAIL_PUFF, DETAIL_ROTOR, DETAIL_WAKE, DETAIL_WIRE, DRAW_ORB, DRAW_SCREENS, DRAW_BLEND, DRAW_CUTOUT, DRAW_DETAILS, DRAW_EMISSIVE, DRAW_SKYLINE, SKYLINE_MAX_FOG, DRAW_ONE_BONE, DRAW_PIECE, DRAW_PLAIN, DRAW_PRINTED, DRAW_PULLED, DRAW_RANGED, DRAW_SIZED, DRAW_SKINNED, DRAW_TEXTURED, DRAW_TWO_SIDED, FRAME, FramePacket, SIZE_REGION, SOURCE_WINDOW, STEP_BODY, STEP_FAR, STEP_FAR_SEE, TILE_CASTS, TILE_QUADS, TRANSIENT_BUFFER, DRY_AT, DRY_LANES, DRAW_WATER, WORLD_LAYERS, quadIndices, stepOf, type TextureUpload, SHORE_AT, DETAIL_SHADED_POOL, MAX_CONTACTS } from "../../client/core/render/packet.ts";
import { HALF_HEIGHT, OUTLINE_RGB, digitsOf, halfWidth } from "../../client/core/render/digits.ts";
import { WET_DARK, WET_ROUGH, shoreWet } from "../../client/core/render/bank.ts";
import { AMBIENT, CHECK_COARSE, CHECK_COARSE_FADE, CHECK_COARSE_SIZE, CHECK_FINE, CHECK_FINE_FADE, CHECK_INSET, DIFFUSE, WATER_ALPHA } from "../../client/core/render/shading.ts";
import { domeLight, theSky, trueSun } from "../../client/core/render/sky.ts";
import { wearLate } from "../../client/core/render/wear.ts";
import { FELL_PALE } from "../../client/core/render/fell-cut.ts";
import { FACE_MRO, FELL_IN, FELL_LOW, FELL_STEEP, fellAsh, fellGrain, fellHeat } from "../../client/core/render/fell-face.ts";
import { Felling } from "./felling.ts";
import { printPicture, printedOver, type PrintPicture } from "../../client/core/render/print-term.ts";
import { PRINT_REGION } from "../../client/core/render/prints.ts";
import { heatOfShown, LAYER_LEVELS, NEUTRAL, bodyMirror, bounce, bumped, direct, dyed, glowAt, glowShare, glowCap, capGlow, GLASS_CLEAR, GLASS_EDGE, GLASS_GLOW, GLASS_ROUGH, MACHINED_SATIN, chitinFilm, hairBand, hairShine, lampsOn, materialEmission, lit, moonCasts, normalUnder, regionDyes, scattered, skinNear, DIELECTRIC, EYE_COAT, EYE_RIM, EYE_UNDER, SKIN_F0, shown, skinMode, skyFrom, skyLight, skyOn, srgbToLinear, through, wounded } from "../../client/core/render/surface.ts";
import type { AssetUpload } from "../../client/core/assets/residency.ts";
import type { Manifest } from "../../shared/pack/manifest.ts";
import { finishTable, type FinishTable } from "../../shared/pack/finish.ts";
import { CELL, CELL_INDEX, CELL_GB, CELL_RA, mipOffset } from "../../shared/pack/details.ts";
import { INSTANCE_BYTES, MATERIAL_SPRAY, VERTEX_BYTES, detailsAtlas, lodSkin, lodSurface, lodVertices, readIndices, type Pack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { MAP_ROLES, TEXTURE_ROLES, pictureBytes, type TextureRole } from "../../shared/pack/texture.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import { SIZE_UNITS } from "../../shared/world/nodes.ts";
import { decodeSkin, decodeSurface } from "../pack/surface.ts";
import { DRY_SHOWN, dryHeld, dryHolds, drySkyFog } from "../../client/core/render/dry-path.ts";
import { bendVertex, unpackBend, type Bend } from "../../shared/world/bends.ts";
import { STRIP_METRES, bentWear } from "../../client/core/render/bend.ts";
import { digitAt, digitShown } from "../../client/core/render/digitize.ts";

export const PICK_SKY = 0;
export const PICK_TERRAIN = 1;
export const PICK_STRUCTURE = 2;
export const PICK_ENTITY = 3;
/** A draw that fades out with distance (far.ts). Its pick id is its slot. */
export const PICK_FAR = 4;
/** The face of a cut tree (fell-cut.ts): its pick id is its tree's, as its bark's is. */
export const PICK_CUT = 5;

interface DecodedLod {
  positions: Float32Array;
  colors: Uint8Array;
  bones: Uint8Array;
  indices: Uint32Array;
  /** Read from the pack, where the level is drawn with materials. A manifest's rasterizer has it from an upload of its own. */
  surface?: DecodedSurface;
  /** A near chunk's mesh's word a vertex, its face's piece and holder (AssetUpload `piece`, render/pieces.ts). */
  piece?: Uint32Array;
}

/** What a level drawn with materials has for each vertex besides, and on a body the skin entries. */
interface DecodedSurface {
  uvs: Float32Array;
  normals: Float32Array;
  tangents: Float32Array;
  skin?: { joints: Uint8Array; weights: Float32Array };
}

/** `range` is what the mesh's stored texture coordinates span, where it says (PackMesh.uv). */
function surfaceOf(entries: Uint8Array, skin: Uint8Array | null, range: readonly number[] | undefined): DecodedSurface {
  return skin && skin.length > 0 ? { ...decodeSurface(entries, range), skin: decodeSkin(skin) } : decodeSurface(entries, range);
}

/**
 * What a textured draw reads besides its vertices' places: its material's maps in the order of MAP_ROLES, what its
 * flags say, and its layer with the level it is drawn at, 0 for none.
 */
interface Surfaced {
  rock?: RockLook;
  /** A built piece's damage stage (piece-fit.ts), 0 for any other draw. */
  pieceWear: number;
  label: number;
  seed: number;
  wheelBones: number;
  /** Whether it is a body on four-bone skin, whose mirror `bodyMirror` turns. */
  body: boolean;
  spokeCrown: boolean;
  /** The material's glass set (vehicle-glass.ts), 0 for none. */
  glass: number;
  weather: number;
  firstBone: number;
  positions: Float32Array;
  rest?: number[];
  maps: Texture[];
  layer: Texture | null;
  level: number;
  /** The wear story its layer is drawn with (wear.ts), and where its vertices lie in its mesh's bounds, -1 to 1: null for none. */
  wear: number;
  box: Float32Array | null;
  tint: readonly number[];
  /** 0 for a draw that is not cut out. */
  cutoff: number;
  /** The material's sheet (shared/pack/finish.ts), 0 for none. */
  sheet: number;
  /** Whether the material has masks, and is drawn dyed: skin without them is skin all over, as SURFACE's undyed text has it. */
  masked: boolean;
  emissive: number;
  /** The region its glow is held to, -1 for all of it (PackMaterial `glowRegion`); -1 where it is not drawn dyed. */
  glowRegion: number;
  /** The region that is a crystal pane (PackMaterial `glassRegion`), -1 for none or where it is not drawn dyed. */
  glassRegion: number;
  /** The most light its glow adds, before exposure (surface.ts glowCap). */
  glowCap: number;
  twoSided: boolean;
  spray: boolean;
  uvs: Float32Array;
  tangents: Float32Array;
  /** Its vertices' rest normals, and its mesh's box, for a wheeled body's shade on itself (vehicle-shade.ts). */
  normals: Float32Array;
  center: readonly number[];
  half: readonly number[];
  /** A bent piece's bend, and its vertices' place along its kerb line, across and up (bend.ts gBent); null for any other. */
  bend: Bend | null;
  bent: Float32Array | null;
  /** The layer of the prints' array its instance's print is in, -1 for none, and the material's grey (print-term.ts). */
  print: number;
  grey: number;
}

/** What a draw reads where its material has no texture: one pixel of NEUTRAL. */
const NEUTRALS = MAP_ROLES.map((role) => decodeTexture(role, [NEUTRAL[role].slice(0, role === "normal" ? 2 : 4)]));

const beside = new Float64Array(4);

/**
 * The share of a pixel of a cut-out draw that alpha to coverage covers, as SURFACE's fragment works it out: from the
 * base colour's `alpha` there and how much it changes to the next pixel right, (ux, vx) on in the texture, and down,
 * (uy, vy) on.
 */
function covered(t: Texture, alpha: number, cutoff: number, u: number, v: number, ux: number, vx: number, uy: number, vy: number, spread: number): number {
  sample(t, u + ux, v + vx, spread, beside);
  let change = Math.abs(beside[3]! - alpha);
  sample(t, u + uy, v + vy, spread, beside);
  change += Math.abs(beside[3]! - alpha);
  return Math.min(Math.max((alpha - cutoff) / Math.max(change, 0.0001) + 0.5, 0), 1);
}

/** Puts a direction through the rotation in a bone's rows and gives it length 1. */
function turned(m: Float64Array, from: Float32Array, at: number, out: Float32Array, to: number): void {
  const x = from[at]!, y = from[at + 1]!, z = from[at + 2]!;
  const a = m[0]! * x + m[1]! * y + m[2]! * z, b = m[4]! * x + m[5]! * y + m[6]! * z, c = m[8]! * x + m[9]! * y + m[10]! * z;
  const l = Math.hypot(a, b, c) || 1;
  out[to] = a / l;
  out[to + 1] = b / l;
  out[to + 2] = c / l;
}

/** A normal through bone rows `m`, as SURFACE_VERTEX carries it (surface.ts normalUnder), made length 1. */
function turnedNormal(m: Float64Array, from: Float32Array, at: number, out: Float32Array, to: number): void {
  normalUnder(underBone, m, from[at]!, from[at + 1]!, from[at + 2]!);
  const l = Math.hypot(underBone[0]!, underBone[1]!, underBone[2]!) || 1;
  for (let c = 0; c < 3; c++) out[to + c] = underBone[c]! / l;
}
const underBone = new Float64Array(3);

/** Numbers a corner of a textured triangle carries to its pixels: position, texture coordinate, normal, tangent and the bitangent's side. */
/**
 * Into `m` the rows a vertex of a DRAW_ONE_BONE draw goes by: those of its bone `bone` of the pose at `stand`, then those of
 * the instance's first bone `place` (packet.ts DRAW_ONE_BONE).
 */
function standing(bones: Float32Array, stand: number, bone: number, place: number, m: Float64Array): void {
  const s = (stand + bone) * BONE_FLOATS, q = place * BONE_FLOATS;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      let v = c === 3 ? bones[q + r * 4 + 3]! : 0;
      for (let k = 0; k < 3; k++) v += bones[q + r * 4 + k]! * bones[s + k * 4 + c]!;
      m[r * 4 + c] = v;
    }
  }
}
const stood = new Float64Array(BONE_FLOATS);

// Position, texture coordinate, normal, tangent and its side, the wear box, the rest or wheel-local point, and a
// wheeled body's rest normal.
const CARRIED = 21;
/** A deferred pixel of the ground, which keeps the normal it is lit by. */
const DEFERRED_GROUND = 2048;
/** The bits from which a deferred pixel names its landmark's row of finishes (shared/pack/finish.ts), 0 for none. */
const DEFERRED_FINISH = 12;
// Scratch for one pixel of a textured draw: what is carried to it, sampled at it and worked out for it.
const carried = new Float64Array(CARRIED);
const carriedNormal = carried.subarray(5, 8);
const carriedTangent = carried.subarray(8, 12);
const texel = TEXTURE_ROLES.map(() => new Float64Array(4));
const albedo = new Float64Array(3);
const glowLight = new Float64Array(3);
const plainSky = new Float64Array(3);
const worldOrm = new Float64Array(3);
const normal = new Float64Array(3);
const relief = new Float64Array(3);
const eye = new Float64Array(3);
const light = new Float64Array(3);
const rgb = new Float64Array(3);
const reflected = new Float64Array(3);
const coatingNormal = new Float64Array(3);
const coatingF0 = [0.065, 0.065, 0.065];
const platinum = [0.85, 0.89, 0.94];
const lensTint = [0.21, 0.70, 1.30];
const lensRim = [0.85, 0.94, 1.08];
const mirrored = new Float64Array(3);
/** CITY_FRAGMENT's change to a wall's albedo, with the floor height a pixel spans. */
function floorBand(y: number, over: number, past: number, distance: number, span: number): number {
  if (over <= 6 || over >= 1e5) return 0;
  const floor = y / 3.6, width = Math.max(0.01, span / 3.6);
  const strength = smoothStep(6, 14, over) * smoothStep(0, 42, past) * (1 - smoothStep(0.28, 0.52, width)) * (1 - smoothStep(1150, 1700, distance));
  const pane = smoothStep(0.18 - width / 2, 0.18 + width / 2, Math.abs(floor - Math.floor(floor) - 0.5));
  return strength * (pane - 0.64) * 0.66;
}

function smoothStep(low: number, high: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

const TRANSFER_LIGHT = [0.5, 0.92, 0.96] as const;

function transferColor(value: number, channel: number, above: number): number {
  if (above >= 0.055) return value;
  return value + (TRANSFER_LIGHT[channel]! - value) * (1 - smoothStep(0, 0.055, above));
}

const smoothed = new Float64Array(3);
const albedo2 = new Float64Array(3);
const orm2 = new Float64Array(3);
const normal2 = new Float64Array(3);
const meet = new Float64Array(2);
const ownNow = new Float32Array(4);
/** What Rasterizer.facadeAt keeps of a pixel's face. */
const FACADE_FLOATS = 15;
/** facadeAt's kind for a pixel of the far program's, which draws a window as its bay's mean (facade.ts facadeFarVertex). */
const FACADE_FAR = -2;
const facadeNow = new Float32Array(FACADE_FLOATS);
const edgeNow = new Float32Array(4);
/** The frame's finishes' `early` as the rasterizer holds their maps (FramePacket `worldEarly`): 1 while only the base colours have come. */
let finishesEarly = 1;
/** The roads' frame of the ground drawn, which asphalt wears along (world-surfaces.ts roadFrameAt), and the frame at a point. */
let roadsOf: RoadSectors | null = null;
const roadAt = new Float64Array(ROAD_FRAME);
/** What a pixel was before the weathering or an edge, which come up with the packed maps: `risenTo` takes `risen` of what they made. */
const before = new Float64Array(9);
function risenFrom(albedo: ArrayLike<number>, orm: ArrayLike<number>, normal: ArrayLike<number>): void {
  for (let c = 0; c < 3; c++) {
    before[c] = albedo[c]!;
    before[c + 3] = orm[c]!;
    before[c + 6] = normal[c]!;
  }
}
function risenTo(albedo: Float64Array | number[], orm: Float64Array | number[], normal: Float64Array | number[] | null, risen: number): void {
  if (risen >= 1) return;
  for (let c = 0; c < 3; c++) {
    albedo[c] = before[c]! + (albedo[c]! - before[c]!) * risen;
    orm[c] = before[c + 3]! + (orm[c]! - before[c + 3]!) * risen;
    if (normal) normal[c] = before[c + 6]! + (normal[c]! - before[c + 6]!) * risen;
  }
  if (!normal) return;
  const l = Math.hypot(normal[0]!, normal[1]!, normal[2]!);
  for (let c = 0; c < 3; c++) normal[c] = normal[c]! / l;
}
/**
 * The ground's wear, asphalt's and sand's (world-surfaces.ts roadWorn) where `road` and a walk's (walkWorn) where
 * `walks`, as much of it as the packed maps have risen to (glsl.ts groundWorn).
 */
function wornGround(albedo: Float64Array, orm: Float64Array, normal: Float64Array, id: number, x: number, z: number, footprint: number, city: ArrayLike<number>, sample: WorldSample, road: boolean, walks: boolean, streets = false, along = false): void {
  risenFrom(albedo, orm, normal);
  if (road && roadsOf) roadFrameAt(roadsOf, x, z, roadAt);
  // Where the streets draw the ground's edges (STREETS_GLSL): the gutter along the kerb's line; and near a street (`along`
  // too) the walk's panels along it, a paved verge's in rows from the kerb.
  const lined = (streets || along) && streetsOf !== null && streetsOf.at(x, z, streetE, streetK);
  if (lined) {
    alongOf(streetK[2]!, streetAlong);
    streetPlace[0] = x * streetAlong[0]! + z * streetAlong[1]!;
    streetPlace[1] = streets && (streetK[0]! & 7) === PAVED_VERGE && streetE[0]! >= 0 && streetE[1]! < 0 ? streetE[0]! : streetE[1]!;
  }
  if (road) roadWorn(albedo, orm, id, x, z, footprint, sample, roadsOf ? roadAt : null, !lined || !streets ? -1 : kerbOf(streetK[0]!) !== 1 ? Math.max(-streetE[0]!, 0) : -2);
  if (walks) walkWorn(albedo, orm, normal, id, x, z, footprint, city, sample, lined ? streetPlace : null);
  risenTo(albedo, orm, normal, 1 - finishesEarly);
}
const wander = new Float64Array(2);
/** The streets round the camera as the card holds them (client/core/render/streets.ts), for the frame drawn, or null. */
let streetsOf: StreetPlanes | null = null;
const streetE = new Float64Array(3), streetK = new Uint8Array(4), streetOut = new Float64Array(5), streetAlong = new Float64Array(2), streetPlace = new Float64Array(2);
/** The camera's chunk and whether the frame draws the streets' edges at all (a tier that reads the finishes in full, and not "streets" off). */
let streetEye = [0, 0], streetsDrawn = false;

/**
 * The tint the lit tiers' ground takes at ground point (x, z) of a tile that reads picture `pic`, a pixel `footprint`
 * metres wide, as LIT_TERRAIN_FRAGMENT chooses it from the picture's own samples (world-surfaces.ts `groundCover`), and
 * into `out` the other finish's tint it meets there and how much of it is wanted (`groundMeet`).
 */
function groundPair(hf: Heightfield, pic: GroundPicture, x: number, z: number, footprint: number, desert: boolean, out: Float64Array, look = 0): number {
  const metres = hf.cell * pic.step, finish = (tint: number): number => surfaceIndex(tint, true, desert ? "las-vegas" : "default");
  // Near a street, on the window's tiles round the camera, its edges from its lines (STREETS_GLSL), the cover looked up
  // where the point is; a share of -1 - share says so to the shading (litFlat). Where one of the four samples is of a
  // finish no band draws over, the cover is the samples' own, looked up where the point is, and a share of -10 - share
  // says that a walk there lies along the street all the same.
  const near = streetsDrawn && streetsOf !== null && pic.step === 1 && Math.max(Math.abs(Math.floor(x / 64) - streetEye[0]!), Math.abs(Math.floor(z / 64) - streetEye[1]!)) <= STREET_CHUNKS / 2 - 1 && streetsOf.at(x, z, streetE, streetK);
  if (near) {
    const s = Math.min(Math.max(x / metres - pic.i, 0), pic.lastI), t = Math.min(Math.max(z / metres - pic.j, 0), pic.lastJ);
    const i = Math.min(Math.floor(s), pic.lastI - 1), j = Math.min(Math.floor(t), pic.lastJ - 1);
    const v = hf.tints(pic.i + i, pic.j + j, pic.i + i + 1, pic.j + j + 1), at = v.off + (pic.j + j) * v.stride + pic.i + i;
    const a = v.tint[at]!, b = v.tint[at + 1]!, c = v.tint[at + v.stride]!, d = v.tint[at + v.stride + 1]!;
    if (streetCover(a, b, c, d, s - i, t - j, streetE, streetK[0]!, footprint, finish, streetOut, x, z)) {
      out[0] = streetOut[3]!;
      out[1] = -1 - streetOut[4]!;
      return streetOut[1]!;
    }
    const cover = groundCover(a, b, c, d, s - i, t - j);
    groundMeet(cover, a, b, c, d, s - i, t - j, finish, out);
    out[1] = -10 - out[1]!;
    return cover;
  }
  groundWander(x, z, footprint, wander);
  // The far look wanders not at all, and the band toward it less (LIT_TERRAIN_FRAGMENT).
  wander[0]! *= look >= 1 ? 0 : 1 - look;
  wander[1]! *= look >= 1 ? 0 : 1 - look;
  const coverAt = (wx: number, wz: number): number => {
    const s = Math.min(Math.max((x + wx) / metres - pic.i / pic.step, 0), pic.lastI);
    const t = Math.min(Math.max((z + wz) / metres - pic.j / pic.step, 0), pic.lastJ);
    const i = Math.min(Math.floor(s), pic.lastI - 1), j = Math.min(Math.floor(t), pic.lastJ - 1);
    const si = pic.i + i * pic.step, sj = pic.j + j * pic.step;
    const v = hf.tints(si, sj, si + pic.step, sj + pic.step), at = v.off + sj * v.stride + si, down = pic.step * v.stride;
    const a = v.tint[at]!, b = v.tint[at + pic.step]!, c = v.tint[at + down]!, d = v.tint[at + down + pic.step]!;
    // A walk's edge is straight: where the sidewalk is one of the four, the cover is looked up where the point is.
    if ((wx !== 0 || wz !== 0) && [a, b, c, d].some((tint) => finish(tint) === GROUND_WALK)) return coverAt(0, 0);
    const cover = groundCover(a, b, c, d, s - i, t - j);
    groundMeet(cover, a, b, c, d, s - i, t - j, finish, out);
    return cover;
  };
  return coverAt(wander[0]!, wander[1]!);
}
/** How far into the band before the far range a point `dist` metres off is drawn in the far look, as WORLD_GLSL's lookShare. */
function lookShare(p: FramePacket, dist: number): number {
  return Math.min(1, Math.max(0, (dist - p.frame[FAR_LOOK_AT]!) * p.frame[FAR_LOOK_AT + 1]!));
}
const farAlbedo = new Float64Array(3), farOrm = new Float64Array(3), farNormal = new Float64Array(3);
/** In the band, `albedo`, `orm` and `normal` blended by `look` into the far look's (WORLD_GLSL groundLook and LIT's blend). */
function blendFar(albedoIn: Float64Array, ormIn: Float64Array, normalIn: Float64Array, look: number): void {
  for (let c = 0; c < 3; c++) {
    albedoIn[c] = albedoIn[c]! + (farAlbedo[c]! - albedoIn[c]!) * look;
    ormIn[c] = ormIn[c]! + (farOrm[c]! - ormIn[c]!) * look;
    normalIn[c] = normalIn[c]! + (farNormal[c]! - normalIn[c]!) * look;
  }
  const l = Math.hypot(normalIn[0]!, normalIn[1]!, normalIn[2]!);
  for (let c = 0; c < 3; c++) normalIn[c]! /= l;
}
/** A cover's finish and wear blended into the far look's means of it by `look`, as LIT_TERRAIN_FRAGMENT's groundLook. */
function groundLook(albedoIn: Float64Array, ormIn: Float64Array, normalIn: Float64Array, a0: Float64Array, index: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, footprint: number, p: FramePacket, sample: WorldSample, touch: boolean, smooth: Float64Array | null, eyeIn: Float64Array, look: number): void {
  farAlbedo.set(a0);
  farNormal[0] = smooth ? smooth[0]! : nx; farNormal[1] = smooth ? smooth[1]! : ny; farNormal[2] = smooth ? smooth[2]! : nz;
  worldSurface(farAlbedo, farOrm, farNormal, farAlbedo, index, x, y, z, nx, ny, nz, footprint, p.surfaceCity, sample, touch, smooth, p.tier.relief ? eyeIn : null, finishesEarly, 0, null, null, null, true);
  blendFar(albedoIn, ormIn, normalIn, look);
}
/** What LIT lights a flat draw as: no occlusion, fully rough, not metal. Its highlight mirrors nothing. */
const ROUGH = [1, 1, 0];
/** The shader dries asphalt and wets the shore even before the ground maps arrive. */
function groundFinish(p: FramePacket, orm: Float64Array, asphalt: number, index: number, ry: number, nx: number, ny: number, nz: number): void {
  const dry = asphalt * p.frame[FRAME.streetLook + 2]!;
  if (dry) {
    for (let c = 0; c < 3; c++) albedo[c]! *= 1 - dry * (1 - DRY_ASPHALT.albedo);
    orm[1]! += dry * DRY_ASPHALT.roughnessShare * Math.max(0, DRY_ASPHALT.roughnessFloor - orm[1]!);
  }
  const wet = p.frame[SHORE_AT]! > 0.5 ? shoreWet(ry + p.frame[FRAME.eyeHeight]!, Math.hypot(nx, nz) / Math.max(Math.abs(ny), 0.001), index) : 0;
  if (wet > 0) {
    for (let c = 0; c < 3; c++) albedo[c]! *= 1 - (1 - WET_DARK) * wet;
    orm[1]! *= 1 - (1 - WET_ROUGH) * wet;
  }
}

/** Occlusion, roughness and metalness with the sky's openness taken into the occlusion. */
const opened = new Float64Array(3);
const NOTHING = [0, 0, 0];

const pixelOfPiece: PiecePixel = { x: 0, y: 0, z: 0, c: 1, s: 0, bits: 0 };
/** A pixel's six floats of its piece (Raster.pieced) as worldSurface takes them. */
function piecePixel(f: ArrayLike<number>): PiecePixel {
  const o = pixelOfPiece;
  [o.x, o.y, o.z, o.c, o.s, o.bits] = [f[0]!, f[1]!, f[2]!, f[3]!, f[4]!, f[5]! & 65535];
  return o;
}
const pieceNow = new Float64Array(6), joinedPiece = new Float64Array(6);
const faceNow = [0, 0, 0];

/**
 * The share of the casting light an orb's own shadow leaves a camera-relative point, as the lit programs' sunShadow
 * takes it (orb-light.ts): the one shadow this renderer has, since it is worked out and not looked up in a map.
 */
const ballShade = (p: FramePacket, x: number, y: number, z: number): number => (p.lit && p.tier.shadows.size > 0 && p.tier.shadows.orb !== false ? orbShade(p.frame, x, y, z) : 1);

/**
 * A palette draw on a lit frame into `rgb`, with world-projected finishes and SURFACE lighting. (rx, ry, rz) is where it
 * is from the camera, and (nx, ny, nz) its face's normal. The ground is lit by its own normal, `smooth`, and where its
 * finish meets another, `other` is that one's tint and `share` how much of it is wanted (LIT_TERRAIN_FRAGMENT).
 * A landmark's draw names its row of `finish` (shared/pack/finish.ts): a colour it states is lit as that finish, as LIT_MESH_FRAGMENT has it.
 * `open` is the share of the sky's light the sky's openness leaves it (skyopen.ts), which its sheet's light from behind keeps.
 */
function litFlat(p: FramePacket, pal: Uint8Array, colorIndex: number, shade: number, rx: number, ry: number, rz: number, nx: number, ny: number, nz: number, sample: WorldSample | null = null, ground = false, footprint = 0, look?: (view: ArrayLike<number>, out: Float64Array | Float32Array | number[]) => void, smooth: Float64Array | null = null, finish?: FinishTable, row = 0, open = 1, other = -1, share = 0, weather: ArrayLike<number> | null = null, over = 0, edge: ArrayLike<number> | null = null, facade: ArrayLike<number> | null = null, facadeSample: FacadeSample | null = null, roomOpen: RoomOpen | null = null, fixture = 0, made = 0, input: ArrayLike<number> | null = null, seams = 0): void {
  const headlights = roadLight(p.frame, rx, ry, rz, nx, ny, nz);
  const dist = Math.sqrt(rx * rx + ry * ry + rz * rz), cast = ballShade(p, rx, ry, rz);
  // The far look past the band before the far range, blended into over it (WORLD_GLSL).
  const toFar = lookShare(p, dist), farLook = toFar >= 1;
  // A near chunk's piece's wear rides over its material (pieces.ts): it is darker by its stage, as PIECE_SHADE has it.
  const wear = made >> WEAR_OVER_MADE, dim = wearShade(wear);
  made &= (1 << WEAR_OVER_MADE) - 1;
  const localX = input?.[0] ?? 0;
  const joined = seams && made === TEK_FIELD && input && (input[5]! & (PIECE_OWN | PIECE_FIXED | PIECE_ALLOY)) === PIECE_OWN;
  if (joined) {
    const sign = Math.sign(Math.abs(input[3]!) > Math.abs(input[4]!) ? input[3]! : -input[4]!);
    const c = sign * input[3]!, s = sign * input[4]!, x = rx + p.camX, z = rz + p.camZ;
    joinedPiece[0] = c * x - s * z;
    joinedPiece[1] = ry + p.camY;
    joinedPiece[2] = s * x + c * z;
    joinedPiece[3] = c; joinedPiece[4] = s;
    joinedPiece[5] = (input[5]! & ~65535) | (input[5]! & ((1 << PIECE_SEED) - 1));
  }
  const piece = joined ? joinedPiece : input;
  for (let c = 0; c < 3; c++) albedo[c] = srgbToLinear((pal[colorIndex * 4 + c]! / 255) * dim);
  // Where no facade's part is drawn, a window is its bay's mean (facade.ts facadeFarVertex), and so in the far look.
  const bay = !ground && facade && (facade[0] === FACADE_FAR || toFar > 0) && FACADE_TIERS[p.tier.name] ? facadeFarColour(colorIndex) : null;
  for (let c = 0; c < 3; c++) farAlbedo[c] = bay ? srgbToLinear(bay[c]! * dim) : albedo[c]!;
  if (bay && (facade![0] === FACADE_FAR || farLook)) albedo.set(farAlbedo);
  normal[0] = smooth ? smooth[0]! : nx;
  normal[1] = smooth ? smooth[1]! : ny;
  normal[2] = smooth ? smooth[2]! : nz;
  eye[0] = -rx / dist;
  eye[1] = -ry / dist;
  eye[2] = -rz / dist;
  const own = ((2 * row - 1) * 256 + colorIndex) * 4;
  // A line's finish is lit as if it faced the eye, as LIT_MESH_FRAGMENT has it.
  if (finish && row > 0 && finish.pixels[own + 3]! > 0 && finish.pixels[own + 3]! < 255) normal.set(eye);
  if (finish && row > 0 && finish.pixels[own + 3]! > 0) {
    for (let c = 0; c < 3; c++) {
      albedo[c] = srgbToLinear(finish.pixels[own + c]! / 255);
      worldOrm[c] = finish.pixels[own + 1024 + c]! / 255;
    }
    const twice = 2 * (normal[0]! * eye[0]! + normal[1]! * eye[1]! + normal[2]! * eye[2]!);
    for (let c = 0; c < 3; c++) reflected[c] = twice * normal[c]! - eye[c]!;
    if (worldOrm[1]! < 1 && look) skyFrom(mirrored, p.frame, reflected, look);
    if (finish.pixels[own + 3] === 255 && !farLook) {
      const share = Math.max(0, Math.min(1, (0.85 - worldOrm[1]!) * 3)) * worldOrm[2]! * (1 - toFar);
      if (share) worldOrm[1] = glossRoughness(worldOrm[1]!, share, p.frame[FRAME.streetLook]!);
      streetMirror(mirrored,p,reflected,rx,ry,rz,worldOrm[1]!,share);
    }
    opened.set([worldOrm[0]! * open, worldOrm[1]!, worldOrm[2]!]);
    lit(light, albedo, opened, normal, eye, p.frame, worldOrm[1]! < 1 && look ? mirrored : NOTHING, cast, DIELECTRIC, headlights);
    through(light, albedo, worldOrm, normal, p.frame, finish.pixels[own + 1027]! / 255, cast);
  } else if (fixture && !farLook) {
    const twice = 2*(nx*eye[0]!+ny*eye[1]!+nz*eye[2]!);
    for (let c=0; c<3; c++) reflected[c] = twice*normal[c]!-eye[c]!;
    const originalRough = (fixture === 1 ? 0.37 : fixture === 2 ? 0.58 : 0.26) + 0.055*Math.sin((rx+p.camX)*3+(rz+p.camZ)*2+(ry+p.camY)*9);
    let share = 0.8;
    opened.set([open,originalRough,fixture === 2 ? 0.78 : 0]);
    if (fixture >= 4) {
      const tire = fixture === 5;
      opened[1] = fixture === 4 ? 0.14 : tire ? 0.95 : fixture === 6 ? 0.42 : 0.53;
      opened[2] = fixture === 4 ? 0.91 : tire ? 0 : fixture === 6 ? 0.72 : 0.08;
      const wx=rx+p.camX, wy=ry+p.camY, wz=rz+p.camZ;
      if (tire) for (let c=0;c<3;c++) albedo[c]! *= 0.31+0.044*Math.sin(3*wx+9*wy+2*wz);
      weatherVehicle(albedo,opened,wx,wy,wz,0,0.32);
      share = tire ? 0 : (1-opened[1]!)*(fixture === 7 ? 0.32 : 1);
    }
    share *= 1 - toFar;
    const rough = glossRoughness(opened[1]!, share, p.frame[FRAME.streetLook]!);
    if ((fixture === 3 || fixture === 4) && look) skyFrom(mirrored,p.frame,reflected,look);
    else skyLight(mirrored,p.frame,reflected);
    streetMirror(mirrored,p,reflected,rx,ry,rz,rough,share);
    opened[1] = rough;
    lit(light,albedo,opened,normal,eye,p.frame,mirrored,cast, DIELECTRIC, headlights);
  } else if (sample) {
    const city = p.surfaceCity[7] ? "las-vegas" : "default", touch = p.tier.finish === "light";
    // A piece's face that wears its material in a colour of the mesh's own takes the piece's finish (worldVertex).
    let index = surfaceIndex(piece && piece[5]! >= 65536 ? (piece[5]! >> 16) - 1 : colorIndex, ground, city);
    // In the band, the far look's own finish to blend into, as the far programs make it.
    const blend = !ground && toFar > 0 && !farLook;
    if (blend) {
      farNormal[0] = smooth ? smooth[0]! : nx; farNormal[1] = smooth ? smooth[1]! : ny; farNormal[2] = smooth ? smooth[2]! : nz;
      worldSurface(farAlbedo, farOrm, farNormal, farAlbedo, index, rx + p.camX, ry + p.camY, rz + p.camZ, nx, ny, nz, footprint, p.surfaceCity, sample, touch, smooth, p.tier.relief ? eye : null, finishesEarly, 0, null, null, null, true);
    }
    // Past worn, a wall is lost to its core in patches, where the program weathers, as LIT has it.
    let rim = 0;
    if (!farLook && (wear & WEAR_STAGE) >= 2 && !ground && !touch && weather && weather[3]! >= 0) {
      const lost = spalled(rx + p.camX, ry + p.camY, rz + p.camZ, nx, ny, nz, wear & WEAR_STAGE);
      rim = lost[1]!;
      if (lost[0]! > 0.5) {
        albedo.set(SPALL_LINEAR);
        index = SPALL_SURFACE;
        made = 0;
      }
    }
    let asphalt = ground && index === DRY_ASPHALT.surface ? 1 : 0;
    // A material made from a recipe is drawn where the tier makes its layers, on what weathers.
    const side = ground || touch || !weather || weather[3]! < 0 || made === 0 ? 0 : texgenSide(p.tier, p.tier.finishes);
    const a0 = ground ? Float64Array.from(albedo) : null;
    const h = worldSurface(albedo, worldOrm, normal, albedo, index, rx + p.camX, ry + p.camY, rz + p.camZ, nx, ny, nz, footprint, p.surfaceCity, sample, touch, smooth, p.tier.relief ? eye : null, finishesEarly, side > 0 ? made : 0, TWIN_SLOTS, side > 0 ? madeTwin(side) : null, side > 0 && piece && (piece[5]! & PIECE_OWN) !== 0 ? piecePixel(piece) : null, farLook);
    if (rim > 0) for (let c = 0; c < 3; c++) albedo[c]! *= 1 - SPALL_RIM * rim;
    // Asphalt's and sand's wear, as LIT_TERRAIN_FRAGMENT has it where the tier reads the finishes in full: it reads the
    // packed array's masks, so it comes up with them as the weathering does.
    const off = p.frame[FRAME.roadOff]! % 4, road = off % 2 < 0.5, walks = off < 1.5;
    // A street's bands meet on their lines (groundPair said so by a share from -1 down), and near a street a walk lies
    // along it (a share from -10 down) though its bands are not drawn there.
    const nearStreet = ground && share <= -9.5, lined = ground && !nearStreet && share < 0;
    if (nearStreet) share = -10 - share;
    else if (lined) share = -1 - share;
    const worn = ground && !touch && (road || walks) && finishesEarly < 1;
    if (worn && !farLook) wornGround(albedo, worldOrm, normal, index, rx + p.camX, rz + p.camZ, footprint, p.surfaceCity, sample, road, walks, lined, nearStreet);
    if (a0 && toFar > 0 && !farLook) groundLook(albedo, worldOrm, normal, a0, index, rx + p.camX, ry + p.camY, rz + p.camZ, nx, ny, nz, footprint, p, sample, touch, smooth, eye, toFar);
    // A walk meets another finish on a line (walkMeet), and elsewhere the higher of the two shows through.
    const second = other >= 0 ? surfaceIndex(other, true, city) : -1;
    const straight = lined || (ground && other >= 0 && (index === GROUND_WALK || second === GROUND_WALK));
    if (straight && !lined) share = walkMeet(share, footprint);
    if (other >= 0 && share > 0) {
      for (let c = 0; c < 3; c++) albedo2[c] = srgbToLinear(pal[other * 4 + c]! / 255);
      const b0 = Float64Array.from(albedo2);
      const h2 = worldSurface(albedo2, orm2, normal2, albedo2, second, rx + p.camX, ry + p.camY, rz + p.camZ, nx, ny, nz, footprint, p.surfaceCity, sample, touch, smooth, p.tier.relief ? eye : null, finishesEarly, 0, null, null, null, farLook);
      const b = straight ? share : higher(h, h2, share, GROUND_SCALE, GROUND_BAND);
      if (ground) asphalt += ((second === DRY_ASPHALT.surface ? 1 : 0) - asphalt) * b;
      if (worn && !farLook) wornGround(albedo2, orm2, normal2, second, rx + p.camX, rz + p.camZ, footprint, p.surfaceCity, sample, road, walks, lined, nearStreet);
      if (ground && toFar > 0 && !farLook) groundLook(albedo2, orm2, normal2, b0, second, rx + p.camX, ry + p.camY, rz + p.camZ, nx, ny, nz, footprint, p, sample, touch, smooth, eye, toFar);
      for (let c = 0; c < 3; c++) {
        albedo[c] = albedo[c]! * (1 - b) + albedo2[c]! * b;
        worldOrm[c] = worldOrm[c]! * (1 - b) + orm2[c]! * b;
        normal[c] = normal[c]! * (1 - b) + normal2[c]! * b;
      }
      const l = Math.hypot(normal[0]!, normal[1]!, normal[2]!);
      for (let c = 0; c < 3; c++) normal[c]! /= l;
    }
    if (ground) groundFinish(p, worldOrm, asphalt, index, ry, nx, ny, nz);
    // The weathering and the edges read the packed maps, so they come up with them, as LIT has it.
    const risen = 1 - finishesEarly;
    if (!farLook && weather && weather[3]! >= 0 && !ground && !touch && risen > 0 && over < 1e5) {
      risenFrom(albedo, worldOrm, normal);
      // A piece's weathering runs by its own axis nearest the face's normal, as LIT has it.
      const wf = piece && (piece[5]! & PIECE_OWN) !== 0 ? ownFace(piecePixel(piece), nx, ny, nz, faceNow) : null;
      weathered(albedo, worldOrm, index, rx + p.camX, ry + p.camY, rz + p.camZ, wf ? wf[0]! : nx, wf ? wf[1]! : ny, wf ? wf[2]! : nz, over, open, footprint, p.surfaceCity, sample, 1, weatherTwin(texgenSide(p.tier, p.tier.finishes)));
      risenTo(albedo, worldOrm, null, risen);
      // A coat's relief lies down where its plaster is lost, as LIT has it.
      const flat = coatLost.lost * coatLost.coat * risen;
      if (flat > 0) {
        const fx = normal[0]! + (nx - normal[0]!) * flat, fy = normal[1]! + (ny - normal[1]!) * flat, fz = normal[2]! + (nz - normal[2]!) * flat, l = Math.hypot(fx, fy, fz);
        normal[0] = fx / l;
        normal[1] = fy / l;
        normal[2] = fz / l;
      }
      if (edge && edge[0]! >= 0) {
        risenFrom(albedo, worldOrm, normal);
        edged(albedo, worldOrm, normal, index, edge[0]!, edge[1]!, edge[2]!, edge[3]!, h, rx + p.camX, ry + p.camY, rz + p.camZ, footprint, p.surfaceCity, p.tier.finishes < 1024, piece !== null && (piece[5]! & PIECE_OWN) !== 0);
        risenTo(albedo, worldOrm, normal, risen);
      }
    }
    // A facade's part and the marks on a wall, as LIT has them (facade.ts), where the frame reads them.
    const tier = FACADE_TIERS[p.tier.name];
    let glass = false;
    facadeIO.coated = false;
    facadeIO.room.fill(0);
    facadeIO.farShare = 0;
    if (!farLook && facade && facade[0]! >= 0 && facadeSample && tier && p.frame[FRAME.facade + 1]! > 0.5) glass = facadeFlat(facade, nx, ny, nz, rx, ry, rz, dist, over, p.frame[FRAME.facade]!, tier, facadeSample, wear);
    // In the band, all that blended into the far look's own, its room's light and its mirror's with it (LIT).
    if (blend) {
      blendFar(albedo, worldOrm, normal, toFar);
      for (let c = 0; c < 3; c++) facadeIO.room[c]! *= 1 - toFar;
      facadeIO.farShare *= 1 - toFar;
      if (toFar >= 0.5) glass = false;
    }
    const plate = !touch && made === TEK_FIELD && piece !== null && (piece[5]! & (PIECE_OWN | PIECE_FIXED)) === PIECE_OWN;
    const solid = piece !== null && (piece[5]! & PIECE_ALLOY) !== 0;
    const field = plate && !solid;
    const hardware = !touch && made === TEK_FIELD && piece !== null && (piece[5]! & PIECE_FIXED) !== 0;
    const emitter = hardware && (piece[5]! & PIECE_PLAIN) === 0;
    const surfaceHeight = side > 0 ? fieldRelief : 0.5;
    const inlay = plate && solid && (piece[5]! & PIECE_PLAIN) !== 0;
    let castingSharp = false;
    if (field) {
      const x = piece[0]!, y = piece[1]!;
      tekFinishNormal(normal, seams ? .54 * Math.sin(.67*x+.30*y) : x, seams ? .48 * Math.sin(.83*y-.29*x) : y, piece[3]!, piece[4]!, true, 1);
      const facing = normal[0]! * eye[0]! + normal[1]! * eye[1]! + normal[2]! * eye[2]!;
      tekPlateSurface(albedo, worldOrm, surfaceHeight, facing, piece[3]! * eye[0]! - piece[4]! * eye[2]!);
    } else if (inlay) {
      tekGlass(albedo, worldOrm, surfaceHeight);
      castingSharp = Math.abs(ny) > .98;
    } else if (plate || (hardware && !emitter)) {
      for (let c = 0; c < 3; c++) tekPalette[c] = srgbToLinear((pal[colorIndex * 4 + c]! / 255) * dim);
      if (solid) castingSharp = hardware ? tekCasting(albedo, worldOrm, tekPalette, surfaceHeight, true)
        : tekCasting(albedo, worldOrm, tekPalette, surfaceHeight, false, piece[0]!, piece[1]!, piece[2]!,
          piece[3]! * nx - piece[4]! * nz, ny, piece[4]! * nx + piece[3]! * nz, footprint);
      else {
        tekFrameSurface(albedo, worldOrm, tekPalette, surfaceHeight, piece[0]!, piece[1]!, footprint);
        tekFinishNormal(normal, piece[0]!, piece[1]!, piece[3]!, piece[4]!, false, worldOrm[2]!);
      }
    }
    const twice = 2 * (normal[0]! * eye[0]! + normal[1]! * eye[1]! + normal[2]! * eye[2]!);
    for (let c = 0; c < 3; c++) reflected[c] = twice * normal[c]! - eye[c]!;
    const sharp = solid && (plate || (hardware && !emitter)) ? castingSharp : field || glass || worldSharp(worldOrm[1]!);
    if (worldOrm[1]! >= 1) mirrored.fill(0);
    else if (!sharp) skyLight(mirrored, p.frame, reflected);
    else if (look) skyFrom(mirrored, p.frame, reflected, look);
    if (facadeIO.farShare > 0) {
      facadeSky[0] = -nx; facadeSky[1] = -ny; facadeSky[2] = -nz;
      skyLight(facadeLight, p.frame, facadeSky);
      for (let c = 0; c < 3; c++) mirrored[c] = mirrored[c]! * (1 - facadeIO.farShare) + facadeIO.far[c]! * facadeLight[c]! * facadeIO.farShare;
    }
    const plainFace = !facade || facade[0]! <= 0 || !facadeSample || !tier || p.frame[FRAME.facade+1]! <= 0.5;
    const surfaceShare = !ground && plainFace ? worldReceiver(index,worldOrm[1]!,worldOrm[2]!) : 0;
    const coated = facadeIO.coated;
    const finishShare = farLook ? 0 : (glass ? 1 : coated ? Math.max(0,Math.min(1,(0.85-worldOrm[1]!)*3)) : surfaceShare) * (1 - toFar);
    if (finishShare) worldOrm[1] = glossRoughness(worldOrm[1]!,finishShare,p.frame[FRAME.streetLook]!);
    // The ground mirrors the ball too, as LIT_TERRAIN_FRAGMENT has it.
    if (ground && worldOrm[1]! < 1) orbMirror(mirrored, p.frame, reflected, rx, ry, rz, worldOrm[1]!, 1);
    if (!farLook) streetMirror(mirrored,p,reflected,rx,ry,rz,worldOrm[1]!,finishShare);
    if (!ground && share) for (let c = 0; c < 3; c++) albedo[c]! *= 1 + share;
    worldOrm[0]! *= open;
    lit(light, albedo, worldOrm, normal, eye, p.frame, (sharp && !look) || worldOrm[1]! >= 1 ? NOTHING : mirrored, cast, DIELECTRIC, headlights);
    if (field) {
      const facing = nx * eye[0]! + ny * eye[1]! + nz * eye[2]!;
      if (seams) tekSpanLight(light, rx + p.camX, ry + p.camY, rz + p.camZ, localX, seams, facing, footprint, p.frame[MADE_AT + FIELD_PHASE]!, p.frame[FRAME.exposure]!);
      else tekFieldLight(light, piece[0]!, piece[1]!, (piece[5]! & 65535) >> PIECE_SEED, facing, footprint, p.frame[MADE_AT + FIELD_PHASE]!, p.frame[FRAME.exposure]!, surfaceHeight, piece[3]! * eye[0]! - piece[4]! * eye[2]!, eye[1]!, side > 0 ? fieldConductor : 0);
    } else if (inlay) {
      const c = piece[3]!, s = piece[4]!;
      if (Math.abs(ny) > .98) tekDeckLight(light, piece[0]!, piece[2]!, c * eye[0]! - s * eye[2]!, eye[1]!,
        s * eye[0]! + c * eye[2]!, p.frame[MADE_AT + FIELD_PHASE]!, footprint, p.frame[FRAME.exposure]!);
      else tekInlayLight(light, piece[0]!, piece[1]!, piece[2]!, c * nx - s * nz, ny, s * nx + c * nz,
        c * eye[0]! - s * eye[2]!, eye[1]!, s * eye[0]! + c * eye[2]!, p.frame[MADE_AT + FIELD_PHASE]!,
        (piece[5]! & 65535) >> PIECE_SEED, footprint, p.frame[FRAME.exposure]!);
    } else if (hardware && (!solid || emitter)) {
      const indicator = solid ? tekIndicator(p.frame[MADE_AT + FIELD_PHASE]!, piece[0]! + piece[1]! + piece[2]!, (piece[5]! & 65535) >> PIECE_SEED) : 0;
      tekRailLight(light, piece[0]!, piece[1]!, emitter, p.frame[FRAME.exposure]!, indicator);
    }
    if (facadeIO.room[0]! + facadeIO.room[1]! + facadeIO.room[2]! > 0) {
      facadeSky[0] = nx; facadeSky[1] = ny; facadeSky[2] = nz;
      skyLight(facadeLight, p.frame, facadeSky);
      // A room is lit by the sky's share over the street at the top of its opening (facade.ts ROOM_OUT).
      const lights = roomOpen ? Math.max(roomOpen(rx + nx * ROOM_OUT, rz + nz * ROOM_OUT, nx, ny, nz, over + facadeIO.roomUp), ROOM_OPEN_LEAST) : open;
      for (let c = 0; c < 3; c++) light[c]! += facadeIO.room[c]! * facadeLight[c]! * lights;
    }
  } else {
    opened.set([open, 1, 0]);
    if (!ground && share) for (let c = 0; c < 3; c++) albedo[c]! *= 1 + share;
    if (ground) {
      const index = surfaceIndex(colorIndex, true);
      groundFinish(p, opened, index === DRY_ASPHALT.surface ? 1 : 0, index, ry, nx, ny, nz);
    }
    if (opened[1]! < 1) {
      const twice = 2 * (normal[0]! * eye[0]! + normal[1]! * eye[1]! + normal[2]! * eye[2]!);
      for (let c = 0; c < 3; c++) reflected[c] = twice * normal[c]! - eye[c]!;
      if (!worldSharp(opened[1]!)) skyLight(mirrored, p.frame, reflected);
      else if (look) skyFrom(mirrored, p.frame, reflected, look);
      else mirrored.fill(0);
      orbMirror(mirrored, p.frame, reflected, rx, ry, rz, opened[1]!, 1);
    }
    lit(light, albedo, opened, normal, eye, p.frame, opened[1]! < 1 ? mirrored : NOTHING, cast, DIELECTRIC, headlights);
  }
  shown(rgb, light, dist, p, rx, ry, rz);
}

const tekPalette = new Float64Array(3);
const facadeIO = facadeOut();
/** The sky's share at a point over the ground, as skyopen.ts `skyOpen` reads it with no contact, for a room behind glass. */
type RoomOpen = (rx: number, rz: number, nx: number, ny: number, nz: number, over: number) => number;
const facadeSky = new Float64Array(3), facadeLight = new Float64Array(3);
/**
 * A pixel's facade part and marks into the scratch litFlat lights (albedo, worldOrm, normal), from `facade`, the face as
 * Rasterizer.facadeAt keeps it. Returns whether the pixel mirrors the sky as a picture, as glass does.
 */
function facadeFlat(facade: ArrayLike<number>, nx: number, ny: number, nz: number, rx: number, ry: number, rz: number, dist: number, over: number, flood: number, tier: FacadeTier, sample: FacadeSample, wear = 0): boolean {
  const kind = facade[0]!, x = facade[1]!, y = facade[2]!, w = facade[3]!, h = facade[4]!, footprint = facade[13]!;
  const corner = [facade[6]!, facade[7]!, facade[8]!], right = [facade[9]!, 0, facade[10]!], height = ry + facade[14]!;
  facadeIO.albedo.set(albedo);
  facadeIO.orm.set(worldOrm);
  facadeIO.normal.set(normal);
  facadeIO.sharp = false;
  facadeSky[0] = nx; facadeSky[1] = ny; facadeSky[2] = nz;
  if (kind > 0) facadeSurface(facadeIO, kind, x, y, w, h, facadeSky, eye, corner, right, facade[11]!, facade[12]!, height, over, footprint, dist, tier, sample, wear);
  if (kind === KIND.none || kind === KIND.shutter || kind === KIND.door || kind === KIND.pier) facadeMarks(facadeIO, kind, x, y, w, h, facade[5]!, facadeSky, corner, right, facade[11]!, facade[12]!, height, over, flood, footprint, tier, sample, wear);
  albedo.set(facadeIO.albedo);
  worldOrm.set(facadeIO.orm);
  normal.set(facadeIO.normal);
  void rx;
  void rz;
  return kind > 0 && facadeIO.sharp;
}

/** Vertices as the pack holds them, eight bytes each, within the bounds of their mesh. */
function vertices(verts: Uint8Array, n: number, m: { center: readonly number[]; half: readonly number[] }): { positions: Float32Array; colors: Uint8Array; bones: Uint8Array } {
  const view = new DataView(verts.buffer, verts.byteOffset, verts.byteLength);
  const positions = new Float32Array(n * 3);
  const colors = new Uint8Array(n);
  const bones = new Uint8Array(n);
  for (let v = 0; v < n; v++) {
    for (let a = 0; a < 3; a++) positions[v * 3 + a] = m.center[a]! + (view.getInt16(v * VERTEX_BYTES + a * 2, true) / 32767) * m.half[a]!;
    colors[v] = verts[v * VERTEX_BYTES + 6]!;
    bones[v] = verts[v * VERTEX_BYTES + 7]!;
  }
  return { positions, colors, bones };
}

export class Rasterizer {
  readonly width: number;
  readonly height: number;
  readonly color: Uint8ClampedArray;
  /**
   * What each pixel keeps of depth: depth after the projection, put into the step's part of the buffer as the shell's
   * depth range puts it, from -1 to 1 with one range, -1 to 0 for the near and 0 to 1 for the far.
   */
  readonly depth: Float32Array;
  /** 24 keeps depth as a graphics card's buffer of that many bits does, in whole steps from 0 to 2^24 - 1. 0 keeps it as it comes. */
  depthBits = 0;
  /** PICK_* per pixel. */
  readonly pickKind: Uint8Array;
  /**
   * For a structure or a node, its instance buffer * 65536 + its slot, which a double holds exactly for every buffer id; an
   * entity's slot index; a far draw's slot.
   */
  readonly pickId: Float64Array;
  /** One more than the bone the triangle under the pixel follows. 0 where no skinned body is drawn. */
  readonly pickBone: Uint8Array;
  /** The draw under the pixel, as the packet numbers them. -1 for the ground and the sky. */
  readonly pickDraw: Int16Array;
  /**
   * How much of the pixel a cut-out draw covers as the SURFACE program's alpha to coverage has it, from the base colour's
   * alpha and how fast it changes to the next pixel. The rasterizer keeps or drops the whole pixel by its middle, so the
   * two pictures differ where this is under 1. 1 under anything not cut out.
   */
  readonly cover: Float32Array;
  trianglesDrawn = 0;
  /**
   * Fragments of opaque draws and of the ground that passed the depth test as they came and were kept, which a GPU that
   * tests depth before it shades shades: over the pixels covered, how many times a pixel is shaded.
   */
  fragments = 0;
  /** The opaque step begun last has yet to draw its terrain tiles (packet.ts groundAt). */
  private groundLeft = false;
  /** The sky table a lit frame reads, as the renderer holds it on its unit: the game's, or one a test sets. */
  skyTable: Uint8Array = theSky().table;
  /** The sky table's lookup, as `skyFrom` takes it. */
  private readonly look = (view: ArrayLike<number>, out: Float64Array | Float32Array | number[]): void => domeLight(this.skyTable, this.sun, view, out);
  /** Where the sun is in the frame being drawn, as the sky table is read at (sky.ts trueSun). */
  private readonly sun = new Float64Array(3);

  private readonly pack: Pack;
  private readonly hf: Heightfield;
  /** The terrain window's size in samples, as the card holds it (terrain.ts groundSize), once asked. */
  private window: ReturnType<typeof groundSize> | null = null;
  private readonly buffers = new Map<number, { data: Uint8Array; slots: Uint16Array }>();
  private readonly lods = new Map<number, DecodedLod>();
  /** Given a manifest, only what a packet has uploaded may be drawn, as on a graphics card. Levels are kept by slot. */
  private readonly manifest: Manifest | null;
  /** The landmarks' finishes, and the row of them of the flat draw being drawn (shared/pack/finish.ts). */
  private readonly finish: FinishTable;
  private finishRow = 0;
  /** Given a manifest: the surfaces uploaded, by the slot of their level, each with its own slot. */
  private readonly surfaces = new Map<number, { slot: number; surface: DecodedSurface }>();
  /** Levels and surfaces going up in pieces, as far as they have come. */
  private readonly coming = new Map<number, Uint8Array>();
  private packet!: FramePacket;
  /**
   * The step being drawn (packet.ts): its matrix, the view depths it clips to, how its depth goes into the buffer, and
   * the view depth nearer than which its see-through pixels are left to the near range.
   */
  private matrix!: Float32Array;
  private air: MiragePicture | null = null;
  private nearClip = 0.05;
  private farClip = Infinity;
  private depthScale = 1;
  private depthShift = 0;
  private depthSteps = 0;
  private from = 0;
  /** Triangles are drawn without the checker. */
  private plain = false;
  /** What `pickBone` and `pickDraw` get for the triangle being drawn. */
  private bone = 0;
  /** The material made from a recipe the triangle being drawn wears (world-surfaces.ts ownVertex vMade), or 0. */
  private made = 0;
  private drawing = -1;
  private transfer = -Infinity;
  /** The cut of the draw being drawn (packet.ts drawFell), and the palette's colour nearest cut wood's, once found. */
  private readonly fell = new Felling();
  private paleIndex = -1;
  /** For a draw that fades out (`drawFade`): where it is gone, and the share of that it fades over. 0 for any other. */
  private fade = 0;
  private fadeShare = 0;
  /** For a draw of nodes in their hand-over (hand.ts): its HAND_ value, the band, and how far the instance's foot is. */
  private hand = 0;
  private handFrom = 0;
  private handTo = 0;
  private handAt = 0;
  /** The draw's swap (packet.ts drawSwap): how far a cell of trees changing level has come, 0 for none. */
  private swap = 0;
  /** The far nodes' meshes as the card holds them (packet.ts `atlas`). */
  private atlas = new Float32Array(0);
  /** The sky's openness as the card holds it (packet.ts `openMap`), its cells across and down. */
  private open = new Uint8Array(0);
  private openWidth = 0;
  private openHeight = 0;
  /** What stands overhead as the card holds it (packet.ts `roofMap`), and its cells a side, 0 for none. */
  private roof = new Uint8Array(0);
  private roofCurrent: FramePacket["roofCurrent"] = null;
  private roofSide = 0;
  private scratch = new Float32Array(3 * 1024);
  // Clip scratch: a triangle, then up to 5 vertices of (camera-relative x, y, z, screen x, y, 1/w, NDC depth), and room between clips.
  private readonly tri = new Float64Array(3 * 7);
  private readonly poly = new Float64Array(5 * 7);
  private readonly cutScratch = new Float64Array(5 * (CARRIED + 4));
  private readonly rockPaint: RockPaint;
  private readonly textures = new Map<number, Texture>();
  /** The prints' layers as the card holds them (render/prints.ts), and the array's side and layers. */
  private prints: (PrintPicture | null)[] = [];
  private printSide = 0;
  /** Textures being made: their pictures as bytes, and how many bytes are still to come. */
  /** Each world finish's base colour, normal and packed map, once all of them have come. */
  private worldMaps: Texture[][] | null = null;
  /** The frame has finishes and none of their base colours has come: drawn as their means. */
  private finishesMeant = false;
  /** The masks' packed maps (the weathering's and the road's), which the finishes are not drawn without where the pack has them, or null each. */
  private maskMaps: (Texture | null)[] = [];
  /** Per layer and role as FramePacket `worldLeast` lays them out, the least `spread` a read takes: the card reads no finer than that layer's finest level it lets be read. */
  private readonly worldFinest = new Float64Array(WORLD_LAYERS * 3).fill(-Infinity);
  private readonly worldSample: WorldSample = (role, layer, u, v, spread, out) => {
    const at = Math.max(spread, this.worldFinest[layer * 3 + role]!);
    if (layer >= MASK_LAYER) return this.maskMaps[layer - MASK_LAYER] ? sample(this.maskMaps[layer - MASK_LAYER]!, u, v, at, out) : void out.fill(0);
    sample(this.worldMaps![layer]![role]!, u, v, at, out);
  };
  private readonly making = new Map<number, { role: TextureRole; top: number; pictures: Uint8Array[]; left: number }>();
  /** For a textured draw: each vertex's normal and tangent after its bones, a vertex's bones blended, and the instance's dyes. */
  private frames = new Float32Array(6 * 1024);
  private readonly blend = new Float64Array(BONE_FLOATS);
  private readonly dyes = new Float64Array(18);
  /** The last lit frame's dome, and what it was made from. */
  private domeColor = new Uint8ClampedArray(0);
  private domeDone = new Uint8Array(0);
  private domeTable: Uint8Array | null = null;
  private readonly domeKey = new Float64Array(16 + FRAME.ends + 5 + EYE_FLOATS * EYE_SLOTS + DRY_LANES * 4);
  private readonly domeInverse = new Float64Array(9);
  /**
   * Per pixel, a lit palette draw's colour and flags, projection footprint, position and geometric normal, and on the
   * ground (DEFERRED_GROUND) the normal it is lit by.
   */
  private readonly deferred: Uint16Array;
  private readonly deferredShade: Float64Array;
  /** Bit 0 marks a body for sky openness. Bits 1–2 retain the visible face's fixture finish until shading. */
  private readonly deferredSurface: Uint8Array;
  private readonly deferredMade: Uint8Array;
  private readonly deferredAt: Float64Array;
  private readonly deferredNormal: Float64Array;
  /** On the ground, the other finish's tint where two meet, or -1, and how much of it is wanted; less than 0 where a street's bands meet (groundPair). */
  private readonly deferredOther: Int16Array;
  /** Off the ground, the change in albedo on a simplified city wall. */
  private readonly deferredShare: Float32Array;
  /** The streets the heightfield holds, and their planes as the card holds them. */
  private streetsFrom: StreetSectors | null = null;
  private streetPlanes: StreetPlanes | null = null;
  /** On a static the flat program weathers (world-surfaces.ts `weathered`), 1 in its fourth place; -1 elsewhere. */
  private readonly deferredOwn: Float32Array;
  /** Each pixel's place in its piece's own frame, the piece's turn, and its bits with the colour whose finish it takes over them (pieced). */
  private readonly deferredPiece: Float64Array;
  private pieceBits = 0;
  private tekMask = 0;
  private tekAmount = 0;
  private readonly deferredTek: Uint16Array;
  /** The draw's digitizing (packet.ts drawDigit, drawDigitBall), whether it is on, and per pixel of a lit flat draw how it shows (digitize.ts digitAt). */
  private readonly digit = new Float64Array(8);
  private digitOn = false;
  private readonly digitLook = new Float64Array(3);
  private readonly deferredDigit: Float32Array;
  /** The instance being drawn, where the flat program weathers it: its yaw's cosine and sine, its origin from the eye, and whether it is weathered. */
  private ownC = 1;
  private ownS = 0;
  private readonly ownAt = new Float64Array(3);
  private onStatic = false;
  /** On a weathered static's triangle that knows its face's borders: which are outer, a corner's place and its corner of the face, and the face's way across and up per unit of vFace. */
  private edgeFlags = 0;
  /** Whether the draw is the far program's (programs.ts drawProgram), whose windows are their bay's mean. */
  private farProgram = false;
  /** Whether the triangle being drawn knows its face's corners, and its outer borders, which facadeAt reads. */
  private faceKnown = false;
  private faceEdges = 0;
  /** The facades' atlases as the frame names them (FramePacket facadeSlots), read as facade.ts reads them, or null where one it names has not come. */
  private facadeSample: FacadeSample | null = null;
  private readonly deferredFacade: Float32Array;
  private readonly edgeAt = new Float64Array(5);
  private readonly edgeU = new Float64Array(3);
  private readonly edgeV = new Float64Array(3);
  private readonly deferredEdge: Float32Array;
  /** On a lit frame, the tile being drawn: its vertices' normals (terrain.ts groundNormal), or null for any other draw. */
  private groundNormals: Float64Array | null = null;
  private readonly picture: GroundPicture = { i: 0, j: 0, step: 1, lastI: 0, lastJ: 0 };
  // A textured triangle's corners, and its clip scratch: per vertex what it carries, then screen x, y, 1/w and NDC depth.
  private readonly corners = new Float64Array(3 * CARRIED);
  private readonly wide = new Float64Array(5 * (CARRIED + 4));
  /** A particle's card: four corners, each its place and its corner of the card. */
  private readonly quad = new Float64Array(4 * 5);

  constructor(width: number, height: number, pack: Pack, hf: Heightfield, manifest: Manifest | null = null) {
    this.width = width;
    this.height = height;
    this.pack = pack;
    this.hf = hf;
    this.manifest = manifest;
    this.rockPaint = new RockPaint((manifest ?? pack.header)?.materials ?? []);
    this.finish = finishTable(pack.palette, manifest ?? pack.header ?? { meshes: [] });
    this.color = new Uint8ClampedArray(width * height * 4);
    this.depth = new Float32Array(width * height);
    this.pickKind = new Uint8Array(width * height);
    this.pickId = new Float64Array(width * height);
    this.pickBone = new Uint8Array(width * height);
    this.pickDraw = new Int16Array(width * height);
    this.cover = new Float32Array(width * height);
    this.deferred = new Uint16Array(width * height);
    this.deferredShade = new Float64Array(width * height);
    this.deferredSurface = new Uint8Array(width * height);
    this.deferredMade = new Uint8Array(width * height);
    this.deferredTek = new Uint16Array(width * height);
    this.deferredDigit = new Float32Array(width * height * 3);
    this.deferredAt = new Float64Array(width * height * 6);
    this.deferredNormal = new Float64Array(width * height * 3);
    this.deferredOther = new Int16Array(width * height);
    this.deferredShare = new Float32Array(width * height);
    this.deferredOwn = new Float32Array(width * height * 4);
    this.deferredPiece = new Float64Array(width * height * 6);
    this.deferredEdge = new Float32Array(width * height * 4);
    this.deferredFacade = new Float32Array(width * height * FACADE_FLOATS);
  }

  /**
   * Takes what a frame's packet gives the card to hold, without drawing it: its buffers, levels, textures and maps, as
   * for a frame no picture is taken of. render takes it first.
   */
  take(packet: FramePacket): void {
    for (const u of packet.uploads) this.buffers.set(u.buffer, { data: u.data.slice(), slots: u.slots.slice() });
    for (const id of packet.drops) this.buffers.delete(id);
    // What is let go goes first, as the shell lets it go (client/shell/gl.ts), so a slot may be filled again in one frame.
    for (const slot of packet.assetDrops) {
      if (!this.manifest && slot < FAR_SLOTS) continue;
      this.lods.delete(slot);
      for (const [level, s] of this.surfaces) if (s.slot === slot) this.surfaces.delete(level);
    }
    // Far blocks come as levels of their own (far.ts), with a manifest or without.
    for (const piece of packet.assetUploads) {
      if (!this.manifest && piece.slot < FAR_SLOTS) continue;
      // A level or a surface in pieces is taken once its last is in.
      let u = piece;
      if (piece.whole !== undefined) {
        const whole = piece.at === 0 ? new Uint8Array(piece.whole) : this.coming.get(piece.slot);
        if (!whole) continue;
        whole.set(piece.data, piece.at);
        if (piece.at! + piece.data.length < piece.whole) {
          this.coming.set(piece.slot, whole);
          continue;
        }
        this.coming.delete(piece.slot);
        u = { ...piece, data: whole };
      }
      if (u.of === undefined) this.lods.set(u.slot, this.decodeUpload(u));
      else this.surfaces.set(u.of, { slot: u.slot, surface: surfaceOf(u.data.subarray(0, u.skinAt), u.data.subarray(u.skinAt ?? u.data.length), (this.manifest ?? this.pack.header).meshes[u.mesh]!.uv) });
    }

    // A texture that is let go goes first, with any copy of it being made. Then rows begin a copy, add to it or complete it.
    for (const slot of packet.texDrops) {
      this.textures.delete(slot);
      this.making.delete(slot);
    }
    for (const u of packet.texUploads) this.texture(u);
    if (packet.printSide !== this.printSide || packet.printLayers !== this.prints.length) {
      this.printSide = packet.printSide;
      this.prints = new Array<PrintPicture | null>(packet.printLayers).fill(null);
    }
    if (packet.printUploads > 0) {
      if (!(packet.printSource instanceof Uint8Array) || packet.printSource.length !== this.printSide * this.printSide * 4) throw new Error("a print is put on the card as bytes of its layer's size");
      this.prints[packet.printLayer] = printPicture(packet.printSource, this.printSide);
    }
    if (packet.openWidth !== this.openWidth || packet.openHeight !== this.openHeight) {
      [this.openWidth, this.openHeight] = [packet.openWidth, packet.openHeight];
      this.open = new Uint8Array(this.openWidth * this.openHeight * OPEN_BYTES);
    }
    if (packet.openRows > 0) this.open.set(packet.openMap, packet.openRow * this.openWidth * OPEN_BYTES);
    const roof = packet.roofUpload(this.roofCurrent);
    if (roof.length > 0) {
      const bytes = packet.roofCurrent!.map.length;
      if (this.roof.length !== bytes) this.roof = new Uint8Array(bytes);
      this.roof.set(roof, bytes - roof.length);
      this.roofCurrent = packet.roofCurrent;
    }
    this.roofSide = packet.roofSide;
    if (packet.atlasRows > 0) {
      const rows = packet.atlas.subarray(0, packet.atlasRows * ATLAS_WIDTH * 4);
      if (this.atlas.length < rows.length) this.atlas = new Float32Array(rows.length);
      this.atlas.set(rows);
    }
  }

  render(packet: FramePacket): void {
    this.take(packet);
    this.drawFrame(packet);
  }

  /** Draws a packet whose uploads the rasterizer already holds. */
  drawFrame(packet: FramePacket): void {
    this.packet = packet;
    this.rockPaint.frame();
    trueSun(packet.frame, this.sun);
    const materials = (this.manifest ?? this.pack.header)?.materials ?? [];
    const finishes = SURFACE_NAMES.map((name) => materials.find((m) => m.id === surfaceMaterial(name)));
    const maps = finishes.map((m) => (m ? [m.base, m.normal, m.mro].map((t) => this.textures.get(t)) : []));
    const masks = MASK_MATERIALS.map((id) => materials.find((m) => m.id === id));
    this.maskMaps = masks.map((m) => (m ? (this.textures.get(m.mro) ?? null) : null));
    // Drawn from the base colours as soon as they have all come, the far path's way until the rest have (glsl.ts finishMaps).
    this.worldMaps = packet.lit && maps.every((roles) => roles.length === 3 && roles[0]) ? (maps as Texture[][]) : null;
    // Where the frame has finishes and none of their base colours has come, they are drawn as their means (finishMaps).
    this.finishesMeant = packet.lit && packet.worldSide[0]! > 0 && packet.worldComing && !this.worldMaps;
    // Coming up as the frame says where it holds the maps too, and at once where it has not seen them (a picture given its maps).
    finishesEarly = maps.every((roles) => roles.every((t) => t)) && masks.every((m, k) => !m || this.maskMaps[k]) ? (packet.worldLevel[0]! >= 0 ? packet.worldEarly : 0) : 1;
    // A layer is read as finely as its own pictures go, but no finer than the card is let read it (world-surfaces.ts worldGrad).
    for (let k = 0; k < WORLD_LAYERS * 3; k++) {
      const side = packet.worldSide[k % 3]!, level = packet.worldLevel[k % 3]!;
      this.worldFinest[k] = side > 0 && level >= 0 ? level + packet.worldLeast[k]! - Math.log2(side) : -Infinity;
    }
    if (this.finishesMeant) finishesEarly = 2;
    roadsOf = this.hf.road;
    // The streets' edges, as the card draws them round the camera on a tier that reads the finishes in full; the card
    // holds every chunk of the region once the frames have filled it, which a picture's settled frame has.
    if (this.hf.streets && this.streetsFrom !== this.hf.streets) this.streetPlanes = new StreetPlanes((this.streetsFrom = this.hf.streets));
    streetsOf = this.hf.streets ? this.streetPlanes : null;
    streetsDrawn = packet.lit && packet.tier.finish === "full" && packet.frame[FRAME.roadOff]! % 8 < 3.5;
    streetEye = [Math.floor(packet.camX / 64), Math.floor(packet.camZ / 64)];
    const facades = Array.from(packet.facadeSlots, (t) => (t >= 0 ? this.textures.get(t) ?? null : undefined));
    this.facadeSample = packet.lit && facades.some((t) => t) && facades.every((t) => t !== null) ? (k, u, v, lod, out) => sample(facades[k]!, u, v, lod - (facades[k]!.pictures.length - 1), out) : null;

    const sky = [packet.sky[0]! * 255, packet.sky[1]! * 255, packet.sky[2]! * 255];
    for (let i = 0; i < this.width * this.height; i++) {
      this.color[i * 4] = sky[0]!;
      this.color[i * 4 + 1] = sky[1]!;
      this.color[i * 4 + 2] = sky[2]!;
      this.color[i * 4 + 3] = 255;
    }
    this.depth.fill(Infinity);
    this.pickKind.fill(PICK_SKY);
    this.pickId.fill(0);
    this.pickBone.fill(0);
    this.pickDraw.fill(-1);
    this.cover.fill(1);
    this.trianglesDrawn = 0;
    this.fragments = 0;
    this.groundLeft = false;

    this.depthSteps = (2 ** this.depthBits - 1) / 2;
    this.plain = false;
    this.finishRow = 0;
    this.bone = 0;
    this.made = 0;
    let step = -1;
    for (let d = 0; d < packet.drawCount; d++) {
      const s = stepOf(packet, d);
      while (step < s) this.step(packet, ++step);
      if (this.groundLeft && d >= packet.groundAt[step]!) this.step(packet, step, true);
      // In a visor's heat view a body shows as hot as its kind (D1081); the ground and the rest by their light.
      heatOfShown((packet.drawFlags[d]! >>> DRAW_HEAT_SHIFT) & 3);
      this.draw(packet, d);
      // A piece's material and wear are its own draw's, and so is a body's digitizing.
      this.made = 0;
      this.digitOn = false;
      heatOfShown(0);
    }
    while (step < STEP_FAR_SEE) this.step(packet, ++step);
    if (packet.mirageCount && step < STEP_BODY) {
      while (step < STEP_NEAR_SEE) this.step(packet, ++step);
      this.mirage(packet);
    }
    if (packet.lit) this.resolve();
    if (packet.mirageCount && packet.frame[MIRAGE_AT]) this.air?.finish(this.color, step === STEP_BODY ? this.depth : null);
  }

  /**
   * Draws the packet's stat sheet figure (FramePacket.figure) alone, as client/shell/figure-target.ts does: clear round
   * it, by its own view and light, with no fog, shadow cascades or second depth range. A pixel it covers is opaque and
   * the rest are clear. Draw the frame first, so that what its draws read has come; make the rasterizer the picture's size.
   */
  drawFigure(p: FramePacket): void {
    const f = p.figure;
    if (!f) return;
    const frame = Float32Array.from(p.frame), sun = Float32Array.from(p.sun), view = Float32Array.from(p.viewProj);
    const kept = [p.light, p.fogStart, p.fogEnd, p.split, p.cascadeCount] as const;
    p.frame.set(f.frame);
    p.sun.set(f.sun);
    p.viewProj.set(f.viewProj);
    [p.light, p.fogStart, p.fogEnd, p.split, p.cascadeCount] = [f.light, 1e7, 2e7, 0, 0];
    this.packet = p;
    trueSun(p.frame, this.sun);
    this.color.fill(0);
    this.depth.fill(Infinity);
    this.pickKind.fill(PICK_SKY);
    this.pickId.fill(0);
    this.pickBone.fill(0);
    this.pickDraw.fill(-1);
    this.cover.fill(1);
    this.trianglesDrawn = this.fragments = 0;
    this.groundLeft = this.plain = false;
    this.depthSteps = (2 ** this.depthBits - 1) / 2;
    this.finishRow = this.bone = this.made = 0;
    this.projection(p, STEP_NEAR);
    for (let late = 0; late < 2; late++) {
      for (let d = f.from; d < f.to; d++) {
        if (((p.drawFlags[d]! & DRAW_BLEND) !== 0) !== (late === 1)) continue;
        this.draw(p, d);
        this.made = 0;
        this.digitOn = false;
      }
    }
    if (p.lit) this.resolve();
    for (let at = 0; at < this.width * this.height; at++) this.color[at * 4 + 3] = this.depth[at]! < Infinity ? 255 : 0;
    p.frame.set(frame);
    p.sun.set(sun);
    p.viewProj.set(view);
    [p.light, p.fogStart, p.fogEnd, p.split, p.cascadeCount] = kept;
  }

  /**
   * How a digitizing draw shows at the pixel whose corner weights are (e0, e1, e2) and eye place (x, y, z), into
   * `digitLook` (digitize.ts digitAt): -1 where its cell has gone. The corners are at v0, v1 and v2 of `poly`, each its
   * place first and its 1/w at `w`; the weights move by e0x, e1x a pixel right and e0y, e1y a pixel down.
   */
  private digitHere(poly: Float64Array, w: number, v0: number, v1: number, v2: number, e0: number, e1: number, e2: number, e0x: number, e1x: number, e0y: number, e1y: number, x: number, y: number, z: number): number {
    const r0 = (e0 + e0x) * poly[v0 + w]!, r1 = (e1 + e1x) * poly[v1 + w]!, r2 = (e2 - e0x - e1x) * poly[v2 + w]!, rs = 1 / (r0 + r1 + r2);
    const d0 = (e0 + e0y) * poly[v0 + w]!, d1 = (e1 + e1y) * poly[v1 + w]!, d2 = (e2 - e0y - e1y) * poly[v2 + w]!, ds = 1 / (d0 + d1 + d2);
    // As the card's fwidth: how far each axis of the place moves to the next pixel right, and to the next down.
    const wide = (k: number, here: number): number => Math.abs((r0 * poly[v0 + k]! + r1 * poly[v1 + k]! + r2 * poly[v2 + k]!) * rs - here) + Math.abs((d0 * poly[v0 + k]! + d1 * poly[v1 + k]! + d2 * poly[v2 + k]!) * ds - here);
    const g = this.digit;
    return digitAt(x - g[0]!, y - g[1]!, z - g[2]!, g[4]!, g[5]!, g[6]!, g[7]!, g[3]!, wide(0, x), wide(1, y), wide(2, z), this.digitLook);
  }

  /** Shades the pixels of flat draws on a lit frame that ended in front, as `litFlat` does. */
  private resolve(): void {
    const p = this.packet;
    const s = this.deferredAt;
    for (let at = 0; at < this.width * this.height; at++) {
      if (this.deferred[at] === 0) continue;
      const g6 = at * 6;
      const ground = (this.deferred[at]! & DEFERRED_GROUND) !== 0;
      // Shown as hot as the draw that left the pixel says, in a visor's heat view (D1081).
      const drew = this.pickDraw[at]!;
      heatOfShown(!ground && drew >= 0 ? (p.drawFlags[drew]! >>> DRAW_HEAT_SHIFT) & 3 : 0);
      if (ground) smoothed.set(this.deferredNormal.subarray(at * 3, at * 3 + 3));
      const open = this.opened(s[g6]!, s[g6 + 1]!, s[g6 + 2]!, s[g6 + 3]!, s[g6 + 4]!, s[g6 + 5]!, ground, (this.deferredSurface[at]! & 1) === 0);
      const own = this.deferredOwn.subarray(at * 4, at * 4 + 4), edge = this.deferredEdge.subarray(at * 4, at * 4 + 4);
      const over = own[3]! >= 0 ? overGround(this.hf, COARSE, p.frame, p.camY, s[g6]!, s[g6 + 1]!, s[g6 + 2]!) : 0;
      litFlat(p, this.pack.palette, (this.deferred[at]! & 511) - 1, 1, s[g6]!, s[g6 + 1]!, s[g6 + 2]!, s[g6 + 3]!, s[g6 + 4]!, s[g6 + 5]!, (this.deferred[at]! & 1024) === 0 && (this.worldMaps || this.finishesMeant) ? this.worldSample : null, (this.deferred[at]! & 512) === 0, this.deferredShade[at]!, this.look, ground ? smoothed : null, this.finish, this.deferred[at]! >> DEFERRED_FINISH, open, ground ? this.deferredOther[at]! : -1, this.deferredShare[at]!, own, over, edge, ground ? null : this.deferredFacade.subarray(at * FACADE_FLOATS, at * FACADE_FLOATS + FACADE_FLOATS), this.facadeSample, this.roomOpen, this.deferredSurface[at]! >>> 1, this.deferredMade[at]!, this.deferredPiece.subarray(at * 6, at * 6 + 6), this.deferredTek[at]! & 15);
      bounce.fill(1);
      const rim = (this.deferredTek[at]! >>> 4) / 255;
      const look = this.deferredDigit[at * 3]! > 0 || this.deferredDigit[at * 3 + 1]! > 0 ? this.deferredDigit.subarray(at * 3, at * 3 + 3) : null;
      const cut = !ground && drew >= 0 && (p.drawFlags[drew]! & DRAW_SKINNED) !== 0 && p.drawOffset[drew * 3 + 1] === 1;
      const above = cut ? s[g6 + 1]! - p.drawOffset[drew * 3 + 2]! : Infinity;
      for (let c = 0; c < 3; c++) {
        const value = rim ? tekPhaseColour(rim, rgb[c]!, c) : transferColor(rgb[c]!, c, above);
        this.color[at * 4 + c] = (look ? digitShown(look, value, c) : value) * 255;
      }
      this.deferred[at] = 0;
    }
    heatOfShown(0);
  }

  /**
   * A static triangle's face as ownVertex reads it: its provoking corner's outer borders, and the face's way across and
   * up per unit of its corners (from the three corners' places and their corners of the face), kept for `owned`.
   * Returns the borders, 0 where the face says none.
   */
  private faceOf(pos: Float32Array, ia: number, ib: number, ic: number, bones: Uint8Array): number {
    const edges = (bones[ic]! >> 2) & 15;
    const u = [ia, ib, ic].map((v) => bones[v]! & 1), v = [ia, ib, ic].map((k) => (bones[k]! >> 1) & 1);
    const du1 = u[1]! - u[0]!, dv1 = v[1]! - v[0]!, du2 = u[2]! - u[0]!, dv2 = v[2]! - v[0]!, det = du1 * dv2 - du2 * dv1;
    // A face without outer borders still has its corners, which a facade's part is read from.
    this.faceKnown = det !== 0;
    this.faceEdges = edges;
    if (det === 0) return 0;
    for (let a = 0; a < 3; a++) {
      const e1 = pos[ib * 3 + a]! - pos[ia * 3 + a]!, e2 = pos[ic * 3 + a]! - pos[ia * 3 + a]!;
      this.edgeU[a] = (e1 * dv2 - e2 * dv1) / det;
      this.edgeV[a] = (e2 * du1 - e1 * du2) / det;
      this.edgeAt[a] = pos[ia * 3 + a]!;
    }
    this.edgeAt[3] = u[0]!;
    this.edgeAt[4] = v[0]!;
    return edges;
  }

  /**
   * Into `out` the face of the pixel at (rx, ry, rz) as facade.ts reads it (litFlat's `facade`): its kind, where it is
   * across and up the face as a reader facing it reads it, the face's width and height, its outer borders, its left foot
   * and its right in the instance's own frame, the instance's place, `footprint`, and the eye's height. A kind of -1 where
   * the pixel's static has no face known or is not weathered.
   */
  private facadeAt(rx: number, ry: number, rz: number, nx: number, ny: number, nz: number, colour: number, footprint: number, out: Float32Array): void {
    out[0] = !this.onStatic && this.farProgram ? FACADE_FAR : -1;
    if (!this.faceKnown || !this.onStatic || Math.abs(ny) > 0.5) return;
    let pu = this.edgeU, pv = this.edgeV;
    const dx = rx - this.edgeAt[0]!, dy = ry - this.edgeAt[1]!, dz = rz - this.edgeAt[2]!;
    let a = pu[0]! * pu[0]! + pu[1]! * pu[1]! + pu[2]! * pu[2]!, c = pv[0]! * pv[0]! + pv[1]! * pv[1]! + pv[2]! * pv[2]!;
    const b = pu[0]! * pv[0]! + pu[1]! * pv[1]! + pu[2]! * pv[2]!;
    const e = pu[0]! * dx + pu[1]! * dy + pu[2]! * dz, f = pv[0]! * dx + pv[1]! * dy + pv[2]! * dz, det = a * c - b * b;
    if (det <= 0) return;
    let u = this.edgeAt[3]! + (c * e - b * f) / det, v = this.edgeAt[4]! + (a * f - b * e) / det, edges = this.faceEdges;
    // A face whose corners run up before across is read the other way round, as the shader reads it.
    if (Math.abs(pu[1]!) > Math.abs(pv[1]!)) {
      const t = pu, s = u, q = a;
      pu = pv;
      pv = t;
      u = v;
      v = s;
      a = c;
      c = q;
      edges = ((edges & 3) << 2) | ((edges & 12) >> 2);
    }
    const sl = Math.hypot(nz, nx) || 1, flipU = (pu[0]! * nz - pu[2]! * nx) / sl < 0, flipV = pv[1]! < 0;
    if (flipU) {
      u = 1 - u;
      edges = (edges & 12) | ((edges & 1) << 1) | ((edges & 2) >> 1);
    }
    if (flipV) {
      v = 1 - v;
      edges = (edges & 3) | ((edges & 4) << 1) | ((edges & 8) >> 1);
    }
    const w = Math.sqrt(a), h = Math.sqrt(c), su = flipU ? -1 : 1, sv = flipV ? -1 : 1;
    // The face's left foot from the camera, then in the instance's own frame, and the face's right there.
    const cx = rx - pu[0]! * su * u - pv[0]! * sv * v, cy = ry - pu[1]! * su * u - pv[1]! * sv * v, cz = rz - pu[2]! * su * u - pv[2]! * sv * v;
    const oc = this.ownC, os = this.ownS, ox = cx - this.ownAt[0]!, oz = cz - this.ownAt[2]!;
    const place = staticPlace(this.ownAt[0]! + this.packet.camX, this.ownAt[2]! + this.packet.camZ);
    out.set([facadeKind(FACADE_COLOURS[colour] ?? 0, w, h, ny), u * w, v * h, w, h, edges, oc * ox - os * oz, cy - this.ownAt[1]!, os * ox + oc * oz, (oc * pu[0]! - os * pu[2]!) * su / w, (os * pu[0]! + oc * pu[2]!) * su / w, place[0], place[1], footprint, this.packet.camY]);
  }

  /** Into `out`: the pixel in its piece's own frame, the piece's turn and the face's bits (ownVertex's vOwn, vPlace and vMade); zeros off a piece. */
  private pieced(rx: number, ry: number, rz: number, out: Float64Array): void {
    // Where nothing weathers, a face still takes its piece's finish.
    out[5] = this.onStatic ? this.pieceBits : this.pieceBits - (this.pieceBits & 65535);
    if ((out[5] & 65535) === 0) return;
    const c = this.ownC, s = this.ownS, dx = rx - this.ownAt[0]!, dz = rz - this.ownAt[2]!, n = c * c + s * s;
    out[0] = (c * dx - s * dz) / n;
    out[1] = ry - this.ownAt[1]!;
    out[2] = (s * dx + c * dz) / n;
    out[3] = c;
    out[4] = s;
  }

  /** Into `out`'s fourth place, 1 where the instance being drawn is weathered and -1 where not; and the pixel's nearest outer edge. */
  private owned(rx: number, ry: number, rz: number, nx: number, ny: number, nz: number, out: Float32Array): void {
    out[3] = this.onStatic ? 1 : -1;
    edgeNow[0] = -1;
    if (!this.onStatic) return;
    if (this.edgeFlags !== 0) {
      // The pixel's corner of its face from its place, as the face's way across and up give it.
      const pu = this.edgeU, pv = this.edgeV, dx = rx - this.edgeAt[0]!, dy = ry - this.edgeAt[1]!, dz = rz - this.edgeAt[2]!;
      const a = pu[0]! * pu[0]! + pu[1]! * pu[1]! + pu[2]! * pu[2]!, b = pu[0]! * pv[0]! + pu[1]! * pv[1]! + pu[2]! * pv[2]!, c = pv[0]! * pv[0]! + pv[1]! * pv[1]! + pv[2]! * pv[2]!;
      const e = pu[0]! * dx + pu[1]! * dy + pu[2]! * dz, f = pv[0]! * dx + pv[1]! * dy + pv[2]! * dz, det = a * c - b * b;
      if (det > 0) edgeOf(this.edgeAt[3]! + (c * e - b * f) / det, this.edgeAt[4]! + (a * f - b * e) / det, this.edgeFlags, pu, pv, edgeNow);
    }
  }

  /**
   * The share of the sky's light the sky's openness leaves a camera-relative point with that face's normal, as the lit
   * programs take it (skyopen.ts): the ground's as the ground's, else at its height over the ground, with its foot
   * taken down where it `stands`; and under what stands overhead, on a tier with roofs (roof.ts), where it also sets the
   * light from the ground `bounce` for a pixel that is not the ground's, which its caller puts back once the pixel is lit.
   */
  private readonly roomOpen: RoomOpen = (rx, rz, nx, ny, nz, over) => skyOpen(this.open, this.openWidth, this.openHeight, this.packet.frame, rx, rz, nx, ny, nz, over, 0);

  private opened(rx: number, ry: number, rz: number, nx: number, ny: number, nz: number, ground: boolean, stands: boolean): number {
    const p = this.packet;
    // The street lamp's light on the pixel, which `lit` adds, as a lit program's sunShadow finds it (lamp.ts).
    lampSees(p.frame, rx, ry, rz, nx, ny, nz);
    // An orb's light on it, where the tier's lit programs take it (orb-light.ts).
    orbSees(p.frame, p.lit && (ground ? p.tier.orb.ground : p.tier.orb.light), rx, ry, rz, nx, ny, nz);
    fireSees(p.frame, p.lit && p.tier.fires.lights > 0, rx, ry, rz, nx, ny, nz);
    fieldSees(p.frame, p.lit && p.tier.fields.line > (ground ? 0 : 1), rx, ry, rz);
    const contact = (ground || stands) && p.tier.contact ? contactAt(p.frame, rx, ry, rz, nx, ny, nz) : 1;
    const roofs = p.lit && p.tier.roofs && this.roofSide > 0;
    if (ground) return contact * skyOpen(this.open, this.openWidth, this.openHeight, p.frame, rx, rz, 0, 1, 0, 0, 0) * (roofs ? roofOpen(this.roof, this.roofSide, p.frame, rx, rz, 0, 1, 0, 0) : 1);
    const over = overGround(this.hf, COARSE, p.frame, p.camY, rx, ry, rz);
    const roof = roofs ? roofOpen(this.roof, this.roofSide, p.frame, rx, rz, nx, ny, nz, over) : 1;
    if (roofs) roofBounce(bounce, this.roof, this.roofSide, p.frame, rx, rz, nx, ny, nz, over);
    return contact * skyOpen(this.open, this.openWidth, this.openHeight, p.frame, rx, rz, nx, ny, nz, over, stands ? 1 : 0) * roof;
  }

  /**
   * A lit frame's dome where nothing is drawn yet, as its program draws it: through each pixel's middle, the view's
   * direction from the inverse of the rows of `viewProj` that give x, y and w, and the sky table there. Under water,
   * the fog's colour. A pixel's dome is kept until the view, the frame block, the fog or the table change.
   */
  private dome(p: FramePacket): void {
    const key = this.domeKey;
    let same = this.domeColor.length === this.color.length && this.domeTable === this.skyTable;
    this.domeTable = this.skyTable;
    const take = (at: number, v: number): void => {
      if (key[at] !== v) same = false;
      key[at] = v;
    };
    for (let i = 0; i < 16; i++) take(i, p.viewProj[i]!);
    for (let i = 0; i < FRAME.ends; i++) take(16 + i, p.frame[i]!);
    [p.sky[0]!, p.sky[1]!, p.sky[2]!, p.fogStart, p.fogEnd].forEach((v, i) => take(16 + FRAME.ends + i, v));
    for (let i = 0; i < EYE_FLOATS * EYE_SLOTS; i++) take(16 + FRAME.ends + 5 + i, p.frame[FRAME.eyes + i]!);
    for (let i = 0; i < DRY_LANES * 4; i++) take(16 + FRAME.ends + 5 + EYE_FLOATS * EYE_SLOTS + i, p.frame[DRY_AT + i]!);
    if (!same) {
      if (this.domeColor.length !== this.color.length) this.domeColor = new Uint8ClampedArray(this.color.length);
      this.domeDone = new Uint8Array(this.width * this.height);
      const m = p.viewProj;
      // Rows x, y and w of the view and projection, and the inverse of the three by three they make, by its cofactors.
      const a = m[0]!, b = m[4]!, c = m[8]!, d = m[1]!, e = m[5]!, f = m[9]!, g = m[3]!, h = m[7]!, k = m[11]!;
      const inv = this.domeInverse;
      inv.set([e * k - f * h, c * h - b * k, b * f - c * e, f * g - d * k, a * k - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d]);
      const det = a * inv[0]! + b * inv[3]! + c * inv[6]!;
      for (let i = 0; i < 9; i++) inv[i]! /= det;
    }
    const inv = this.domeInverse;
    const under = p.frame[FRAME.eyeHeight]! < 0, dry = dryHeld(p.frame);
    // The storm over an instrument is lit as the dome lights its clouds, and read as finely as a pixel spans.
    const lights = p.lit ? cloudLights(p.frame, this.skyTable, this.sun) : null;
    const storm: StormLit | undefined = lights ? { way: lights.way, relief: lights.relief, lit: (o, thick, relief, d, behind) => cloudLit(o, thick, STORM_DEPTH, relief, 0, d, behind, lights) } : undefined;
    const px = (2 * Math.hypot(inv[1]!, inv[4]!, inv[7]!)) / (this.height * Math.hypot(inv[2]!, inv[5]!, inv[8]!));
    let streaked = false;
    for (let k = 0; k < DROP_STREAKS; k++) if (p.frame[DROPS_AT + k * 8 + 3]! > 0) streaked = true;
    for (let at = 0; at < this.width * this.height; at++) {
      if (this.depth[at] !== Infinity) continue;
      const o = at * 4;
      if (this.domeDone[at] === 0) {
        this.domeDone[at] = 1;
        const nx = (((at % this.width) + 0.5) / this.width) * 2 - 1, ny = 1 - ((Math.floor(at / this.width) + 0.5) / this.height) * 2;
        for (let i = 0; i < 3; i++) reflected[i] = inv[i * 3]! * nx + inv[i * 3 + 1]! * ny + inv[i * 3 + 2]!;
        const l = Math.hypot(reflected[0]!, reflected[1]!, reflected[2]!);
        for (let i = 0; i < 3; i++) reflected[i]! /= l;
        // Where a dry shell is held, the water the way crosses to no end (dry-path.ts), as the dome's program has it.
        const water = dry ? drySkyFog(p.frame, reflected[0]!, reflected[1]!, reflected[2]!) : -1;
        if (water >= 1 || (water < 0 && under)) for (let i = 0; i < 3; i++) this.domeColor[o + i] = (water < 0 ? p.sky[i]! : p.frame[DRY_SHOWN + i]!) * 255;
        else {
          skyFrom(mirrored, p.frame, reflected, this.look);
          if (p.lit) {
            const exposure = p.frame[FRAME.exposure]!;
            if (p.frame[FRAME.eyes + 3]! > 0 && exposure > 0) {
              albedo2.fill(0);
              for (let i = 0; i < 3; i++) eyeBehind[i] = mirrored[i]! * exposure;
              const transmission = eyeRadiance(p.frame, reflected, albedo2, eyeBehind, undefined, storm, px);
              for (let i = 0; i < 3; i++) mirrored[i] = mirrored[i]! * transmission + albedo2[i]! / exposure;
            }
            // A supply drop's cast crossing the sky (supply-sky.ts), as the dome adds it.
            if (streaked && exposure > 0) {
              dropStreaks(p.frame, reflected[0]!, reflected[1]!, reflected[2]!, px, energy);
              for (let i = 0; i < 3; i++) mirrored[i]! += energy[i]! / exposure;
            }
            shown(rgb, mirrored, 0, p);
          } else {
            albedo2.fill(0);
            const transmission = eyeRadiance(p.frame, reflected, albedo2, p.sky, 2, undefined, px);
            if (streaked) {
              dropStreaks(p.frame, reflected[0]!, reflected[1]!, reflected[2]!, px, energy);
              for (let i = 0; i < 3; i++) albedo2[i]! += energy[i]!;
            }
            for (let i = 0; i < 3; i++) rgb[i] = 1 - (1 - p.sky[i]! * transmission) * Math.exp(-albedo2[i]!);
          }
          if (water > 0) for (let i = 0; i < 3; i++) rgb[i] = rgb[i]! + (p.frame[DRY_SHOWN + i]! - rgb[i]!) * water;
          for (let i = 0; i < 3; i++) this.domeColor[o + i] = rgb[i]! * 255;
        }
      }
      for (let i = 0; i < 3; i++) this.color[o + i] = this.domeColor[o + i]!;
    }
  }

  /**
   * Begins a step with its projection and depth range after drawing any terrain left over from the previous step. The viewer's own body draws over everything so far, with its
   * own near plane. With `tiles`, draws the step's terrain tiles in its range where `groundAt` puts them.
   */
  private step(p: FramePacket, s: number, tiles = false): void {
    if (this.groundLeft) this.terrain(p, tiles ? s : s - 1);
    this.groundLeft = false;
    if (tiles) return;
    if (s === STEP_BODY && p.mirageCount) this.mirage(p);
    this.projection(p, s);
    // On a lit frame what is opaque is shaded, and the dome goes where it left the sky, before anything is seen through.
    if (s === STEP_FAR_SEE && (p.lit || p.frame[FRAME.eyes+3]! > 0)) {
      if (p.lit) this.resolve();
      this.dome(p);
    }
    if (s === STEP_BODY) this.depth.fill(Infinity);
    this.groundLeft = s <= STEP_FAR;
  }

  /** The matrices and depth ranges of the scene and its mirage cards. */
  private projection(p: FramePacket, s: number): void {
    const split = p.split > 0 && s !== STEP_BODY;
    const far = s === STEP_FAR || s === STEP_FAR_SEE;
    this.matrix = s === STEP_BODY ? p.nearViewProj : far ? p.farViewProj : p.viewProj;
    // Camera-relative positions on the near plane project to z = -w.
    const m = this.matrix, scale = m[2]! * m[3]! + m[6]! * m[7]! + m[10]! * m[11]!;
    this.nearClip = -m[14]! / (1 + scale);
    this.farClip = split && !far ? p.split : Infinity;
    this.depthScale = split ? 0.5 : 1;
    this.depthShift = split ? (far ? 0.5 : -0.5) : 0;
    this.from = s === STEP_FAR_SEE ? p.split : 0;
  }

  /** What a pixel at depth `z` after the projection keeps (`depth`). */
  private stored(z: number): number {
    const d = z * this.depthScale + this.depthShift;
    return this.depthBits > 0 ? Math.round((d + 1) * this.depthSteps) : d;
  }

  /**
   * Clips a polygon of `count` corners, `stride` numbers apart in `src` and each a camera-relative position first, to the
   * step's view depths. The first `carried` numbers of a corner are carried to where an edge is cut. Writes the corners
   * left `outStride` apart to `out` and returns how many there are.
   */
  private clip(src: Float64Array, count: number, stride: number, carried: number, out: Float64Array, outStride: number): number {
    const n = this.cut(src, count, stride, carried, out, outStride, this.nearClip, 1);
    if (this.farClip === Infinity || n < 3) return n;
    const spare = this.cutScratch;
    // The whole of `out`, which is never longer than the scratch: a view of its first corners would be made per triangle.
    spare.set(out);
    return this.cut(spare, n, outStride, carried, out, outStride, this.farClip, -1);
  }

  /** One plane of `clip`: keeps what lies past view depth `plane` when `side` is 1, and what lies short of it when -1. */
  private cut(src: Float64Array, count: number, stride: number, carried: number, out: Float64Array, outStride: number, plane: number, side: number): number {
    const m = this.matrix;
    let n = 0;
    for (let i = 0; i < count; i++) {
      const a = i * stride;
      const b = ((i + 1) % count) * stride;
      const w0 = m[3]! * src[a]! + m[7]! * src[a + 1]! + m[11]! * src[a + 2]!;
      const w1 = m[3]! * src[b]! + m[7]! * src[b + 1]! + m[11]! * src[b + 2]!;
      const in0 = (w0 - plane) * side > 0;
      if (in0) {
        for (let k = 0; k < carried; k++) out[n * outStride + k] = src[a + k]!;
        n++;
      }
      if (in0 !== (w1 - plane) * side > 0) {
        const t = (plane - w0) / (w1 - w0);
        for (let k = 0; k < carried; k++) out[n * outStride + k] = src[a + k]! + (src[b + k]! - src[a + k]!) * t;
        n++;
      }
    }
    return n;
  }

  /** The terrain tiles in depth range `range`. */
  private terrain(p: FramePacket, range: number): void {
    const hf = this.hf;
    this.fade = this.hand = this.bone = 0;
    this.plain = false;
    this.finishRow = 0;
    this.drawing = -1;
    this.transfer = -Infinity;
    this.fell.mode = 0;
    const row = TILE_QUADS + 1;
    const pos = new Float32Array(row * row * 3);
    const tint = new Uint8Array(row * row);
    // On a lit frame each vertex has the normal the ground is lit by, from the picture its tile reads.
    const normals = p.lit ? new Float64Array(row * row * 3) : null;
    const size = groundSize(hf);
    for (let t = 0; t < p.tileCount; t++) {
      if ((p.tilePass[t]! & (1 << range)) === 0) continue;
      const stride = p.tiles[t * 4 + 3]!;
      const i0 = p.tileOrigin[t * 2]!;
      const j0 = p.tileOrigin[t * 2 + 1]!;
      tilePicture(p, t, size, this.picture);
      for (let gz = 0; gz < row; gz++) {
        for (let gx = 0; gx < row; gx++) {
          const i = Math.min(i0 + gx * stride, hf.nx - 1);
          const j = Math.min(j0 + gz * stride, hf.nz - 1);
          const k = gz * row + gx;
          pos[k * 3] = i * hf.cell - p.camX;
          pos[k * 3 + 1] = hf.sample(i, j) - p.camY;
          pos[k * 3 + 2] = j * hf.cell - p.camZ;
          tint[k] = hf.tintOf(i, j);
          if (normals) groundNormal(hf, this.picture, i, j, stride, normals, k * 3);
        }
      }
      this.groundNormals = normals;
      for (let gz = 0; gz < TILE_QUADS; gz++) {
        for (let gx = 0; gx < TILE_QUADS; gx++) {
          const a = gz * row + gx;
          const b = a + 1;
          const c = a + row;
          const d = c + 1;
          // Both triangles of a quad take the colour of its first corner.
          this.triangle(pos, d, b, a, tint[a]!, false, PICK_TERRAIN, 0);
          this.triangle(pos, c, d, a, tint[a]!, false, PICK_TERRAIN, 0);
        }
      }
    }
    this.groundNormals = null;
  }

  private draw(p: FramePacket, d: number): void {
    this.drawing = d;
    this.transfer = (p.drawFlags[d]! & DRAW_SKINNED) !== 0 && p.drawOffset[d * 3 + 1] === 1 ? p.drawOffset[d * 3 + 2]! : -Infinity;
    this.fell.mode = 0;
    this.onStatic = false;
    this.farProgram = p.drawFade[d] !== 0 || p.drawHand[d] !== 0;
    [this.hand, this.handFrom, this.handTo] = [p.drawHand[d]!, p.frame[FRAME.handFrom]!, p.frame[FRAME.handTo]!];
    this.swap = p.drawSwap[d]!;
    for (let k = 0; k < 4; k++) {
      this.digit[k] = p.drawDigit[d * 4 + k]!;
      this.digit[4 + k] = p.drawDigitBall[d * 4 + k]!;
    }
    this.digitOn = this.digit[3]! > 0;
    if ((p.drawFlags[d]! & DRAW_DETAILS) !== 0) return this.details(p, p.drawFirst[d]!, p.drawInstances[d]!, (p.drawFlags[d]! & DRAW_BLEND) !== 0);
    // Screens on props are left out: their light's twin is render/screen-shade.ts faceLight.
    if ((p.drawFlags[d]! & DRAW_SCREENS) !== 0) return;
    if ((p.drawFlags[d]! & DRAW_FIELD) === DRAW_FIELD) return this.field(p, d);
    if ((p.drawFlags[d]! & DRAW_SPLASH) === DRAW_SPLASH) return this.splash(p, d);
    if ((p.drawFlags[d]! & DRAW_FIRE) !== 0) return this.fire(p, d);
    if ((p.drawFlags[d]! & DRAW_PULLED) !== 0) return this.pulled(p, d);
    if ((p.drawFlags[d]! & DRAW_TEXTURED) !== 0) return this.textured(p, d);
    const meshIndex = p.drawMesh[d]!;
    const lod = this.decode(meshIndex, p.drawLod[d]!, p.drawSlot[d]!);
    this.fell.begin(p.drawFell, d, lod.positions);
    const transient = p.drawBuffer[d] === TRANSIENT_BUFFER;
    const buffer = transient ? null : this.buffers.get(p.drawBuffer[d]!);
    if (!transient && !buffer) throw new Error(`draw ${d} uses buffer ${p.drawBuffer[d]} which was never uploaded`);
    const data = transient ? p.transient : buffer!.data;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const ox = p.drawOffset[d * 3]!;
    const oy = p.drawOffset[d * 3 + 1]!;
    const oz = p.drawOffset[d * 3 + 2]!;
    const n = lod.positions.length / 3;
    if (this.scratch.length < n * 3) this.scratch = new Float32Array(n * 3);
    const out = this.scratch;
    const skinned = (p.drawFlags[d]! & DRAW_SKINNED) !== 0;
    const one = (p.drawFlags[d]! & DRAW_ONE_BONE) !== 0;
    const sized = (p.drawFlags[d]! & DRAW_SIZED) !== 0;
    const piece = (p.drawFlags[d]! & DRAW_PIECE) !== 0;
    this.plain = (p.drawFlags[d]! & DRAW_PLAIN) !== 0 || (p.lit && (p.drawFlags[d]! & (DRAW_SIZED | DRAW_PULLED)) !== 0);
    this.finishRow = (p.drawFlags[d]! & DRAW_PLAIN) !== 0 ? this.finish.row[p.drawMesh[d]!]! : 0;
    this.fade = p.drawFade[d]!;
    this.fadeShare = p.drawBuffer[d] === CITY_BUFFER && p.cityFade > 0 ? p.cityFade : p.frame[FRAME.fade]!;
    // Far blocks, the far city and a landmark's far mesh short of where their reach fades draw with no fade, and are far all the same.
    const far = this.fade !== 0 || p.drawBuffer[d] === FAR_BUFFER || p.drawBuffer[d] === CITY_BUFFER || p.drawBuffer[d] === LANDMARK_BUFFER;
    const weathers = p.lit && p.tier.finish === "full" && !skinned && p.drawFade[d] === 0 && p.drawHand[d] === 0;
    const packedFixture = p.drawFixture[d] === -1;
    const meshFixture = p.drawFixture[d]!;
    const bones = p.bones;
    for (let k = 0; k < p.drawInstances[d]!; k++) {
      const inst = p.drawFirst[d]! + k;
      const at = inst * INSTANCE_BYTES;
      const sway = sized && !skinned ? data[at + 18]! : 0;
      const marked = piece && (data[at + 17]! & TEK_WALL_INSTANCE) !== 0;
      this.tekMask = marked ? data[at + 15]! : 0;
      this.tekAmount = marked ? data[at + 16]! / 255 : 0;
      this.fell.place(data, at, ox, oy, oz, bones);
      if (skinned) {
        // Each vertex follows one bone of this instance's body, or with DRAW_ONE_BONE its bone of the pose it stands in and then its first.
        const first = view.getUint16(at + 12, true);
        const px = view.getFloat32(at, true), py = view.getFloat32(at + 4, true), pz = view.getFloat32(at + 8, true);
        for (let v = 0; v < n; v++) {
          let m: ArrayLike<number> = bones, b = (first + lod.bones[v]!) * BONE_FLOATS;
          if (one) {
            standing(bones, ox, lod.bones[v]!, first, stood);
            m = stood;
            b = 0;
          }
          const lx = lod.positions[v * 3]! + px, ly = lod.positions[v * 3 + 1]! + py, lz = lod.positions[v * 3 + 2]! + pz;
          out[v * 3] = m[b]! * lx + m[b + 1]! * ly + m[b + 2]! * lz + m[b + 3]!;
          out[v * 3 + 1] = m[b + 4]! * lx + m[b + 5]! * ly + m[b + 6]! * lz + m[b + 7]!;
          out[v * 3 + 2] = m[b + 8]! * lx + m[b + 9]! * ly + m[b + 10]! * lz + m[b + 11]!;
        }
      } else {
        // As FLAT_MESH_VERTEX's pieceFit: a built piece is turned by its basis, and its ends and sides give way.
        const fit = piece ? this.pieceFit : null;
        fit?.begin(p.frameTables.get(p.drawBuffer[d]!), data, at);
        const yaw = (view.getUint16(at + 12, true) / 65536) * Math.PI * 2;
        const s = fit ? fit.s : Math.sin(yaw);
        const c = fit ? fit.c : Math.cos(yaw);
        const ix = view.getFloat32(at, true) + ox;
        const iy = view.getFloat32(at + 4, true) + oy;
        const iz = view.getFloat32(at + 8, true) + oz;
        this.handAt = Math.hypot(ix, iy, iz);
        // The flat program weathers a near static, which a far or handed-over draw's program does not (programs.ts drawProgram).
        if (weathers) {
          [this.ownC, this.ownS] = [c, s];
          this.ownAt.set([ix, iy, iz]);
          this.onStatic = true;
        }
        const k = sized ? data[at + 14 + SIZE_REGION]! / SIZE_UNITS : 1;
        const bend = this.bendOf(p.drawFlags[d]!, p.drawBuffer[d]!, inst), b = this.bentFlat;
        for (let v = 0; v < n; v++) {
          let lx = lod.positions[v * 3]! * k, ly = lod.positions[v * 3 + 1]! * k, lz = lod.positions[v * 3 + 2]! * k;
          if (bend) {
            bendVertex(b, bend, lx, ly, lz, 0, 1, 0, 1, 0, 0);
            lx = b[0]!;
            ly = b[1]!;
            lz = b[2]!;
          }
          if (fit) {
            fit.vertex(lx, ly, lz);
            lx = fit.x;
            ly = fit.y;
            lz = fit.z;
          }
          out[v * 3] = c * lx + s * lz + ix;
          out[v * 3 + 1] = ly + iy;
          out[v * 3 + 2] = -s * lx + c * lz + iz;
          if (sway) swayVertex(out, v, ly, sway);
        }
      }
      const kind = far ? PICK_FAR : transient ? PICK_ENTITY : PICK_STRUCTURE;
      const id = far ? p.drawSlot[d]! : transient ? p.transientIds[inst]! : p.drawBuffer[d]! * 65536 + buffer!.slots[inst]!;
      const ranged = (p.drawFlags[d]! & DRAW_RANGED) !== 0;
      const [from, end] = ranged ? [p.drawFirstIndex[d]!, p.drawFirstIndex[d]! + p.drawIndexCount[d]!] : [0, lod.indices.length];
      if (end > lod.indices.length) throw new Error(`draw ${d} runs past the indices of its level`);
      // A near chunk's mesh is drawn by its pieces' states: the nine rows its chunk is given (pieces.ts).
      const rows = (p.pieceRowOf.get(p.drawBuffer[d]!) ?? 0) * 9;
      const tint = p.drawTint[d * 2]!;
      for (let t = from; t < end; t += 3) {
        const last = lod.indices[t + 2]!;
        let color = lod.colors[last]!;
        const word = lod.piece ? lod.piece[last]! : 0;
        if (word !== 0 && !pieceShown(p.pieces, p.pieceRows, rows, word)) continue;
        // As ownVertex's vMade: a near chunk's piece's material, but on a face in the core's colour, and over it its wear.
        this.made = piece ? (data[at + PIECE_STATE_AT]! & PIECE_STAGE) << WEAR_OVER_MADE : word !== 0 ? (color === SPALL_PALETTE ? 0 : pieceMade(p.pieces, p.pieceRows, rows, word)) | (pieceWear(p.pieces, p.pieceRows, rows, word) << WEAR_OVER_MADE) : !skinned && color >= REGION_BASE && data[at + 18] === MADE_MARK ? data[at + 19]! : 0;
        // As ownVertex's piece bits: a face that wears the piece's material is read in the piece's frame, by its seed.
        const material = piece ? data[at + PIECE_MADE_AT]! & PIECE_MADE_BITS : 0;
        const finish = material === TEK_FIELD || (lod.bones[last]! & FACE_WEARS) !== 0;
        const plain = material === TEK_FIELD ? color < REGION_BASE && color !== TEK_RAIL_COLOUR : (lod.bones[last]! & FACE_PLAIN) !== 0;
        const solid = material === TEK_FIELD && (lod.bones[last]! & FACE_PLAIN) !== 0;
        const inlay = solid && color === TEK_INLAY_COLOUR;
        const worn = color >= REGION_BASE || finish ? material : 0;
        this.made |= worn;
        this.pieceBits = worn === 0 ? 0 : PIECE_OWN | (plain ? PIECE_PLAIN : 0) | (solid ? PIECE_ALLOY : 0) | (color >= REGION_BASE || inlay ? 0 : PIECE_FIXED) | (pieceSeed(view.getUint32(at, true), view.getUint32(at + 4, true), view.getUint32(at + 8, true)) << PIECE_SEED);
        if (piece && color < REGION_BASE && (lod.bones[last]! & FACE_WEARS) !== 0) this.pieceBits += (data[at + 14]! + 1) * 65536;
        if (color >= REGION_BASE) color = sway && color === REGION_BASE + 4 ? 0 : data[at + 14 + color - REGION_BASE]!;
        // As FLAT_MESH_VERTEX's uOneColor: a piece about to be built is one colour.
        if (tint > 0) color = tint - 1;
        this.bone = skinned ? lod.bones[last]! + 1 : 0;
        this.edgeFlags = this.onStatic ? this.faceOf(out, lod.indices[t]!, lod.indices[t + 1]!, last, lod.bones) : 0;
        const fixture = fixtureFace(packedFixture ? lod.bones[last]! >>> 6 : meshFixture, color, lod.positions[last*3+1]!, lod.positions[last*3+2]!);
        this.triangle(out, lod.indices[t]!, lod.indices[t + 1]!, last, color, true, kind, id, (p.drawFlags[d]! & DRAW_BLEND) !== 0, fixture, (p.drawFlags[d]! & DRAW_TWO_SIDED) !== 0, p.drawBuffer[d] === CITY_BUFFER && (lod.bones[last]! & 128) !== 0, lod.colors[last] === REGION_BASE);
      }
    }
    this.tekMask = this.tekAmount = 0;
  }

  /** A DRAW_FIELD draw: its shell as the field program draws it (client/core/render/field-shell.ts). */
  private field(p: FramePacket, d: number): void {
    const lod = this.decode(p.drawMesh[d]!, p.drawLod[d]!, p.drawSlot[d]!);
    const target: FireTarget = { width: this.width, height: this.height, color: this.color, depth: this.depth, matrix: this.matrix, near: this.nearClip, far: this.farClip, from: this.from, stored: (z) => this.stored(z) };
    const tint = p.drawGlow.subarray(d * 4, d * 4 + 4);
    for (let k = 0; k < p.drawInstances[d]!; k++) this.fragments += drawField(target, lod.positions, lod.colors, lod.indices, p.transient, p.drawFirst[d]! + k, p.frame, tint, !p.lit, false, p.fogStart, p.fogEnd);
  }

  /** A DRAW_FIRE draw: each instance as the fire program draws it (client/core/render/fire-light.ts), as a display shows its light. */
  private fire(p: FramePacket, d: number): void {
    const lod = this.decode(p.drawMesh[d]!, p.drawLod[d]!, p.drawSlot[d]!);
    const target: FireTarget = { width: this.width, height: this.height, color: this.color, depth: this.depth, matrix: this.matrix, near: this.nearClip, far: this.farClip, from: this.from, stored: (z) => this.stored(z) };
    const look: FireLook = { noise: p.tier.bursts.noise, target: false, env: { lit: p.lit, frame: p.frame, sun: p.sun, light: p.light } };
    const fx = p.drawEffect, o = d * 4;
    for (let k = 0; k < p.drawInstances[d]!; k++) this.fragments += drawFire(target, lod.positions, lod.colors, lod.indices, fx[o]!, p.transient, (p.drawFirst[d]! + k) * INSTANCE_BYTES, fx[o + 1]!, look, fx[o + 2]!, fx[o + 3]!);
  }


  /** A DRAW_SPLASH draw: each instance as the splash program draws it (client/core/render/splash-meshes.ts). */
  private splash(p: FramePacket, d: number): void {
    const lod = this.decode(p.drawMesh[d]!, p.drawLod[d]!, p.drawSlot[d]!);
    const target: FireTarget = { width: this.width, height: this.height, color: this.color, depth: this.depth, matrix: this.matrix, near: this.nearClip, far: this.farClip, from: this.from, stored: (z) => this.stored(z) };
    // A pixel's width in radians: the projection's row for y is a unit vector over the tangent of half the view.
    const m = this.matrix, pixelAngle = 2 / (this.height * Math.hypot(m[1]!, m[5]!, m[9]!));
    for (let k = 0; k < p.drawInstances[d]!; k++) this.fragments += drawSplash(target, lod.positions, lod.colors, lod.indices, p.drawEffect[d * 4]!, p.transient, (p.drawFirst[d]! + k) * INSTANCE_BYTES, p, this.look, pixelAngle);
  }

  private mirage(p: FramePacket): void {
    if (!p.frame[MIRAGE_AT]) return;
    const air = this.air ??= new MiragePicture(this.width, this.height);
    air.clear();
    const ranges = p.frame[MIRAGE_AT]!;
    if (ranges & 2) {
      this.projection(p, STEP_FAR_SEE);
      this.nearClip = p.split;
      this.details(p, p.mirageFirst, p.mirageCount, true, air);
    }
    if (ranges & 1) {
      this.projection(p, STEP_NEAR_SEE);
      this.details(p, p.mirageFirst, p.mirageCount, true, air);
    }
  }

  /**
   * A DRAW_DETAILS draw: each particle's card as the details program draws it (client/core/render/detailtext.ts). Its
   * picture is read from the atlas at the level each pixel's footprint asks for. A cut-out pixel is kept by its middle,
   * as any cut-out's is; `cover` is a half where the picture's edge crosses it.
   */
  private details(p: FramePacket, first: number, count: number, blend: boolean, air?: MiragePicture): void {
    const [f, words] = [p.details, p.detailWords];
    const side = this.pack.header.details?.atlas.side ?? CELL;
    const atlas = detailsAtlas(this.pack);
    const cells = side / CELL;
    const firstMip = this.pack.header.details?.atlas.firstMip ?? 0;
    const [W, H, m] = [this.width, this.height, this.matrix];
    const src = this.quad;
    const poly = this.wide;
    const texel = [0, 0, 0, 0];
    const shape = [0, 0, 0];
    const optics = new Float64Array(2);
    const lens = new Float64Array(3);
    const [right, below] = [[0, 0], [0, 0]];
    const exposure = p.frame[FRAME.exposure]!;
    for (let k = 0; k < count; k++) {
      const o = (first + k) * DETAIL_FLOATS;
      const misc = words[o + DETAIL.misc]!;
      const [cell, flags, shows, grey] = [misc & 255, (misc >>> 8) & 255, ((misc >>> 16) & 255) / 255, (misc >>> 24) / 255];
      const [a, b] = [words[o + DETAIL.colourA]!, words[o + DETAIL.colourB]!];
      const half = Math.hypot(f[o + DETAIL.along]!, f[o + DETAIL.along + 1]!, f[o + DETAIL.along + 2]!);
      const wide = flags === DETAIL_TEK ? Math.hypot(f[o + DETAIL.across]!, f[o + DETAIL.across + 2]!) : 0;
      // The corners in turn round the card, each its place and its corner.
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([cx, cy], c) => {
        const width = flags === DETAIL_GLASS && cy! > 0 ? f[o + DETAIL.floor]! : 1;
        for (let i = 0; i < 3; i++) src[c * 5 + i] = f[o + DETAIL.middle + i]! + cx! * width * f[o + DETAIL.across + i]! + cy! * f[o + DETAIL.along + i]!;
        [src[c * 5 + 3], src[c * 5 + 4]] = [cx!, cy!];
      });
      const count = this.clip(src, 4, 5, 5, poly, 9);
      if (count < 3) continue;
      for (let i = 0; i < count; i++) {
        const [x, y, z] = [poly[i * 9]!, poly[i * 9 + 1]!, poly[i * 9 + 2]!];
        const w = m[3]! * x + m[7]! * y + m[11]! * z;
        poly[i * 9 + 5] = (((m[0]! * x + m[4]! * y + m[8]! * z) / w) * 0.5 + 0.5) * W;
        poly[i * 9 + 6] = (0.5 - ((m[1]! * x + m[5]! * y + m[9]! * z) / w) * 0.5) * H;
        poly[i * 9 + 7] = 1 / w;
        poly[i * 9 + 8] = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / w;
      }
      // Its normal, turned to the eye.
      const [ax, ay, az, bx, by, bz] = [f[o + DETAIL.along]!, f[o + DETAIL.along + 1]!, f[o + DETAIL.along + 2]!, f[o + DETAIL.across]!, f[o + DETAIL.across + 1]!, f[o + DETAIL.across + 2]!];
      let [nx, ny, nz] = [by * az - bz * ay, bz * ax - bx * az, bx * ay - by * ax];
      const nl = Math.hypot(nx, ny, nz) || 1;
      [nx, ny, nz] = [nx / nl, ny / nl, nz / nl];
      for (let t = 1; t + 1 < count; t++) {
        const [v0, v1, v2] = [0, t * 9, (t + 1) * 9];
        const [px0, py0, px1, py1, px2, py2] = [poly[v0 + 5]!, poly[v0 + 6]!, poly[v1 + 5]!, poly[v1 + 6]!, poly[v2 + 5]!, poly[v2 + 6]!];
        const area = (px1 - px0) * (py2 - py0) - (px2 - px0) * (py1 - py0);
        if (area === 0) continue;
        this.trianglesDrawn++;
        for (let py = Math.max(0, Math.floor(Math.min(py0, py1, py2))); py <= Math.min(H - 1, Math.ceil(Math.max(py0, py1, py2))); py++) {
          for (let px = Math.max(0, Math.floor(Math.min(px0, px1, px2))); px <= Math.min(W - 1, Math.ceil(Math.max(px0, px1, px2))); px++) {
            const [fx, fy] = [px + 0.5, py + 0.5];
            const e0 = ((px1 - fx) * (py2 - fy) - (px2 - fx) * (py1 - fy)) / area;
            const e1 = ((px2 - fx) * (py0 - fy) - (px0 - fx) * (py2 - fy)) / area;
            const e2 = 1 - e0 - e1;
            if (e0 < 0 || e1 < 0 || e2 < 0) continue;
            const at = py * W + px;
            const z = this.stored(e0 * poly[v0 + 8]! + e1 * poly[v1 + 8]! + e2 * poly[v2 + 8]!);
            if (z >= this.depth[at]!) continue;
            const [q0, q1, q2] = [e0 * poly[v0 + 7]!, e1 * poly[v1 + 7]!, e2 * poly[v2 + 7]!];
            const qs = 1 / (q0 + q1 + q2);
            if (blend && flags !== DETAIL_DIGITS && (flags & (DETAIL_ROTOR | DETAIL_LAMP | DETAIL_POOL)) !== 0 && qs < this.from) continue;
            const carry = (j: number): number => (q0 * poly[v0 + j]! + q1 * poly[v1 + j]! + q2 * poly[v2 + j]!) * qs;
            const [rx, ry, rz, cx, cy] = [carry(0), carry(1), carry(2), carry(3), carry(4)];
            if (air) {
              const win = p.window;
              if (win[2]! > 0 && (fx / W < win[0]! || fx / W > win[2]! || 1 - fy / H < win[1]! || 1 - fy / H > win[3]!)) continue;
              air.fragment(at, cx, cy, grey > 0.5, (a & 255) / 255, shows, p.frame[MIRAGE_AT + 1]!, p.frame[MIRAGE_AT + 2]!);
              continue;
            }
            // The level the pixel's footprint in the picture asks for, from the corner a pixel right and a pixel down, as derivatives give it.
            const corner = (gx: number, gy: number, out: number[]): void => {
              const g0 = ((px1 - gx) * (py2 - gy) - (px2 - gx) * (py1 - gy)) / area;
              const g1 = ((px2 - gx) * (py0 - gy) - (px0 - gx) * (py2 - gy)) / area;
              const [w0, w1, w2] = [g0 * poly[v0 + 7]!, g1 * poly[v1 + 7]!, (1 - g0 - g1) * poly[v2 + 7]!];
              const ws = 1 / (w0 + w1 + w2);
              out[0] = (w0 * poly[v0 + 3]! + w1 * poly[v1 + 3]! + w2 * poly[v2 + 3]!) * ws;
              out[1] = (w0 * poly[v0 + 4]! + w1 * poly[v1 + 4]! + w2 * poly[v2 + 4]!) * ws;
            };
            corner(fx + 1, fy, right);
            corner(fx, fy + 1, below);
            const footprint = (Math.max(Math.hypot(right[0]! - cx, right[1]! - cy), Math.hypot(below[0]! - cx, below[1]! - cy)) * CELL) / 2;
            const level = Math.min(MOST_LOD, Math.max(0, Math.log2(Math.max(footprint, 1e-6))));
            if (flags === DETAIL_MATRIX) {
              const packed = f[o + DETAIL.floor]!;
              let alpha = shows;
              if (packed >= 0) {
                const u = cx * 2.5 + 2, v = -cy * 3.5 + 3, x = Math.floor(u), y = Math.floor(v);
                const dot = (i: number, j: number) => i < 0 || i > 4 || j < 0 || j > 6 ? 0 :
                  ((i < 3 ? b >>> (8 * i) : packed >>> (7 * (i - 3))) >>> j) & 1;
                const weight = (t: number, span: number) => Math.min(1, Math.max(0, (t-.5)/Math.min(1, Math.max(.75, span))+.5));
                const a = weight(u-x, (Math.abs(right[0]!-cx)+Math.abs(below[0]!-cx))*2.5);
                const b0 = weight(v-y, (Math.abs(right[1]!-cy)+Math.abs(below[1]!-cy))*3.5);
                alpha *= (1-b0)*((1-a)*dot(x,y)+a*dot(x+1,y)) + b0*((1-a)*dot(x,y+1)+a*dot(x+1,y+1));
              }
              if (!alpha) continue;
              for (let c = 0; c < 3; c++) {
                rgb[c] = (a >>> (8*c)) & 255;
                light[c] = srgbToLinear(rgb[c]! / 255) / exposure;
              }
              if (p.lit) {
                shown(rgb, light, Math.hypot(rx, ry, rz), p, rx, ry, rz);
                for (let c = 0; c < 3; c++) rgb[c]! *= 255;
              }
              for (let c = 0; c < 3; c++) this.color[at * 4 + c]! += (rgb[c]! - this.color[at * 4 + c]!) * alpha;
              continue;
            }
            if (flags === DETAIL_DIGITS) {
              // A damage number (render/damage-numbers.ts), as both shaders draw it: its own colours, outlined, unlit.
              const pixel = Math.max(Math.hypot((right[0]! - cx) * halfWidth(b & 7), (right[1]! - cy) * HALF_HEIGHT), Math.hypot((below[0]! - cx) * halfWidth(b & 7), (below[1]! - cy) * HALF_HEIGHT));
              digitsOf(b, cx, cy, pixel, shape);
              const alpha = shape[0]! * shows;
              if (alpha < 0.004) continue;
              for (let c = 0; c < 3; c++) {
                // The shade on the fill's own value: linear on the lit tier, sRGB on low poly, as each shader has it.
                const fill = ((a >>> (c * 8)) & 255) / 255, line = OUTLINE_RGB[c]!;
                if (p.lit) light[c] = (srgbToLinear(line) * (1 - shape[1]!) + srgbToLinear(fill) * shape[2]! * shape[1]!) / exposure;
                else rgb[c] = (line * (1 - shape[1]!) + fill * shape[2]! * shape[1]!) * 255;
              }
              if (p.lit) {
                shown(rgb, light, Math.hypot(rx, ry, rz), p, rx, ry, rz);
                for (let c = 0; c < 3; c++) rgb[c]! *= 255;
              }
              for (let c = 0; c < 3; c++) this.color[at * 4 + c]! += (rgb[c]! - this.color[at * 4 + c]!) * alpha;
              continue;
            }
            if (flags === DETAIL_SWEEP) {
              const r = Math.hypot(cx, cy);
              const pixel = Math.max(0.002, Math.abs(Math.hypot(right[0]!, right[1]!) - r) + Math.abs(Math.hypot(below[0]!, below[1]!) - r));
              const rim = 1 - smoothStep(0.002, 0.007 + pixel, Math.abs(r - 0.985));
              const fill = (1 - smoothStep(0.96, 1, r)) * (0.025 + 0.055 * r * r);
              const jaw = smoothStep(0.65, 1, Math.abs(cx * cx - cy * cy));
              const alpha = (fill + (0.06 + 0.38 * jaw) * rim) * shows * smoothStep(0.4, 2, Math.hypot(rx, ry, rz));
              for (let c = 0; c < 3; c++) this.color[at * 4 + c]! += (((a >>> (8 * c)) & 255) - 0.15 * this.color[at * 4 + c]!) * alpha;
              continue;
            }
            if (flags === DETAIL_TEK) {
              const u = cx * wide + ((a & 65535) / 65535 - 0.5) * TEK_WALL.width;
              const v = cy * half + ((a >>> 16) / 65535 - 0.5) * TEK_WALL.height;
              const side = misc >>> 28;
              const dx = u + (side === 1 ? -3 : side === 2 ? 3 : 0) - ((b & 65535) / 65535 - 0.5) * TEK_WALL.width;
              const dy = v + (side === 3 ? -3 : side === 4 ? 3 : 0) - ((b >>> 16) / 65535 - 0.5) * TEK_WALL.height;
              const pixel = Math.max(Math.hypot((right[0]! - cx) * wide, (right[1]! - cy) * half), Math.hypot((below[0]! - cx) * wide, (below[1]! - cy) * half));
              rippleOf(shape, u, v, dx, dy, f[o + DETAIL.floor]!, pixel, (misc >>> 24) & 15);
              const keep = 1 - shows * shape[3]!;
              for (let c = 0; c < 3; c++) this.color[at * 4 + c] = this.color[at * 4 + c]! * keep + 255 * shows * shape[c]!;
              continue;
            }
            if (flags === DETAIL_BEACON) {
              beaconLight(cx, cy, grey, shape);
              const alpha = shows * shape[0]!;
              for (let c = 0; c < 3; c++) {
                const tint = (a >>> (c * 8)) & 255;
                const light = tint + (255 - tint) * shape[1]!;
                this.color[at * 4 + c]! += alpha * (light - 0.5 * this.color[at * 4 + c]!);
              }
              continue;
            }
            if (flags === DETAIL_GLOW) {
              // Light with no surface: added over what is there, and hiding none of it.
              poolOf(cx, cy, shape);
              const alpha = shape[0]! * shows;
              for (let c = 0; c < 3; c++) {
                const tint = ((a >>> (c * 8)) & 255) / 255;
                this.color[at * 4 + c]! += 255 * (1 - Math.exp(-(p.lit ? srgbToLinear(tint) : tint) * grey * (255 / GLOW_STEPS))) * alpha;
              }
              continue;
            }
            if (flags === DETAIL_SCORCH && p.lit) {
              // A scorch takes light from what it lies on and gives none.
              const transmission = 1 - 0.9 * scorchOf(cx, cy, (b & 255) / 255) * shows;
              for (let c = 0; c < 3; c++) this.color[at * 4 + c]! *= transmission;
              continue;
            }
            if (flags === DETAIL_SMOKE && p.lit) {
              // A ball of smoke, or a length of a rope of it, lit on the side the sun is (detailtext.ts): no shadow is looked up here.
              const stretch = (grey * 255) / SMOKE_STEPS;
              smokeOf(cx, cy, (b & 255) / 255, shape, stretch, ((b >>> 8) & 255) / 255, smokeBillows(p.tier));
              const alpha = shape[0]! * shows * Math.min(1, Math.max(0, (ry - f[o + DETAIL.floor]!) / (0.5 * half)));
              if (alpha < 0.004) continue;
              const wide = Math.hypot(bx, by, bz) || 1, dist = Math.hypot(rx, ry, rz);
              const along = stretch > 1.5 ? 0 : cy / (half || 1);
              let [ux, uy, uz] = [(cx * bx) / wide + along * ax, (cx * by) / wide + along * ay, (cx * bz) / wide + along * az];
              const out = Math.sqrt(Math.max(0, 1 - ux * ux - uy * uy - uz * uz));
              [ux, uy, uz] = [ux - (rx / dist) * out, uy - (ry / dist) * out, uz - (rz / dist) * out];
              const ul = Math.hypot(ux, uy, uz) || 1;
              const fr = p.frame;
              const sun = Math.min(1, Math.max(0, 0.5 + (0.5 * (ux * fr[FRAME.sun]! + uy * fr[FRAME.sun + 1]! + uz * fr[FRAME.sun + 2]!)) / ul));
              const moon = Math.min(1, Math.max(0, 0.5 + (0.5 * (ux * fr[FRAME.moon]! + uy * fr[FRAME.moon + 1]! + uz * fr[FRAME.moon + 2]!)) / ul));
              skyOn(light, fr, uy / ul);
              const ash = 0.2126 * light[0]! + 0.7152 * light[1]! + 0.0722 * light[2]!;
              for (let c = 0; c < 3; c++) light[c] = ash + 0.4 * (light[c]! - ash);
              fireSees(fr, p.tier.fires.lights > 0, rx, ry, rz, ux / ul, uy / ul, uz / ul);
              for (let c = 0; c < 3; c++) light[c] = (((a >>> (c * 8)) & 255) / 255) ** 2 * shape[2]! * (fr[FRAME.sunColor + c]! * (0.14 + 0.86 * sun * sun) + fr[FRAME.moonColor + c]! * (0.14 + 0.86 * moon * moon) + 1.35 * light[c]!) + SMOKE_FIRE * shape[2]! * fireCast[c]!;
              shown(rgb, light, dist, p, rx, ry, rz);
              for (let c = 0; c < 3; c++) this.color[at * 4 + c] = this.color[at * 4 + c]! + (rgb[c]! * 255 - this.color[at * 4 + c]!) * alpha;
              continue;
            }
            if ((flags === DETAIL_SHEET || flags === DETAIL_SPRAY) && p.lit) {
              // Water in the air, lit as water (detailtext.ts): no shadow is looked up here.
              const pixel = Math.max(Math.hypot(right[0]! - cx, right[1]! - cy), Math.hypot(below[0]! - cx, below[1]! - cy));
              if (flags === DETAIL_SHEET) waterSheet(cx, cy, (b & 255) / 255, ((b >>> 8) & 255) / 255, shape, pixel, ((b >>> 16) & 255) / 255);
              else waterSpray(cx, cy, (b & 255) / 255, ((b >>> 8) & 255) / 255, grey * 255, pixel, shape, ((b >>> 16) & 255) / 255);
              const alpha = shape[0]! * shows * Math.min(1, Math.max(0, (ry - f[o + DETAIL.floor]!) / ((flags === DETAIL_SPRAY ? 0.5 : SHEET_SINK) * half)));
              if (alpha < 0.004) continue;
              const dist = Math.hypot(rx, ry, rz), fr = p.frame;
              const [dx, dy, dz] = [rx / dist, ry / dist, rz / dist];
              const sun = waterScatter(dx, dy, dz, fr[FRAME.sun]!, fr[FRAME.sun + 1]!, fr[FRAME.sun + 2]!, shape[2]!);
              const moon = waterScatter(dx, dy, dz, fr[FRAME.moon]!, fr[FRAME.moon + 1]!, fr[FRAME.moon + 2]!, shape[2]!);
              skyOn(light, fr, 0.4);
              const white = Math.min(1, Math.max(0, shape[2]!));
              for (let c = 0; c < 3; c++) {
                const tint = ((a >>> (c * 8)) & 255) / 255;
                light[c] = tint * tint * (WATER_THIN[c]! + (1 - WATER_THIN[c]!) * white) * (fr[FRAME.sunColor + c]! * sun + fr[FRAME.moonColor + c]! * moon + light[c]!);
              }
              shown(rgb, light, dist, p, rx, ry, rz);
              for (let c = 0; c < 3; c++) this.color[at * 4 + c] = this.color[at * 4 + c]! + (rgb[c]! * 255 - this.color[at * 4 + c]!) * alpha;
              continue;
            }
            if (flags === DETAIL_TIRE) {
              const transmission = 1 - tireShadow(cx,cy)*shows;
              for (let c=0; c<3; c++) this.color[at*4+c]! *= transmission;
              continue;
            }
            if (flags === DETAIL_GLASS) {
              if (a > 0 && -ry * 1000 > a - 1) continue;
              const dist = Math.hypot(rx,ry,rz), vx = -rx/dist, vy = -ry/dist, vz = -rz/dist;
              const nv = nx*vx + ny*vy + nz*vz;
              paneOptics(nv, cy, grey, p.frame[FRAME.streetLook]!, optics);
              reflected.set([2*nv*nx-vx, 2*nv*ny-vy, 2*nv*nz-vz]);
              skyFrom(mirrored, p.frame, reflected, this.look);
              streetMirror(mirrored, p, reflected, rx, ry, rz, 0.12+0.06*grey, 1);
              normal.set([0,1,0]);
              skyLight(light,p.frame,normal);
              for (let c = 0; c < 3; c++) light[c] = light[c]! * [0.033,0.066,0.071][c]! * (1-optics[1]!) + mirrored[c]! * optics[1]!;
              shown(rgb, light, dist, p, rx, ry, rz);
              const alpha = optics[0]! * shows;
              for (let c = 0; c < 3; c++) this.color[at*4+c]! += (rgb[c]!*255 - this.color[at*4+c]!) * alpha;
              continue;
            }
            if ((flags & (DETAIL_ROTOR | DETAIL_LAMP | DETAIL_POOL)) !== 0) {
              if (flags === DETAIL_WAKE) wakeFoam(cx, cy, grey, shape);
              else if (flags === DETAIL_SHEET) waterSheet(cx, cy, (b & 255) / 255, ((b >>> 8) & 255) / 255, shape, Math.max(Math.hypot(right[0]! - cx, right[1]! - cy), Math.hypot(below[0]! - cx, below[1]! - cy)), ((b >>> 16) & 255) / 255);
              else if (flags === DETAIL_SPRAY) waterSpray(cx, cy, (b & 255) / 255, ((b >>> 8) & 255) / 255, grey * 255, Math.max(Math.hypot(right[0]! - cx, right[1]! - cy), Math.hypot(below[0]! - cx, below[1]! - cy)), shape, ((b >>> 16) & 255) / 255);
              else if (flags === DETAIL_SMOKE) smokeOf(cx, cy, (b & 255) / 255, shape, (grey * 255) / SMOKE_STEPS, ((b >>> 8) & 255) / 255);
              else if (flags === DETAIL_SCORCH) [shape[0], shape[1], shape[2]] = [scorchOf(cx, cy, (b & 255) / 255), 0, 1];
              else if ((flags & DETAIL_POOL) !== 0) (flags & 7) === (DETAIL_WIRE & 7) ? wireOf(cy, shape) : poolOf(cx, cy, shape);
              else if ((flags & DETAIL_LAMP) !== 0) lampOf(cx, cy, shape);
              else rotorOf(cx, cy, grey, shape);
              [texel[0], texel[1], texel[2], texel[3]] = [shape[2]!, shape[1]!, 0, shape[0]!];
            }
            else if (p.lit) this.detailTexel(atlas, side >> firstMip, cells, cell, cx, cy, Math.max(0, level - firstMip), texel);
            else {
              shapeOf(flags & 7, cx, cy, shape);
              [texel[0], texel[1], texel[2], texel[3]] = [shape[2]!, shape[1]!, 0, shape[0]!];
            }
            let alpha = texel[3]!;
            // A shaded pool loses its light where a body of the contact list stands between it and the lens (lamp.ts).
            if (flags === DETAIL_SHADED_POOL) {
              lensOfWord(b, lens);
              alpha *= poolShade(p.frame, FRAME.contact, MAX_CONTACTS, Math.round(f[o + DETAIL.floor]!), rx, ry, rz, f[o]! + lens[0]!, f[o + 1]! + lens[1]!, f[o + 2]! + lens[2]!);
            }
            if (blend) {
              alpha *= shows * ((flags & DETAIL_PUFF) !== 0 ? Math.min(1, Math.max(0, (ry - f[o + DETAIL.floor]!) / (0.5 * half))) : 1);
              if (alpha < 0.004) continue;
            } else if (!detailKeeps(shows, px, H - 1 - py) || alpha < 0.5) continue;
            const dist = Math.hypot(rx, ry, rz);
            const [vx, vy, vz] = [-rx / dist, -ry / dist, -rz / dist];
            if ((flags & DETAIL_PUFF) !== 0) {
              const l = Math.hypot(0.6 * vx, 1 + 0.6 * vy, 0.6 * vz);
              [normal[0], normal[1], normal[2]] = [(0.6 * vx) / l, (1 + 0.6 * vy) / l, (0.6 * vz) / l];
            } else {
              const s = nx * vx + ny * vy + nz * vz < 0 ? -1 : 1;
              [normal[0], normal[1], normal[2]] = [nx * s, ny * s, nz * s];
            }
            const mixed = (word: number, c: number): number => (word >>> (c * 8)) & 255;
            if (p.lit) {
              const shade = srgbToLinear(texel[0]!);
              for (let c = 0; c < 3; c++) {
                const dye = (srgbToLinear(mixed(a, c) / 255) * (1 - texel[1]!) + srgbToLinear(mixed(b, c) / 255) * texel[1]!) / ((flags & DETAIL_ROTOR) !== 0 || flags === DETAIL_WAKE ? 1 : grey);
                albedo[c] = shade * (dye * (1 - texel[2]!) + texel[2]!);
              }
              [eye[0], eye[1], eye[2]] = [vx, vy, vz];
              if ((flags & DETAIL_LIT) !== 0) {
                lampSees(p.frame, rx, ry, rz, normal[0]!, normal[1]!, normal[2]!);
                orbSees(p.frame, p.tier.orb.light, rx, ry, rz, normal[0]!, normal[1]!, normal[2]!);
                fireSees(p.frame, p.tier.fires.lights > 0, rx, ry, rz, normal[0]!, normal[1]!, normal[2]!);
                lit(light, albedo, ROUGH, normal, eye, p.frame, NOTHING, ballShade(p, rx, ry, rz), DIELECTRIC, roadLight(p.frame, rx, ry, rz, normal[0]!, normal[1]!, normal[2]!));
              } else for (let c = 0; c < 3; c++) light[c] = albedo[c]! / exposure;
              shown(rgb, light, dist, p, rx, ry, rz);
              for (let c = 0; c < 3; c++) rgb[c]! *= 255;
            } else {
              const sun = (flags & DETAIL_LIT) !== 0 ? (AMBIENT + DIFFUSE * Math.max(0, normal[0]! * p.sun[0]! + normal[1]! * p.sun[1]! + normal[2]! * p.sun[2]!)) * p.light : 1;
              let fog = (dist - p.fogStart) / (p.fogEnd - p.fogStart);
              fog = fog < 0 ? 0 : fog > 1 ? 1 : fog * fog;
              for (let c = 0; c < 3; c++) rgb[c] = (mixed(a, c) * (1 - texel[1]!) + mixed(b, c) * texel[1]!) * texel[0]! * sun * (1 - fog) + p.sky[c]! * 255 * fog;
            }
            const o4 = at * 4;
            if (blend) for (let c = 0; c < 3; c++) this.color[o4 + c] = this.color[o4 + c]! + (rgb[c]! - this.color[o4 + c]!) * alpha;
            else {
              for (let c = 0; c < 3; c++) this.color[o4 + c] = rgb[c]!;
              this.fragments++;
              this.depth[at] = z;
              this.deferred[at] = 0;
              this.pickKind[at] = PICK_ENTITY;
              this.pickId[at] = 0;
              this.pickBone[at] = 0;
              this.pickDraw[at] = this.drawing;
              this.cover[at] = Math.abs(alpha - 0.5) < 0.25 ? 0.5 : 1;
            }
          }
        }
      }
    }
  }

  /** The atlas at corner (cx, cy) of `cell`, read between texels and between its two levels nearest `level`, as the card reads it. */
  private detailTexel(atlas: Uint8Array, side: number, cells: number, cell: number, cx: number, cy: number, level: number, out: number[]): void {
    const channels = cell & (CELL_RA | CELL_GB);
    cell &= CELL_INDEX;
    const u = ((cell % cells) + cx * 0.5 + 0.5) / cells;
    const v = (Math.floor(cell / cells) - cy * 0.5 + 0.5) / cells;
    out.fill(0);
    const whole = Math.floor(level);
    for (const [l, weight] of [[whole, 1 - (level - whole)], [whole + 1, level - whole]] as const) {
      if (weight <= 0) continue;
      const s = side >> l;
      const base = mipOffset(side, l);
      const [x, y] = [u * s - 0.5, v * s - 0.5];
      const [i, j] = [Math.floor(x), Math.floor(y)];
      const [fx, fy] = [x - i, y - j];
      for (const [di, dj, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]] as const) {
        const at = base + (Math.min(s - 1, Math.max(0, j + dj)) * s + Math.min(s - 1, Math.max(0, i + di))) * 4;
        for (let c = 0; c < 4; c++) out[c]! += (atlas[at + c]! / 255) * w * weight;
      }
    }
    if (channels === CELL_GB) {
      out[0] = out[1]!;
      out[3] = out[2]!;
    }
    if (channels) out[1] = out[2] = 0;
  }

  /**
   * A DRAW_PULLED draw: each instance as its mesh's row of the atlas, as PULLED_VERTEX reads it, to the row's reach and
   * faded over the last of it.
   */
  private pulled(p: FramePacket, d: number): void {
    const buffer = this.buffers.get(p.drawBuffer[d]!);
    if (!buffer) throw new Error(`draw ${d} uses buffer ${p.drawBuffer[d]} which was never uploaded`);
    const { data, slots } = buffer;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const [ox, oy, oz] = [p.drawOffset[d * 3]!, p.drawOffset[d * 3 + 1]!, p.drawOffset[d * 3 + 2]!];
    this.plain = (p.drawFlags[d]! & DRAW_PLAIN) !== 0 || (p.lit && (p.drawFlags[d]! & (DRAW_SIZED | DRAW_PULLED)) !== 0);
    this.finishRow = 0;
    this.fadeShare = p.frame[FRAME.fade]!;
    this.bone = 0;
    const out = this.scratch.length >= ATLAS_WIDTH * 3 ? this.scratch : (this.scratch = new Float32Array(ATLAS_WIDTH * 3));
    const atlas = this.atlas;
    for (let k = 0; k < p.drawInstances[d]!; k++) {
      const inst = p.drawFirst[d]! + k;
      const at = inst * INSTANCE_BYTES;
      const row = data[at + 14 + ATLAS_REGION]! * ATLAS_WIDTH * 4;
      const [ix, iy, iz] = [view.getFloat32(at, true) + ox, view.getFloat32(at + 4, true) + oy, view.getFloat32(at + 8, true) + oz];
      this.handAt = Math.hypot(ix, iy, iz);
      this.fade = atlas[row]!;
      if (this.handAt >= this.fade) continue;
      const n = atlas[row + 1]!;
      const yaw = (view.getUint16(at + 12, true) / 65536) * Math.PI * 2;
      const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
      const size = data[at + 14 + SIZE_REGION]! / SIZE_UNITS;
      for (let v = 0; v < n; v++) {
        const o = row + (v + 1) * 4;
        const [lx, ly, lz] = [atlas[o]! * size, atlas[o + 1]! * size, atlas[o + 2]! * size];
        out[v * 3] = c * lx + s * lz + ix;
        out[v * 3 + 1] = ly + iy;
        out[v * 3 + 2] = -s * lx + c * lz + iz;
      }
      for (let v = 0; v + 2 < n; v += 3) {
        let color = atlas[row + (v + 3) * 4 + 3]!;
        if (color >= REGION_BASE) color = color - REGION_BASE < ATLAS_REGION ? data[at + 14 + color - REGION_BASE]! : 0;
        // A far node's pixel names it as a near one does, its buffer and slot (farnodes.ts farNodeOf reads them back).
        this.triangle(out, v, v + 1, v + 2, color, true, PICK_FAR, p.drawBuffer[d]! * 65536 + (slots[inst] ?? 0));
      }
    }
  }

  private decode(mesh: number, level: number, slot: number): DecodedLod {
    if (this.manifest || slot >= FAR_SLOTS) {
      const lod = this.lods.get(slot);
      if (!lod) throw new Error(`a draw of ${(this.manifest ?? this.pack.header).meshes[mesh]!.id} at level ${level}, which is not on the graphics card`);
      return lod;
    }
    const key = mesh * 8 + level;
    let lod = this.lods.get(key);
    if (lod) return lod;
    const m = this.pack.header.meshes[mesh]!;
    if (level >= m.lods.length) throw new Error(`a draw of ${m.id} at level ${level}, which it does not have`);
    lod = { ...vertices(lodVertices(this.pack, m.lods[level]!), m.lods[level]!.vertexCount, m), indices: readIndices(this.pack, m.lods[level]!) };
    const surface = lodSurface(this.pack, m.lods[level]!);
    if (surface) lod.surface = surfaceOf(surface, lodSkin(this.pack, m.lods[level]!), m.uv);
    this.lods.set(key, lod);
    return lod;
  }

  /** A level from the bytes a packet uploads: its indices, padded to a multiple of 4, and then its vertices; or of quads, its vertices alone. */
  private decodeUpload(u: AssetUpload): DecodedLod {
    const view = new DataView(u.data.buffer, u.data.byteOffset, u.data.byteLength);
    const indices = u.quads ? Uint32Array.from(quadIndices(u.indexCount, 4).subarray(0, u.indexCount)) : new Uint32Array(u.indexCount);
    for (let i = 0; !u.quads && i < indices.length; i++) indices[i] = u.indexBytes === 4 ? view.getUint32(i * 4, true) : view.getUint16(i * 2, true);
    const verts = u.data.subarray(u.quads ? 0 : (u.indexCount * u.indexBytes + 3) & ~3);
    return { ...vertices(verts, verts.length / VERTEX_BYTES, u.bounds ?? (this.manifest ?? this.pack.header).meshes[u.mesh]!), indices, ...(u.piece ? { piece: new Uint32Array(u.piece.buffer, u.piece.byteOffset, u.piece.byteLength >> 2) } : {}) };
  }

  /**
   * Takes rows of a copy of a texture. The first row of its one-pixel picture begins the copy, and the upload marked
   * `last` puts it in its slot, where the copy before it was drawn with until then.
   */
  private texture(u: TextureUpload): void {
    if (u.format !== "rgba") throw new Error(`texture ${u.slot} comes as ${u.format}, and only the rgba variant is read here`);
    if (u.size === 1 && u.row === 0) {
      const pictures: Uint8Array[] = [];
      for (let size = 1; size <= u.top; size <<= 1) pictures.push(new Uint8Array(pictureBytes("rgba", u.role, size, 1)));
      this.making.set(u.slot, { role: u.role, top: u.top, pictures, left: pictures.reduce((sum, p) => sum + p.length, 0) });
    }
    const t = this.making.get(u.slot);
    if (!t || t.top !== u.top) throw new Error(`texture ${u.slot} is sent rows of a copy that was not begun`);
    const picture = t.pictures[Math.log2(u.size)]!;
    const row = picture.length / u.size;
    picture.set(u.data.subarray(0, u.rows * row), u.row * row);
    t.left -= u.rows * row;
    if (!u.last) return;
    if (t.left !== 0) throw new Error(`texture ${u.slot} was completed with ${t.left} bytes of it not sent`);
    this.making.delete(u.slot);
    this.textures.set(u.slot, decodeTexture(t.role, t.pictures));
  }

  /**
   * A draw with a material: a run of its level's indices, drawn as the SURFACE program draws it, with no checker and
   * nothing seen through. A texture's slot is its place in the manifest's list, which is the pack's. The level's
   * surface, the base colour and the masks must be on the card. A normal or packed map that is not there reads as
   * NEUTRAL, as one the material lacks does.
   */
  private textured(p: FramePacket, d: number): void {
    const lod = this.decode(p.drawMesh[d]!, p.drawLod[d]!, p.drawSlot[d]!);
    const surface = this.manifest || p.drawSlot[d]! >= FAR_SLOTS ? this.surfaces.get(p.drawSlot[d]!)?.surface : lod.surface;
    const material = (this.manifest ?? this.pack.header).materials?.[p.drawMaterial[d]!];
    if (!surface) throw new Error(`draw ${d} is textured, and the surface of its level is not on the graphics card`);
    if (!material) throw new Error(`draw ${d} uses material ${p.drawMaterial[d]}, which the pack does not have`);
    const flags = p.drawFlags[d]!;
    const kind = rockGrainKind(material.id);
    const chosen = kind >= 0 && p.tier.finish === "full" ? drawProgram(p, d, material) : -1;
    const rock = chosen === PROGRAM.surfaceUndyed || chosen === PROGRAM.surfaceUndyedWhole
      ? rockLook(kind, material, this.rockPaint, this.textures) : undefined;
    const maps = MAP_ROLES.map((role, k) => {
      const t = this.textures.get(material[role]);
      if (!t && material[role] >= 0 && role !== "normal" && role !== "mro" && (kind < 0 || role === "base")) throw new Error(`draw ${d} uses ${material.id}, whose ${role} texture is not on the graphics card`);
      return t ?? NEUTRALS[k]!;
    });
    const level = p.drawLayer[d]!;
    const layer = level > 0 ? (this.textures.get(material.layer ?? -1) ?? null) : null;
    if (level > 0 && !layer) throw new Error(`draw ${d} draws the layer of ${material.id}, which is not on the graphics card`);
    const wear = layer ? p.drawWear[d]! : 0;
    const { center, half } = (this.manifest ?? this.pack.header).meshes[p.drawMesh[d]!]!;
    const box = wear === 0 ? null : lod.positions.map((x, i) => (x - center[i % 3]!) / half[i % 3]!);
    const mesh = (this.manifest ?? this.pack.header).meshes[p.drawMesh[d]!]!;
    const rig = this.pack.header.rigs?.[mesh.rig ?? -1];
    const wheels = p.drawWheelBones[d]!, finish = p.drawStreetMaterial[d]!;
    const s: Surfaced = { rock, pieceWear: 0, weather: (finish - Math.floor(finish))*4, spokeCrown: (p.drawOptics[d]! & 1) === 1, glass: opticsGlass(p.drawOptics[d]!), firstBone: 0, positions: lod.positions, rest: rig?.rest, wheelBones: skinMode(flags,surface.skin !== undefined) === 1 ? wheels : 0, body: skinMode(flags,surface.skin !== undefined) === 3, label: Math.floor(finish), seed: 0, maps, layer, level: level / LAYER_LEVELS, wear, box, tint: material.tint, cutoff: (flags & DRAW_CUTOUT) !== 0 ? material.cutoff : 0, sheet: material.sheet ?? 0, masked: kind < 0 && (material.mask >= 0 || material.mask2 >= 0), emissive: materialEmission(material, lampsOn(p.frame), p.frame[FRAME.exposure]!), glowRegion: kind < 0 && (material.mask >= 0 || material.mask2 >= 0) ? (material.glowRegion ?? -1) : -1, glassRegion: kind < 0 && (material.mask >= 0 || material.mask2 >= 0) ? (material.glassRegion ?? -1) : -1, glowCap: glowCap(material, p.frame[FRAME.exposure]!), twoSided: (flags & DRAW_TWO_SIDED) !== 0, spray: (material.flags & MATERIAL_SPRAY) !== 0, uvs: surface.uvs, tangents: surface.tangents, normals: surface.normals, center, half, bend: null, bent: null, print: -1, grey: material.grey };
    const end = p.drawFirstIndex[d]! + p.drawIndexCount[d]!;
    if (end > lod.indices.length) throw new Error(`draw ${d} runs past the indices of its level`);
    const transient = p.drawBuffer[d] === TRANSIENT_BUFFER;
    const buffer = transient ? null : this.buffers.get(p.drawBuffer[d]!);
    if (!transient && !buffer) throw new Error(`draw ${d} uses buffer ${p.drawBuffer[d]} which was never uploaded`);
    const data = transient ? p.transient : buffer!.data;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const skinned = (flags & DRAW_SKINNED) !== 0, printed = (flags & DRAW_PRINTED) !== 0 && s.masked;
    this.fell.begin(p.drawFell, d, lod.positions);
    for (let k = 0; k < p.drawInstances[d]!; k++) {
      const inst = p.drawFirst[d]! + k;
      const at = inst * INSTANCE_BYTES;
      s.seed = skinned ? finishSeed(p.transientIds[inst]!) : finishSeed(0,
        view.getFloat32(at,true)+p.drawOffset[d*3]!+p.camX,
        view.getFloat32(at+4,true)+p.drawOffset[d*3+1]!+p.camY,
        view.getFloat32(at+8,true)+p.drawOffset[d*3+2]!+p.camZ);
      s.firstBone = view.getUint16(at+12,true);
      s.bend = this.bendOf(p.drawFlags[d]!, p.drawBuffer[d]!, inst);
      this.pose(p, d, lod, surface, view, at, s);
      this.fell.place(data, at, p.drawOffset[d * 3]!, p.drawOffset[d * 3 + 1]!, p.drawOffset[d * 3 + 2]!, p.bones);
      if (s.bend) {
        // As SURFACE_VERTEX has it: the faces along the piece take the strip by the station, its wear the seed and wear.
        const uvs = (s.uvs = surface.uvs.slice());
        for (let v = 0; v < uvs.length / 2; v++) if (Math.abs(surface.normals[v * 3]!) < 0.5) uvs[v * 2] = s.bent![v * 3]! / STRIP_METRES;
        s.seed = s.bend.seed + Math.round(s.bend.wear * 127) * 256;
      } else s.uvs = surface.uvs;
      this.handAt = Math.hypot(view.getFloat32(at, true) + p.drawOffset[d * 3]!, view.getFloat32(at + 4, true) + p.drawOffset[d * 3 + 1]!, view.getFloat32(at + 8, true) + p.drawOffset[d * 3 + 2]!);
      regionDyes(this.dyes, this.pack.palette, data, at + 14, material.grey);
      // A printed draw's third region is its print's layer and dyes nothing (print-term.ts).
      s.print = printed ? data[at + 14 + PRINT_REGION]! - 1 : -1;
      if (printed) this.dyes.fill(1, PRINT_REGION * 3, PRINT_REGION * 3 + 3);
      // A sized instance's last region is its size, and dyes nothing.
      if ((flags & DRAW_SIZED) !== 0) this.dyes.fill(1, (SIZE_REGION - 1) * 3, SIZE_REGION * 3 + 3);
      // A built piece's last three are its material, state and fit, and it is darker by its stage.
      if ((flags & DRAW_PIECE) !== 0) this.dyes.fill(1, 9, 18);
      s.pieceWear = (flags & DRAW_PIECE) !== 0 ? data[at + PIECE_STATE_AT]! & PIECE_STAGE : 0;
      const kind = transient ? PICK_ENTITY : PICK_STRUCTURE;
      const id = transient ? p.transientIds[inst]! : p.drawBuffer[d]! * 65536 + buffer!.slots[inst]!;
      for (let t = p.drawFirstIndex[d]!; t < end; t += 3) {
        const last = lod.indices[t + 2]!;
        this.texturedTriangle(s, lod.indices[t]!, lod.indices[t + 1]!, last, kind, id, skinned ? lod.bones[last]! + 1 : 0);
      }
    }
  }

  /**
   * The vertex stage of a textured draw, as SURFACE_VERTEX has it: where an instance's vertices are, camera-relative,
   * into `scratch`, and their normals and tangents into `frames`.
   */
  private pose(p: FramePacket, d: number, lod: DecodedLod, surface: DecodedSurface, view: DataView, at: number, s: Surfaced): void {
    const { positions } = lod;
    const { normals, tangents, skin } = surface;
    const n = positions.length / 3;
    if (this.scratch.length < n * 3) this.scratch = new Float32Array(n * 3);
    if (this.frames.length < n * 6) this.frames = new Float32Array(n * 6);
    const out = this.scratch;
    const m = this.blend;
    const mode = skinMode(p.drawFlags[d]!, skin !== undefined);
    const first = view.getUint16(at + 12, true);
    let px = view.getFloat32(at, true), py = view.getFloat32(at + 4, true), pz = view.getFloat32(at + 8, true);
    const k = mode === -1 ? view.getUint8(at + 14 + SIZE_REGION) / SIZE_UNITS : 1;
    const sway = mode === -1 ? view.getUint8(at + 18) : 0;
    const bend = mode === -3 ? s.bend : null;
    if (bend && (!s.bent || s.bent.length < n * 3)) s.bent = new Float32Array(n * 3);
    const fit = mode <= 0 && (p.drawFlags[d]! & DRAW_PIECE) !== 0 ? this.pieceFit : null;
    if (mode <= 0) {
      // As SURFACE_VERTEX's pieceFit.
      fit?.begin(p.frameTables.get(p.drawBuffer[d]!), new Uint8Array(view.buffer, view.byteOffset, view.byteLength), at);
      const yaw = (first / 65536) * Math.PI * 2;
      const sin = fit ? fit.s : Math.sin(yaw);
      const cos = fit ? fit.c : Math.cos(yaw);
      m.set([cos, 0, sin, px + p.drawOffset[d * 3]!, 0, 1, 0, py + p.drawOffset[d * 3 + 1]!, -sin, 0, cos, pz + p.drawOffset[d * 3 + 2]!]);
      px = py = pz = 0;
    }
    for (let v = 0; v < n; v++) {
      if (mode === 3) {
        m.fill(0);
        for (let j = 0; j < 4; j++) {
          const w = skin!.weights[v * 4 + j]!;
          const b = (first + skin!.joints[v * 4 + j]!) * BONE_FLOATS;
          if (w > 0) for (let i = 0; i < BONE_FLOATS; i++) m[i]! += p.bones[b + i]! * w;
        }
      } else if (mode === 2) standing(p.bones, p.drawOffset[d * 3]!, lod.bones[v]!, first, m);
      else if (mode > 0) {
        const b = (first + lod.bones[v]!) * BONE_FLOATS;
        for (let i = 0; i < BONE_FLOATS; i++) m[i] = p.bones[b + i]!;
      }
      let lx = positions[v * 3]! * k + px, ly = positions[v * 3 + 1]! * k + py, lz = positions[v * 3 + 2]! * k + pz;
      if (bend) {
        // The twin of BEND_GLSL: the vertex laid along the bend in the piece's frame, and its normal and tangent turned so.
        const b = this.bentAt;
        bendVertex(b, bend, lx, ly, lz, normals[v * 3]!, normals[v * 3 + 1]!, normals[v * 3 + 2]!, tangents[v * 4]!, tangents[v * 4 + 1]!, tangents[v * 4 + 2]!);
        lx = b[0]!;
        ly = b[1]!;
        lz = b[2]!;
        for (let i = 0; i < 6; i++) this.bentFrame[i] = b[3 + i]!;
        s.bent!.set([b[9]!, b[10]!, positions[v * 3 + 1]!], v * 3);
      }
      if (fit) {
        fit.vertex(lx, ly, lz);
        lx = fit.x;
        ly = fit.y;
        lz = fit.z;
      }
      out[v * 3] = m[0]! * lx + m[1]! * ly + m[2]! * lz + m[3]!;
      out[v * 3 + 1] = m[4]! * lx + m[5]! * ly + m[6]! * lz + m[7]!;
      out[v * 3 + 2] = m[8]! * lx + m[9]! * ly + m[10]! * lz + m[11]!;
      if (sway) swayVertex(out, v, ly, sway);
      const bone = lod.bones[v]!;
      if (mode === 1 && s.rest && bone < 32 && (s.wheelBones & (1 << bone))) deflectTire(p.frame,first,bone,s.rest,positions,v,px,py,pz,m,out);
      if (mode === -2) out[v * 3 + 1] = this.onGround(p, out[v * 3]!, out[v * 3 + 1]!, out[v * 3 + 2]!, ly);
      if (mode > 0) turnedNormal(m, normals, v * 3, this.frames, v * 6);
      else turned(m, bend ? this.bentFrame : normals, bend ? 0 : v * 3, this.frames, v * 6);
      turned(m, bend ? this.bentFrame : tangents, bend ? 3 : v * 4, this.frames, v * 6 + 3);
    }
  }

  /** A bent piece's bend (bend.ts): that of instance `inst` of a draw's buffer, in the buffer BEND_BUFFERS past it; null for a draw not bent. */
  private bendOf(flags: number, buffer: number, inst: number): Bend | null {
    if ((flags & DRAW_BENT) === 0) return null;
    const b = this.buffers.get(buffer + BEND_BUFFERS);
    if (!b) throw new Error(`a bent draw of buffer ${buffer} has no bends`);
    return unpackBend(new Int16Array(b.data.buffer, b.data.byteOffset, b.data.byteLength >> 1), inst * 8);
  }

  private readonly pieceFit = new PieceFit();
  private readonly bentAt = new Float64Array(11);
  private readonly bentFrame = new Float32Array(6);
  private readonly bentFlat = new Float64Array(11);

  /** The twin of surface.ts `onGround`: the ground under a camera-relative point, camera-relative, `lift` over it, where the window reaches. */
  private onGround(p: FramePacket, rx: number, ry: number, rz: number, lift: number): number {
    const f = p.frame, size = (this.window ??= groundSize(this.hf)), per = f[FRAME.sea + 2]!;
    const cx = f[FRAME.ground]! + rx * per, cz = f[FRAME.ground + 1]! + rz * per;
    if (cx < 0 || cz < 0 || cx > size.width[SOURCE_WINDOW]! - 1 || cz > size.height[SOURCE_WINDOW]! - 1) return ry;
    return this.hf.heightAt(rx + p.camX, rz + p.camZ) - p.camY + lift;
  }

  /** Positions are camera-relative. Counter-clockwise faces the viewer. */
  private triangle(pos: Float32Array, ia: number, ib: number, ic: number, colorIndex: number, solid: boolean, pickKind: number, pickId: number, blend = false, fixture = 0, twoSided = false, simplified = false, inlay = false): void {
    const p = this.packet;
    const ax = pos[ia * 3]!, ay = pos[ia * 3 + 1]!, az = pos[ia * 3 + 2]!;
    const bx = pos[ib * 3]!, by = pos[ib * 3 + 1]!, bz = pos[ib * 3 + 2]!;
    const cx = pos[ic * 3]!, cy = pos[ic * 3 + 1]!, cz = pos[ic * 3 + 2]!;
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    // As FELL_CLIP and FELL_FACE: a cut tree's wood shows its back, which is the cut's face.
    const fell = this.fell, cut = fell.mode > 0, back = nx * ax + ny * ay + nz * az >= 0;
    if (cut) fell.corners(pos, ia, ib, ic);
    if (back) {
      if (!blend && !twoSided && !(cut && fell.wood)) return; // faces away from the camera at the origin
      // A see-through surface is drawn from behind too, lit as the face seen.
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const nl = Math.hypot(nx, ny, nz);
    if (nl === 0) return;
    nx /= nl;
    ny /= nl;
    nz /= nl;

    // Clip to the step's view depths, producing up to 5 vertices.
    const m = this.matrix;
    const poly = this.poly;
    const tri = this.tri;
    tri[0] = ax;
    tri[1] = ay;
    tri[2] = az;
    tri[7] = bx;
    tri[8] = by;
    tri[9] = bz;
    tri[14] = cx;
    tri[15] = cy;
    tri[16] = cz;
    const count = this.clip(tri, 3, 7, 3, poly, 7);
    if (count < 3) return;
    const W = this.width;
    const H = this.height;
    for (let i = 0; i < count; i++) {
      const x = poly[i * 7]!, y = poly[i * 7 + 1]!, z = poly[i * 7 + 2]!;
      const w = m[3]! * x + m[7]! * y + m[11]! * z;
      poly[i * 7 + 3] = ((m[0]! * x + m[4]! * y + m[8]! * z) / w * 0.5 + 0.5) * W;
      poly[i * 7 + 4] = (0.5 - (m[1]! * x + m[5]! * y + m[9]! * z) / w * 0.5) * H;
      poly[i * 7 + 5] = 1 / w;
      poly[i * 7 + 6] = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / w;
    }

    // A near chunk's piece is darker by its stage (pieces.ts PIECE_SHADE).
    const light = (AMBIENT + DIFFUSE * Math.max(0, nx * p.sun[0]! + ny * p.sun[1]! + nz * p.sun[2]!)) * p.light * wearShade(this.made >> WEAR_OVER_MADE);
    const pal = this.pack.palette;
    const r = pal[colorIndex * 4]! * light;
    const g = pal[colorIndex * 4 + 1]! * light;
    const b = pal[colorIndex * 4 + 2]! * light;
    // The checker samples the world position, pushed slightly behind the face.
    const sx = p.camX - nx * CHECK_INSET;
    const sy = p.camY - ny * CHECK_INSET;
    const sz = p.camZ - nz * CHECK_INSET;
    const fogSpan = p.fogEnd - p.fogStart;
    const axis = Math.abs(ny) >= Math.max(Math.abs(nx), Math.abs(nz)) ? 1 : Math.abs(nx) > Math.abs(nz) ? 0 : 2;
    const uc = axis === 0 ? 2 : 0, vc = axis === 1 ? 2 : 1;
    const bands = simplified && Math.abs(ny) < 0.1 && this.matrix === p.farViewProj && p.frame[FAR_LOOK_AT + 2] !== FAR_LOOK_NONE;
    // The ground's vertices' normals are blended across the triangle by where a pixel lies over it, as the GPU blends them.
    const ground = this.groundNormals;
    const across = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);

    for (let k = 1; k + 1 < count; k++) {
      const v0 = 0, v1 = k * 7, v2 = (k + 1) * 7;
      const x0 = poly[v0 + 3]!, y0 = poly[v0 + 4]!;
      const x1 = poly[v1 + 3]!, y1 = poly[v1 + 4]!;
      const x2 = poly[v2 + 3]!, y2 = poly[v2 + 4]!;
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (area === 0) continue;
      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
      if (minX > maxX || minY > maxY) continue;
      this.trianglesDrawn++;
      const inv = 1 / area;
      const e0x = (y1 - y2) * inv, e1x = (y2 - y0) * inv, e0y = (x2 - x1) * inv, e1y = (x0 - x2) * inv;
      for (let py = minY; py <= maxY; py++) {
        const fy = py + 0.5;
        for (let px = minX; px <= maxX; px++) {
          const fx = px + 0.5;
          const e0 = ((x1 - fx) * (y2 - fy) - (x2 - fx) * (y1 - fy)) * inv;
          const e1 = ((x2 - fx) * (y0 - fy) - (x0 - fx) * (y2 - fy)) * inv;
          const e2 = 1 - e0 - e1;
          if (e0 < 0 || e1 < 0 || e2 < 0) continue;
          const z = this.stored(e0 * poly[v0 + 6]! + e1 * poly[v1 + 6]! + e2 * poly[v2 + 6]!);
          const at = py * W + px;
          if (z >= this.depth[at]!) continue;
          // Perspective-correct position for the checker and fog. `qs` is the view depth.
          const q0 = e0 * poly[v0 + 5]!, q1 = e1 * poly[v1 + 5]!, q2 = e2 * poly[v2 + 5]!;
          const qs = 1 / (q0 + q1 + q2);
          // In the far range a see-through pixel the near range drew is dropped, as SEE_THROUGH_SPLIT drops it.
          if (blend && qs < this.from) continue;
          const rx = (q0 * poly[v0]! + q1 * poly[v1]! + q2 * poly[v2]!) * qs;
          const ry = (q0 * poly[v0 + 1]! + q1 * poly[v1 + 1]! + q2 * poly[v2 + 1]!) * qs;
          const rz = (q0 * poly[v0 + 2]! + q1 * poly[v1 + 2]! + q2 * poly[v2 + 2]!) * qs;
          if (ry < this.transfer) continue;
          if (cut && (fell.keeps(rx, ry, rz) < 0 || (back && (fell.above - fell.face) * (fell.eye - fell.face) > 0))) continue;
          const face = cut && back && fell.wood;
          // A dry shell's hole in the sea and the lakes, as the WATER program cuts it (dry-path.ts).
          if (blend && this.drawing >= 0 && (p.drawFlags[this.drawing]! & DRAW_WATER) !== 0 && dryHeld(p.frame) && dryHolds(p.frame, rx, ry, rz)) continue;
          const rim = this.tekAmount ? tekPhaseRim(rx + p.camX, ry + p.camY, rz + p.camZ, this.tekAmount) : 0;
          if (rim < 0) continue;
          if (this.digitOn && this.digitHere(poly, 5, v0, v1, v2, e0, e1, e2, e0x, e1x, e0y, e1y, rx, ry, rz) < 0) continue;
          const dist = Math.sqrt(rx * rx + ry * ry + rz * rz);
          // A far draw drops its fragment as FAR_FADE does, before anything is kept of it. The pattern counts rows from the bottom.
          if (this.fade !== 0 && !fadeKeeps(dist, this.fade, this.fadeShare, px, H - 1 - py)) continue;
          if (this.hand !== 0 && nearKeeps(this.handAt, this.handFrom, this.handTo, px, H - 1 - py) !== this.hand > 0) continue;
          if (this.swap !== 0 && !swapKeeps(this.swap, px, H - 1 - py)) continue;
          if (!blend) {
            this.fragments++;
            this.depth[at] = z;
            this.pickKind[at] = face ? PICK_CUT : pickKind;
            this.pickId[at] = pickId;
            this.pickBone[at] = this.bone;
            this.pickDraw[at] = this.drawing;
            this.cover[at] = 1;
          }
          const wx = rx + sx, wy = solid ? ry + sy : 0, wz = rz + sz;
          let shade = 1;
          const cs = CHECK_COARSE_SIZE;
          if (this.plain || p.lit) shade = 1;
          else {
            if (((Math.floor(wx) + Math.floor(wy) + Math.floor(wz)) & 1) !== 0) shade -= (1 - CHECK_FINE) * Math.max(0, 1 - dist / CHECK_FINE_FADE);
            if (((Math.floor(wx / cs) + Math.floor(wy / cs) + Math.floor(wz / cs)) & 1) !== 0) shade -= (1 - CHECK_COARSE) * Math.max(0, 1 - dist / CHECK_COARSE_FADE);
          }
          // Metres a pixel covers on the finish's projection, and on the ground's level for its cover's wander.
          let footprint = 0;
          let reach = 0, band = 0;
          if (p.lit && (((this.worldMaps || this.finishesMeant) && !this.plain) || ground || bands)) {
            const r0 = (e0 + e0x) * poly[v0 + 5]!, r1 = (e1 + e1x) * poly[v1 + 5]!, r2 = (e2 - e0x - e1x) * poly[v2 + 5]!;
            const d0 = (e0 + e0y) * poly[v0 + 5]!, d1 = (e1 + e1y) * poly[v1 + 5]!, d2 = (e2 - e0y - e1y) * poly[v2 + 5]!;
            const u = axis === 0 ? rz : rx, v = axis === 1 ? rz : ry;
            const ux = (r0 * poly[v0 + uc]! + r1 * poly[v1 + uc]! + r2 * poly[v2 + uc]!) / (r0 + r1 + r2) - u;
            const vx = (r0 * poly[v0 + vc]! + r1 * poly[v1 + vc]! + r2 * poly[v2 + vc]!) / (r0 + r1 + r2) - v;
            const uy = (d0 * poly[v0 + uc]! + d1 * poly[v1 + uc]! + d2 * poly[v2 + uc]!) / (d0 + d1 + d2) - u;
            const vy = (d0 * poly[v0 + vc]! + d1 * poly[v1 + vc]! + d2 * poly[v2 + vc]!) / (d0 + d1 + d2) - v;
            footprint = Math.max(Math.hypot(ux, vx), Math.hypot(uy, vy));
            if (bands) {
              const over = overGround(this.hf, COARSE, p.frame, p.camY, rx, ry, rz);
              band = floorBand(ry + p.camY, over, qs - p.split, dist * p.frame[FAR_LOOK_AT + 3]!, Math.abs(vx) + Math.abs(vy));
            }
            if (ground && axis === 1) reach = footprint;
            else if (ground) {
              const xx = (r0 * poly[v0]! + r1 * poly[v1]! + r2 * poly[v2]!) / (r0 + r1 + r2) - rx, zx = (r0 * poly[v0 + 2]! + r1 * poly[v1 + 2]! + r2 * poly[v2 + 2]!) / (r0 + r1 + r2) - rz;
              const xy = (d0 * poly[v0]! + d1 * poly[v1]! + d2 * poly[v2]!) / (d0 + d1 + d2) - rx, zy = (d0 * poly[v0 + 2]! + d1 * poly[v1 + 2]! + d2 * poly[v2 + 2]!) / (d0 + d1 + d2) - rz;
              reach = Math.max(Math.hypot(xx, zx), Math.hypot(xy, zy));
            }
          }
          if (this.drawing >= 0 && (p.drawFlags[this.drawing]! & DRAW_ORB)) {
            this.deferred[at] = 0;
            // An orb's screen, as its program shows it with no light target. The metres a pixel spans there are the
            // place's change a pixel across and a pixel down, as the card's fwidth has them.
            const r0 = (e0 + e0x) * poly[v0 + 5]!, r1 = (e1 + e1x) * poly[v1 + 5]!, r2 = (e2 - e0x - e1x) * poly[v2 + 5]!, rs = 1 / (r0 + r1 + r2);
            const d0 = (e0 + e0y) * poly[v0 + 5]!, d1 = (e1 + e1y) * poly[v1 + 5]!, d2 = (e2 - e0y - e1y) * poly[v2 + 5]!, ds = 1 / (d0 + d1 + d2);
            let wide = 0;
            for (let k = 0; k < 3; k++) {
              const here = k === 0 ? rx : k === 1 ? ry : rz;
              const w = Math.abs((r0 * poly[v0 + k]! + r1 * poly[v1 + k]! + r2 * poly[v2 + k]!) * rs - here) + Math.abs((d0 * poly[v0 + k]! + d1 * poly[v1 + k]! + d2 * poly[v2 + k]!) * ds - here);
              wide += w * w;
            }
            orbLight(p.frame, rx, ry, rz, Math.sqrt(wide), energy, p.tier.orb.octaves, p.tier.orb.pucks);
            orbShown(this.color, energy, p.frame, at * 4);
            continue;
          }
          if (this.drawing >= 0 && (p.drawFlags[this.drawing]! & DRAW_SKYLINE)) {
            this.deferred[at] = 0;
            const fog = Math.max(0, Math.min(1, (dist - p.fogStart) / fogSpan));
            const veil = Math.min(SKYLINE_MAX_FOG, fog * fog);
            for (let k = 0; k < 3; k++) this.color[at * 4 + k] = pal[colorIndex * 4 + k]! * light * (1 - veil) + 255 * p.sky[k]! * veil;
            continue;
          }
          if (this.drawing >= 0 && (p.drawFlags[this.drawing]! & DRAW_EMISSIVE)) {
            if (!blend) this.deferred[at] = 0;
            // An instrument's light, energy along the instrument, as the signal program shows it with no light target.
            const facing = Math.abs(nx * rx + ny * ry + nz * rz) / Math.max(dist, 1e-6);
            const fx = p.drawEffect, o = this.drawing * 4;
            // A supply drop's lights drawn flat are its own, which the draw's effect says.
            if (!p.lit && fx[o + 3]! < 0) flatVault(energy, pal, colorIndex, ny, facing, fx[o + 2]!, fx[o + 1]!, inlay);
            else if (fx[o + 1]! > 0) dropLight(energy, 0, Math.sqrt(Math.max(0, 1 - facing * facing)), fx[o]!, fx[o + 1]!, fx[o + 2]!, fx[o + 3]!);
            else if (p.frame[FRAME.eyes + 3]! > 0) eyeEnergy(p.frame, rx, ry, rz, NaN, 0.85 * Math.sqrt(Math.max(0, 1 - facing * facing)), footprint || dist * 0.0015, energy);
            else for (let k = 0; k < 3; k++) energy[k] = (pal[colorIndex * 4 + k]! / 255) ** 2;
            // See-through, it shows its share of what is behind it, as the signal program's uAlpha has it.
            const alpha = blend ? (this.finishRow === 0 ? WATER_ALPHA : 1) * (1 - p.drawTint[this.drawing * 2 + 1]!) : 1;
            for (let k = 0; k < 3; k++) this.color[at * 4 + k] += (255 * (1 - Math.exp(-energy[k]!)) - this.color[at * 4 + k]!) * alpha;
            continue;
          }
          if (p.lit && !blend) {
            // Only what ends in front is shaded, once the opaque draws are done (`resolve`). The ground's cover is chosen here.
            const s = this.deferredAt;
            const g6 = at * 6;
            const tint = ground ? groundPair(this.hf, this.picture, rx + p.camX, rz + p.camZ, reach, p.surfaceCity[7] !== 0, meet, lookShare(p, Math.hypot(rx, ry, rz))) : face ? this.pale() : colorIndex;
            this.deferredOther[at] = ground ? meet[0]! : -1;
            this.deferredShare[at] = ground ? meet[1]! : band;
            this.owned(rx, ry, rz, nx, ny, nz, ownNow);
            this.deferredOwn.set(ownNow, at * 4);
            this.deferredEdge.set(edgeNow, at * 4);
            this.facadeAt(rx, ry, rz, nx, ny, nz, colorIndex, footprint, facadeNow);
            this.deferredFacade.set(facadeNow, at * FACADE_FLOATS);
            this.deferred[at] = (tint + 1) | (solid ? 512 : 0) | (this.plain ? 1024 : 0) | (ground ? DEFERRED_GROUND : 0) | (this.finishRow << DEFERRED_FINISH);
            this.deferredSurface[at] = (fixture << 1) | (this.bone > 0 ? 1 : 0);
            this.deferredMade[at] = this.made;
            this.deferredTek[at] = (Math.round(rim * 255) << 4) | this.tekMask;
            for (let k = 0; k < 3; k++) this.deferredDigit[at * 3 + k] = this.digitOn ? this.digitLook[k]! : 0;
            this.pieced(rx, ry, rz, pieceNow);
            this.deferredPiece.set(pieceNow, at * 6);
            this.deferredShade[at] = footprint;
            s[g6] = rx;
            s[g6 + 1] = ry;
            s[g6 + 2] = rz;
            s[g6 + 3] = nx;
            s[g6 + 4] = ny;
            s[g6 + 5] = nz;
            if (ground) {
              const wb = ((rx - ax) * (cz - az) - (cx - ax) * (rz - az)) / across;
              const wc = ((bx - ax) * (rz - az) - (rx - ax) * (bz - az)) / across;
              const wa = 1 - wb - wc;
              const gx = wa * ground[ia * 3]! + wb * ground[ib * 3]! + wc * ground[ic * 3]!;
              const gy = wa * ground[ia * 3 + 1]! + wb * ground[ib * 3 + 1]! + wc * ground[ic * 3 + 1]!;
              const gz = wa * ground[ia * 3 + 2]! + wb * ground[ib * 3 + 2]! + wc * ground[ic * 3 + 2]!;
              const gl = Math.hypot(gx, gy, gz);
              this.deferredNormal[at * 3] = gx / gl;
              this.deferredNormal[at * 3 + 1] = gy / gl;
              this.deferredNormal[at * 3 + 2] = gz / gl;
            }
            continue;
          }
          let fog = (dist - p.fogStart) / fogSpan;
          fog = fog < 0 ? 0 : fog > 1 ? 1 : fog * fog;
          const o = at * 4;
          let cr = r * shade * (1 - fog) + p.sky[0]! * 255 * fog;
          let cg = g * shade * (1 - fog) + p.sky[1]! * 255 * fog;
          let cb = b * shade * (1 - fog) + p.sky[2]! * 255 * fog;
          // As FELL_FLAT: the face is plain cut wood.
          if (face) {
            cr = FELL_PALE[0] * 255 * light * (1 - fog) + p.sky[0]! * 255 * fog;
            cg = FELL_PALE[1] * 255 * light * (1 - fog) + p.sky[1]! * 255 * fog;
            cb = FELL_PALE[2] * 255 * light * (1 - fog) + p.sky[2]! * 255 * fog;
          }
          if (p.lit) {
            this.owned(rx, ry, rz, nx, ny, nz, ownNow);
            const over = ownNow[3]! >= 0 ? overGround(this.hf, COARSE, p.frame, p.camY, rx, ry, rz) : 0;
            this.facadeAt(rx, ry, rz, nx, ny, nz, colorIndex, footprint, facadeNow);
            this.pieced(rx, ry, rz, pieceNow);
            litFlat(p, pal, face ? this.pale() : colorIndex, shade, rx, ry, rz, nx, ny, nz, !this.plain && (this.worldMaps || this.finishesMeant) ? this.worldSample : null, !solid, footprint, this.look, null, this.finish, this.finishRow, this.opened(rx, ry, rz, nx, ny, nz, false, this.bone === 0), -1, 0, ownNow, over, edgeNow, facadeNow, this.facadeSample, this.roomOpen, fixture, this.made, pieceNow, this.tekMask);
            bounce.fill(1);
            cr = rgb[0]! * 255;
            cg = rgb[1]! * 255;
            cb = rgb[2]! * 255;
          }
          if (!p.lit) {
            const road = Math.min(1.7, 0.45 * roadLight(p.frame, rx, ry, rz, nx, ny, nz)) * (1 - fog) * shade * wearShade(this.made >> WEAR_OVER_MADE);
            if (road > 0) {
              cr += road * pal[colorIndex * 4]! * ROAD_WHITE[0];
              cg += road * pal[colorIndex * 4 + 1]! * ROAD_WHITE[1];
              cb += road * pal[colorIndex * 4 + 2]! * ROAD_WHITE[2];
            }
          }
          if (ry - this.transfer < 0.055) {
            cr = 255 * transferColor(cr / 255, 0, ry - this.transfer);
            cg = 255 * transferColor(cg / 255, 1, ry - this.transfer);
            cb = 255 * transferColor(cb / 255, 2, ry - this.transfer);
          }
          if (rim > 0) {
            cr = 255 * tekPhaseColour(rim, cr / 255, 0);
            cg = 255 * tekPhaseColour(rim, cg / 255, 1);
            cb = 255 * tekPhaseColour(rim, cb / 255, 2);
          }
          if (this.digitOn) {
            cr = 255 * digitShown(this.digitLook, cr / 255, 0);
            cg = 255 * digitShown(this.digitLook, cg / 255, 1);
            cb = 255 * digitShown(this.digitLook, cb / 255, 2);
          }
          if (blend) {
            // A landmark's see-through draw shows its finish's share (shared/pack/finish.ts), as LIT_MESH_FRAGMENT has it.
            const share = this.finishRow > 0 ? this.finish.pixels[((2 * this.finishRow - 1) * 256 + colorIndex) * 4 + 3]! : 0;
            const alpha = (this.finishRow === 0 ? WATER_ALPHA : p.lit && share > 0 ? share / 255 : 1) * (this.drawing >= 0 ? 1 - p.drawTint[this.drawing * 2 + 1]! : 1);
            this.color[o] = this.color[o]! + (cr - this.color[o]!) * alpha;
            this.color[o + 1] = this.color[o + 1]! + (cg - this.color[o + 1]!) * alpha;
            this.color[o + 2] = this.color[o + 2]! + (cb - this.color[o + 2]!) * alpha;
          } else {
            this.color[o] = cr;
            this.color[o + 1] = cg;
            this.color[o + 2] = cb;
          }
        }
      }
    }
  }

  /** The palette's colour nearest cut wood's, which a lit frame's flat draw shows the cut's face in. */
  private pale(): number {
    if (this.paleIndex >= 0) return this.paleIndex;
    const pal = this.pack.palette;
    let least = Infinity;
    for (let i = 0; i < REGION_BASE; i++) {
      const far = Math.hypot(pal[i * 4]! - FELL_PALE[0] * 255, pal[i * 4 + 1]! - FELL_PALE[1] * 255, pal[i * 4 + 2]! - FELL_PALE[2] * 255);
      if (far < least) [least, this.paleIndex] = [far, i];
    }
    return this.paleIndex;
  }

  /**
   * One triangle of a textured draw. Its texture coordinate, normal and tangent are carried to each pixel with
   * correct perspective, as its position is, and client/core/render/surface.ts shades the pixel.
   */
  private texturedTriangle(s: Surfaced, ia: number, ib: number, ic: number, pickKind: number, pickId: number, bone: number): void {
    const p = this.packet;
    const wheel = bone > 0 && bone <= 32 && (s.wheelBones & (1 << (bone-1))) !== 0;
    const seed = wheel ? finishSeed(pickId ^ Math.imul(bone-1,2654435761)) : s.seed;
    const pos = this.scratch;
    const ax = pos[ia * 3]!, ay = pos[ia * 3 + 1]!, az = pos[ia * 3 + 2]!;
    const bx = pos[ib * 3]!, by = pos[ib * 3 + 1]!, bz = pos[ib * 3 + 2]!;
    const cx = pos[ic * 3]!, cy = pos[ic * 3 + 1]!, cz = pos[ic * 3 + 2]!;
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const back = !s.spray && nx * ax + ny * ay + nz * az >= 0;
    if (back && !s.twoSided) return;
    // As fell-late.ts HEAD: a cut tree's wood seen from behind is the cut's face.
    const fell = this.fell, cut = fell.mode > 0, faced = cut && back && fell.wood;
    if (cut) fell.corners(pos, ia, ib, ic);

    const src = this.corners;
    [ia, ib, ic].forEach((v, k) => {
      const o = k * CARRIED;
      for (let i = 0; i < 3; i++) src[o + i] = pos[v * 3 + i]!;
      src[o + 3] = s.uvs[v * 2]!;
      src[o + 4] = s.uvs[v * 2 + 1]!;
      for (let i = 0; i < 6; i++) src[o + 5 + i] = this.frames[v * 6 + i]!;
      src[o + 11] = s.tangents[v * 4 + 3]!;
      for (let i = 0; i < 3; i++) src[o + 12 + i] = s.box ? s.box[v * 3 + i]! : 0;
      if (s.weather || s.wheelBones) for (let i = 0; i < 3; i++) src[o+15+i] = s.positions[v*3+i]!;
      if (s.bent) for (let i = 0; i < 3; i++) src[o + 15 + i] = s.bent[v * 3 + i]!;
      for (let i = 0; i < 3; i++) src[o+18+i] = s.wheelBones || s.glass ? s.normals[v*3+i]! : 0;
      if (bone && bone <= 32 && (s.wheelBones & (1 << (bone-1)))) {
        const at = (bone-1)*3, radius = Math.max(0.12, s.rest![at+1]!);
        for (let i = 0; i < 3; i++) src[o+15+i] = (s.positions[v*3+i]! - s.rest![at+i]!) / radius;
      }
    });

    // Clip as `triangle` does, with everything a corner carries.
    const m = this.matrix;
    const poly = this.wide;
    const stride = CARRIED + 4;
    const count = this.clip(src, 3, CARRIED, CARRIED, poly, stride);
    if (count < 3) return;
    const W = this.width;
    const H = this.height;
    for (let i = 0; i < count; i++) {
      const o = i * stride;
      const x = poly[o]!, y = poly[o + 1]!, z = poly[o + 2]!;
      const w = m[3]! * x + m[7]! * y + m[11]! * z;
      poly[o + CARRIED] = ((m[0]! * x + m[4]! * y + m[8]! * z) / w * 0.5 + 0.5) * W;
      poly[o + CARRIED + 1] = (0.5 - (m[1]! * x + m[5]! * y + m[9]! * z) / w * 0.5) * H;
      poly[o + CARRIED + 2] = 1 / w;
      poly[o + CARRIED + 3] = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / w;
    }

    const [base, bump, mro, mask, mask2, layer] = texel as [Float64Array, Float64Array, Float64Array, Float64Array, Float64Array, Float64Array];
    for (let k = 1; k + 1 < count; k++) {
      const v0 = 0, v1 = k * stride, v2 = (k + 1) * stride;
      const x0 = poly[v0 + CARRIED]!, y0 = poly[v0 + CARRIED + 1]!, i0 = poly[v0 + CARRIED + 2]!;
      const x1 = poly[v1 + CARRIED]!, y1 = poly[v1 + CARRIED + 1]!, i1 = poly[v1 + CARRIED + 2]!;
      const x2 = poly[v2 + CARRIED]!, y2 = poly[v2 + CARRIED + 1]!, i2 = poly[v2 + CARRIED + 2]!;
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (area === 0) continue;
      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
      if (minX > maxX || minY > maxY) continue;
      this.trianglesDrawn++;
      const inv = 1 / area;
      // How the first two corners' weights change from a pixel to the next one right, and to the next one down.
      const e0x = (y1 - y2) * inv, e0y = (x2 - x1) * inv, e1x = (y2 - y0) * inv, e1y = (x0 - x2) * inv;
      for (let py = minY; py <= maxY; py++) {
        const fy = py + 0.5;
        for (let px = minX; px <= maxX; px++) {
          const fx = px + 0.5;
          const e0 = ((x1 - fx) * (y2 - fy) - (x2 - fx) * (y1 - fy)) * inv;
          const e1 = ((x2 - fx) * (y0 - fy) - (x0 - fx) * (y2 - fy)) * inv;
          const e2 = 1 - e0 - e1;
          if (e0 < 0 || e1 < 0 || e2 < 0) continue;
          let z = this.stored(e0 * poly[v0 + CARRIED + 3]! + e1 * poly[v1 + CARRIED + 3]! + e2 * poly[v2 + CARRIED + 3]!);
          const at = py * W + px;
          // The face may be nearer than the wood's back that draws it: it is tested once its depth is known.
          if (z >= this.depth[at]! && !faced) continue;
          if (this.hand !== 0 && nearKeeps(this.handAt, this.handFrom, this.handTo, px, H - 1 - py) !== this.hand > 0) continue;
          if (this.swap !== 0 && !swapKeeps(this.swap, px, H - 1 - py)) continue;
          const q0 = e0 * i0, q1 = e1 * i1, q2 = e2 * i2;
          const qs = 1 / (q0 + q1 + q2);
          for (let i = 0; i < CARRIED; i++) carried[i] = (q0 * poly[v0 + i]! + q1 * poly[v1 + i]! + q2 * poly[v2 + i]!) * qs;
          if (carried[1]! < this.transfer) continue;
          if (cut && fell.keeps(carried[0]!, carried[1]!, carried[2]!) < 0) continue;
          const above = fell.above, within = fell.inside;
          if (faced) {
            // Over the face's plane, which for a top being eaten is the cut's until its own has come up to it.
            const over = above - fell.face, eye = fell.eye - fell.face;
            if (over * eye > 0) continue;
            // Where the eye's ray meets the plane, lit by the plane's normal; inside the trunk's core and the wood's own reach, as deep as the plane.
            const t = Math.max(0, Math.min(1, eye / (eye - over)));
            for (let i = 0; i < 3; i++) {
              carried[i]! *= t;
              carriedNormal[i] = eye > 0 ? -fell.up[i]! : fell.up[i]!;
            }
            const turn = Math.abs(carried[0]! * fell.up[0]! + carried[1]! * fell.up[1]! + carried[2]! * fell.up[2]!) / Math.hypot(carried[0]!, carried[1]!, carried[2]!);
            const steep = smoothStep(FELL_LOW, FELL_STEEP, turn), core = fell.at[3]!, far = Math.hypot(carried[0]! - fell.at[0]!, carried[1]! - fell.at[1]!, carried[2]! - fell.at[2]!);
            // Outside the column it is no face: the back of a root seen through a gap between roots.
            if (fell.columned && far > fell.reach) continue;
            if (far < Math.min(core, FELL_IN * fell.off + (core - FELL_IN * fell.off) * steep)) {
              z = this.stored((m[2]! * carried[0]! + m[6]! * carried[1]! + m[10]! * carried[2]! + m[14]!) / (m[3]! * carried[0]! + m[7]! * carried[1]! + m[11]! * carried[2]!));
            }
            if (z >= this.depth[at]!) continue;
          }
          if (this.digitOn && this.digitHere(poly, CARRIED + 2, v0, v1, v2, e0, e1, e2, e0x, e1x, e0y, e1y, carried[0]!, carried[1]!, carried[2]!) < 0) continue;
          const u = carried[3]!, v = carried[4]!;
          if (s.label === EXHAUST) {
            const dist = Math.hypot(carried[0]!, carried[1]!, carried[2]!);
            const n = Math.hypot(carriedNormal[0]!, carriedNormal[1]!, carriedNormal[2]!);
            const facing = -(carried[0]!*carriedNormal[0]! + carried[1]!*carriedNormal[1]! + carried[2]!*carriedNormal[2]!) / Math.max(1e-10, dist*n);
            const alpha = exhaustLight(light, v, u, facing, p.frame[FRAME.exhaustPhase]!, p.frame[FRAME.exposure]!);
            shown(rgb, light, dist, p, carried[0]!, carried[1]!, carried[2]!);
            for (let c = 0; c < 3; c++) {
              const channel = at*4 + c;
              this.color[channel] = this.color[channel]! * (1-alpha) + 255*rgb[c]!*alpha;
            }
            this.fragments++;
            continue;
          }
          if (s.label === DROP_GLOW) {
            // A supply drop's light with no surface (supply-light.ts dropGlow), blended over what is behind it.
            const dist = Math.hypot(carried[0]!, carried[1]!, carried[2]!);
            const n = Math.hypot(carriedNormal[0]!, carriedNormal[1]!, carriedNormal[2]!);
            const facing = Math.abs(carried[0]! * carriedNormal[0]! + carried[1]! * carriedNormal[1]! + carried[2]! * carriedNormal[2]!) / Math.max(1e-10, dist * n);
            const fx = p.drawEffect, o = this.drawing * 4;
            const alpha = dropGlow(energy, Math.floor(8 * v), u, facing, fx[o]!, fx[o + 1]!, fx[o + 2]!, fx[o + 3]!);
            for (let c = 0; c < 3; c++) {
              const channel = at * 4 + c;
              this.color[channel] = this.color[channel]! * (1 - alpha) + 255 * (1 - Math.exp(-energy[c]!)) * alpha;
            }
            this.fragments++;
            continue;
          }
          if (s.label === DROP_LIGHT || (s.label === DROP_ALLOY && v >= 6)) {
            // Its capsule's lit strip (dropLight), a surface: by which row of the strip it is and where across it.
            this.fragments++;
            this.depth[at] = z;
            this.deferred[at] = 0;
            this.pickKind[at] = pickKind;
            this.pickId[at] = pickId;
            this.pickBone[at] = bone;
            this.pickDraw[at] = this.drawing;
            this.cover[at] = 1;
            const row = 8 * v, band = Math.floor(row);
            const fx = p.drawEffect, o = this.drawing * 4;
            if (s.label === DROP_ALLOY) {
              const dot = carried[0]! * carriedNormal[0]! + carried[1]! * carriedNormal[1]! + carried[2]! * carriedNormal[2]!;
              const length = Math.hypot(carried[0]!, carried[1]!, carried[2]!) * Math.hypot(carriedNormal[0]!, carriedNormal[1]!, carriedNormal[2]!);
              dropGlass(energy, u, v, Math.abs(dot) / Math.max(1e-9, length), fx[o]!, fx[o + 1]!, fx[o + 2]!);
            } else dropLight(energy, band, 2 * Math.max(0, Math.min(1, (row - band - 0.04) / 0.92)) - 1, fx[o]!, fx[o + 1]!, fx[o + 2]!, fx[o + 3]!);
            for (let c = 0; c < 3; c++) this.color[at * 4 + c] = 255 * (1 - Math.exp(-energy[c]!));
            continue;
          }
          if (s.label === CHANNEL) {
            // An instrument's own light by where its strip says it is, as SURFACE draws it with no light target.
            this.fragments++;
            this.depth[at] = z;
            this.deferred[at] = 0;
            this.pickKind[at] = pickKind;
            this.pickId[at] = pickId;
            this.pickBone[at] = bone;
            this.pickDraw[at] = this.drawing;
            this.cover[at] = 1;
            const dist = Math.hypot(carried[0]!, carried[1]!, carried[2]!);
            const n = Math.hypot(carriedNormal[0]!, carriedNormal[1]!, carriedNormal[2]!);
            const facing = Math.abs(carried[0]! * carriedNormal[0]! + carried[1]! * carriedNormal[1]! + carried[2]! * carriedNormal[2]!) / Math.max(1e-10, dist * n);
            const row = 8 * v, band = Math.floor(row), strip = band === CHANNEL_STRIP;
            const across = strip ? 2 * Math.max(0, Math.min(1, (row - band - 0.04) / 0.92)) - 1 : Math.sqrt(Math.max(0, 1 - facing * facing));
            eyeEnergy(p.frame, carried[0]!, carried[1]!, carried[2]!, strip ? NaN : u * 32, across, dist * 0.0015, energy);
            for (let c = 0; c < 3; c++) this.color[at * 4 + c] = 255 * (1 - Math.exp(-energy[c]! * (band === CHANNEL_DIM ? 0.3 : 1)));
            continue;
          }
          // The picture to sample is chosen by how far the texture coordinate moves to the next pixel right and to the next down.
          const r0 = (e0 + e0x) * i0, r1 = (e1 + e1x) * i1, r2 = (e2 - e0x - e1x) * i2;
          const d0 = (e0 + e0y) * i0, d1 = (e1 + e1y) * i1, d2 = (e2 - e0y - e1y) * i2;
          const ux = (r0 * poly[v0 + 3]! + r1 * poly[v1 + 3]! + r2 * poly[v2 + 3]!) / (r0 + r1 + r2) - u;
          const vx = (r0 * poly[v0 + 4]! + r1 * poly[v1 + 4]! + r2 * poly[v2 + 4]!) / (r0 + r1 + r2) - v;
          const uy = (d0 * poly[v0 + 3]! + d1 * poly[v1 + 3]! + d2 * poly[v2 + 3]!) / (d0 + d1 + d2) - u;
          const vy = (d0 * poly[v0 + 4]! + d1 * poly[v1 + 4]! + d2 * poly[v2 + 4]!) / (d0 + d1 + d2) - v;
          const spread = Math.log2(Math.max(Math.hypot(ux, vx), Math.hypot(uy, vy)));
          sample(s.maps[0]!, u, v, spread, base);
          if (base[3]! < s.cutoff) continue;
          // A pane of a vehicle's glass keeps every other pixel (vehicle-glass.ts), as a frame without samples has it;
          // where the frame has them the GPU's pane covers half of every pixel's, so its pixels are marked half covered.
          const glass = s.glass > 0 && !wheel && glassAt(s.glass, u, v, carried[20]!);
          let glassBack = 0;
          if (glass) {
            if (glassCovers(false, px, H - 1 - py) === 0) continue;
            const dist = Math.hypot(carried[0]!, carried[1]!, carried[2]!), n = Math.hypot(carriedNormal[0]!, carriedNormal[1]!, carriedNormal[2]!);
            glassBack = glassReflected(-(carried[0]!*carriedNormal[0]! + carried[1]!*carriedNormal[1]! + carried[2]!*carriedNormal[2]!) / Math.max(1e-10, dist*n), p.frame[FRAME.streetLook]!);
          }
          this.fragments++;
          if (s.label !== LENS) {
            this.depth[at] = z;
            this.deferred[at] = 0;
            this.pickKind[at] = faced ? PICK_CUT : pickKind;
            this.pickId[at] = pickId;
            this.pickBone[at] = bone;
            this.pickDraw[at] = this.drawing;
            this.cover[at] = glass && p.frame[GLASS_AT]! > 0.5 ? 0.5 : s.cutoff > 0 ? covered(s.maps[0]!, base[3]!, s.cutoff, u, v, ux, vx, uy, vy, spread) : 1;
          }
          sample(s.maps[1]!, u, v, spread, bump);
          sample(s.maps[2]!, u, v, spread, mro);
          sample(s.maps[3]!, u, v, spread, mask);
          sample(s.maps[4]!, u, v, spread, mask2);
          const dist = Math.hypot(carried[0]!, carried[1]!, carried[2]!);
          for (let i = 0; i < 3; i++) eye[i] = -carried[i]! / dist;
          if (s.masked) dyed(albedo, base, s.tint, this.dyes, mask, mask2);
          else for (let c = 0; c < 3; c++) albedo[c] = base[c]! * s.tint[c]!;
          if (faced) {
            // End grain across the plane from the trunk's line, flat and rough.
            const qx = carried[0]! - fell.at[0]!, qy = carried[1]! - fell.at[1]!, qz = carried[2]! - fell.at[2]!, up = fell.up, along = fell.along;
            const side = (up[1]! * along[2]! - up[2]! * along[1]!) * qx + (up[2]! * along[0]! - up[0]! * along[2]!) * qy + (up[0]! * along[1]! - up[1]! * along[0]!) * qz;
            fellGrain(albedo, qx * along[0]! + qy * along[1]! + qz * along[2]!, side, fell.heart, fell.palm, (2 * dist) / (H * Math.hypot(m[1]!, m[5]!, m[9]!)));
            mro.set(FACE_MRO);
            bump[0] = bump[1] = 128 / 255;
          }
          if (cut && fell.gap === fell.gap) fellAsh(albedo, fell.heat, above);
          if (s.rock) rockGrain(s.rock, albedo, bump, mask, mask2, u, v, spread, dist);
          if (s.print >= 0) printedOver(albedo, base, s.grey, p.printTable, s.print, this.prints[s.print] ?? null, p.printSwatches, u, v, ux, vx, uy, vy);
          if (s.pieceWear > 0) for (let i = 0; i < 3; i++) albedo[i]! *= wearShade(s.pieceWear);
          // As SURFACE's PIECE_SPALL: past worn, lost to its core in patches where the tier reads the finishes in full.
          if (s.pieceWear >= 2 && p.lit && p.tier.finish === "full") {
            const n = Math.hypot(carriedNormal[0]!, carriedNormal[1]!, carriedNormal[2]!) * (back ? -1 : 1) || 1;
            const lost = spalled(carried[0]! + p.camX, carried[1]! + p.camY, carried[2]! + p.camZ, carriedNormal[0]! / n, carriedNormal[1]! / n, carriedNormal[2]! / n, s.pieceWear);
            if (lost[0]! > 0.5) {
              albedo.set(SPALL_LINEAR);
              mro.set([1, 1, 0]);
              bump[0] = bump[1] = 128 / 255;
            }
            for (let i = 0; i < 3; i++) albedo[i]! *= 1 - SPALL_RIM * lost[1]!;
          }
          if (s.layer) {
            sample(s.layer, u, v, spread, layer);
            wounded(albedo, mro, layer, s.level, wearLate(s.wear, carried[12]!, carried[13]!, carried[14]!));
          }
          if (s.label === DROP_ALLOY) dropMetal(albedo, Math.floor(v));
          if (s.weather) weatherVehicle(albedo,mro,carried[15]!,carried[16]!,carried[17]!,s.seed,s.weather,s.label === BURNT_SHEET);
          if (s.bend && p.lit && p.tier.finish === "full" && p.frame[FRAME.roadOff]! < 7.5) {
            // As SURFACE's BENT_WEAR: by where the pixel lies along the kerb, and how far that moves to the next pixel.
            const right = (r0 * poly[v0 + 15]! + r1 * poly[v1 + 15]! + r2 * poly[v2 + 15]!) / (r0 + r1 + r2) - carried[15]!;
            const down = (d0 * poly[v0 + 15]! + d1 * poly[v1 + 15]! + d2 * poly[v2 + 15]!) / (d0 + d1 + d2) - carried[15]!;
            const up = carriedNormal[1]! / (Math.hypot(carriedNormal[0]!, carriedNormal[1]!, carriedNormal[2]!) || 1);
            bentWear(albedo, mro, carried[15]!, carried[16]!, carried[17]!, back ? -up : up, s.seed, s.bend.panel, s.bend.walk, Math.abs(right) + Math.abs(down), s.bend.tactile ?? false);
          }
          bumped(normal, carriedNormal, carriedTangent, bump[0]!, bump[1]!, back);
          let coat = 0, chrome = 0, own = 1;
          if (wheel) {
            const t = Math.max(0, Math.min(1, (dist - 8) / 16));
            let rightSquared = 0, downSquared = 0;
            for (let j=15; j<18; j++) {
              const right = (r0*poly[v0+j]!+r1*poly[v1+j]!+r2*poly[v2+j]!)/(r0+r1+r2)-carried[j]!;
              const down = (d0*poly[v0+j]!+d1*poly[v1+j]!+d2*poly[v2+j]!)/(d0+d1+d2)-carried[j]!;
              rightSquared += right*right;
              downSquared += down*down;
            }
            const footprint = Math.sqrt(Math.max(rightSquared,downSquared));
            const damage = Math.max(0, Math.min(1, (s.level-0.15)/0.7));
            const near = (1-t*t*(3-2*t))*(1-damage*damage*(3-2*damage));
            const radial = Math.hypot(carried[16]!, carried[17]!), outboard = carried[15]!*Math.sign(s.rest![(bone-1)*3]!);
            // The wheel's way out from its hub, as SURFACE_VERTEX turns it into the world, and its axle.
            const b = (s.firstBone+bone-1)*BONE_FLOATS, m = p.bones;
            const scale = Math.hypot(m[b]!,m[b+4]!,m[b+8]!);
            const y = carried[16]!/scale, z = carried[17]!/scale;
            const dx=m[b+1]!*y+m[b+2]!*z, dy=m[b+5]!*y+m[b+6]!*z, dz=m[b+9]!*y+m[b+10]!*z;
            const rubber = rubberShare(mro[2]!, mro[1]!, radial);
            own = tyreOpen(dy, outboard, rubber);
            mro[0]! += (1-mro[0]!)*rubber;
            chrome = wheelFinish(albedo, mro, mask[2]!, rubber*near, near, carried[15]!, carried[16]!, carried[17]!, seed, footprint, outboard);
            if (rubber*near > 0 && footprint < 0.023) {
              // The relief's slope turned into the world, along the face, as SURFACE has it from its derivatives.
              tireRelief(relief, carried[15]!, carried[16]!, carried[17]!, footprint);
              const sx = (m[b]!*relief[0]! + m[b+1]!*relief[1]! + m[b+2]!*relief[2]!)/scale;
              const sy = (m[b+4]!*relief[0]! + m[b+5]!*relief[1]! + m[b+6]!*relief[2]!)/scale;
              const sz = (m[b+8]!*relief[0]! + m[b+9]!*relief[1]! + m[b+10]!*relief[2]!)/scale;
              const across = (sx*nx + sy*ny + sz*nz)/(nx*nx + ny*ny + nz*nz), k = rubber*near;
              normal[0]! -= k*(sx - nx*across);
              normal[1]! -= k*(sy - ny*across);
              normal[2]! -= k*(sz - nz*across);
              const length = Math.hypot(normal[0]!, normal[1]!, normal[2]!);
              for (let c=0; c<3; c++) normal[c]! /= length;
            }
            if (chrome > 0) {
              const dot=normal[0]!*dx+normal[1]!*dy+normal[2]!*dz;
              let bend = 0;
              const radius = Math.hypot(carried[16]!, carried[17]!);
              if (s.spokeCrown && radius > 0.18 && radius < 0.64) {
                const across = Math.max(-1, Math.min(1, (Math.sin(5 * Math.atan2(carried[17]!, carried[16]!)) * radius) / 0.3667));
                const base = Math.min(1, (radius - 0.18) / 0.07),
                  tip = Math.min(1, (0.64 - radius) / 0.07);
                bend = (0.7 * Math.sign(carried[15]!) * across * base * base * (3 - 2 * base) * tip * tip * (3 - 2 * tip)) / radius;
              }
              const nx = normal[0]!,
                ny = normal[1]!,
                nz = normal[2]!;
              normal[0]! += chrome * (0.88 * (dx - nx * dot) + bend * (ny * dz - nz * dy));
              normal[1]! += chrome * (0.88 * (dy - ny * dot) + bend * (nz * dx - nx * dz));
              normal[2]! += chrome * (0.88 * (dz - nz * dot) + bend * (nx * dy - ny * dx));
              const length = Math.hypot(normal[0]!,normal[1]!,normal[2]!);
              for (let c=0; c<3; c++) normal[c]! /= length;
            }
          }
          const nl = (back ? -1 : 1) / Math.hypot(carriedNormal[0]!, carriedNormal[1]!, carriedNormal[2]!);
          if (!wheel && s.wheelBones) {
            const side = back ? -1 : 1;
            own = bodyOpen(carried[15]!, carried[16]!, carried[17]!, carried[18]!*side, carried[19]!*side, carried[20]!*side, -carriedNormal[1]!*nl, s.rest!, s.wheelBones, s.center, s.half);
          }
          mro[0] = Math.min(mro[0]!, own);
          const lens = s.label === LENS, armor = s.label === ENAMEL_ARMOR, instrument = s.label === INSTRUMENT, eyed = s.label === EYE;
          let skin = 0;
          if (s.label === SKIN) {
            // As SURFACE's: how far the way to the eye turns to the next pixel right and down, times the distance.
            let across = 0;
            for (const [w0, w1, w2] of [[r0, r1, r2], [d0, d1, d2]]) {
              const at0 = (w0! * poly[v0]! + w1! * poly[v1]! + w2! * poly[v2]!) / (w0! + w1! + w2!);
              const at1 = (w0! * poly[v0 + 1]! + w1! * poly[v1 + 1]! + w2! * poly[v2 + 1]!) / (w0! + w1! + w2!);
              const at2 = (w0! * poly[v0 + 2]! + w1! * poly[v1 + 2]! + w2! * poly[v2 + 2]!) / (w0! + w1! + w2!);
              const l = Math.hypot(at0, at1, at2);
              across = Math.max(across, Math.hypot(at0 / l + eye[0]!, at1 / l + eye[1]!, at2 / l + eye[2]!));
            }
            const near = skinNear(across * dist, p.tier.threshold);
            skin = (s.masked ? mask[0]! : 1) * near;
            mro[0] = 1 + (mro[0]! - 1) * near;
            mro[1] = 1 + (mro[1]! - 1) * near;
          }
          const machined = s.label === MACHINED || s.label === DROP_ALLOY, glazed = instrument || machined;
          const glassWhere = s.glassRegion < 0 ? 0 : glowShare(s.glassRegion, mask, mask2);
          mro[1]! += (GLASS_ROUGH - mro[1]!) * glassWhere;
          mro[2]! *= 1 - glassWhere;
          const polished = Math.max(glassWhere, lens || eyed ? 1 : armor || glazed ? polishMask(mro[1]!) : 0);
          let opticalNormal = normal, specularLayer = 0;
          const gloss = p.frame[FRAME.streetLook]!;
          if (polished > 0) {
            const t = Math.max(0, Math.min(1, (mro[2]! - 0.45) / (0.86 - 0.45)));
            const metal = t*t*(3-2*t);
            specularLayer = polished*(1-metal);
            const smooth = lens ? 0 : eyed ? 1 : 0.72*specularLayer;
            if (eyed) mro[1] = Math.max(mro[1]!, EYE_UNDER);
            for (let c = 0; c < 3; c++) coatingNormal[c] = normal[c]!*(1-smooth) + carriedNormal[c]!*nl*smooth;
            const length = Math.hypot(coatingNormal[0]!, coatingNormal[1]!, coatingNormal[2]!);
            for (let c = 0; c < 3; c++) coatingNormal[c]! /= length;
            opticalNormal = coatingNormal;
            if (armor) {
              const plated = polished*metal;
              for (let c = 0; c < 3; c++) {
                const pigment = albedo[c]!;
                albedo[c] = pigment*(1-0.12*specularLayer)*(1-plated) + (0.23*pigment + 0.77*platinum[c]!)*plated;
              }
              mro[1]! += plated*(glossRoughness(Math.max(0.095, mro[1]!*0.58), 1, gloss) - mro[1]!);
            }
            if (instrument) mro[1]! += polished*metal*(glossRoughness(Math.max(0.095, mro[1]!*0.7), 1, gloss) - mro[1]!);
            if (machined) mro[1] = Math.max(mro[1]!, MACHINED_SATIN*metal);
          }
          const twice = 2 * (opticalNormal[0]! * eye[0]! + opticalNormal[1]! * eye[1]! + opticalNormal[2]! * eye[2]!);
          const edge = 1 - Math.max(0, Math.min(1, twice*0.5));
          for (let i = 0; i < 3; i++) reflected[i] = twice * opticalNormal[i]! - eye[i]!;
          // As SURFACE has it, the light from the ground is the pixel's before anything mirrors the sky.
          const open = this.opened(carried[0]!, carried[1]!, carried[2]!, carriedNormal[0]! * nl, carriedNormal[1]! * nl, carriedNormal[2]! * nl, false, bone === 0);
          skyFrom(mirrored, p.frame, reflected, this.look);
          if (s.body) bodyMirror(mirrored, p.frame, reflected, mro[1]!);
          if (instrument) {
            albedo2.fill(0);
            eyeGlint(p.frame, albedo2, carried[0]!, carried[2]!, reflected[1]!);
            for (let c = 0; c < 3; c++) mirrored[c]! += albedo2[c]!;
          }
          let alpha = 1;
          if (s.label === CHITIN) {
            coat = chitinFilm(albedo, mirrored, mro[2]!, edge);
          } else if (polished > 0) {
            const rough = glossRoughness(lens ? 0.12 : mro[1]! + (0.20-mro[1]!)*specularLayer, 1, gloss);
            plainSky.set(mirrored);
            polishedSky(mirrored, p.frame, reflected, rough);
            if (machined) {
              const t = Math.max(0, Math.min(1, (mro[2]! - 0.45) / (0.86 - 0.45))), metal = t*t*(3-2*t);
              for (let c = 0; c < 3; c++) mirrored[c]! += (plainSky[c]! - mirrored[c]!) * metal;
            }
            streetMirror(mirrored, p, reflected, carried[0]!, carried[1]!, carried[2]!, rough, polished);
            const edge2 = edge*edge;
            if (lens) {
              alpha = visor.cover + (visor.edgeCover-visor.cover)*edge2;
              coat = visor.coat + (visor.edgeCoat-visor.coat)*edge2;
              for (let c = 0; c < 3; c++) mirrored[c]! *= lensTint[c]! + (lensRim[c]!-lensTint[c]!)*edge2;
            } else {
              const grey = 0.2126*mirrored[0]! + 0.7152*mirrored[1]! + 0.0722*mirrored[2]!;
              for (let c = 0; c < 3; c++) mirrored[c]! += (grey-mirrored[c]!)*0.18*specularLayer;
              coat = specularLayer*(eyed ? EYE_COAT + EYE_RIM*edge2*edge : glazed ? 0.055 + 0.45*edge2*edge : 0.16 + 0.51*edge2);
            }
          } else if (!armor && !glazed && s.label !== SKIN && s.label) {
            const share = receiver(s.label, mask[0]!, mro[1]!, mro[2]!);
            if (share > 0) {
              const paint = s.label === PAINT || s.label === BURNT_SHEET ? mask[0]!*Math.max(0,Math.min(1,(0.72-mro[1]!)*3.5)) : 0;
              mro[1] = Math.max(0.07,Math.min(1,mro[1]!+coatWear(u,v,seed,2**spread)*share*(1-0.96*chrome)-0.19*paint));
              mro[1] = glossRoughness(mro[1]!,share,p.frame[FRAME.streetLook]!);
              streetMirror(mirrored,p,reflected,carried[0]!,carried[1]!,carried[2]!,mro[1]!,share);
              const nv = Math.max(0,Math.min(1,normal[0]!*eye[0]!+normal[1]!*eye[1]!+normal[2]!*eye[2]!));
              coat = (1+0.5*p.frame[FRAME.streetLook]!)*paint*(0.045+0.22*(1-nv)**5)*(1-mro[1]!);
            }
          }
          if (machined && p.frame[SHORE_AT] !== 0) {
            submergedMirror(mirrored, -(carried[1]! + p.frame[FRAME.eyeHeight]!), reflected[1]!);
          }
          if (chrome > 0) {
            const sky = FRAME.skyAbove, grey = 0.2126*p.frame[sky]!+0.7152*p.frame[sky+1]!+0.0722*p.frame[sky+2]!;
            const incident = 0.2126*mirrored[0]!+0.7152*mirrored[1]!+0.0722*mirrored[2]!;
            const visibility = incident/(incident + 0.26*grey + 0.00001);
            const fill = chrome*(0.12+1.15*2**(-9*Math.abs(reflected[1]!-0.12)))*(0.40+2.20*visibility);
            const neutral = 0.06*grey+0.00001;
            for (let c=0; c<3; c++) {
              const hue = 0.35+0.65*(mirrored[c]!+neutral)/(incident+neutral);
              mirrored[c] = mirrored[c]!*(1+0.85*chrome*visibility)+(0.55*p.frame[sky+c]!+0.45*grey)*fill*hue;
            }
          }
          opened.set([mro[0]! * open, mro[1]!, mro[2]!]);
          const cast = ballShade(p, carried[0]!, carried[1]!, carried[2]!);
          const road = roadLight(p.frame, carried[0]!, carried[1]!, carried[2]!, carriedNormal[0]! * nl, carriedNormal[1]! * nl, carriedNormal[2]! * nl);
          lit(light, albedo, opened, normal, eye, p.frame, mirrored, cast, DIELECTRIC + (SKIN_F0 - DIELECTRIC) * skin, road);
          for (let c = 0; c < 3; c++) light[c]! *= 1 - GLASS_CLEAR * glassWhere;
          scattered(light, albedo, mro[2]!, normal, p.frame, skin, cast);
          if (s.label === HAIR) hairShine(light, albedo, hairBand(normal, carriedNormal, carriedTangent, eye, p.frame), p.frame, cast);
          for (let c=0; c<3; c++) light[c] = light[c]!*(1-coat)+mirrored[c]!*open*own*coat;
          if (specularLayer > 0) {
            let variance = 0;
            for (let k = 5; k < 8; k++) {
              const dx = (r0*poly[v0+k]! + r1*poly[v1+k]! + r2*poly[v2+k]!)/(r0+r1+r2) - carried[k]!;
              const dy = (d0*poly[v0+k]! + d1*poly[v1+k]! + d2*poly[v2+k]!)/(d0+d1+d2) - carried[k]!;
              variance += dx*dx + dy*dy;
            }
            direct(light, p.frame, FRAME.sun, FRAME.sunColor, coatingF0, 1, 0.00104976 + Math.min(0.024, 0.16*variance),
              opticalNormal, eye, Math.max(0.001, 1-edge), specularLayer * (moonCasts(p.frame) ? 1 : cast));
          }
          if (glass) for (let c = 0; c < 3; c++) light[c] = light[c]! + (mirrored[c]!*open - light[c]!)*Math.min(1, 2*glassBack);
          through(light, albedo, mro, normal, p.frame, s.sheet, cast);
          bounce.fill(1);
          const strength = glowAt(s.emissive, dist), glow = strength * (glowShare(s.glowRegion, mask, mask2) + glassWhere * GLASS_GLOW * (1 + (GLASS_EDGE - 1) * edge));
          if (glow) {
            for (let c = 0; c < 3; c++) glowLight[c] = albedo[c]! * glow;
            capGlow(glowLight, strength, s.glowCap);
            for (let c = 0; c < 3; c++) light[c]! += glowLight[c]!;
          }
          if (cut && fell.heat > 0) {
            // As FELL_HEAT: the cut's light, the same whatever the exposure.
            fellHeat(glowLight, fell.heat, above, within, faced, fell.gap);
            for (let c = 0; c < 3; c++) light[c]! += glowLight[c]! / Math.max(p.frame[FRAME.exposure]!, 1e-6);
          }
          shown(rgb, light, dist, p, carried[0]!, carried[1]!, carried[2]!);
          for (let c = 0; c < 3; c++) {
            const channel = at * 4 + c, lit = transferColor(rgb[c]!, c, carried[1]! - this.transfer), value = (this.digitOn ? digitShown(this.digitLook, lit, c) : lit) * 255;
            this.color[channel] = alpha === 1 ? value : this.color[channel]! * (1-alpha) + value*alpha;
          }
        }
      }
    }
  }

  /**
   * The depth map of shadow cascade `k` of the frame last rendered, `size` texels a side, drawn from its caster list and
   * the tiles that cast into it: 0 nearest the sun to 1, and 1 where nothing casts. Row 0 is the square's -y edge in the
   * light space. Faces turned to the sun are left out, since back faces cast, but on two-sided casters, and what lies
   * between the sun and the square is flattened onto its near face. Bodies follow one bone a vertex, and cut-out
   * casters are drawn whole.
   */
  cascade(p: FramePacket, k: number, size: number): Float32Array {
    const out = new Float32Array(size * size).fill(1);
    this.fell.mode = 0;
    const m = p.cascades.subarray(k * 16, k * 16 + 16);
    const hf = this.hf;
    const row = TILE_QUADS + 1;
    const pos = new Float32Array(row * row * 3);
    for (let t = 0; t < p.tileCount; t++) {
      if ((p.tilePass[t]! & (TILE_CASTS << k)) === 0) continue;
      const stride = p.tiles[t * 4 + 3]!;
      for (let gz = 0; gz < row; gz++) {
        for (let gx = 0; gx < row; gx++) {
          const i = Math.min(p.tileOrigin[t * 2]! + gx * stride, hf.nx - 1);
          const j = Math.min(p.tileOrigin[t * 2 + 1]! + gz * stride, hf.nz - 1);
          pos.set([i * hf.cell - p.camX, hf.sample(i, j) - p.camY, j * hf.cell - p.camZ], (gz * row + gx) * 3);
        }
      }
      for (let a = 0; a < row * TILE_QUADS; a++) {
        if (a % row === TILE_QUADS) continue;
        this.castTriangle(out, size, m, pos, a + row + 1, a + 1, a, false);
        this.castTriangle(out, size, m, pos, a + row, a + row + 1, a, false);
      }
    }
    for (let e = 0; e < p.casterCount; e++) {
      if ((p.casterCascades[e]! & (1 << k)) === 0) continue;
      const flags = p.casterFlags[e]!;
      const lod = this.decode(p.casterMesh[e]!, p.casterLod[e]!, p.casterSlot[e]!);
      const transient = p.casterBuffer[e] === TRANSIENT_BUFFER;
      const buffer = transient ? null : this.buffers.get(p.casterBuffer[e]!);
      if (!transient && !buffer) throw new Error(`caster ${e} uses buffer ${p.casterBuffer[e]} which was never uploaded`);
      const data = transient ? p.transient : buffer!.data;
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const run = (flags & (DRAW_TEXTURED | DRAW_RANGED)) !== 0;
      const [from, to] = run ? [p.casterFirstIndex[e]!, p.casterFirstIndex[e]! + p.casterIndexCount[e]!] : [0, lod.indices.length];
      const n = lod.positions.length / 3;
      const place = new Float32Array(n * 3);
      this.fell.begin(p.casterFell, e, lod.positions);
      for (let c = 0; c < p.casterInstances[e]!; c++) {
        const at = (p.casterFirst[e]! + c) * INSTANCE_BYTES;
        const px = view.getFloat32(at, true), py = view.getFloat32(at + 4, true), pz = view.getFloat32(at + 8, true);
        this.fell.place(data, at, p.casterOffset[e * 3]!, p.casterOffset[e * 3 + 1]!, p.casterOffset[e * 3 + 2]!, p.bones);
        if ((flags & DRAW_SKINNED) !== 0) {
          const first = view.getUint16(at + 12, true);
          for (let v = 0; v < n; v++) {
            let m: ArrayLike<number> = p.bones, b = (first + lod.bones[v]!) * BONE_FLOATS;
            if ((flags & DRAW_ONE_BONE) !== 0) {
              standing(p.bones, p.casterOffset[e * 3]!, lod.bones[v]!, first, stood);
              m = stood;
              b = 0;
            }
            const [lx, ly, lz] = [lod.positions[v * 3]! + px, lod.positions[v * 3 + 1]! + py, lod.positions[v * 3 + 2]! + pz];
            for (let r = 0; r < 3; r++) place[v * 3 + r] = m[b + r * 4]! * lx + m[b + r * 4 + 1]! * ly + m[b + r * 4 + 2]! * lz + m[b + r * 4 + 3]!;
          }
        } else {
          // As DEPTH_VERTEX's pieceFit.
          const fit = (flags & DRAW_PIECE) !== 0 ? this.pieceFit : null;
          fit?.begin(p.frameTables.get(p.casterBuffer[e]!), data, at);
          const yaw = (view.getUint16(at + 12, true) / 65536) * Math.PI * 2;
          const [s, co] = fit ? [fit.s, fit.c] : [Math.sin(yaw), Math.cos(yaw)];
          const grow = (flags & DRAW_SIZED) !== 0 ? data[at + 14 + SIZE_REGION]! / SIZE_UNITS : 1;
          const [ix, iy, iz] = [px + p.casterOffset[e * 3]!, py + p.casterOffset[e * 3 + 1]!, pz + p.casterOffset[e * 3 + 2]!];
          const bend = this.bendOf(flags, p.casterBuffer[e]!, p.casterFirst[e]! + c), b = this.bentFlat;
          for (let v = 0; v < n; v++) {
            let [lx, ly, lz] = [lod.positions[v * 3]! * grow, lod.positions[v * 3 + 1]! * grow, lod.positions[v * 3 + 2]! * grow];
            if (bend) {
              bendVertex(b, bend, lx, ly, lz, 0, 1, 0, 1, 0, 0);
              [lx, ly, lz] = [b[0]!, b[1]!, b[2]!];
            }
            if (fit) {
              fit.vertex(lx, ly, lz);
              [lx, ly, lz] = [fit.x, fit.y, fit.z];
            }
            place.set([co * lx + s * lz + ix, ly + iy, -s * lx + co * lz + iz], v * 3);
            if ((flags & DRAW_SIZED) && data[at + 18]) swayVertex(place, v, ly, data[at + 18]!);
          }
        }
        const rows = (p.pieceRowOf.get(p.casterBuffer[e]!) ?? 0) * 9;
        const transfer = (flags & DRAW_SKINNED) !== 0 && p.casterOffset[e * 3 + 1] === 1 ? p.casterOffset[e * 3 + 2]! : -Infinity;
        for (let t = from; t < to; t += 3) {
          const word = lod.piece ? lod.piece[lod.indices[t + 2]!]! : 0;
          if (word === 0 || pieceShown(p.pieces, p.pieceRows, rows, word)) this.castTriangle(out, size, m, place, lod.indices[t]!, lod.indices[t + 1]!, lod.indices[t + 2]!, (flags & DRAW_TWO_SIDED) !== 0, transfer);
        }
      }
    }
    return out;
  }

  /** One triangle of camera-relative corners into a cascade's depth map through its matrix `m`. */
  private castTriangle(out: Float32Array, size: number, m: Float32Array, pos: Float32Array, ia: number, ib: number, ic: number, twoSided: boolean, transfer = -Infinity): void {
    const corner = (i: number, row: number): number => m[row]! * pos[i * 3]! + m[4 + row]! * pos[i * 3 + 1]! + m[8 + row]! * pos[i * 3 + 2]! + m[12 + row]!;
    const [ax, ay, bx, by, cx, cy] = [corner(ia, 0), corner(ia, 1), corner(ib, 0), corner(ib, 1), corner(ic, 0), corner(ic, 1)];
    // Seen from the sun, counter-clockwise faces it.
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (area === 0 || (area > 0 && !twoSided)) return;
    // As FELL_CLIP in the depth texts: a cut tree casts what its side of the cut keeps.
    const fell = this.fell, cut = fell.mode > 0;
    const over = cut ? [ia, ib, ic].map((i) => fell.over(pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!)) : null, inside = cut ? [ia, ib, ic].map((i) => fell.column(i)) : null;
    const [az, bz, cz] = [ia, ib, ic].map((i) => Math.max(-1, corner(i, 2))) as [number, number, number];
    const t = (v: number): number => ((v + 1) / 2) * size;
    const [u0, v0, u1, v1, u2, v2] = [t(ax), t(ay), t(bx), t(by), t(cx), t(cy)];
    const inv = 1 / ((u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0));
    for (let j = Math.max(0, Math.floor(Math.min(v0, v1, v2))); j <= Math.min(size - 1, Math.ceil(Math.max(v0, v1, v2))); j++) {
      for (let i = Math.max(0, Math.floor(Math.min(u0, u1, u2))); i <= Math.min(size - 1, Math.ceil(Math.max(u0, u1, u2))); i++) {
        const [x, y] = [i + 0.5, j + 0.5];
        const e0 = ((u1 - x) * (v2 - y) - (u2 - x) * (v1 - y)) * inv;
        const e1 = ((u2 - x) * (v0 - y) - (u0 - x) * (v2 - y)) * inv;
        const e2 = 1 - e0 - e1;
        if (e0 < 0 || e1 < 0 || e2 < 0) continue;
        if (transfer > -Infinity && e0 * pos[ia * 3 + 1]! + e1 * pos[ib * 3 + 1]! + e2 * pos[ic * 3 + 1]! < transfer) continue;
        if (cut && fell.kept(e0 * over![0]! + e1 * over![1]! + e2 * over![2]!, e0 * inside![0]! + e1 * inside![1]! + e2 * inside![2]!) < 0) continue;
        const d = ((e0 * az + e1 * bz + e2 * cz) + 1) / 2;
        if (d <= 1 && d < out[j * size + i]!) out[j * size + i] = d;
      }
    }
  }
}

function swayVertex(out: Float32Array, v: number, y: number, bits: number): void {
  const height = Math.max(0, Math.min(6, y)) * .01;
  out[v * 3]! += ((bits >>> 4) - 8) * height;
  out[v * 3 + 2]! += ((bits & 15) - 8) * height;
}
