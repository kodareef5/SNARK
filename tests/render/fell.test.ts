// A cut tree is its standing mesh drawn with a mask (client/core/render/fell-cut.ts): under the cut's plane and inside
// a column round the trunk is the stump's, the rest the top's, and wood's back seen through the cut is the cut's face.
// The real trees are drawn by the rasterizer on a stage (fixtures/felled.ts). The near store's cut ranges and a cut
// tree's moving sides, in a wood of boxes, are in tree-fall.test.ts, which makes that wood already.

import { expect, test } from "bun:test";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { COLUMN_FLOATS, FELL, FELL_EATEN, FELL_FLOATS, FELL_PALE, FELL_STUMPS, FELL_TOP, fellColumn, fellMode } from "../../client/core/render/fell-cut.ts";
import { eatenHeat, eatenRise, fellEaten, fellHeat } from "../../client/core/render/fell-face.ts";
import { DRAW_CUTOUT, DRAW_RANGED, DRAW_SIZED, DRAW_TEXTURED, DRAW_TWO_SIDED, FramePacket, markJoins } from "../../client/core/render/packet.ts";
import { LATE, PROGRAM, drawProgram } from "../../client/core/render/programs.ts";
import { NODE_BUFFERS } from "../../client/core/render/scene.ts";
import "../../client/core/render/fell-late.ts";
import { MATERIAL_TWO_SIDED } from "../../shared/pack/pack.ts";
import { CUT_LOW, SIZE_UNITS, cutWord, nodeForms } from "../../shared/world/nodes.ts";
import { crownFloor } from "../../tools/pack/split.ts";
import { PICK_CUT, PICK_SKY } from "../../tools/snap/raster.ts";
import { capsOf, weld } from "../../tools/trees/cut.ts";
import { levelOf, meshOf, partsOf } from "../../tools/trees/trees.ts";
import { FelledStage, WHOLE, type CutLook, type Standing } from "../fixtures/felled.ts";
import { artTest, fromArt } from "../fixtures/needs-art.ts";
import { nodeWorld } from "../fixtures/nodeworld.ts";
import { corePack } from "../fixtures/pack.ts";
import { coreRegistry } from "../fixtures/world.ts";

const [W, H] = [320, 240];
const stage = fromArt(() => new FelledStage(corePack(), coreRegistry(), W, H));
/** Where the trees of these pictures stand, off the origin and turned. */
const AT: Standing = { x: 3, y: 2, z: 5, yaw: 0.7 };
/** A cut 24 degrees from level, mostly along x. */
const tilted = (height: number): number => cutWord(height, Math.tan((24 * Math.PI) / 180) * 0.8, 0.2);

/** Draws `side` of tree `id` cut on `word`, seen from a rider's height 9 m off, or from `eye`. Returns each pixel's PICK_. */
function shot(id: string, level: number, word: number, side: number, look: CutLook = {}, eye?: readonly [number, number, number, number, number, number]): Uint8Array {
  const high = AT.y + (word & 255) / 16 + 2.5;
  const [x, y, z, yaw, pitch, fovY] = eye ?? [AT.x - 9 * Math.sin(0.3), high, AT.z - 9 * Math.cos(0.3), 0.3, -Math.atan2(2.5, 9), 0.9];
  Object.assign(stage.cam, { x, y, z, yaw, pitch, fovY });
  stage.begin();
  stage.packet.lit = !look.flat;
  stage.plain();
  stage.tree(id, level, AT, word, side, look);
  stage.render();
  return stage.raster.pickKind.slice();
}

/** For each pixel of the picture last drawn that is not sky: its number, how far over the plane it is and how far inside the column. */
function pixels(id: string, word: number, stem = 0): { i: number; over: number; within: number }[] {
  const out: { i: number; over: number; within: number }[] = [], at = [0, 0, 0];
  for (let i = 0; i < W * H; i++) if (stage.place(i % W, Math.floor(i / W), at)) out.push({ i, over: stage.over(AT, word, at), within: stage.within(id, AT, at, stem) });
  return out;
}

artTest("a stump lies under its plane inside its column, and its top has nothing there", () => {
  const word = tilted(1.5);
  shot("core:oak_1", 2, word, FELL_STUMPS);
  const stump = pixels("core:oak_1", word);
  expect(stump.length).toBeGreaterThan(2000);
  // To a pixel's own width at 9 m: nothing over the plane, nothing outside the column.
  expect(Math.max(...stump.map((q) => q.over))).toBeLessThan(0.03);
  expect(Math.min(...stump.map((q) => q.within))).toBeGreaterThan(-0.03);
  shot("core:oak_1", 2, word, FELL_TOP);
  const top = pixels("core:oak_1", word);
  expect(top.length).toBeGreaterThan(8000);
  expect(top.filter((q) => q.over < -0.03 && q.within > 0.03)).toEqual([]);
});

