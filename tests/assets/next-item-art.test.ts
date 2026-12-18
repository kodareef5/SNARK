import { expect } from "bun:test";
import { nearestTriangle } from "../../client/core/assets/look.ts";
import { materialEmission } from "../../client/core/render/surface.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { B_PROP_L, B_PROP_R } from "../../shared/anim/human.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { slotsOf } from "../../shared/content/slots.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { nodeForms } from "../../shared/world/nodes.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { grayboxMeshes } from "../../tools/pack/build.ts";
import { assetIconInputs, iconSubjects } from "../../tools/pack/icons.ts";
import { readPicture } from "../../tools/pack/image.ts";
import { boundsOf } from "../../tools/pack/lying.ts";
import { checkMasks } from "../../tools/pack/mask.ts";
import { spanOf } from "../../tools/pack/surface.ts";
import { weaponMeshes } from "../../tools/pack/weapons.ts";
import { unpackMeshes, type SourceLod, type SourceMesh } from "../../tools/pack/write.ts";
import { artTest } from "../fixtures/needs-art.ts";

const handTools = ["torch", "slingshot", "club", "hatchet_metal", "pick_metal", "pike", "sickle", "sword"];
const camp = ["campfire", "storage_box", "sleeping_bag", "bed", "standing_torch", "cooking_pot", "storage_large", "fireplace"];
const campFires = ["campfire", "standing_torch", "cooking_pot", "fireplace"];
const projectiles = ["arrow_stone", "arrow_tranq", "grenade_smoke", "arrow_flame", "grenade_poison", "grappling_hook", "dart_tranq", "c4", "arrow_metal"];
const grenades = ["grenade_smoke", "grenade_poison"];
const rounds = ["round_pistol", "round_rifle", "round_shotgun", "round_advanced", "round_advanced_rifle", "round_advanced_sniper", "rocket"];
const later = ["scope", "silencer", "flashlight", "pistol_fabricated", "shotgun_pump", "rifle_assault", "laser", "bow_compound", "rifle_sniper"];
const laterHeld = ["pistol_fabricated", "shotgun_pump", "rifle_assault", "bow_compound", "rifle_sniper"];
const industrial = ["generator", "refrigerator", "air_conditioner", "grinder", "vault", "forge_industrial", "chemistry_bench", "cooker_industrial"];
const bowHolds = new Set(CORE_CONTENT.flatMap(d => d.type === "item" && d.weapon?.hold === "bow" ? [d.id] : []));
const heldSlots = new Map(slotsOf(CORE_CONTENT).filter(slot => slot.slot === "held").map(slot => [slot.owner, slot.id]));

function expectLevels(mesh: SourceMesh, densityFloor: number): void {
  expect(mesh.lods[0]!.sections, mesh.id).toBeDefined();
  expect(mesh.flat, mesh.id).toBeGreaterThan(0);
  expect(mesh.flat, mesh.id).toBeLessThan(mesh.lods.length);
  for (const [level, lod] of mesh.lods.entries()) {
    const label = `${mesh.id} level ${level}`;
    const previous = mesh.lods[level - 1];
    if (previous) {
      expect(lod.indices.length / previous.indices.length, label).toBeLessThanOrEqual(0.55);
      expect(lod.error, label).toBeGreaterThan(previous.error ?? 0);
    }
    if (!lod.sections) {
      expect(new Set(lod.colors).size, label).toBeGreaterThan(1);
      continue;
    }
    const uses = new Set(lod.sections);
    expect(uses.size, label).toBeLessThanOrEqual(3);
    for (const material of uses) {
      const base = mesh.materials![material]!.base;
      const density = mesh.textures![base]!.top / spanOf(lod, material);
      expect(density, `${label} material ${material}`).toBeGreaterThanOrEqual(densityFloor);
    }
  }
}

let catalog: ReturnType<typeof findAssets> | undefined;
function assets() {
  return catalog ??= findAssets();
}

