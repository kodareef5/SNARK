// Solid profiles use the same cross section for bevels, enamel inserts and their sockets.
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import { ears, inset, type Flat, type Vec } from "./pieces/kit.ts";
import type { SourceLod } from "./write.ts";

const palette = defaultPalette();
const rgb = (r: number, g: number, b: number): number => nearestColour(palette, r, g, b);
export const DOCK = {
  shell: rgb(50, 65, 73),
  blue: rgb(70, 84, 94),
  shadow: rgb(33, 37, 42),
  joint: rgb(39, 37, 34),
  rubber: rgb(23, 23, 27),
  steel: rgb(106, 110, 108),
  edge: rgb(153, 150, 139),
  copper: rgb(145, 91, 56),
  rust: rgb(118, 65, 46),
  orange: rgb(197, 99, 45),
  vermilion: rgb(224, 118, 48),
  ivory: rgb(212, 203, 178),
  glass: rgb(23, 62, 69),
  jade: rgb(49, 134, 130),
  cyan: rgb(112, 226, 216),
  lamp: rgb(255, 213, 143),
} as const;

export type Axis = "x" | "y" | "z";
export type Point = Flat;
type Stage = readonly [depth: number, outline: readonly Point[], side: number];
const point = (axis: Axis, depth: number, [u, v]: Point): Vec => (axis === "x" ? [depth, v, u] : axis === "y" ? [u, depth, v] : [u, v, depth]);

