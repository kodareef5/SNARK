import { expect, test } from "bun:test";
import { CHUNK_SIZE, TICK_DT, chunkAt, chunkCx, chunkCz, frameKey } from "../../shared/coords.ts";
import { TAU } from "../../shared/math/scalar.ts";
import { Rng } from "../../shared/rng.ts";
import { Body, STANCE_STAND, stanceEye, stepBody } from "../../shared/sim/character.ts";
import { ROUTE_MARGIN } from "../../server/behavior.ts";
import { SKIN, capsuleFree, capsuleKind, groundUnder } from "../../shared/world/collide.ts";
import { CUT_HEIGHT_UNITS, CUT_LOW, CUT_STEP, NodeField, SEA_UNDER, SIZE_STEPS, SIZE_UNITS, cutFormOf, cutHeight, cutSlopeX, cutSlopeZ, cutWord, mix, nodeForms, scatterNodes, type NodeSpot } from "../../shared/world/nodes.ts";
import { PROVING_DIMS, PROVING_NODES_PER_CHUNK, PROVING_SEA_LEVEL, PROVING_ZONED_PER_CHUNK, buildProvingHeightfield, provingNodeLayers, provingNodes } from "../../shared/world/proving.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { nodeLayers, type NodeZoned } from "../../shared/world/mapfile.ts";
import { compileContent } from "../../shared/content/registry.ts";
import type { Def, NodeDef } from "../../shared/content/defs.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { HIT_NODE, HIT_NONE, castWorld, rayHit } from "../../shared/world/ray.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { MAX_NODE_STEM } from "../../shared/content/kinds/nodes.ts";
import { boxesOf, clippedAt, variantRegistry } from "../fixtures/nodes.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const reg = coreRegistry();
const forms = nodeForms(reg);
const hf = buildProvingHeightfield();
const CHUNKS = PROVING_DIMS.chunksX * PROVING_DIMS.chunksZ;
const field = (): NodeField => new NodeField(PROVING_DIMS, reg, provingNodes(hf, reg));
const kind = (id: string) => reg.index.get(id)!;
const spot = (): NodeSpot => ({ kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 });
/** Slots of the two scattered layers, before the listed resource nodes. */
const SCATTERED = PROVING_NODES_PER_CHUNK + PROVING_ZONED_PER_CHUNK;
const KINDS = ["core:tree", "core:oak", "core:palm", "core:fig", "core:banyan", "core:mangrove", "core:rock", "core:rubble", "core:metal_rock", "core:bush", "core:palmetto", "core:fern", "core:seagrape", "core:creeper"];

test("where nodes stand is a pure function of the map: the same every time, dry, off the plaza, on the ground, and of every kind", () => {
  const a = provingNodes(hf, reg);
  const b = provingNodes(buildProvingHeightfield(), coreRegistry());
  const [sa, sb] = [spot(), spot()];
  const counts = new Map<number, number>();
  const sizes = new Set<number>();
  // The two scattered layers' 96 and 48 slots, and the most resource nodes the third lists in a chunk.
  expect(a.perChunk).toBe(SCATTERED + 4);
  for (let chunk = 0; chunk < CHUNKS; chunk++) {
    for (let i = 0; i < a.perChunk; i++) {
      a.at(chunk, i, sa);
      b.at(chunk, i, sb);
      expect(sa.kind === 0 ? [0] : [sa.kind, sa.form, sa.x, sa.y, sa.z, sa.yaw]).toEqual(sb.kind === 0 ? [0] : [sb.kind, sb.form, sb.x, sb.y, sb.z, sb.yaw]);
      if (sa.kind === 0) continue;
      counts.set(sa.kind, (counts.get(sa.kind) ?? 0) + 1);
      expect([forms.kind[sa.form], forms.depleted[sa.form]]).toEqual([sa.kind, 0]);
      if (sa.kind === kind("core:tree")) sizes.add(forms.size[sa.form]!);
      // Dry but for the clams and oil rocks of the sea floor, which the third layer lists in the pool's bowl.
      if (forms.sea[sa.kind] !== SEA_UNDER) expect(hf.heightAt(sa.x, sa.z)).toBeGreaterThan(PROVING_SEA_LEVEL);
      else expect([i >= SCATTERED, hf.heightAt(sa.x, sa.z) < PROVING_SEA_LEVEL]).toEqual([true, true]);
      expect(sa.y).toBe(hf.heightAt(sa.x, sa.z)); // its origin is the ground under it
      expect(Math.max(Math.abs(sa.x - 256), Math.abs(sa.z - 256))).toBeGreaterThan(96);
    }
  }
  const total = [...counts.values()].reduce((x, y) => x + y, 0);
  expect(total).toBeGreaterThan(2500);
  for (const id of ["core:tree", "core:rock", "core:bush"]) expect(counts.get(kind(id))!).toBeGreaterThan(200);
  // The big trees are few: elder oaks among the figs, and banyans only where the ground is level enough for their trunks.
  for (const id of KINDS) expect(counts.get(kind(id)) ?? 0).toBeGreaterThan(10);
  // Every young tree is one of sixteen sizes from 0.85 to 1.15 of its model.
  expect([...sizes].sort((x, y) => x - y)).toEqual(Array.from({ length: SIZE_STEPS }, (_, s) => Math.round((0.85 + (0.3 * s) / 15) * SIZE_UNITS)));
});

test("a world saved before the new kinds came keeps every node where it was and of its kind: the first 96 slots are as they were, but where a rock's footing fails", () => {
  // The rule as it stood: a slot's place and its kind and turn from two hashes of its chunk's frame key, trees, rocks and
  // bushes 5, 3 and 3 beyond the plaza.
  const kinds = [...Array(5).fill(kind("core:tree")), ...Array(3).fill(kind("core:rock")), ...Array(3).fill(kind("core:bush"))] as number[];
  const was = (chunk: number, index: number): number[] => {
    const h = mix(0x51ab, frameKey(PROVING_DIMS, chunk), index);
    const g = mix(h, index, frameKey(PROVING_DIMS, chunk));
    const x = (chunkCx(PROVING_DIMS, chunk) + (h & 0xffff) / 65536) * CHUNK_SIZE;
    const z = (chunkCz(PROVING_DIMS, chunk) + (h >>> 16) / 65536) * CHUNK_SIZE;
    if (Math.max(Math.abs(Math.floor(x) + 0.5 - 256), Math.abs(Math.floor(z) + 0.5 - 256)) <= 99) return [0];
    if (hf.heightAt(x, z) < PROVING_SEA_LEVEL + 0.3 || hf.slopeCosAt(x, z) < 0.85) return [0];
    return [kinds[g % kinds.length]!, x, z, (g >>> 8) & 0xffff];
  };
  const now = provingNodes(hf, reg);
  const s = spot();
  let standing = 0;
  let footless = 0;
  for (let chunk = 0; chunk < CHUNKS; chunk++) {
    for (let i = 0; i < PROVING_NODES_PER_CHUNK; i++) {
      now.at(chunk, i, s);
      const before = was(chunk, i);
      // A rock grows nowhere the ground falls away under its base further than the base is buried.
      if (s.kind === 0 && before[0] === kind("core:rock")) footless++;
      else expect(s.kind === 0 ? [0] : [s.kind, s.x, s.z, s.yaw]).toEqual(before);
      if (s.kind !== 0) standing++;
    }
  }
  expect([standing > 1500, footless]).toEqual([true, 59]);
});

