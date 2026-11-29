// A body drawn into a soul ball or out of it (packet.ts drawDigit, characters.ts `digits`): cut into small cells held to
// the body, which go one by one as a front closes on the ball through it, each burning cyan just before it goes, over a
// cyan wash with faint lines on the cells' borders. Run backwards it forms a body, the cells arriving from the ball's
// side. The flat program and the textured programs that may drop fragments draw it (`digitFragment`); the rasterizer
// draws its twin (`digitAt`, `digitShown`).

/** Metres a cell is a side. */
export const DIGIT_CELL = 0.05;
/** The share of the amount over which the wash comes up on the whole body, before the front moves: the pop. */
export const DIGIT_TINT = 0.12;
/** Metres ahead of the front a cell burns before it goes, and the most a cell's own chance moves it, which makes the front ragged. */
export const DIGIT_EDGE = 0.12, DIGIT_RAGGED = 0.2;
/** The share of the sweep over which the wash gathers from the whole body to the front, and the metres ahead of it it lies in then. */
export const DIGIT_GATHER = 0.5, DIGIT_BAND = 0.3;
/** How far the wash and the grid lines take a body's colour toward theirs. */
export const DIGIT_WASH = 0.45, DIGIT_LINE = 0.6;
/** Metres from a cell's middle to its farthest point: a cell lies within this of any point in it. */
export const DIGIT_HALF = 0.5 * DIGIT_CELL * Math.sqrt(3);

/** The wash, the lines, and a burning cell's colour as it starts and as it goes: as a display shows them, and as light after exposure. */
const SHOWN = { wash: [0.1, 0.62, 0.8], line: [0.45, 0.95, 1], low: [0.15, 0.8, 1], hot: [0.85, 1, 1] } as const;
// The hot cell's light passes bloom's threshold (post.ts BLOOM_FROM) a little on the tiers that bloom.
const LIGHT = { wash: [0.006, 0.35, 0.61], line: [0.17, 0.89, 1], low: [0.015, 0.61, 1], hot: [0.9, 2.6, 3] } as const;

const f = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));
const v3 = (c: readonly number[]): string => `vec3(${c.map(f).join(", ")})`;

/** How the front's sweep eases out: fast through the far side, so a body breaks early, slower into the mass nearest the ball. */
export const DIGIT_EASE = 1.8;
/** The share of the sweep the front takes to come in from `outer` to `far` (digitFront). */
export const DIGIT_CLOSE_IN = 0.05;

/**
 * The front's distance from the ball, in metres, `amount` of the way through a body whose cells' middles lie `near` to
 * `far` from it, and none past `outer`: past every cell until the wash has come up, then closing on the ball, quickly
 * from `outer` to `far` and fast at first after, past none at 1.
 */
export function digitFront(amount: number, near: number, far: number, outer = far): number {
  const sweep = clamp((amount - DIGIT_TINT) / (1 - DIGIT_TINT), 0, 1), edge = DIGIT_RAGGED + DIGIT_EDGE;
  if (outer > far && sweep < DIGIT_CLOSE_IN) return mix(outer + edge, far + edge, sweep / DIGIT_CLOSE_IN);
  const s = outer > far ? (sweep - DIGIT_CLOSE_IN) / (1 - DIGIT_CLOSE_IN) : sweep;
  return mix(far + edge, near, 1 - (1 - s) ** DIGIT_EASE);
}

/** A cell's chance, 0 to 1, from its whole-number place (a hash with no sine, so the card and the twin agree). */
export function digitSeed(x: number, y: number, z: number): number {
  x = fract(x * 0.1031);
  y = fract(y * 0.1031);
  z = fract(z * 0.1031);
  const d = x * (z + 31.32) + y * (y + 31.32) + z * (x + 31.32);
  return fract((x + y + 2 * d) * (z + d));
}

