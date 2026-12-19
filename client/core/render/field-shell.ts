// A field's shell as the field program draws it (packet.ts DRAW_FIELD, passes/fields.ts): instances of `core:field_shell`,
// a ball of radius 1 (tools/pack/field.ts), each instance a field. Its twenty bytes say where the field is, how large,
// whether the eye is within, whether its body passes it, whether it holds the water out, and how it shows. The vertex text sizes the ball and, for an eye
// within, turns it through its centre, so that the faces toward the eye are always the ones culled for: one layer.
//
// The fragment text gives light already weighed by how much of it shows, and how much of what is behind it it hides: a
// fresnel rim, a net of Tek light and a sweep that runs up the shell, ripples where it was struck (fFields), a blink when
// its pool is nearly spent, and the Tek phase wall's dissolve (tek-phase.ts) as it rises and falls. A dry shell's face
// under the water's level is the water's wall, tinted to its colour, with a bright line where it meets the surface; low
// poly draws that wall opaque. Under water, or where a dry shell is held, it fades by the water the ray crosses
// (dry-path.ts). Written twice: GLSL
// for the card, the same arithmetic in TypeScript for the software renderer (tools/snap/field.ts).

import { INSTANCE_BYTES } from "../../../shared/pack/pack.ts";
import { DRY_GLSL, DRY_LEVEL, DRY_LIGHT, DRY_SHOWN } from "./dry-path.ts";
import { FIELDS_AT, FRAME_BLOCK } from "./packet.ts";
import { tekPhaseFront } from "./tek-phase.ts";

/** A radius is told in 24 bits, these to a metre, up to 4,096 m: the high 16 where a yaw is read, the low 8 in the last byte. */
export const RADIUS_STEPS = 4096;
/**
 * The flags of an instance's first region byte: the eye is within, the eye's body passes it, it is drawn whole (else its
 * rim), it holds the water out (FIELD_DRY).
 */
export const SHELL_INSIDE = 1;
export const SHELL_FRIENDLY = 2;
export const SHELL_WHOLE = 4;
export const SHELL_DRY = 8;
/** How a shell shows (Fields.look): Tek's, the orb's faint rim, the orb's whole shell. */
export const LOOK_TEK = 0;
export const LOOK_RIM = 1;
export const LOOK_SHELL = 2;
export const LOOK_CANOPY = 3;

// A canopy takes its transform directly from the armor's skin matrix. Each angle gets sixteen bits.
export function putCanopy(bytes: Uint8Array, i: number, m: Float32Array, at: number): void {
  const yaw = Math.atan2(m[at+2]!, m[at+10]!) / (2*Math.PI);
  const pitch = Math.asin(Math.max(-1, Math.min(1, m[at+6]!)));
  const roll = Math.atan2(m[at+4]!, m[at+5]!);
  const angle = (a: number) => 32768 + Math.round(10000*a);
  const tilt = angle(pitch);
  putShell(bytes, i, m[at+3]!, m[at+7]!, m[at+11]!, 0, SHELL_WHOLE, tilt >> 8, LOOK_CANOPY, 1, 0);
  const view = new DataView(bytes.buffer, bytes.byteOffset + i * INSTANCE_BYTES, INSTANCE_BYTES);
  view.setUint16(12, Math.round((yaw - Math.floor(yaw))*65535), true);
  view.setUint8(17, tilt & 255);
  view.setUint16(18, angle(roll), true);
}
/** Seconds the rise or the fall takes, as long as a Tek phase wall's opening. */
export const PHASE_SECONDS = 0.69;