test("the zoned layer's slots keep their places and kinds: an elder oak grows only where the ground was bare, a strangler fig only where a banyan's footing fails, and nothing where a heap's or a metal rock's does", () => {
  // The zones as they were, without the elder oak, and the content without footings.
  const layers = provingNodeLayers(hf);
  const zoned = layers[1] as NodeZoned;
  const before = [layers[0]!, { ...zoned, zones: zoned.zones.map((z) => ({ bare: z.bare + z.kinds.filter(([id]) => id === "core:oak").length, kinds: z.kinds.filter(([id]) => id !== "core:oak") })) }];
  const level = compileContent(CORE_CONTENT.map((d) => (d.type === "node" ? { ...d, footing: undefined } : d))).registry!;
  const was = nodeLayers(PROVING_DIMS, hf, level, before)!;
  const now = provingNodes(hf, reg);
  const [a, b] = [spot(), spot()];
  const changed = new Map<string, number>();
  for (let chunk = 0; chunk < CHUNKS; chunk++) {
    for (let i = PROVING_NODES_PER_CHUNK; i < SCATTERED; i++) {
      was.at(chunk, i, a);
      now.at(chunk, i, b);
      if (a.kind === b.kind) {
        if (a.kind !== 0) expect([b.x, b.y, b.z, b.yaw]).toEqual([a.x, a.y, a.z, a.yaw]);
        continue;
      }
      const key = `${a.kind === 0 ? "bare" : level.ids[a.kind]} to ${b.kind === 0 ? "bare" : reg.ids[b.kind]}`;
      changed.set(key, (changed.get(key) ?? 0) + 1);
      if (a.kind !== 0 && b.kind !== 0) expect([b.x, b.y, b.z, b.yaw]).toEqual([a.x, a.y, a.z, a.yaw]);
    }
  }
  // Of the 30 banyans, 6 stood where the ground falls away under their outer trunks further than they are buried; of the
  // 79 heaps of rubble 7, and of the 19 metal rocks 6, where it falls away under their bases.
  expect(Object.fromEntries(changed)).toEqual({ "bare to core:oak": 57, "core:banyan to core:fig": 6, "core:rubble to bare": 7, "core:metal_rock to bare": 6 });
});

test("a kind with a footing grows only where the ground under it falls no further than it allows, and the kind it names elsewhere", () => {
  // Level ground at 10 m with a cliff down to 4 m at x = 100. A boulder's footing reaches 3 m and allows a fall of 0.5 m.
  const vreg = variantRegistry();
  const dims = { chunksX: 4, chunksZ: 2 };
  const cliff = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 256);
  for (let j = 0; j < cliff.nz; j++) for (let i = 0; i < cliff.nx; i++) cliff.setSample(i, j, i * cliff.cell < 100 ? 10 : 4);
  const [boulder, shrub] = ["test:boulder", "test:shrub"].map((id) => vreg.index.get(id)!);
  const source = scatterNodes(dims, cliff, 3, 256, nodeForms(vreg), () => [boulder!]);
  const s = spot();
  const kinds = new Map<string, number>();
  for (let chunk = 0; chunk < 8; chunk++) {
    for (let i = 0; i < 256; i++) {
      source.at(chunk, i, s);
      if (s.kind === 0 || s.x > 99 || s.x < 92 || cliff.slopeCosAt(s.x, s.z) < 1) continue;
      // Above the cliff: within its reach of the edge a shrub, and a boulder further back. Its reach is counted in whole
      // samples of 2 m, from the sample nearest the origin.
      const key = `${s.x > 97 ? "near" : s.x < 94 ? "back" : "between"} ${s.kind === boulder ? "boulder" : s.kind === shrub ? "shrub" : s.kind}`;
      kinds.set(key, (kinds.get(key) ?? 0) + 1);
    }
  }
  expect([...kinds.keys()].sort()).toEqual(["back boulder", "between boulder", "between shrub", "near shrub"]);
});

test("each node is one of its kind's variants by weight, at one of its sizes, turned every way", () => {
  const vreg = variantRegistry();
  const vforms = nodeForms(vreg);
  const palm = vreg.index.get("test:palm")!;
  const source = scatterNodes(PROVING_DIMS, hf, 99, 256, vforms, () => [palm]);
  const s = spot();
  const variants = [0, 0, 0];
  const sizes = new Set<number>();
  const quarters = [0, 0, 0, 0];
  let n = 0;
  for (let chunk = 0; chunk < CHUNKS; chunk++) {
    for (let i = 0; i < 256; i++) {
      source.at(chunk, i, s);
      if (s.kind === 0) continue;
      n++;
      variants[vforms.variant[s.form]!]!++;
      sizes.add(vforms.size[s.form]!);
      quarters[s.yaw >>> 14]!++;
    }
  }
  // Weights 1, 3 and 2.
  expect(variants.map((v) => Math.round((v / n) * 12))).toEqual([2, 6, 4]);
  expect([...sizes].sort((x, y) => x - y)).toEqual(Array.from({ length: 16 }, (_, k) => Math.round((0.6 + (1.1 * k) / 15) * SIZE_UNITS)));
  for (const q of quarters) expect(Math.abs(q / n - 0.25)).toBeLessThan(0.02);
});

test("heaps of rubble side by side are different heaps: never one variant within 12 m of each other in a chunk, and seldom across chunks", () => {
  // Level ground where one slot in three grows a heap, about 21 a chunk, as in the ruins' rubble zones. The same field
  // with each slot's variant its own hash's, as before the heaps kept apart.
  const dims = { chunksX: 8, chunksZ: 8 };
  const flat = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 256);
  for (let j = 0; j < flat.nz; j++) for (let i = 0; i < flat.nx; i++) flat.setSample(i, j, 5);
  const rubble = kind("core:rubble");
  expect([forms.apart[rubble], forms.sums[rubble]!.length]).toEqual([12, 8]);
  const plainReg = compileContent(CORE_CONTENT.map((d): Def => (d.type === "node" && d.id === "core:rubble" ? { ...d, apart: undefined } : d))).registry!;
  const plainForms = nodeForms(plainReg);
  const kept = scatterNodes(dims, flat, 5, 64, forms, () => [rubble, 0, 0]);
  const plain = scatterNodes(dims, flat, 5, 64, plainForms, () => [plainReg.index.get("core:rubble")!, 0, 0]);
  const [s, p] = [spot(), spot()];
  const heaps: { chunk: number; x: number; z: number; variant: number; was: number }[] = [];
  const used = new Array<number>(8).fill(0);
  for (let chunk = 0; chunk < 64; chunk++) {
    for (let i = 0; i < 64; i++) {
      kept.at(chunk, i, s);
      plain.at(chunk, i, p);
      // Only the variant may differ: the place, the turn and the size are each slot's own.
      expect([s.kind !== 0, s.x, s.z, s.yaw, forms.size[s.form]]).toEqual([p.kind !== 0, p.x, p.z, p.yaw, plainForms.size[p.form]]);
      if (s.kind === 0) continue;
      heaps.push({ chunk, x: s.x, z: s.z, variant: forms.variant[s.form]!, was: plainForms.variant[p.form]! });
      used[forms.variant[s.form]!]!++;
    }
  }
  let [pairs, crossing, same, sameCrossing, wasSame] = [0, 0, 0, 0, 0];
  for (let a = 0; a < heaps.length; a++) {
    for (let b = a + 1; b < heaps.length; b++) {
      const [h, k] = [heaps[a]!, heaps[b]!];
      if (Math.hypot(h.x - k.x, h.z - k.z) >= 12) continue;
      pairs++;
      if (h.chunk !== k.chunk) crossing++;
      if (h.variant === k.variant) {
        if (h.chunk === k.chunk) same++;
        else sameCrossing++;
      }
      if (h.was === k.was) wasSame++;
    }
  }
  expect([heaps.length > 1200, pairs > 1200, crossing > 150]).toEqual([true, true, true]);
  // Within a chunk never; across a chunk's edge about one pair in eight, as every pair was before.
  expect(same).toBe(0);
  expect(sameCrossing / crossing).toBeLessThan(0.25);
  expect(Math.abs(wasSame / pairs - 1 / 8)).toBeLessThan(0.04);
  expect((same + sameCrossing) / pairs).toBeLessThan(0.05);
  // Every heap still about as common as the others.
  for (const n of used) expect(Math.abs(n / heaps.length - 1 / 8)).toBeLessThan(0.03);
});

