// The texts small details are drawn with (packet.ts DRAW_DETAILS), and their twins for the rasterizer. A particle is a
// card of two triangles about its middle, its half axes along and across it, drawn from the vertex's index. On a lit tier
// its picture comes from the details atlas on unit 15, which is bound for these draws alone, and is lit as a rough card
// two-sided toward the eye, or as a puff of something, in the sun's shadow and the air. Low poly reads no picture: it
// draws each particle's flat shape, lit as FLAT lights and fogged. A cut-out draw takes coverage from alpha and drops
// pixels by the far fade's ordered pattern as a particle goes; a see-through one fades near the ground under it. What a
// see-through draw gives is its colour weighed by how much of it shows, which is how the card blends it (gl.ts `set`):
// so light with no surface (DETAIL_GLOW) is added over what is behind it, in the same draw as the dust that hides it.

import { STREET_GLSL } from "./street-finish.ts";
import { CELL, CELL_INDEX, CELL_RA, CELL_GB } from "../../../shared/pack/details.ts";
import { AIR } from "./atmosphere.ts";
import { FADE_ORDER } from "./hand.ts";
import { FIRE_BLOOMS, UNGRADED } from "./fire-light.ts";
import { SMOKE_FIRE } from "./fire-lights.ts";
import { TILED_GLSL, tiled } from "../tiled-noise.ts";
import { FIELD_COORDS_GLSL, RIPPLE_GLSL } from "./tek-ripple.ts";
import { DIGITS_GLSL } from "./digits.ts";
import { DETAIL_SWEEP, DETAIL_BEACON, DETAIL_TEK, DETAIL_MATRIX, DETAIL_DIGITS, DETAIL_GLOW, DETAIL_SCORCH, DETAIL_SHEET, DETAIL_SMOKE, DETAIL_SPRAY, FRAME_BLOCK, GLOW_STEPS, SMOKE_STEPS, DETAIL_TIRE, DETAIL_GLASS, DETAIL_LAMP, DETAIL_LIT, DETAIL_POOL, DETAIL_PUFF, DETAIL_ROTOR, DETAIL_SHADED_POOL, DETAIL_WAKE, DETAIL_WIRE, MAX_CONTACTS } from "./packet.ts";
import { POOL_ACROSS, POOL_UP, poolShadeGlsl } from "./lamp.ts";
import { AMBIENT, DIFFUSE } from "./shading.ts";
import { DEPTH_SLACK, SHADOW_GLSL } from "./shadowtext.ts";
import { LIGHT } from "./surface.ts";

const f = (n: number): string => n.toFixed(4);

/** The finest mip a picture is read at is the cell's side over this, so no read takes in a neighbouring cell. */
export const SMALLEST_READ = 4;
/** The highest mip level the atlas is read at, for its side of CELL pixels a cell. */
export const MOST_LOD = Math.log2(CELL / SMALLEST_READ);

/** One compared lookup a card of how much of the casting light reaches a puff of smoke's middle, for the tiers that are lit. */
const SMOKE_SHADE = `#ifdef SHADOW_CASCADES
${FRAME_BLOCK}uniform highp sampler2DArrayShadow uShadow;
uniform mediump int uCascades;
// How much of the light the cascades are cast from reaches a puff of smoke's middle: one compared lookup a card, in
// the nearest cascade that holds it, where a surface's pixel takes several.
float smokeShade(vec3 rel) {
  if (uCascades == 0 || fCast.w <= 0.0) return 1.0;
  int k = 0;
  float t = length(rel - fSpheres[0].xyz) / fSpheres[0].w;
  for (int i = 1; i < SHADOW_CASCADES; i++) {
    if (t < 1.0 || i >= uCascades) break;
    k = i;
    t = length(rel - fSpheres[i].xyz) / fSpheres[i].w;
  }
  if (t >= 1.0) return 1.0;
  vec3 at = (fCascades[k] * vec4(rel, 1.0)).xyz * 0.5 + 0.5;
  return mix(1.0, texture(uShadow, vec4(at.xy, float(k), at.z - ${f(DEPTH_SLACK)} / 65535.0)), fCast.w);
}
#endif
`;

/** The details' vertex text; `lit` has a puff of smoke's shadow looked up in it, once a card. */
export const detailVertex = (lit: boolean, shape = ""): string => `#version 300 es
layout(location=0) in vec3 iMiddle;
layout(location=1) in vec3 iAlong;
layout(location=2) in vec3 iAcross;
layout(location=3) in float iFloor;
layout(location=4) in vec4 iA;
layout(location=5) in vec4 iB;
layout(location=6) in uvec4 iMisc;
uniform mat4 uViewProj;
uniform float uCells;
out vec3 vRel, vBulge;
out vec2 vUv, vCorner;
flat out vec3 vA, vB, vNormal, vLens;
flat out float vShows, vGrey, vFloor, vHalf, vShade;
flat out uint vFlags, vChannels;
${lit ? SMOKE_SHADE : ""}${FIELD_COORDS_GLSL}void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
${shape}  float width = iMisc.y == ${DETAIL_GLASS}u && c.y > 0.0 ? iFloor : 1.0;
  vec3 p = iMiddle + c.x * width * iAcross + c.y * iAlong;
  float cell = float(iMisc.x & ${CELL_INDEX}u);
  vChannels = iMisc.x & ${CELL_GB | CELL_RA}u;
  vUv = (vec2(mod(cell, uCells), floor(cell / uCells)) + vec2(c.x, -c.y) * 0.5 + 0.5) / uCells;
  vRel = p;
  vCorner = c;
  vA = iA.rgb;
  vB = iB.rgb;
  // A shaded pool's lens, from where its second colour holds it from its middle (lamp.ts lensWord).
  vLens = iMiddle + (iB.rgb - vec3(0.5, 0.0, 0.5)) * vec3(${f(POOL_ACROSS)}, ${f(POOL_UP)}, ${f(POOL_ACROSS)});
  vNormal = normalize(cross(iAcross, iAlong));
  vShows = float(iMisc.z) / 255.0;
  vGrey = float(iMisc.w) / 255.0;
  vFloor = iFloor;
  vHalf = length(iAlong);
  vFlags = iMisc.y;
  // A puff bulges toward the eye: where a point of its card is across it and along it, and across alone for a length of rope.
  if (vFlags == ${DETAIL_TEK}u) {
    vBulge = vec3(fieldCoords(iA) + c * vec2(length(iAcross), vHalf), 0.0);
    uint side = iMisc.w >> 4u;
    vec2 cell = vec2(side == 1u ? -1.0 : side == 2u ? 1.0 : 0.0, side == 3u ? -1.0 : side == 4u ? 1.0 : 0.0);
    vB.xy = fieldCoords(iB) - 3.0 * cell;
  } else vBulge = c.x * normalize(iAcross) + (iMisc.w > ${Math.round(1.5 * SMOKE_STEPS)}u ? 0.0 : c.y) * normalize(iAlong);
${lit ? `#ifdef SHADOW_CASCADES
  vShade = iMisc.y == ${DETAIL_SMOKE}u || iMisc.y == ${DETAIL_SHEET}u || iMisc.y == ${DETAIL_SPRAY}u ? smokeShade(iMiddle) : 1.0;
#else
  vShade = 1.0;
