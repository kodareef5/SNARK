import { dropBone } from "../../client/core/render/drop-motion.ts";
import { defaultPalette, nearestColour, REGION_BASE } from "../../shared/pack/palette.ts";
import type { PackMaterial } from "../../shared/pack/pack.ts";
import type { EyeColor } from "../../shared/world/tide-eye.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

export type Point = [number, number, number];
const finishes = ["silver", "steel", "dark", "black", "gold", "edge", "glass", "core", "tier"] as const;
export type Finish = typeof finishes[number];
const palette = defaultPalette();
const color = (r: number, g: number, b: number) => nearestColour(palette, r, g, b);
const fixed = [color(178, 196, 211), color(98, 117, 138), color(39, 51, 70), color(16, 22, 31), color(213, 149, 68), color(223, 234, 242)];
const light = { blue: color(26, 202, 255), green: color(43, 255, 121), red: color(255, 32, 41) };
const hot = { blue: color(164, 248, 255), green: color(166, 255, 201), red: color(255, 155, 137) };
const alloy: PackMaterial = {
  id: "core:supply_capsule/alloy", base: 0, normal: 1, mro: 2, mask: -1, mask2: -1,
  tint: [1, 1, 1], grey: 1, emissive: 0, flags: 0, cutoff: 0, span: 1,
};
const maps = (["base", "normal", "mro"] as const).map(role => ({
  id: "core:tek-energy/alloy/" + role, role, top: role === "mro" ? 128 : 256,
}));

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Point, b: Point): Point => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const dot = (a: Point, b: Point) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function unit(a: Point): Point {
  const len = Math.hypot(...a) || 1;
  return [a[0]/len, a[1]/len, a[2]/len];
}

export class DropModel {
  private readonly xyz: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];
  private transform = (p: Point): Point => p;

  readonly level: 0 | 1 | 2 | 3;
  readonly family: EyeColor;

  constructor(level: 0 | 1 | 2 | 3, family: EyeColor) {
    this.level = level;
    this.family = family;
  }

  within(x: number, y: number, z: number, yaw: number, pitch: number, roll: number, make: () => void): void {
    const root = this.transform, m = new Float32Array(12);
    dropBone(m, 0, x, y, z, yaw, pitch, roll);
    this.transform = ([a, b, c]) => root([
      a*m[0]! + b*m[1]! + c*m[2]! + x, a*m[4]! + b*m[5]! + c*m[6]! + y, a*m[8]! + b*m[9]! + c*m[10]! + z,
    ]);
    make();
    this.transform = root;
  }

  face(points: Point[], finish: Finish): void {
    const pts = points.map(this.transform);
    const a = pts[0]!, u = unit(minus(pts[1]!, a)), n = unit(cross(u, minus(pts[2]!, a))), v = cross(n, u);
    const start = this.colors.length, band = finishes.indexOf(finish);
    const dye = fixed[band] ?? (finish === "tier" ? REGION_BASE : finish === "glass" ? light[this.family] : hot[this.family]);
    const s = pts.map(p => dot(p, u)), t = pts.map(p => dot(p, v));
    const lo = Math.min(...s), bottom = Math.min(...t);
    const width = Math.max(...s) - lo, height = Math.max(...t) - bottom;
    // Each band spans one repeat of the Tek alloy. Its integer V selects the metal or current.
    const du = .96 / Math.max(width, band < 6 ? .95 : .05), dv = .96 / Math.max(height, band < 6 ? .95 : .05);
    for (let i = 0; i < pts.length; i++) {
      this.xyz.push(...pts[i]!);
      this.colors.push(dye);
      if (this.level < 2) {
        this.normal.push(...n);
        this.uv.push(.02 + (s[i]! - lo) * du, band + .02 + (t[i]! - bottom) * dv);
      }
      if (i >= 2) this.indices.push(start, start + i - 1, start + i);
    }
  }

  solid(rings: Point[][], finish: Finish): void {
    this.face([...rings[0]!].reverse(), finish);
    for (let i = 1; i < rings.length; i++) {
      const a = rings[i - 1]!, b = rings[i]!;
      for (let j = 0; j < a.length; j++) {
        const k = (j + 1) % a.length;
        this.face([a[j]!, a[k]!, b[k]!, b[j]!], finish);
      }
    }
    this.face(rings[rings.length - 1]!, finish);
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, finish: Finish, clip = 0, bevel = 0): void {
    const r = Math.min(w, h, d) * .48, inset = Math.min(r, bevel);
    function ring(dy: number, t: number): Point[] {
      const l = x-w/2+t, b = z-d/2+t, right = x+w/2-t, front = z+d/2-t, up = y+dy;
      const c = Math.min(clip, .47*Math.min(w-2*t, d-2*t));
      return c > 0 ? [[l+c,up,b],[l,up,b+c],[l,up,front-c],[l+c,up,front],
        [right-c,up,front],[right,up,front-c],[right,up,b+c],[right-c,up,b]]
        : [[l,up,b],[l,up,front],[right,up,front],[right,up,b]];
    }
    const f = h/2;
    this.solid(inset > 0 ? [ring(-f,inset),ring(-f+inset,0),ring(f-inset,0),ring(f,inset)] : [ring(-f,0),ring(f,0)], finish);
  }

  rod(start: Point, end: Point, r: number, finish: Finish, sides = 8, endRadius = r): void {
    const axis = unit(minus(end, start)), u = unit(cross(axis, Math.abs(axis[1]) < .95 ? [0,1,0] : [1,0,0]));
    const v = cross(axis, u);
    this.solid([start, end].map((p, k) => Array.from({length: sides}, (_, j): Point => {
      const angle = (j+.5)*Math.PI*2/sides, a = Math.cos(angle)*(k ? endRadius : r), b = Math.sin(angle)*(k ? endRadius : r);
      return [p[0]+a*u[0]+b*v[0], p[1]+a*u[1]+b*v[1], p[2]+a*u[2]+b*v[2]];
    })), finish);
  }

  finish(): SourceLod {
    return {
      positions: Float32Array.from(this.xyz), colors: Uint8Array.from(this.colors), indices: Uint32Array.from(this.indices),
      normals: this.level < 2 ? Float32Array.from(this.normal) : undefined,
      uvs: this.level < 2 ? Float32Array.from(this.uv) : undefined,
      error: [0, .006, .024, .075][this.level],
    };
  }
}

export function part(name: string, family: EyeColor, make: (model: DropModel) => void): SourceMesh {
  const lods = ([0, 1, 2, 3] as const).map(level => {
    const m = new DropModel(level, family);
    make(m);
    return m.finish();
  });
  return { id: "core:supply_capsule/" + name, lods, flat: 2, materials: [alloy], textures: maps };
}
