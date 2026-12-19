// The programs a renderer draws with, by name: for a tier, a texture variant and whether the device's compared lookups
// come back hard, each one's texts, the defines put before them, and the texture unit each of its samplers reads. A
// WebGL2 shell compiles what is listed here, as given.

import type { PackMaterial } from "../../../shared/pack/pack.ts";
import type { TextureFormat } from "../../../shared/pack/texture.ts";
import { looksFar, type Tier } from "../assets/tiers.ts";
import { AIR, SKY_FRAGMENT, SKY_VERTEX } from "./atmosphere.ts";
import { tekPhaseFragment, tekPhaseVertex } from "./tek-phase.ts";
import { digitFragment } from "./digitize.ts";
import { DETAIL_FLAT_FRAGMENT, DETAIL_LIT_FRAGMENT, DETAIL_LIT_VERTEX, DETAIL_VERTEX, smokeBillows } from "./detailtext.ts";
import { FACADE_GLSL, FACADE_TIERS, facadeFarVertex, facadeVertex, farColourVertex } from "./facade.ts";
import { FELL, FELL_FLOATS } from "./fell-cut.ts";
import { FIRE_FRAGMENT, FIRE_VERTEX } from "./fire-light.ts";
import { CITY_FRAGMENT, CITY_VERTEX, FAR_MESH_VERTEX, FLAT_BODY_FRAGMENT, FLAT_FAR_FRAGMENT, FLAT_FRAGMENT, FLAT_MESH_VERTEX, FLAT_SPLIT_FRAGMENT, FLAT_TERRAIN_VERTEX, LIT_FAR_FRAGMENT, LIT_MESH_FRAGMENT, LIT_SPLIT_FRAGMENT, LIT_TERRAIN_FRAGMENT, LIT_TERRAIN_VERTEX, PULLED_VERTEX, fadeFragment, finishVertex } from "./glsl.ts";
import { EYE_DOME_FRAGMENT, EYE_DOME_VERTEX, EYE_ENERGY_GLSL, EYE_STRIKE_GLSL } from "./tide-eye.ts";
import { DROP_GLSL, FLAT_VAULT_GLSL } from "./supply-light.ts";
import { DRAW_BLEND, DRAW_EMISSIVE, DRAW_FIELD, DRAW_FIRE, DRAW_ORB, DRAW_SPLASH, DRAW_PRINTED, DRAW_SCREENS, DRAW_SKINNED, DRAW_SKYLINE, FAR_LOOK_NEAR, FAR_LOOK_ON, FRAME_BLOCK, SKYLINE_MAX_FOG, DRAW_CUTOUT, DRAW_PULLED, DRAW_TEXTURED, DRAW_WATER, SOURCE_MAP, SOURCE_WINDOW, WATER_HIT_COUNT, WATER_MARK_COUNT, type FramePacket } from "./packet.ts";
import { flatRoadBeams } from "./road-beams.ts";
import { BLOOM_DOWN, BLOOM_UP, FAR_UP, FAR_UP_VERTEX, FINISH, POST_VERTEX, drawsLight } from "./post.ts";
import { MIRAGE_FRAGMENT, MIRAGE_VERTEX } from "./mirage.ts";
import { TRANSFER_FRAGMENT, TRANSFER_CLIP, TRANSFER_RIM } from "./transfer-cut.ts";
import { DEPTH_CUTOUT_FRAGMENT, DEPTH_FRAGMENT, DEPTH_VERTEX, clampDepth, shadowDefines } from "./shadowtext.ts";
import { MAX_PRINT_LAYERS } from "./print-term.ts";
import { PIECE_SPALL_RIM, PIECE_SPALL_TEXT, SURFACE_ANY, surfaceFragment, surfaceVertex, type SurfaceVariant } from "./surface.ts";
import { CASTER_ROWS, CUTOUT_CASTER_ROWS, DETAIL_ROWS, FLAT_ROWS, FRAME_ROWS, LAYER_ROWS, MATERIAL_ROWS, MESH_ROWS, PRINT_ROWS, tileRows, type UniformRow } from "./uniforms.ts";
import { SPALL_GLSL, SPALL_RIM, ownVertex, worldVertex } from "./world-surfaces.ts";
import { WATER_FRAGMENT } from "./water.ts";
import { HAIR } from "../../../content/street-finishes.ts";

/**
 * Texture units. 0 to 3 hold the palette, the whole map's heights and tints, and the bones. A material's five maps go
 * on 4 to 8, base colour first, and so do the sky's (the moon on 4, the cloud layers on 7 and 8) and the sea's (its long
 * and short waves on 7 and 8), which are materials. 9 holds the shadow maps, 10 the sky table, and 11 and 12 the
 * terrain window's heights and tints, 13 the far nodes' meshes (packet.ts `atlas`), 14 a body's hurt and decay layer.
 * 15 holds the details atlas for the details draws alone, and is free outside them: a program that does not read it may
 * bind something else there. 16, the first past the sixteen a program may read at most, holds the sky's openness
 * (skyopen.ts); 17 to 21 a facade's atlases, 22 the terrain window's roads' frame, 23 the local reflection, 24 what stands
 * overhead (roof.ts), 25 and 26 the streets' distances and kinds round the camera (streets.ts), 27 the textures the
 * card makes (client/core/texgen), and 28 the states of the near chunks' pieces (pieces.ts), which only vertex texts
 * read; 29 an orb's screen picture (video/player.ts), 30 the pictures of the screens on props (screens.ts), and 31 the
 * prints on garments (prints.ts). WebGL2 has 32 units at the least, and no program's fragment text reads more than sixteen.
 */
export const UNIT = { palette: 0, heights: 1, tint: 2, bones: 3, maps: 4, shadow: 9, sky: 10, windowHeights: 11, windowTint: 12, atlas: 13, layer: 14, details: 15, open: 16, facade: 17, road: 22, street: 23, roof: 24, streets: 25, streetKinds: 26, texgen: 27, pieces: 28, screen: 29, faces: 30, prints: 31 } as const;

export interface ProgramText {
  readonly vertex: string;
  readonly fragment: string;
  /** Lines put after the #version line of both texts. */
  readonly defines: string;
  /** The unit each sampler reads, by its name in the texts. */
  readonly samplers: Readonly<Record<string, number>>;
}

/** A text as a shell compiles it: with the defines after its first line, the #version line. */
export const withDefines = (source: string, defines: string): string => source.replace("\n", "\n" + defines);

// Remove the unused sampler declaration as well as its lookup on programs with no local environment.
const streetText = (fragment: string, on: boolean): string => on ? fragment : fragment.replace("uniform highp sampler2DArray uStreetEnv;", "");
// The textures the card makes (texgen/layers.ts) are read only where a program weathers.
const texgenText = (fragment: string, on: boolean): string => on ? fragment : fragment.replace("uniform highp sampler2DArray uTexgen;", "");
const MESH = { uPalette: UNIT.palette, uBones: UNIT.bones, uPieces: UNIT.pieces };
const GROUND = { uPalette: UNIT.palette, uHeight: UNIT.heights, uTint: UNIT.tint };
const WINDOW = { uHeight: UNIT.windowHeights, uTint: UNIT.windowTint };