artTest("the stump and the top together cover what the whole tree covers", () => {
  const word = tilted(1.5);
  const whole = shot("core:oak_1", 2, word, WHOLE), stump = shot("core:oak_1", 2, word, FELL_STUMPS), top = shot("core:oak_1", 2, word, FELL_TOP);
  let all = 0, holes = 0, more = 0;
  for (let i = 0; i < W * H; i++) {
    const tree = whole[i] !== PICK_SKY, cut = stump[i] !== PICK_SKY || top[i] !== PICK_SKY;
    all += tree ? 1 : 0;
    holes += tree && !cut ? 1 : 0;
    more += cut && !tree ? 1 : 0;
  }
  // The stump is an instance and the top is on a bone: a pixel on the outline may round the other way.
  expect(all).toBeGreaterThan(10000);
  expect([holes <= 3, more <= 3]).toEqual([true, true]);
});

artTest("seen from above, the face fills the opening: a palm's and an oak's cut low", () => {
  for (const [id, far] of [["core:palm_1", 3], ["core:oak_1", 6]] as const) {
    const word = cutWord(1.5, 0, 0), fovY = 0.5;
    const seen = shot(id, 0, word, FELL_STUMPS, {}, [AT.x, AT.y + 1.5 + far, AT.z, 0, -Math.PI / 2, fovY]);
    const mesh = meshOf(id), lod = levelOf(mesh, 0), wood = partsOf(mesh).flatMap((part, k) => (part === "wood" ? [k] : []));
    const cap = capsOf(lod, weld(lod.positions), { nx: 0, ny: 1, nz: 0, d: 1.5 }, wood);
    // One loop of wood, with the limbs' roots inside it where it is an oak's.
    expect([id, cap.loops, cap.nested > 0]).toEqual([id, 1, id === "core:oak_1"]);
    // A pixel is this many metres across where the plane lies.
    const pixel = (2 * far * Math.tan(fovY / 2)) / H, face = seen.filter((k) => k === PICK_CUT).length * pixel * pixel;
    expect(Math.abs(face / cap.capArea - 1)).toBeLessThan(0.02);
    // The face is the plane: every pixel of it is as deep as the plane, the roots under it hidden.
    const at = [0, 0, 0];
    let deep = 0;
    for (let i = 0; i < W * H; i++) if (seen[i] === PICK_CUT && stage.place(i % W, Math.floor(i / W), at) && stage.over(AT, word, at) < -0.02) deep++;
    if (id === "core:oak_1") expect(deep / seen.filter((k) => k === PICK_CUT).length).toBeLessThan(0.35);
  }
});

artTest("a frond that hangs below the plane outside the column is the top's, not the stump's", () => {
  // A palm that leans and bends, one clean trunk to its crown, cut just under it.
  const id = "core:palm_6", look = { stem: 12.5 }, word = tilted(11.8);
  const pack = corePack();
  expect(crownFloor(pack, pack.header.meshes[pack.meshIndex.get(id)!]!)).toBeLessThan(CUT_LOW);
  shot(id, 0, word, WHOLE, look);
  const hangs = pixels(id, word, look.stem).filter((q) => q.over < -0.05 && q.within < -0.3).map((q) => q.i);
  expect(hangs.length).toBeGreaterThan(10);
  const stump = shot(id, 0, word, FELL_STUMPS, look), top = shot(id, 0, word, FELL_TOP, look);
  expect([hangs.filter((i) => stump[i] !== PICK_SKY).length, hangs.filter((i) => top[i] === PICK_SKY).length]).toEqual([0, 0]);
  // And the stump is the trunk alone: all of it is inside the column.
  shot(id, 0, word, FELL_STUMPS, look);
  expect(Math.min(...pixels(id, word, look.stem).map((q) => q.within))).toBeGreaterThan(-0.03);
});

