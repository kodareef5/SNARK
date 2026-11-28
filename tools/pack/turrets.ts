// The turrets' heads as code makes them (content/items/turrets.ts), and the see-through sphere a turret's reach is shown
// by. A head is one mesh on two bones: bone 0 the ring that turns on the base, bone 1 the gun that pitches in it. Its
// origin is the mount's pivot, +Z the way it faces at rest, and the gun turns about the trunnion, as high over the pivot
// as the muzzle is, so its barrel ends at the muzzle (client/core/render/passes/mounts.ts poses both bones).
// Three levels each, of about 400, 120 and 40 triangles; the coarsest is drawn rigid on low poly, turned only.

import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

/** The reach's sphere, which the mounts' pass draws by this id. */
export const MOUNT_RANGE_MESH = "core:turret_range";

const PALETTE = defaultPalette();
const colour = (r: number, g: number, b: number): number => nearestColour(PALETTE, r, g, b);

const RING = 0;
const GUN = 1;

/** A level as it is put together: corners, their colours and bones, and triangles. */
class Lod {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  readonly bones: number[] = [];
  readonly indices: number[] = [];

  private corner(x: number, y: number, z: number, color: number, bone: number): number {
    this.positions.push(x, y, z);
    this.colors.push(color);
    this.bones.push(bone);
    return this.positions.length / 3 - 1;
  }

  /** A box about (cx, cy, cz), its faces turned out. */
  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, color: number, bone: number): this {
    const faces: [number[], number[], number[]][] = [
      [[hx, -hy, -hz], [0, 2 * hy, 0], [0, 0, 2 * hz]],
      [[-hx, -hy, hz], [0, 2 * hy, 0], [0, 0, -2 * hz]],
      [[-hx, hy, -hz], [0, 0, 2 * hz], [2 * hx, 0, 0]],
      [[-hx, -hy, hz], [0, 0, -2 * hz], [2 * hx, 0, 0]],
      [[hx, -hy, hz], [0, 2 * hy, 0], [-2 * hx, 0, 0]],
      [[-hx, -hy, -hz], [0, 2 * hy, 0], [2 * hx, 0, 0]],
    ];
    for (const [o, u, v] of faces) {
      const x = cx + o[0]!, y = cy + o[1]!, z = cz + o[2]!;
      const a = this.corner(x, y, z, color, bone);
      const b = this.corner(x + u[0]!, y + u[1]!, z + u[2]!, color, bone);
      const c = this.corner(x + u[0]! + v[0]!, y + u[1]! + v[1]!, z + u[2]! + v[2]!, color, bone);
      const d = this.corner(x + v[0]!, y + v[1]!, z + v[2]!, color, bone);
      this.indices.push(a, b, c, a, c, d);
    }
    return this;
  }

  /** A closed tube of `sides` about the Y axis through (cx, cz), from y0 up to y1. */
  upright(cx: number, cz: number, y0: number, y1: number, r: number, sides: number, color: number, bone: number): this {
    return this.tube((a, h) => [cx + Math.sin(a) * r, h === 0 ? y0 : y1, cz + Math.cos(a) * r], sides, color, bone);
  }

  /** A closed tube of `sides` about the Z axis through (cx, cy), from z0 forward to z1. */
  along(cx: number, cy: number, z0: number, z1: number, r: number, sides: number, color: number, bone: number): this {
    return this.tube((a, h) => [cx + Math.sin(a) * r, cy + Math.cos(a) * r, h === 0 ? z1 : z0], sides, color, bone);
  }

  /** A closed tube: `at(angle, 0)` its first end's rim, `at(angle, 1)` its other's, turning the first end's way out. */
  private tube(at: (a: number, h: number) => number[], sides: number, color: number, bone: number): this {
    const lo: number[] = [], hi: number[] = [];
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2 + Math.PI / sides;
      lo.push(this.corner(...(at(a, 0) as [number, number, number]), color, bone));
      hi.push(this.corner(...(at(a, 1) as [number, number, number]), color, bone));
    }
    for (let s = 0; s < sides; s++) {
      const n = (s + 1) % sides;
      this.indices.push(lo[s]!, lo[n]!, hi[n]!, lo[s]!, hi[n]!, hi[s]!);
    }
    for (let s = 1; s + 1 < sides; s++) {
      this.indices.push(hi[0]!, hi[s]!, hi[s + 1]!);
      this.indices.push(lo[0]!, lo[s + 1]!, lo[s]!);
    }
    return this;
  }

  done(): SourceLod {
    return { positions: Float32Array.from(this.positions), colors: Uint8Array.from(this.colors), indices: Uint32Array.from(this.indices), bones: Uint8Array.from(this.bones) };
  }
}