/**
 * What a lit program defines: on a tier with contact, the contact of bodies (contact.ts), on one with roofs, what stands
 * overhead (roof.ts), and where its frame is drawn into the light target (post.ts), that it shows light, which the
 * finish tones and grades.
 */
const out = (tier: Tier, light: boolean): string => (tier.contact ? "#define CONTACT\n" : "") + (tier.roofs ? "#define ROOF\n" : "") + (drawsLight(tier, light) ? "#define LIGHT_TARGET\n" : "");
/** And where the tier lights by an orb (orb-light.ts) or draws a field's meeting line (field-line.ts), for a program that lights by `lit`: the ground's by its own say. */
const roadLights = (tier: Tier): string => tier.roadLightCars ? `#define ROAD_LIGHT_CARS ${tier.roadLightCars}\n` : "";
const lights = (tier: Tier, light: boolean, ground = false): string => ((ground ? tier.orb.ground : tier.orb.light) ? "#define ORB_LIGHT\n" : "") + (tier.fields.line > (ground ? 0 : 1) ? "#define FIELD_LINE\n" : "") + fireLight(tier) + roadLights(tier) + out(tier, light);
/** Smoke's billows (detailtext.ts smokeOf), where the tier's fire reads both octaves of the noise: smoke is many pixels, and medium's are left plain. */
const smokeNoise = (tier: Tier): string => (smokeBillows(tier) ? "#define SMOKE_NOISE\n" : "");
/** Fire's light (fire-lights.ts), where the tier carries any. */
const fireLight = (tier: Tier): string => (tier.lit && tier.fires.lights > 0 ? "#define FIRE_LIGHT\n" : "");

/**
 * How a lit program meets the far look (world-surfaces.ts WORLD_GLSL): not at all; fading into it over the band before
 * the far range; or wholly in it, a far program, which draws no facades, weathering, edges or street finish, and keeps
 * a piece's tek (`farTek`, so built pieces and bodies there still glow) or not (`far`).
 */
export type Look = "none" | "fade" | "far" | "farTek";

const fadeOf = (tier: Tier): Look => (looksFar(tier) ? "fade" : "none");

/**
 * A program of FLAT's vertex text: FLAT's fragment on low poly, and on a lit tier `lit`, which reads the sky table for
 * the haze and looks the sun's shadow up. The ground has a vertex text of its own on a lit tier, `litVertex`. A near
 * static's program (`weather`) weathers its walls where the tier reads the finishes in full (world-surfaces.ts
 * `ownVertex`, `weathered`), and rounds its edges on high and ultra and draws their wear alone on medium (`edged`).
 * `look` says how it meets the far look; a far program draws a glazed palette colour as its bay's mean, as the near
 * program's vFarColour has it (facade.ts).
 */
function flatOr(tier: Tier, format: TextureFormat, hard: boolean, light: boolean, vertex: string, flat: string, lit: string, samplers: Record<string, number>, litVertex?: string, weather = false, look: Look = "none"): ProgramText {
  if (!tier.lit) return { vertex, fragment: tier.roadLightCars ? flatRoadBeams(flat) : flat, defines: roadLights(tier), samplers };
  const far = look === "far" || look === "farTek";
  const street = weather && !far;
  const full = weather && tier.finish === "full";
  const weathers = full && look !== "far";
  // A static's facade parts and marks where it weathers and the tier draws them (facade.ts), on five units of their own.
  const facades = full && !far ? FACADE_TIERS[tier.name] : null;
  const means = (full && far) || vertex === FAR_MESH_VERTEX ? FACADE_TIERS[tier.name] : null;
  const own = weathers ? ownVertex(worldVertex(vertex)) : worldVertex(vertex);
  const facadeUnits: Record<string, number> = facades ? { uFacadeBase: UNIT.facade, uFacadeNormal: UNIT.facade + 1, uFacadeOrm: UNIT.facade + 2, uFacadeRooms: UNIT.facade + 3, uFacadeMarks: UNIT.facade + 4 } : {};
  const madeVertex = facades ? (look === "fade" ? farColourVertex(facadeVertex(own)) : facadeVertex(own)) : means ? facadeFarVertex(own) : own;
  const fragment = texgenText(streetText((facades ? lit.replaceAll("FACADE_NORMAL", format === "astc" ? "ra" : "rg") : lit.replace(FACADE_GLSL, "")).replace("nn.rg", format === "astc" ? "nn.ra" : "nn.rg"), street), weathers);
  const edges = weathers && !far ? (tier.finishes >= 1024 ? "#define WORLD_EDGES\n" : "#define WORLD_EDGE_LINE\n") : "";
  const defines = (street ? "#define STREET_FINISH\n#define STREET\n" : "") + (tier.finish === "light" ? "#define WORLD_LIGHT\n" : tier.relief ? "#define WORLD_RELIEF\n" : "") + `#define WORLD_TAPS ${Math.max(1, tier.anisotropy).toFixed(1)}\n` + (weathers ? `#define WORLD_WEATHER\n${edges}` : "") + (facades ? `#define FACADE\n${facades.reflect ? "#define FACADE_ROOMS\n" : ""}` : "") + (far ? "#define FAR_LOOK\n" : look === "fade" ? "#define LOOK_FADE\n" : "") + shadowDefines(tier.shadows, hard) + lights(tier, light, litVertex !== undefined);
  return { vertex: litVertex ?? madeVertex, fragment, defines, samplers: { ...samplers, uWorldBase: UNIT.maps, uWorldNormal: UNIT.maps + 1, uWorldOrm: UNIT.maps + 2, uSkyTable: UNIT.sky, uShadow: UNIT.shadow, uSkyOpen: UNIT.open, uRoof: UNIT.roof, ...(litVertex ? {} : { uGroundHeight: UNIT.heights }), ...facadeUnits, ...(street ? { uStreetEnv: UNIT.street } : {}), ...(weathers ? { uTexgen: UNIT.texgen } : {}) } };
}