artTest("a column holds a leaning palm's trunk and a mangrove's roots under its thin trunk", () => {
  const forms = nodeForms(coreRegistry());
  // Each with the stem it will be measured to: a palm's to its crown, a mangrove's up its trunk.
  for (const [id, stem] of [["core:palm_4", 10.5], ["core:mangrove_3", 2.2]] as const) {
    const column = new Float32Array(COLUMN_FLOATS), f = forms.mesh.findIndex((mesh, form) => mesh === id && forms.cutSteps[form]! > 0), scale = forms.size[f]! / SIZE_UNITS;
    fellColumn(forms.parts.box, forms.parts.start[f]! * 6, forms.parts.start[f + 1]! * 6, scale, stem * scale, column, 0);
    const mesh = meshOf(id), lod = levelOf(mesh, 0), parts = partsOf(mesh);
    let least = Infinity, bark = 0;
    for (let t = 0; t < lod.indices.length; t++) {
      const v = lod.indices[t]! * 3, x = lod.positions[v]!, y = lod.positions[v + 1]!, z = lod.positions[v + 2]!;
      if (parts[lod.sections[Math.floor(t / 3)]!] !== "wood" || y >= stem) continue;
      bark++;
      least = Math.min(least, Math.max(column[4]!, column[5]! + column[6]! * y) - Math.hypot(x - column[0]! - column[2]! * y, z - column[1]! - column[3]! * y));
    }
    expect(bark).toBeGreaterThan(500);
    expect(least).toBeGreaterThan(0.1);
    // It is tight where the stem ends, and no tighter than its trunk's box there asks.
    expect(Math.max(column[4]!, column[5]! + column[6]! * stem)).toBeCloseTo(column[4]!, 5);
    expect(column[4]!).toBeLessThan(1);
  }
});

artTest("a stump's shadow caster is clipped", () => {
  const word = cutWord(1.5, 0, 0), size = 128, span = 12, deep = 30, p = stage.packet;
  // A light from the side and above, its map 24 m square about the tree: across, up and away from the sun.
  const sun = [0.4, 0.8, 0.45].map((v) => v / Math.hypot(0.4, 0.8, 0.45)), away = sun.map((v) => -v);
  const across = [away[2]!, 0, -away[0]!].map((v) => v / Math.hypot(away[0]!, away[2]!)), up = [away[1]! * across[2]! - away[2]! * across[1]!, away[2]! * across[0]! - away[0]! * across[2]!, away[0]! * across[1]! - away[1]! * across[0]!];
  /** The highest any texel of the map lies over the plane, and how many texels are cast into. */
  const cast = (side: number): { over: number; texels: number } => {
    shot("core:oak_1", 2, word, side);
    const middle = [AT.x - stage.cam.x, AT.y - stage.cam.y, AT.z - stage.cam.z];
    for (let k = 0; k < 3; k++) {
      p.cascades[k * 4] = across[k]! / span;
      p.cascades[k * 4 + 1] = up[k]! / span;
      p.cascades[k * 4 + 2] = away[k]! / deep;
    }
    for (let r = 0; r < 3; r++) p.cascades[12 + r] = -(p.cascades[r]! * middle[0]! + p.cascades[4 + r]! * middle[1]! + p.cascades[8 + r]! * middle[2]!);
    p.cascades[15] = 1;
    // A caster for each draw, placed as it is and carrying its cut.
    p.casterCount = p.drawCount;
    for (let d = 0; d < p.drawCount; d++) {
      [p.casterMesh[d], p.casterLod[d], p.casterSlot[d], p.casterBuffer[d], p.casterFirst[d], p.casterInstances[d]] = [p.drawMesh[d]!, p.drawLod[d]!, p.drawSlot[d]!, p.drawBuffer[d]!, p.drawFirst[d]!, p.drawInstances[d]!];
      [p.casterFlags[d], p.casterFirstIndex[d], p.casterIndexCount[d], p.casterCascades[d]] = [p.drawFlags[d]! & (DRAW_SIZED | DRAW_TEXTURED | DRAW_TWO_SIDED), p.drawFirstIndex[d]!, p.drawIndexCount[d]!, 1];
      p.casterOffset.fill(0, d * 3, d * 3 + 3);
      p.casterFell.set(p.drawFell.subarray(d * FELL_FLOATS, (d + 1) * FELL_FLOATS), d * FELL_FLOATS);
    }
    const map = stage.raster.cascade(p, 0, size), at = [0, 0, 0];
    let over = -Infinity, texels = 0;
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const d = map[j * size + i]!;
        if (d >= 1) continue;
        texels++;
        const a = (((i + 0.5) / size) * 2 - 1) * span, b = (((j + 0.5) / size) * 2 - 1) * span, c = (d * 2 - 1) * deep;
        for (let k = 0; k < 3; k++) at[k] = [AT.x, AT.y, AT.z][k]! + across[k]! * a + up[k]! * b + away[k]! * c;
        over = Math.max(over, stage.over(AT, word, at));
      }
    }
    return { over, texels };
  };
  const whole = cast(WHOLE), stump = cast(FELL_STUMPS);
  // The whole tree casts from its crown. Its stump casts from under the plane, to a texel's width.
  expect(whole.over).toBeGreaterThan(5);
  expect(stump.texels).toBeGreaterThan(50);
  expect(stump.texels).toBeLessThan(whole.texels / 4);
  expect(stump.over).toBeLessThan(0.25);
});