test("a node's boxes turn and grow with its picture: what the shader draws at a place is what bodies and rays meet there", () => {
  const vreg = variantRegistry();
  const vforms = nodeForms(vreg);
  const palm = vreg.index.get("test:palm")!;
  const f = new NodeField(PROVING_DIMS, vreg, scatterNodes(PROVING_DIMS, hf, 5, 64, vforms, (x, z) => (Math.max(Math.abs(x - 256), Math.abs(z - 256)) > 100 ? [palm, 0, 0, 0] : null)));
  f.retain(0, 16, 1, () => false);
  const world = { hf, structs: new StructureStore(PROVING_DIMS, vreg.halfX, vreg.halfY, vreg.halfZ, null, vreg.parts), nodes: f.store };
  const s = spot();
  let checked = 0;
  let crowded = 0;
  for (let chunk = 0; chunk < CHUNKS && checked < 40; chunk++) {
    for (let i = 0; i < 64 && checked < 40; i++) {
      f.source.at(chunk, i, s);
      // The second palm leans: its upper box stands 0.8 m out along its own x and 0.3 m along its z, 4 m up.
      if (s.kind !== palm || vforms.variant[s.form] !== 1) continue;
      const k = vforms.size[s.form]! / SIZE_UNITS;
      // Where FLAT_MESH_VERTEX puts the middle of that box: the mesh point sized, then turned by the instance's yaw.
      const a = (s.yaw / 65536) * TAU;
      const [lx, ly, lz] = [0.8 * k, 4 * k, 0.3 * k];
      const at = [Math.cos(a) * lx + Math.sin(a) * lz + s.x, ly + s.y, Math.cos(a) * lz - Math.sin(a) * lx + s.z];
      // One leaning over the map's edge is past where a ray looks.
      if (at[0]! < 0 || at[0]! > hf.sizeX || at[2]! < 0 || at[2]! > hf.sizeZ) continue;
      // A look straight down onto it from above meets the node there, at the top of that box.
      expect(castWorld(world, at[0]!, at[1]! + 3, at[2]!, 0, -1, 0, 3)).toBe(HIT_NODE);
      expect([rayHit.ref, rayHit.t]).toEqual([chunk * 65536 + i, expect.closeTo(3 - k, 2)]);
      // A body's head there is in it. The same place across the trunk is in nothing, unless another palm stands there.
      expect(capsuleFree(world, at[0]!, at[1]! - 1.5, at[2]!, 0.1, 1.6)).toBe(false);
      if (castWorld(world, 2 * s.x - at[0]!, at[1]! + 3, 2 * s.z - at[2]!, 0, -1, 0, 3.5) === HIT_NODE) crowded++;
      checked++;
    }
  }
  expect([checked, crowded < 4]).toEqual([40, true]);
});

test("the node store holds only chunks someone is near, minus what is used up", () => {
  // Every kind leaves something used up, so the rocks here leave nothing.
  const bare = compileContent(CORE_CONTENT.map((d): Def => (d.id === "core:rock" && d.type === "node" ? { ...d, variants: d.variants!.map(({ mesh, weight, boxes }) => ({ mesh, weight, boxes })) } : d))).registry!;
  const forms = nodeForms(bare);
  const f = new NodeField(PROVING_DIMS, bare, provingNodes(hf, bare));
  const used = new Set<string>();
  const gone = (chunk: number, i: number) => used.has(`${chunk}:${i}`);
  expect(f.store.count).toBe(0);
  f.retain(27, 1, 1, gone); // a 3 by 3 block of chunks
  const one = f.store.count;
  expect(one).toBeGreaterThan(50);
  expect(f.isLoaded(27)).toBe(true);
  expect(f.isLoaded(0)).toBe(false);
  f.retain(28, 1, 1, gone); // The shared chunks are not filled twice.
  const two = f.store.count;
  expect(two).toBeGreaterThan(one);
  expect(two).toBeLessThan(one * 2);
  f.retain(27, 1, -1, gone);
  expect(f.isLoaded(27)).toBe(true); // still held by the second
  f.retain(28, 1, -1, gone);
  expect(f.store.count).toBe(0);

  // A used-up node of a kind with nothing left of it (a rock) is left out when its chunk is filled. While the chunk is filled,
  // set() puts it back and takes it out.
  const t = f.store;
  f.retain(9, 0, 1, gone);
  const slot = [...Array(PROVING_NODES_PER_CHUNK).keys()].find((i) => t.chunks[9]!.kind[i] !== 0 && forms.left[t.chunks[9]!.kind[i]!] === 0)!;
  const was = t.chunks[9]!.kind[slot]!;
  f.retain(9, 0, -1, gone);
  used.add(`9:${slot}`);
  f.retain(9, 0, 1, gone);
  expect(t.chunks[9]!.kind[slot]).toBe(0);
  f.set(9, slot, true);
  expect(t.chunks[9]!.kind[slot]).toBe(was);
  expect(t.chunks[9]!.hp[slot]).toBe(bare.nodeHits[forms.kind[was]!]!);
  f.set(9, slot, false);
  expect(t.chunks[9]!.kind[slot]).toBe(0);
  f.set(3, 0, true); // The chunk is not filled, so nothing happens.
  expect(f.isLoaded(3)).toBe(false);
  expect(f.kindAt(9, slot)).toBe(forms.kind[was]); // what the map says is there, used up or not
});

