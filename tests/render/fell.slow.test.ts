// Every tree a blade may cut, on four planes: its stump under the plane and inside its column, its top with nothing
// there, the two together the whole tree, and its face from above against the cap the loop finder fills
// (tools/trees/cut.ts). fell.test.ts holds one case of each.

import { expect } from "bun:test";
import { COLUMN_FLOATS, FELL_STUMPS, FELL_TOP, fellColumn } from "../../client/core/render/fell-cut.ts";
import { SIZE_UNITS, cutWord, nodeForms } from "../../shared/world/nodes.ts";
import { PICK_CUT, PICK_SKY } from "../../tools/snap/raster.ts";
import { capsOf, weld } from "../../tools/trees/cut.ts";
import { levelOf, meshOf, partsOf, theTrees } from "../../tools/trees/trees.ts";
import { FelledStage, WHOLE, type Standing } from "../fixtures/felled.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { corePack } from "../fixtures/pack.ts";
import { coreRegistry } from "../fixtures/world.ts";

const [W, H] = [320, 240];
const AT: Standing = { x: 3, y: 2, z: 5, yaw: 0.7 };
const stage = fromArt(() => new FelledStage(corePack(), coreRegistry(), W, H));
const forms = fromArt(() => nodeForms(coreRegistry()));
/** The trees a blade cuts, each with its stem at its modelled size. Banyans are left for a later pass: their prop trunks stand far from the middle. */
const trees = fromArt(() => theTrees().standing.flatMap((id) => {
  const f = forms.mesh.findIndex((mesh, form) => mesh === id && forms.cutSteps[form]! > 0);
  return f < 0 || id.includes("banyan") ? [] : [{ id, stem: forms.stem[f]! / (forms.size[f]! / SIZE_UNITS) }];
}));

function shot(id: string, level: number, word: number, side: number, eye: readonly [number, number, number, number, number, number]): Uint8Array {
  const [x, y, z, yaw, pitch, fovY] = eye;
  Object.assign(stage.cam, { x, y, z, yaw, pitch, fovY });
  stage.begin();
  stage.plain();
  stage.tree(id, level, AT, word, side);
  stage.render();
  return stage.raster.pickKind.slice();
}

test("every tree on every plane: the stump under it and in its column, the top with nothing there, and no hole between them", () => {
  const slant = (degrees: number): number => Math.tan((degrees * Math.PI) / 180), at = [0, 0, 0];
  expect(trees.length).toBeGreaterThan(15);
  for (const { id, stem } of trees) {
    // The low sweep, the slice, the finisher, and a cut where its stem ends.
    for (const [height, sx, sz] of [[1.5, 0, 0], [1.5, slant(24) * 0.8, slant(24) * 0.6], [1.5, -slant(54) * 0.6, slant(54) * 0.8], [Math.max(1, Math.min(stem, 3.3)), 0.2, -0.1]] as const) {
      const word = cutWord(height, sx, sz), name = `${id} ${height} ${sx.toFixed(2)} ${sz.toFixed(2)}`;
      const eye = [AT.x - 9 * Math.sin(0.3), AT.y + height + 2.5, AT.z - 9 * Math.cos(0.3), 0.3, -Math.atan2(2.5, 9), 0.9] as const;
      const whole = shot(id, 1, word, WHOLE, eye), stump = shot(id, 1, word, FELL_STUMPS, eye);
      let pixels = 0;
      for (let i = 0; i < W * H; i++) {
        if (!stage.place(i % W, Math.floor(i / W), at)) continue;
        pixels++;
        expect([name, stage.over(AT, word, at) < 0.03, stage.within(id, AT, at) > -0.03]).toEqual([name, true, true]);
      }
      expect(pixels, name).toBeGreaterThan(300);
      const top = shot(id, 1, word, FELL_TOP, eye);
      let under = 0, holes = 0, more = 0;
      pixels = 0;
      for (let i = 0; i < W * H; i++) {
        const tree = whole[i] !== PICK_SKY, cut = stump[i] !== PICK_SKY || top[i] !== PICK_SKY;
        holes += tree && !cut ? 1 : 0;
        more += cut && !tree ? 1 : 0;
        if (!stage.place(i % W, Math.floor(i / W), at)) continue;
        pixels++;
        if (stage.over(AT, word, at) < -0.03 && stage.within(id, AT, at) > 0.03) under++;
      }
      // The column is carried from a triangle's corners, so a wide leaf by the trunk is off by a little: a few pixels in a thousand.
      expect(under / pixels, name).toBeLessThan(0.001);
      // The stump's plane is its instance's bytes and the top's its draw's numbers: along the seam a pixel may fall to neither or
      // to both. An oak cut where its trunk forks has the longest seam, 9 such pixels of 48,000.
      expect([name, holes <= 12, more <= 12]).toEqual([name, true, true]);
    }
  }
});