artTest("drawn flat, a stump is clipped and its face is plain cut wood", () => {
  const word = tilted(1.5), seen = shot("core:oak_1", 2, word, FELL_STUMPS, { flat: true }), p = stage.packet;
  const stump = pixels("core:oak_1", word);
  expect(stump.length).toBeGreaterThan(2000);
  expect(Math.max(...stump.map((q) => q.over))).toBeLessThan(0.03);
  for (let d = 0; d < p.drawCount; d++) {
    const wood = p.drawFell[d * FELL_FLOATS + FELL.code]! < 0;
    const material = stage.pack.header.materials![p.drawMaterial[d]!]!;
    expect(p.drawFlags[d]! & (DRAW_TEXTURED | DRAW_RANGED)).toBe(DRAW_RANGED);
    expect((p.drawFlags[d]! & DRAW_TWO_SIDED) !== 0).toBe(wood || (material.flags & MATERIAL_TWO_SIDED) !== 0);
  }
  // The face is where the lit program draws it, in one colour by the light on it, and no deeper or nearer than the wood behind.
  const face = [...seen.keys()].filter((i) => seen[i] === PICK_CUT), lit = shot("core:oak_1", 2, word, FELL_STUMPS);
  expect(face.length).toBeGreaterThan(300);
  expect(face.filter((i) => lit[i] !== PICK_CUT).length).toBe(0);
  shot("core:oak_1", 2, word, FELL_STUMPS, { flat: true });
  const colour = (i: number): number[] => [...stage.raster.color.subarray(i * 4, i * 4 + 3)];
  for (const i of face) expect(colour(i).map((c, k) => c / FELL_PALE[k]!).every((light, _, all) => Math.abs(light - all[0]!) < 4)).toBe(true);
});

test("two draws that differ only in their cut are not joined, nor two casters", () => {
  const p = new FramePacket();
  const row = [0.1, 0, 1.5, 0, 0, 0, 0, 0, 0.6, 0, 0, -1];
  for (let d = 0; d < 4; d++) {
    [p.drawFlags[d], p.drawMesh[d], p.drawInstances[d], p.drawMaterial[d], p.drawFirstIndex[d], p.drawIndexCount[d]] = [DRAW_TEXTURED, 3, 1, 2, d * 30, 30];
    [p.casterFlags[d], p.casterMesh[d], p.casterInstances[d], p.casterFirstIndex[d], p.casterIndexCount[d]] = [DRAW_TEXTURED, 3, 1, d * 30, 30];
  }
  // The second is the first's twin; the third has a cut; the fourth the same cut hotter.
  for (const fell of [p.drawFell, p.casterFell]) {
    fell.set(row, 2 * FELL_FLOATS);
    fell.set(row, 3 * FELL_FLOATS);
    fell[3 * FELL_FLOATS + FELL.heat] = 1;
  }
  p.drawCount = p.casterCount = 4;
  markJoins(p);
  expect([[...p.drawJoined.subarray(0, 4)], [...p.casterJoined.subarray(0, 4)]]).toEqual([[0, 1, 0, 0], [0, 1, 0, 0]]);
  p.drawFell[3 * FELL_FLOATS + FELL.heat] = p.casterFell[3 * FELL_FLOATS + FELL.heat] = 0;
  markJoins(p);
  expect([p.drawJoined[3], p.casterJoined[3]]).toEqual([1, 1]);
});

function oakStand() {
  const w = nodeWorld({ chunksX: 4, chunksZ: 4, kinds: ["core:oak"], perChunk: 4, pack: corePack(), tier: tierOf("high") });
  w.stand(100, 100);
  const spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 }, slot = [0, 1, 2, 3].find((i) => (w.source.at(5, i, spot), spot.kind !== 0))!;
  w.look(spot.x, spot.y + 3, spot.z - 12, 0);
  const forms = nodeForms(w.reg);
  return { w, slot, mesh: w.mesh(forms.mesh[spot.form]!), scale: forms.size[spot.form]! / SIZE_UNITS };
}