#endif` : "  vShade = 1.0;"}
  gl_Position = uViewProj * vec4(p, 1.0);
}`;
export const DETAIL_VERTEX = detailVertex(false);
export const DETAIL_LIT_VERTEX = detailVertex(true);

/**
 * Low poly's shapes, by the flat shape a picture names (shared/pack/details.ts FLAT_SHAPES), at a corner (x across, y
 * along, each -1 to 1): how much shows, the share of the second colour, and the shade. Twin of `shapeOf`.
 */
const SHAPES = `vec3 shapeOf(uint shape, vec2 c) {
  float r = length(c);
  if (shape == 0u) {
    float t = c.y * 0.5 + 0.5;
    float vane = t < 0.12 ? 0.0 : 0.88 * sqrt(max(0.0, 1.0 - pow((t - 0.56) / 0.44, 2.0)));
    float w = max(vane, t < 0.3 ? 0.07 : 0.0);
    float edge = abs(c.x);
    return vec3(clamp((w - edge) / 0.12 + 0.5, 0.0, 1.0), step(0.84, t), edge < 0.05 ? 1.12 : 1.0 - 0.3 * edge / max(w, 0.01));
  }
  if (shape == 1u) {
    float lump = 0.08 * sin(5.0 * atan(c.y, c.x) + 1.3);
    float a = clamp((0.92 + lump - r) / 0.5, 0.0, 1.0);
    return vec3(a * a, 0.0, 0.88 + 0.12 * c.y);
  }
  if (shape == 2u) return vec3(clamp((0.9 - r) / 0.15, 0.0, 1.0), 0.0, 0.92 + 0.35 * max(0.0, 1.0 - length(c - vec2(-0.3, 0.35)) * 2.5));
  if (shape == 3u) return vec3(clamp(1.0 - abs(r - 0.78) / 0.14, 0.0, 1.0), 0.0, 1.0);
  float a = 0.0;
  for (int k = 0; k < 5; k++) {
    float s = float(k) * 1.37 + 0.4;
    a = max(a, clamp((0.2 - length(c - 0.6 * vec2(cos(s * 2.3), sin(s * 3.1)))) / 0.06, 0.0, 1.0));
  }
  return vec3(a, 0.0, 0.85 + 0.15 * c.y);
}
`;

/** Whether a cut-out particle that shows this much keeps its pixel, by the far fade's pattern, and how much a see-through one shows by the ground. */
export const DETAIL_KEEPS = `const float FADE_ORDER[16] = float[16](${FADE_ORDER.map((v) => v.toFixed(1)).join(", ")});
uniform float uBlend, uFrom;
float covers(float alpha) {
  float width = max(fwidth(alpha), 0.0001);
  if ((vFlags & ${DETAIL_ROTOR | DETAIL_LAMP | DETAIL_POOL}u) != 0u && uBlend > 0.5 && 1.0 / gl_FragCoord.w + 0.5 * fwidth(1.0 / gl_FragCoord.w) < uFrom) discard;
  if (uBlend > 0.5) return alpha * vShows * ((vFlags & ${DETAIL_PUFF}u) != 0u ? clamp((vRel.y - vFloor) / (0.5 * vHalf), 0.0, 1.0) : 1.0);
  ivec2 q = ivec2(gl_FragCoord.xy) & 3;
  if (vShows * 16.0 <= FADE_ORDER[q.y * 4 + q.x] + 0.5) return 0.0;
  return clamp((alpha - 0.5) / width + 0.5, 0.0, 1.0);
}
vec3 facing(vec3 v) {
  if ((vFlags & ${DETAIL_PUFF}u) != 0u) return normalize(vec3(0.0, 1.0, 0.0) + 0.6 * v);
  return dot(vNormal, v) < 0.0 ? -vNormal : vNormal;
}
vec4 weighed(vec3 c, float a) {
  return vec4(uBlend > 0.5 ? c * a : c, a);
}
`;

const BEACON_LIGHT = `vec4 beaconLight() {
  float edge = max(0.0, 1.0 - abs(vCorner.x));
  float core = pow(max(0.0, 1.0 - abs(vCorner.x) / vGrey), 7.0);
  float tip = 1.0 - smoothstep(0.66, 1.0, vCorner.y);
  float alpha = covers(tip * (0.55 * edge * edge + 0.45 * core));
  vec3 light = mix(vA, vec3(1.0), 0.58 * core);
#ifdef LIGHT_TARGET
  light = ${UNGRADED("light * light * (1.0 + 0.45 * core)")};
#endif
  return vec4(light * alpha, 0.50 * alpha);
}
`;

/** The display-space light and coverage of a beacon, for the software renderer. */
export function beaconLight(across: number, up: number, coreWidth: number, out: number[]): void {
  const edge = Math.max(0, 1 - Math.abs(across));
  const core = Math.max(0, 1 - Math.abs(across) / coreWidth) ** 7;
  const t = Math.min(1, Math.max(0, (up - 0.66) / 0.34));
  out[0] = (1 - t * t * (3 - 2 * t)) * (0.55 * edge * edge + 0.45 * core);
  out[1] = 0.58 * core;
}

export const DETAIL_INS = `in vec3 vRel, vBulge;
in vec2 vUv, vCorner;
flat in vec3 vA, vB, vNormal;
flat in float vShows, vGrey, vFloor, vHalf, vShade;
flat in uint vFlags, vChannels;
`;

/** Area coverage of blades swept around their axle: chord / circumference, with softened roots/tips. */
const ROTOR_SHAPE = `vec3 rotorOf(vec2 c, float density) {
  float r = length(c);
  float root = smoothstep(0.09, 0.17, r);
  float edge = 1.0 - smoothstep(0.975, 1.0, r);
  return vec3(min(0.65, density / max(r, 0.12)) * root * edge, smoothstep(0.91, 0.94, r), 1.0);
}
`;

/** Alpha and hot-core share across the face of an LED strip and its halo. Twin of lampOf below. */
const LAMP_SHAPE = `vec3 lampOf(vec2 c) {
  float r = length(vec2(max(0.0, abs(c.x) - 0.28) / 0.72, c.y));
  float halo = max(0.0, 1.0 - r);
  return vec3(max(1.0 - smoothstep(0.055, 0.34, r), 0.82 * halo * halo * halo), 1.0 - smoothstep(0.025, 0.16, r), 1.0);
}
`;

/** The colour thin water takes before the light, where it is not white with air, of 1; and the forward scatter's numbers. */
export const WATER_THIN = [0.55, 0.68, 0.78] as const;
const SCATTER_BASE = 0.5, SCATTER_WHITE = 0.85, SCATTER_FORWARD = 1.6, SCATTER_POWER = 6;
/**
 * How a sheet tears with age: holes open where its field is under `a × age - b - c × white`, so it holds whole for its
 * first third, and white water a while longer.
 */
const SHEET_TEAR = [1.45, 0.5, 0.15] as const;
/** The share of a sheet's half length over which it fades into the water it goes into. */
export const SHEET_SINK = 0.25;
/** White spray: the haze between its specks near, and what its mean gains far off, at all white. */
const SPRAY_HAZE = 0.045, SPRAY_WHITE = 0.085;

/**
 * Water in the air (DETAIL_SHEET, DETAIL_SPRAY), worked out with no picture: a hash of whole numbers, a torn sheet, a
 * spray of specks, and the light either takes. Twins of waterSheet, waterSpray and waterScatter below.
 */
export const WATER_GLSL = `uint waterHash(uint x) {
  x ^= x >> 16u;
  x *= 2146121005u;
  x ^= x >> 15u;
  x *= 2221713035u;
  x ^= x >> 16u;
  return x;
}
vec3 sheetOf(vec2 c, float seed, float age, float pixel, float white) {
  float s = 6.2831853 * seed;
  float low = min(c.y, 0.0);
  low *= low;
  float w = sqrt(max(0.0, 1.0 - low * low)) * (0.88 - 0.16 * c.y) * (0.86 + 0.09 * sin(4.7 * c.y + s) + 0.05 * sin(11.3 * c.y - 2.0 * s));
  float x = c.x + 0.14 * sin(2.9 * c.y + 1.3 * s) + 0.12 * (c.y + 1.0) * sin(3.0 * s);
  float edge = abs(x) / max(w, 0.001);
  float rim = 0.3 + 0.2 * fract(seed * 5.3) + 0.3 * (fract(seed * 3.7) - 0.5) * x + 0.1 * sin(3.4 * x + s) + 0.05 * sin(8.9 * x - 2.0 * s);
  float body = (1.0 - smoothstep(0.72, 1.0, edge)) * (1.0 - smoothstep(rim - 0.08, rim + 0.04, c.y)), jets = 0.0;
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float at = (fract(seed * (11.3 + 6.1 * fk)) - 0.5) * 1.1, wide = 0.05 + 0.06 * fract(seed * (17.9 + 4.3 * fk) + 0.3);
    float top = min(0.94, rim + 0.05 + (0.5 - 0.25 * fk) * fract(seed * (23.1 + 5.7 * fk) + 0.6));
    float t = clamp((c.y - rim + 0.1) / max(0.05, top - rim + 0.1), 0.0, 1.0);
    float off = abs(x - at - 0.1 * t * t * sin(s + 2.3 * fk));
    float jet = (1.0 - smoothstep(0.7, 1.0, off / (wide * (1.1 - 0.4 * t)))) * (1.0 - smoothstep(top - 0.1, top - 0.04, c.y)) * smoothstep(rim - 0.14, rim - 0.04, c.y);
    float drop = 1.0 - smoothstep(0.7, 1.0, length(vec2(off, c.y - top + 0.1)) / (1.4 * wide));
    jets = max(jets, max(jet, drop));
  }
  body = max(body, jets);
  float field = 0.5 + 0.25 * sin(9.0 * x + 2.2 * sin(3.1 * c.y + s)) + 0.25 * sin(5.3 * c.y - 3.7 * x + 1.3 * sin(7.0 * x - s) + 2.0 * s);
  float open = ${f(SHEET_TEAR[0])} * age - ${f(SHEET_TEAR[1])} - ${f(SHEET_TEAR[2])} * white;
  float torn = smoothstep(open - 0.08, open + 0.08, field);
  float bead = mix(1.0, smoothstep(-0.2, 0.6, sin(17.0 * c.y + 5.0 * field + s)), smoothstep(0.55, 0.9, age));
  float foam = max(smoothstep(0.45, 0.85, edge), 1.0 - smoothstep(0.0, 0.2, field - open));
  foam = max(foam, smoothstep(0.03, 0.12, pixel));
  float near = 1.0 - smoothstep(0.005, 0.04, pixel);
  float thick = white * (1.0 - smoothstep(0.5, 1.0, edge)) * (0.8 + 0.2 * smoothstep(0.7, -0.7, c.y)) * (1.0 - smoothstep(0.4, 0.95, age)) * (1.0 - 0.6 * near);
  float fine = smoothstep(0.55, 0.85, 0.5 + 0.3 * sin(43.0 * x + 2.1 * sin(3.7 * c.y + 2.0 * s) + 2.0 * s) + 0.2 * sin(97.0 * x - 5.3 * c.y + s)) * smoothstep(0.3, 0.9, 0.5 + 0.5 * sin(6.1 * c.y - 9.0 * x + 3.0 * s));
  foam = max(max(foam, thick), max(max(1.0 - smoothstep(0.0, 0.14, rim - c.y), jets), 0.85 * near * fine));
  float grain = 0.5 + 0.3 * sin(17.3 * x + 1.7 * sin(2.3 * c.y + s) + s) + 0.2 * sin(41.0 * x - 2.9 * c.y + 3.0 * s);
  float flow = 1.0 - 0.4 * thick * (1.0 - smoothstep(0.03, 0.08, pixel)) * (1.0 - smoothstep(0.1, 0.4, grain));
  return vec3(body * torn * bead * flow * mix(0.4 + 0.6 * foam, 1.0, thick), 0.0, 0.5 + 0.5 * foam);
}
vec3 sprayOf(vec2 c, float seed, float age, float cells, float pixel, float white) {
  if (cells < 1.5) {
    float edge = length(vec2(c.x * (1.05 - 0.18 * c.y), c.y));
    float soft = clamp(0.68 * pixel, 0.08, 0.45);
    float glint = 1.0 - smoothstep(0.15, 0.75, abs(c.x - 0.32 * c.y + 0.18));
    return vec3((1.0 - smoothstep(0.86 - soft, 0.86 + soft, edge)) * (0.4 + 0.60 * glint), 0.0, 0.73 + 0.74 * glint);
  }
  vec2 p = clamp(c * 0.5 + 0.5, 0.0, 0.9999) * cells;
  vec2 cell = floor(p), f = p - cell;
  uint h = waterHash(uint(cell.x) * 73u + uint(cell.y) * 9277u + uint(seed * 255.0 + 0.5) * 104729u);
  float h1 = float(h & 255u) / 255.0, h2 = float((h >> 8u) & 255u) / 255.0, h3 = float((h >> 16u) & 255u) / 255.0, h4 = float(h >> 24u) / 255.0;
  float phase = 6.2831853 * seed;
  float spine = c.x + 0.19 * sin(2.7 * c.y + phase) + 0.09 * c.y * sin(2.0 * phase);
  float dense = (1.0 - smoothstep(0.05, 0.99, length(vec2(1.25 * spine, c.y)))) * (1.0 - smoothstep(0.86, 1.0, abs(c.x))) * (1.0 - 0.68 * age) * (1.0 + 0.24 * white);
  float rad = 0.115 + 0.17 * h4;
  vec2 drift = mix(vec2(h2, h3), vec2(h4, h1), 0.75 * age);
  float d = length(f - (vec2(rad) + (1.0 - 2.0 * rad) * drift));
  float across = pixel * cells * 0.5;
  float soft = max(0.04, 0.75 * across);
  float speck = step(h1, dense) * (1.0 - smoothstep(rad - soft, rad + soft, d));
  float far = smoothstep(0.6, 1.6, across);
  return vec3(mix(max(speck, ${f(SPRAY_HAZE)} * white * dense), (0.15 + ${f(SPRAY_WHITE)} * white) * dense, far), 0.0, 0.85 + 0.25 * h2 * (1.0 - far));
}
`;

/**
 * Alpha across a street lamp's soft disc of light, falling off smoothly to nothing at its rim, or across a wire's width
 * (DETAIL_WIRE), soft at its edges. Twins of poolOf and wireOf below.
 */
const POOL_SHAPE = `vec3 poolOf(vec2 c) {
  float a = 1.0 - smoothstep(0.0, 1.0, length(c));
  return vec3(a * a, 0.0, 1.0);
}
vec3 wireOf(vec2 c) {
  return vec3(1.0 - smoothstep(0.35, 1.0, abs(c.y)), 0.0, 1.0);
}
vec3 wakeOf(vec2 c, float seed) {
  float phase=6.283185*seed;
  float spine=c.x-.30*sin(2.8*c.y+phase)-.12*sin(7.*c.y-2.*phase);
  float edge=1.-smoothstep(.48,1.,abs(c.y));
  float veil=1.-smoothstep(.06,.52,abs(spine));
  float lace=sin(8.*spine+1.9*sin(4.*c.y+phase))+.72*sin(10.*c.y+2.*phase);
  float holes=smoothstep(-.55,.8,lace);
  float fringe=(1.-smoothstep(.02,.18,abs(spine-.34)))*smoothstep(-.5,.7,sin(7.*c.y-phase));
  return vec3(edge*(veil*(.12+.73*holes)+.36*fringe),0.,.90+.10*holes);
}
vec3 smokeOf(vec2 c, float seed, float stretch, float torn) {
  float s = 6.2831853 * seed;
  float r, lump, puff = 1.0, rim = 0.82, fold = -1.0;
  if (stretch > 1.5) {
    float y = c.y * stretch;
    float x = c.x - 0.07 * sin(1.9 * y + s) - 0.04 * sin(4.3 * y + 2.3 * s);
    puff = abs(sin(1.15 * y + 1.7 * s + (x > 0.0 ? 1.6 : 0.0)));
    r = abs(x) / (0.42 + 0.3 * puff + 0.06 * sin(3.7 * y - s));
    r = 0.86 * max(r, (abs(c.y) - 1.0) * stretch + 1.0);
    lump = 0.5 + 0.5 * sin(2.6 * y + 2.1 * s) * sin(5.3 * c.x - 1.3 * s);
  } else {
    r = length(c + 0.17 * vec2(sin(3.9 * c.y + s), sin(3.3 * c.x + 1.7 * s)));
    lump = 0.5 + 0.5 * sin(5.3 * c.x + 2.1 * s) * sin(4.7 * c.y - 1.3 * s);
#ifdef SMOKE_NOISE
    // Billows: the value noise breaks its outline into folds and mottles its middle.
    int k = int(floor(seed * 255.0));
    float n = tiled(2.4 * c.x + 8.0 + 7.0 * fract(seed * 3.7), 2.4 * c.y + 8.0 + 7.0 * fract(seed * 9.1), 16, 16, k + 3);
    lump = 0.35 * lump + 0.65 * n;
    r += 0.3 * (0.5 - n);
    // Its folds: light on what swells out and dark in the creases between, far more than a plain puff's mottle.
    fold = smoothstep(0.3, 0.72, n);
#endif
    rim = 0.6 + 0.2 * lump;
  }
  float a = (1.0 - smoothstep(0.3 + 0.22 * lump, rim, r)) * smoothstep(1.3 * torn - 0.24, 1.3 * torn, lump + 0.3 * (1.0 - r));
  return vec3(a, 0.0, fold < 0.0 ? 0.58 + 0.2 * lump + 0.22 * puff : 0.44 + 0.8 * fold);
}
float scorchOf(vec2 c, float seed) {
  float s = 6.2831853 * seed;
  float r = length(c), t = atan(c.y, c.x);
  float soot = 1.0 - smoothstep(0.16, 0.5 + 0.12 * sin(3.1 * c.x + s) * sin(2.7 * c.y - s), r);
  float reach = 0.66 + 0.26 * sin(2.0 * t + 3.0 * s);
  float rays = smoothstep(0.7 + 0.29 * min(1.0, r / reach), 1.0, abs(sin(2.5 * t + s + 0.6 * sin(t + s)))) * (1.0 - smoothstep(0.5 * reach, reach, r));
  return max(soot, 0.7 * rays);
}
${WATER_GLSL}vec3 pooled(vec2 c) {
  if (vFlags == ${DETAIL_SHEET}u) return sheetOf(c, vB.r, vB.g, max(length(dFdx(c)), length(dFdy(c))), vB.b);
  if (vFlags == ${DETAIL_SPRAY}u) return sprayOf(c, vB.r, vB.g, vGrey * 255.0, max(length(dFdx(c)), length(dFdy(c))), vB.b);
  if (vFlags == ${DETAIL_WAKE}u) return wakeOf(c,vGrey);
  if (vFlags == ${DETAIL_SMOKE}u) return smokeOf(c, vB.r, vGrey * ${f(255 / SMOKE_STEPS)}, vB.g);
  if (vFlags == ${DETAIL_SCORCH}u) return vec3(scorchOf(c, vB.r), 0.0, 1.0);
  return (vFlags & 7u) == ${DETAIL_WIRE & 7}u ? wireOf(c) : poolOf(c);
}
`;

/** Light from the four jaws catches the edge of the plane most strongly on their axes. */
const MATRIX = `float matrixDot(ivec2 p) {
  if (p.x < 0 || p.x > 4 || p.y < 0 || p.y > 6) return 0.0;
  int bits = p.x < 3 ? int(vB[p.x] * 255.0 + 0.5) : int(vFloor) >> ((p.x - 3) * 7);
  return float((bits >> p.y) & 1);
}
float matrixCoverage() {
  if (vFloor < 0.0) return 1.0;
  vec2 p = vCorner * vec2(2.5, -3.5) + vec2(2.0, 3.0);
  ivec2 cell = ivec2(floor(p));
  vec2 w = clamp((fract(p) - 0.5) / clamp(fwidth(p), vec2(0.75), vec2(1.0)) + 0.5, 0.0, 1.0);
  return mix(mix(matrixDot(cell), matrixDot(cell + ivec2(1, 0)), w.x),
             mix(matrixDot(cell + ivec2(0, 1)), matrixDot(cell + ivec2(1)), w.x), w.y);
}
`;

const SWEEP_LIGHT = `  if (vFlags == ${DETAIL_SWEEP}u) {
    float r = length(vCorner), pixel = max(0.002, fwidth(r));
    float axes = abs(vCorner.x * vCorner.x - vCorner.y * vCorner.y);
    float jaw = smoothstep(0.65, 1.0, axes);
    float rim = 1.0 - smoothstep(0.002, 0.007 + pixel, abs(r - 0.985));
    float fill = (1.0 - smoothstep(0.96, 1.0, r)) * (0.025 + 0.055 * r * r);
    float alpha = covers((fill + (0.06 + 0.38 * jaw) * rim) * smoothstep(0.4, 2.0, length(vRel)));
    o = vec4(vA * alpha, 0.15 * alpha);
    return;
  }