/** A SURFACE program of a variant: a material's maps on their units, and the masks and palette only where it is dyed. */
function surface(tier: Tier, format: TextureFormat, hard: boolean, light: boolean, variant: SurfaceVariant): ProgramText {
  const samplers: Record<string, number> = { uBones: UNIT.bones, uPieces: UNIT.pieces, uBase: UNIT.maps, uNormal: UNIT.maps + 1, uMro: UNIT.maps + 2, uSkyTable: UNIT.sky, uShadow: UNIT.shadow, uSkyOpen: UNIT.open, uRoof: UNIT.roof, uGroundHeight: UNIT.heights, uWindowHeight: UNIT.windowHeights };
  if (tier.lit) samplers.uStreetEnv = UNIT.street;
  if (variant.dyed) Object.assign(samplers, { uPalette: UNIT.palette, uMask: UNIT.maps + 3, uMask2: UNIT.maps + 4 });
  if (variant.layered) samplers.uLayer = UNIT.layer;
  if (variant.printed) samplers.uPrints = UNIT.prints;
  // A bent piece's wear (bend.ts), and a built piece's loss to its core past worn (surface.ts PIECE_SPALL), where the tier reads the finishes in full.
  const full = tier.lit && tier.finish === "full";
  const made = surfaceFragment(format, AIR, variant).replace(`${PIECE_SPALL_TEXT}\n`, full ? SPALL_GLSL : "").replace(PIECE_SPALL_RIM, String(SPALL_RIM));
  // A body digitizing (digitize.ts) is drawn by the variants that may drop fragments; hair and prints are survivors' alone.
  const fragment = variant.drops && !variant.printed && !variant.hair ? digitFragment(made) : made;
  return { vertex: surfaceVertex(variant), fragment: streetText(fragment, tier.lit), defines: (variant.drops ? "#define TRANSFER_CUT\n" : "") + (tier.lit ? "#define STREET\n" : "") + (full ? "#define BENT_WEAR\n#define PIECE_SPALL\n" : "") + (variant.printed ? `#define PRINT_LAYERS ${Math.min(MAX_PRINT_LAYERS, Math.max(1, tier.prints.layers))}\n` : "") + shadowDefines(tier.shadows, hard) + lights(tier, light), samplers };
}

/** `tier`, the texture variant, whether compared lookups come back hard, and whether the device has a light target (post.ts). */
type Make = (tier: Tier, format: TextureFormat, hard?: boolean, light?: boolean) => ProgramText;

/** A pass of the finish (post.ts), its source on the details' unit, which is free outside their draws, and bloom's on the layer's. */
const post = (fragment: string, samplers: Record<string, number>): ProgramText => ({ vertex: POST_VERTEX, fragment, defines: "", samplers });

/** A flat mesh program, whose vertices on a lit tier take their landmark's finishes (glsl.ts `finishVertex`). */
const mesh = (tier: Tier, made: ProgramText): ProgramText => (tier.lit ? { ...made, vertex: finishVertex(made.vertex) } : made);

function phaseMesh(tier: Tier, text: ProgramText): ProgramText {
  const made = mesh(tier, text);
  return { ...made, vertex: tekPhaseVertex(made.vertex), fragment: tekPhaseFragment(made.fragment), defines: made.defines + "#define TRANSFER_CUT\n" + (tier.lit ? "#define TEK_CELLS\n" : "") };
}

/** A program that may draw a cut tree clips it (fell-cut.ts). */
const felled = (text: ProgramText): ProgramText => ({ ...text, defines: text.defines + "#define FELL_CUT\n" });

/** The flat program's text before a body's Tek phase and digitizing are put in (`phaseMesh`, `digitMesh`). */
function flatText(tier: Tier, format: TextureFormat, hard: boolean, light: boolean, look: Look): ProgramText {
  return flatOr(tier, format, hard, light, FLAT_MESH_VERTEX, FLAT_BODY_FRAGMENT, LIT_MESH_FRAGMENT, MESH, undefined, true, look);
}

/** The same where a body may be drawn digitizing (digitize.ts). */
const digitMesh = (text: ProgramText): ProgramText => ({ ...text, fragment: digitFragment(text.fragment) });

function water(tier: Tier, hard: boolean, light: boolean, wakes: boolean): ProgramText {
  return {
    vertex: FLAT_MESH_VERTEX,
    fragment: WATER_FRAGMENT,
    // The sea is lit by its own glint and not `lit`, so the street lamp's light is not looked up for it; a fire's glints in it.
    defines: shadowDefines(tier.shadows, hard, false) + fireLight(tier) + out(tier, light) + (wakes ? "#define LOCAL_WAKES\n" : ""),
    samplers: { ...MESH, uSkyTable: UNIT.sky, uShadow: UNIT.shadow, uMapHeight: UNIT.heights, uWindowHeight: UNIT.windowHeights, uWindowTint: UNIT.windowTint, uWaveLong: UNIT.maps + 3, uWaveShort: UNIT.maps + 4 },
  };
}

/**
 * Texts that come after the first frame, each set by the late file that holds it: the orb's (orb-late.ts), those of
 * water thrown up as meshes and of a baked splash's card (splash-late.ts), 80 KB of source no first frame draws with,
 * a field's shell's two (field-sight.ts), the screens on props' (effects-late.ts), and what makes a cut tree's lit text of
 * an undyed surface's (fell-late.ts). Until one has come its program is not among a tier's, and nothing is drawn with it. The programs that draw prints are a tier's once the first print's array is made (prints.ts), so a
 * world with none links none of them.
 */
export const LATE: { jelly: string; wyvern: { vertex: string; fragment: string } | null; orb: string | null; prints: boolean; splash: { vertex: string; fragment: string } | null; field: { vertex: string; fragment: string } | null; screens: { vertex: string; fragment: string } | null; fell: ((text: ProgramText) => ProgramText) | null } = { jelly: "", wyvern: null, orb: null, prints: false, splash: null, field: null, screens: null, fell: null };