async function meshesIn(id: string): Promise<Map<string, SourceMesh>> {
  const asset = (await assets()).find((entry) => entry.id === id);
  expect(asset, id).toBeDefined();
  const pack = parsePack(await Bun.file(asset!.file).bytes());
  return new Map(unpackMeshes(pack).map((mesh) => [mesh.id, mesh]));
}

async function expectItemArt(pack: string, items: readonly string[], heldItems: readonly string[]): Promise<void> {
  const meshes = await meshesIn(pack);
  const icons = new Map(iconSubjects(CORE_CONTENT, (id) => meshes.has(id)).map((icon) => [icon.owner, icon]));
  for (const item of items) {
    const id = `core:${item}`;
    if (heldItems.includes(item)) {
      expect(heldSlots.get(id), id).toBe(id);
      const held = meshes.get(id);
      expect(held, id).toBeDefined();
      expect(held!.skeleton, id).toBe("human");
      const bone = bowHolds.has(id) ? B_PROP_L : B_PROP_R;
      for (const lod of held!.lods) expect(new Set(lod.bones), id).toEqual(new Set([bone]));
      expectLevels(held!, 1000);
    }

    const drop = meshes.get(`${id}/dropped`);
    expect(drop, id).toBeDefined();
    expect(drop!.skeleton, id).toBeUndefined();
    expect(boundsOf(drop!.lods[0]!)[0][1], id).toBeCloseTo(0, 2);
    expectLevels(drop!, 500);
    expect(icons.get(id), id).toMatchObject({ icon: `${id}/icon`, mesh: drop!.id });
  }
}

artTest("hand tools ship grounded models, hand grips and icons", async () => {
  await expectItemArt("core:hand-tools", handTools, handTools);
});

async function expectStationArt(pack: string, stations: readonly string[], fires: readonly string[]): Promise<void> {
  const meshes = await meshesIn(pack);
  const icons = new Map(iconSubjects(CORE_CONTENT, (id) => meshes.has(id)).map((icon) => [icon.owner, icon]));
  for (const station of stations) {
    const id = `core:${station}`;
    const piece = `core:piece_${station}`;
    expect(icons.get(piece), piece).toMatchObject({ icon: `${piece}/icon`, mesh: id });
    for (const state of fires.includes(station) ? [id, `${id}_lit`] : [id]) {
      const def = CORE_CONTENT.find((entry) => entry.type === "structure" && entry.id === state);
      const mesh = meshes.get(state);
      expect(def?.type, state).toBe("structure");
      expect(mesh, state).toBeDefined();
      expect(mesh!.skeleton, state).toBeUndefined();
      if (def?.type !== "structure") throw new Error(state);
      for (const lod of mesh!.lods) expect(boundsOf(lod)[0][1], state).toBeCloseTo(-def.half[1], 2);
      expectLevels(mesh!, 500);
    }
  }
}

artTest("camp stations ship centred models, lit variants and inventory icons", async () => {
  await expectStationArt("core:camp", camp, campFires);
});

artTest("the refining forge recesses its coals and turns only the cowl", async () => {
  await expectStationArt("core:stations", ["forge"], ["forge"]);
  const meshes = await meshesIn("core:stations");
  for (const id of ["core:forge", "core:forge_lit"]) {
    const forge = meshes.get(id)!;
    const lit = id.endsWith("_lit");
    const fuel = forge.materials!.find(m => m.id === (lit ? "core:camp/ember" : "core:camp/coal"))!;
    expect(fuel.emissive > 0).toBe(lit);
    const top = forge.lods[0]!, hit = new Float64Array(1);
    function depth(x: number, height: number): number {
      expect(nearestTriangle(top.positions, top.indices, x, height - .85, -1, 0, 0, 1, hit)).toBeGreaterThanOrEqual(0);
      return hit[0]!;
    }
    expect(depth(0, .42) - depth(.325, .42)).toBeGreaterThan(.22);
    expect(depth(0, .42) - depth(0, .84)).toBeGreaterThan(.22);
    for (const lod of forge.lods) {
      const [lo, hi] = boundsOf(lod);
      for (const [axis, radius] of [.6, .85, .6].entries()) {
        expect(Math.max(-lo[axis]!, hi[axis]!)).toBeLessThanOrEqual(radius + .001);
      }
      expect(lod.bones!.includes(1)).toBe(true);
      expect(lod.bones!.every((joint, i) => joint === Number(lod.positions[3*i+1]! > .596))).toBe(true);
      expect(lod.indices.every((v, i, ix) => lod.bones![v] === lod.bones![ix[i-i%3]!])).toBe(true);
    }
  }
});

