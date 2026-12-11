// The plane a blade cuts a tree on (shared/world/fell.ts): the word it gives for the Rex's cuts, what it is held to,
// when a blade meets a tree and when it does not, and the way the top is pushed. The planes are the proof's: the
// sweeps pass level at 1.49, 3.31 and 4.86 m, the slice at 4.56 m tilted 24 degrees, the finisher at 2.77 m tilted 54.

import { expect, test } from "bun:test";
import { TAU } from "../../shared/math/scalar.ts";
import { Rng } from "../../shared/rng.ts";
import { FELL_RISE, FELL_STEEPEST, fellCut, fellPush, woodForms } from "../../shared/world/fell.ts";
import { frame, frameOf } from "../../shared/world/frame.ts";
import { CUT_HEIGHT_UNITS, CUT_SLOPE_UNITS, SIZE_UNITS, cutHeight, cutSlopeX, cutSlopeZ, nodeForms } from "../../shared/world/nodes.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry(), forms = nodeForms(reg);
const kind = (id: string): number => reg.index.get(id)!;
/** A kind's variant at its largest size, as the form it stands as. */
const largest = (id: string, variant: number): number => forms.first[kind(id)]! + (variant + 1) * forms.steps[kind(id)]! - 1;
const scale = (form: number): number => forms.size[form]! / SIZE_UNITS;
/** An upright palm 0.3 m wide, a palm that leans 2 m by its top, an oak 2.5 m wide, and a young tree. */
const PALM = largest("core:palm", 0), LEANING = largest("core:palm", 5), OAK = largest("core:oak", 1), YOUNG = largest("core:tree", 0);
/** Where the tree stands. */
const X = 100, Y = 10, Z = 200;
const RADIUS = 1, DEG = TAU / 360;
/** Half a step of a word's height and of its slopes. */
const HEIGHT_STEP = 0.5 / CUT_HEIGHT_UNITS, SLOPE_STEP = 0.5 / CUT_SLOPE_UNITS;

type V = [number, number, number];
interface Blade {
  a0: V;
  b0: V;
  a1: V;
  b1: V;
}

/**
 * A blade 8.5 m long along `line` that moves `travel` in the tick. Half way through the tick the point `share` of the
 * way from its root to its tip is at `at`.
 */
function blade(at: V, line: V, travel: V, share = 0.5, long = 8.5): Blade {
  const l = Math.hypot(...line), u = line.map((v) => v / l);
  const end = (along: number, when: number): V => [0, 1, 2].map((k) => at[k]! + u[k]! * along + travel[k]! * when) as V;
  return { a0: end(-long * share, -0.5), b0: end(long * (1 - share), -0.5), a1: end(-long * share, 0.5), b1: end(long * (1 - share), 0.5) };
}

/** The word a blade gives for a tree of `form` standing at (X, Y, Z). */
const cut = (b: Blade, form: number, yaw = 0, radius = RADIUS): number => fellCut(b.a0, b.b0, b.a1, b.b1, radius, forms, form, X, Y, Z, yaw);
/** A word as its height and its two slopes. */
const read = (word: number): number[] => [cutHeight(word), cutSlopeX(word), cutSlopeZ(word)];

/**
 * A blade in the plane through `at` that tilts `tilt` degrees from level and falls toward `bearing` degrees (0 for +z,
 * 90 for +x). Its line lies `turned` degrees from the plane's level line, and it travels square to its line.
 */
function tilted(at: V, tilt: number, bearing: number, turned: number, share = 0.5): Blade {
  const t = tilt * DEG, b = bearing * DEG, f = turned * DEG;
  const level: V = [Math.cos(b), 0, -Math.sin(b)], down: V = [Math.cos(t) * Math.sin(b), -Math.sin(t), Math.cos(t) * Math.cos(b)];
  const mix = (p: number, q: number): V => [0, 1, 2].map((k) => level[k]! * p + down[k]! * q) as V;
  return blade(at, mix(Math.cos(f), Math.sin(f)), mix(-Math.sin(f) * 3, Math.cos(f) * 3), share);
}

