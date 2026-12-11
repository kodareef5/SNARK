import { expect, test } from "bun:test";
import { TreeFalls } from "../../client/core/tree-fall.ts";
import type { TreePresentationEvent } from "../../client/core/vehicle-trees.ts";
import "../../client/core/effects-late.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { COLUMN_FLOATS, FELL, FELL_EATEN, FELL_FLOATS, FELL_STUMP, FELL_STUMPS, FELL_TOP, fellMode } from "../../client/core/render/fell-cut.ts";
import "../../client/core/render/fell-late.ts";
import { BONE_FLOATS, DRAW_ONE_BONE, DRAW_SKINNED, TRANSIENT_BUFFER } from "../../client/core/render/packet.ts";
import { NODE_BUFFERS } from "../../client/core/render/scene.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { SIZE_UNITS, cutWord } from "../../shared/world/nodes.ts";
import { PICK_CUT, PICK_ENTITY, PICK_SKY, PICK_STRUCTURE } from "../../tools/snap/raster.ts";
import { BuildSounds } from "../../client/core/sound/build.ts";
import { cueKey } from "../../shared/sound/cues.ts";
import { WOOD, nodeWorld, type NodeWorld } from "../fixtures/nodeworld.ts";
import { coreRegistry } from "../fixtures/world.ts";
const event: TreePresentationEvent = { action: "break", ref: 0, kind: 1, form: 1, x: 64, y: 0, z: 64, yaw: 0, dx: 0, dz: 1, tick: 1 };

test("cosmetic tree falls follow the impact direction, remain bounded, survive confirmation and cancel on rejection", () => {
  const falls = new TreeFalls(); falls.add(event, 100);
  let pose = new Float64Array(12); falls.frame(100, (_event, frame) => pose.set(frame));
  expect(pose[5]).toBe(1); expect(pose[9]).toBe(0); expect(pose[11]).toBe(64);
  falls.frame(600, (_event, frame) => pose.set(frame)); expect(pose[9]!).toBeGreaterThan(.2); expect(pose[5]!).toBeLessThan(1);
  falls.add({ ...event, action: "confirm" }, 600); expect(falls.count).toBe(1);
  falls.add({ ...event, action: "revoke" }, 600); expect(falls.count).toBe(0);
  for (let ref = 0; ref < 100; ref++) falls.add({ ...event, ref }, 1000);
  expect(falls.count).toBe(16); let drawn = 0; falls.frame(1500, (_event, frame) => { drawn++; expect([...frame].every(Number.isFinite)).toBe(true); });
  expect(drawn).toBe(16); falls.frame(2400, () => { throw new Error("expired fall drawn"); }); expect(falls.count).toBe(0);
});

test("the actual scene renders the existing tree mesh with a bounded single-bone fall and drops it on expiry", () => {
  const w = nodeWorld({ chunksX: 4, chunksZ: 4, kinds: [WOOD], perChunk: 1 });
  w.stand(100, 100); const spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 }; w.source.at(5, 0, spot);
  w.look(spot.x, spot.y + 3, spot.z - 15, 0); const ref = 5 * 65536;
  w.frame(); w.scene.hideNode(ref, true); w.scene.treeFalls.add({ ...event, ...spot, ref }, w.scene.now);
  const p = w.frame(), mesh = w.scene.assets.table.find(w.field.forms.mesh[spot.form]!);
  const draws = Array.from({ length: p.drawCount }, (_, i) => i).filter(i => p.drawBuffer[i] === TRANSIENT_BUFFER && p.drawMesh[i] === mesh);
  expect(draws.length).toBeGreaterThan(0);
  expect(draws.every(i => (p.drawFlags[i]! & (DRAW_ONE_BONE | DRAW_SKINNED)) === (DRAW_ONE_BONE | DRAW_SKINNED))).toBe(true);
  // Its own bone, and the pose it stands in: one that leaves each vertex where the mesh has it.
  expect(p.boneCount).toBe(2); expect(w.field.store.chunks[5]!.kind[0]).toBe(spot.form);
  w.scene.now += 1500; w.frame(); expect(w.scene.treeFalls.count).toBe(0);
});

