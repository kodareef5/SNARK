// A cut tree is its standing mesh drawn with a mask. Under the cut's plane and inside a column round the trunk is the
// stump's. All the rest is the top's. A program that defines FELL_CUT clips by a draw's twelve numbers (packet.ts drawFell).

import { CUT_HEIGHT_UNITS, CUT_SLOPE_UNITS } from "../../../shared/world/nodes.ts";

/** Floats a draw, and where each is: the plane's two slopes and height in the mesh's own space, then the heat; the column's line; its radii; the code. */
export const FELL_FLOATS = 12;
export const FELL = { plane: 0, heat: 3, line: 4, radii: 8, code: 11 } as const;
/**
 * A draw's mode: none; stumps whose plane each instance's regions 1 to 3 hold (nodes.ts cutWord); a stump and a top on a
 * bone, their plane the draw's; a top being eaten, which keeps what the top keeps and is over the draw's plane.
 */
export const FELL_NONE = 0, FELL_STUMPS = 1, FELL_STUMP = 2, FELL_TOP = 3, FELL_EATEN = 4;
/** A top being eaten holds two numbers in its heat's place (fell-face.ts fellEaten): whole, the metres its plane is over the cut's in the mesh's own space, from EATEN_LOW in EATEN_UNITS; the rest, its heat. */
export const EATEN_UNITS = 64, EATEN_LOW = -64;
/** Floats of a mesh's column (fellColumn): the line's place at the base and its lean a metre, the radius max(a, b + c * y), and the core's radius, PALM more for a palm. */
export const COLUMN_FLOATS = 8;
/** A column is this many times its box's half width and this much more, in metres. It narrows to the top box over RAMP metres. */
const WIDER = 1.6, MARGIN = 0.15, RAMP = 0.3;
/**
 * Per mesh whose trunk holds its limbs' roots: the radius in metres of the solid wood round its column's line through
 * the lowest metre a blade cuts. An oak's is 0.95 of the least disc tools/trees/cores.ts measures there; a fig is
 * strands with no solid disc, and its is judged from its outline. Inside it the cut's face may be as deep as the
 * plane, which hides them (fell-late.ts). It is here until a tree's variant says it, as it says its stem.
 */
export const FELL_CORES: Readonly<Record<string, number>> = { "core:oak_1": 0.63, "core:oak_2": 0.91, "core:oak_3": 0.74, "core:fig_1": 0.62, "core:fig_2": 0.7, "core:fig_3": 0.57 };

let asked: Promise<unknown> | null = null;

/** Asks once for the lit text of a cut tree (fell-late.ts), which comes after the first frame. A fetch that fails is asked again. */
export function askFell(): void {
  asked ??= import("./fell-late.ts").catch(() => {
    asked = null;
  });
}

/**
 * The code of a draw: its mode, 8 more for a palm's grain, and the core's radius in eighths. `core` is a column's last
 * number, which is 64 more for a palm (PALM). Draws.draw makes the code negative on wood.
 */
export function fellCode(mode: number, core: number): number {
  return mode + core / 8;
}
export const PALM = 64;

export function fellMode(code: number): number {
  return Math.floor(Math.abs(code)) % 8;
}

/**
 * A mesh's column from its standing form's boxes, six numbers each from `from` to `to` of `box`, at `scale` times the
 * mesh's size: the line through the two highest boxes that begin under `stem`, tight round the highest and wider
 * below it by as much as the lower boxes stand off the line. Written to `out` at `at` in the mesh's own size, `core` last.
 */
export function fellColumn(box: Float32Array, from: number, to: number, scale: number, stem: number, out: Float32Array, at: number, core = 0): void {
  // A box that begins where the stem ends is past it, to a millimetre.
  const end = stem - 0.001;
  let top = -1, under = -1;
  for (let b = from; b < to; b += 6) {
    if (box[b + 1]! - box[b + 4]! >= end) continue;
    if (top < 0 || box[b + 1]! > box[top + 1]!) {
      under = top;
      top = b;
    } else if (under < 0 || box[b + 1]! > box[under + 1]!) under = b;
  }
  if (top < 0) return;
  const wide = (b: number): number => (Math.max(box[b + 3]!, box[b + 5]!) * WIDER) / scale + MARGIN;
  const rise = under < 0 ? 1 : box[top + 1]! - box[under + 1]!;
  const lx = under < 0 ? 0 : (box[top]! - box[under]!) / rise, lz = under < 0 ? 0 : (box[top + 2]! - box[under + 2]!) / rise;
  const cx = (box[top]! - lx * box[top + 1]!) / scale, cz = (box[top + 2]! - lz * box[top + 1]!) / scale;
  const tight = wide(top), ref = (box[top + 1]! - box[top + 4]!) / scale + RAMP;
  let slope = 0;
  for (let b = from; b < to; b += 6) {
    if (b === top || box[b + 1]! - box[b + 4]! >= end) continue;
    const y = box[b + 1]! / scale, off = Math.hypot(box[b]! / scale - cx - lx * y, box[b + 2]! / scale - cz - lz * y);
    slope = Math.max(slope, (off + wide(b) - tight) / Math.max(0.1, ref - (box[b + 1]! + box[b + 4]!) / scale));
  }
  out[at] = cx;
  out[at + 1] = cz;
  out[at + 2] = lx;
  out[at + 3] = lz;
  out[at + 4] = tight;
  out[at + 5] = slope > 0 ? tight + slope * ref : 0;
  out[at + 6] = -slope;
  out[at + 7] = core;
}