/** A rectangular panel with clipped corners, in the cross section's own coordinates. */
export function panel(u0: number, v0: number, u1: number, v1: number, c: number): Point[] {
  if (c === 0)
    return [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
  return [
    [u0 + c, v0],
    [u1 - c, v0],
    [u1, v0 + c],
    [u1, v1 - c],
    [u1 - c, v1],
    [u0 + c, v1],
    [u0, v1 - c],
    [u0, v0 + c],
  ];
}

export function disc(u: number, v: number, radius: number, n: number): Point[] {
  return Array.from({ length: n }, (_, k) => {
    const a = ((k + 0.5) * 2 * Math.PI) / n;
    return [u + radius * Math.cos(a), v + radius * Math.sin(a)];
  });
}

/** A yoke may turn with the foot while a lens inside it follows the pitch bone. */
export class Castings {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  readonly bones: number[] = [];
  readonly indices: number[] = [];
  private readonly byCorner = new Map<string, number>();
  bone = 0;

  readonly level: number;
  private readonly scale: Vec;

  constructor(level: number, scale: Vec = [1, 1, 1]) {
    this.level = level;
    this.scale = scale;
  }

  private vertex(p: Vec, paint: number): number {
    const key = `${p.map((v) => Math.round(v * 1e6)).join(",")}/${paint}/${this.bone}`;
    let at = this.byCorner.get(key);
    if (at !== undefined) return at;
    at = this.colors.length;
    this.byCorner.set(key, at);
    this.positions.push(p[0] * this.scale[0], p[1] * this.scale[1], p[2] * this.scale[2]);
    this.colors.push(paint);
    this.bones.push(this.bone);
    return at;
  }

  loft(axis: Axis, stages: readonly Stage[], face: number, rear = face): void {
    const first = stages[0]![1];
    let area = 0;
    for (let k = 0; k < first.length; k++) {
      const [u, v] = first[k]!,
        q = first[(k + 1) % first.length]!;
      area += u * q[1] - v * q[0];
    }
    const reverse = area < 0 !== (axis !== "z");
    const cap = (s: Stage, front: boolean, paint: number): void => {
      const verts = s[1].map((p) => this.vertex(point(axis, s[0], p), paint));
      const tris = ears(s[1]);
      for (let i = 0; i < tris.length; i += 3) {
        const a = tris[i]!,
          b = tris[i + 1]!,
          c = tris[i + 2]!;
        this.indices.push(verts[a]!, verts[front !== reverse ? b : c]!, verts[front !== reverse ? c : b]!);
      }
    };
    for (let j = 1; j < stages.length; j++) {
      const a = stages[j - 1]!,
        b = stages[j]!,
        finish = a[2];
      const lower = a[1].map((p) => this.vertex(point(axis, a[0], p), finish));
      const upper = b[1].map((p) => this.vertex(point(axis, b[0], p), finish));
      for (let k = 0; k < lower.length; k++) {
        const next = (k + 1) % lower.length;
        const p = lower[k]!,
          q = lower[next]!,
          r = upper[next]!,
          s = upper[k]!;
        if (reverse) this.indices.push(p, r, q, p, s, r);
        else this.indices.push(p, q, r, p, r, s);
      }
    }
    cap(stages[0]!, false, rear);
    cap(stages[stages.length - 1]!, true, face);
  }

  casting(axis: Axis, lo: number, hi: number, outline: readonly Point[], face: number, bevel: number, lip: number, wall = face): void {
    if (this.level === 2 || lip === 0)
      return this.loft(
        axis,
        [
          [lo, outline, wall],
          [hi, outline, wall],
        ],
        face,
      );
    const lipDepth = Math.min(lip, (hi - lo) * 0.36);
    const cap = inset(outline, lip);
    this.loft(
      axis,
      [
        [lo, cap, bevel],
        [lo + lipDepth, outline, wall],
        [hi - lipDepth, outline, bevel],
        [hi, cap, bevel],
      ],
      face,
    );
  }

  wheel(
    axis: Axis,
    u: number,
    v: number,
    stages: readonly (readonly [depth: number, radius: number, paint: number])[],
    n: number,
    face: number,
  ): void {
    this.loft(
      axis,
      stages.map(([d, r, paint]) => [d, disc(u, v, r, n), paint]),
      face,
    );
  }

  patch(points: readonly Vec[], paint: number, outward: Vec): void {
    const [a, b, c] = points;
    const ux = b![0] - a![0],
      uy = b![1] - a![1],
      uz = b![2] - a![2];
    const vx = c![0] - a![0],
      vy = c![1] - a![1],
      vz = c![2] - a![2];
    const facing = (uy * vz - uz * vy) * outward[0] + (uz * vx - ux * vz) * outward[1] + (ux * vy - uy * vx) * outward[2];
    const verts = points.map((p) => this.vertex(p, paint));
    for (let k = 2; k < verts.length; k++) this.indices.push(verts[0]!, verts[facing > 0 ? k - 1 : k]!, verts[facing > 0 ? k : k - 1]!);
  }

  annulus(u: number, v: number, depth: number, outer: number, inner: number, paint: number, n: number): void {
    const a = disc(u, v, outer, n).map((p) => this.vertex(point("z", depth, p), paint));
    const b = disc(u, v, inner, n).map((p) => this.vertex(point("z", depth, p), paint));
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      this.indices.push(a[k]!, a[j]!, b[j]!, a[k]!, b[j]!, b[k]!);
    }
  }

  /** Chips lie within a face and follow its exposed edge in short, uneven runs. */
  chips(axis: Axis, depth: number, outline: readonly Point[], amount: number, seed: number, colour = DOCK.steel): void {
    if (this.level !== 0) return;
    let area = 0;
    for (const [k, a] of outline.entries()) {
      const b = outline[(k + 1) % outline.length]!;
      area += a[0] * b[1] - a[1] * b[0];
    }
    const outward = point(axis, Math.sign(depth), [0, 0]);
    let state = seed;
    const rand = (): number => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
    for (let k = 0; k < outline.length; k++) {
      const a = outline[k]!,
        b = outline[(k + 1) % outline.length]!;
      const dx = b[0] - a[0],
        dy = b[1] - a[1],
        length = Math.hypot(dx, dy);
      if (length < amount * 4) continue;
      for (let j = 0; j < 2; j++) {
        const start = 0.08 + rand() * 0.7,
          len = (amount * (0.75 + rand() * 2.7)) / length;
        const width = (Math.sign(area) * amount * (0.22 + rand() * 0.65)) / length;
        const at = (along: number, inward: number): Vec => point(axis, depth, [a[0] + dx * along - dy * inward, a[1] + dy * along + dx * inward]);
        this.patch([at(start, 0), at(start + len, 0), at(start + 0.32 * len, width)], colour, outward);
      }
    }
  }

  done(): SourceLod {
    return {
      positions: Float32Array.from(this.positions),
      colors: Uint8Array.from(this.colors),
      bones: Uint8Array.from(this.bones),
      indices: Uint32Array.from(this.indices),
    };
  }
}