/** A head's measures: the ring's radius, the trunnion over the pivot, the muzzle ahead of it, and its colours. */
interface Head {
  id: string;
  ring: number;
  up: number;
  ahead: number;
  body: number;
  dark: number;
  mark: number;
}

const AUTO: Head = { id: "core:turret_auto_head", ring: 0.3, up: 0.1, ahead: 0.55, body: colour(150, 156, 162), dark: colour(52, 56, 62), mark: colour(226, 140, 40) };
const HEAVY: Head = { id: "core:turret_heavy_head", ring: 0.4, up: 0.15, ahead: 0.8, body: colour(124, 130, 98), dark: colour(46, 50, 42), mark: colour(206, 60, 44) };
const TEK: Head = { id: "core:turret_tek_head", ring: 0.32, up: 0.1, ahead: 0.6, body: colour(222, 226, 232), dark: colour(30, 32, 38), mark: colour(90, 220, 255) };

/** The ring and its yoke, whose arms hold the gun's trunnion. */
function ring(l: Lod, h: Head, sides: number): void {
  const yoke = h.ring * 0.58;
  if (sides < 4) l.box(0, 0.04, 0, h.ring, 0.04, h.ring, h.dark, RING);
  else {
    l.upright(0, 0, 0, 0.06, h.ring, sides, h.dark, RING);
    if (sides > 8) l.upright(0, 0, 0.06, 0.1, h.ring * 0.74, sides, h.body, RING);
    for (const side of [-1, 1]) l.box(side * yoke, (0.05 + h.up + 0.08) / 2, 0, 0.025, (h.up + 0.03) / 2, 0.08, h.body, RING);
  }
}

/** An auto turret's gun: a receiver, a sleeved barrel and its brake, the drum behind and the sight over it. */
function autoGun(l: Lod, h: Head, sides: number): void {
  const t = h.up, w = h.ring * 0.4;
  l.box(0, t, -0.02, w, 0.09, 0.2, h.body, GUN);
  if (sides < 4) return void l.box(0, t, (0.15 + h.ahead) / 2, 0.035, 0.035, (h.ahead - 0.15) / 2, h.dark, GUN);
  l.along(0, t, 0.15, h.ahead, 0.035, sides, h.dark, GUN);
  if (sides > 8) {
    l.along(0, t, 0.15, 0.38, 0.055, sides, h.body, GUN);
    l.along(0, t, h.ahead - 0.08, h.ahead, 0.05, sides, h.dark, GUN);
  } else l.box(0, t, h.ahead - 0.04, 0.05, 0.05, 0.04, h.dark, GUN);
  l.box(0, t, -0.27, 0.09, 0.07, 0.06, h.mark, GUN);
  l.box(0, t + 0.12, 0.02, 0.03, 0.03, 0.06, h.dark, GUN);
}