const MAKE = {
  flat: (tier, format, hard = false, light = false) => felled(digitMesh(phaseMesh(tier, flatText(tier, format, hard, light, fadeOf(tier))))),
  // Where the tier reads the finishes in full, asphalt, sand and walks wear (world-surfaces.ts `roadWorn`, `walkWorn`).
  terrain: (tier, format, hard = false, light = false) => {
    const t = flatOr(tier, format, hard, light, FLAT_TERRAIN_VERTEX, FLAT_FRAGMENT, LIT_TERRAIN_FRAGMENT, tier.lit ? { ...GROUND, uRoad: UNIT.road, uStreets: UNIT.streets, uStreetKinds: UNIT.streetKinds } : GROUND, LIT_TERRAIN_VERTEX, false, fadeOf(tier));
    return tier.lit && tier.finish === "full" ? { ...t, defines: `#define WORLD_ROAD\n${t.defines}` } : t;
  },
  // The same, for the tiles that read the window round the camera (terrain.ts), where asphalt wears along the roads' frame
  // and, near the camera, the streets' edges are drawn from their lines (streets.ts).
  terrainWindow: (tier, format, hard, light): ProgramText => {
    const t = MAKE.terrain(tier, format, hard, light), full = tier.lit && tier.finish === "full";
    return { ...t, defines: full ? `#define GROUND_ROAD\n#define GROUND_STREETS\n${t.defines}` : t.defines, samplers: { ...t.samplers, ...WINDOW } };
  },
  // See-through flat draws where the view is split in two depth ranges. A program of their own keeps the discard out of
  // the opaque draws, which some GPUs would then test for depth only after shading.
  seeThrough: (tier, format, hard = false, light = false) => phaseMesh(tier, flatOr(tier, format, hard, light, FLAT_MESH_VERTEX, FLAT_SPLIT_FRAGMENT, LIT_SPLIT_FRAGMENT, MESH, undefined, true)),
  // Far blocks (far.ts), which fade out over the last of their reach, and nodes in the hand-over between the near store
  // and the far one (hand.ts). A program of their own keeps the discard out of the rest.
  far: (tier, format, hard = false, light = false) => felled(mesh(tier, flatOr(tier, format, hard, light, FAR_MESH_VERTEX, FLAT_FAR_FRAGMENT, LIT_FAR_FRAGMENT, MESH, undefined, false, fadeOf(tier)))),
  // Far nodes of every mesh in one draw (packet.ts DRAW_PULLED), their vertices read from the atlas.
  pulled: (tier, format, hard = false, light = false) => mesh(tier, flatOr(tier, format, hard, light, PULLED_VERTEX, FLAT_FAR_FRAGMENT, LIT_FAR_FRAGMENT, { uPalette: UNIT.palette, uAtlas: UNIT.atlas }, undefined, false, fadeOf(tier))),
  // A textured draw (surface.ts), dyed and able to drop fragments; and the same undyed, never dropping, or both, which
  // `drawProgram` takes where a draw allows (SurfaceVariant).
  surface: (tier, format, hard = false, light = false) => surface(tier, format, hard, light, SURFACE_ANY),
  surfaceWhole: (tier, format, hard = false, light = false) => surface(tier, format, hard, light, { ...SURFACE_ANY, drops: false }),
  surfaceUndyed: (tier, format, hard = false, light = false) => surface(tier, format, hard, light, { ...SURFACE_ANY, dyed: false }),
  surfaceUndyedWhole: (tier, format, hard = false, light = false) => surface(tier, format, hard, light, { ...SURFACE_ANY, dyed: false, drops: false }),
  // The same for a body that is hurt or a corpse, which reads its layer too (packet.ts `drawLayer`). Only such a body is drawn with it.
  surfaceLayer: (tier, format, hard = false, light = false) => surface(tier, format, hard, light, { ...SURFACE_ANY, layered: true }),
  // The dome, and over it the sky material's pictures on its units as a material's: the moon as its base colour and the cloud layers as its two masks.
  sky: (tier, _, __, light = false): ProgramText => tier.lit
    ? { vertex: SKY_VERTEX, fragment: SKY_FRAGMENT, defines: out(tier, light), samplers: { uSkyTable: UNIT.sky, uMoon: UNIT.maps, uLow: UNIT.maps + 3, uHigh: UNIT.maps + 4 } }
    : { vertex: EYE_DOME_VERTEX, fragment: EYE_DOME_FRAGMENT, defines: "", samplers: {} },
  // The sea seen from above on a lit tier: the flat mesh's tiles, the waves as a material's two masks, the ground's heights to know how deep it is, the window's tints to know what its bank is, and the sun's shadow.
  water: (tier, _, hard = false, light = false) => water(tier, hard, light, false),
  waterWake: (tier, _, hard = false, light = false) => water(tier, hard, light, true),
  // Small details (packet.ts DRAW_DETAILS): on a lit tier their pictures, lit and in the sun's shadow; on low poly their flat shapes.
  details: (tier, _, hard = false, light = false): ProgramText =>
    tier.lit
      ? { vertex: DETAIL_LIT_VERTEX, fragment: DETAIL_LIT_FRAGMENT, defines: "#define STREET\n" + shadowDefines(tier.shadows, hard) + lights(tier, light) + smokeNoise(tier), samplers: { uDetails: UNIT.details, uStreetEnv: UNIT.street, uSkyTable: UNIT.sky, uShadow: UNIT.shadow } }
      : { vertex: DETAIL_VERTEX, fragment: DETAIL_FLAT_FRAGMENT, defines: "", samplers: {} },
  // A caster, a cut-out caster, and the ground, each drawn from the sun into a cascade's layer.
  depth: () => felled({ vertex: tekPhaseVertex(DEPTH_VERTEX), fragment: tekPhaseFragment(DEPTH_FRAGMENT, true), defines: "#define TRANSFER_CUT\n", samplers: { uBones: UNIT.bones, uPieces: UNIT.pieces } }),
  depthCutout: () => felled({ vertex: tekPhaseVertex(DEPTH_VERTEX), fragment: tekPhaseFragment(DEPTH_CUTOUT_FRAGMENT, true), defines: "#define TRANSFER_CUT\n", samplers: { uBones: UNIT.bones, uBase: UNIT.maps, uPieces: UNIT.pieces } }),
  depthTerrain: () => ({ vertex: clampDepth(FLAT_TERRAIN_VERTEX), fragment: DEPTH_FRAGMENT, defines: "", samplers: GROUND }),
  skyline: () => ({ vertex: FLAT_MESH_VERTEX, fragment: FLAT_FRAGMENT.replace("fog * fog", `min(fog * fog, ${SKYLINE_MAX_FOG})`), defines: "", samplers: MESH }),
  // An instrument's own lights (packet.ts DRAW_EMISSIVE) where they are drawn flat: energy in a channel by the site's
  // clock (tide-eye.ts eyeEnergy), along the instrument by where the point is and hotter on the faces turned to the eye,
  // as light that blooms where the frame is drawn into the light target, and never fogged. A supply drop's lights
  // drawn flat are its own (supply-light.ts), which the draw's effect says: a tube of its tier's colour, hot along its middle.
  // Drawn see-through, as a map event's beam is, it shows its share of what is behind it (uAlpha).
  signal: (tier, _, __, light = false) => ({ vertex: FLAT_MESH_VERTEX, fragment: `#version 300 es
precision highp float;
${TRANSFER_FRAGMENT}in vec3 vRel;
flat in vec3 vColor;
#ifdef VAULT_PALETTE
flat in float vInlay;
#endif
uniform vec4 uEffect;
uniform float uAlpha;
out vec4 o;
${FRAME_BLOCK}${EYE_STRIKE_GLSL}${EYE_ENERGY_GLSL}${DROP_GLSL}
void main() {
  vec3 dx = dFdx(vRel), dy = dFdy(vRel);
${TRANSFER_CLIP}  vec3 n = normalize(cross(dx, dy));
  float facing = abs(dot(n, normalize(vRel)));
  vec3 light = uEffect.y > 0. ? dropLight(0., sqrt(max(0., 1.-facing*facing)), uEffect)
    : fEyes[0].w > 0. ? eyeEnergy(vRel, -2.e9, .85*sqrt(max(0., 1.-facing*facing)), length(abs(dx) + abs(dy))) : vColor*vColor;
${tier.lit ? "" : FLAT_VAULT_GLSL}#ifdef LIGHT_TARGET
  o = vec4(light, uAlpha);
#else
  o = vec4(1.-exp(-light), uAlpha);
#endif
${TRANSFER_RIM}}`, defines: "#define TRANSFER_CUT\n" + (tier.lit ? "" : "#define VAULT_PALETTE\n") + (drawsLight(tier, light) ? "#define LIGHT_TARGET\n" : ""), samplers: MESH }),
  depthTerrainWindow: () => ({ vertex: clampDepth(FLAT_TERRAIN_VERTEX), fragment: DEPTH_FRAGMENT, defines: "", samplers: { ...GROUND, ...WINDOW } }),
  // Fire (packet.ts DRAW_FIRE): a rocket's flame and a fireball's lobes, worked out with no texture read (fire-light.ts).
  // A lit tier lights the soot from the frame block, and a tier reads the octaves of value noise it pays for.
  fire: (tier, _, __, light = false) => ({ vertex: FIRE_VERTEX, fragment: FIRE_FRAGMENT, defines: (tier.lit ? "#define FIRE_LIT\n" : "") + (tier.bursts.noise > 0 ? "#define FIRE_NOISE\n" : "") + (tier.bursts.noise > 1 ? "#define FIRE_FINE\n" : "") + (drawsLight(tier, light) ? "#define LIGHT_TARGET\n" : ""), samplers: {} }),
  // An orb's screen (packet.ts DRAW_ORB, orb.ts): the tier's octaves of noise, its pucks or none, and its picture. Signal's text stands in until the late one has come.
  orb: (tier, format, hard, light = false): ProgramText => LATE.orb === null ? MAKE.signal(tier, format, hard, light) : { vertex: FLAT_MESH_VERTEX, fragment: LATE.orb, defines: `#define ORB_OCTAVES ${tier.orb.octaves}\n` + (tier.orb.pucks ? "#define ORB_PUCKS\n" : "") + (drawsLight(tier, light) ? "#define LIGHT_TARGET\n" : ""), samplers: { ...MESH, uScreen: UNIT.screen } },
  // The screens on props (packet.ts DRAW_SCREENS, screen-shade.ts): a quad on each face, its picture a layer of theirs.
  screens: (tier, format, hard, light = false): ProgramText => LATE.screens === null ? MAKE.signal(tier, format, hard, light) : { ...LATE.screens, defines: drawsLight(tier, light) ? "#define LIGHT_TARGET\n" : "", samplers: { uFaces: UNIT.faces } },
  // The finish (post.ts): bloom's chain down and up, and the pass into the canvas.
  bloomDown: () => post(BLOOM_DOWN, { uSource: UNIT.details }),
  bloomUp: () => post(BLOOM_UP, { uSource: UNIT.details }),
  // The frame's hot air is read on the shadows' unit, whose array is another kind of texture and stays bound beside it.
  finish: () => post(FINISH, { uScene: UNIT.details, uBloom: UNIT.layer, uMirage: UNIT.shadow }),
  // Last, so the programs before keep their numbers: a draw whose instances carry prints (packet.ts DRAW_PRINTED, print-term.ts): never dropping, able to, and with a layer.
  surfacePrinted: (tier, format, hard = false, light = false) => surface(tier, format, hard, light, { ...SURFACE_ANY, drops: false, printed: true }),
  surfacePrintedCut: (tier, format, hard = false, light = false) => surface(tier, format, hard, light, { ...SURFACE_ANY, printed: true }),
  surfacePrintedLayer: (tier, format, hard = false, light = false) => surface(tier, format, hard, light, { ...SURFACE_ANY, layered: true, printed: true }),
  // Hair, cut-out cards and solid core both, with its shifted highlight (surface.ts hairBand).
  surfaceHair: (tier, format, hard = false, light = false) => surface(tier, format, hard, light, { ...SURFACE_ANY, hair: true }),
  // The air's waver over what is hot (mirage.ts): its cards' shifts, into the scene's second attachment.
  mirage: () => ({ vertex: MIRAGE_VERTEX, fragment: MIRAGE_FRAGMENT, defines: "", samplers: {} }),
  // Water thrown up as meshes (packet.ts DRAW_SPLASH, splash-meshes.ts): shaped from its age, lit as water, in the sun's shadow.
  splash: (tier, format, hard = false, light = false): ProgramText => LATE.splash === null ? MAKE.signal(tier, format, hard, light) : ({ vertex: LATE.splash.vertex, fragment: LATE.splash.fragment, defines: shadowDefines(tier.shadows, hard) + (drawsLight(tier, light) ? "#define LIGHT_TARGET\n" : ""), samplers: { uSkyTable: UNIT.sky, uShadow: UNIT.shadow } }),
  // A field's shell (packet.ts DRAW_FIELD, field-shell.ts), which low poly draws as a flat rim. Signal's texts stand in until the late ones have come.
  field: (tier, format, hard, light = false): ProgramText => LATE.field === null ? MAKE.signal(tier, format, hard, light) : { ...LATE.field, defines: (tier.lit ? "" : "#define FIELD_FLAT\n") + (drawsLight(tier, light) ? "#define LIGHT_TARGET\n" : ""), samplers: {} },
  // The flat program for draws in the far depth range (from split * FAR_FROM, 376 m on high): what reaches no pixel that
  // far is left out, so the GPU keeps more pixels in flight. Bodies' contact reaches 60 m and five of a body's half
  // extents past it, cars' beams light within 160 m of the eye and 90 m past the car, the street lamp's light and pools
  // within 180 m. Fires and orbs light farther, and stay (frame-review-13).
  // In the far look where the tier draws it (looksFar).
  flatFar: (tier, format, hard = false, light = false): ProgramText => (looksFar(tier) ? felled(digitMesh(phaseMesh(tier, flatText(nearOnly(tier), format, hard, light, "farTek")))) : MAKE.flat(nearOnly(tier), format, hard, light)),
  // flatFar for the far city's draws (far.ts CITY_BUFFER), which never phase, digitize or carry a body across: without
  // that text and its discards, nor a piece's tek.
  cityFar: (tier, format, hard = false, light = false): ProgramText => looksFar(tier)
    ? flatOr(nearOnly(tier), format, hard, light, CITY_VERTEX, FLAT_FRAGMENT, CITY_FRAGMENT, { uPalette: UNIT.palette }, undefined, true, "far")
    : mesh(tier, flatText(nearOnly(tier), format, hard, light, "none")),
  cityFade: (tier, format, hard = false, light = false): ProgramText => {
    if (!looksFar(tier)) return MAKE.far(tier, format, hard, light);
    const city = MAKE.cityFar(tier, format, hard, light);
    return { ...city, fragment: fadeFragment(city.fragment) };
  },
  // The ground in the far range in the far look: no wear of roads and walks, and the window's tiles keep the streets' edges.
  terrainFar: (tier, format, hard = false, light = false): ProgramText => flatOr(tier, format, hard, light, FLAT_TERRAIN_VERTEX, FLAT_FRAGMENT, LIT_TERRAIN_FRAGMENT, tier.lit ? { ...GROUND, uRoad: UNIT.road, uStreets: UNIT.streets, uStreetKinds: UNIT.streetKinds } : GROUND, LIT_TERRAIN_VERTEX, false, "far"),
  terrainWindowFar: (tier, format, hard, light): ProgramText => {
    const t = MAKE.terrainFar(tier, format, hard, light);
    return { ...t, defines: tier.lit && tier.finish === "full" ? `#define GROUND_STREETS\n${t.defines}` : t.defines, samplers: { ...t.samplers, ...WINDOW } };
  },
  // The far range drawn at half a side, put under the near (post.ts FAR_UP, scene.ts farHalf).
  farUp: (): ProgramText => ({ vertex: FAR_UP_VERTEX, fragment: FAR_UP, defines: "", samplers: { uSource: UNIT.details } }),
  // A cut tree with its materials (packet.ts drawFell): an undyed surface that may drop, clipped, its wood's back the cut's face. The plain text stands in until the late one has come.
  surfaceFell: (tier, format, hard = false, light = false): ProgramText => {
    const text = surface(tier, format, hard, light, { ...SURFACE_ANY, dyed: false });
    return LATE.fell === null ? text : LATE.fell(text);
  },
  jelly: (tier, format, hard = false, light = false): ProgramText => {
    const text = surface(tier, format, hard, light, { ...SURFACE_ANY, layered: true, drops: false });
    return { ...text, fragment: text.fragment.replace("  glowLight *=", LATE.jelly + "\n  glowLight *=") };
  },
  wyvern: (tier, _, _hard, light = false): ProgramText => ({
    vertex: LATE.wyvern?.vertex ?? DETAIL_VERTEX, fragment: LATE.wyvern?.fragment ?? DETAIL_FLAT_FRAGMENT,
    defines: LATE.wyvern && drawsLight(tier, light) ? "#define LIGHT_TARGET\n" : "", samplers: {},
  }),
} satisfies Record<string, Make>;