test("what is left of a used-up node stands where it was, at its size and turn, is met by bodies and rays, and gives nothing", () => {
  const vreg = variantRegistry();
  const vforms = nodeForms(vreg);
  const [palm, shrub] = ["test:palm", "test:shrub"].map((id) => vreg.index.get(id)!);
  const f = new NodeField(PROVING_DIMS, vreg, scatterNodes(PROVING_DIMS, hf, 6, 64, vforms, () => [palm!, shrub!]));
  const used = new Set<number>();
  f.retain(27, 1, 1, (chunk, i) => used.has(chunk * 256 + i));
  const world = { hf, structs: new StructureStore(PROVING_DIMS, vreg.halfX, vreg.halfY, vreg.halfZ, null, vreg.parts), nodes: f.store };
  const t = f.store.chunks[27]!;
  const s = spot();
  const seen = new Set<string>();
  for (let i = 0; i < 64; i++) {
    f.source.at(27, i, s);
    if (s.kind === 0) continue;
    const live = t.kind[i]!;
    expect([live, f.standing(27, i)]).toEqual([s.form, s.kind]);
    f.set(27, i, false);
    const left = t.kind[i]!;
    seen.add(`${vforms.kind[s.form]}/${vforms.variant[s.form]}`);
    if (s.kind === shrub) {
      // A stripped shrub has a mesh and no boxes: it is drawn, walked through and not looked at.
      expect([vforms.depleted[left], vforms.mesh[left], vforms.parts.start[left + 1]! - vforms.parts.start[left]!]).toEqual([1, "test:shrub_depleted", 0]);
    } else {
      // The third palm leaves its own stump, and the others the kind's. Each is as large and turned as the palm was.
      expect([vforms.depleted[left], vforms.mesh[left], vforms.size[left], vforms.variant[left]]).toEqual([1, vforms.variant[s.form] === 2 ? "test:palm_3_depleted" : "test:palm_depleted", vforms.size[s.form], vforms.variant[s.form]]);
      expect([t.x[i], t.y[i], t.z[i], t.yaw[i], t.hp[i]]).toEqual([Math.fround(s.x), Math.fround(s.y), Math.fround(s.z), s.yaw, 0]);
      const k = vforms.size[left]! / SIZE_UNITS;
      // The stump's top is 0.6 or 0.8 m up at size 1. A look down at the trunk's foot meets it there.
      const top = (vforms.variant[s.form] === 2 ? 0.8 : 0.6) * k;
      const a = (s.yaw / 65536) * TAU;
      const [lx, lz] = vforms.variant[s.form] === 2 ? [-0.3 * k, 0.1 * k] : [0, 0];
      const x = Math.cos(a) * lx + Math.sin(a) * lz + s.x;
      const z = Math.cos(a) * lz - Math.sin(a) * lx + s.z;
      expect(castWorld(world, x, s.y + 3, z, 0, -1, 0, 3)).toBe(HIT_NODE);
      expect([rayHit.ref, rayHit.t]).toEqual([27 * 65536 + i, expect.closeTo(3 - top, 2)]);
    }
    expect(f.standing(27, i)).toBe(0);
    // Grown back, it is the same palm as before.
    f.set(27, i, true);
    expect([t.kind[i], t.hp[i]]).toEqual([live, vreg.nodeHits[s.kind]]);
    // A chunk filled again shows what is left of a used-up node.
    used.add(27 * 256 + i);
  }
  expect([...seen].sort()).toEqual([`${palm}/0`, `${palm}/1`, `${palm}/2`, `${shrub}/0`]);
  f.retain(27, 1, -1, () => false);
  f.retain(27, 1, 1, (chunk, i) => used.has(chunk * 256 + i));
  for (let i = 0; i < 64; i++) {
    f.source.at(27, i, s);
    if (s.kind !== 0) expect(f.store.chunks[27]!.kind[i]).toBe(vforms.left[s.form]);
  }
});

/** The first slot of the proving ground that holds a node of `id`, with a field whose chunk is filled. */
function slotOf(id: string): { f: NodeField; chunk: number; index: number; form: number } {
  const f = field(), s = spot();
  for (let chunk = 0; chunk < CHUNKS; chunk++) {
    for (let index = 0; index < f.source.perChunk; index++) {
      f.source.at(chunk, index, s);
      if (s.kind !== kind(id)) continue;
      f.retain(chunk, 0, 1, () => false);
      return { f, chunk, index, form: s.form };
    }
  }
  throw new Error(`the proving ground has no ${id}`);
}

test("a cut's word round-trips through its three readers, and keeps to its range", () => {
  const word = cutWord(2.5, 0.25, -0.5);
  expect([cutHeight(word), cutSlopeX(word), cutSlopeZ(word)]).toEqual([2.5, 0.25, -0.5]);
  expect(word).toBeLessThanOrEqual(0xffffff);
  // A level cut at the ground is still a word: 0 means no cut.
  const least = cutWord(0, 0, 0), most = cutWord(100, 9, -9);
  expect([least !== 0, cutHeight(least), cutSlopeX(least), cutSlopeZ(least)]).toEqual([true, 1 / CUT_HEIGHT_UNITS, 0, 0]);
  expect([cutHeight(most), cutSlopeX(most), cutSlopeZ(most)]).toEqual([255 / CUT_HEIGHT_UNITS, 127 / 64, -127 / 64]);
  // A word holds the tallest stem content may give.
  expect(MAX_NODE_STEM).toBeLessThanOrEqual(255 / CUT_HEIGHT_UNITS);
});

test("a cut form's boxes are its standing form's boxes clipped level at its height", () => {
  // A palm of middle size, cut 2 m up: its first box ends there and those above are gone.
  const stood = forms.first[kind("core:palm")]! + 8, word = cutWord(2, 0.3, 0), cut = cutFormOf(forms, stood, word);
  expect([forms.cut[cut], forms.whole[cut], cut]).toEqual([3, stood, forms.cuts[stood]! + 2]);
  const want = clippedAt(forms, stood, 2), got = boxesOf(forms, cut);
  expect(got.length).toBe(want.length);
  expect(got.length).toBeLessThan(boxesOf(forms, stood).length);
  got.forEach((b, k) => b.forEach((v, a) => expect(v).toBeCloseTo(want[k]![a]!, 4)));
  expect(Math.max(...got.map((b) => b[1]! + b[4]!))).toBeCloseTo(2, 4);
  // A height between two forms takes the nearer, and one past the stem the highest.
  expect([cutFormOf(forms, stood, cutWord(2.2, 0, 0)), cutFormOf(forms, stood, cutWord(2.3, 0, 0))]).toEqual([cut, cut + 1]);
  expect(cutFormOf(forms, stood, cutWord(15.9, 0, 0))).toBe(forms.cuts[stood]! + forms.cutSteps[stood]! - 1);
  expect(forms.stem[stood]!).toBeGreaterThanOrEqual(CUT_LOW + (forms.cutSteps[stood]! - 1) * CUT_STEP);
  expect([cutFormOf(forms, stood, 0), cutFormOf(forms, cut, word)]).toEqual([0, 0]);
});

test("a cut tree is used up, stands as its cut form, keeps its word and grows back", () => {
  const { f, chunk, index, form } = slotOf("core:palm");
  const t = f.store.chunks[chunk]!, word = cutWord(3, -0.5, 0.25), cut = cutFormOf(forms, form, word);
  expect([f.standing(chunk, index), f.cutAt(chunk, index)]).toEqual([kind("core:palm"), 0]);
  f.set(chunk, index, false, false, word);
  expect([t.kind[index], f.standing(chunk, index), f.cutAt(chunk, index), t.hp[index]]).toEqual([cut, 0, word, 0]);
  expect([forms.depleted[cut], forms.mesh[cut], forms.size[cut], forms.variant[cut], forms.kind[cut]]).toEqual([1, forms.mesh[form]!, forms.size[form]!, forms.variant[form]!, kind("core:palm")]);
  expect(forms.mesh[cut]).not.toBe(forms.mesh[forms.left[form]!]);
  // A ray down the trunk's line meets the stump's top at the cut's height.
  const s = spot();
  f.source.at(chunk, index, s);
  const world = { hf, structs: new StructureStore(PROVING_DIMS, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts), nodes: f.store };
  const [bx, , bz] = boxesOf(forms, cut)[0]!, a = (s.yaw / 65536) * TAU;
  expect(castWorld(world, s.x + Math.cos(a) * bx! + Math.sin(a) * bz!, s.y + 8, s.z + Math.cos(a) * bz! - Math.sin(a) * bx!, 0, -1, 0, 8)).toBe(HIT_NODE);
  expect([rayHit.ref, rayHit.t]).toEqual([chunk * 65536 + index, expect.closeTo(5, 2)]);
  // Crushed, nothing is left and the word goes. Grown back, it is the palm it was.
  f.set(chunk, index, false, true);
  expect([t.kind[index], f.cutAt(chunk, index)]).toEqual([0, 0]);
  f.set(chunk, index, false, false, word);
  f.set(chunk, index, true);
  expect([t.kind[index], f.standing(chunk, index), f.cutAt(chunk, index)]).toEqual([form, kind("core:palm"), 0]);
});