`;

export const DETAIL_FLAT_FRAGMENT = `#version 300 es
precision highp float;
${DETAIL_INS}uniform vec3 uSun, uSky;
uniform vec2 uFog;
uniform float uLight;
out vec4 o;
${SHAPES}${ROTOR_SHAPE}${LAMP_SHAPE}${POOL_SHAPE}${DETAIL_KEEPS}${RIPPLE_GLSL}${DIGITS_GLSL}${MATRIX}${BEACON_LIGHT}void main() {
${SWEEP_LIGHT}  if (vFlags == ${DETAIL_TEK}u) {
    o = rippleOf() * covers(1.0);
    return;
  }
  if (vFlags == ${DETAIL_MATRIX}u) {
    o = weighed(vA, covers(matrixCoverage()));
    return;
  }
  if (vFlags == ${DETAIL_DIGITS}u) {
    vec3 g = digitsOf(vCorner);
    if (g.x * vShows < 0.004) discard;
    o = weighed(mix(DIGITS_OUTLINE, vA * g.z, g.y), g.x * vShows);
    return;
  }
  if (vFlags == ${DETAIL_BEACON}u) { o = beaconLight(); return; }
  if (vFlags == ${DETAIL_GLOW}u) {
    o = vec4((1.0 - exp(-vA * (vGrey * ${f(255 / GLOW_STEPS)}))) * covers(poolOf(vCorner).x), 0.0);
    return;
  }
  vec3 s = (vFlags & ${DETAIL_POOL}u) != 0u ? pooled(vCorner) : (vFlags & ${DETAIL_LAMP}u) != 0u ? lampOf(vCorner)
         : (vFlags & ${DETAIL_ROTOR}u) != 0u ? rotorOf(vCorner, vGrey) : shapeOf(vFlags & 7u, vCorner);
  float a = covers(s.x);
  if (a < 0.004) discard;
  vec3 n = vFlags == ${DETAIL_SMOKE}u ? normalize(vBulge - normalize(vRel) * sqrt(max(0.0, 1.0 - dot(vBulge, vBulge)))) : facing(-normalize(vRel));
  float light = (vFlags & ${DETAIL_LIT}u) != 0u ? (${f(AMBIENT)} + ${f(DIFFUSE)} * max(dot(n, uSun), 0.0)) * uLight : 1.0;
  float d = length(vRel);
  float fog = clamp((d - uFog.x) / (uFog.y - uFog.x), 0.0, 1.0);
  o = weighed(mix(mix(vA, vB, s.y) * s.z * light, uSky, fog * fog), a);
}`;

export const DETAIL_LIT_FRAGMENT = `#version 300 es
precision highp float;
${DETAIL_INS}flat in vec3 vLens;
uniform sampler2D uDetails;
out vec4 o;
${LIGHT}${SHADOW_GLSL}${AIR}${STREET_GLSL}${poolShadeGlsl(MAX_CONTACTS)}${ROTOR_SHAPE}${LAMP_SHAPE}#ifdef SMOKE_NOISE
${TILED_GLSL}#endif
${POOL_SHAPE}${DETAIL_KEEPS}${RIPPLE_GLSL}${DIGITS_GLSL}${MATRIX}${BEACON_LIGHT}vec3 linear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
void main() {
#ifdef FIELD_LINE
  fieldSees(vRel);
#endif
${SWEEP_LIGHT}  if (vFlags == ${DETAIL_TEK}u) {
    vec4 wave = rippleOf();
#ifdef LIGHT_TARGET
    wave.rgb = ${UNGRADED("wave.rgb * wave.rgb")};
#endif
    o = wave * covers(1.0);
    return;
  }
  if (vFlags == ${DETAIL_MATRIX}u) {
    o = weighed(shown(linear(vA) / fSunColor.w, vRel), covers(matrixCoverage()));
    return;
  }
  // A damage number shows its own colours as the HUD would, whatever the light, and is never fogged: it is 2 m off.
  if (vFlags == ${DETAIL_DIGITS}u) {
    vec3 g = digitsOf(vCorner);
    if (g.x * vShows < 0.004) discard;
    o = weighed(shown(mix(linear(DIGITS_OUTLINE), linear(vA) * g.z, g.y) / fSunColor.w, vRel), g.x * vShows);
    return;
  }
  if (vFlags == ${DETAIL_BEACON}u) { o = beaconLight(); return; }
  if (vFlags == ${DETAIL_GLOW}u) {
    // Light with no surface, as bright as its grey says, as the finish takes it or as a display shows it.
    vec3 e = linear(vA) * (vGrey * ${f(255 / GLOW_STEPS)});
    vec3 d = (1.0 - exp(-e)) * covers(poolOf(vCorner).x);
#ifdef LIGHT_TARGET
    // The light a display's value stands for, so the finish shows it as a display tier does; white heat brighter yet, for bloom.
    d *= d * (0.76 + 0.24 * d);
    d *= 1.0 + ${f(FIRE_BLOOMS)} * d.b * d.b;
    d = ${UNGRADED("d")};
#endif
    o = vec4(d, 0.0);
    return;
  }
  if (vFlags == ${DETAIL_TIRE}u) {
    float core = max(0.0,1.0-dot(vCorner,vCorner));
    o = vec4(0.0,0.0,0.0,0.90*core*core*(3.0-2.0*core)*vShows);
    return;
  }
  if (vFlags == ${DETAIL_SCORCH}u) {
    o = vec4(0.0, 0.0, 0.0, 0.9 * scorchOf(vCorner, vB.r) * vShows);
    return;
  }
  if (vFlags == ${DETAIL_SMOKE}u) {
    // A ball of smoke, or a length of a rope of it: lit on the side the sun is and shaded on the other, in the sky's
    // light all round, and in shadow where its middle is. No lookup a pixel: smoke is many pixels and little detail.
    vec3 s = smokeOf(vCorner, vB.r, vGrey * ${f(255 / SMOKE_STEPS)}, vB.g);
    float a = covers(s.x);
    if (a < 0.004) discard;
    vec3 n = normalize(vBulge - normalize(vRel) * sqrt(max(0.0, 1.0 - dot(vBulge, vBulge))));
    vec2 key = keyShade(vShade);
    // Light goes a little way through smoke: its shaded side keeps a seventh of the sun, and the sky's light all of it.
    // Its colour is squared for light, which is near enough for a grey and three powers a pixel cheaper.
    float sun = clamp(0.5 + 0.5 * dot(n, fSun.xyz), 0.0, 1.0), moon = clamp(0.5 + 0.5 * dot(n, fMoon.xyz), 0.0, 1.0);
    // Smoke is grey: it takes the sky's light with most of the sky's blue left out.
    vec3 sky = skyOn(n.y);
    vec3 fire = vec3(0.0);
#ifdef FIRE_LIGHT
    // Fire under smoke lights it through, however dark it is: a share of its light whatever the smoke's colour.
    fireSees(vRel, n);
    fire = ${f(SMOKE_FIRE)} * s.z * gFire;
#endif
    o = weighed(shown(vA * vA * s.z * (fSunColor.rgb * ((0.14 + 0.86 * sun * sun) * key.x) + fMoonColor.rgb * ((0.14 + 0.86 * moon * moon) * key.y) + 1.35 * mix(vec3(dot(sky, vec3(0.2126, 0.7152, 0.0722))), sky, 0.4)) + fire, vRel), a);
    return;
  }
  if (vFlags == ${DETAIL_SHEET}u || vFlags == ${DETAIL_SPRAY}u) {
    // Water: white where it holds air, thin and tinted by the sky where it does not, brightest looking toward the sun,
    // whose light the drops scatter on the way it goes, and in the sun's shadow where its middle is.
    vec3 s = pooled(vCorner);
    // A sheet ends softly where it goes into the water; a spray fades there as any puff does.
    float a = covers(s.x) * (vFlags == ${DETAIL_SHEET}u ? clamp((vRel.y - vFloor) / (${f(SHEET_SINK)} * vHalf), 0.0, 1.0) : 1.0);
    if (a < 0.004) discard;
    vec3 d = normalize(vRel);
    vec2 key = keyShade(vShade);
    // White water sends back more of the light, as snow does; a clear film lets most of it through.
    float base = mix(${f(SCATTER_BASE)}, ${f(SCATTER_WHITE)}, clamp(2.0 * s.z - 1.0, 0.0, 1.0));
    float sun = base + ${f(SCATTER_FORWARD)} * pow(max(0.0, dot(d, fSun.xyz)), ${f(SCATTER_POWER)});
    float moon = base + ${f(SCATTER_FORWARD)} * pow(max(0.0, dot(d, fMoon.xyz)), ${f(SCATTER_POWER)});
    vec3 body = vA * vA * mix(vec3(${WATER_THIN.map(f).join(", ")}), vec3(1.0), clamp(s.z, 0.0, 1.0));
    o = weighed(shown(body * (fSunColor.rgb * (sun * key.x) + fMoonColor.rgb * (moon * key.y) + skyOn(0.4)), vRel), a);
    return;
  }
  if (vFlags == ${DETAIL_GLASS}u) {
    float line = dot(vA.rg, vec2(255.0, 65280.0));
    if (line > 0.5 && -1000.0 * vRel.y > line - 1.0) discard;
    vec3 eye = -normalize(vRel);
    float nv = dot(vNormal,eye), edge = pow(1.0-min(1.0,abs(nv)),3.0);
    float reflected = min(0.86,(nv < 0.0 ? 0.014+0.09*edge : 0.07+0.74*edge)*(1.0+0.45*fStreetLook.x));
    float band = clamp((vCorner.y-0.55)/0.4,0.0,1.0);
    float tint = (nv < 0.0 ? 0.035 : 0.095)+0.026*vGrey+0.085*band*band;
    float alpha = reflected+(1.0-reflected)*tint;
    vec3 ray = reflect(-eye,vNormal);
    vec3 mirror = streetMirror(skyFrom(ray),ray,vRel,0.12+0.06*vGrey,1.0);
    vec3 smoked = vec3(0.033,0.066,0.071)*skyLight(vec3(0.0,1.0,0.0));
    o = weighed(shown(mix(smoked,mirror,reflected/alpha),vRel),alpha*vShows);
    return;
  }
  bool rotor = (vFlags & ${DETAIL_ROTOR}u) != 0u;
  bool pool = (vFlags & ${DETAIL_POOL}u) != 0u;
  bool lamp = pool || (vFlags & ${DETAIL_LAMP}u) != 0u;
  vec4 t;
  if (lamp || rotor) {
    vec3 s = pool ? pooled(vCorner) : lamp ? lampOf(vCorner) : rotorOf(vCorner, vGrey);
    t = vec4(s.z, s.y, 0.0, s.x);
  } else {
    t = texture(uDetails, vUv);
    if (vChannels == ${CELL_RA}u) t.gb = vec2(0.0);
    if (vChannels == ${CELL_GB}u) t = vec4(t.g, 0.0, 0.0, t.b);
  }
  float a = covers(t.a) * (vFlags == ${DETAIL_SHADED_POOL}u ? poolShade(vRel, vLens, uint(vFloor + 0.5)) : 1.0);
  if (a < 0.004) discard;
  vec3 v = -normalize(vRel);
  vec3 n = facing(v);
  vec3 albedo = linear(vec3(t.r)) * mix(mix(linear(vA), linear(vB), t.g) / (rotor || vFlags == ${DETAIL_WAKE}u ? 1.0 : vGrey), vec3(1.0), t.b);
  vec3 light = (vFlags & ${DETAIL_LIT}u) != 0u ? lit(albedo, vec3(1.0, 1.0, 0.0), n, v, vec3(0.0), sunShadow(vRel, n)) : albedo / fSunColor.w;
  o = weighed(shown(light, vRel), a);
}`;

/** Twin of the street lamp's soft disc in both shader tiers. */
export function poolOf(x: number, y: number, out: Float64Array | number[]): void {
  const t = Math.min(1, Math.max(0, Math.hypot(x, y)));
  const a = 1 - t * t * (3 - 2 * t);
  out[0] = a * a;
  out[1] = 0;
  out[2] = 1;
}

/** Seeded streak of foam stretched along the flow at a stern socket. Twin of wakeOf in the detail shaders. */
export function wakeFoam(x: number, y: number, seed: number, out: Float64Array | number[]): void {
  const smooth = (a: number, b: number, v: number) => {
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
    return t*t*(3-2*t);
  };
  const phase = 6.283185 * seed;
  const spine = x - .30*Math.sin(2.8*y+phase) - .12*Math.sin(7*y-2*phase);
  const edge = 1-smooth(.48,1,Math.abs(y)), veil=1-smooth(.06,.52,Math.abs(spine));
  const lace = Math.sin(8*spine+1.9*Math.sin(4*y+phase))+.72*Math.sin(10*y+2*phase);
  const holes = smooth(-.55,.8,lace);
  const fringe=(1-smooth(.02,.18,Math.abs(spine-.34)))*smooth(-.5,.7,Math.sin(7*y-phase));
  out[0] = edge*(veil*(.12+.73*holes)+.36*fringe);
  out[1] = 0; out[2] = .90+.10*holes;
}

/** WATER_GLSL's hash of a whole number, as unsigned 32 bits. */
export function waterHash(x: number): number {
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

const smoothstep = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const fract = (v: number): number => v - Math.floor(v);

/**
 * A torn sheet of water at corner (x, y) of its card, `y` along the way it flies: a thin film, white with air at its
 * ragged rim, holed as `age` (0 to 1) goes, each hole's lip white, the holes opening into threads and the threads
 * beading into drops, until little is left. `pixel` is a pixel's step across the card in its corners' units. Alpha, 0,
 * and how white it is with air. Twin of sheetOf in the detail shaders.
 */
export function waterSheet(x: number, y: number, seed: number, age: number, out: Float64Array | number[], pixel = 0, white = 0): void {
  const s = 6.2831853 * seed;
  // Rounded and widest at its root, a little narrower up, its sides ragged and not alike.
  const low = Math.min(y, 0) ** 4;
  const w = Math.sqrt(Math.max(0, 1 - low)) * (0.88 - 0.16 * y) * (0.86 + 0.09 * Math.sin(4.7 * y + s) + 0.05 * Math.sin(11.3 * y - 2 * s));
  // It leans as it rises, each its own way.
  const across = x + 0.14 * Math.sin(2.9 * y + 1.3 * s) + 0.12 * (y + 1) * Math.sin(3 * s);
  const edge = Math.abs(across) / Math.max(w, 0.001);
  // Its head is an uneven rim, sloping one way or the other, from which a jet or two rises with a bead at its end.
  const rim = 0.3 + 0.2 * fract(seed * 5.3) + 0.3 * (fract(seed * 3.7) - 0.5) * across + 0.1 * Math.sin(3.4 * across + s) + 0.05 * Math.sin(8.9 * across - 2 * s);
  let body = (1 - smoothstep(0.72, 1, edge)) * (1 - smoothstep(rim - 0.08, rim + 0.04, y)), jets = 0;
  for (let k = 0; k < 2; k++) {
    const at = (fract(seed * (11.3 + 6.1 * k)) - 0.5) * 1.1, wide = 0.05 + 0.06 * fract(seed * (17.9 + 4.3 * k) + 0.3);
    const top = Math.min(0.94, rim + 0.05 + (0.5 - 0.25 * k) * fract(seed * (23.1 + 5.7 * k) + 0.6));
    const t = clamp01((y - rim + 0.1) / Math.max(0.05, top - rim + 0.1));
    const off = Math.abs(across - at - 0.1 * t * t * Math.sin(s + 2.3 * k));
    const jet = (1 - smoothstep(0.7, 1, off / (wide * (1.1 - 0.4 * t)))) * (1 - smoothstep(top - 0.1, top - 0.04, y)) * smoothstep(rim - 0.14, rim - 0.04, y);
    const drop = 1 - smoothstep(0.7, 1, Math.hypot(off, y - top + 0.1) / (1.4 * wide));
    jets = Math.max(jets, jet, drop);
  }
  body = Math.max(body, jets);
  const field = 0.5 + 0.25 * Math.sin(9 * across + 2.2 * Math.sin(3.1 * y + s)) + 0.25 * Math.sin(5.3 * y - 3.7 * across + 1.3 * Math.sin(7 * across - s) + 2 * s);
  const open = SHEET_TEAR[0] * age - SHEET_TEAR[1] - SHEET_TEAR[2] * white;
  const torn = smoothstep(open - 0.08, open + 0.08, field);
  const bead = 1 + (smoothstep(-0.2, 0.6, Math.sin(17 * y + 5 * field + s)) - 1) * smoothstep(0.55, 0.9, age);
  // White with air at its rim and beside each tear, a thin film of water between.
  // A sheet a few pixels across is all white water: its film and rim are finer than the eye can tell apart.
  // A thick one (`white`) is white and hides what is behind through its middle and root while young.
  // Up close the eye sees through it: less of it thick, and fine white streaks of air along the way it flies.
  const near = 1 - smoothstep(0.005, 0.04, pixel);
  const thick = white * (1 - smoothstep(0.5, 1, edge)) * (0.8 + 0.2 * smoothstep(0.7, -0.7, y)) * (1 - smoothstep(0.4, 0.95, age)) * (1 - 0.6 * near);
  const fine = smoothstep(0.55, 0.85, 0.5 + 0.3 * Math.sin(43 * across + 2.1 * Math.sin(3.7 * y + 2 * s) + 2 * s) + 0.2 * Math.sin(97 * across - 5.3 * y + s)) * smoothstep(0.3, 0.9, 0.5 + 0.5 * Math.sin(6.1 * y - 9 * across + 3 * s));
  // Its rim and its jets are white with air.
  const foam = Math.max(smoothstep(0.45, 0.85, edge), 1 - smoothstep(0, 0.2, field - open), smoothstep(0.03, 0.12, pixel), thick, 1 - smoothstep(0, 0.14, rim - y), jets, 0.85 * near * fine);
  // Darker gaps between the streaks where it is thick, near enough to tell them apart.
  const grain = 0.5 + 0.3 * Math.sin(17.3 * across + 1.7 * Math.sin(2.3 * y + s) + s) + 0.2 * Math.sin(41 * across - 2.9 * y + 3 * s);
  const flow = 1 - 0.4 * thick * (1 - smoothstep(0.03, 0.08, pixel)) * (1 - smoothstep(0.1, 0.4, grain));
  out[0] = body * torn * bead * flow * (0.4 + 0.6 * foam + (0.6 - 0.6 * foam) * thick);
  out[1] = 0;
  out[2] = 0.5 + 0.5 * foam;
}

/**
 * A spray of hard specks at corner (x, y) of its card, `cells` of them across at most, thinning to its rim and as `age`
 * goes: each a disc with an edge a pixel wide, `pixel` being a pixel's step across the card in its corners' units. Where
 * a speck is smaller than a pixel the spray is its mean, a mist. Alpha, 0, and its shade. Twin of sprayOf.
 */
export function waterSpray(x: number, y: number, seed: number, age: number, cells: number, pixel: number, out: Float64Array | number[], white = 0): void {
  if (cells < 1.5) {
    const edge = Math.hypot(x * (1.05 - 0.18 * y), y);
    const soft = Math.min(0.45, Math.max(0.08, 0.68 * pixel));
    const glint = 1 - smoothstep(0.15, 0.75, Math.abs(x - 0.32 * y + 0.18));
    out[0] = (1 - smoothstep(0.86 - soft, 0.86 + soft, edge)) * (0.4 + 0.60 * glint);
    out[1] = 0;
    out[2] = 0.73 + 0.74 * glint;
    return;
  }
  const px = Math.min(0.9999, Math.max(0, x * 0.5 + 0.5)) * cells, py = Math.min(0.9999, Math.max(0, y * 0.5 + 0.5)) * cells;
  const cx = Math.floor(px), cy = Math.floor(py);
  const h = waterHash((Math.imul(cx, 73) + Math.imul(cy, 9277) + Math.imul(Math.floor(seed * 255 + 0.5), 104729)) >>> 0);
  const h1 = (h & 255) / 255, h2 = ((h >>> 8) & 255) / 255, h3 = ((h >>> 16) & 255) / 255, h4 = (h >>> 24) / 255;
  const phase = 6.2831853 * seed;
  const spine = x + 0.19 * Math.sin(2.7 * y + phase) + 0.09 * y * Math.sin(2 * phase);
  const dense = (1 - smoothstep(0.05, 0.99, Math.hypot(1.25 * spine, y))) * (1 - smoothstep(0.86, 1, Math.abs(x))) * (1 - 0.68 * age) * (1 + 0.24 * white);
  const rad = 0.115 + 0.17 * h4;
  const dx = h2 + (h4 - h2) * 0.75 * age, dy = h3 + (h1 - h3) * 0.75 * age;
  const d = Math.hypot(px - cx - (rad + (1 - 2 * rad) * dx), py - cy - (rad + (1 - 2 * rad) * dy));
  const across = pixel * cells * 0.5;
  const soft = Math.max(0.04, 0.75 * across);
  const speck = (dense >= h1 ? 1 : 0) * (1 - smoothstep(rad - soft, rad + soft, d));
  const far = smoothstep(0.6, 1.6, across);
  // White spray (`white`) has a haze of finer drops between its specks, and is whiter far off.
  const near = Math.max(speck, SPRAY_HAZE * white * dense);
  out[0] = near + ((0.15 + SPRAY_WHITE * white) * dense - near) * far;
  out[1] = 0;
  out[2] = 0.85 + 0.25 * h2 * (1 - far);
}

/**
 * How much of the sun's light (or the moon's) water in the air sends to an eye looking along unit (dx, dy, dz): it scatters
 * most on the way the light goes, and white water (its `shade` from waterSheet or waterSpray) more all round. Twin of the lit shader's.
 */
export function waterScatter(dx: number, dy: number, dz: number, lx: number, ly: number, lz: number, shade = 0.5): number {
  const white = Math.min(1, Math.max(0, 2 * shade - 1));
  return SCATTER_BASE + (SCATTER_WHITE - SCATTER_BASE) * white + SCATTER_FORWARD * Math.max(0, dx * lx + dy * ly + dz * lz) ** SCATTER_POWER;
}

/** Whether a tier's smoke billows (`smokeOf`): where it is lit and its fire reads both octaves of the noise. */
export const smokeBillows = (tier: { readonly lit: boolean; readonly bursts: { readonly noise: number } }): boolean => tier.lit && tier.bursts.noise > 1;

/**
 * A thick puff of smoke with no picture, at corner (x, y) of its card: a soft disc whose outline is bent by its seed, so
 * no two are alike and none shows its card, mottled darker in its creases. A card `stretch` times longer than wide (past
 * one and a half) is a length of a rope of smoke instead: its middle wanders and its width swells along it, and its ends
 * thin into the next. `torn` from 0 to 1 breaks it up where it is thinnest. With `billows` an octave of the value noise
 * breaks a puff's outline into folds, as high and ultra draw it (programs.ts SMOKE_NOISE): smoke is many pixels, and
 * medium's keep to this. Twin of smokeOf in the detail shaders.
 */
export function smokeOf(x: number, y: number, seed: number, out: Float64Array | number[], stretch = 1, torn = 0, billows = false): void {
  const s = 6.2831853 * seed;
  const step = (a: number, b: number, v: number): number => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  let r: number, lump: number, puff = 1, rim = 0.82, fold = -1;
  if (stretch > 1.5) {
    const along = y * stretch;
    const off = x - 0.07 * Math.sin(1.9 * along + s) - 0.04 * Math.sin(4.3 * along + 2.3 * s);
    // Each side swells into puffs of its own, out of step with the other's, and is darker in the creases between them.
    puff = Math.abs(Math.sin(1.15 * along + 1.7 * s + (off > 0 ? 1.6 : 0)));
    r = Math.abs(off) / (0.42 + 0.3 * puff + 0.06 * Math.sin(3.7 * along - s));
    r = 0.86 * Math.max(r, (Math.abs(y) - 1) * stretch + 1);
    lump = 0.5 + 0.5 * Math.sin(2.6 * along + 2.1 * s) * Math.sin(5.3 * x - 1.3 * s);
  } else {
    r = Math.hypot(x + 0.17 * Math.sin(3.9 * y + s), y + 0.17 * Math.sin(3.3 * x + 1.7 * s));
    lump = 0.5 + 0.5 * Math.sin(5.3 * x + 2.1 * s) * Math.sin(4.7 * y - 1.3 * s);
    if (billows) {
      // Billows: the value noise breaks its outline into folds and mottles its middle.
      const k = Math.floor(seed * 255), frac = (v: number): number => v - Math.floor(v);
      const n = tiled(2.4 * x + 8 + 7 * frac(seed * 3.7), 2.4 * y + 8 + 7 * frac(seed * 9.1), 16, 16, k + 3);
      lump = 0.35 * lump + 0.65 * n;
      r += 0.3 * (0.5 - n);
      // Its folds: light on what swells out and dark in the creases between, far more than a plain puff's mottle.
      fold = step(0.3, 0.72, n);
    }
    // A puff's outline is as lumpy as its middle, and no disc.
    rim = 0.6 + 0.2 * lump;
  }
  out[0] = (1 - step(0.3 + 0.22 * lump, rim, r)) * step(1.3 * torn - 0.24, 1.3 * torn, lump + 0.3 * (1 - r));
  out[1] = 0;
  out[2] = fold < 0 ? 0.58 + 0.2 * lump + 0.22 * puff : 0.44 + 0.8 * fold;
}

/** How much of a scorch shows at corner (x, y) of its card: an uneven patch of soot, and five rays thrown out of it. Twin of scorchOf. */
export function scorchOf(x: number, y: number, seed: number): number {
  const s = 6.2831853 * seed;
  const step = (a: number, b: number, v: number): number => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const r = Math.hypot(x, y), t = Math.atan2(y, x);
  const soot = 1 - step(0.16, 0.5 + 0.12 * Math.sin(3.1 * x + s) * Math.sin(2.7 * y - s), r);
  // Five rays by the turn about its middle, unevenly spaced, each with its own reach, thinning to their points.
  const reach = 0.66 + 0.26 * Math.sin(2 * t + 3 * s);
  const rays = step(0.7 + 0.29 * Math.min(1, r / reach), 1, Math.abs(Math.sin(2.5 * t + s + 0.6 * Math.sin(t + s)))) * (1 - step(0.5 * reach, reach, r));
  return Math.max(soot, 0.7 * rays);
}

/** Twin of a wire's width in both shader tiers: `y` across it. */
export function wireOf(y: number, out: Float64Array | number[]): void {
  const t = Math.min(1, Math.max(0, (Math.abs(y) - 0.35) / 0.65));
  out[0] = 1 - t * t * (3 - 2 * t);
  out[1] = 0;
  out[2] = 1;
}

/** Twin of the analytic lamp shape in both shader tiers. */
export function lampOf(x: number, y: number, out: Float64Array | number[]): void {
  const r = Math.hypot(Math.max(0, Math.abs(x) - .28) / .72, y);
  const halo = Math.max(0, 1 - r);
  const core = Math.min(1, Math.max(0, (r - .055) / (.34 - .055)));
  const hot = Math.min(1, Math.max(0, (r - .025) / (.16 - .025)));
  out[0] = Math.max(1 - core * core * (3 - 2 * core), .82 * halo ** 3);
  out[1] = 1 - hot * hot * (3 - 2 * hot);
  out[2] = 1;
}

/** `rotorOf`'s twin. The result is alpha, tip paint share, shade; it is independent of angular phase/display FPS. */
export function rotorOf(x: number, y: number, density: number, out: Float64Array | number[]): void {
  const r = Math.hypot(x, y);
  const ease = (a: number, b: number) => { const t = Math.max(0, Math.min(1, (r - a) / (b - a))); return t * t * (3 - 2 * t); };
  out[0] = Math.min(.65, density / Math.max(r, .12)) * ease(.09, .17) * (1 - ease(.975, 1));
  out[1] = ease(.91, .94);
  out[2] = 1;
}

/** `shapeOf`'s twin: how much of a flat shape shows at corner (x, y), the share of the second colour, and the shade. */
export function shapeOf(shape: number, x: number, y: number, out: Float64Array | number[]): void {
  const r = Math.hypot(x, y);
  const clamp = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
  if (shape === 0) {
    const t = y * 0.5 + 0.5;
    const vane = t < 0.12 ? 0 : 0.88 * Math.sqrt(Math.max(0, 1 - ((t - 0.56) / 0.44) ** 2));
    const w = Math.max(vane, t < 0.3 ? 0.07 : 0);
    const edge = Math.abs(x);
    out[0] = clamp((w - edge) / 0.12 + 0.5);
    out[1] = t >= 0.84 ? 1 : 0;
    out[2] = edge < 0.05 ? 1.12 : 1 - (0.3 * edge) / Math.max(w, 0.01);
  } else if (shape === 1) {
    const lump = 0.08 * Math.sin(5 * Math.atan2(y, x) + 1.3);
    const a = clamp((0.92 + lump - r) / 0.5);
    out[0] = a * a;
    out[1] = 0;
    out[2] = 0.88 + 0.12 * y;
  } else if (shape === 2) {
    out[0] = clamp((0.9 - r) / 0.15);
    out[1] = 0;
    out[2] = 0.92 + 0.35 * Math.max(0, 1 - Math.hypot(x + 0.3, y - 0.35) * 2.5);
  }
  else if (shape === 3) { out[0] = clamp(1 - Math.abs(r - 0.78) / 0.14); out[1] = 0; out[2] = 1; }
  else {
    let a = 0;
    for (let k = 0; k < 5; k++) {
      const s = k * 1.37 + 0.4;
      a = Math.max(a, clamp((0.2 - Math.hypot(x - 0.6 * Math.cos(s * 2.3), y - 0.6 * Math.sin(s * 3.1))) / 0.06));
    }
    out[0] = a;
    out[1] = 0;
    out[2] = 0.85 + 0.15 * y;
  }
}

/** Whether a cut-out particle that shows `shows` keeps window pixel (x, y), counted from the bottom left. KEEPS's twin. */
export function detailKeeps(shows: number, x: number, y: number): boolean {
  return shows * 16 > FADE_ORDER[(y & 3) * 4 + (x & 3)]! + 0.5;
}