/**
 * How a digitizing body shows at (x, y, z), metres from its middle, with the ball at (bx, by, bz) from its middle, the
 * front `front` metres from the ball (`digitFront`), `amount` of the way gone, and (wx, wy, wz) the metres the place
 * moves to the next pixel along each axis (GLSL fwidth). Writes to `out` how its cell burns, the wash and the grid
 * line, each 0 to 1, and returns the burn: -1 where its cell has gone, as every cell has at 1.
 */
export function digitAt(x: number, y: number, z: number, bx: number, by: number, bz: number, front: number, amount: number, wx: number, wy: number, wz: number, out: Float64Array | number[]): number {
  const cx = Math.floor(x / DIGIT_CELL), cy = Math.floor(y / DIGIT_CELL), cz = Math.floor(z / DIGIT_CELL);
  const dx = (cx + 0.5) * DIGIT_CELL - bx, dy = (cy + 0.5) * DIGIT_CELL - by, dz = (cz + 0.5) * DIGIT_CELL - bz;
  const seed = digitSeed(cx, cy, cz);
  const ahead = front - Math.sqrt(dx * dx + dy * dy + dz * dz) - DIGIT_RAGGED * seed;
  if (ahead <= 0 || amount >= 1) {
    out[0] = -1;
    out[1] = out[2] = 0;
    return -1;
  }
  const burn = (1 - smoothstep(0, DIGIT_EDGE, ahead)) * (0.7 + 0.3 * fract(seed * 7));
  const sweep = clamp((amount - DIGIT_TINT) / (1 - DIGIT_TINT), 0, 1);
  const wash = smoothstep(0, DIGIT_TINT, amount) * mix(1, Math.exp(-(ahead * ahead) / (DIGIT_BAND * DIGIT_BAND)), smoothstep(0, DIGIT_GATHER, sweep));
  const ux = fract(x / DIGIT_CELL), uy = fract(y / DIGIT_CELL), uz = fract(z / DIGIT_CELL);
  const lx = (Math.min(ux, 1 - ux) * DIGIT_CELL) / Math.max(wx, 1e-5), ly = (Math.min(uy, 1 - uy) * DIGIT_CELL) / Math.max(wy, 1e-5), lz = (Math.min(uz, 1 - uz) * DIGIT_CELL) / Math.max(wz, 1e-5);
  const line = (1 - smoothstep(0, 1, Math.min(Math.min(lx, ly), lz))) * (1 - smoothstep(0.2 * DIGIT_CELL, 0.5 * DIGIT_CELL, Math.sqrt(wx * wx + wy * wy + wz * wz)));
  out[0] = burn;
  out[1] = wash;
  out[2] = line * wash;
  return burn;
}

/** Channel `channel` of a display colour `value`, 0 to 1, under `look` as `digitAt` gives it, as a display shows it. */
export function digitShown(look: ArrayLike<number>, value: number, channel: number): number {
  const c = mix(mix(value, SHOWN.wash[channel]!, DIGIT_WASH * look[1]!), SHOWN.line[channel]!, DIGIT_LINE * look[2]!);
  return mix(c, mix(SHOWN.low[channel]!, SHOWN.hot[channel]!, look[0]!), Math.min(1, 2 * look[0]!));
}

/**
 * The GLSL: `uDigit` the body's middle from the eye and the amount gone, 0 for a draw that is not digitizing, and
 * `uDigitBall` the ball's place from the body's middle and the front's distance from the ball (packet.ts drawDigit,
 * drawDigitBall).
 */
