// The face of a cut tree: its end grain and the cut's light, as GLSL for the lit program (fell-late.ts) and as twins
// the rasterizer draws by. Fetched with the late text.

import { EATEN_LOW, EATEN_UNITS } from "./fell-cut.ts";

/**
 * End grain as the eye sees it, from the look of the trees' picture of cut wood (core:trees/stump_cuts): sapwood, and
 * heartwood out to HEART of its trunk's box's half width from the trunk's line; a palm's ground and its bundles,
 * thickest RIM metres out.
 */
const SAP = [0.89, 0.8, 0.59], HEARTWOOD = [0.73, 0.54, 0.36], PALM = [0.8, 0.69, 0.5], BUNDLE = [0.36, 0.25, 0.15], RIM = 0.25;
export const HEART = 0.45;
/** Rings a metre, as radians, and a palm's bundles a metre. */
const RINGS = 420, BUNDLES = 90;
/** The cut's light at full heat, as shown: the sword arcs' pale blue and white (sword-arcs.ts ICE, WHITE), the metres its band on the bark fades over, and its share over the face. */
const COLD = [0.4, 0.81, 1], WHITE = [0.86, 0.96, 1], HEAT_LIGHT = 2.2, HEAT_BAND = 0.03, HEAT_FACE = 0.45;
/** A top being eaten: the metres its front's light fades over behind the plane, its tail's share and metres, the metres past the cut its face lights over, and the ash it darkens to, by the tail. */
const EATEN_BAND = 0.16, EATEN_TAIL = 0.2, EATEN_LONG = 1.1, EATEN_FACE = 0.15, ASH = [0.1, 0.16, 0.28], ASH_SHARE = 0.55;
/** The face's occlusion, roughness and metalness. */
export const FACE_MRO = [1, 0.85, 0] as const;
/**
 * Seen from low, the face is as deep as the plane no farther from the trunk's line than this share of the way to the
 * wood that draws it (fell-late.ts); from steep, where that wood is under the eye's ray, across all its core. Low and
 * steep are how far the ray is from lying in the plane, 0 to 1.
 */
export const FELL_IN = 0.95, FELL_LOW = 0.5, FELL_STEEP = 0.8;

export const v3 = (c: readonly number[]): string => `vec3(${c.map((x) => x.toFixed(3)).join(", ")})`;
const fract = (x: number): number => x - Math.floor(x);
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * End grain (qx, qy) metres from the trunk's line across the cut, its heartwood `heart` metres out, a pixel `pixel`
 * metres across there: into `out` as light. FELL_GRAIN's twin.
 */
export function fellGrain(out: Float64Array | number[], qx: number, qy: number, heart: number, palm: boolean, pixel: number): void {
  const r = Math.hypot(qx, qy);
  for (let c = 0; c < 3; c++) {
    let shade: number;
    if (palm) {
      const gx = qx * BUNDLES, gy = qy * BUNDLES, h = fract(Math.sin(Math.floor(gx) * 127.1 + Math.floor(gy) * 311.7) * 43758.5453);
      const d = Math.hypot(fract(gx) - 0.5 - 0.3 * (h - 0.5), fract(gy) - 0.5 - 0.3 * (fract(h * 57) - 0.5));
      const m = (1 - smooth(0.14, 0.32, d)) * (h >= 0.75 - 0.5 * Math.min(r / RIM, 1) ? 1 : 0) * Math.min(1, Math.max(0, 1.5 - pixel * BUNDLES));
      shade = PALM[c]! + (BUNDLE[c]! - PALM[c]!) * m;
    } else {
      const a = Math.atan2(qy, qx), sway = (0.012 * Math.sin(a * 3 + r * 7) + 0.006 * Math.sin(a * 7 - r * 13)) * Math.min(1, r * 8);
      const sap = smooth(0.85, 1.15, (r + sway * 3) / heart);
      shade = (HEARTWOOD[c]! + (SAP[c]! - HEARTWOOD[c]!) * sap) * (0.94 + 0.06 * Math.sin((r + sway) * RINGS) * Math.min(1, Math.max(0, 1 - pixel * RINGS * 0.3)));
    }
    out[c] = shade ** 2.2;
  }
}

/** What a top being eaten holds in its heat's place (fell-cut.ts EATEN_UNITS): its heat, 0 to 1, and the metres `rise` its plane is over the cut's in the mesh's own space. */
export function fellEaten(heat: number, rise: number): number {
  return Math.round((Math.max(EATEN_LOW, rise) - EATEN_LOW) * EATEN_UNITS) + Math.min(Math.max(heat, 0), 0.99);
}
export const eatenRise = (held: number): number => Math.floor(held) / EATEN_UNITS + EATEN_LOW;
export const eatenHeat = (held: number): number => held - Math.floor(held);