/** The light of a shell the eye's body passes, and of one it does not: its body, then its crests. After exposure. */
export const FRIEND = [0.02, 0.46, 0.6] as const;
export const FRIEND_CREST = [0.5, 0.88, 0.96] as const;
export const FOE = [0.42, 0.05, 0.36] as const;
export const FOE_CREST = [0.95, 0.5, 0.82] as const;
/** Within a shell: the even light of its body, its net's light and how much of the world it hides at the least. */
export const INSIDE_TINT = 0.22;
export const INSIDE_LINES = 1.1;
export const INSIDE_VEIL = 0.05;
/**
 * A dry shell's face under the water's level: how far its light goes to the water's (brightened by WALL_LIGHT), and how
 * much it hides at the least. Where it meets the surface, a line WATERLINE metres wide of WATERLINE_LIGHT, after
 * exposure, which hides WATERLINE_VEIL.
 */
export const WALL = 0.45;
const WALL_LIGHT = 2.5;
const WALL_VEIL = 0.3;
const WATERLINE = 0.12;
const WATERLINE_LIGHT = [0.9, 1.1, 1.2] as const;
const WATERLINE_VEIL = 0.55;
/** The net's planes are this far apart, and its lines this wide, in metres. */
const NET = 3.2;
const NET_LINE = 0.08;
/** The net's four planes' ways: a tetrahedron's, so it has no pole and no seam. */
const WAYS = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map((w) => w.map((c) => c / Math.sqrt(3)));

/** A strike's lane holds its strength, a whole number, times this plus its age in seconds, which stays under it. */
export const STRIKE_STEP = 8;
/** How long a strike of `strength` shows, in seconds, and how fast its ring runs, in metres a second. */
export const strikeLife = (strength: number): number => 0.6 + 0.3 * strength;
const strikeSpeed = (strength: number): number => 5 + 3 * strength;

/** Writes instance `i` of `bytes`: a shell of `radius` at (x, y, z) from the eye, its flags, strike set (0 none, 1 or 2), look, blink and phase. */
export function putShell(bytes: Uint8Array, i: number, x: number, y: number, z: number, radius: number, flags: number, strikes: number, look: number, blink: number, phase: number): void {
  const at = i * INSTANCE_BYTES;
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, INSTANCE_BYTES);
  view.setFloat32(0, x, true);
  view.setFloat32(4, y, true);
  view.setFloat32(8, z, true);
  const steps = Math.min(0xffffff, Math.max(0, Math.round(radius * RADIUS_STEPS)));
  view.setUint16(12, steps >>> 8, true);
  bytes[at + 14] = flags;
  bytes[at + 15] = strikes;
  bytes[at + 16] = look;
  bytes[at + 17] = Math.round(Math.min(1, Math.max(0, blink)) * 255);
  bytes[at + 18] = Math.round(Math.min(1, Math.max(0, phase)) * 255);
  bytes[at + 19] = steps & 255;
}

/** What an instance says, as the vertex text reads it. */
export interface ShellInstance {
  x: number;
  y: number;
  z: number;
  radius: number;
  flags: number;
  strikes: number;
  look: number;
  blink: number;
  phase: number;
  yaw?: number;
  pitch?: number;
  roll?: number;
}

export function readShell(bytes: Uint8Array, i: number, out: ShellInstance): ShellInstance {
  const at = i * INSTANCE_BYTES;
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, INSTANCE_BYTES);
  out.x = view.getFloat32(0, true);
  out.y = view.getFloat32(4, true);
  out.z = view.getFloat32(8, true);
  out.radius = (view.getUint16(12, true) * 256 + bytes[at + 19]!) / RADIUS_STEPS;
  out.flags = bytes[at + 14]!;
  out.strikes = bytes[at + 15]!;
  out.look = bytes[at + 16]!;
  out.blink = bytes[at + 17]! / 255;
  out.phase = bytes[at + 18]! / 255;
  if (out.look === LOOK_CANOPY) {
    out.yaw = view.getUint16(12, true) * (2*Math.PI/65535);
    out.pitch = (256*out.strikes + bytes[at + 17]! - 32768)/10000;
    out.roll = (view.getUint16(18, true) - 32768)/10000;
    out.blink = 1;
    out.strikes = out.phase = 0;
    out.radius = 1;
  }
  return out;
}

/**
 * The vertex text's twin: where the ball's vertex at (ux, uy, uz) is drawn for instance `s`, from the eye, and its way
 * from the centre, into `out`. A canopy carries its pane coordinates and local height in place of the direction.
 */