/** `tier` as the far depth range sees it: nothing that lights within a few hundred metres of the eye alone. */
function nearOnly(tier: Tier): Tier {
  const far = nearOnlyOf.get(tier);
  if (far) return far;
  const made: Tier = { ...tier, contact: false, roadLightCars: 0, shadows: { ...tier.shadows, lamp: false } };
  nearOnlyOf.set(tier, made);
  return made;
}
const nearOnlyOf = new WeakMap<Tier, Tier>();

/**
 * The programs by name. A lit tier draws flat with LIT where low poly has FLAT, and draws the dome, "sky", where low
 * poly clears to its sky colour. Low poly never draws with materials, so the surface programs are lit alone, nor
 * see-through with a split (`tierPrograms`). The depth programs draw the sun's shadow maps.
 */
export const PROGRAMS: Readonly<Record<string, Make>> = MAKE;
/** Each program's number, its place in PROGRAMS: how a frame's draws name the one they are drawn with, and how a shell keeps them. */
export const PROGRAM = Object.fromEntries(Object.keys(MAKE).map((name, n) => [name, n])) as Readonly<Record<keyof typeof MAKE, number>>;

/**
 * How a shell draws a program once before play first does (its warm draws): the vertices its draws give it (a level's,
 * a textured level's, the terrain tile's, a detail's card, a screen's quad, or none), the states play draws it in, as
 * bits of WARM_STATE, and its target, null for the scene's: the light target where its copy draws light, else the
 * canvas. A driver may make a program again the first time a draw meets a target's samples, a cut-out's coverage or a
 * set of vertex streams; a warm draw meets them first. A textured level's streams are warmed as a near body's (surface,
 * skin, entity), an attachment's (surface, entity) and a static's (surface), and a level's as a static's bent along a
 * street too. `weighed` says the program's blended draws blend light already weighed by how much shows (fire and the
 * small details): the blend's factors are part of what a driver makes a program for, and a warm draw with the other
 * factors warms nothing. An iPhone froze 0.5 to 2 s four times at the first dust underfoot (frame.md, frame-14).
 */
