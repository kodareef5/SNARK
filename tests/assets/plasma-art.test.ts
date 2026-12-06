import { expect } from "bun:test";
import { join } from "node:path";
import { PLASMA } from "../../content/items/plasma.ts";
import { B_PROP_R, HUMAN } from "../../shared/anim/human.ts";
import { MATERIAL_FLARE, MATERIAL_INDICATOR, parsePack } from "../../shared/pack/pack.ts";
import { materialEmission } from "../../client/core/render/surface.ts";
import { exposureFor, theSky } from "../../client/core/render/sky.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { checkAsset } from "../../tools/art/check.ts";
import { fromAssets } from "../../tools/wiki/credits.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

const asset = (await findAssets()).find((a) => a.id === "core:plasma")!;
const pack = await fromArt(async () => parsePack(await Bun.file(asset.file).bytes()));
const meshes = fromArt(() => unpackMeshes(pack));
const GUNS = ["core:rifle_plasma", "core:pistol_plasma"];

test("the packed plasma guns and their bolt pass the art check", () => {
  expect(checkAsset(asset, pack, true).faults).toEqual([]);
});

test("each plasma gun is held on the right prop bone, muzzle forward of its grip", () => {
  for (const id of GUNS) {
    const mesh = meshes.find((m) => m.id === id)!;
    expect(mesh.skeleton).toBe(HUMAN.id);
    expect(new Set(mesh.lods[0]!.bones)).toEqual(new Set([B_PROP_R]));
    const header = pack.header.meshes.find((m) => m.id === id)!;
    expect(header.center[2]).toBeGreaterThan(0);
    expect(header.half[2]).toBeGreaterThan(header.half[1]);
    expect(meshes.some((m) => m.id === `${id}/dropped`)).toBe(true);
  }
});

test("the plasma muzzle sockets sit inside the front rim of each cooked gun", () => {
  for (const id of GUNS) {
    const gun = PLASMA.find(d => d.id === id);
    if (gun?.type !== "item" || !gun.weapon?.muzzle) throw Error("missing muzzle " + id);
    const [x, y, z] = gun.weapon.muzzle;
    const pos = meshes.find(m => m.id === id)!.lods[0]!.positions;
    let front = -Infinity, left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
    for (let i = 0; i < pos.length; i += 3) {
      front = Math.max(front, pos[i + 2]!);
      if (Math.abs(pos[i + 2]! - z) > .006) continue;
      left = Math.min(left, pos[i]!); right = Math.max(right, pos[i]!);
      low = Math.min(low, pos[i + 1]!); high = Math.max(high, pos[i + 1]!);
    }
    // The rifle's top rail overhangs its sleeve.
    expect(Math.abs(front - z)).toBeLessThan(.025);
    expect(x).toBeGreaterThan(left);
    expect(x).toBeLessThan(right);
    expect(y).toBeGreaterThan(low);
    expect(y).toBeLessThan(high);
  }
});

test("each plasma gun keeps to the held budget at every level, in two materials", () => {
  for (const id of GUNS) {
    const mesh = meshes.find((m) => m.id === id)!;
    // The held item's budget, level by level (HELD_TRIANGLES beside the weapons' art).
    mesh.lods.forEach((lod, level) => expect(lod.indices.length / 3).toBeLessThanOrEqual([1200, 480, 160, 48][level]!));
    expect(mesh.materials!.map((m) => m.id).sort()).toEqual(["core:plasma/glow", "core:plasma/tek"]);
    expect(new Set(mesh.lods[0]!.sections).size).toBe(2);
  }
});

test("the plasma guns share one small set of pictures", () => {
  const textures = new Map(meshes.flatMap((m) => m.textures ?? []).map((t) => [t.id, t.top]));
  expect([...textures.keys()].sort()).toEqual(["core:plasma/tek/base", "core:plasma/tek/mro", "core:plasma/tek/normal"]);
  for (const top of textures.values()) expect(top).toBeLessThanOrEqual(512);
});

test("the gun lenses keep their noon glow and stay cyan at night", () => {
  const night = exposureFor(0, theSky().lights);
  for (const id of GUNS) {
    const materials = meshes.find(mesh => mesh.id === id)!.materials!;
    const lens = materials.find(m => m.id === "core:plasma/glow")!;
    expect(materials.find(m => m.id === "core:plasma/tek")!.emissive).toBe(0);
    expect(lens.tint[0]).toBeLessThan(lens.tint[1]);
    expect(lens.tint[1]).toBeLessThan(lens.tint[2]);
    expect(materialEmission(lens, 0, 1) * lens.tint[2]).toBeCloseTo(2.4);
    expect(materialEmission(lens, 1, night) * night * lens.tint[2]).toBeCloseTo(6.72);
  }
});

test("the bolt, flash and burst are one level that flares and keeps its colour by night", () => {
  for (const id of ["core:plasma_bolt", "core:plasma_flash", "core:plasma_burst"]) {
    const mesh = meshes.find((m) => m.id === id)!;
    expect(mesh.lods.length).toBe(1);
    expect(mesh.flat).toBe(1);
    expect(mesh.lods[0]!.indices.length / 3).toBeLessThan(100);
    expect(mesh.materials!.map((m) => [m.id, m.emissive > 2, m.flags])).toEqual([["core:plasma/plasma", true, MATERIAL_INDICATOR | MATERIAL_FLARE]]);
  }
});

test("the bolt's head is at its origin and its tail a metre behind", () => {
  const header = pack.header.meshes.find((m) => m.id === "core:plasma_bolt")!;
  expect(header.center[2] + header.half[2]).toBeCloseTo(0, 3);
  expect(header.center[2] - header.half[2]).toBeCloseTo(-1, 3);
});

test("the plasma gun credits follow each model into the wiki", async () => {
  const { credits } = await fromAssets();
  const attribution = await Bun.file(join(asset.dir, "ATTRIBUTION.md")).text();
  const license = "https://creativecommons.org/licenses/by/4.0/";
  const models = [
    ["core:rifle_plasma", "Electric Rifle by Jerd", "https://sketchfab.com/3d-models/electric-rifle-1a940582312e41cdadca0fbe948da754"],
    ["core:pistol_plasma", "Low Poly Pistol by Jerd", "https://sketchfab.com/3d-models/low-poly-pistol-77d5a6313555495ca2810b6a1fe707a9"],
  ] as const;
  for (const [id, name, source] of models) {
    expect(attribution).toContain(source);
    for (const mesh of [id, `${id}/dropped`]) {
      expect(credits.get(mesh)).toContain(name);
      expect(credits.get(mesh)).toContain(source);
      expect(credits.get(mesh)).toContain(license);
      expect(credits.get(mesh)).toContain("SNARK simplified and retextured the model");
    }
  }
  expect(credits.get("core:pistol_plasma")).toContain("Quaternius");
  expect(attribution).toContain(license);
  for (const id of ["core:plasma_bolt", "core:plasma_flash", "core:plasma_burst"]) {
    expect(credits.get(id)).toBe("made for the game");
  }
});
