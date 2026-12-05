// The water a view ray crosses where dry shells (FIELD_DRY, shared/sim/fields.ts) hold the sea out: the metres of the
// way from the eye to a point that lie in water, as GLSL for what shows light (surface.ts `shown`), the dome, the sea
// and the shell, and as its twin for the rasterizer. The frame's dry section (packet.ts DRY_AT) holds the water's level
// and the shells nearest the eye. Fog by those metres is the fog under water: the water's colour, whole at
// UNDERWATER_VIEW, by the square of the share, as `shown` fogs under water with no shell.
//
// The water is one level, the one at the eye. Seen from over it, a ray meets water only through a hole a shell cuts in
// it: where the ray crosses the level outside every shell, the sea's own surface is drawn there and stands for the water
// under it, as with no shell. Seen from under it, the ray is in water but inside a shell, past the level as well (the
// surface seen from below veils what is over it), unless it crosses the level inside a shell.

import { DRY_AT, DRY_MOST } from "./packet.ts";
import { UNDERWATER_VIEW } from "./shading.ts";

/** A span no ray reaches, which a shell the ray misses takes; the dome's rays end at DRY_SKY. */
const MISS = 1e9;
export const DRY_SKY = 1e8;
/** A way this level is taken never to cross the water's level. */
const LEVEL = 1e-6;

/** The section's lanes: the level, the count, the eye within, a shell across the level; the colours; the shells. */
export const DRY_LEVEL = DRY_AT, DRY_COUNT = DRY_AT + 1, DRY_INSIDE = DRY_AT + 2, DRY_BREAKS = DRY_AT + 3;
export const DRY_LIGHT = DRY_AT + 4, DRY_SHOWN = DRY_AT + 8, DRY_SHELLS = DRY_AT + 12;

type Numbers = ArrayLike<number>;
const spans = new Float64Array(DRY_MOST * 2);

/** Whether the frame holds a dry shell, so what is shown is fogged by the water along its ray. */
export const dryHeld = (frame: Numbers): boolean => frame[DRY_COUNT]! > 0.5;

/** The metres of the eye's ray along the unit way (dx, dy, dz), to `end` metres, that lie in water. */
export function waterAlong(frame: Numbers, dx: number, dy: number, dz: number, end: number): number {
  const h = frame[DRY_LEVEL]!, n = frame[DRY_COUNT]!;
  const ts = Math.abs(dy) > LEVEL ? h / dy : -1;
  const crosses = ts > 0 && ts < end;
  let hole = false;
  for (let k = 0; k < DRY_MOST; k++) {
    let a = MISS, b = MISS;
    if (k < 2 || n > 2.5) {
      const o = DRY_SHELLS + 4 * k, cx = frame[o]!, cy = frame[o + 1]!, cz = frame[o + 2]!, r = frame[o + 3]!;
      const along = cx * dx + cy * dy + cz * dz, disc = along * along - (cx * cx + cy * cy + cz * cz) + r * r;
      if (disc > 0) {
        const root = Math.sqrt(disc);
        a = along - root;
        b = along + root;
      }
    }
    // Kept in order by where each begins.
    let j = k;
    for (; j > 0 && spans[2 * j - 2]! > a; j--) {
      spans[2 * j] = spans[2 * j - 2]!;
      spans[2 * j + 1] = spans[2 * j - 1]!;
    }
    spans[2 * j] = a;
    spans[2 * j + 1] = b;
    if (crosses && a < ts && ts < b) hole = true;
  }
  let from = 0, to = end;
  if (h > 0) to = hole ? ts : end;
  else if (hole) from = ts;
  else return 0;
  let reach = from, held = 0;
  for (let k = 0; k < DRY_MOST; k++) {
    const a = spans[2 * k]!, b = spans[2 * k + 1]!;
    held += Math.max(Math.min(b, to) - Math.max(a, reach), 0);
    reach = Math.max(reach, b);
  }
  return to - from - held;
}

/** How much of what is `rx`, `ry`, `rz` from the eye the water veils, 0 to 1. */
export function dryFog(frame: Numbers, rx: number, ry: number, rz: number): number {
  const d = Math.hypot(rx, ry, rz);
  const s = Math.min(Math.max(waterAlong(frame, rx / Math.max(d, 1e-6), ry / Math.max(d, 1e-6), rz / Math.max(d, 1e-6), d) / UNDERWATER_VIEW, 0), 1);
  return s * s;
}