artTest("camp fires keep the glow on their fuel as night falls", async () => {
  const meshes = await meshesIn("core:camp");
  function fuelTop(mesh: SourceMesh, material: string): number {
    const section = mesh.materials!.findIndex(m => m.id === material);
    const lod = mesh.lods[0]!;
    let top = -Infinity;
    for (let i = 0; i < lod.indices.length; i++) {
      if (lod.sections![Math.floor(i / 3)] === section)
        top = Math.max(top, lod.positions[lod.indices[i]! * 3 + 1]!);
    }
    expect(Number.isFinite(top), mesh.id).toBe(true);
    return top;
  }
  for (const station of campFires) {
    const cold = meshes.get(`core:${station}`)!, hot = meshes.get(`core:${station}_lit`)!;
    expect(fuelTop(hot, "core:camp/ember"), station).toBeCloseTo(fuelTop(cold, "core:camp/coal"), 3);
    const ember = hot.materials!.find(m => m.id === "core:camp/ember")!;
    expect(materialEmission(ember, 0, 1), station).toBe(1.25);
    expect(materialEmission(ember, 1, 50000) * 50000, station).toBeCloseTo(3.5, 5);
  }
});

artTest("projectiles ship icons and grenades keep their size from hand to ground", async () => {
  await expectItemArt("core:projectile-drops", projectiles, grenades);
  const meshes = await meshesIn("core:projectile-drops");
  for (const name of grenades) {
    const id = `core:${name}`;
    const held = meshes.get(id)!;
    const drop = meshes.get(`${id}/dropped`)!;
    expect(drop.lods.length, id).toBe(held.lods.length);
    for (const [level, lod] of held.lods.entries()) {
      const [min, max] = boundsOf(lod);
      const [from, to] = boundsOf(drop.lods[level]!);
      expect(from[1], id).toBeCloseTo(0, 3);
      for (const [axis, gripAxis] of [0, 2, 1].entries()) {
        expect(to[axis]! - from[axis]!, id).toBeCloseTo(max[gripAxis]! - min[gripAxis]!, 3);
      }
    }
  }
});

artTest("rounds ship grounded models and inventory icons", async () => {
  await expectItemArt("core:rounds", rounds, []);
});

artTest("later equipment ships drop art, weapon grips and inventory icons", async () => {
  await expectItemArt("core:later-weapons", later, laterHeld);
});

artTest("bow holds bind upright to the left prop bone", async () => {
  const art = [await meshesIn("core:hand-tools"), await meshesIn("core:later-weapons")];
  const stock = new Map(weaponMeshes().map(mesh => [mesh.id, mesh]));
  for (const item of bowHolds) {
    const id = heldSlots.get(item)!;
    const held = art.map(pack => pack.get(id)).find(mesh => mesh !== undefined) ?? stock.get(id);
    expect(held, item).toBeDefined();
    for (const lod of held!.lods) {
      expect(new Set(lod.bones), item).toEqual(new Set([B_PROP_L]));
      const [from, to] = boundsOf(lod);
      expect(to[1]! - from[1]!, item).toBeGreaterThan(Math.max(to[0]! - from[0]!, to[2]! - from[2]!));
    }
  }
});

artTest("industrial stations ship centred models and inventory icons", async () => {
  await expectStationArt("core:industrial-stations", industrial, ["forge_industrial"]);
});