test("every tree's face from above is the cap of its cut, where its trunk is one loop and closed under it", () => {
  const far = 6, fovY = 0.5, pixel = (2 * far * Math.tan(fovY / 2)) / H;
  let held = 0;
  for (const { id } of trees) {
    const seen = shot(id, 0, cutWord(1.5, 0, 0), FELL_STUMPS, [AT.x, AT.y + 1.5 + far, AT.z, 0, -Math.PI / 2, fovY]);
    const mesh = meshOf(id), lod = levelOf(mesh, 0), wood = partsOf(mesh).flatMap((part, k) => (part === "wood" ? [k] : []));
    const cap = capsOf(lod, weld(lod.positions), { nx: 0, ny: 1, nz: 0, d: 1.5 }, wood);
    const share = (seen.filter((k) => k === PICK_CUT).length * pixel * pixel) / cap.capArea;
    // Never more than the cap. A trunk of several loops that run into each other has its caps counted twice where they do.
    expect(share, id).toBeLessThan(1.02);
    // A mangrove's trunk is open under its cut, where its roots begin: from straight above the eye's ray finds no wood
    // behind the middle of the face, which is left open. From a rider's height it is whole.
    if (cap.loops !== 1 || id.includes("mangrove")) continue;
    held++;
    expect(share, id).toBeGreaterThan(0.98);
  }
  expect(held).toBeGreaterThan(10);
});

test("the column of every tree that is one trunk holds its bark under its stem", () => {
  // The stems the trees will be measured to: a palm's most of the way to its crown, any other's as its boxes say. An
  // oak's boxes reach past its fork and a fig is strands: what leaves their columns under the plane is the top's.
  for (const { id, stem: own } of trees) {
    const f = forms.mesh.findIndex((mesh, form) => mesh === id && forms.cutSteps[form]! > 0), scale = forms.size[f]! / SIZE_UNITS;
    const mesh = meshOf(id), lod = levelOf(mesh, 0), parts = partsOf(mesh);
    let top = 0;
    for (let b = forms.parts.start[f]! * 6; b < forms.parts.start[f + 1]! * 6; b += 6) top = Math.max(top, (forms.parts.box[b + 1]! + forms.parts.box[b + 4]!) / scale);
    const stem = id.includes("palm") ? top - 2 : own, column = new Float32Array(COLUMN_FLOATS);
    fellColumn(forms.parts.box, forms.parts.start[f]! * 6, forms.parts.start[f + 1]! * 6, scale, stem * scale, column, 0);
    let least = Infinity;
    for (let t = 0; t < lod.indices.length; t++) {
      const v = lod.indices[t]! * 3, x = lod.positions[v]!, y = lod.positions[v + 1]!, z = lod.positions[v + 2]!;
      if (parts[lod.sections[Math.floor(t / 3)]!] !== "wood" || !mesh.materials![lod.sections[Math.floor(t / 3)]!]!.id.endsWith("bark") || y >= stem) continue;
      least = Math.min(least, Math.max(column[4]!, column[5]! + column[6]! * y) - Math.hypot(x - column[0]! - column[2]! * y, z - column[1]! - column[3]! * y));
    }
    if (!/oak|fig/.test(id)) expect(least, id).toBeGreaterThan(0.05);
  }
});