/** The same for the dome's way (dx, dy, dz), a unit, which ends nowhere. */
export function drySkyFog(frame: Numbers, dx: number, dy: number, dz: number): number {
  const s = Math.min(Math.max(waterAlong(frame, dx, dy, dz, DRY_SKY) / UNDERWATER_VIEW, 0), 1);
  return s * s;
}

/** Whether the point `rx`, `ry`, `rz` from the eye is inside a shell the frame holds. */
export function dryHolds(frame: Numbers, rx: number, ry: number, rz: number): boolean {
  const n = frame[DRY_COUNT]!;
  for (let k = 0; k < DRY_MOST && k < n; k++) {
    const o = DRY_SHELLS + 4 * k, x = rx - frame[o]!, y = ry - frame[o + 1]!, z = rz - frame[o + 2]!, r = frame[o + 3]!;
    if (x * x + y * y + z * z < r * r) return true;
  }
  return false;
}

const g = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));
const lane = (k: number): string => `fDry[${3 + k}]`;

/**
 * The twins as GLSL, after the frame block: `waterAlong`, `dryFog`, `drySkyFog`, `dryHolds`, and `dryShown`, the
 * water's colour as `shown` gives light, after exposure where LIGHT_TARGET is defined, else as a display shows it.
 */
export const DRY_GLSL = `vec2 drySpan(vec4 s, vec3 d) {
  float along = dot(s.xyz, d), disc = along * along - dot(s.xyz, s.xyz) + s.w * s.w;
  if (disc <= 0.0) return vec2(${g(MISS)});
  float root = sqrt(disc);
  return vec2(along - root, along + root);
}
void dryOrder(inout vec2 a, inout vec2 b) {
  vec2 first = a.x <= b.x ? a : b;
  b = a.x <= b.x ? b : a;
  a = first;
}
float dryCover(vec2 s, inout float reach, float to) {
  float c = max(min(s.y, to) - max(s.x, reach), 0.0);
  reach = max(reach, s.y);
  return c;
}
bool dryAcross(vec2 s, float ts) {
  return s.x < ts && ts < s.y;
}
float waterAlong(vec3 d, float end) {
  float h = fDry[0].x, ts = abs(d.y) > ${g(LEVEL)} ? h / d.y : -1.0;
  vec2 a = drySpan(${lane(0)}, d), b = drySpan(${lane(1)}, d), c = vec2(${g(MISS)}), e = vec2(${g(MISS)});
  if (fDry[0].y > 2.5) {
    c = drySpan(${lane(2)}, d);
    e = drySpan(${lane(3)}, d);
  }
  bool hole = ts > 0.0 && ts < end && (dryAcross(a, ts) || dryAcross(b, ts) || dryAcross(c, ts) || dryAcross(e, ts));
  float from = 0.0, to = end;
  if (h > 0.0) to = hole ? ts : end;
  else if (hole) from = ts;
  else return 0.0;
  dryOrder(a, b);
  dryOrder(c, e);
  dryOrder(a, c);
  dryOrder(b, e);
  dryOrder(b, c);
  float reach = from;
  float held = dryCover(a, reach, to);
  held += dryCover(b, reach, to);
  held += dryCover(c, reach, to);
  held += dryCover(e, reach, to);
  return to - from - held;
}
float dryFog(vec3 rel) {
  float d = max(length(rel), 1e-6);
  float s = clamp(waterAlong(rel / d, d) / ${g(UNDERWATER_VIEW)}, 0.0, 1.0);
  return s * s;
}
float drySkyFog(vec3 d) {
  float s = clamp(waterAlong(d, ${g(DRY_SKY)}) / ${g(UNDERWATER_VIEW)}, 0.0, 1.0);
  return s * s;
}
bool dryIn(vec4 s, vec3 p) {
  vec3 q = p - s.xyz;
  return dot(q, q) < s.w * s.w;
}
bool dryHolds(vec3 p) {
  return dryIn(${lane(0)}, p) || dryIn(${lane(1)}, p) || fDry[0].y > 2.5 && (dryIn(${lane(2)}, p) || dryIn(${lane(3)}, p));
}
vec3 dryShown() {
#ifdef LIGHT_TARGET
  return fDry[1].rgb;
#else
  return fDry[2].rgb;
#endif
}
`;
