// The Tek transport deck seats four projectors in its outer bevel.
import { meet, type Pt } from "../../content/breaks/geometry.ts";
import { TEK_JAW } from "../../content/building/tek-wall.ts";
import { PAD } from "../../content/items/teleporter.ts";
import { FACE_PLAIN } from "../../client/core/render/piece-fit.ts";
import { inset } from "./pieces/kit.ts";
import { tekColour } from "./pieces/tek.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

export const PAD_MESH = "core:teleporter_pad";
export const PAD_MESH_ON = "core:teleporter_pad_on";

type Vec = readonly [number, number, number];
const UP: Vec = [0, 1, 0];
type Finish = "alloy" | "bevel" | "cover" | "membrane" | "lens" | "emitter" | "titanium" | "socket" | "gasket" | "copper" | "chamfer";

const TAU = Math.PI * 2;
/** Heights over the ground, as the content gives them, to the mesh's frame, whose origin is PAD.half up. */
const Y = (g: number): number => g - PAD.half;

/** A level as it is put together: corners shared by faces of one finish, and triangles. */
class Lod {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];
  private readonly seen = new Map<string, number>();

  private corner(p: Vec, color: number): number {
    const key = `${color}:${Math.round(p[0] * 1e4)}:${Math.round(p[1] * 1e4)}:${Math.round(p[2] * 1e4)}`;
    let at = this.seen.get(key);
    if (at === undefined) {
      at = this.positions.length / 3;
      this.positions.push(p[0], p[1], p[2]);
      this.colors.push(color);
      this.seen.set(key, at);
    }
    return at;
  }

  /** A flat face of corners in order round it, turned to look along `out`. */
  face(points: readonly Vec[], finish: Finish, out: Vec): void {
    const [a, b, c] = points as [Vec, Vec, Vec];
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    const ring = n[0]! * out[0] + n[1]! * out[1] + n[2]! * out[2] < 0 ? [...points].reverse() : points;
    const color = tekColour(finish);
    const at = ring.map((p) => this.corner(p, color));
    for (let k = 2; k < at.length; k++) this.indices.push(at[0]!, at[k - 1]!, at[k]!);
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

const R = PAD.radius;
const DECK = PAD.deck;
const SECTORS = [96, 48, 24, 16] as const;

function circle(r: number, count: number): Pt[] {
  return Array.from({ length: count }, (_, k) => {
    const a = (k + 0.5) * TAU / count;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
}

/** Bands use the walked bevel's profile, with a phosphor seam exactly on the boarding boundary. */
function rim(l: Lod, n: number, lit: Finish, coarse: boolean): void {
  // The outer lip contains the gather circle even at the middle of a distant polygon edge.
  const outside = (R + 0.038) / Math.cos(Math.PI / n);
  const rings: [number, number, Finish][] = [
    [0, DECK - 0.048, "gasket"], [R - 0.31, DECK - 0.048, "bevel"],
    [R - 0.23, DECK, "socket"], [R - 0.038, DECK, lit],
    [outside, DECK, "socket"], [PAD.rim, DECK, "bevel"],
    [PAD.knee, PAD.kneeUp, "socket"], [PAD.foot, 0, "gasket"], [PAD.foot, -0.25, "gasket"],
  ];
  if (coarse) {
    rings.splice(1, 2);
    rings[0] = [0, DECK, "alloy"];
  }
  for (let i = 1; i < rings.length; i++) {
    const [r0, h0, finish] = rings[i - 1]!, [r1, h1] = rings[i]!;
    const inner = circle(r0, n).map(([x, z]): Vec => [x, Y(h0), z]);
    const outer = circle(r1, n).map(([x, z]): Vec => [x, Y(h1), z]);
    for (let k = 0; k < n; k++) {
      const end = (k + 1) % n;
      const normal: Vec = r0 === r1 ? [outer[k]![0], 0, outer[k]![2]] : UP;
      if (r0 === 0) l.face([inner[k]!, outer[k]!, outer[end]!], finish, normal);
      else l.face([inner[k]!, inner[end]!, outer[end]!, outer[k]!], finish, normal);
    }
  }
}

/** The cap shares a bevel with each edge of its seat. Both outlines go around the same way. */
function casting(l: Lod, seat: readonly Pt[], cap: readonly Pt[], low: number, high: number, face: Finish, edge: Finish, ramp = false): void {
  const y = (x: number, z: number, h: number): number => Y(h - (ramp ? (Math.hypot(x, z) - PAD.rim) * (DECK - PAD.kneeUp) / (PAD.knee - PAD.rim) : 0));
  const from = seat.map(([x, z]): Vec => [x, y(x, z, low), z]);
  const to = cap.map(([x, z]): Vec => [x, y(x, z, high), z]);
  l.face(to, face, UP);
  for (let k = 0; k < to.length; k++) {
    const next = (k + 1) % to.length;
    l.face([from[k]!, from[next]!, to[next]!, to[k]!], edge, UP);
  }
}

function cutBox(x0: number, z0: number, x1: number, z1: number, cut: number): Pt[] {
  return [[x0 + cut, z0], [x1 - cut, z0], [x1, z0 + cut], [x1, z1 - cut],
    [x1 - cut, z1], [x0 + cut, z1], [x0, z1 - cut], [x0, z0 + cut]];
}

/** Broad paired armour plates incline their joints toward the terminal's service spine. */
function plates(l: Lod, n: number, level: number): void {
  const boundary = circle(R - 0.29, n);
  const plate = (outline: Pt[], finish: Finish): void => {
    const seat = meet(outline, boundary);
    if (seat.length === 0) return;
    const cap = inset(seat, level === 0 ? 0.035 : 0.025);
    casting(l, seat, cap, DECK - 0.037, DECK, finish, "bevel");
  };
  if (level === 2) {
    for (const [left, right, finish] of [[-R, -1.17, "alloy"], [-1.13, 1.13, "socket"], [1.17, R, "alloy"]] as const) {
      plate(cutBox(left, -R, right, R, 0.2), finish);
    }
    return;
  }
  const gap = 0.032, pitch = 3.4;
  for (let row = -4; row <= 3; row++) {
    const z = row * pitch + 0.8, end = z + pitch;
    plate(cutBox(-1.13, z + gap, 1.13, end - gap, 0.22), "socket");
    if (level === 0 && Math.abs(z + 0.4) < R - 0.8) {
      const handle = cutBox(-0.32, z + 0.29, 0.32, z + 0.415, 0.045);
      casting(l, handle, inset(handle, 0.014), DECK, DECK + 0.012, "gasket", "cover");
    }
    for (const side of [-1, 1]) {
      const elbow = row % 2 === 0 ? 5.9 : 7.8;
      for (const [x0, x1] of [[1.17, elbow - gap], [elbow + gap, R + 0.1]] as const) {
        const tile = cutBox(x0, z + gap, x1, end - gap, 0.15).map(([x, y]): Pt =>
          [side * x, y + 0.19 * (x - 1.17)]);
        plate(side === 1 ? tile : tile.reverse(), "alloy");
      }
    }
  }
}

function projector(l: Lod, quarter: number, level: number, lit: Finish): void {
  const ca = Math.cos(quarter * Math.PI / 2), sa = Math.sin(quarter * Math.PI / 2);
  const outline = (points: readonly Pt[]): Pt[] => points.map(([u, r]) => [ca * u + sa * r, ca * r - sa * u]);
  const part = (points: Pt[], low: number, high: number, cut: number, finish: Finish, edge: Finish): void => {
    const seat = outline(points);
    casting(l, seat, inset(seat, cut), low, high, finish, edge);
  };
  if (level === 3) {
    const saddle = outline(cutBox(-1.35, 12.24, 1.35, 13.22, 0.22));
    l.face(saddle.map(([x, z]) => [x, Y(DECK + 0.025), z]), "cover", UP);
    const lens = outline([[-0.55, 12.42], [0.55, 12.42], [0.48, 12.59], [-0.48, 12.59]]);
    l.face(lens.map(([x, z]) => [x, Y(DECK + 0.035), z]), lit, UP);
    return;
  }
  // The saddle rises from the outer bevel and supports both jaws clear of the glass.
  part(cutBox(-2.11, 12.19, 2.11, 13.28, 0.36), 0.095, DECK + 0.022, 0.085, "socket", "cover");
  const optic = cutBox(-1.09, 12.26, 1.09, 12.83, 0.18);
  part(optic, DECK + 0.022, DECK + 0.035, 0.035, "membrane", "gasket");
  part(cutBox(-0.79, 12.44, 0.79, 12.52, 0.025), DECK + 0.035, DECK + 0.041, 0.012, lit, "socket");
  if (level >= 2) return;
  for (const hand of [-1, 1]) {
    const jaw = (profile: readonly Pt[]): Pt[] => outline(profile.map(([run, across]) =>
      [hand * (0.58 + 0.38 * run + 5.6 * across), 13.18 - 1.14 * run]));
    casting(l, jaw(TEK_JAW.foot), jaw(TEK_JAW.cap), DECK + 0.025, DECK + 0.192, "socket", "titanium");
    if (level === 0) {
      const keyway: Pt[] = [[0.23, 0.122], [0.31, 0.155], [0.34, 0.145], [0.26, 0.113]];
      const slot = jaw(keyway);
      casting(l, slot, inset(slot, 0.005), DECK + 0.192, DECK + 0.202, "gasket", "bevel");
    }
  }
  if (level === 0) {
    part(cutBox(-0.42, 12.81, 0.42, 13.10, 0.06), DECK + 0.022, DECK + 0.045, 0.035, "gasket", "bevel");
    for (const offset of [-0.22, 0, 0.22]) {
      part(cutBox(offset - 0.032, 12.86, offset + 0.032, 13.05, 0.02), DECK + 0.045, DECK + 0.054, 0.008, "copper", "socket");
    }
  }
}

/** Each removable rim cover has a recessed bank of heat vents between projectors. */
function vents(l: Lod): void {
  for (let k = 0; k < 8; k++) {
    const a = (k + 0.5) * TAU / 8, ca = Math.cos(a), sa = Math.sin(a);
    const cover = (u0: number, r0: number, u1: number, r1: number, chamfer: number, low: number, high: number, finish: Finish): void => {
      const seat: Pt[] = cutBox(u0, r0, u1, r1, chamfer).map(([u, r]) => [ca * u + sa * r, ca * r - sa * u]);
      casting(l, seat, inset(seat, 0.018), DECK + low, DECK + high, finish, "bevel", true);
    };
    cover(-1.19, 12.49, 1.19, 13.18, 0.17, 0.003, 0.038, "socket");
    for (const v of [12.62, 12.79, 12.96]) {
      cover(-0.86, v, 0.86, v + 0.087, 0.038, 0.038, 0.052, "gasket");
    }
  }
}

/** The terminal post on the bevel at +Z: a plinth, a column with a lit strip toward the middle, a steel collar and a sloped console. */
function post(l: Lod, level: number, lit: Finish): void {
  const z = PAD.post.at, d = PAD.post.depth, w = PAD.post.half;
  if (level >= 3) return void l.box([-w, Y(0), z - d], [w, Y(2 * PAD.half), z + d], "socket");
  l.box([-w, Y(-0.05), z - d], [w, Y(0.42), z + d], "socket", { "+y": "chamfer" });
  if (level === 2) return void l.box([-0.3, Y(0.42), z - 0.3], [0.3, Y(2 * PAD.half - 0.1), z + 0.3], "cover", { "-z": "membrane" });
  l.box([-0.26, Y(0.42), z - 0.18], [0.26, Y(1.06), z + 0.2], "socket");
  l.box([-0.16, Y(0.52), z - 0.195], [0.16, Y(0.98), z - 0.18], "membrane");
  if (level === 0) l.box([-0.03, Y(0.56), z - 0.205], [0.03, Y(0.94), z - 0.195], lit);
  l.box([-0.3, Y(1.02), z - 0.22], [0.3, Y(1.08), z + 0.24], "bevel");
  // The console: its top slopes down toward the middle, its screen on the slope.
  const f = z - 0.32, b = z + 0.32, lo = Y(1.08), front = Y(1.22), back = Y(2 * PAD.half);
  const p = (x: number, y: number, zz: number): Vec => [x, y, zz];
  const sides: [Vec[], Vec][] = [
    [[p(-0.4, lo, f), p(0.4, lo, f), p(0.4, front, f), p(-0.4, front, f)], [0, 0, -1]],
    [[p(-0.4, lo, b), p(0.4, lo, b), p(0.4, back, b), p(-0.4, back, b)], [0, 0, 1]],
    [[p(-0.4, lo, f), p(-0.4, lo, b), p(-0.4, back, b), p(-0.4, front, f)], [-1, 0, 0]],
    [[p(0.4, lo, f), p(0.4, lo, b), p(0.4, back, b), p(0.4, front, f)], [1, 0, 0]],
    [[p(-0.4, lo, f), p(0.4, lo, f), p(0.4, lo, b), p(-0.4, lo, b)], [0, -1, 0]],
  ];
  for (const [ring, out] of sides) l.face(ring, out[0] !== 0 ? "titanium" : "cover", out);
  const slope = (x: number, t: number, lift: number): Vec => {
    const len = Math.hypot(b - f, back - front), ny = (b - f) / len, nz = -(back - front) / len;
    return [x, front + (back - front) * t + ny * lift, f + (b - f) * t + nz * lift];
  };
  const up: Vec = [0, 0.9, -0.4];
  l.face([slope(-0.4, 0, 0), slope(0.4, 0, 0), slope(0.4, 1, 0), slope(-0.4, 1, 0)], "cover", up);
  if (level === 1) return void l.face([slope(-0.32, 0.12, 0.006), slope(0.32, 0.12, 0.006), slope(0.32, 0.9, 0.006), slope(-0.32, 0.9, 0.006)], "membrane", up);
  // The screen, a little proud of the slope, with the lit edge along its foot.
  const screen = (x: number, t0: number, t1: number, lift: number, finish: Finish): void => {
    const top = [slope(-x, t0, lift), slope(x, t0, lift), slope(x, t1, lift), slope(-x, t1, lift)];
    l.face(top, finish, up);
    const base = [slope(-x, t0, 0), slope(x, t0, 0), slope(x, t1, 0), slope(-x, t1, 0)];
    for (let k = 0; k < 4; k++) l.face([base[k]!, base[(k + 1) % 4]!, top[(k + 1) % 4]!, top[k]!], "chamfer", [[0, -0.4, -0.9], [1, 0, 0], [0, 0.4, 0.9], [-1, 0, 0]][k] as unknown as Vec);
  };
  screen(0.32, 0.12, 0.9, 0.012, "membrane");
  screen(0.26, 0.15, 0.2, 0.018, lit);
}

function levels(lit: Finish): SourceLod[] {
  return SECTORS.map((n, level) => {
    const l = new Lod();
    rim(l, n, lit === "emitter" ? lit : "titanium", level === 3);
    if (level !== 3) plates(l, n, level);
    for (let q = 0; q < 4; q++) projector(l, q, level, lit);
    if (level === 0) vents(l);
    post(l, level, lit);
    return l.done();
  });
}

/** Power brings up the narrow boarding seam, projector apertures and terminal indicator. */
export function teleporterMeshes(): SourceMesh[] {
  return [{ id: PAD_MESH, lods: levels("lens") }, { id: PAD_MESH_ON, lods: levels("emitter") }];
}