test("a level blade through a palm gives a level word at the blade's height", () => {
  for (const height of [1.49, 3.31, 4.86]) {
    // The trunk is near the blade's middle, and near its tip.
    for (const share of [0.5, 0.95]) {
      const word = cut(blade([X, Y + height, Z], [1, 0, 0], [0, 0, 2], share), PALM);
      expect([height, share, ...read(word)]).toEqual([height, share, Math.round(height * CUT_HEIGHT_UNITS) / CUT_HEIGHT_UNITS, 0, 0]);
    }
  }
  // The same blade gives the same word whichever way the palm is turned and whichever way the blade comes.
  const words = [0, 9000, 30000].flatMap((yaw) => [[0, 0, 2], [0, 0, -2], [1, 0, 1]].map((travel) => cut(blade([X, Y + 3.31, Z], [1, 0, -1], travel as V), PALM, yaw)));
  expect(new Set(words).size).toBe(1);
});

test("the slice and the finisher keep their tilt, and a steep one is held on a wide oak", () => {
  // The slice, 24 degrees at 4.56 m, and the finisher, 54 degrees at 2.77 m, through a palm from several sides.
  for (const [tilt, height] of [[24, 4.56], [54, 2.77]] as const) {
    for (const bearing of [0, 70, 200]) {
      for (const [turned, share] of [[0, 0.5], [35, 0.2], [-60, 0.9]] as const) {
        const [h, sx, sz] = read(cut(tilted([X, Y + height, Z], tilt, bearing, turned, share), PALM, 12345)) as [number, number, number];
        const slope = Math.tan(tilt * DEG), label = `${tilt} ${bearing} ${turned}`;
        // The face falls toward the bearing by the plane's own slope, and crosses the trunk where the blade did.
        expect([label, Math.abs(sx + slope * Math.sin(bearing * DEG)) <= SLOPE_STEP + 1e-9, Math.abs(sz + slope * Math.cos(bearing * DEG)) <= SLOPE_STEP + 1e-9]).toEqual([label, true, true]);
        expect([label, Math.abs(h - height) <= HEIGHT_STEP + 0.03]).toEqual([label, true]);
      }
    }
  }
  // The oak's trunk reaches 1.26 m from its middle: the finisher's face would rise 1.7 m to its edge, and is held to 0.75.
  const half = forms.parts.box[forms.parts.start[OAK]! * 6 + 5]!;
  const [h, sx, sz] = read(cut(tilted([X, Y + 2, Z], 54, 0, 20, 0.3), OAK)) as [number, number, number];
  expect(half).toBeWithin(1.2, 1.3);
  expect([sx, Math.abs(-sz - FELL_RISE / half) <= SLOPE_STEP]).toEqual([0, true]);
  expect(-sz * half).toBeLessThanOrEqual(FELL_RISE + SLOPE_STEP * half);
  // Its face still crosses the trunk's middle where the blade did.
  expect(h).toBe(2);
  // A blade that falls straight down beside its line makes an upright plane. That is held too, not refused.
  const chop = read(cut(blade([X, Y + 3, Z], [0, 0, 1], [0, -2, 0]), PALM)) as [number, number, number];
  expect([chop[0], Math.abs(Math.abs(chop[1]) - FELL_STEEPEST) <= SLOPE_STEP, chop[2]]).toEqual([3, true, 0]);
  // On a palm that leans, the face rises no more than 0.75 m from the tree's own upright line to the trunk's far edge.
  for (const bearing of [0, 90, 180, 270]) {
    const [, lx, lz] = read(cut(tilted([X, Y + 7, Z - 1.7 * scale(LEANING)], 54, bearing, 0), LEANING)) as [number, number, number];
    const box = forms.parts.box, at = forms.parts.start[LEANING]! * 6 + 4 * 6;
    const rise = Math.abs(lx * box[at]! + lz * box[at + 2]!) + Math.abs(lx) * box[at + 3]! + Math.abs(lz) * box[at + 5]!;
    expect([bearing, rise > 0.3, rise <= FELL_RISE + 2 * SLOPE_STEP * 2.5]).toEqual([bearing, true, true]);
  }
});

