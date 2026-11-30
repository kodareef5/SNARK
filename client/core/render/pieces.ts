// A near chunk's mesh says of each face the piece it is of and the piece that hid it (shared/world/city.ts KeyedFaces), and
// a small texture says of each piece of each near chunk whether its mesh draws it. So a piece leaves a mesh by one texel:
// its faces fall to a point in the vertex stage, and the faces it hid, kept at the end of the mesh, show. The same rule is
// here as text for the flat and depth programs and as a function for the software rasterizer.
//
// The texture is PIECE_KEYS texels wide, a key each, and a row a chunk. Row 0 is no chunk's: every piece of it stands.
// A texel, four bytes:
//   R  bit 0: the chunk's mesh draws the piece (PIECE_IN_MESH), or where the chunk has no mesh, the piece stands as the
//      map set it down. Bits 1 to 3: its wear (PIECE_WEAR): its stage in two bits (shared/world/breaking.ts), then
//      whether its panes are out. Bit 4: scorched. Bits 5 to 7: what broke it.
//   G  its damage, 0 to 255.
//   B  where it was hit across its face in the low four bits, and up it in the high four.
//   A  bits 0 to 4: the material made from a recipe it wears (PIECE_MADE). Bits 5 to 7: the face that was hit.
// Bit 0, the wear and the material are written; the rest by no one yet.

import { YAW_UNITS } from "../../../shared/coords.ts";
import { NEIGHBOUR_HOLDER, PIECE_KEY_BITS, PIECE_SLOTS } from "../../../shared/world/city.ts";

/** Texels in a row: a chunk's slots, then its merge groups. */
export const PIECE_KEYS = 2 * PIECE_SLOTS;
/** City chunks keep the first rows. Base chunks take pages from the rest. */
export const CITY_PIECE_ROWS = 128;
export const PIECE_ROWS = 256;
export const BASE_KEYED = 0x40000000;
export const BASE_REGION = 0x10000000;
export const BASE_WEARS = 0x20000000;

