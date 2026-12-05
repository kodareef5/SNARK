// The Tek uplink's dish (content/items/uplink.ts): a phased-array panel held by a yoke on a short mast over a squat Tek
// base. The dark and the lit dish differ only in the lamp finish: the status ring round the base and the motor head, and
// the panel's edge line.
import { DISH } from "../../content/items/uplink.ts";
import { FACE_PLAIN } from "../../client/core/render/piece-fit.ts";
import { inset } from "./pieces/kit.ts";
import { tekColour } from "./pieces/tek.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

export const UPLINK_MESH = "core:uplink_dish";
export const UPLINK_MESH_LIT = "core:uplink_dish_lit";

type Vec = readonly [number, number, number];
type Pt = readonly [number, number];
/** "lamp" is the status ring and the panel's edge line: membrane on the dark dish, emitter on the lit one. */
type Finish = "bevel" | "cover" | "membrane" | "lens" | "emitter" | "titanium" | "socket" | "gasket" | "copper" | "chamfer" | "lamp";
type Paint = Finish | ((edge: number) => Finish);
/** A ring of a stack: how far in from the outline, its height, and the finish of the band from it to the next ring. */
type Ring = readonly [inset: number, y: number, paint?: Paint];
/** Where a part is drawn: its origin, and the mesh's directions for its own x, y and z. */
interface Frame { o: Vec; x: Vec; y: Vec; z: Vec }

const MESH: Frame = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const TAU = Math.PI * 2;
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const sub = (a: Vec, b: Vec): Vec => add(a, scale(b, -1));
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));

/** Heights over the ground to the mesh's frame, whose origin is DISH.half up. */
const Y = (g: number): number => g - DISH.half;

const LEAN = (DISH.panel.lean * Math.PI) / 180;
/** Out of the panel's face, which looks up the lean toward +Z. */
const N: Vec = [0, Math.sin(LEAN), Math.cos(LEAN)];
/** Up the panel's face. */
const U: Vec = [0, Math.cos(LEAN), -Math.sin(LEAN)];
/** The axle, as the collision shape has it. */
const PIVOT = DISH.head.top - 0.04;
/** The panel's middle stands this far in front of the axle, so the yoke holds it from behind. */
const GAP = 0.07;
const T = DISH.panel.thick / 2;
const W = DISH.panel.halfWidth;
const BOX_TOP = Math.min(2 * DISH.half, PIVOT + DISH.panel.halfLength * U[1] + T * N[1]);
/** Half the panel's length up its face: short enough that, stood off the axle, it stays in its collision box. */
export const PANEL_HALF = Math.min(DISH.panel.halfLength - (GAP * N[2]) / N[1], (BOX_TOP - PIVOT - (GAP + T) * N[1]) / U[1]);
const A = PANEL_HALF;
const CENTRE: Vec = [0, Y(PIVOT) + GAP * N[1], GAP * N[2]];
const PANEL: Frame = { o: CENTRE, x: [1, 0, 0], y: N, z: U };
const BACK: Frame = { o: sub(CENTRE, scale(N, T)), x: [1, 0, 0], y: scale(N, -1), z: U };
/** The base's walls: proud parts on them stay inside its collision box. */
const WALL = DISH.base.half - 0.014;
/** The status ring's foot on the base's walls, how far in the sloped top comes, and the middles of the hatch and vents. */
const BELT = 0.28, SLOPE = 0.09, HATCH = 0.15, VENT = 0.17;

/** A frame on the axle at `x`, its own y along the mesh's x by `side`, its outline in z and height over the axle. */
const axle = (x: number, side = 1): Frame => ({ o: [x, Y(PIVOT), 0], x: [0, 0, 1], y: [side, 0, 0], z: [0, 1, 0] });
/** A frame on a wall of the base looking along `out`, its outline across the wall and up from the ground. */
function wall(out: Vec): Frame {
  const across: Vec = [out[2], 0, -out[0]];
  return { o: [out[0] * WALL, Y(0), out[2] * WALL], x: across, y: out, z: [0, 1, 0] };
}
/** A frame from `a` toward `b`, its own y along the way. */
function rodFrame(a: Vec, b: Vec): Frame {
  const y = unit(sub(b, a)), x: Vec = [1, 0, 0];
  return { o: a, x, y, z: unit(cross(x, y)) };
}

