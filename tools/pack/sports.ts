import { SPORT_BALLS } from "../../content/items/sports.ts";
import { B_PROP_R, HUMAN } from "../../shared/anim/human.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import { lying } from "./lying.ts";
import { type SourceLod, type SourceMesh } from "./write.ts";

type Point = [number, number, number];
const tau = 2 * Math.PI;
const palette = defaultPalette();
const paint = (r: number, g: number, b: number) => nearestColour(palette, r, g, b);
const orange = paint(201, 88, 34),
  yellow = paint(201, 227, 50),
  blue = paint(47, 68, 130);
const ivory = paint(236, 225, 202),
  seam = paint(36, 29, 28),
  red = paint(174, 43, 39);
const panels = [red, ivory, paint(240, 188, 35), ivory, paint(45, 133, 188), ivory];
const unit = (x: number, y: number, z: number): Point => {
  const n = Math.hypot(x, y, z);
  return [x / n, y / n, z / n];
};
const surface = (a: number, b: number): Point => [Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)];
const mix = (a: Point, b: Point, t: number): Point =>
  unit(a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t, a[2] * (1 - t) + b[2] * t);

class Skin {
  readonly p: number[] = [];
  readonly c: number[] = [];
  readonly i: number[] = [];
  readonly radius: number;
  constructor(radius: number) { this.radius = radius; }
  vertex(p: Point, color: number, lift = 1): number {
    this.p.push(p[0] * this.radius * lift, p[1] * this.radius * lift, p[2] * this.radius * lift);
    return this.c.push(color) - 1;
  }
  face(a: number, b: number, c: number): void {
    this.i.push(a, b, c);
  }
  /** A pair of edges follows the marking around the curved surface. */
  ribbon(steps: number, path: (t: number, side: number) => Point, color: number, lift = 1.004): void {
    let left = this.vertex(path(0, -1), color, lift),
      right = this.vertex(path(0, 1), color, lift);
    for (let i = 1; i <= steps; i++) {
      const a = this.vertex(path(i / steps, -1), color, lift),
        b = this.vertex(path(i / steps, 1), color, lift);
      this.face(left, right, a);
      this.face(a, right, b);
      this.face(a, right, left);
      this.face(b, right, a);
      left = a;
      right = b;
    }
  }
  lod(): SourceLod {
    return { positions: Float32Array.from(this.p), colors: Uint8Array.from(this.c), indices: Uint32Array.from(this.i) };
  }
}

/** The twelve original vertices become pentagons. Each triangular face becomes a hexagon. */
function soccer(s: Skin, n: number): void {
  const phi = (1 + Math.sqrt(5)) / 2,
    v: Point[] = [];
  for (const a of [-1, 1]) for (const b of [-phi, phi]) v.push(unit(0, a, b), unit(a, b, 0), unit(b, 0, a));
  const edge = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1.1;
  const panel = (center: Point, rim: Point[], color: number) => {
    const top = s.vertex(center, color);
    let ring: number[] = [];
    for (let row = 1; row <= n; row++) {
      const next: number[] = [];
      for (let k = 0; k < rim.length; k++) {
        for (let j = 0; j < n; j++) {
          const p = mix(center, mix(rim[k]!, rim[(k + 1) % rim.length]!, j / n), 0.968 * row / n);
          next.push(s.vertex(p, color));
        }
      }
      for (let k = 0; k < next.length; k++) {
        const k1 = (k + 1) % next.length;
        if (row === 1) s.face(top, next[k]!, next[k1]!);
        else {
          s.face(ring[k]!, next[k]!, next[k1]!);
          s.face(ring[k]!, next[k1]!, ring[k1]!);
        }
      }
      ring = next;
    }
    // Each seam has its own vertices so a dark corner cannot colour a pale panel triangle.
    const lip: number[] = [], edge: number[] = [];
    for (let k = 0; k < rim.length; k++) {
      for (let j = 0; j < n; j++) {
        const p = mix(rim[k]!, rim[(k + 1) % rim.length]!, j / n);
        lip.push(s.vertex(mix(center, p, 0.968), seam));
        edge.push(s.vertex(p, seam, 0.989));
      }
    }
    for (let k = 0; k < lip.length; k++) {
      const k1 = (k + 1) % lip.length;
      s.face(lip[k]!, edge[k]!, edge[k1]!);
      s.face(lip[k]!, edge[k1]!, lip[k1]!);
    }
  };
  for (let a = 0; a < v.length; a++) {
    const p = v[a]!,
      neighbors = v.filter((q) => q !== p && edge(p, q));
    const u = unit(p[2], 0, -p[0]),
      w: Point = [p[1] * u[2] - p[2] * u[1], p[2] * u[0] - p[0] * u[2], p[0] * u[1] - p[1] * u[0]];
    const angle = (q: Point) => Math.atan2(q[0] * w[0] + q[1] * w[1] + q[2] * w[2], q[0] * u[0] + q[1] * u[1] + q[2] * u[2]);
    neighbors.sort((b, c) => angle(b) - angle(c));
    panel(
      p,
      neighbors.map((q) => mix(p, q, 1 / 3)),
      seam,
    );
    for (let b = a + 1; b < v.length; b++)
      for (let c = b + 1; c < v.length; c++) {
        const q = v[b]!,
          r = v[c]!;
        if (!edge(p, q) || !edge(q, r) || !edge(r, p)) continue;
        const center = unit(p[0] + q[0] + r[0], p[1] + q[1] + r[1], p[2] + q[2] + r[2]);
        const rim = [
          mix(p, q, 1 / 3),
          mix(q, p, 1 / 3),
          mix(q, r, 1 / 3),
          mix(r, q, 1 / 3),
          mix(r, p, 1 / 3),
          mix(p, r, 1 / 3),
        ];
        const ax = q[0] - p[0],
          ay = q[1] - p[1],
          az = q[2] - p[2],
          bx = r[0] - p[0],
          by = r[1] - p[1],
          bz = r[2] - p[2];
        if ((ay * bz - az * by) * p[0] + (az * bx - ax * bz) * p[1] + (ax * by - ay * bx) * p[2] < 0) rim.reverse();
        panel(center, rim, ivory);
      }
  }
}