test("a falling tree stands in a pose of its own, so the frame's first bone does not move it", () => {
  const w = nodeWorld({ chunksX: 4, chunksZ: 4, kinds: [WOOD], perChunk: 1 });
  w.stand(100, 100); const spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 }; w.source.at(5, 0, spot);
  w.look(spot.x, spot.y + 3, spot.z - 15, 0);
  // The pixels of the tree as it stands, and of its fall as it begins: the same tree in the same place.
  w.frame(true);
  const id = (NODE_BUFFERS + 5) * 65536, stands = Array.from(w.raster.pickKind, (k, i) => k === PICK_STRUCTURE && w.raster.pickId[i] === id);
  w.scene.hideNode(id - NODE_BUFFERS * 65536, true); w.scene.treeFalls.add({ ...event, ...spot, ref: 5 * 65536 }, w.scene.now);
  const p = w.frame(true), falls = (): boolean[] => Array.from(w.raster.pickKind, (k) => k === PICK_ENTITY);
  const shared = (a: boolean[], b: boolean[]): number => a.filter((on, i) => on && b[i]).length / a.filter((on, i) => on || b[i]).length;
  expect(stands.filter(Boolean).length).toBeGreaterThan(20);
  expect(shared(stands, falls())).toBeGreaterThan(0.8);
  // The frame's first bone is the tree's own, which places and sizes it, and the tree stands in the bone after it.
  const d = Array.from({ length: p.drawCount }, (_, i) => i).find((i) => p.drawBuffer[i] === TRANSIENT_BUFFER)!;
  expect([new DataView(p.transient.buffer, p.transient.byteOffset).getUint16(p.drawFirst[d]! * INSTANCE_BYTES + 12, true), p.drawOffset[d * 3]]).toEqual([0, 1]);
  expect([...p.bones.subarray(0, BONE_FLOATS)]).not.toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  expect([...p.bones.subarray(BONE_FLOATS, BONE_FLOATS * 2)]).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  // Standing in the frame's first bone, as it once did, it is placed twice and is somewhere else.
  for (let k = 0; k < p.drawCount; k++) if (p.drawBuffer[k] === TRANSIENT_BUFFER) p.drawOffset[k * 3] = 0;
  w.raster.render(p);
  expect(shared(stands, falls())).toBeLessThan(0.5);
});

test("tree impact feedback layers existing wood and hull sounds once per queued impact", () => {
  const reg = coreRegistry(), sounds = new BuildSounds(reg, () => -1), heard: number[] = [];
  sounds.treeImpact(reg.index.get("core:tree")!, 1, 2, 3);
  const hear = (_owner: number, cue: number) => heard.push(cue);
  sounds.update(1, 2, 3, hear, () => {}); sounds.update(1, 2, 3, hear, () => {});
  expect(heard).toEqual([cueKey("felled"), cueKey("hit/metal")]);
});

/**
 * A wood of boxes, eight to a chunk, the body in chunk 5; two trees of its first mesh there, by slot, and that mesh.
 * The camera looks at the first from the side; `over` looks down on the chunk, both trees in view.
 */
function wood(tier = "medium"): { w: NodeWorld; a: number; b: number; mesh: number; over: () => void } {
  const w = nodeWorld({ chunksX: 4, chunksZ: 4, kinds: [WOOD], perChunk: 8, tier: tierOf(tier) });
  w.stand(100, 100);
  const spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 }, slots: number[] = [];
  for (let i = 0; i < 8; i++) {
    w.source.at(5, i, spot);
    if (spot.kind !== 0 && w.field.forms.mesh[spot.form] === `${WOOD}_1` && w.field.forms.cutSteps[spot.form]! > 0) slots.push(i);
  }
  w.source.at(5, slots[0]!, spot);
  w.look(spot.x, spot.y + 4, spot.z - 14, 0, -0.1);
  return { w, a: slots[0]!, b: slots[1]!, mesh: w.mesh(`${WOOD}_1`), over: () => w.look(96, spot.y + 70, 95, 0, -1.5) };
}

