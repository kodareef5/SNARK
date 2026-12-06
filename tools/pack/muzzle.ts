// A shot's glowing meshes, made in code: the muzzle flash, the tracer and the flare. Each is one level drawn with a
// material that has no picture, only a colour and a glow, so it glows at any distance: a flat level has no glow. The
// low-poly tier draws them in their palette colour.

import { MATERIAL_FLARE, MATERIAL_INDICATOR, type PackMaterial } from "../../shared/pack/pack.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import type { SourceMesh } from "./write.ts";

type Vec = readonly [number, number, number];

/** Triangles with a flat normal each, none sharing a vertex. */
class Faces {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];

  /** Turned so that its normal points away from `inside`. */
  add(a: Vec, b: Vec, c: Vec, inside: Vec): void {
    const n = normal(a, b, c);
    const m = [(a[0] + b[0] + c[0]) / 3 - inside[0], (a[1] + b[1] + c[1]) / 3 - inside[1], (a[2] + b[2] + c[2]) / 3 - inside[2]];
    if (n[0] * m[0]! + n[1] * m[1]! + n[2] * m[2]! < 0) this.put(a, c, b);
    else this.put(a, b, c);
  }

  /** Both faces of a thin sheet. */
  both(a: Vec, b: Vec, c: Vec): void {
    this.put(a, b, c);
    this.put(a, c, b);
  }

  private put(a: Vec, b: Vec, c: Vec): void {
    const n = normal(a, b, c);
    for (const v of [a, b, c]) this.positions.push(...v), this.normals.push(...n);
    this.uvs.push(0, 0, 1, 0, 0.5, 1);
  }
}

function normal(a: Vec, b: Vec, c: Vec): Vec {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
  const l = Math.hypot(n[0]!, n[1]!, n[2]!);
  return [n[0]! / l, n[1]! / l, n[2]! / l];
}

/** A six-sided body along +Z from a point at `z0` to one at `z1`, through rings of (z, radius). */
function spindle(f: Faces, z0: number, rings: readonly (readonly [number, number])[], z1: number): void {
  const ring = (z: number, r: number, k: number): Vec => [r * Math.cos((k * Math.PI) / 3), r * Math.sin((k * Math.PI) / 3), z];
  for (let k = 0; k < 6; k++) {
    const [zf, rf] = rings[0]!, [zl, rl] = rings[rings.length - 1]!;
    f.add([0, 0, z0], ring(zf, rf, k), ring(zf, rf, k + 1), [0, 0, zf]);
    for (let i = 1; i < rings.length; i++) {
      const [za, ra] = rings[i - 1]!, [zb, rb] = rings[i]!, mid: Vec = [0, 0, (za + zb) / 2];
      f.add(ring(za, ra, k), ring(zb, rb, k), ring(zb, rb, k + 1), mid);
      f.add(ring(za, ra, k), ring(zb, rb, k + 1), ring(za, ra, k + 1), mid);
    }
    f.add(ring(zl, rl, k), [0, 0, z1], ring(zl, rl, k + 1), [0, 0, zl]);
  }
}

/** A petal's outline as (out from the axis, along it), fanned from its first point. It reaches the unit box's side. */
const PETAL: readonly (readonly [number, number])[] = [[0, 0], [0.16, 0.03], [0.5, 0.26], [0.22, 0.36], [0, 0.55]];

/** A unit long along +Z from the origin and a unit across: a spike, and three petals crossing it at 60 degrees, each a lobe either side. */
function flash(): Faces {
  const f = new Faces();
  spindle(f, 0, [[0.15, 0.11], [0.4, 0.08]], 1);
  for (let lobe = 0; lobe < 6; lobe++) {
    const c = Math.cos((lobe * Math.PI) / 3), s = Math.sin((lobe * Math.PI) / 3);
    const at = ([r, z]: readonly [number, number]): Vec => [r * c, r * s, z];
    for (let i = 1; i + 1 < PETAL.length; i++) f.both(at(PETAL[0]!), at(PETAL[i]!), at(PETAL[i + 1]!));
  }
  return f;
}

/** A metre long along +Z from the origin, 2.5 cm across at its thickest, near its head. */
function tracer(): Faces {
  const f = new Faces();
  spindle(f, 0, [[0.45, 0.007], [0.8, 0.0125]], 1);
  return f;
}

/** A star 0.4 m across: each face of a small octahedron raised to a point. */
function flare(): Faces {
  const f = new Faces();
  const r = 0.07, tip = 0.2;
  for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) {
    const a: Vec = [sx * r, 0, 0], b: Vec = [0, sy * r, 0], c: Vec = [0, 0, sz * r];
    const n = Math.hypot(1, 1, 1), point: Vec = [(sx * tip) / n, (sy * tip) / n, (sz * tip) / n];
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) f.add(p, q, point, [0, 0, 0]);
  }
  return f;
}

/** A material of a colour that glows and holds its colour at night, as a status light's does. */
const glow = (name: string, tint: [number, number, number], emissive: number): PackMaterial => ({
  id: `core:muzzle/${name}`, base: -1, normal: -1, mro: -1, mask: -1, mask2: -1, tint, grey: 1, emissive, flags: MATERIAL_INDICATOR | MATERIAL_FLARE, cutoff: 0, span: 0,
});

function mesh(id: string, f: Faces, material: PackMaterial, flat: readonly [number, number, number]): SourceMesh {
  const n = f.positions.length / 3;
  const colors = new Uint8Array(n).fill(nearestColour(defaultPalette(), ...flat));
  const lod = { positions: Float32Array.from(f.positions), colors, indices: Uint32Array.from({ length: n }, (_, i) => i), uvs: Float32Array.from(f.uvs), normals: Float32Array.from(f.normals) };
  return { id, lods: [lod], flat: 1, materials: [material] };
}

/** The flash, scaled to its round's `ammo.flash`; the tracer, the `shot` slot's stand-in, scaled along its line; the flare gun's round. */
export function muzzleMeshes(): SourceMesh[] {
  return [
    mesh("core:muzzle_flash", flash(), glow("flash", [1, 0.72, 0.28], 8), [255, 200, 120]),
    mesh("core:tracer", tracer(), glow("tracer", [1, 0.6, 0.2], 5), [255, 190, 110]),
    mesh("core:flare", flare(), glow("flare", [1, 0.25, 0.12], 10), [255, 120, 80]),
  ];
}