test("a field filled later with a cut word holds the cut form and the word", () => {
  const { f, chunk, index, form } = slotOf("core:tree");
  const word = cutWord(1.5, 0, 0.75), cut = cutFormOf(forms, form, word);
  f.retain(chunk, 0, -1, () => false);
  expect([f.isLoaded(chunk), f.cutAt(chunk, index)]).toEqual([false, 0]);
  const fill = (): void => f.retain(chunk, 0, 1, (_c, i) => i === index, undefined, undefined, undefined, (_c, i) => (i === index ? word : 0));
  fill();
  expect([f.store.chunks[chunk]!.kind[index], f.cutAt(chunk, index), f.standing(chunk, index)]).toEqual([cut, word, 0]);
  f.retain(chunk, 0, -1, () => false);
  expect(f.cutAt(chunk, index)).toBe(0);
  // Without the word the same used-up tree is its short stump.
  f.retain(chunk, 0, 1, (_c, i) => i === index);
  expect([f.store.chunks[chunk]!.kind[index], f.cutAt(chunk, index)]).toEqual([forms.left[form]!, 0]);
});

test("a tree whose stem is 0 has no cut forms, and a word leaves its short stump", () => {
  const banyan = kind("core:banyan");
  for (let form = forms.first[banyan]!; form < forms.first[banyan]! + 3 * forms.steps[banyan]!; form++) expect([forms.cutSteps[form], forms.cuts[form], forms.stem[form]]).toEqual([0, 0, 0]);
  const { f, chunk, index, form } = slotOf("core:banyan");
  const word = cutWord(2, 0, 0);
  expect(cutFormOf(forms, form, word)).toBe(0);
  f.set(chunk, index, false, false, word);
  expect([f.store.chunks[chunk]!.kind[index], f.cutAt(chunk, index)]).toEqual([forms.left[form]!, 0]);
  // Only wood is cut: a rock has none either.
  expect(forms.cutSteps[forms.first[kind("core:rock")]!]).toBe(0);
  // Content refuses a stem too tall for a word at the kind's largest size.
  const tall = compileContent(CORE_CONTENT.map((d): Def => (d.id === "core:palm" && d.type === "node" ? { ...d, variants: d.variants!.map((v) => ({ ...v, stem: 14 })) } : d)));
  expect(tall.errors.some((e) => e.includes("core:palm: a variant's stem"))).toBe(true);
});

test("trees stop a body, rocks stop it or are climbed, bushes do not, and a ray finds every kind", () => {
  const f = field();
  f.retain(0, 16, 1, () => false);
  const world = { hf, structs: new StructureStore(PROVING_DIMS, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts), nodes: f.store };
  const p = reg.move[kind("core:survivor")]!;
  const s = spot();
  const seen = new Set<number>();
  for (let chunk = 0; chunk < CHUNKS && seen.size < KINDS.length; chunk++) {
    for (let i = 0; i < f.source.perChunk; i++) {
      f.source.at(chunk, i, s);
      if (s.kind === 0 || seen.has(s.kind)) continue;
      // Pick one with level ground to its south, so a body can walk straight at it. A body stands where its lower sphere rests.
      const reach = forms.halfZ[s.form]! + p.radius + 0.6;
      const ground = groundUnder(hf, s.x, s.z, p.radius);
      const south = groundUnder(hf, s.x, s.z - reach, p.radius);
      if (Math.abs(south - ground) > 0.3 || !capsuleFree(world, s.x, south, s.z - reach, p.radius, p.height)) continue;
      // And none other where it stands, nor in the way of a look at it: with it taken out, a body fits there and the look
      // meets nothing.
      const first = forms.parts.start[s.form]! * 6;
      const look = (): number => castWorld(world, s.x, s.y + forms.parts.box[first + 1]!, s.z - reach, 0, 0, 1, reach + 1);
      f.store.put(chunk, i, 0, 0, 0, 0, 0, 0, 0, 1);
      const alone = capsuleFree(world, s.x, ground, s.z, p.radius, p.height) && look() === HIT_NONE;
      f.set(chunk, i, true);
      if (!alone) continue;
      seen.add(s.kind);
      const soft = reg.soft[s.kind] === 1;
      expect(capsuleFree(world, s.x, ground, s.z, p.radius, p.height)).toBe(soft);
      const b = new Body();
      b.x = s.x;
      b.z = s.z - reach;
      b.y = south;
      b.grounded = true;
      let closest = Infinity;
      let rose = 0;
      for (let t = 0; t < 90; t++) {
        stepBody(world, b, 0, 127, 0, 0, 0, p, TICK_DT);
        if (!capsuleFree(world, b.x, b.y, b.z, p.radius, p.height)) throw new Error("in solid");
        closest = Math.min(closest, Math.hypot(b.x - s.x, b.z - s.z));
        rose = Math.max(rose, b.y - groundUnder(hf, b.x, b.z, p.radius));
      }
      // A bush is walked through. A tree stops the body or turns it aside before its trunk. A rock does, or the body
      // climbs onto it where its boxes rise in steps it can take.
      if (soft) expect([closest < 0.5, b.z > s.z + 2]).toEqual([true, true]);
      else if (reg.defs[s.kind]?.type === "node" && (reg.defs[s.kind] as NodeDef).material === "stone") expect(closest > p.radius || rose > 0.1).toBe(true);
      else expect(closest).toBeGreaterThan(p.radius);
      // A look level with the middle of its first box, which stands on its origin, from in front of it.
      expect(look()).toBe(HIT_NODE);
      expect(rayHit.ref).toBe(chunk * 65536 + i);
    }
  }
  expect(seen.size).toBe(KINDS.length);
});

/**
 * Bodies of species `who` walking from `sides` sides, on the ground of `w`, at the node of `form` standing alone where `at`
 * says, each straight at the middle of its first box from `from` m off: how far short of that box the most held of them
 * stops, and from how many sides a look level from the eye, from where it stopped, at that box's middle meets the node
 * within a hatchet's swing.
 */