export const WARM_FORM = { mesh: 0, tile: 1, detail: 2, face: 3, none: 4, surface: 5 } as const;
export const WARM_STATE = { opaque: 1, covered: 2, blended: 4, blendedCovered: 8 } as const;
export const WARM_AIM = { light: 0, canvas: 1, shadow: 2, bloom: 3 } as const;
export interface WarmDraw {
  readonly form: number;
  readonly states: number;
  readonly aim: number | null;
  /** Whether its blended draws blend weighed light (gl.ts `set`). */
  readonly weighed: boolean;
  /** Whether the first frame waits for it: what a first meeting or a fight draws first, people, their shadows, blood and fire. */
  readonly early: boolean;
}
const warm = (form: number, states: number, aim: number | null = null, weighed = false): WarmDraw => ({ form, states, aim, weighed, early: false });
const SOLID = WARM_STATE.opaque | WARM_STATE.blended, CUT = SOLID | WARM_STATE.covered | WARM_STATE.blendedCovered, { mesh: MESH_FORM, tile: TILE_FORM, surface: TEXTURED } = WARM_FORM;
const WARM: Readonly<Record<keyof typeof MAKE, WarmDraw>> = {
  flat: warm(MESH_FORM, CUT),
  terrain: warm(TILE_FORM, WARM_STATE.opaque),
  terrainWindow: warm(TILE_FORM, WARM_STATE.opaque),
  seeThrough: warm(MESH_FORM, WARM_STATE.blended | WARM_STATE.blendedCovered),
  far: warm(MESH_FORM, CUT),
  pulled: warm(MESH_FORM, CUT),
  surface: warm(TEXTURED, CUT),
  surfaceWhole: warm(TEXTURED, SOLID),
  surfaceUndyed: warm(TEXTURED, CUT),
  surfaceUndyedWhole: warm(TEXTURED, SOLID),
  surfaceLayer: warm(TEXTURED, CUT),
  sky: warm(WARM_FORM.none, WARM_STATE.opaque),
  water: warm(MESH_FORM, CUT),
  waterWake: warm(MESH_FORM, CUT),
  details: warm(WARM_FORM.detail, WARM_STATE.covered | WARM_STATE.blended, null, true),
  depth: warm(TEXTURED, WARM_STATE.opaque, WARM_AIM.shadow),
  depthCutout: warm(TEXTURED, WARM_STATE.opaque, WARM_AIM.shadow),
  depthTerrain: warm(TILE_FORM, WARM_STATE.opaque, WARM_AIM.shadow),
  skyline: warm(MESH_FORM, CUT),
  signal: warm(MESH_FORM, CUT),
  depthTerrainWindow: warm(TILE_FORM, WARM_STATE.opaque, WARM_AIM.shadow),
  fire: warm(MESH_FORM, CUT, null, true),
  orb: warm(MESH_FORM, CUT),
  screens: warm(WARM_FORM.face, WARM_STATE.opaque),
  bloomDown: warm(WARM_FORM.none, WARM_STATE.opaque, WARM_AIM.bloom),
  bloomUp: warm(WARM_FORM.none, WARM_STATE.blended, WARM_AIM.bloom),
  finish: warm(WARM_FORM.none, WARM_STATE.opaque, WARM_AIM.canvas),
  surfacePrinted: warm(TEXTURED, SOLID),
  surfacePrintedCut: warm(TEXTURED, CUT),
  surfacePrintedLayer: warm(TEXTURED, CUT),
  surfaceHair: warm(TEXTURED, CUT),
  mirage: warm(WARM_FORM.detail, WARM_STATE.blended),
  splash: warm(MESH_FORM, WARM_STATE.blended, null, true),
  field: warm(MESH_FORM, CUT),
  flatFar: warm(MESH_FORM, CUT),
  cityFade: warm(MESH_FORM, CUT),
  cityFar: warm(MESH_FORM, WARM_STATE.opaque),
  terrainFar: warm(TILE_FORM, WARM_STATE.opaque),
  terrainWindowFar: warm(TILE_FORM, WARM_STATE.opaque),
  farUp: warm(WARM_FORM.none, WARM_STATE.opaque),
  surfaceFell: warm(TEXTURED, WARM_STATE.covered),
  jelly: warm(TEXTURED, WARM_STATE.blended),
  wyvern: warm(WARM_FORM.detail, WARM_STATE.blended, null, true),
};
/**
 * The programs the first frame waits for (WarmDraw.early). The world's own are drawn at once by the first frame or a
 * frame at a time after it: on Intel each program's variants take its card 100 to 500 ms, and all of them doubled the wait.
 */