test("a blade above the stem cuts at the stem, and one in the column over an oak's boxes cuts it", () => {
  const stem = (form: number): number => Math.floor(forms.stem[form]! * CUT_HEIGHT_UNITS) / CUT_HEIGHT_UNITS;
  const top = (form: number): number => forms.parts.box[forms.parts.start[form]! * 6 + 1]! + forms.parts.box[forms.parts.start[form]! * 6 + 4]!;
  // A young tree is one clean trunk to 3.7 m. A blade at 4.2 m meets its box, and cuts it at the stem.
  expect(stem(YOUNG)).toBeWithin(3.6, 3.75);
  expect(read(cut(blade([X, Y + 4.2, Z], [1, 0, 0], [0, 0, 2]), YOUNG))).toEqual([stem(YOUNG), 0, 0]);
  // The slice keeps its tilt there.
  const high = read(cut(tilted([X, Y + 4.56, Z], 24, 90, 0), YOUNG)) as [number, number, number];
  expect([high[0], Math.abs(high[1] + Math.tan(24 * DEG)) <= SLOPE_STEP, high[2]]).toEqual([stem(YOUNG), true, 0]);
  // The oak's one box ends at 3.4 m, and its limbs spread above. A blade at 6 m is over a metre from the box.
  expect([top(OAK) < 3.5, forms.tall[OAK]! > 8, stem(OAK)]).toEqual([true, true, 2.75]);
  expect(read(cut(blade([X, Y + 6, Z], [1, 0, 0], [0, 0, 2]), OAK))).toEqual([stem(OAK), 0, 0]);
  // The column is as wide as the box: a blade that passes 3 m from the oak's middle up there misses it.
  expect(cut(blade([X, Y + 6, Z - 3], [1, 0, 0], [0, 0, 0.5]), OAK)).toBe(0);
  // Over the tree's height, more than the blade's radius, nothing is cut.
  expect(cut(blade([X, Y + forms.tall[OAK]! + 1.2, Z], [1, 0, 0], [0, 0, 2]), OAK)).toBe(0);
  // Under the lowest a blade cuts, the cut is made there.
  expect(read(cut(blade([X, Y + 0.4, Z], [1, 0, 0], [0, 0, 2]), PALM))).toEqual([1, 0, 0]);
});

test("a blade that passes more than its radius from the trunk gives 0", () => {
  const half = forms.parts.box[forms.parts.start[PALM]! * 6 + 3]!, clear = half + RADIUS;
  // The blade stops short of the trunk: its last place is `gap` metres before the trunk's middle.
  const short = (gap: number): number => cut(blade([X, Y + 3, Z - gap - 1], [1, 0, 0], [0, 0, 2]), PALM);
  expect([short(clear + 0.08) === 0, short(clear - 0.08) === 0]).toEqual([true, false]);
  // The blade's tip passes `gap` metres to the side of the trunk's middle.
  const aside = (gap: number): number => cut(blade([X - gap, Y + 3, Z], [1, 0, 0], [0, 0, 2], 1), PALM);
  expect([aside(clear + 0.08) === 0, aside(clear - 0.08) === 0]).toEqual([true, false]);
  // A wider blade reaches further.
  expect(cut(blade([X - clear - 0.08, Y + 3, Z], [1, 0, 0], [0, 0, 2], 1), PALM, 0, 1.2)).not.toBe(0);
  // A blade that swings from one side of the trunk to the other in a tick meets it, though it ends far from it.
  expect(cut(blade([X, Y + 3, Z], [1, 0, 0], [0, 0, 7]), PALM)).not.toBe(0);
});

test("the blade meets a palm that leans where its trunk is, not where it is rooted", () => {
  // The fifth box of this palm is 1.7 m from the tree's upright line, 7 m up.
  const off = 1.6 * scale(LEANING) * 1.15, up = 7.51 * scale(LEANING);
  const through = cut(blade([X, Y + up, Z - off], [1, 0, 0], [0, 0, 0.6], 1), LEANING);
  const rooted = cut(blade([X - 0.4, Y + up, Z + 0.9], [1, 0, 0], [0, 0, 0.6], 1), LEANING);
  expect([through !== 0, rooted]).toEqual([true, 0]);
  expect(read(through)).toEqual([Math.round(up * CUT_HEIGHT_UNITS) / CUT_HEIGHT_UNITS, 0, 0]);
});

test("a still blade, a thrust along its own line and a form no blade cuts give 0", () => {
  const at: V = [X, Y + 3, Z];
  expect(cut(blade(at, [1, 0, 0], [0, 0, 2]), PALM)).not.toBe(0);
  expect(cut(blade(at, [1, 0, 0], [0, 0, 0]), PALM)).toBe(0);
  expect(cut(blade(at, [1, 0, 0], [2, 0, 0]), PALM)).toBe(0);
  expect(cut(blade(at, [1, 0.2, 0], [-1, -0.2, 0]), PALM)).toBe(0);
  // A banyan has no stem yet, a rock is no tree, and a cut form is tried as the tree it stood as.
  const banyan = largest("core:banyan", 0), rock = forms.first[kind("core:rock")]!;
  expect([forms.stem[banyan], forms.cutSteps[banyan], forms.cutSteps[rock], forms.cutSteps[forms.cuts[PALM]!], forms.whole[forms.cuts[PALM]!]]).toEqual([0, 0, 0, 0, PALM]);
  for (const form of [banyan, rock, forms.cuts[PALM]!, forms.left[PALM]!, 0]) expect(cut(blade(at, [1, 0, 0], [0, 0, 2]), form)).toBe(0);
});