export function shellPoint(out: number[] | Float64Array, ux: number, uy: number, uz: number, s: ShellInstance, corner = 0): void {
  if (s.look === LOOK_CANOPY) {
    const a = s.yaw!, b = s.pitch!, c = s.roll!;
    const x = ux*Math.cos(c) - uy*Math.sin(c), y = ux*Math.sin(c) + uy*Math.cos(c);
    const z = uz*Math.cos(b) - y*Math.sin(b);
    out[0] = s.x + x*Math.cos(a) + z*Math.sin(a);
    out[1] = s.y + y*Math.cos(b) + uz*Math.sin(b);
    out[2] = s.z + z*Math.cos(a) - x*Math.sin(a);
    out[3] = corner === 4 ? .5 : corner & 1;
    out[4] = corner === 4 ? .5 : (corner >> 1) & 1;
    out[5] = corner >= 8 ? -uy : uy;
    return;
  }
  const l = Math.hypot(ux, uy, uz) || 1, k = ((s.flags & SHELL_INSIDE) !== 0 ? -1 : 1) / l;
  out[3] = ux * k;
  out[4] = uy * k;
  out[5] = uz * k;
  out[0] = s.x + s.radius * out[3]!;
  out[1] = s.y + s.radius * out[4]!;
  out[2] = s.z + s.radius * out[5]!;
}

const clamp = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
/** A line `w` wide at its middle `d` metres off, widened to the pixel and dimmed for it. */
const band = (d: number, w: number, px: number): number => (Math.max(0, 1 - d / (w + px)) * w) / (w + px);
const fract = (v: number): number => v - Math.floor(v);

/** The net at the point `p` metres from the centre: 0 to 1. */
function net(px: number, py: number, pz: number, pixel: number): number {
  let most = 0;
  for (const w of WAYS) {
    const s = (px * w[0]! + py * w[1]! + pz * w[2]!) / NET;
    most = Math.max(most, band(NET * Math.abs(fract(s + 0.5) - 0.5), NET_LINE, pixel));
  }
  return most;
}

/** The strikes of set `set` (1 or 2) at unit way `n` on a shell of radius `r`: light, then what it hides. */
function strikesAt(out: number[], frame: ArrayLike<number>, set: number, nx: number, ny: number, nz: number, r: number, pixel: number): void {
  out[0] = out[1] = 0;
  const base = FIELDS_AT + (set === 1 ? 12 : 28);
  for (let j = 0; j < 4; j++) {
    const o = base + j * 4, w = frame[o + 3]!;
    if (!(w > 0)) continue;
    const k = Math.floor(w / STRIKE_STEP), age = w - STRIKE_STEP * k, life = strikeLife(k);
    if (age >= life) continue;
    // A rounded dot product can move a kilometre shell's flash off the point struck.
    const d = r * Math.hypot(nx - frame[o]!, ny - frame[o + 1]!, nz - frame[o + 2]!);
    const ring = 0.3 + strikeSpeed(k) * age;
    let fade = 1 - age / life;
    fade *= fade;
    const crest = band(Math.abs(d - ring), 0.1 + 0.04 * ring, pixel);
    const wash = 1 - smooth(0.4 * ring, ring, d);
    const flash = Math.max(0, 1 - d / (0.6 + 0.5 * k)) * Math.max(0, 1 - age / 0.15);
    out[0] += (1.1 * crest + 0.3 * wash + 2 * flash) * fade * Math.min(k, 1.5);
    out[1] += (0.35 * crest + 0.08 * wash + 0.4 * flash) * fade;
  }
}

const strike = [0, 0];
/**
 * A pixel of a shell, into `out`: light after exposure, then what it hides of what is behind, 0 to 1; out[3] < 0 where
 * the dissolve has taken it. `n` is the unit way from the centre to the pixel, `v` the unit way to the eye, `dist` metres
 * to it, `pixel` the metres a pixel spans there, `r` the radius, `tint` the light an orb's look takes. `flat` is low
 * poly's look. A canopy uses its face normal, distance to the pane edge in pixels and height on the hull.
 */