export const DIGIT_GLSL = `uniform vec4 uDigit, uDigitBall;
float digitSeed(float x, float y, float z) {
  x = fract(x * 0.1031);
  y = fract(y * 0.1031);
  z = fract(z * 0.1031);
  float d = x * (z + 31.32) + y * (y + 31.32) + z * (x + 31.32);
  return fract((x + y + 2.0 * d) * (z + d));
}
vec3 digitAt(float x, float y, float z, float bx, float by, float bz, float front, float amount, float wx, float wy, float wz) {
  float cx = floor(x / ${f(DIGIT_CELL)}), cy = floor(y / ${f(DIGIT_CELL)}), cz = floor(z / ${f(DIGIT_CELL)});
  float dx = (cx + 0.5) * ${f(DIGIT_CELL)} - bx, dy = (cy + 0.5) * ${f(DIGIT_CELL)} - by, dz = (cz + 0.5) * ${f(DIGIT_CELL)} - bz;
  float seed = digitSeed(cx, cy, cz);
  float ahead = front - sqrt(dx * dx + dy * dy + dz * dz) - ${f(DIGIT_RAGGED)} * seed;
  if (ahead <= 0.0 || amount >= 1.0) return vec3(-1.0, 0.0, 0.0);
  float burn = (1.0 - smoothstep(0.0, ${f(DIGIT_EDGE)}, ahead)) * (0.7 + 0.3 * fract(seed * 7.0));
  float sweep = clamp((amount - ${f(DIGIT_TINT)}) / ${f(1 - DIGIT_TINT)}, 0.0, 1.0);
  float wash = smoothstep(0.0, ${f(DIGIT_TINT)}, amount) * mix(1.0, exp(-(ahead * ahead) / ${f(DIGIT_BAND * DIGIT_BAND)}), smoothstep(0.0, ${f(DIGIT_GATHER)}, sweep));
  float ux = fract(x / ${f(DIGIT_CELL)}), uy = fract(y / ${f(DIGIT_CELL)}), uz = fract(z / ${f(DIGIT_CELL)});
  float lx = (min(ux, 1.0 - ux) * ${f(DIGIT_CELL)}) / max(wx, 1e-5), ly = (min(uy, 1.0 - uy) * ${f(DIGIT_CELL)}) / max(wy, 1e-5), lz = (min(uz, 1.0 - uz) * ${f(DIGIT_CELL)}) / max(wz, 1e-5);
  float line = (1.0 - smoothstep(0.0, 1.0, min(min(lx, ly), lz))) * (1.0 - smoothstep(${f(0.2 * DIGIT_CELL)}, ${f(0.5 * DIGIT_CELL)}, sqrt(wx * wx + wy * wy + wz * wz)));
  return vec3(burn, wash, line * wash);
}
vec3 digitShown(vec3 c, vec3 look) {
#ifdef LIGHT_TARGET
  vec3 wash = ${v3(LIGHT.wash)}, line = ${v3(LIGHT.line)}, low = ${v3(LIGHT.low)}, hot = ${v3(LIGHT.hot)};
#else
  vec3 wash = ${v3(SHOWN.wash)}, line = ${v3(SHOWN.line)}, low = ${v3(SHOWN.low)}, hot = ${v3(SHOWN.hot)};
#endif
  c = mix(mix(c, wash, ${f(DIGIT_WASH)} * look.y), line, ${f(DIGIT_LINE)} * look.z);
  return mix(c, mix(low, hot, look.x), min(1.0, 2.0 * look.x));
}
`;

/**
 * A fragment text that draws a body digitizing where its draw says so: after all else, as a display shows it, so it is
 * the same by day and by night. Its text must name the eye's place `vRel` and write `o`.
 */
export function digitFragment(text: string): string {
  const head = text.replace("void main() {", `${DIGIT_GLSL}void main() {\n  vec3 digitWide = uDigit.w > 0.0 ? fwidth(vRel) : vec3(0.0);`);
  const end = head.lastIndexOf("}");
  return head.slice(0, end) + `  if (uDigit.w > 0.0) {
    vec3 digitBy = vRel - uDigit.xyz;
    vec3 digit = digitAt(digitBy.x, digitBy.y, digitBy.z, uDigitBall.x, uDigitBall.y, uDigitBall.z, uDigitBall.w, uDigit.w, digitWide.x, digitWide.y, digitWide.z);
    if (digit.x < 0.0) discard;
    o.rgb = digitShown(o.rgb, digit);
  }
` + head.slice(end);
}

function fract(v: number): number {
  return v - Math.floor(v);
}

function clamp(v: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, v));
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(a: number, b: number, v: number): number {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