const EARLY: readonly (keyof typeof MAKE)[] = ["surface", "surfaceWhole", "surfaceUndyed", "surfaceUndyedWhole", "surfaceLayer", "surfacePrinted", "surfacePrintedCut", "surfacePrintedLayer", "surfaceHair", "depth", "depthCutout", "details", "fire"];
/** The same by a program's number. */
export const WARM_DRAWS: readonly WarmDraw[] = Object.keys(MAKE).map((name) => ({ ...WARM[name as keyof typeof MAKE], early: EARLY.includes(name as keyof typeof MAKE) }));

const FLAT_DRAW = [...FRAME_ROWS, ...MESH_ROWS, ...FLAT_ROWS], SURFACE_DRAW = [...FRAME_ROWS, ...MESH_ROWS, ...MATERIAL_ROWS];
const GROUND_TILES = [...FRAME_ROWS, ...tileRows(SOURCE_MAP)], WINDOW_TILES = [...FRAME_ROWS, ...tileRows(SOURCE_WINDOW)];

/**
 * Each program's uniforms as rows (uniforms.ts), in the order a shell sets them. A row its texts do not declare costs
 * nothing: a shell looks for a row's place when the program links and walks those it found. So a uniform for a
 * program is a row in its list here, and a new program's uniforms are its list. The finish's passes take theirs from
 * the shell alone (uniforms.ts SHELL_UNIFORMS).
 */
const ROWS: Readonly<Record<keyof typeof MAKE, readonly UniformRow[]>> = {
  flat: FLAT_DRAW,
  terrain: GROUND_TILES,
  terrainWindow: WINDOW_TILES,
  seeThrough: FLAT_DRAW,
  far: FLAT_DRAW,
  pulled: FLAT_DRAW,
  surface: SURFACE_DRAW,
  surfaceWhole: SURFACE_DRAW,
  surfaceUndyed: SURFACE_DRAW,
  surfaceUndyedWhole: SURFACE_DRAW,
  surfaceLayer: [...SURFACE_DRAW, ...LAYER_ROWS],
  sky: FRAME_ROWS,
  water: [...FRAME_ROWS, ...MESH_ROWS],
  waterWake: [...FRAME_ROWS, ...MESH_ROWS],
  details: [...FRAME_ROWS, ...DETAIL_ROWS],
  depth: CASTER_ROWS,
  depthCutout: CUTOUT_CASTER_ROWS,
  depthTerrain: GROUND_TILES,
  skyline: FLAT_DRAW,
  signal: FLAT_DRAW,
  depthTerrainWindow: WINDOW_TILES,
  fire: [...FRAME_ROWS, ...MESH_ROWS],
  orb: FLAT_DRAW,
  screens: FRAME_ROWS,
  bloomDown: [],
  bloomUp: [],
  finish: [],
  surfacePrinted: [...SURFACE_DRAW, ...PRINT_ROWS],
  surfacePrintedCut: [...SURFACE_DRAW, ...PRINT_ROWS],
  surfacePrintedLayer: [...SURFACE_DRAW, ...LAYER_ROWS, ...PRINT_ROWS],
  surfaceHair: SURFACE_DRAW,
  mirage: [],
  splash: [...FRAME_ROWS, ...MESH_ROWS],
  field: FLAT_DRAW,
  flatFar: FLAT_DRAW,
  cityFade: FLAT_DRAW,
  cityFar: FLAT_DRAW,
  terrainFar: GROUND_TILES,
  terrainWindowFar: WINDOW_TILES,
  farUp: [],
  surfaceFell: SURFACE_DRAW,
  jelly: [...SURFACE_DRAW, ...LAYER_ROWS],
  wyvern: [...FRAME_ROWS, ...DETAIL_ROWS],
};
/** The same by a program's number. */
export const UNIFORMS: readonly (readonly UniformRow[])[] = Object.keys(MAKE).map((name) => ROWS[name as keyof typeof MAKE]);

/**
 * The program a draw is ordered by among a step's (draws.ts byState): a printed one's plain twin, so prints move no draw.
 * By their own numbers, which come last, a printed body went after what it covers, and the GPU shaded that in full.
 */
export function orderedAs(program: number): number {
  // A cut tree goes with the undyed surfaces: its own number is past what a draw's key holds (draws.ts KEY_PROGRAMS).
  if (program === PROGRAM.surfaceFell) return PROGRAM.surfaceUndyed;
  return program === PROGRAM.surfacePrinted ? PROGRAM.surfaceWhole : program === PROGRAM.surfacePrintedCut || program === PROGRAM.surfaceHair ? PROGRAM.surface : program === PROGRAM.surfacePrintedLayer ? PROGRAM.surfaceLayer : program;
}

/** Breath is a separate run of emissive cards, in the same buffer as the other details. */
export function detailProgram(flags: number): number {
  return (flags & DRAW_EMISSIVE) !== 0 ? PROGRAM.wyvern : PROGRAM.details;
}

/** The programs low poly draws with: no materials, dome, sea or shadows. */
const UNLIT = ["skyline", "signal", "sky", "flat", "terrain", "terrainWindow", "seeThrough", "far", "pulled", "details", "fire", "orb", "screens", "field", "wyvern"];
const POST = ["bloomDown", "bloomUp", "finish"];
const PRINTED = ["surfacePrinted", "surfacePrintedCut", "surfacePrintedLayer"];

/** The programs a frame of `tier` may ask for, by number, which a shell may begin making before one does. */
export function tierPrograms(tier: Tier): number[] {
  return Object.keys(MAKE).flatMap((name, n) => ((tier.lit || UNLIT.includes(name)) && (name !== "seeThrough" && name !== "flatFar" && name !== "cityFar" || tier.split > 0) && (!name.startsWith("terrain") || !name.endsWith("Far") || looksFar(tier)) && (name !== "cityFade" || looksFar(tier)) && (name !== "farUp" || (tier.post !== null && tier.split > 0 && tier.farHalf !== false)) && (!name.startsWith("depth") || tier.shadows.size > 0) && (!POST.includes(name) || tier.post !== null) && (name !== "mirage" || tier.post?.mirage === true) && (name !== "splash" || (LATE.splash !== null && tier.lit && tier.splashMeshes > 0)) && (name !== "orb" || LATE.orb !== null) && (name !== "field" || LATE.field !== null) && (name !== "screens" || LATE.screens !== null) && (name !== "surfaceFell" || LATE.fell !== null) && (name !== "wyvern" || LATE.wyvern !== null) && (name !== "jelly" || LATE.jelly !== "") && (!PRINTED.includes(name) || (LATE.prints && tier.prints.layers > 0)) ? [n] : []));
}