artTest("a low stump skips hidden sections without changing flat pixels or its shadow", () => {
  const { w, slot, mesh, scale } = oakStand(), assets = w.scene.assets;
  assets.textured = () => false;
  const row = assets.manifest.meshes[mesh]!, low = cutWord(1, 0, 0);
  const frame = (word: number) => {
    w.tell(5, []);
    w.cut(5, slot, word);
    const p = w.frame(true);
    let draws = 0, casts = 0;
    for (let i = 0; i < p.drawCount; i++) if (p.drawFell[i * FELL_FLOATS + FELL.code]) draws += p.drawIndexCount[i]!;
    for (let i = 0; i < p.casterCount; i++) if (p.casterFell[i * FELL_FLOATS + FELL.code]) casts += p.casterIndexCount[i]!;
    return { draws, casts };
  };
  // The whole pack carries no bounds. The page made from it does.
  const whole = frame(low), color = w.raster.color.slice(), shadow = w.raster.cascade(w.scene.packet, 0, 96);
  expect(w.raster.pickId.some((id) => id === (NODE_BUFFERS + 5) * 65536 + slot)).toBe(true);
  row.crownY = crownFloor(w.pack, w.pack.header.meshes[mesh]!);
  const short = frame(low);
  expect(short.draws).toBeGreaterThan(0);
  expect(short.casts).toBeGreaterThan(0);
  expect(short.draws).toBeLessThan(whole.draws);
  expect(short.casts).toBeLessThan(whole.casts);
  expect(w.raster.color).toEqual(color);
  expect(w.raster.cascade(w.scene.packet, 0, 96)).toEqual(shadow);
  expect(frame(cutWord(1, 0.125, 0))).toEqual(whole);
  expect(frame(cutWord(row.crownY * scale, 0, 0))).toEqual(whole);
});

artTest("a cut range draws flat until its lit program arrives", () => {
  const { w, slot, mesh } = oakStand(), sections = w.scene.assets.table.sections;
  w.scene.assets.textured = (mesh, level) => (sections[mesh]![level]?.length ?? 0) > 0;
  w.scene.assets.manifest.meshes[mesh]!.crownY = crownFloor(w.pack, w.pack.header.meshes[mesh]!);
  w.cut(5, slot, cutWord(1.5, 0.25, 0));
  const materials = w.scene.assets.table.materials, late = LATE.fell;
  /** The frame's draws of the cut tree: each its program's name and its flags. */
  const cutDraws = () => {
    const p = w.frame(), i = w.card.get(NODE_BUFFERS + 5)!.slots.indexOf(slot), out: { program: number; flags: number; wood: boolean; twoSided: boolean }[] = [];
    for (let d = 0; d < p.drawCount; d++) {
      if (p.drawBuffer[d] !== NODE_BUFFERS + 5 || p.drawFirst[d]! > i || i >= p.drawFirst[d]! + p.drawInstances[d]!) continue;
      expect(fellMode(p.drawFell[d * FELL_FLOATS + FELL.code]!)).toBe(FELL_STUMPS);
      const runs = sections[mesh]![p.drawLod[d]!]!;
      const at = runs.findIndex((first, k) => k % 3 === 1 && first === p.drawFirstIndex[d]);
      const wood = p.drawFell[d * FELL_FLOATS + FELL.code]! < 0;
      const twoSided = wood || (materials[runs[at - 1]!]!.flags & MATERIAL_TWO_SIDED) !== 0;
      out.push({ program: drawProgram(p, d, materials[p.drawMaterial[d]!]), flags: p.drawFlags[d]!, wood, twoSided });
    }
    return out;
  };
  try {
    LATE.fell = null;
    const flat = cutDraws();
    expect(flat.length).toBeGreaterThan(1);
    for (const d of flat) expect([d.program, d.flags & (DRAW_TEXTURED | DRAW_RANGED | DRAW_CUTOUT), (d.flags & DRAW_TWO_SIDED) !== 0]).toEqual([PROGRAM.flat, DRAW_RANGED, d.twoSided]);
    expect(flat.some((d) => d.wood) && flat.some((d) => !d.wood)).toBe(true);
    LATE.fell = late;
    const lit = cutDraws();
    expect(lit.length).toBeGreaterThan(1);
    // With its materials, each section's edge at the cut is smoothed as a cut-out's is, and wood still shows both faces.
    for (const d of lit) expect([d.program, d.flags & (DRAW_TEXTURED | DRAW_CUTOUT), (d.flags & DRAW_TWO_SIDED) !== 0]).toEqual([PROGRAM.surfaceFell, DRAW_TEXTURED | DRAW_CUTOUT, d.twoSided]);
    w.tell(5, []);
    w.cut(5, slot, cutWord(1, 0, 0));
    expect(cutDraws()).toEqual(lit);
  } finally {
    LATE.fell = late;
  }
});

