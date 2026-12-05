// The tek workstation's office chair and mouse, built into its model at each level: a five-star base on casters, a gas
// column, a seat and a back, where shared/anim/desk.ts seats one at the laptop, and a mouse on a pad beside it.
import { DESK } from "../../shared/anim/desk.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

/** The model the chair joins, and its floor: the shape's middle is the model's origin. */
export const DESK_MESH = "core:workstation";
const FLOOR = -0.5428;

type Vec = readonly [number, number, number];
type Part = "cushion" | "frame" | "mouse";
/** On a level with materials: the dark glass material for the cushions and the mouse, and a spot of the desk's steel. */
const CUSHION_SECTION = 1, FRAME_SECTION = 0, FRAME_UV = [0.386, 0.596] as const;
/** On a flat level, palette colours: near black, gunmetal, and dark grey. */
const FLAT: Record<Part, number> = { cushion: 11, frame: 85, mouse: 82 };

const TAU = Math.PI * 2;
const [HX, , HZ] = DESK.hips;
/** The column's place: under the middle of the cushion. */
const CX = HX, CZ = HZ + (DESK.back - DESK.front) / 2;

/** A level's added faces, each with corners of its own so it is lit flat. */
class Faces {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];
  readonly sections: number[] = [];

  /** A flat face of corners in order round it, turned to look along `out`. */
  face(points: readonly Vec[], part: Part, out: Vec): void {
    const [a, b, c] = points as [Vec, Vec, Vec];
    let n: [number, number, number] = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    const flip = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0;
    const ring = flip ? [...points].reverse() : points;
    if (flip) n = [-n[0], -n[1], -n[2]];
    const len = Math.hypot(...n) || 1;
    const first = this.positions.length / 3;
    for (const p of ring) {
      this.positions.push(p[0], p[1] + FLOOR, p[2]);
      this.normals.push(n[0] / len, n[1] / len, n[2] / len);
      this.colors.push(FLAT[part]);
    }
    for (let k = 2; k < ring.length; k++) {
      this.indices.push(first, first + k - 1, first + k);
      this.sections.push(part === "frame" ? FRAME_SECTION : CUSHION_SECTION);
    }
  }

  /** A box from `lo` to `hi` in the desk's frame, the floor at 0; its bottom left out unless asked for. */
  box(lo: Vec, hi: Vec, part: Part, bottom = false): void {
    const p = (i: number, j: number, k: number): Vec => [i ? hi[0] : lo[0], j ? hi[1] : lo[1], k ? hi[2] : lo[2]];
    this.face([p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)], part, [1, 0, 0]);
    this.face([p(0, 0, 0), p(0, 1, 0), p(0, 1, 1), p(0, 0, 1)], part, [-1, 0, 0]);
    this.face([p(0, 1, 0), p(1, 1, 0), p(1, 1, 1), p(0, 1, 1)], part, [0, 1, 0]);
    if (bottom) this.face([p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)], part, [0, -1, 0]);
    this.face([p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)], part, [0, 0, 1]);
    this.face([p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0)], part, [0, 0, -1]);
  }

  /** A slab of `sides` corners about (x, z), from `y0` to `y1`, its corners `r` out; its top only if asked for. */
  prism(x: number, z: number, r: number, y0: number, y1: number, sides: number, part: Part, top = false): void {
    const ring = Array.from({ length: sides }, (_, k) => [x + r * Math.cos((k + 0.5) * TAU / sides), z + r * Math.sin((k + 0.5) * TAU / sides)] as const);
    for (let k = 0; k < sides; k++) {
      const [a, b] = [ring[k]!, ring[(k + 1) % sides]!];
      const mx = (a[0] + b[0]) / 2 - x, mz = (a[1] + b[1]) / 2 - z;
      this.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], part, [mx, 0, mz]);
    }
    if (top) this.face(ring.map(([px, pz]) => [px, y1, pz] as Vec), part, [0, 1, 0]);
  }

  /** A box `half` wide and `y0` to `y1` high, from (x0, z0) to (x1, z1) along the ground: an arm of the base. */
  beam(x0: number, z0: number, x1: number, z1: number, half: number, y0: number, y1: number, part: Part): void {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz), sx = -dz / len * half, sz = dx / len * half;
    const c: Vec[] = [[x0 + sx, 0, z0 + sz], [x1 + sx, 0, z1 + sz], [x1 - sx, 0, z1 - sz], [x0 - sx, 0, z0 - sz]];
    const at = (p: Vec, y: number): Vec => [p[0], y, p[2]];
    this.face(c.map((p) => at(p, y1)), part, [0, 1, 0]);
    for (let k = 0; k < 4; k++) {
      const a = c[k]!, b = c[(k + 1) % 4]!;
      const mx = (a[0] + b[0]) / 2 - (x0 + x1) / 2, mz = (a[2] + b[2]) / 2 - (z0 + z1) / 2;
      this.face([at(a, y0), at(b, y0), at(b, y1), at(a, y1)], part, [mx, 0, mz]);
    }
  }
}