function rect(hx: number, hz: number, cut = 0, cx = 0, cz = 0): Pt[] {
  if (cut === 0) return [[cx - hx, cz - hz], [cx + hx, cz - hz], [cx + hx, cz + hz], [cx - hx, cz + hz]];
  return [[cx - hx + cut, cz - hz], [cx + hx - cut, cz - hz], [cx + hx, cz - hz + cut], [cx + hx, cz + hz - cut],
    [cx + hx - cut, cz + hz], [cx - hx + cut, cz + hz], [cx - hx, cz + hz - cut], [cx - hx, cz - hz + cut]];
}

function circle(r: number, n: number): Pt[] {
  return Array.from({ length: n }, (_, k) => [r * Math.cos(((k + 0.5) * TAU) / n), r * Math.sin(((k + 0.5) * TAU) / n)]);
}

/** The convex hull of points, by the monotone chain. */
function hull(points: readonly Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: Pt, a: Pt, b: Pt): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: Pt[]): Pt[] => {
    const out: Pt[] = [];
    for (const q of list) {
      while (out.length >= 2 && turn(out[out.length - 2]!, out[out.length - 1]!, q) <= 1e-12) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(p), ...half([...p].reverse())];
}

/** A level as it is put together: corners shared by faces of one finish, and triangles. */
class Lod {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];
  private readonly seen = new Map<string, number>();
  private frame = MESH;
  private readonly lamp: Finish;

  constructor(lamp: Finish) {
    this.lamp = lamp;
  }

  private corner(p: Vec, color: number): number {
    const key = `${color}:${Math.round(p[0] * 1e5)}:${Math.round(p[1] * 1e5)}:${Math.round(p[2] * 1e5)}`;
    let at = this.seen.get(key);
    if (at === undefined) {
      at = this.positions.length / 3;
      this.positions.push(p[0], p[1], p[2]);
      this.colors.push(color);
      this.seen.set(key, at);
    }
    return at;
  }

  private way(v: Vec): Vec {
    const f = this.frame;
    return add(add(scale(f.x, v[0]), scale(f.y, v[1])), scale(f.z, v[2]));
  }

  /** Draws `draw` in `frame`. */
  in(frame: Frame, draw: () => void): void {
    const was = this.frame;
    this.frame = frame;
    draw();
    this.frame = was;
  }

  /** A flat convex face of corners in order round it, turned to look along `out`, both in the current frame. */
  face(points: readonly Vec[], finish: Finish, out: Vec): void {
    const at = points.map((p) => add(this.frame.o, this.way(p)));
    let n: Vec = [0, 0, 0];
    at.forEach((p, k) => (n = add(n, cross(p, at[(k + 1) % at.length]!))));
    const o = this.way(out);
    const ring = n[0] * o[0] + n[1] * o[1] + n[2] * o[2] < 0 ? [...at].reverse() : at;
    const color = tekColour(finish === "lamp" ? this.lamp : finish);
    const ix = ring.map((p) => this.corner(p, color));
    for (let k = 2; k < ix.length; k++) this.indices.push(ix[0]!, ix[k - 1]!, ix[k]!);
  }

  /**
   * A solid stood on its own y: each ring is the outline moved in and raised, each band between rings in its paint, which
   * may name a finish by the outline's edge. The caps close it at the first ring, looking down, and the last, looking up.
   */
  stack(outline: readonly Pt[], rings: readonly Ring[], top?: Finish, bottom?: Finish): void {
    const n = outline.length;
    const cx = outline.reduce((s, p) => s + p[0], 0) / n, cz = outline.reduce((s, p) => s + p[1], 0) / n;
    const outs = outline.map((a, k) => {
      const b = outline[(k + 1) % n]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const [nx, nz] = [(b[1] - a[1]) / l, (a[0] - b[0]) / l];
      return nx * ((a[0] + b[0]) / 2 - cx) + nz * ((a[1] + b[1]) / 2 - cz) < 0 ? [-nx, -nz] : [nx, nz];
    });
    const level = rings.map(([by, y]) => (by ? inset(outline, by) : outline).map(([x, z]): Vec => [x, y, z]));
    for (let i = 0; i + 1 < rings.length; i++) {
      const [i0, y0, paint = "socket"] = rings[i]!, [i1, y1] = rings[i + 1]!;
      if (i0 === i1 && y0 === y1) continue;
      const lo = level[i]!, hi = level[i + 1]!;
      for (let k = 0; k < n; k++) {
        const e = (k + 1) % n, [ox, oz] = outs[k]!;
        this.face([lo[k]!, lo[e]!, hi[e]!, hi[k]!], typeof paint === "function" ? paint(k) : paint, [ox! * (y1 - y0), i1 - i0, oz! * (y1 - y0)]);
      }
    }
    if (bottom) this.face(level[0]!, bottom, [0, -1, 0]);
    if (top) this.face(level[level.length - 1]!, top, [0, 1, 0]);
  }

  /** A box from `lo` to `hi`, its faces in `finish` but those `sides` names, by "+x", "-y" and so on. */
  box(lo: Vec, hi: Vec, finish: Finish, sides: Partial<Record<string, Finish>> = {}, bottom = false): void {
    const p = (i: number, j: number, k: number): Vec => [i ? hi[0] : lo[0], j ? hi[1] : lo[1], k ? hi[2] : lo[2]];
    const faces: [string, Vec, Vec[]][] = [
      ["+x", [1, 0, 0], [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)]],
      ["-x", [-1, 0, 0], [p(0, 0, 0), p(0, 1, 0), p(0, 1, 1), p(0, 0, 1)]],
      ["+y", [0, 1, 0], [p(0, 1, 0), p(1, 1, 0), p(1, 1, 1), p(0, 1, 1)]],
      ["-y", [0, -1, 0], [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)]],
      ["+z", [0, 0, 1], [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)]],
      ["-z", [0, 0, -1], [p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0)]],
    ];
    for (const [name, out, ring] of faces) if (name !== "-y" || bottom) this.face(ring, sides[name] ?? finish, out);
  }

  done(): SourceLod {
    const n = this.positions.length / 3;
    // Every face is the kit's plain casting, glass or lamp by its colour, as a Tek deck's are (tools/pack/pieces/tek.ts).
    return { positions: Float32Array.from(this.positions), colors: Uint8Array.from(this.colors), indices: Uint32Array.from(this.indices), bones: new Uint8Array(n).fill(FACE_PLAIN) };
  }
}