artTest("the industrial forge seats its fire over the coals inside a deep arch", async () => {
  const meshes = await meshesIn("core:industrial-stations");
  const cold = meshes.get("core:forge_industrial")!, lit = meshes.get("core:forge_industrial_lit")!;
  const def = CORE_CONTENT.find(d => d.id === lit.id);
  if (def?.type !== "structure" || !def.flames?.[0]) throw new Error(lit.id);
  const [x, y, z, h] = def.flames[0];
  const foot = y - def.half[1];
  const hit = new Float64Array(1);
  expect(cold.materials!.some(m => m.emissive)).toBe(false);
  for (const [i, lod] of lit.lods.entries()) {
    const { positions, indices } = lod;
    expect(positions).toEqual(cold.lods[i]!.positions);
    const [lo, hi] = boundsOf(lod);
    for (const [axis, half] of def.half.entries()) {
      expect(Math.max(-lo[axis]!, hi[axis]!)).toBeLessThanOrEqual(half + .001);
    }
    const bed = nearestTriangle(positions, indices, x, 0, z, 0, -1, 0, hit);
    expect(bed).toBeGreaterThanOrEqual(0);
    expect(Math.abs(foot + hit[0]!)).toBeLessThan(.05);
    if (lod.sections) expect(lit.materials![lod.sections[bed / 3]!]!.emissive).toBeGreaterThan(0);
    function depth(at: number): number {
      expect(nearestTriangle(positions, indices, at, foot + h * .6, -2, 0, 0, 1, hit)).toBeGreaterThanOrEqual(0);
      return hit[0]!;
    }
    expect(depth(x) - depth(x + .718)).toBeGreaterThan(.55);
  }
});

artTest("only the impeller can turn inside the industrial forge blower", async () => {
  const meshes = await meshesIn("core:industrial-stations");
  for (const id of ["core:forge_industrial", "core:forge_industrial_lit"]) {
    for (const lod of meshes.get(id)!.lods) {
      const { bones, indices, positions } = lod;
      expect(new Set(bones)).toEqual(new Set([0, 1]));
      let tip = 0, mixed = false;
      for (let i = 0; i < indices.length; i++) {
        const v = indices[i]!;
        if (bones![v] !== bones![indices[i - i % 3]!]) mixed = true;
        if (bones![v] === 1) tip = Math.max(tip, Math.hypot(positions[v * 3]!, positions[v * 3 + 1]! - .96));
      }
      expect(mixed).toBe(false);
      expect(tip).toBeGreaterThan(.26);
      expect(tip).toBeLessThan(.28);
    }
  }
});

artTest("both soul fridges power the optics without moving the housing", async () => {
  const pack = "core:soul-vault";
  const fridges = ["soul_vault", "soul_vault_tek"];
  await expectStationArt(pack, fridges, fridges);
  const meshes = await meshesIn(pack);
  for (const name of fridges) {
    const idle = meshes.get(`core:${name}`)!, active = meshes.get(`core:${name}_lit`)!;
    expect(idle.materials!.every(m => !m.emissive)).toBe(true);
    expect(active.materials!.filter(m => m.emissive).map(m => m.id)).toEqual([pack + "/active"]);
    for (const [i, lod] of active.lods.entries()) {
      expect(lod.positions).toEqual(idle.lods[i]!.positions);
      const [lo, hi] = boundsOf(lod);
      for (const [axis, half] of [.6, 1, .45].entries()) {
        expect(Math.max(-lo[axis]!, hi[axis]!)).toBeLessThanOrEqual(half + .001);
      }
    }
  }
});

artTest("the carousel keeps its sockets and the Tek fridge its ten cassettes", async () => {
  const meshes = await meshesIn("core:soul-vault");
  const hit = new Float64Array(1);
  for (const name of ["soul_vault", "soul_vault_tek"]) {
    for (const lod of meshes.get(`core:${name}`)!.lods) {
      function depth(x: number, y: number): number {
        expect(nearestTriangle(lod.positions, lod.indices, x, y, -1, 0, 0, 1, hit)).toBeGreaterThanOrEqual(0);
        return hit[0]!;
      }
      if (name === "soul_vault") {
        for (const y of [-.294, .034, .362]) {
          for (const x of [-.236, 0, .236]) expect(depth(x, y + .13) - depth(x, y)).toBeGreaterThan(.12);
        }
      } else {
        for (let i = -2; i <= 2; i++) {
          const y = i * .263;
          for (const x of [-.272, .272]) expect(depth(x, y + .13) - depth(x, y)).toBeGreaterThan(.07);
        }
      }
    }
  }
});