/** The chair and mouse at one level of detail: 0 the finest. */
export function chairFaces(level: number): Faces {
  const f = new Faces(), s = DESK.side, top = DESK.cushion, back = HZ + DESK.back;
  const seatFront = HZ - DESK.front, sides = level === 0 ? 10 : 4;
  // The cushion, and the pan under it.
  f.box([HX - s, top - 0.075, seatFront], [HX + s, top, back], "cushion", level < 2);
  if (level < 2) f.box([HX - s + 0.03, top - 0.1, seatFront + 0.03], [HX + s - 0.03, top - 0.075, back - 0.03], "frame", true);
  // The back, on a spine from behind the seat.
  f.box([HX - s + 0.02, top + 0.09, back - 0.06], [HX + s - 0.02, DESK.backTop, back], "cushion", level < 2);
  if (level < 2) f.box([HX - 0.03, top - 0.1, back], [HX + 0.03, top + 0.2, back + 0.025], "frame", true);
  // The gas column, and the five arms of the base to its casters.
  f.prism(CX, CZ, level === 0 ? 0.03 : 0.035, 0.09, top - 0.1, sides, "frame");
  if (level < 2) f.prism(CX, CZ, 0.045, 0.06, 0.12, sides, "frame", true);
  if (level === 2) f.prism(CX, CZ, DESK.base, 0.06, 0.095, 5, "frame", true);
  else for (let k = 0; k < 5; k++) {
    const a = k * TAU / 5 + TAU / 4, ex = CX + DESK.base * Math.cos(a), ez = CZ + DESK.base * Math.sin(a);
    f.beam(CX, CZ, ex, ez, 0.022, 0.06, 0.095, "frame");
    if (level === 0) f.prism(ex, ez, 0.025, 0, 0.06, 6, "cushion", true);
    else if (level === 1) f.box([ex - 0.02, 0, ez - 0.02], [ex + 0.02, 0.06, ez + 0.02], "cushion");
  }
  // The mouse on its pad, right of the laptop.
  if (level < 2) {
    const [mx, my, mz] = DESK.mouse;
    f.box([mx - 0.11, DESK.top, mz - 0.09], [mx + 0.09, DESK.top + 0.003, mz + 0.09], "cushion");
    f.box([mx - 0.03, DESK.top + 0.003, mz - 0.055], [mx + 0.03, my - 0.012, mz + 0.05], "mouse");
    f.box([mx - 0.026, my - 0.012, mz - 0.05], [mx + 0.026, my, mz + 0.035], "mouse");
  }
  return f;
}

/** A level with the chair's faces added after its own. */
function joined(lod: SourceLod, f: Faces): SourceLod {
  const n = lod.positions.length / 3, added = f.positions.length / 3;
  const cat = <T extends Float32Array | Uint8Array | Uint32Array>(make: new (k: number) => T, a: T, b: ArrayLike<number>): T => {
    const out = new make(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
  };
  const out: SourceLod = {
    ...lod,
    positions: cat(Float32Array, lod.positions, f.positions),
    colors: cat(Uint8Array, lod.colors, f.colors),
    indices: cat(Uint32Array, lod.indices, f.indices.map((i) => i + n)),
  };
  delete out.error;
  if (lod.uvs) out.uvs = cat(Float32Array, lod.uvs, Array.from({ length: added * 2 }, (_, k) => FRAME_UV[k % 2]!));
  if (lod.normals) out.normals = cat(Float32Array, lod.normals, f.normals);
  if (lod.tangents) {
    // Any direction square to the face: its texture is one spot.
    const t: number[] = [];
    for (let v = 0; v < added; v++) {
      const ny = f.normals[v * 3 + 1]!;
      if (Math.abs(ny) > 0.9) t.push(1, 0, 0, 1);
      else t.push(-f.normals[v * 3 + 2]!, 0, f.normals[v * 3]!, 1);
    }
    out.tangents = cat(Float32Array, lod.tangents, t);
  }
  if (lod.sections) out.sections = cat(Uint8Array, lod.sections, f.sections);
  return out;
}

/** The workstation's model with its chair and mouse; any other model as it is. */
export function withDeskChair(mesh: SourceMesh): SourceMesh {
  if (mesh.id !== DESK_MESH) return mesh;
  return { ...mesh, lods: mesh.lods.map((lod, level) => joined(lod, chairFaces(level))) };
}