function walkInto(w: { hf: Heightfield; structs: StructureStore }, form: number, at: NodeSpot, who: string, sides: number, from: number): { short: number; looked: number } {
  const nodes = new StructureStore(w.hf.dims, forms.halfX, forms.halfY, forms.halfZ, forms.soft, forms.parts);
  nodes.put(chunkAt(w.hf.dims, at.x, at.z), 0, form, at.x, at.y, at.z, at.yaw, 0, 1, 1);
  const world = { hf: w.hf, structs: w.structs, nodes };
  const p = reg.move[kind(who)]!;
  const b0 = forms.parts.start[form]! * 6;
  const box = forms.parts.box;
  const a = (at.yaw / 65536) * TAU;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const [lx, lz, hx, hz] = [box[b0]!, box[b0 + 2]!, box[b0 + 3]!, box[b0 + 5]!];
  const [mx, mz] = [c * lx + s * lz + at.x, c * lz - s * lx + at.z];
  /** How far a body's axis at (x, z) is from the first box's sides, in the node's own frame. */
  const off = (x: number, z: number): number => {
    const [dx, dz] = [x - at.x, z - at.z];
    return Math.hypot(Math.max(0, Math.abs(c * dx - s * dz - lx) - hx), Math.max(0, Math.abs(s * dx + c * dz - lz) - hz));
  };
  let [short, looked] = [0, 0];
  for (let side = 0; side < sides; side++) {
    const yaw = Math.round((side * 65536) / sides) & 0xffff;
    const t = (yaw / 65536) * TAU;
    const b = new Body();
    [b.x, b.z, b.yaw, b.grounded] = [mx - Math.sin(t) * from, mz - Math.cos(t) * from, yaw, true];
    b.y = groundUnder(w.hf, b.x, b.z, p.radius);
    let [gap, x, y, z] = [Infinity, b.x, b.y, b.z];
    for (let tick = 0; tick < 150; tick++) {
      stepBody(world, b, 0, 127, yaw, 0, 0, p, TICK_DT);
      if (!capsuleFree(world, b.x, b.y, b.z, p.radius, p.height)) throw new Error(`${who} in ${forms.mesh[form]} from side ${side}`);
      if (off(b.x, b.z) - p.radius < gap) [gap, x, y, z] = [off(b.x, b.z) - p.radius, b.x, b.y, b.z];
    }
    short = Math.max(short, gap);
    const d = Math.hypot(mx - x, mz - z);
    if (castWorld(world, x, y + stanceEye(p, STANCE_STAND), z, (mx - x) / d, 0, (mz - z) / d, reg.reach[kind("core:hatchet")]!) === HIT_NODE) looked++;
  }
  return { short, looked };
}

test("a young tree or an elder stops a body at its trunk alone, which a survivor against it looking level meets from every side, and a banyan at each of its trunks, with free ground between", () => {
  const f = field();
  f.retain(0, 16, 1, () => false);
  const world = { hf, structs: new StructureStore(PROVING_DIMS, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts), nodes: f.store };
  const p = reg.move[kind("core:survivor")]!;
  const s = spot();
  const box = forms.parts.box;
  /** Where box `b` of the form at the spot stands: its middle across, and its foot. */
  const placed = (b: number): [number, number, number] => {
    const a = (s.yaw / 65536) * TAU;
    const [lx, lz] = [box[b * 6]!, box[b * 6 + 2]!];
    return [Math.cos(a) * lx + Math.sin(a) * lz + s.x, s.y + box[b * 6 + 1]! - box[b * 6 + 4]!, Math.cos(a) * lz - Math.sin(a) * lx + s.z];
  };
  const meets = (x: number, y: number, z: number): boolean => capsuleKind(forms.parts, s.form, s.x, s.y, s.z, s.yaw, 0, x, y, z, p.radius, p.height, SKIN);
  let [young, elders, banyans] = [0, 0, 0];
  for (let chunk = 0; chunk < CHUNKS && (young < 20 || elders < 10 || banyans < 5); chunk++) {
    for (let i = 0; i < f.source.perChunk; i++) {
      f.source.at(chunk, i, s);
      const [first, end] = [forms.parts.start[s.form]!, forms.parts.start[s.form + 1]!];
      const elder = s.kind === kind("core:oak");
      const inland = Math.min(s.x, s.z, hf.sizeX - s.x, hf.sizeZ - s.z) > 8;
      if (inland && ((s.kind === kind("core:tree") && young < 20) || (elder && elders < 10))) {
        if (elder) elders++;
        else young++;
        // Its trunk, 0.4 to 1.2 m across or an elder's 1.3 to 2.5: a body cannot stand in it, and stands free of it under
        // its limbs.
        expect(forms.mesh[s.form]!.startsWith(elder ? "core:oak_" : "core:tree_")).toBe(true);
        expect(meets(s.x, s.y, s.z)).toBe(true);
        for (let k = 0; k < 8; k++) for (const d of [2.5, 6, 9]) expect(meets(s.x + Math.sin((k * TAU) / 8) * d, s.y, s.z + Math.cos((k * TAU) / 8) * d)).toBe(false);
        // A survivor walking at it on the ground about it, from each of eight sides, is held by its trunk alone, and looking
        // level from there meets it well within a swing.
        expect(walkInto(world, s.form, s, "core:survivor", 8, 4)).toEqual({ short: expect.closeTo(0, 1), looked: 8 });
      }
      if (s.kind === kind("core:banyan") && banyans < 5) {
        banyans++;
        // Its middle trunk and each it let down from its limbs, as far as 12 m out, stop a body standing at its foot, in the
        // node store as in its own boxes. Half way from the middle to each, the ground is free of it.
        expect(end - first).toBeGreaterThan(3);
        for (let b = first; b < end; b++) {
          const [x, y, z] = placed(b);
          expect([meets(x, y, z), capsuleFree(world, x, Math.max(y, hf.heightAt(x, z)), z, p.radius, p.height)]).toEqual([true, false]);
          if (b > first) expect(meets((x + s.x) / 2, s.y, (z + s.z) / 2)).toBe(false);
        }
      }
    }
  }
  expect([young, elders, banyans]).toEqual([20, 10, 5]);
});

test("on level ground every young tree and elder, at its least and largest size, holds a survivor and the tallest mount at its trunk alone, and a survivor against it looking level meets it, from every side", () => {
  const mounts = [...reg.saddleFits].filter((k) => k !== 0).map((k) => reg.ids[k]!);
  const tallest = mounts.reduce((a, b) => (reg.move[kind(b)]!.height > reg.move[kind(a)]!.height ? b : a));
  expect(mounts).toContain("core:rex");
  expect([tallest, reg.move[kind(tallest)]!.height]).toEqual(["core:brachio", 11.97]);
  const tested = new Set(["core:parasaur", "core:rex", "core:stego", "core:spino", tallest]);
  const w = flatWorld(2);
  for (const id of ["core:tree", "core:oak"]) {
    const k = kind(id);
    const steps = forms.steps[k]!;
    for (let v = 0; v < forms.sums[k]!.length; v++) {
      for (const step of [0, steps - 1]) {
        const form = forms.first[k]! + v * steps + step;
        const at = { kind: k, form, x: 32, y: 0, z: 32, yaw: 0 };
        const looks = walkInto(w, form, at, "core:survivor", 16, 7);
        expect([forms.mesh[form], looks.short, looks.looked]).toEqual([forms.mesh[form], expect.closeTo(0, 1), 16]);
        for (const who of tested) {
          const mount = walkInto(w, form, at, who, 16, 7);
          expect([forms.mesh[form], who, mount.short]).toEqual([forms.mesh[form], who, expect.closeTo(0, 1)]);
        }
      }
    }
  }
});