/** A piece's seed from its instance's three floats as stored: no eye moves it. As ownVertex's. */
export function pieceSeed(x: number, y: number, z: number): number {
  let h = (Math.imul(x, 2654435761) ^ Math.imul(y, 2246822519) ^ Math.imul(z, 3266489917)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return h >>> 20;
}

/** A base vertex keeps its owner's slot and the material its face wears. */
export function baseWord(slot: number, made = 0, region = false, wears = false): number {
  return (BASE_KEYED | (wears ? BASE_WEARS : 0) | (region ? BASE_REGION : 0) | ((made & PIECE_MADE) << 16) | slot) >>> 0;
}
export const PIECE_IN_MESH = 1;
export const PIECE_MADE = 31;
/** A piece's wear in its texel's first byte, over bit 0: WEAR_STAGE its stage, WEAR_PANES_OUT set once its panes are out. */
export const PIECE_WEAR_SHIFT = 1;
export const PIECE_WEAR = 7;
export const WEAR_STAGE = 3;
export const WEAR_PANES_OUT = 4;
/** A piece is drawn this much darker a stage, in every program: all that a tier with no marks shows of its wear. */
export const WEAR_SHADE = 0.07;
/** How bright a piece of wear `wear` is drawn. */
export const wearShade = (wear: number): number => 1 - WEAR_SHADE * (wear & WEAR_STAGE);
/** A face's material and wear as one number, as the lit vertex text hands them on: the material under the wear. */
export const WEAR_OVER_MADE = 5;
/** Set in the word of every face of a mesh made with keys: a word of 0 is a vertex of any other mesh. */
export const PIECE_KEYED = 0x80000000;
/** The bits of a face's word that hold its holder, over its own key; the four over them are a facade element's, not yet used. */
export const HOLDER_BITS = 15;
/** The place among the nine rows a draw is given (its chunk's row and the eight round it) of neighbour `n`: a row of three, then the next. */
export const rowPlace = (n: number): number => (n < 4 ? n : n + 1);

/** A base chunk packs the rows of its sixteen pages in eight numbers around its first row. */
function ownTexel(rows: ArrayLike<number>, at: number, word: number): number {
  let row = rows[at + 4]!;
  const page = (word >>> PIECE_KEY_BITS) & 15;
  if ((word & BASE_KEYED) !== 0 && page !== 0) row = (rows[at + rowPlace(page >> 1)]! >>> ((page & 1) * 8)) & 255;
  return (row * PIECE_KEYS + (word & (PIECE_KEYS - 1))) * 4;
}

/**
 * Whether a face of word `word` is drawn: its own key is in its chunk's mesh, and its holder is none or is not in its.
 * `state` is the texture's bytes and `rows` the nine rows the face's chunk is drawn with, from `at`.
 */
export function pieceShown(state: Uint8Array, rows: ArrayLike<number>, at: number, word: number): boolean {
  if ((state[ownTexel(rows, at, word)]! & PIECE_IN_MESH) === 0) return false;
  if ((word & BASE_KEYED) !== 0) return true;
  const holder = (word >>> PIECE_KEY_BITS) & ((1 << HOLDER_BITS) - 1);
  if (holder === 0) return true;
  let key = holder - 1, place = 4;
  if (holder >= NEIGHBOUR_HOLDER) {
    key = (holder - NEIGHBOUR_HOLDER) & (PIECE_SLOTS - 1);
    place = rowPlace((holder - NEIGHBOUR_HOLDER) >>> (PIECE_KEY_BITS - 1));
  }
  return (state[(rows[at + place]! * PIECE_KEYS + key) * 4]! & PIECE_IN_MESH) === 0;
}

/** The material made from a recipe the face of word `word` wears, from its own key's texel. */
export function pieceMade(state: Uint8Array, rows: ArrayLike<number>, at: number, word: number): number {
  if ((word & BASE_KEYED) !== 0) return (word & BASE_WEARS) !== 0 ? (word >>> 16) & PIECE_MADE : 0;
  return state[ownTexel(rows, at, word) + 3]! & PIECE_MADE;
}

/** The wear of the piece the face of word `word` is of, from its own key's texel. */
export function pieceWear(state: Uint8Array, rows: ArrayLike<number>, at: number, word: number): number {
  return (state[ownTexel(rows, at, word)]! >> PIECE_WEAR_SHIFT) & ((word & BASE_KEYED) !== 0 ? WEAR_STAGE : PIECE_WEAR);
}

/** What a vertex text declares to apply the rule: the face's word, the states, the draw's nine rows, and the rule. */
export const PIECE_GLSL = `layout(location=15) in uint aPiece;
uniform highp usampler2D uPieces;
uniform vec3 uPieceRows[3];
float meshYaw(float word) {
  return word * ((aPiece & ${BASE_KEYED}u) != 0u ? ${(2 * Math.PI * 65535 / YAW_UNITS).toFixed(10)} : 6.283185307);
}
bool pieceShown(uint word, out uvec4 own) {
  uint row = uint(uPieceRows[1].y);
  bool base = (word & ${BASE_KEYED}u) != 0u;
  uint page = (word >> ${PIECE_KEY_BITS}u) & 15u;
  if (base && page != 0u) {
    uint place = page >> 1u;
    place += place >= 4u ? 1u : 0u;
    row = (uint(uPieceRows[place / 3u][place % 3u]) >> ((page & 1u) * 8u)) & 255u;
  }
  own = texelFetch(uPieces, ivec2(int(word & ${PIECE_KEYS - 1}u), int(row)), 0);
  if ((own.r & ${PIECE_IN_MESH}u) == 0u) return false;
  if (base) return true;
  uint holder = (word >> ${PIECE_KEY_BITS}u) & ${(1 << HOLDER_BITS) - 1}u;
  if (holder == 0u) return true;
  uint key = holder - 1u, place = 4u;
  if (holder >= ${NEIGHBOUR_HOLDER}u) {
    key = (holder - ${NEIGHBOUR_HOLDER}u) & ${PIECE_SLOTS - 1}u;
    place = (holder - ${NEIGHBOUR_HOLDER}u) >> ${PIECE_KEY_BITS - 1}u;
    place += place >= 4u ? 1u : 0u;
  }
  return (texelFetch(uPieces, ivec2(int(key), int(uPieceRows[place / 3u][place % 3u])), 0).r & ${PIECE_IN_MESH}u) == 0u;
}
`;
/** In `main`, before anything reads `piece`: the face's own texel, and whether it is drawn. */
export const PIECE_PLACE = `  uvec4 piece = uvec4(0u);
  bool pieceGone = aPiece != 0u && !pieceShown(aPiece, piece);
`;
/** After `gl_Position` is set: a face not drawn falls to one point outside the view. */
export const PIECE_END = `  if (pieceGone) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
`;
/** After the vertex's colour is read into `vColor`: a near chunk's piece is darker by its stage. */
export const PIECE_SHADE = `  if (aPiece != 0u) vColor *= 1.0 - ${WEAR_SHADE} * float((piece.r >> ${PIECE_WEAR_SHIFT}u) & ${WEAR_STAGE}u);
`;

/** A flat face keeps its point and turn in the twelve bytes a textured face uses for UVs, normal and tangent. */
export function writeBaseFace(view: DataView, at: number, x: number, y: number, z: number, c: number, s: number, seed: number): void {
  const extent = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  const shift = extent > 16 ? Math.ceil(Math.log2(extent / 16)) : 0;
  const units = 32767 / (16 * 2 ** shift);
  const height = Math.round(y * units) + 32768;
  view.setUint16(at, Math.round(x * units) + 32768, true);
  view.setUint16(at + 2, Math.round(z * units) + 32768, true);
  view.setUint32(at + 4, (height & 255) | ((height >>> 8) << 10) | ((shift | ((seed >>> 9) << 5)) << 20), true);
  view.setUint32(at + 8, (Math.round(c * 500) & 1023) | ((Math.round(s * 500) & 1023) << 10) | ((seed & 511) << 20), true);
}

export const BASE_FACE_GLSL = `layout(location=7) in vec2 aBaseXZ;
layout(location=8) in vec3 aBaseHeight;
layout(location=9) in vec4 aBaseTurn;
vec3 basePoint() {
  vec3 y = round(aBaseHeight * 511.0);
  vec2 xz = round(aBaseXZ * 65535.0);
  return (vec3(xz.x, y.x + y.y * 256.0, xz.y) - 32768.0) * (16.0 / 32767.0) * exp2(mod(y.z, 32.0));
}
uint baseSeed() {
  return (uint(round(aBaseHeight.z * 511.0)) >> 5u) * 512u + uint(round(aBaseTurn.z * 511.0));
}
`;