function makeSkin(name: string, radius: number, steps: number): SourceLod {
  const s = new Skin(radius);
  if (name === "soccer_ball") {
    soccer(s, steps >= 30 ? 4 : 2);
    return s.lod();
  }
  const rows = steps / 2;
  const base = name === "basketball" ? orange : name === "baseball" ? ivory : name === "tennis_ball" ? yellow : blue;
  for (let j = 0; j < steps; j++) {
    const shade = name === "beach_ball" ? panels[Math.floor((j * 6) / steps)]! : base;
    const first = s.c.length;
    for (let i = 0; i <= rows; i++)
      for (const k of [j, j + 1]) s.vertex(surface((tau * k) / steps, Math.PI * (i / rows - 0.5)), shade);
    for (let i = 0; i < rows; i++) {
      const k = first + 2 * i;
      if (i > 0) s.face(k, k + 2, k + 1);
      if (i + 1 < rows) s.face(k + 1, k + 2, k + 3);
    }
  }
  if (name === "basketball") {
    for (const shift of [0, Math.PI / 2])
      s.ribbon(
        steps,
        (t, d) => {
          const a = tau * t,
            w = 0.017 * d;
          return unit(
            Math.cos(a) * Math.cos(shift) - w * Math.sin(shift),
            Math.sin(a),
            Math.cos(a) * Math.sin(shift) + w * Math.cos(shift),
          );
        },
        seam,
      );
    for (const side of [-1, 1])
      s.ribbon(steps, (t, d) => surface(t * tau, side * (0.66 + 0.3 * Math.cos(2 * t * tau)) + 0.018 * d), seam);
  } else if (name === "baseball" || name === "tennis_ball") {
    const curve = (a: number) => 0.63 * Math.cos(2 * a);
    s.ribbon(
      2 * steps,
      (t, d) => surface(t * tau, curve(t * tau) + d * (name === "baseball" ? 0.016 : 0.055)),
      name === "baseball" ? red : ivory,
    );
    if (name === "baseball" && steps >= 30)
      for (let j = 0; j < 44; j++)
        for (const d of [-1, 1]) {
          s.ribbon(
            3,
            (t, k) => {
              const a = (tau * j) / 44 + t * 0.045 + k * 0.009;
              return surface(a, curve(a) + d * (0.014 + 0.075 * t));
            },
            red,
            1.008,
          );
        }
  } else if (name === "bowling_ball") {
    for (const [a, b, r] of [
      [0.84, 0.66, 0.115],
      [1.17, 0.66, 0.115],
      [1.0, 0.29, 0.15],
    ]) {
      const pole = s.vertex(surface(a!, b!), seam, 1.009);
      const rim = Array.from({ length: 16 }, (_, i) =>
        s.vertex(surface(a! + r! * Math.cos((tau * i) / 16), b! + r! * Math.sin((tau * i) / 16)), seam, 1.012),
      );
      for (let i = 0; i < 16; i++) s.face(pole, rim[(i + 1) % 16]!, rim[i]!);
    }
  }
  return s.lod();
}

export function sportsMeshes(): SourceMesh[] {
  const meshes: SourceMesh[] = [];
  for (const ball of SPORT_BALLS) {
    const id = "core:" + ball.name;
    const lods = [36, 12].map((n) => makeSkin(ball.name, ball.radius, n));
    const held: SourceMesh = {
      id,
      skeleton: HUMAN.id,
      lods: lods.map((l) => ({ ...l, bones: new Uint8Array(l.colors.length).fill(B_PROP_R) })),
    };
    meshes.push(held, { id: id + "/world", lods }, lying(held, id + "/dropped"));
  }
  for (const [id, radius] of [["core:throw_dot", .023], ["core:throw_contact", .058]] as const) {
    meshes.push({ id, lods: [makeSkin("marker", radius, 8)] });
  }
  return meshes;
}