/** Faces of a chamfered outline in `face`, its cut corners in `corner`. */
const sides = (face: Finish, corner: Finish): Paint => (k) => (k % 2 ? corner : face);

/** The squat base: a gasket foot, chamfered walls, the status ring under a titanium trim, and a sloped top. */
function base(l: Lod, lv: number): void {
  const top = DISH.base.top, out = rect(WALL, WALL, 0.07), walls = sides("socket", "bevel"), slope = sides("cover", "bevel");
  if (lv === 3) return l.stack(out, [[0, Y(0), walls], [0, Y(BELT), "lamp"], [0, Y(BELT + 0.03), slope], [SLOPE, Y(top)]], "socket");
  const rings: Ring[] = lv === 2
    ? [[0, 0, walls], [0, BELT, "lamp"], [0, BELT + 0.015, "titanium"], [0, BELT + 0.03, slope], [SLOPE, top]]
    : [[0.016, 0, "gasket"], [0.016, 0.03, "gasket"], [0, 0.03, walls], [0, BELT, "socket"], [0.004, BELT, "lamp"], [0.004, BELT + 0.015, "socket"],
      [0, BELT + 0.015, "titanium"], [0, BELT + 0.03, slope], [SLOPE, top, "bevel"],
      ...(lv === 0 ? [[SLOPE + 0.012, top, "gasket"], [SLOPE + 0.012, top - 0.006, "gasket"], [SLOPE + 0.018, top - 0.006, "gasket"], [SLOPE + 0.018, top]] as Ring[] : [[SLOPE + 0.012, top]] as Ring[])];
  l.stack(out, rings.map(([i, g, p]) => [i, Y(g), p]), "socket");
  if (lv === 2) {
    l.in(wall([0, 0, 1]), () => l.face(rect(0.13, 0.082, 0, 0, HATCH).map(([x, z]) => [x, 0.004, z]), "cover", [0, 1, 0]));
    for (const s of [-1, 1]) l.in(wall([s, 0, 0]), () => l.face(rect(0.16, 0.06, 0, 0, VENT).map(([x, z]) => [x, 0.004, z]), "gasket", [0, 1, 0]));
    return;
  }
  // The service hatch on the front, under the panel's low edge.
  l.in(wall([0, 0, 1]), () => {
    l.stack(rect(0.15, 0.1, 0.025, 0, HATCH), [[0, 0, "gasket"], [0, 0.004]], "gasket");
    if (lv === 0) {
      l.stack(rect(0.13, 0.082, 0.02, 0, HATCH), [[0, 0.004, "socket"], [0, 0.008, "chamfer"], [0.005, 0.011]], "cover");
      l.box([-0.045, 0.011, HATCH + 0.04], [0.045, 0.014, HATCH + 0.051], "copper", {}, true);
      for (const x of [-0.105, 0.105]) for (const z of [HATCH - 0.062, HATCH + 0.062]) l.box([x - 0.007, 0.011, z - 0.007], [x + 0.007, 0.013, z + 0.007], "titanium");
    } else l.stack(rect(0.13, 0.082, 0, 0, HATCH), [[0, 0.004, "socket"], [0, 0.01]], "cover");
  });
  // Louvred vents on either side.
  for (const s of [-1, 1]) l.in(wall([s, 0, 0]), () => {
    l.stack(rect(0.17, 0.07, 0.02, 0, VENT), [[0, 0, "gasket"], [0, 0.003]], "gasket");
    for (let k = 0; k < 4; k++) {
      const z = VENT - 0.055 + k * 0.032;
      l.box([-0.15, 0.003, z], [0.15, lv === 0 ? 0.011 : 0.008, z + 0.014], "bevel", { "+z": "titanium" }, lv === 0);
    }
  });
  // A data port on the back.
  l.in(wall([0, 0, -1]), () => {
    l.stack(rect(0.09, 0.045, 0.012, 0, 0.12), [[0, 0, "gasket"], [0, 0.004]], "socket");
    if (lv === 0) for (const x of [-0.045, 0, 0.045]) l.stack(rect(0.012, 0.016, 0, x, 0.12), [[0, 0.004, "gasket"], [0, 0.01]], "copper");
  });
}