test("every draw and caster of a cut range carries the cut, and a standing range of the same mesh none", () => {
  const { w, a, b, mesh, over } = wood(), word = cutWord(1.5, 0.25, -0.125), buffer = NODE_BUFFERS + 5;
  expect(b).toBeGreaterThan(-1);
  w.frame(true);
  w.cut(5, a, word);
  over();
  const p = w.frame(true), card = w.card.get(buffer)!, ia = card.slots.indexOf(a), ib = card.slots.indexOf(b);
  // The cut tree's instance holds its word in its spare regions. The standing one's are empty.
  expect([...card.data.subarray(ia * INSTANCE_BYTES + 15, ia * INSTANCE_BYTES + 18)]).toEqual([word & 255, (word >> 8) & 255, word >> 16]);
  expect([...card.data.subarray(ib * INSTANCE_BYTES + 15, ib * INSTANCE_BYTES + 18)]).toEqual([0, 0, 0]);
  const column = [...(w.scene as unknown as { fellOfMesh: Float32Array }).fellOfMesh.subarray(mesh * COLUMN_FLOATS, mesh * COLUMN_FLOATS + 7)];
  expect(column[4]).toBeGreaterThan(0.4);
  const rows = (fell: Float32Array, count: number, bufferOf: Uint32Array, first: Uint32Array, instances: Uint32Array, meshOf: Uint16Array): { cut: number; stands: number } => {
    let cut = 0, stands = 0;
    for (let d = 0; d < count; d++) {
      if (bufferOf[d] !== buffer || meshOf[d] !== mesh) continue;
      const holds = (i: number): boolean => first[d]! <= i && i < first[d]! + instances[d]!, code = fell[d * FELL_FLOATS + FELL.code]!;
      // A range holds cut trees or standing ones, never both.
      expect(holds(ia) && holds(ib)).toBe(false);
      if (holds(ia)) {
        cut++;
        expect([fellMode(code), [...fell.subarray(d * FELL_FLOATS + FELL.line, d * FELL_FLOATS + FELL.line + 7)]]).toEqual([FELL_STUMPS, column]);
      } else expect(code).toBe(0);
      if (holds(ib)) stands++;
    }
    return { cut, stands };
  };
  const draws = rows(p.drawFell, p.drawCount, p.drawBuffer, p.drawFirst, p.drawInstances, p.drawMesh);
  const casters = rows(p.casterFell, p.casterCount, p.casterBuffer, p.casterFirst, p.casterInstances, p.casterMesh);
  expect([draws.cut > 0, draws.stands > 0, casters.cut > 0, casters.stands > 0]).toEqual([true, true, true, true]);
  // Drawn from the side, the stump ends at its plane: none of its pixels is as high as the standing tree's crown.
  w.look(w.field.store.chunks[5]!.x[a]!, w.field.store.chunks[5]!.y[a]! + 4, w.field.store.chunks[5]!.z[a]! - 14, 0, -0.1);
  w.frame(true);
  const id = buffer * 65536 + a, seen = [...w.raster.pickId.keys()].filter((i) => w.raster.pickId[i] === id && w.raster.pickKind[i] !== PICK_SKY);
  expect(seen.length).toBeGreaterThan(3);
  expect(seen.every((i) => Math.floor(i / w.W) > w.H * 0.4)).toBe(true);
});

test("a cut tree whose word is not to hand is cut level where its boxes are, and grown back it stands whole", () => {
  const { w, a } = wood(), buffer = NODE_BUFFERS + 5;
  // The row says cut, as a late joiner's does, and the scene is asked for no word.
  (w.scene as unknown as { nearStore: { world: { cutAt?: unknown } } }).nearStore.world = { ...(w.scene as unknown as { nearStore: { world: object } }).nearStore.world, cutAt: undefined };
  w.cut(5, a, cutWord(2.6, 0.5, 0.5));
  w.frame();
  let card = w.card.get(buffer)!, i = card.slots.indexOf(a);
  // Its form's boxes are clipped at 2.5 m: the nearest of its cut heights.
  expect([...card.data.subarray(i * INSTANCE_BYTES + 15, i * INSTANCE_BYTES + 18)]).toEqual([2.5 * 16, 128, 128]);
  w.tell(5, []);
  const p = w.frame();
  card = w.card.get(buffer)!;
  i = card.slots.indexOf(a);
  expect([...card.data.subarray(i * INSTANCE_BYTES + 15, i * INSTANCE_BYTES + 18)]).toEqual([0, 0, 0]);
  for (let d = 0; d < p.drawCount; d++) expect(p.drawFell[d * FELL_FLOATS + FELL.code]).toBe(0);
});