export function shellLight(out: number[], frame: ArrayLike<number>, nx: number, ny: number, nz: number, vx: number, vy: number, vz: number, pixel: number, r: number, s: ShellInstance, tint: ArrayLike<number>, flat: boolean, edgePixels = Infinity, height = 0): void {
  const inside = (s.flags & SHELL_INSIDE) !== 0, friendly = (s.flags & SHELL_FRIENDLY) !== 0, whole = (s.flags & SHELL_WHOLE) !== 0;
  const rim = 1 - clamp(Math.abs(nx * vx + ny * vy + nz * vz)), rim3 = rim * rim * rim;
  const tek = s.look === LOOK_TEK;
  const body = [0, 0, 0], crestLight = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    body[c] = tek ? (friendly ? FRIEND : FOE)[c]! : 0.6 * tint[c]!;
    crestLight[c] = tek ? (friendly ? FRIEND_CREST : FOE_CREST)[c]! : tint[c]!;
  }
  const px = nx * r, py = ny * r, pz = nz * r;
  let a: number, b: number, k: number, alpha: number;
  if (flat && inside) {
    // Within, an even tint and the net's lines say the eye is inside, and hide little of the world.
    const lines = net(px, py, pz, pixel);
    a = INSIDE_TINT + 0.8 * rim * rim + INSIDE_LINES * lines;
    b = 0;
    alpha = INSIDE_VEIL + 0.2 * rim * rim + 0.1 * lines;
  } else if (flat) {
    a = 0.03 + 0.8 * rim * rim;
    b = 0;
    alpha = 0.04 + 0.2 * rim * rim;
  } else if (s.look === LOOK_RIM) {
    a = 0;
    b = 0.5 * rim3 * rim;
    alpha = 0.06 * rim3 * rim;
  } else if (!whole) {
    a = 0.9 * rim3;
    b = 0;
    alpha = 0.18 * rim3;
  } else if (s.look === LOOK_CANOPY) {
    const seam = (1 - smooth(.15, 1.15, edgePixels)) * (1 - smooth(.02, .09, pixel));
    const sill = height < 0 ? 1 : 0;
    const sweep = band(Math.abs(fract(Math.abs(height)*.48 - frame[FIELDS_AT + 10]!*.31) - .5), .026, pixel*.48);
    a = .11 + .65*rim3 + .08*sweep;
    b = .38*rim3 + seam*(.47 + .35*sweep) + .52*sill;
    alpha = .085 + .22*rim3 + .16*seam + .2*sill;
  } else {
    const t = frame[FIELDS_AT + 10]!;
    const wave = Math.sin(0.9 * py + 1.1 * Math.sin(0.29 * px + 0.21 * pz) - 1.7 * t);
    const crest = smooth(0.7, 1, wave);
    // Within, the shell is all round the eye, which looks through it at what it guards: an even tint and brighter lines, little veil.
    const lines = net(px, py, pz, pixel);
    a = inside ? INSIDE_TINT + 0.9 * rim3 + INSIDE_LINES * lines + 0.15 * crest : 0.12 + 0.9 * rim3 + 0.6 * lines * (1 - rim) + 0.25 * crest;
    b = 0.3 * rim3 * rim3 + 0.15 * crest * lines;
    alpha = inside ? INSIDE_VEIL + 0.15 * rim3 + 0.1 * lines : 0.14 + 0.25 * rim3 + 0.15 * lines;
  }
  k = 0;
  if (!flat && s.strikes > 0) {
    strikesAt(strike, frame, s.strikes, nx, ny, nz, r, pixel);
    k = strike[0]!;
    alpha += strike[1]!;
  }
  let lip = 0;
  if (!flat && s.phase > 0) {
    const edge = tekPhaseFront(px, py, pz) - s.phase;
    if (edge < 0) {
      out[0] = out[1] = out[2] = 0;
      out[3] = -1;
      return;
    }
    lip = (1 - smooth(0.002, 0.053, edge)) * smooth(0, 0.04, s.phase);
    alpha += 0.4 * lip;
  }
  for (let c = 0; c < 3; c++) out[c] = (body[c]! * a + crestLight[c]! * (b + k + 1.4 * lip)) * s.blink;
  out[3] = Math.min(0.9, alpha) * s.blink;
  if ((s.flags & SHELL_DRY) === 0) return;
  const level = tint[3] ?? frame[DRY_LEVEL]!, y = s.y + ny * r;
  if (flat) {
    if (y >= level) return;
    for (let c = 0; c < 3; c++) out[c] = -Math.log(Math.max(1 - frame[DRY_SHOWN + c]!, 0.001));
    out[3] = 1;
    return;
  }
  const line = band(Math.abs(y - level), WATERLINE, pixel);
  if (y < level) {
    for (let c = 0; c < 3; c++) out[c] = out[c]! + (frame[DRY_LIGHT + c]! * WALL_LIGHT - out[c]!) * WALL;
    out[3] = Math.max(out[3]!, WALL_VEIL);
  }
  for (let c = 0; c < 3; c++) out[c] = out[c]! + WATERLINE_LIGHT[c]! * line;
  out[3] = Math.min(1, out[3]! + WATERLINE_VEIL * line);
}

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
const rgb = (c: readonly number[]): string => `vec3(${c.map(f).join(", ")})`;