artTest("the vault keeps an open handwheel and four crossbolts at a distance", async () => {
  const vault = (await meshesIn("core:industrial-stations")).get("core:vault")!;
  const hit = new Float64Array(1);
  for (const lod of vault.lods) {
    function depth(x: number, y: number): number {
      expect(nearestTriangle(lod.positions, lod.indices, x, y, -1, 0, 0, 1, hit)).toBeGreaterThanOrEqual(0);
      return 1 - hit[0]!;
    }
    const door = depth(.088, -.05);
    expect(depth(.139, -.05) - door).toBeGreaterThan(.14);
    for (const y of [-.714, -.346, .296, .734]) expect(depth(-.339, y) - door).toBeGreaterThan(.06);
  }
});

artTest("world loot replaces the grey boxes within their existing bounds", async () => {
  const meshes = await meshesIn("core:world-loot");
  const slots = slotsOf(CORE_CONTENT);
  for (const name of ["bag", "cache", "event_crate", "feces"]) {
    const id = `core:${name}`;
    const def = CORE_CONTENT.find(entry => entry.id === id);
    const mesh = meshes.get(id);
    expect(mesh, id).toBeDefined();
    if (def?.type !== "prop" || !mesh) throw new Error(id);
    expect(slots.find(slot => slot.owner === id && slot.slot === "mesh")?.id, id).toBe(id);
    expect(slots.some(slot => slot.owner === id && slot.slot === "icon"), id).toBe(false);
    for (const lod of mesh.lods) {
      const [from, to] = boundsOf(lod);
      expect(from[1], id).toBeCloseTo(0, 3);
      expect(to[1], id).toBeLessThanOrEqual(def.height + 0.001);
      for (const axis of [0, 2] as const) {
        expect(Math.max(-from[axis], to[axis]), id).toBeLessThanOrEqual(def.radius + 0.001);
      }
    }
    if (name === "bag" || name === "feces") expect(mesh.lods[0]!.indices.length / 3, id).toBeLessThan(300);
    expectLevels(mesh, 500);
  }

  const shot = meshes.get("core:stone_shot");
  const block = weaponMeshes().find(mesh => mesh.id === "core:stone_shot");
  expect(shot).toBeDefined();
  expect(block).toBeDefined();
  expect(slots.find(slot => slot.owner === "core:stone" && slot.slot === "shot")?.id).toBe("core:stone_shot");
  const [minimum, maximum] = boundsOf(block!.lods[0]!);
  for (const lod of shot!.lods) {
    const [from, to] = boundsOf(lod);
    for (const axis of [0, 1, 2] as const) {
      expect(from[axis]).toBeGreaterThanOrEqual(minimum[axis] - 0.001);
      expect(to[axis]).toBeLessThanOrEqual(maximum[axis] + 0.001);
    }
  }
  expectLevels(shot!, 500);
});

artTest("droppings ship distinct grounded pickups with icons", async () => {
  await expectItemArt("core:droppings", ["feces_small", "feces_medium", "feces_large", "feces_massive"], []);
});