test("a cut tree's two sides on bones of their own stand where the tree stood, and cast", () => {
  const { w, a } = wood(), spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 }, still = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  w.source.at(5, a, spot);
  // The tree as it stands, by its pixels, and the level it is drawn at.
  const p0 = w.frame(true), i = w.card.get(NODE_BUFFERS + 5)!.slots.indexOf(a);
  const id = (NODE_BUFFERS + 5) * 65536 + a, stands = Array.from(w.raster.pickKind, (k, at) => k !== PICK_SKY && w.raster.pickId[at] === id);
  expect(stands.filter(Boolean).length).toBeGreaterThan(30);
  const level = p0.drawLod[[...Array(p0.drawCount).keys()].find((d) => p0.drawBuffer[d] === NODE_BUFFERS + 5 && p0.drawFirst[d]! <= i && i < p0.drawFirst[d]! + p0.drawInstances[d]!)!]!;
  // Hidden, and drawn in its place as a stump and a top at rest, where the frame draws its falling trees.
  w.scene.hideNode(5 * 65536 + a, true);
  const word = cutWord(2, 0.25, -0.125), falls = w.scene.treeFalls as unknown as { frame: () => void };
  Object.defineProperty(falls, "count", { get: () => 1 });
  falls.frame = () => {
    for (const side of [FELL_STUMP, FELL_TOP]) w.scene.showFelled(w.cam, spot.form, spot.x, spot.y, spot.z, spot.yaw, word, still, side, side === FELL_TOP ? 0.5 : 0, level);
  };
  const p = w.frame(true), pieces = [...Array(p.drawCount).keys()].filter((d) => p.drawBuffer[d] === TRANSIENT_BUFFER);
  expect(pieces.map((d) => fellMode(p.drawFell[d * FELL_FLOATS + FELL.code]!)).sort()).toEqual([FELL_STUMP, FELL_TOP]);
  // Each stands in a pose that leaves it where its mesh has it, and carries its plane in the mesh's own space: the heat is the top's.
  for (const d of pieces) {
    expect([...p.bones.subarray(p.drawOffset[d * 3]! * BONE_FLOATS, (p.drawOffset[d * 3]! + 1) * BONE_FLOATS)]).toEqual(still);
    expect(p.drawFell[d * FELL_FLOATS + FELL.heat]).toBe(fellMode(p.drawFell[d * FELL_FLOATS + FELL.code]!) === FELL_TOP ? 0.5 : 0);
    expect(p.drawFell[d * FELL_FLOATS + FELL.plane + 2]).toBeCloseTo(2 / (w.field.forms.size[spot.form]! / SIZE_UNITS), 5);
  }
  const shown = Array.from(w.raster.pickKind, (k) => k === PICK_ENTITY || k === PICK_CUT);
  const shared = stands.filter((on, i) => on && shown[i]).length / stands.filter((on, i) => on || shown[i]).length;
  expect(shared).toBeGreaterThan(0.9);
  // Their casters carry the same cut.
  const cast = [...Array(p.casterCount).keys()].filter((e) => p.casterBuffer[e] === TRANSIENT_BUFFER);
  expect(cast.length).toBeGreaterThan(1);
  for (const e of cast) expect([FELL_STUMP, FELL_TOP]).toContain(fellMode(p.casterFell[e * FELL_FLOATS + FELL.code]!));
  // The top alone, lifted a metre, is a metre up the picture.
  falls.frame = () => w.scene.showFelled(w.cam, spot.form, spot.x, spot.y, spot.z, spot.yaw, word, [1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0], FELL_TOP, 0, level);
  w.frame(true);
  const lifted = Array.from(w.raster.pickKind, (k) => k === PICK_ENTITY || k === PICK_CUT), rowOf = (mask: boolean[]): number => Math.floor(mask.indexOf(true) / w.W);
  expect(rowOf(lifted)).toBeLessThan(rowOf(shown));
});

test("a hot stump is a draw of its own with its heat, and joins its range again when cold", () => {
  const { w, a, b, mesh, over } = wood(), buffer = NODE_BUFFERS + 5, word = cutWord(1.5, 0.25, -0.125), spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
  w.frame();
  // Two stumps of one mesh: one cut long ago, one by a blade now.
  w.cut(5, b, word);
  w.frame();
  w.source.at(5, a, spot);
  w.cut(5, a, word);
  w.scene.fx!.treeCuts.cut(5 * 65536 + a, spot.kind, spot.form, spot.x, spot.y, spot.z, spot.yaw, word, 0, Number.NaN, w.scene.now);
  over();
  /** A frame's draws of the chunk's cut trees: how many, and for the draws that hold slot `s`, their instances and heat. */
  const stumps = (p: ReturnType<typeof w.frame>): { count: number; of: (s: number) => [number, number][] } => {
    const card = w.card.get(buffer)!, cut = [...Array(p.drawCount).keys()].filter((d) => p.drawBuffer[d] === buffer && p.drawMesh[d] === mesh && fellMode(p.drawFell[d * FELL_FLOATS + FELL.code]!) === FELL_STUMPS);
    return { count: cut.length, of: (s) => cut.filter((d) => p.drawFirst[d]! <= card.slots.indexOf(s) && card.slots.indexOf(s) < p.drawFirst[d]! + p.drawInstances[d]!).map((d) => [p.drawInstances[d]!, p.drawFell[d * FELL_FLOATS + FELL.heat]!]) };
  };
  const hot = stumps(w.frame());
  expect(hot.of(a).length).toBeGreaterThan(0);
  for (const [instances, heat] of hot.of(a)) expect([instances, heat > 0.8]).toEqual([1, true]);
  for (const [, heat] of hot.of(b)) expect(heat).toBe(0);
  // Its heat falls as it cools, and no instance's bytes are written again for it.
  let sent = 0;
  for (let k = 0; k < 30; k++) sent += w.frame().uploads.filter((u) => u.buffer === buffer).length;
  const warm = stumps(w.frame()).of(a)[0]![1];
  expect(warm).toBeGreaterThan(0.1);
  expect(warm).toBeLessThan(0.5);
  expect(sent).toBe(0);
  // Cold, it is drawn with its range: both stumps in the same draws, with no heat, and fewer draws.
  for (let k = 0; k < 240; k++) w.frame();
  const cold = stumps(w.frame());
  expect(cold.of(a)).toEqual(cold.of(b));
  for (const [instances, heat] of cold.of(a)) expect([instances, heat]).toEqual([2, 0]);
  expect(cold.count).toBeLessThan(hot.count);
});