/** The colour of cut wood where it is drawn plain, as the eye sees it. */
export const FELL_PALE = [0.86, 0.77, 0.56] as const;

export const FELL_VERTEX = `#ifdef FELL_CUT
uniform vec4 uFellPlane, uFellLine, uFellMore;
out highp vec4 vFell;
flat out highp float vFellCode;
#endif
`;

/**
 * Sets vFell: metres over the plane, metres inside the column, the eye's metres over the plane, and for a top being
 * eaten the metres its plane is over the cut's; and vFellCode, the draw's code. The plane is `fu` . p = `fd` from the
 * eye: a stump's from its instance's regions, any other's the draw's, carried by its bone. `more` is text that goes on
 * from there.
 */
export const fellHeight = (more = ""): string => `#ifdef FELL_CUT
  vFell = vec4(0.0);
  vFellCode = uFellMore.w;
  if (uFellMore.w != 0.0) {
    vec3 fm = uCenter + aPos * uHalf, fu;
    float fd, fg = 0.0, fe = mod(floor(abs(uFellMore.w)), 8.0);
    if (fe < 1.5) {
      fu = vec3(128.0 - vec2(iRegA.zw), ${CUT_SLOPE_UNITS}.0).xzy / ${CUT_SLOPE_UNITS}.0;
      fd = dot(fu, iPos + uOffset) + float(iRegA.y) / ${CUT_HEIGHT_UNITS}.0;
    } else {
      mat3x4 fb = bone(int(iYaw * 65535.0 + 0.5));
      fu = vec4(-uFellPlane.x, 1.0, -uFellPlane.y, 0.0) * fb;
      fd = dot(fu, vec4(0.0, uFellPlane.z, 0.0, 1.0) * fb);
      if (fe > 3.5) fg = dot(fu, vec4(0.0, floor(uFellPlane.w) / ${EATEN_UNITS}.0 - ${-EATEN_LOW}.0, 0.0, 0.0) * fb);
    }
    vFell = vec4(dot(fu, p) - fd, max(uFellMore.x, uFellMore.y + uFellMore.z * fm.y) - length(fm.xz - uFellLine.xy - uFellLine.zw * fm.y), -fd, fg) / vec2(length(fu), 1.0).xyxx;
${more}  }
#endif
`;
export const FELL_HEIGHT = fellHeight();

export const FELL_FRAGMENT = `#ifdef FELL_CUT
in highp vec4 vFell;
flat in highp float vFellCode;
#endif
`;

/** How far inside what its draw keeps a fragment is. A top being eaten is under the cut's plane by vFell.w more than under its own. */
export const FELL_KEEP = "fellMode > 3.5 ? min(vFell.x, max(vFell.x + vFell.w, -vFell.y)) : fellMode > 2.5 ? max(vFell.x, -vFell.y) : fellMode > 0.5 ? min(-vFell.x, vFell.y) : 1.0";

/** Drops what the draw's side of the cut does not keep. */
export const FELL_CLIP = `#ifdef FELL_CUT
  float fellMode = mod(floor(abs(vFellCode)), 8.0);
  float fellKeep = ${FELL_KEEP};
  if (fellKeep < 0.0) discard;
#endif
`;

/** A fragment's metres over the plane its face lies in, and the eye's: a top being eaten shows the cut's face until its own plane has come up to it. */
export const FELL_FACED = "float fellOver = vFell.x + min(vFell.w, 0.0), fellEye = vFell.z + min(vFell.w, 0.0);\n";

/** After FELL_CLIP in a text that shades: wood's back face is the cut's face seen from the side cut away, and nothing from the other. */
export const FELL_FACE = `#ifdef FELL_CUT
  bool fellFace = fellMode > 0.5 && vFellCode < 0.0 && !gl_FrontFacing;
  ${FELL_FACED}  if (fellFace && fellOver * fellEye > 0.0) discard;
#endif
`;

const pale = (power: number): string => `vec3(${FELL_PALE.map((c) => (c ** power).toFixed(3)).join(", ")})`;
/** The face drawn plain: by the flat text, after its colour is made, and by the lit one, whose colours are light, as its colour is taken. */
export const FELL_FLAT = `#ifdef FELL_CUT
  if (fellFace) o.rgb = mix(${pale(1)} * light, uSky, fog * fog);
#endif
`;
export const FELL_LIT = `#ifdef FELL_CUT
  if (fellFace) albedo = ${pale(2.2)};
#endif
`;
