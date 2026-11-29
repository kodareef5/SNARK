// A shot's glowing meshes, built in code (tools/pack/muzzle.ts): the flash, the tracer and the flare.
import { expect, test } from "bun:test";
import { MATERIAL_INDICATOR, parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { muzzleMeshes } from "../../tools/pack/muzzle.ts";
import { weaponMeshes } from "../../tools/pack/weapons.ts";
import { buildPack, unpackMeshes } from "../../tools/pack/write.ts";

const palette = defaultPalette();
const packed = unpackMeshes(parsePack(buildPack(muzzleMeshes(), palette)));
const mesh = (id: string) => packed.find((m) => m.id === id)!;
/** Each mesh's least and most x, y and z. */
function box(id: string): [number[], number[]] {
  const p = mesh(id).lods[0]!.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) lo[k] = Math.min(lo[k]!, p[i + k]!), hi[k] = Math.max(hi[k]!, p[i + k]!);
  return [lo, hi];
}

test("the flash, tracer and flare are one glowing level each, holding their colour at night", () => {
  for (const [id, least, most] of [["core:muzzle_flash", 40, 80], ["core:tracer", 16, 32], ["core:flare", 12, 32]] as const) {
    const m = mesh(id);
    expect(m.lods.length).toBe(1);
    expect(m.flat).toBe(1);
    const tris = m.lods[0]!.indices.length / 3;
    expect(tris).toBeGreaterThanOrEqual(least);
    expect(tris).toBeLessThanOrEqual(most);
    expect(m.materials!.length).toBe(1);
    const [mat] = m.materials!;
    expect([mat!.base, mat!.emissive >= 4, mat!.flags & MATERIAL_INDICATOR]).toEqual([-1, true, MATERIAL_INDICATOR]);
    // Its low-poly colour is warm and bright, not the stand-ins' marker yellow.
    const [c] = new Set(m.lods[0]!.colors);
    const [r, g, b] = palette.subarray(c! * 4, c! * 4 + 3);
    expect(r! > 200 && r! > g! && g! > b!).toBe(true);
  }
});

test("the flash lies ahead of its origin in a unit box; the tracer is 1 m by 2.5 cm", () => {
  const [lo, hi] = box("core:muzzle_flash");
  expect(lo[2]).toBeGreaterThanOrEqual(-1e-4);
  expect(hi[2]).toBeCloseTo(1, 3);
  for (const k of [0, 1]) {
    expect(lo[k]).toBeGreaterThanOrEqual(-0.5001);
    expect(hi[k]).toBeLessThanOrEqual(0.5001);
  }
  // Wider than any barrel once sized to its round.
  expect(hi[0]! - lo[0]!).toBeGreaterThan(0.8);
  const [tlo, thi] = box("core:tracer");
  expect([tlo[2], thi[2]].map((v) => +v!.toFixed(3))).toEqual([0, 1]);
  expect(thi[0]! - tlo[0]!).toBeCloseTo(0.025, 3);
  // The flare's points are 0.2 m from its centre.
  const p = mesh("core:flare").lods[0]!.positions;
  let far = 0;
  for (let i = 0; i < p.length; i += 3) far = Math.max(far, Math.hypot(p[i]!, p[i + 1]!, p[i + 2]!));
  expect(far).toBeCloseTo(0.2, 2);
});

test("the weapons' meshes carry the three, and the cube that stood in for them is gone", () => {
  const ids = weaponMeshes().map((m) => m.id);
  for (const id of ["core:muzzle_flash", "core:tracer", "core:flare"]) expect(ids.filter((i) => i === id)).toEqual([id]);
  expect(ids).not.toContain("core:blast");
});