/** The mast: a flange on the base, a column with dark bands and a cable conduit up its back, and a collar under the head. */
function mast(l: Lod, lv: number): void {
  const foot = DISH.base.top, top = DISH.mast.top;
  if (lv >= 2) return l.box([-0.045, Y(foot), -0.045], [0.045, Y(top), 0.045], "socket", { "+z": "bevel", "-z": "bevel" });
  const n = lv === 0 ? 12 : 8;
  l.stack(circle(0.074, 8), [[0, Y(foot), "titanium"], [0, Y(foot + 0.012), "chamfer"], [0.014, Y(foot + 0.02)]], "bevel");
  l.stack(circle(0.048, n), lv === 0
    ? [[0, Y(foot + 0.02), "socket"], [0, Y(0.505), "gasket"], [0, Y(0.517), "socket"], [0, Y(0.53), "gasket"], [0, Y(0.542), "socket"], [0, Y(top - 0.016)]]
    : [[0, Y(foot + 0.02), "socket"], [0, Y(top - 0.016)]]);
  l.stack(circle(0.068, n), [[0.01, Y(top - 0.017), "chamfer"], [0, Y(top - 0.01), "titanium"], [0, Y(top)]], undefined, "bevel");
  l.box([-0.012, Y(foot + 0.012), -0.066], [0.012, Y(top - 0.015), -0.046], "gasket", { "-z": "socket" });
}