/** A survivor walking at a node of `form` standing alone on level ground, from eight sides. */
function walkAt(form: number): { climbed: number; rose: number; reached: number; tallest: number } {
  const w = flatWorld(2);
  const nodes = new StructureStore(w.dims, forms.halfX, forms.halfY, forms.halfZ, forms.soft, forms.parts);
  const [cx, cz] = [32, 32];
  nodes.put(0, 0, form, cx, 0, cz, 0, 0, 1, 1);
  const world = { hf: w.hf, structs: w.structs, nodes };
  const p = reg.move[kind("core:survivor")]!;
  const box = forms.parts.box;
  const first = forms.parts.start[form]! * 6;
  let tallest = 0;
  for (let b = first; b < forms.parts.start[form + 1]! * 6; b += 6) tallest = Math.max(tallest, box[b + 1]! + box[b + 4]!);
  const d = [0, 0, 0];
  let [climbed, highest, reached] = [0, 0, 0];
  for (let side = 0; side < 8; side++) {
    const a = (side * TAU) / 8;
    const b = new Body();
    [b.x, b.y, b.z, b.grounded] = [cx - Math.sin(a) * 6, 0, cz - Math.cos(a) * 6, true];
    // Where it stands at the stone: as near as it comes on the ground, before it climbs if it does.
    let [standX, standZ, closest, rose, stood] = [b.x, b.z, Infinity, 0, false];
    for (let t = 0; t < 120; t++) {
      stepBody(world, b, 0, 127, Math.round((side * 65536) / 8) & 0xffff, 0, 0, p, TICK_DT);
      if (!capsuleFree(world, b.x, b.y, b.z, p.radius, p.height)) throw new Error(`in ${forms.mesh[form]} from side ${side}`);
      const near = Math.hypot(b.x - cx, b.z - cz);
      rose = Math.max(rose, b.y);
      // It climbs a stone if it comes to stand on it.
      if (b.grounded && b.y > 0.05) stood = true;
      if (rose < 0.05 && near < closest) [standX, standZ, closest] = [b.x, b.z, near];
    }
    if (stood) climbed++;
    highest = Math.max(highest, rose);
    // From there, a swing at the middle of its first box meets it within a pick's reach.
    const eye = stanceEye(p, STANCE_STAND);
    const [tx, ty, tz] = [cx + box[first]! - standX, box[first + 1]! - eye, cz + box[first + 2]! - standZ];
    const far = Math.hypot(tx, ty, tz);
    [d[0], d[1], d[2]] = [tx / far, ty / far, tz / far];
    if (castWorld(world, standX, eye, standZ, d[0]!, d[1]!, d[2]!, reg.reach[kind("core:pick")]!) === HIT_NODE) reached++;
  }
  // It never stands higher than the stone's boxes reach.
  expect(highest).toBeLessThanOrEqual(tallest + 0.01);
  return { climbed, rose: highest, reached, tallest };
}

/**
 * Of a stone of `form` standing taller than a survivor's waist, the lowest of its boxes, in metres over the ground, and
 * how tall it stands; 0 and its height where it is no taller than the waist.
 */
function lowestOfTall(form: number): [number, number] {
  const box = forms.parts.box;
  const tops: number[] = [];
  for (let b = forms.parts.start[form]! * 6; b < forms.parts.start[form + 1]! * 6; b += 6) tops.push(box[b + 1]! + box[b + 4]!);
  const tallest = Math.max(...tops);
  return [tallest > WAIST ? Math.min(...tops) : 0, tallest];
}

/** A survivor's waist, and the least a box of a stone taller than it may rise: more than a step of 0.5 m, with room. */
const WAIST = 1;
const NO_LEDGE = 0.6;

test("no stone taller than a survivor's waist has a box that rises a step or less from the ground, or is walked onto from any side, at any size, and the low slabs are walked onto", () => {
  // Every size of every stone: its sides rise more than a step at once, so it is jumped onto, as in the reference game,
  // and not walked up. A walk is stopped by a box that rises more than the step, 0.5 m.
  let tall = 0;
  for (const id of ["core:rock", "core:rubble", "core:metal_rock"]) {
    const k = kind(id);
    for (let form = forms.first[k]!; form < forms.first[k]! + forms.sums[k]!.length * forms.steps[k]!; form++) {
      const [lowest] = lowestOfTall(form);
      if (lowest === 0) continue;
      tall++;
      expect([forms.mesh[form], lowest >= NO_LEDGE, walkAt(form).climbed]).toEqual([forms.mesh[form], true, 0]);
    }
  }
  expect(tall).toBeGreaterThan(100);
  // The low slabs, no taller than the waist at any size, are walked onto from every side at their least and most, but for
  // one side of rock_5 at its largest, where its 0.56 m box meets its 0.38 m one.
  for (const mesh of ["core:rock_4", "core:rock_5"]) {
    const k = kind("core:rock");
    const v = forms.mesh.indexOf(mesh) - forms.first[k]!;
    for (const step of [0, forms.steps[k]! - 1]) expect([mesh, step, walkAt(forms.first[k]! + v + step).climbed]).toEqual([mesh, step, mesh === "core:rock_5" && step > 0 ? 7 : 8]);
  }
});

/** From how many of eight sides a body of species `who`, walking at the middle of a node of `form` on level ground, steps onto it and on past it. */
function overFrom(form: number, who: string): number {
  const w = flatWorld(2);
  const nodes = new StructureStore(w.dims, forms.halfX, forms.halfY, forms.halfZ, forms.soft, forms.parts);
  const [cx, cz] = [32, 32];
  nodes.put(0, 0, form, cx, 0, cz, 0, 0, 1, 1);
  const world = { hf: w.hf, structs: w.structs, nodes };
  const p = reg.move[kind(who)]!;
  const box = forms.parts.box;
  const first = forms.parts.start[form]! * 6;
  const from = Math.max(box[first + 3]!, box[first + 5]!) + p.radius + 1;
  let over = 0;
  for (let side = 0; side < 8; side++) {
    const yaw = Math.round((side * 65536) / 8) & 0xffff;
    const [ux, uz] = [Math.sin((yaw / 65536) * TAU), Math.cos((yaw / 65536) * TAU)];
    const b = new Body();
    [b.x, b.y, b.z, b.yaw, b.grounded] = [cx - ux * from, 0, cz - uz * from, yaw, true];
    let rose = 0;
    for (let t = 0; t < Math.ceil(((3 * from) / p.walkSpeed) * 30); t++) {
      stepBody(world, b, 0, 127, yaw, 0, 0, p, TICK_DT);
      if (!capsuleFree(world, b.x, b.y, b.z, p.radius, p.height)) throw new Error(`${who} in ${forms.mesh[form]} from side ${side}`);
      rose = Math.max(rose, b.y);
    }
    if (rose > 0.05 && (b.x - cx) * ux + (b.z - cz) * uz > from - 0.5) over++;
  }
  return over;
}