artTest("egg pairs share the laid shell and colour only the fertile ring", async () => {
  const meshes = await meshesIn("core:eggs");
  const icons = new Map(iconSubjects(CORE_CONTENT, id => meshes.has(id)).map(icon => [icon.owner, icon]));
  const eggSizes = new Set<string>();
  for (const def of CORE_CONTENT) {
    if (def.type !== "prop" || def.class !== "egg" || !def.item || !def.fertile) continue;
    const plain = icons.get(def.item), fertile = icons.get(def.fertile);
    expect(plain, def.item).toMatchObject({ icon: `${def.item}/icon`, mesh: def.mesh });
    expect(fertile, def.fertile).toMatchObject({ icon: `${def.fertile}/icon`, mesh: def.mesh });
    expect(plain!.colors[5], def.item).toBe(plain!.colors[0]);
    expect(fertile!.colors.slice(0, 5), def.fertile).toEqual(plain!.colors.slice(0, 5));
    expect(fertile!.colors[5], def.fertile).not.toBe(plain!.colors[5]);
    const mesh = meshes.get(def.mesh)!;
    eggSizes.add(def.mesh);
    for (const lod of mesh.lods) {
      const [from, to] = boundsOf(lod);
      expect(from[1], def.id).toBeCloseTo(0, 3);
      expect(to[1], def.id).toBeLessThanOrEqual(def.height + 0.001);
      for (const axis of [0, 2] as const) expect(Math.max(-from[axis], to[axis]), def.id).toBeLessThanOrEqual(def.radius + 0.001);
    }
  }
  // A plain and a fertile icon for each egg, and no other.
  const pairs = CORE_CONTENT.filter((d) => d.type === "prop" && d.class === "egg" && d.item && d.fertile).length;
  expect(icons.size).toBe(2 * pairs);
  expect(eggSizes).toEqual(new Set(meshes.keys()));
  expect(eggSizes.size).toBe(5);
  for (const mesh of meshes.values()) expectLevels(mesh, 500);
});


function eggMarkShare(lod: SourceLod): number {
  const positions = lod.positions;
  const marks = (vertex: number): number => Number(lod.colors[vertex]! > REGION_BASE && lod.colors[vertex]! < REGION_BASE + 5);
  let marked = 0, total = 0;
  for (let i = 0; i < lod.indices.length; i += 3) {
    const [a, b, c] = [lod.indices[i]!, lod.indices[i + 1]!, lod.indices[i + 2]!];
    const edge = (from: number) => [0, 1, 2].map(axis => positions[from * 3 + axis]! - positions[a * 3 + axis]!);
    const [ux, uy, uz] = edge(b), [vx, vy, vz] = edge(c);
    const area = Math.hypot(uy! * vz! - uz! * vy!, uz! * vx! - ux! * vz!, ux! * vy! - uy! * vx!);
    marked += area * (marks(a) + marks(b) + marks(c)) / 3;
    total += area;
  }
  return marked / total;
}

artTest("distance eggs keep the fertile ring without enlarging shell markings", async () => {
  const asset = (await assets()).find(entry => entry.id === "core:eggs")!;
  const { cover } = checkMasks(readPicture(`${asset.dir}/tex/shell_mask.png`), readPicture(`${asset.dir}/tex/shell_mask2.png`));
  const painted = cover.slice(1, 5).reduce((sum, region) => sum + region, 0);
  expect(painted).toBeGreaterThan(0);
  for (const mesh of (await meshesIn(asset.id)).values()) {
    expect(mesh.lods.slice(mesh.flat!)).toHaveLength(2);
    for (const [level, lod] of mesh.lods.entries()) {
      const name = `${mesh.id} level ${level}`;
      expect(eggMarkShare(lod), name).toBeLessThanOrEqual(painted);
      expect(new Set(lod.colors), name).toEqual(new Set([REGION_BASE, REGION_BASE + 5]));
      if (level >= mesh.flat!) expect(lod.indices.length / 3, name).toBeLessThanOrEqual(level === mesh.flat ? 165 : 62);
    }
  }
});