/** The motor head: a turntable drum with the status ring, the yoke's plate and cheeks, the axle and the panel's lug. */
function head(l: Lod, lv: number): void {
  const g0 = DISH.mast.top, plate = g0 + 0.074;
  if (lv === 3) return l.box([-0.1, Y(g0), -0.08], [0.1, Y(PIVOT - 0.01), 0.08], "socket", { "+y": "bevel" });
  if (lv === 2) {
    l.stack(circle(0.11, 8), [[0, Y(g0), "socket"], [0, Y(g0 + 0.022), "lamp"], [0, Y(g0 + 0.04), "socket"], [0, Y(g0 + 0.06)]], "socket");
    l.box([-0.1, Y(g0 + 0.06), -0.04], [0.1, Y(PIVOT + 0.03), 0.04], "bevel", { "+y": "titanium" });
    return;
  }
  const n = lv === 0 ? 20 : 12;
  l.stack(circle(0.11, n), [[0.012, Y(g0), "chamfer"], [0, Y(g0 + 0.012), "socket"], [0, Y(g0 + 0.022), "socket"], [0.003, Y(g0 + 0.022), "lamp"],
    [0.003, Y(g0 + 0.038), "socket"], [0, Y(g0 + 0.038), "socket"], [0, Y(g0 + 0.048), "chamfer"], [0.012, Y(g0 + 0.06)]], "socket");
  l.stack(rect(0.112, 0.075, 0.02), [[0, Y(g0 + 0.06), sides("socket", "bevel")], [0, Y(plate - 0.006), "chamfer"], [0.006, Y(plate)]], "cover");
  // The cheeks rise from the plate and round over the axle; the lug hangs from the panel's back between them.
  const arc = lv === 0 ? 10 : 5, r = DISH.head.top - PIVOT;
  const cheek = hull([[-0.045, plate - PIVOT], [0.045, plate - PIVOT], ...Array.from({ length: arc + 1 }, (_, k): Pt => [r * Math.cos((Math.PI * k) / arc), r * Math.sin((Math.PI * k) / arc)])]);
  for (const s of [-1, 1]) l.in(axle(s * 0.075, s), () => l.stack(cheek, lv === 0 ? [[0.004, 0, "chamfer"], [0, 0.004, "titanium"], [0, 0.026, "chamfer"], [0.004, 0.03]] : [[0, 0, "titanium"], [0, 0.03]], "titanium", "bevel"));
  const reach = GAP - T + 0.012, along = 0.045;
  const seat = (u: number): Pt => [reach * N[2] + u * U[2], reach * N[1] + u * U[1]];
  const lug = hull([seat(along), seat(-along), ...circle(0.03, lv === 0 ? 16 : 8)]);
  l.in(axle(-0.06), () => l.stack(lug, [[0, 0, "cover"], [0, 0.12]], "socket", "socket"));
  l.in(axle(-0.118), () => l.stack(circle(0.016, lv === 0 ? 10 : 6), [[0, 0, "titanium"], [0, 0.236]]));
  for (const s of [-1, 1]) l.in(axle(s * 0.105, s), () => l.stack(circle(0.026, lv === 0 ? 14 : 8), lv === 0 ? [[0, 0, "bevel"], [0, 0.008, "chamfer"], [0.006, 0.013]] : [[0, 0, "bevel"], [0, 0.012]], "copper"));
  // The elevation actuator from the back of the plate up to the panel's back.
  const from: Vec = [0, Y(plate), -0.072];
  const to = add(CENTRE, add(scale(U, 0.13), scale(N, -T)));
  const length = Math.hypot(...sub(to, from));
  l.in(rodFrame(from, to), () => {
    l.box([-0.022, -0.012, -0.016], [0.022, 0.012, 0.016], "bevel");
    l.stack(circle(0.016, lv === 0 ? 10 : 6), [[0, 0.012, "socket"], [0, length * 0.58]], "chamfer");
    l.stack(circle(0.009, lv === 0 ? 8 : 6), [[0, length * 0.58, "titanium"], [0, length]]);
  });
}