/**
 * The cut's light on a fragment `above` metres from the plane and `inside` the column, or on the face, at `heat`: into
 * `out` as shown, to divide by the exposure. `gap` is given for a top being eaten: the metres its plane is over the
 * cut's. FELL_HEAT's twin.
 */
export function fellHeat(out: Float64Array | number[], heat: number, above: number, inside: number, face: boolean, gap = Number.NaN): void {
  // A limb the plane meets outside the column is not cut there. A top being eaten burns wherever its plane is.
  let band = face ? HEAT_FACE : inside < 0 ? 0 : Math.exp(-Math.abs(above) / HEAT_BAND);
  if (gap === gap) band = face ? Math.min(1, Math.max(0, gap / EATEN_FACE)) : Math.min(1, Math.exp(-above / EATEN_BAND) + EATEN_TAIL * Math.exp(-above / EATEN_LONG));
  for (let c = 0; c < 3; c++) out[c] = (COLD[c]! + (WHITE[c]! - COLD[c]!) * band) * heat * band * HEAT_LIGHT;
}

/** Darkens `albedo`, as light, toward ash on a top being eaten at `heat`, `above` metres over its plane. FELL_ASH's twin. */
export function fellAsh(albedo: Float64Array | number[], heat: number, above: number): void {
  const share = ASH_SHARE * heat * Math.exp(-above / EATEN_LONG);
  for (let c = 0; c < 3; c++) albedo[c] = albedo[c]! + (ASH[c]! ** 2.2 - albedo[c]!) * share;
}

export const FELL_GRAIN = `vec3 fellGrain(vec2 q, float heart, bool palm, float pixel) {
  float r = length(q);
  vec3 c;
  if (palm) {
    vec2 g = q * ${BUNDLES}.0, k = floor(g);
    float h = fract(sin(dot(k, vec2(127.1, 311.7))) * 43758.5453);
    float d = length(fract(g) - 0.5 - 0.3 * (vec2(h, fract(h * 57.0)) - 0.5));
    c = mix(${v3(PALM)}, ${v3(BUNDLE)}, (1.0 - smoothstep(0.14, 0.32, d)) * step(0.75 - 0.5 * min(r / ${RIM}, 1.0), h) * clamp(1.5 - pixel * ${BUNDLES}.0, 0.0, 1.0));
  } else {
    float a = atan(q.y, q.x), sway = (0.012 * sin(a * 3.0 + r * 7.0) + 0.006 * sin(a * 7.0 - r * 13.0)) * min(1.0, r * 8.0);
    c = mix(${v3(HEARTWOOD)}, ${v3(SAP)}, smoothstep(0.85, 1.15, (r + sway * 3.0) / heart)) * (0.94 + 0.06 * sin((r + sway) * ${RINGS}.0) * clamp(1.0 - pixel * ${RINGS * 0.3}.0, 0.0, 1.0));
  }
  return pow(c, vec3(2.2));
}
`;

/** Added to a surface's own light: the band on the bark by the plane, and the face. A top being eaten burns on all it keeps behind its plane, and on its face once the plane is past the cut. */
export const FELL_HEAT = `  if (uFellPlane.w > 0.0 && fellMode > 0.5) {
    float heat = uFellPlane.w, band = fellFace ? ${HEAT_FACE} : exp(-abs(vFell.x) / ${HEAT_BAND}) * step(0.0, vFell.y);
    if (fellMode > 3.5) {
      heat = fract(heat);
      band = fellFace ? clamp(vFell.w / ${EATEN_FACE}, 0.0, 1.0) : min(1.0, exp(-vFell.x / ${EATEN_BAND}) + ${EATEN_TAIL} * exp(-vFell.x / ${EATEN_LONG}));
    }
    glowLight += mix(${v3(COLD)}, ${v3(WHITE)}, band) * (heat * band * ${HEAT_LIGHT} / max(fSunColor.w, 1e-6));
  }
`;

/** After a surface's colour is taken: what a top being eaten still keeps near its plane darkens to a cold ash. */
export const FELL_ASH = `  if (fellMode > 3.5) albedo = mix(albedo, ${v3(ASH.map((c) => c ** 2.2))}, ${ASH_SHARE} * fract(uFellPlane.w) * exp(-vFell.x / ${EATEN_LONG}));
`;