artTest("skate surfaces follow their walked shapes at every level", async () => {
  const pack = "core:skate-camp-kits";
  await expectItemArt(pack, ["zzzzzskateboard_assembly", "boat_assembly", "helicopter_assembly"], []);
  await expectStationArt(pack, ["bunk_bed"], []);
  const meshes = await meshesIn(pack);
  const walked = new Map(grayboxMeshes(CORE_CONTENT).map(mesh => [mesh.id, mesh.lods[0]!]));
  const icons = new Map(iconSubjects(CORE_CONTENT, id => meshes.has(id)).map(icon => [icon.owner, icon]));
  const artHit = new Float64Array(1), walkedHit = new Float64Array(1);
  for (const name of ["kicker", "rail", "ledge"]) {
    const id = `core:zzzzzzskate_${name}`;
    const item = `${id}_item`;
    const mesh = meshes.get(id);
    expect(mesh, id).toBeDefined();
    expect(icons.get(item), item).toMatchObject({ icon: `${item}/icon`, mesh: id });
    expectLevels(mesh!, 500);
    const ref = walked.get(id)!;
    const [minimum, maximum] = boundsOf(ref);
    for (const lod of mesh!.lods) {
      const [from, to] = boundsOf(lod);
      for (const axis of [0, 1, 2] as const) {
        expect(from[axis], id).toBeCloseTo(minimum[axis], 3);
        expect(to[axis], id).toBeCloseTo(maximum[axis], 3);
      }
      for (const along of [.02, .11, .24, .44, .63, .84, .98]) {
        for (const across of [.035, .18, .41, .54, .8, .965]) {
          const x = minimum[0] + along * (maximum[0] - minimum[0]);
          const z = minimum[2] + across * (maximum[2] - minimum[2]);
          const hit = nearestTriangle(lod.positions, lod.indices, x, 2, z, 0, -1, 0, artHit);
          const walkedAt = nearestTriangle(ref.positions, ref.indices, x, 2, z, 0, -1, 0, walkedHit);
          expect(hit >= 0, id).toBe(walkedAt >= 0);
          if (walkedAt >= 0) expect(artHit[0]!, id).toBeCloseTo(walkedHit[0]!, 3);
        }
      }
    }
  }
});

artTest("resource nodes keep walked variants and mined remnants within bounds", async () => {
  const meshes = await meshesIn("core:resource-nodes");
  const registry = compileContent(CORE_CONTENT).registry!;
  const forms = nodeForms(registry);
  for (const name of ["oil_rock", "crystal_rock", "obsidian_rock", "clam"]) {
    const kind = registry.index.get(`core:${name}`)!;
    const def = registry.defs[kind];
    if (def?.type !== "node") throw new Error(name);
    expect(def.variants?.length, name).toBe(2);
    for (const [index, variant] of def.variants!.entries()) {
      const key = `core:${name}_${index + 1}`;
      const form = forms.first[kind]! + index * forms.steps[kind]!;
      const left = forms.left[form]!;
      expect([variant.mesh, forms.mesh[form], forms.mesh[left], forms.depleted[left]], key)
        .toEqual([key, key, `${key}_depleted`, 1]);
      const intact = meshes.get(key), spent = meshes.get(forms.mesh[left]!);
      expect(intact, key).toBeDefined();
      expect(spent, key).toBeDefined();
      expect(boundsOf(spent!.lods[0]!)[1][1], key).toBeLessThan(boundsOf(intact!.lods[0]!)[1][1]);
      for (const [mesh, boxes] of [[intact!, variant.boxes], [spent!, variant.depleted?.boxes]] as const) {
        expectLevels(mesh, 500);
        expect(boxes?.length, mesh.id).toBeGreaterThan(0);
        for (const box of boxes!) {
          expect(box.at[1] - box.half[1], mesh.id).toBeGreaterThanOrEqual(-.001);
          expect(box.at[1] + box.half[1], mesh.id).toBeLessThanOrEqual(2 * def.half[1] + .001);
          for (const axis of [0, 2] as const) {
            expect(Math.abs(box.at[axis]) + box.half[axis], mesh.id).toBeLessThanOrEqual(def.half[axis] + .001);
          }
        }
        for (const lod of mesh.lods) {
          const [from, to] = boundsOf(lod);
          expect(from[1], mesh.id).toBeCloseTo(0, 3);
          expect(to[1], mesh.id).toBeLessThanOrEqual(2 * def.half[1] + .001);
          for (const axis of [0, 2] as const) {
            expect(Math.max(-from[axis], to[axis]), mesh.id).toBeLessThanOrEqual(def.half[axis] + .001);
          }
        }
      }
    }
  }
});