/** The panel: a slab with a raised rim, the lamp line round its edge and on the rim, and the grid of array tiles. */
function panel(l: Lod, lv: number): void {
  const out = rect(W, A, lv >= 2 ? 0 : 0.035), floor = T - 0.012;
  l.in(PANEL, () => {
    if (lv === 3) return l.stack(out, [[0, -T, "lamp"], [0, T]], "socket", "socket");
    const rings: Ring[] = lv === 0
      ? [[0, -T, "titanium"], [0, -0.007, "socket"], [0.003, -0.007, "lamp"], [0.003, 0.005, "socket"], [0, 0.005, "titanium"], [0, T - 0.008, "chamfer"],
        [0.008, T, "bevel"], [0.016, T, "lamp"], [0.021, T, "bevel"], [0.03, T, "socket"], [0.03, floor]]
      : lv === 1
        ? [[0, -T, "titanium"], [0, -0.006, "lamp"], [0, 0.006, "titanium"], [0, T - 0.008, "chamfer"], [0.008, T, "bevel"], [0.016, T, "lamp"], [0.021, T, "bevel"], [0.03, T, "socket"], [0.03, floor]]
        : [[0, -T, "lamp"], [0, T, "bevel"], [0.03, T, "socket"], [0.03, floor]];
    l.stack(out, rings, "gasket", "socket");
    // The array: tiles in rows up the face, each with its element.
    const [nx, nz] = lv === 2 ? [8, 4] : [16, 8];
    const px = (2 * (W - 0.03)) / nx, pz = (2 * (A - 0.03)) / nz;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const cx = -W + 0.03 + (i + 0.5) * px, cz = -A + 0.03 + (j + 0.5) * pz;
      const tile = rect(px / 2 - 0.0025, pz / 2 - 0.0025, 0, cx, cz), dot = rect(0.011, 0.011, 0, cx, cz);
      if (lv === 0) {
        l.stack(tile, [[0, floor, "socket"], [0, floor + 0.005, "bevel"], [0.003, floor + 0.008]], "socket");
        l.stack(dot, [[0, floor + 0.008, "gasket"], [0, floor + 0.0095]], "titanium");
      } else {
        l.face(tile.map(([x, z]) => [x, floor + 0.006, z]), "socket", [0, 1, 0]);
        l.face((lv === 2 ? rect(0.02, 0.02, 0, cx, cz) : dot).map(([x, z]) => [x, floor + 0.0075, z]), "titanium", [0, 1, 0]);
      }
    }
  });
  if (lv >= 2) return;
  // The back: two finned electronics pods either side of the yoke, and a spine plate the lug and actuator meet.
  l.in(BACK, () => {
    l.stack(rect(0.075, 0.12, 0.02, 0, 0.04), [[0, 0, "socket"], [0, 0.008]], "bevel");
    for (const s of [-1, 1]) {
      l.stack(rect(0.125, A - 0.06, 0.03, s * 0.255, 0), [[0, 0, "socket"], [0, 0.012, "chamfer"], [0.008, 0.02]], "cover");
      if (lv === 0) for (let k = 0; k < 5; k++) {
        const x = s * (0.165 + k * 0.045);
        l.box([x - 0.002, 0.02, -(A - 0.1)], [x + 0.002, 0.032, A - 0.1], "bevel", { "+y": "titanium" });
      }
    }
  });
}

function levels(lamp: Finish): SourceLod[] {
  return [0, 1, 2, 3].map((lv) => {
    const l = new Lod(lamp);
    base(l, lv);
    mast(l, lv);
    head(l, lv);
    panel(l, lv);
    return l.done();
  });
}

/** The dark dish and the lit one, alike but for the lamp finish. */
export function uplinkMeshes(): SourceMesh[] {
  return [{ id: UPLINK_MESH, lods: levels("membrane") }, { id: UPLINK_MESH_LIT, lods: levels("emitter") }];
}