test("low poly splits no hot stump from its range: its program shows no glow", () => {
  const { w, a, mesh } = wood("lowpoly"), buffer = NODE_BUFFERS + 5, word = cutWord(1.5, 0, 0), spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
  w.frame();
  w.source.at(5, a, spot);
  w.cut(5, a, word);
  w.scene.fx!.treeCuts.cut(5 * 65536 + a, spot.kind, spot.form, spot.x, spot.y, spot.z, spot.yaw, word, 0, Number.NaN, w.scene.now);
  const p = w.frame();
  expect(w.scene.fx!.treeCuts.hot.count).toBe(0);
  for (let d = 0; d < p.drawCount; d++) if (p.drawBuffer[d] === buffer && p.drawMesh[d] === mesh) expect(p.drawFell[d * FELL_FLOATS + FELL.heat]).toBe(0);
  // The top is still drawn, clipped.
  expect([...Array(p.drawCount).keys()].filter((d) => p.drawBuffer[d] === TRANSIENT_BUFFER).map((d) => fellMode(p.drawFell[d * FELL_FLOATS + FELL.code]!))).toEqual([FELL_TOP]);
});

test("a top is handed to its burn with no jump in what is drawn: what hangs under the cut stays until the front reaches it", () => {
  const { w, a } = wood(), spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 }, still = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  w.source.at(5, a, spot);
  w.frame(true);
  w.scene.hideNode(5 * 65536 + a, true);
  // Cut just under the trunk's top: the crown's box hangs half a metre under the plane, outside the column.
  const size = w.field.forms.size[spot.form]! / SIZE_UNITS, word = cutWord(5.5 * size, 0, 0), falls = w.scene.treeFalls as unknown as { frame: () => void };
  Object.defineProperty(falls, "count", { get: () => 1 });
  /** The picture of the top drawn as `side`, its plane `rise` over the cut's: each pixel's PICK_, and its casters. */
  const shot = (side: number, rise: number): { seen: Uint8Array; casters: number } => {
    falls.frame = () => w.scene.showFelled(w.cam, spot.form, spot.x, spot.y, spot.z, spot.yaw, word, still, side, 0, 0, rise);
    const p = w.frame(true);
    return { seen: w.raster.pickKind.slice(), casters: [...Array(p.casterCount).keys()].filter((e) => p.casterBuffer[e] === TRANSIENT_BUFFER).length };
  };
  const top = shot(FELL_TOP, 0), under = shot(FELL_EATEN, -2 * size), drawn = (s: { seen: Uint8Array }): number => s.seen.filter((k) => k === PICK_ENTITY || k === PICK_CUT).length;
  expect(drawn(top)).toBeGreaterThan(40);
  // Begun under all the top holds, the eaten top is the top, pixel for pixel, its face too, and casts as it does.
  expect([...under.seen]).toEqual([...top.seen]);
  expect(under.casters).toBe(top.casters);
  // Begun at the cut's own plane it would lose what hangs under it at once.
  const at = shot(FELL_EATEN, 0);
  expect(drawn(at)).toBeLessThan(drawn(top) * 0.95);
  // As the plane rises the top goes from its butt up, and past its crown nothing is left.
  const half = shot(FELL_EATEN, 2 * size), gone = shot(FELL_EATEN, 4 * size);
  expect(drawn(half)).toBeLessThan(drawn(at));
  expect(drawn(half)).toBeGreaterThan(0);
  expect(drawn(gone)).toBe(0);
});