test("the push follows the blade's travel in plan", () => {
  for (const bearing of [0, 64, 100, 128, 192, 250]) {
    const a = (bearing / 256) * TAU;
    expect(cut(blade([X, Y + 3, Z], [Math.cos(a), 0, -Math.sin(a)], [Math.sin(a) * 2, 0, Math.cos(a) * 2]), PALM)).not.toBe(0);
    expect(fellPush()).toBe(bearing);
  }
  // A slice's travel goes down as well as across: its push is the way across.
  expect(cut(tilted([X, Y + 4.56, Z], 24, 90, 0), PALM)).not.toBe(0);
  expect(fellPush()).toBe(64);
  // A blade that falls straight down pushes the top down its face.
  const word = cut(blade([X, Y + 3, Z], [0, 0, 1], [0, -2, 0]), PALM);
  expect([cutSlopeX(word) < 0, fellPush()]).toEqual([true, 64]);
});

test("a blade meets a tree when what it swept is within its radius, however it turns in the tick", () => {
  // A palm that leans, turned every way, and blades that turn and move a lot in a tick, as the Rex's do.
  const rng = new Rng(7), box = forms.parts.box, from = forms.parts.start[LEANING]! * 6, to = forms.parts.start[LEANING + 1]! * 6;
  const widest = Math.max(...Array.from({ length: (to - from) / 6 }, (_, k) => Math.hypot(box[from + k * 6 + 3]!, box[from + k * 6 + 5]!)));
  let met = 0, missed = 0;
  for (let n = 0; n < 300; n++) {
    const yaw = rng.int(65536), point = (): V => [X + rng.range(-7, 7), Y + rng.range(0.5, 9), Z + rng.range(-7, 7)];
    const b: Blade = { a0: point(), b0: point(), a1: point(), b1: point() };
    // The least distance from what the blade swept to a box, from points all over it.
    frameOf(yaw, 0);
    const c = frame.cos, s = frame.sin;
    let least = Infinity;
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) {
      const t = i / 40, w = j / 40;
      const p = [0, 1, 2].map((k) => (b.a0[k]! + (b.b0[k]! - b.a0[k]!) * t) * (1 - w) + (b.a1[k]! + (b.b1[k]! - b.a1[k]!) * t) * w);
      const dx = p[0]! - X, dz = p[2]! - Z, lx = c * dx - s * dz, ly = p[1]! - Y, lz = s * dx + c * dz;
      for (let k = from; k < to; k += 6) least = Math.min(least, Math.hypot(Math.max(0, Math.abs(lx - box[k]!) - box[k + 3]!), Math.max(0, Math.abs(ly - box[k + 1]!) - box[k + 4]!), Math.max(0, Math.abs(lz - box[k + 2]!) - box[k + 5]!)));
    }
    const word = cut(b, LEANING, yaw);
    // No blade further than its radius cuts. One whose sweep comes well within it, by the trunk's width and more, does.
    if (least > RADIUS + 0.01) expect([n, word]).toEqual([n, 0]);
    if (least < RADIUS - widest - 0.25) expect([n, word !== 0]).toEqual([n, true]);
    if (word !== 0) met++;
    else missed++;
  }
  expect([met > 60, missed > 60]).toEqual([true, true]);
});

test("the wood forms are every tree's forms and no rock's or bush's", () => {
  const wood = woodForms(forms, reg);
  expect(woodForms(forms, reg)).toBe(wood);
  const banyan = largest("core:banyan", 0);
  for (const form of [PALM, OAK, YOUNG, banyan, forms.cuts[PALM]!, forms.left[PALM]!, forms.left[OAK]!]) expect([form, wood[form]]).toEqual([form, 1]);
  for (const id of ["core:rock", "core:bush", "core:metal_rock", "core:fern"]) expect([id, wood[forms.first[kind(id)]!], wood[forms.left[forms.first[kind(id)]!]!]]).toEqual([id, 0, 0]);
  expect(wood[0]).toBe(0);
});