artTest("end game pickups ship art and fitted jet equipment ships icons", async () => {
  const pack = "core:end-game";
  await expectItemArt(pack, ["prod", "plasma_charge", "dart_shock", "plasma_cell"], ["prod"]);
  const meshes = await meshesIn(pack);
  const { images, meshes: overrides } = await assetIconInputs();
  const subjects = iconSubjects(CORE_CONTENT, id => meshes.has(id));
  for (const name of ["jet_cannon", "jet_missile_rack", "cannon_round", "jet_missile"]) {
    const id = `core:${name}`;
    const def = CORE_CONTENT.find(entry => entry.id === id);
    if (def?.type !== "item") throw new Error(id);
    expect(def.craft, id).toBeUndefined();
    expect(CORE_CONTENT.some(entry => entry.type === "engram" && entry.item === id), id).toBe(false);
    expect(CORE_CONTENT.some(entry => entry.type === "species" && entry.drops?.some(drop => drop.item === id)), id).toBe(false);
    expect(subjects.some(subject => subject.owner === id), id).toBe(false);
    if (name === "jet_missile") {
      expect(def.ammo?.mesh, id).toBe("core:rocket_round");
      expect(iconSubjects(CORE_CONTENT, key => key === def.ammo?.mesh, overrides).find(subject => subject.owner === id)?.mesh, id)
        .toBe(def.ammo?.mesh);
      continue;
    }
    const icon = images.get(`${id}/icon`);
    expect(icon, id).toBeDefined();
    const picture = readPicture(icon!);
    expect([picture.width, picture.height, picture.channels, picture.depth], id).toEqual([128, 128, 4, 8]);
    const alpha = picture.data.filter((_, at) => at % 4 === 3);
    expect(alpha.some(opacity => opacity === 0) && alpha.some(opacity => opacity === 255), id).toBe(true);
  }
});

artTest("the two soul balls share a profile and light only the occupied lens", async () => {
  const meshes = await meshesIn("core:soul-ball");
  const empty = meshes.get("core:soul_ball")!, full = meshes.get("core:soul_ball_full")!;
  expectLevels(full, 1000);
  expectLevels(empty, 1000);
  expect(full.bounds).toEqual(empty.bounds);
  expect(new Set(full.lods[0]!.bones)).toEqual(new Set([B_PROP_R]));
  expect(full.lods[0]!.indices.length).toBe(empty.lods[0]!.indices.length);
  expect(full.materials!.some(m => (m.emissive ?? 0) > 0)).toBe(true);
  expect(empty.materials!.some(m => (m.emissive ?? 0) > 0)).toBe(false);
  expect(full.lods.at(-1)!.indices.length / 3).toBeLessThanOrEqual(48);
});

artTest("the Tek forge keeps the idle charge inside the pole and the race clear", async () => {
  const meshes = await meshesIn("core:tek-forge");
  const icons = iconSubjects(CORE_CONTENT, id => meshes.has(id));
  expect(icons.find(i => i.owner === "core:piece_forge_tek")?.mesh).toBe("core:forge_tek");
  for (const id of ["core:forge_tek", "core:forge_tek_lit"]) {
    const mesh = meshes.get(id)!, lit = id.endsWith("_lit");
    expectLevels(mesh, 200);
    expect(mesh.materials!.some(m => m.emissive > 0)).toBe(lit);
    for (const [level, lod] of mesh.lods.entries()) {
      const [lo, hi] = boundsOf(lod);
      for (const [axis, radius] of [1.35, 1.55, 1.35].entries()) {
        expect(Math.max(-lo[axis]!, hi[axis]!)).toBeLessThanOrEqual(radius + .001);
      }
      const joints = lod.bones!;
      expect(joints.includes(1)).toBe(true);
      expect(joints.includes(2)).toBe(lit && level < 3);
      expect(lod.indices.every((v, i, ix) => joints[v] === joints[ix[i-i%3]!])).toBe(true);
      expect(joints.every((joint, i) => {
        const r = Math.hypot(lod.positions[3*i]!, lod.positions[3*i+2]!);
        const y = lod.positions[3*i+1]!;
        if (joint === 2) return Math.abs(y+.62) < .18 && r < .2;
        if (joint === 1) return r > .58 && r < .81 && Math.abs(y-.07) < .1;
        return Math.abs(y-.07) > .49 || r > .82;
      })).toBe(true);
    }
  }
});