/**
 * What picks a draw's program besides its DRAW_ flags, as bits over them (the flags stay under bit 24): it has a layer
 * (packet.ts drawLayer); its material is dyed, having a mask, or it has no material; it is in a node's hand-over; its
 * cell of trees is changing level (hand.ts swapKeeps), or it is a body digitizing (packet.ts drawDigit); it fades out with distance; the frame has wakes on the water; the
 * frame's tier splits the view in two depth ranges; it is hair (street-finishes.ts HAIR).
 */
export const IS_LAYERED = 1 << 24, IS_DYED = 1 << 25, IS_HANDED = 1 << 26, IS_SWAPPING = 1 << 27, IS_FADED = 1 << 28, HAS_WAKES = 1 << 29, HAS_SPLIT = 1 << 30, IS_HAIR = 1 << 31;

/** A row of the choice: a program, for a draw with every flag and fact of `all`, one of `any` where it names some, and none of `none`. */
export interface Choice {
  readonly program: number;
  readonly all: number;
  readonly any: number;
  readonly none: number;
}
const pick = (program: number, all = 0, any = 0, none = 0): Choice => ({ program, all, any, none });
/** A textured draw may drop fragments where it is cut out, in a hand-over, of a cell changing level or of a body digitizing. */
const DROPS = DRAW_CUTOUT | IS_HANDED | IS_SWAPPING;

/**
 * The program a draw is drawn with: that of the first row it fits. A textured draw is drawn undyed where its material
 * has no masks, and by a program that never drops a fragment unless it may; a body with its layer by `surfaceLayer`. A
 * new kind of draw is a row here, before the first row that would take it otherwise.
 */
export const CHOICE: readonly Choice[] = [
  pick(PROGRAM.screens, DRAW_SCREENS),
  // Before fire's, whose bit their flags hold. A field never sets TWO_SIDED and a splash never PRINTED, so no draw takes two.
  pick(PROGRAM.field, DRAW_FIELD),
  pick(PROGRAM.splash, DRAW_SPLASH),
  pick(PROGRAM.fire, DRAW_FIRE),
  pick(PROGRAM.orb, DRAW_ORB),
  // An instrument's light with its strip is a SURFACE draw, which its street material draws as a channel of energy.
  pick(PROGRAM.signal, DRAW_EMISSIVE, 0, DRAW_TEXTURED),
  pick(PROGRAM.skyline, DRAW_SKYLINE),
  // A print lies on dyed cloth only: an undyed material of a printed draw keeps its own, cheaper program.
  pick(PROGRAM.surfacePrintedLayer, DRAW_TEXTURED | DRAW_PRINTED | IS_DYED | IS_LAYERED),
  pick(PROGRAM.surfacePrintedCut, DRAW_TEXTURED | DRAW_PRINTED | IS_DYED, DROPS),
  pick(PROGRAM.surfacePrinted, DRAW_TEXTURED | DRAW_PRINTED | IS_DYED),
  pick(PROGRAM.surfaceLayer, DRAW_TEXTURED | IS_LAYERED),
  pick(PROGRAM.surfaceHair, DRAW_TEXTURED | IS_HAIR),
  pick(PROGRAM.surface, DRAW_TEXTURED | IS_DYED, DROPS),
  pick(PROGRAM.surfaceWhole, DRAW_TEXTURED | IS_DYED),
  pick(PROGRAM.surfaceUndyed, DRAW_TEXTURED, DROPS),
  pick(PROGRAM.surfaceUndyedWhole, DRAW_TEXTURED),
  pick(PROGRAM.pulled, DRAW_PULLED),
  pick(PROGRAM.far, 0, IS_FADED | IS_HANDED),
  pick(PROGRAM.waterWake, DRAW_WATER | HAS_WAKES),
  pick(PROGRAM.water, DRAW_WATER),
  pick(PROGRAM.seeThrough, DRAW_BLEND | HAS_SPLIT),
  pick(PROGRAM.flat),
];
/** The rows as numbers, four a row, which the walk below reads. */
const PICKS = Int32Array.from(CHOICE.flatMap((c) => [c.all, c.any, c.none, c.program]));

/** Zoom keeps the near finish on real facades. A simplified wall still needs its floor bands. */
export function farProgram(chosen: number, look: number, city: boolean, simplified: boolean): number {
  if (look === FAR_LOOK_NEAR && !(city && simplified)) return chosen;
  if (chosen === PROGRAM.flat) return city ? PROGRAM.cityFar : PROGRAM.flatFar;
  return city && chosen === PROGRAM.far && (look === FAR_LOOK_ON || look === FAR_LOOK_NEAR) ? PROGRAM.cityFade : chosen;
}

/** The program draw `d` of a frame is drawn with (CHOICE), `material` its material where it has one. */
export function drawProgram(p: FramePacket, d: number, material: PackMaterial | undefined): number {
  const flags = p.drawFlags[d]!;
  if ((flags & DRAW_BLEND) && LATE.jelly && material?.id === "core:cnidaria/cnidaria") return PROGRAM.jelly;
  // No bit is left for a cut tree: its draw says so itself.
  if ((flags & DRAW_TEXTURED) !== 0 && p.drawFell[d * FELL_FLOATS + FELL.code] !== 0) return PROGRAM.surfaceFell;
  const transfer = (flags & DRAW_SKINNED) !== 0 && p.drawOffset[d * 3 + 1] === 1;
  const is = flags | (transfer ? DRAW_CUTOUT : 0)
    | (p.drawLayer[d]! > 0 ? IS_LAYERED : 0)
    | (!material || (material.mask >= 0 || material.mask2 >= 0) && !material.id?.startsWith("core:rocks/") ? IS_DYED : 0)
    | (p.drawHand[d] !== 0 ? IS_HANDED : 0)
    | (p.drawSwap[d] !== 0 || p.drawDigit[d * 4 + 3]! > 0 ? IS_SWAPPING : 0)
    | (p.drawFade[d] !== 0 ? IS_FADED : 0)
    | (p.frame[WATER_MARK_COUNT]! > 0 || p.frame[WATER_HIT_COUNT]! > 0 ? HAS_WAKES : 0)
    | (p.split > 0 ? HAS_SPLIT : 0)
    | (p.drawStreetMaterial[d] === HAIR ? IS_HAIR : 0);
  for (let k = 0; k < PICKS.length; k += 4) {
    const all = PICKS[k]!, any = PICKS[k + 1]!;
    if ((is & all) === all && (any === 0 || (is & any) !== 0) && (is & PICKS[k + 2]!) === 0) return PICKS[k + 3]!;
  }
  return PROGRAM.flat;
}