test("a top being eaten keeps its heat and its plane's rise in one number, and burns behind its plane", () => {
  for (const [heat, rise] of [[1, -3.21], [0.5, 0], [0, 12.25], [0.25, -70]] as const) {
    const held = fellEaten(heat, rise);
    // The rise to a sixty-fourth of a metre and no lower than 64 m under the cut; the heat under 1.
    // As a draw's float holds it.
    const held32 = Math.fround(held);
    expect(Math.abs(eatenRise(held32) - Math.max(-64, rise))).toBeLessThanOrEqual(1 / 128);
    expect(Math.abs(eatenHeat(held32) - Math.min(heat, 0.99))).toBeLessThan(2e-3);
    expect(Math.abs(eatenRise(held) - eatenRise(held32))).toBe(0);
  }
  const light = [0, 0, 0], sum = (): number => light[0]! + light[1]! + light[2]!;
  // The cut's seam is a hairline on the bark inside the column. The burn's front is wide, with a tail, on all the top keeps.
  fellHeat(light, 1, 0.1, 1, false);
  const seam = sum();
  fellHeat(light, 1, 0.1, -1, false, 2);
  const front = sum();
  fellHeat(light, 1, 1, -1, false, 2);
  const tail = sum();
  expect([seam < 0.3, front > 2, tail > 0.05 && tail < front / 4]).toEqual([true, true, true]);
  // Its face lights only once its plane is past the cut: until then the face shown is the cut's, long cold.
  fellHeat(light, 1, 0, 1, true, -1);
  expect(sum()).toBe(0);
  fellHeat(light, 1, 0, 1, true, 1);
  expect(sum()).toBeGreaterThan(front);
});

artTest("a palm's and an oak's top are handed to their burn pixel for pixel, the cut's face too", () => {
  for (const [id, word, look, under] of [["core:palm_6", tilted(11.8), { stem: 12.5 }, -13], ["core:oak_1", tilted(1.5), {}, -3]] as const) {
    // From a rider's height, and from under the cut looking up at its face, where the trunk's line crosses it.
    const column = stage.column(id, "stem" in look ? look.stem : 0), high = (word & 255) / 16, c = Math.cos(AT.yaw!), sn = Math.sin(AT.yaw!);
    const mx = column[0]! + column[2]! * high, mz = column[1]! + column[3]! * high, bx = AT.x + c * mx + sn * mz, bz = AT.z - sn * mx + c * mz;
    for (const eye of [undefined, [bx - 2 * Math.sin(0.3), AT.y + high - 1.5, bz - 2 * Math.cos(0.3), 0.3, Math.atan2(1.5, 2), 0.9]] as const) {
      const top = shot(id, 2, word, FELL_TOP, look, eye), eaten = shot(id, 2, word, FELL_EATEN, { ...look, rise: under }, eye);
      expect(top.filter((k) => k !== PICK_SKY).length).toBeGreaterThan(1500);
      expect([id, !!eye, top.filter((k, i) => k !== eaten[i]).length]).toEqual([id, !!eye, 0]);
      if (eye) expect(top.filter((k) => k === PICK_CUT).length).toBeGreaterThan(20);
    }
  }
  // A palm cut under its crown: begun at the cut's own plane, its hanging fronds would go at once.
  const look = { stem: 12.5 }, word = tilted(11.8), seen = (side: number, rise: number): number => shot("core:palm_6", 0, word, side, { ...look, rise }).filter((k) => k !== PICK_SKY).length;
  const whole = seen(FELL_TOP, 0);
  expect(seen(FELL_EATEN, 0)).toBeLessThan(whole - 200);
  // Risen 2 m past the cut, less is left; past its top, nothing.
  expect(seen(FELL_EATEN, 2)).toBeLessThan(seen(FELL_EATEN, 0));
  expect(seen(FELL_EATEN, 8)).toBe(0);
});