/** A heavy turret's gun: a broad receiver and three barrels about its axis, held by a clamp at the front. */
function heavyGun(l: Lod, h: Head, sides: number): void {
  const t = h.up, w = h.ring * 0.42;
  l.box(0, t, -0.04, w, 0.13, 0.26, h.body, GUN);
  if (sides < 4) return void l.box(0, t, (0.2 + h.ahead) / 2, 0.07, 0.07, (h.ahead - 0.2) / 2, h.dark, GUN);
  if (sides > 8) {
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      l.along(Math.sin(a) * 0.055, t + Math.cos(a) * 0.055, 0.2, h.ahead, 0.028, 12, h.dark, GUN);
    }
    l.along(0, t, h.ahead - 0.14, h.ahead - 0.08, 0.1, sides, h.body, GUN);
  } else {
    l.along(0, t, 0.2, h.ahead, 0.08, sides, h.dark, GUN);
    l.box(0, t, h.ahead - 0.11, 0.1, 0.1, 0.03, h.body, GUN);
  }
  l.box(-w - 0.06, t - 0.02, -0.06, 0.06, 0.1, 0.16, h.mark, GUN);
}

/** A Tek turret's gun: a smooth housing, a long emitter and its lit tip. */
function tekGun(l: Lod, h: Head, sides: number): void {
  const t = h.up;
  if (sides < 4) {
    l.box(0, t, 0, 0.13, 0.09, 0.22, h.body, GUN);
    l.box(0, t, (0.2 + h.ahead) / 2, 0.04, 0.04, (h.ahead - 0.2) / 2, h.mark, GUN);
    return;
  }
  l.along(0, t, -0.22, 0.2, 0.12, sides, h.body, GUN);
  l.along(0, t, 0.2, h.ahead - 0.06, 0.045, sides, h.dark, GUN);
  l.along(0, t, h.ahead - 0.06, h.ahead, 0.06, sides, h.mark, GUN);
  if (sides > 8) {
    l.along(0, t, -0.05, 0.05, 0.135, sides, h.dark, GUN);
    l.along(0, t, 0.2, 0.26, 0.07, sides, h.mark, GUN);
  }
}

function head(h: Head, gun: (l: Lod, h: Head, sides: number) => void): SourceMesh {
  // Finest, middle and coarsest: tubes of 20, 8 and none.
  const lods = [20, 8, 0].map((sides) => {
    const l = new Lod();
    ring(l, h, sides);
    gun(l, h, sides === 20 ? 16 : sides);
    return l.done();
  });
  return { id: h.id, lods };
}

/** A sphere of radius 1 from an icosahedron cut twice, for a turret's reach. */
function sphere(color: number): SourceLod {
  const g = (1 + Math.sqrt(5)) / 2;
  let points = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map((p) => p.map((v) => v / Math.hypot(1, g)));
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let cut = 0; cut < 2; cut++) {
    const mid = new Map<string, number>();
    const half = (a: number, b: number): number => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let m = mid.get(key);
      if (m === undefined) {
        const p = points[a]!.map((v, k) => v + points[b]![k]!), l = Math.hypot(p[0]!, p[1]!, p[2]!);
        points = [...points, p.map((v) => v / l)];
        mid.set(key, (m = points.length - 1));
      }
      return m;
    };
    faces = faces.flatMap(([a, b, c]) => {
      const ab = half(a!, b!), bc = half(b!, c!), ca = half(c!, a!);
      return [[a!, ab, ca], [b!, bc, ab], [c!, ca, bc], [ab, bc, ca]];
    });
  }
  // Each face both ways: the survivor inside its reach sees it from within.
  const indices = [...faces.flat(), ...faces.flatMap(([a, b, c]) => [a!, c!, b!])];
  return { positions: Float32Array.from(points.flat()), colors: new Uint8Array(points.length).fill(color), indices: Uint32Array.from(indices), bones: new Uint8Array(points.length) };
}

/** The three heads the turrets' mount facets name, and the reach's sphere. */
export function turretMeshes(): SourceMesh[] {
  return [head(AUTO, autoGun), head(HEAVY, heavyGun), head(TEK, tekGun), { id: MOUNT_RANGE_MESH, lods: [sphere(colour(120, 210, 255))] }];
}

/** Triangles in each level of each head, for the tests. */
export function headTriangles(): number[][] {
  return turretMeshes().slice(0, 3).map((m) => m.lods.map((l) => l.indices.length / 3));
}