export const FIELD_VERTEX = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in uint aCorner;
layout(location=2) in vec3 iPos;
layout(location=3) in float iYaw;
layout(location=4) in uvec4 iRegA;
layout(location=5) in uvec2 iRegB;
uniform mat4 uViewProj;
uniform vec3 uCenter, uHalf;
out vec3 vRel, vDir;
flat out vec4 vA;
flat out vec2 vB;
void main() {
  vec3 local = uCenter + aPos * uHalf;
  if (iRegA.z == ${LOOK_CANOPY}u) {
    vec2 tilt = vec2(iRegA.y*256u + iRegA.w, iRegB.y*256u + iRegB.x);
    vec3 angles = vec3(iYaw * 6.28318530718, (tilt-32768.0)/10000.0);
    vec3 c = cos(angles), s = sin(angles);
    vec3 p = local;
    p.xy = mat2(c.z,s.z,-s.z,c.z)*p.xy;
    p.yz = mat2(c.y,-s.y,s.y,c.y)*p.yz;
    p.xz = mat2(c.x,-s.x,s.x,c.x)*p.xz;
    vRel = iPos + p;
    vDir = vec3(aCorner == 4u ? vec2(0.5) : vec2(aCorner & 1u, (aCorner >> 1u) & 1u), aCorner >= 8u ? -local.y : local.y);
    vA = vec4(1.0, float(iRegA.x), 0.0, float(iRegA.z));
    vB = vec2(1.0,0.0);
    gl_Position = uViewProj * vec4(vRel, 1.0);
    return;
  }
  vec3 d = normalize(local);
  float r = iYaw * ${f((65535 * 256) / RADIUS_STEPS)} + float(iRegB.y) * ${f(1 / RADIUS_STEPS)};
  vec3 s = (iRegA.x & ${SHELL_INSIDE}u) != 0u ? -d : d;
  vRel = iPos + r * s;
  vDir = s;
  vA = vec4(r, float(iRegA.x), float(iRegA.y), float(iRegA.z));
  vB = vec2(float(iRegA.w), float(iRegB.x)) / 255.0;
  gl_Position = uViewProj * vec4(vRel, 1.0);
}`;

export const FIELD_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vRel, vDir;
flat in vec4 vA;
flat in vec2 vB;
uniform vec4 uGlow;
uniform vec2 uFog;
out vec4 o;
${FRAME_BLOCK}${DRY_GLSL}float tekFront(vec3 p) {
  float u = 0.0981747704 * dot(p.xz, vec2(5, 3)), v = 0.0981747704 * dot(p.xz, vec2(-1, 2));
  return 0.51 + 0.26 * sin(u + 1.38 * p.y + 0.67 * sin(v + 0.73 * p.y)) + 0.12 * sin(2.0 * u - 1.86 * p.y) + 0.043 * sin(11.0 * v + 7.0 * p.y);
}
float shellBand(float d, float w, float px) {
  return max(0.0, 1.0 - d / (w + px)) * w / (w + px);
}
float shellNet(vec3 p, float px) {
  vec4 s = vec4(dot(p, vec3(${WAYS[0]!.map(f).join(", ")})), dot(p, vec3(${WAYS[1]!.map(f).join(", ")})), dot(p, vec3(${WAYS[2]!.map(f).join(", ")})), dot(p, vec3(${WAYS[3]!.map(f).join(", ")}))) / ${f(NET)};
  vec4 d = ${f(NET)} * abs(fract(s + 0.5) - 0.5);
  vec4 l = max(1.0 - d / (${f(NET_LINE)} + px), 0.0) * (${f(NET_LINE)} / (${f(NET_LINE)} + px));
  return max(max(l.x, l.y), max(l.z, l.w));
}
vec2 shellStrikes(vec3 n, float r, float px, int base) {
  vec2 sum = vec2(0.0);
  for (int j = 0; j < 4; j++) {
    vec4 h = fFields[base + j];
    if (!(h.w <= 0.0)) {
      float k = floor(h.w / ${f(STRIKE_STEP)}), age = h.w - ${f(STRIKE_STEP)} * k, life = 0.6 + 0.3 * k;
      if (age < life) {
        float d = r * distance(n, h.xyz);
        float ring = 0.3 + (5.0 + 3.0 * k) * age;
        float fade = 1.0 - age / life;
        fade *= fade;
        float crest = shellBand(abs(d - ring), 0.1 + 0.04 * ring, px);
        float wash = 1.0 - smoothstep(0.4 * ring, ring, d);
        float flash = max(0.0, 1.0 - d / (0.6 + 0.5 * k)) * max(0.0, 1.0 - age / 0.15);
        sum += vec2((1.1 * crest + 0.3 * wash + 2.0 * flash) * min(k, 1.5), 0.35 * crest + 0.08 * wash + 0.4 * flash) * fade;
      }
    }
  }
  return sum;
}
void main() {
  vec3 n = normalize(vDir);
  float dist = length(vRel), px = length(fwidth(vRel));
  vec3 v = -vRel / max(dist, 1e-4);
  int flags = int(vA.y + 0.5), strikeSet = int(vA.z + 0.5), look = int(vA.w + 0.5);
  bool inside = (flags & ${SHELL_INSIDE}) != 0, friendly = (flags & ${SHELL_FRIENDLY}) != 0, whole = (flags & ${SHELL_WHOLE}) != 0;
  if (look == ${LOOK_CANOPY}) n = normalize(cross(dFdx(vRel), dFdy(vRel)));
  float r = vA.x, rim = 1.0 - clamp(abs(dot(n, v)), 0.0, 1.0), rim3 = rim * rim * rim;
  vec3 body = look == ${LOOK_TEK} ? (friendly ? ${rgb(FRIEND)} : ${rgb(FOE)}) : 0.6 * uGlow.rgb;
  vec3 crestLight = look == ${LOOK_TEK} ? (friendly ? ${rgb(FRIEND_CREST)} : ${rgb(FOE_CREST)}) : uGlow.rgb;
  vec3 p = n * r;
  float a, b, k = 0.0, alpha;
#ifdef FIELD_FLAT
  if (inside) {
    float lines = shellNet(p, px);
    a = ${f(INSIDE_TINT)} + 0.8 * rim * rim + ${f(INSIDE_LINES)} * lines;
    alpha = ${f(INSIDE_VEIL)} + 0.2 * rim * rim + 0.1 * lines;
  } else {
    a = 0.03 + 0.8 * rim * rim;
    alpha = 0.04 + 0.2 * rim * rim;
  }
  b = 0.0;
  float lip = 0.0;
#else
  if (look == ${LOOK_RIM}) {
    a = 0.0;
    b = 0.5 * rim3 * rim;
    alpha = 0.06 * rim3 * rim;
  } else if (!whole) {
    a = 0.9 * rim3;
    b = 0.0;
    alpha = 0.18 * rim3;
  } else if (look == ${LOOK_CANOPY}) {
    vec2 pane = min(vDir.xy,1.0-vDir.xy) / max(fwidth(vDir.xy),vec2(0.0001));
    float seam = (1.0-smoothstep(0.15,1.15,min(pane.x,pane.y))) * (1.0-smoothstep(0.02,0.09,px));
    float sill = vDir.z < 0.0 ? 1.0 : 0.0;
    float sweep = shellBand(abs(fract(abs(vDir.z)*0.48-fFields[2].z*0.31)-0.5),0.026,px*0.48);
    a = 0.11 + 0.65*rim3 + 0.08*sweep;
    b = 0.38*rim3 + seam*(0.47+0.35*sweep) + 0.52*sill;
    alpha = 0.085 + 0.22*rim3 + 0.16*seam + 0.2*sill;
  } else {
    float t = fFields[2].z;
    float crest = smoothstep(0.7, 1.0, sin(0.9 * p.y + 1.1 * sin(0.29 * p.x + 0.21 * p.z) - 1.7 * t));
    float lines = shellNet(p, px);
    a = inside ? ${f(INSIDE_TINT)} + 0.9 * rim3 + ${f(INSIDE_LINES)} * lines + 0.15 * crest : 0.12 + 0.9 * rim3 + 0.6 * lines * (1.0 - rim) + 0.25 * crest;
    b = 0.3 * rim3 * rim3 + 0.15 * crest * lines;
    alpha = inside ? ${f(INSIDE_VEIL)} + 0.15 * rim3 + 0.1 * lines : 0.14 + 0.25 * rim3 + 0.15 * lines;
  }
  if (strikeSet > 0) {
    vec2 s = shellStrikes(n, r, px, strikeSet == 1 ? 3 : 7);
    k = s.x;
    alpha += s.y;
  }
  float lip = 0.0;
  if (vB.y > 0.0) {
    float edge = tekFront(p) - vB.y;
    if (edge < 0.0) discard;
    lip = (1.0 - smoothstep(0.002, 0.053, edge)) * smoothstep(0.0, 0.04, vB.y);
    alpha += 0.4 * lip;
  }
#endif
  vec3 light = (body * a + crestLight * (b + k + 1.4 * lip)) * vB.x;
  alpha = min(0.9, alpha) * vB.x;
  if ((flags & ${SHELL_DRY}) != 0) {
#ifdef FIELD_FLAT
    if (vRel.y < uGlow.w) {
      light = -log(max(1.0 - fDry[2].rgb, 0.001));
      alpha = 1.0;
    }
#else
    float line = shellBand(abs(vRel.y - uGlow.w), ${f(WATERLINE)}, px);
    if (vRel.y < uGlow.w) {
      light = mix(light, fDry[1].rgb * ${f(WALL_LIGHT)}, ${f(WALL)});
      alpha = max(alpha, ${f(WALL_VEIL)});
    }
    light += ${rgb(WATERLINE_LIGHT)} * line;
    alpha = min(1.0, alpha + ${f(WATERLINE_VEIL)} * line);
#endif
  }
  float fog = uFog.y > uFog.x ? clamp((dist - uFog.x) / (uFog.y - uFog.x), 0.0, 1.0) : 0.0;
  float clear = fDry[0].y > 0.5 ? 1.0 - dryFog(vRel) : 1.0 - fog * fog;
#ifdef LIGHT_TARGET
  o = vec4(light, alpha) * clear;
#else
  o = vec4(1.0 - exp(-light), alpha) * clear;
#endif
}`;