test("every tree's stump but a mangrove's, at its least and largest size, is stepped onto and over by a survivor and every creature from every side, and a mangrove's cage of roots bars the way", () => {
  const walkers = ["core:survivor", ...reg.ids.filter((id, k) => (reg.defs[k] as { class?: string } | undefined)?.class === "creature" && reg.move[k] && !reg.move[k]!.aquatic)];
  expect(walkers.length).toBeGreaterThan(3);
  for (const id of ["core:tree", "core:palm", "core:oak", "core:fig", "core:banyan", "core:mangrove"]) {
    const k = kind(id);
    const steps = forms.steps[k]!;
    for (let v = 0; v < forms.sums[k]!.length; v++) {
      for (const step of [0, steps - 1]) {
        const stump = forms.left[forms.first[k]! + v * steps + step]!;
        const caged = id === "core:mangrove";
        for (const who of caged ? ["core:survivor"] : walkers) expect([forms.mesh[stump], who, overFrom(stump, who)]).toEqual([forms.mesh[stump], who, caged ? 0 : 8]);
      }
    }
  }
});

test("a pick's swing meets every stone and broken base from where a survivor stands at it", () => {
  for (const id of ["core:rock", "core:rubble", "core:metal_rock"]) {
    const k = kind(id);
    const steps = forms.steps[k]!;
    for (let v = 0; v < forms.sums[k]!.length; v++) {
      for (const step of [0, steps - 1]) {
        const form = forms.first[k]! + v * steps + step;
        for (const f of [form, forms.left[form]!]) {
          expect([forms.mesh[f], walkAt(f).reached]).toEqual([forms.mesh[f], 8]);
        }
      }
    }
  }
});

test("a used-up rock leaves its broken base, which bodies and rays meet as its own boxes say, and the rock as it was grows back", () => {
  const f = field();
  f.retain(0, 16, 1, () => false);
  const structs = new StructureStore(PROVING_DIMS, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const s = spot();
  const box = forms.parts.box;
  const p = reg.move[kind("core:survivor")]!;
  /**
   * What the store holds in the slot, standing alone: how high over its origin a look straight down at the middle of the
   * form's first box meets it. A body standing there is in it.
   */
  const looked = (chunk: number, i: number, form: number): number => {
    const t = f.store.chunks[chunk]!;
    expect([t.kind[i], t.x[i], t.y[i], t.z[i], t.yaw[i]]).toEqual([form, Math.fround(s.x), Math.fround(s.y), Math.fround(s.z), s.yaw]);
    const alone = new StructureStore(PROVING_DIMS, forms.halfX, forms.halfY, forms.halfZ, forms.soft, forms.parts);
    alone.put(chunk, i, form, s.x, s.y, s.z, s.yaw, 0, 1, 1);
    const b = forms.parts.start[form]! * 6;
    const a = (s.yaw / 65536) * TAU;
    const [lx, lz] = [box[b]!, box[b + 2]!];
    const [x, z] = [Math.cos(a) * lx + Math.sin(a) * lz + s.x, Math.cos(a) * lz - Math.sin(a) * lx + s.z];
    expect(capsuleKind(forms.parts, form, s.x, s.y, s.z, s.yaw, 0, x, s.y, z, p.radius, p.height, SKIN)).toBe(true);
    expect([castWorld({ hf, structs, nodes: alone }, x, s.y + 6, z, 0, -1, 0, 6), rayHit.ref]).toEqual([HIT_NODE, chunk * 65536 + i]);
    return 6 - rayHit.t;
  };
  /**
   * The top of the highest of the form's boxes over the middle of its first, or NaN where a box's side passes within a
   * centimetre of it, as one of the rubble's does by design: which side of it a look falls is then rounding's.
   */
  const highest = (form: number): number => {
    const b0 = forms.parts.start[form]! * 6;
    let most = -Infinity;
    for (let b = b0; b < forms.parts.start[form + 1]! * 6; b += 6) {
      const [dx, dz] = [Math.abs(box[b0]! - box[b]!) - box[b + 3]!, Math.abs(box[b0 + 2]! - box[b + 2]!) - box[b + 5]!];
      if ((Math.abs(dx) < 0.01 && dz < 0.01) || (Math.abs(dz) < 0.01 && dx < 0.01)) return NaN;
      if (dx <= 0 && dz <= 0) most = Math.max(most, box[b + 1]! + box[b + 4]!);
    }
    return most;
  };
  // The first ten of each kind.
  const stones = new Map(["core:rock", "core:rubble", "core:metal_rock"].map((id) => [kind(id), 0]));
  for (let chunk = 0; chunk < CHUNKS; chunk++) {
    for (let i = 0; i < f.source.perChunk; i++) {
      f.source.at(chunk, i, s);
      if ((stones.get(s.kind) ?? 10) >= 10 || Number.isNaN(highest(s.form) + highest(forms.left[s.form]!))) continue;
      stones.set(s.kind, stones.get(s.kind)! + 1);
      const whole = looked(chunk, i, s.form);
      expect(whole).toBeCloseTo(highest(s.form), 1);
      f.set(chunk, i, false);
      const left = forms.left[s.form]!;
      expect([f.store.chunks[chunk]!.kind[i], forms.depleted[left], forms.mesh[left]]).toEqual([left, 1, `${forms.mesh[s.form]}_depleted`]);
      // The broken base is met at its own boxes' top, lower than the rock's, until it grows back.
      const base = looked(chunk, i, left);
      expect([base, base < whole]).toEqual([expect.closeTo(highest(left), 1), true]);
      f.set(chunk, i, true);
      expect(looked(chunk, i, s.form)).toBe(whole);
    }
  }
  expect([...stones.values()]).toEqual([10, 10, 10]);
});

test("a creature's way is found again when anything within the reach of the widest node or piece changes, with its own radius", () => {
  const nodes = new StructureStore(PROVING_DIMS, forms.halfX, forms.halfY, forms.halfZ, forms.soft, forms.parts);
  const pieces = new StructureStore(PROVING_DIMS, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const widest = Math.max(...nodes.spread, ...pieces.spread);
  expect(widest).toBeGreaterThan(12); // a banyan's outer trunks
  // Only walking bodies request these paths. Vehicles use their own controller and collision geometry.
  const walkingRadii = reg.bodyRadius.filter((_, kind) => !reg.vehicle[kind]);
  expect(widest + Math.max(...walkingRadii)).toBeLessThanOrEqual(ROUTE_MARGIN);
});

test("fuzz: bodies wandering among trees and rocks are always in free space", () => {
  const f = field();
  f.retain(0, 16, 1, () => false);
  const world = { hf, structs: new StructureStore(PROVING_DIMS, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts), nodes: f.store };
  const p = reg.move[kind("core:survivor")]!;
  for (let seed = 1; seed <= 4; seed++) {
    const rng = new Rng(seed);
    const b = new Body();
    do {
      b.x = rng.range(40, 470);
      b.z = rng.range(40, 470);
      b.y = hf.heightAt(b.x, b.z);
    } while (b.y < 0 || !capsuleFree(world, b.x, b.y, b.z, p.radius, p.height));
    b.grounded = true;
    let moveX = 0;
    let moveZ = 127;
    let yaw = 0;
    let buttons = 0;
    for (let i = 0; i < 5000; i++) {
      if (rng.int(25) === 0) {
        moveX = rng.int(255) - 127;
        moveZ = rng.int(255) - 127;
        yaw = rng.int(65536);
        buttons = rng.int(4);
      }
      stepBody(world, b, moveX, moveZ, yaw, 0, buttons, p, TICK_DT);
      if (!capsuleFree(world, b.x, b.y, b.z, p.radius, p.height)) throw new Error(`seed ${seed} in solid at tick ${i}: ${b.x}, ${b.y}, ${b.z}`);
    }
  }
});
