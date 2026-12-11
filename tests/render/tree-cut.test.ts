// A tree cut by a blade, as it is shown (client/core/tree-cut-late.ts): when its show starts, its phases, the fall of
// its top, the limits, what a stump cut again shows, and a cut the rider's own client guessed before the server's word.
// In a wood of boxes, where a tree is a trunk and a crown.
// The mask's own tests are fell.test.ts; a hot stump's draw and the eaten top's hand-over are in tree-fall.test.ts.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import "../../client/core/effects-late.ts";
import "../../client/core/render/fell-late.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { FELL, FELL_EATEN, FELL_FLOATS, FELL_TOP, fellMode } from "../../client/core/render/fell-cut.ts";
import type { FireLights } from "../../client/core/render/fire-lights.ts";
import { TRANSIENT_BUFFER, type FramePacket } from "../../client/core/render/packet.ts";
import { NODE_BUFFERS } from "../../client/core/render/scene.ts";
import { SwordArcs } from "../../client/core/render/sword-arcs.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { CUT_BEAT, CUT_BURNS, CUT_FALLS, CUT_LIMITS, CUT_TIMES, CUT_WAITS, FALL_STEPS, Fall, GUESS_TICKS } from "../../client/core/tree-cut-late.ts";
import { WIELD } from "../../client/core/wield-hooks.ts";
import { WIELD_CUES, type WieldMoment } from "../../client/core/sound/wield.ts";
import { makeHandle } from "../../shared/ids.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { cutWord } from "../../shared/world/nodes.ts";
import { PICK_CUT, PICK_ENTITY, PICK_SKY } from "../../tools/snap/raster.ts";
import { WOOD, nodeWorld } from "../fixtures/nodeworld.ts";

const STILL = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const FRAME = 1000 / 60;

/**
 * A wood of boxes on `tier`, the body in chunk 5, and its trees a blade may cut, by their node refs. `step` builds a
 * frame `ms` after the last, others drawn at tick `drawn`; `cut` cuts tree `k` on a level plane 2 m up, as the server's
 * word would: the field first, then the show.
 */
function wood(tier = "high", ground?: (x: number, z: number) => number) {
  const w = nodeWorld({ chunksX: 4, chunksZ: 4, kinds: [WOOD], perChunk: 8, tier: tierOf(tier), ground });
  w.stand(100, 100);
  const spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 }, refs: number[] = [];
  for (const chunk of [5, 6, 9, 10]) {
    for (let i = 0; i < 8; i++) {
      w.source.at(chunk, i, spot);
      if (spot.kind !== 0 && w.field.forms.mesh[spot.form] === `${WOOD}_1` && w.field.forms.cutSteps[spot.form]! > 0) refs.push(chunk * 65536 + i);
    }
  }
  const at = (k: number): typeof spot => (w.source.at(Math.floor(refs[k]! / 65536), refs[k]! & 255, spot), spot);
  at(0);
  w.look(spot.x, spot.y + 4, spot.z - 16, 0, -0.1);
  const remote = new RemoteSample(), cuts = w.scene.fx!.treeCuts;
  const step = (ms = FRAME, drawn = Number.NaN, draw = false): FramePacket => {
    w.scene.now += ms;
    remote.tick = drawn;
    const p = w.scene.build(w.cam, drawn === drawn ? remote : null);
    if (draw) w.raster.render(p);
    return p;
  };
  const cut = (k: number, push = Math.PI / 2, tick = Number.NaN, word = cutWord(2, 0, 0)): void => {
    const s = at(k);
    w.cut(Math.floor(refs[k]! / 65536), refs[k]! & 255, word);
    cuts.cut(refs[k]!, s.kind, s.form, s.x, s.y, s.z, s.yaw, word, push, tick, w.scene.now);
  };
  /** The frame's draws of tops: each one's mode. */
  const tops = (p: FramePacket): number[] => [...Array(p.drawCount).keys()].filter((d) => p.drawBuffer[d] === TRANSIENT_BUFFER).map((d) => fellMode(p.drawFell[d * FELL_FLOATS + FELL.code]!));
  return { w, refs, at, cuts, step, cut, tops };
}

test("a watcher's seam waits for the tick its cutter is drawn on, and a late one starts at once", () => {
  const { w, refs, at, cuts, step, tops } = wood(), word = cutWord(2, 0, 0), cutter = makeHandle(7, 1);
  step();
  // The blade's event says tick 1000. Others are drawn at 997: the row has changed, and the tree still looks whole.
  w.cut(5, refs[0]! & 255, word);
  cuts.told(refs[0]!, at(0), word, 0, { tick: 1000, cutter, push: 64 }, -1, w.scene.now);
  const p = step(FRAME, 997), c = cuts.cuts[0]!;
  expect([c.phase, c.heat, [...c.pose], cuts.hot.count, tops(p)]).toEqual([CUT_WAITS, 0, STILL, 0, [FELL_TOP]]);
  step(FRAME, 999.6);
  expect(c.phase).toBe(CUT_WAITS);
  // The clock passes the tick by a fifth of a tick: the show began that long ago.
  step(FRAME, 1000.2);
  expect([c.phase, cuts.hot.count]).toEqual([CUT_BEAT, 1]);
  expect(w.scene.now - c.start).toBeCloseTo((0.2 * 1000) / TICK_RATE, 6);
  expect(c.heat).toBeGreaterThan(0.9);
  // A word that comes ten ticks late starts at once, moved on by three ticks and no more.
  w.cut(5, refs[1]! & 255, word);
  cuts.told(refs[1]!, at(1), word, 0, { tick: 1000, cutter, push: 64 }, -1, w.scene.now);
  step(FRAME, 1010);
  expect([cuts.cuts[1]!.phase, w.scene.now - cuts.cuts[1]!.start]).toEqual([CUT_BEAT, (3 * 1000) / TICK_RATE]);
  // With no event, and for the rider's own blade, it starts as it comes.
  for (const [k, fell, driving] of [[2, null, -1], [3, { tick: 5000, cutter, push: 0 }, 7]] as const) {
    w.cut(Math.floor(refs[k]! / 65536), refs[k]! & 255, word);
    cuts.told(refs[k]!, at(k), word, 0, fell, driving, w.scene.now);
    step(FRAME, 1011);
    expect([k, cuts.cuts[k]!.phase, cuts.cuts[k]!.start]).toEqual([k, CUT_BEAT, w.scene.now]);
  }
});

test("the phases come in order at their times, and the top is drawn through each", () => {
  const { cuts, step, cut, tops } = wood();
  step();
  cut(0);
  const seen: number[] = [], when: number[] = [], modes = new Set<number>();
  let gone = Number.NaN;
  for (let k = 0; k < 330 && gone !== gone; k++) {
    const p = step(), c = cuts.cuts[0];
    if (!c) {
      gone = k / 60;
      break;
    }
    if (seen.at(-1) !== c.phase) {
      seen.push(c.phase);
      when.push(k / 60);
    }
    for (const mode of tops(p)) modes.add(mode);
    // Through the beat the top stands as it stood. Falling, it has moved. Burning, its plane rises.
    if (c.phase === CUT_BEAT) expect([...c.pose]).toEqual(STILL);
    if (c.phase === CUT_BURNS) expect(c.rise).toBeGreaterThan(c.low - 1e-6);
  }
  // Frames are a sixtieth apart: each phase begins on the first frame at or past its time. The burn's front leaves 0.12 s
  // before the burn's time, to come up to the cut by it, or as soon after as the top lies calm.
  expect(seen).toEqual([CUT_BEAT, CUT_FALLS, CUT_BURNS]);
  [0, CUT_TIMES.beat, CUT_TIMES.lies - 0.12].forEach((at, k) => expect(when[k]! - at).toBeGreaterThan(-1e-3));
  [0, CUT_TIMES.beat].forEach((at, k) => expect(when[k]! - at).toBeLessThan(2 / 60));
  expect(when[2]! - (CUT_TIMES.lies - 0.12)).toBeLessThan(CUT_TIMES.waits + 2 / 60);
  // The burn takes its time from when it began.
  expect(Math.abs(gone - when[2]! - 0.12 - CUT_TIMES.burns)).toBeLessThan(2 / 60);
  expect([...modes].sort()).toEqual([FELL_TOP, FELL_EATEN]);
});

test("the top at rest on its stump is the standing tree", () => {
  const { w, refs, cuts, step, cut } = wood();
  const id = (NODE_BUFFERS + 5) * 65536 + (refs[0]! & 255), mine = (): boolean[] => Array.from(w.raster.pickKind, (k, i) => k !== PICK_SKY && (w.raster.pickId[i] === id || k === PICK_ENTITY || k === PICK_CUT));
  step(FRAME, Number.NaN, true);
  const stands = mine();
  expect(stands.filter(Boolean).length).toBeGreaterThan(30);
  // Cut, and waiting for a tick that has not come: a stump in its range and a top on a bone, in the tree's place.
  cut(0, Math.PI / 2, 500);
  step(FRAME, 400, true);
  const rest = mine(), c = cuts.cuts[0]!;
  expect([c.phase, [...c.pose]]).toEqual([CUT_WAITS, STILL]);
  const shared = stands.filter((on, i) => on && rest[i]).length / stands.filter((on, i) => on || rest[i]).length;
  expect(shared).toBeGreaterThan(0.95);
  expect(w.raster.pickKind.includes(PICK_ENTITY)).toBe(true);
});

test("the fall is the same at 30, 60 and 144 frames a second, and after one 400 ms frame", () => {
  /** The top's place 2 s after its cut, at `fps`, with one frame `hitch` ms long on the way if given: by then it has fallen and not yet come to rest. */
  const run = (fps: number, hitch = 0): number[] => {
    const { cuts, step, cut } = wood();
    step();
    cut(0);
    step(0);
    const c = cuts.cuts[0]!, frames = Math.round((2 - hitch / 1000) * fps);
    for (let k = 0; k < frames; k++) step(1000 / fps);
    if (hitch > 0) step(hitch);
    return [c.fall!.s, c.fall!.y, c.fall!.tip];
  };
  const at60 = run(60);
  // It is moving: a step more or less is under a millimetre.
  expect(at60[2]).toBeGreaterThan(0.3);
  for (const fps of [30, 144]) run(fps).forEach((v, k) => expect(Math.abs(v - at60[k]!)).toBeLessThan(2e-3));
  // A 400 ms frame takes 100 ms of steps and no more: the fall is where it would be 300 ms earlier, on the same path.
  const late = run(60, 400), { cuts, step, cut } = wood();
  step();
  cut(0);
  step(0);
  for (let k = 0; k < Math.round(1.7 * 60); k++) step();
  const c = cuts.cuts[0]!;
  [c.fall!.s, c.fall!.y, c.fall!.tip].forEach((v, k) => expect(Math.abs(v - late[k]!)).toBeLessThan(2e-3));
});

test("a pole falls the same whatever its steps are cut into, and comes to rest on the ground", () => {
  // A 6 m pole cut 2 m up, pushed along s.
  const pole = (): Fall => new Fall({ outline: [-0.2, 2, 0.2, 2, 0.2, 8, -0.2, 8], limbs: [], give: 0.006, butt: [-0.2, 2, 0.2, 2], trunk: 2.5, centre: [0, 5], gyration2: 3, push: 2.4, spin: 0.35, ground: 0, slope: 0 });
  const a = pole(), b = pole();
  for (let k = 0; k < 4 * 60; k++) a.step(1 / 60);
  for (let k = 0; k < 4 * 250; k++) b.step(1 / 250);
  expect([a.still, b.still]).toEqual([true, true]);
  expect([Math.abs(a.s - b.s) < 1e-3, Math.abs(a.tip - b.tip) < 1e-3]).toEqual([true, true]);
  // It lies along the ground, its middle 0.2 m up, and came down hard enough to raise dust.
  expect(Math.abs(Math.abs(a.tip) - Math.PI / 2)).toBeLessThan(0.05);
  expect(a.y).toBeGreaterThan(0.1);
  expect(a.y).toBeLessThan(0.3);
  expect(a.struck).toBeGreaterThan(2);
  expect(FALL_STEPS).toBe(4000);
});

test("the top ends lying near the ground on a flat and on a slope", () => {
  for (const slope of [0, 0.2, -0.2]) {
    const ground = (x: number): number => 20 + slope * (x - 100);
    const { w, at, cuts, step, cut } = wood("high", ground);
    step();
    // Pushed along +x: level, uphill and downhill. To its burn, which waits a while for it to lie calm.
    cut(0);
    const c = cuts.cuts[0]!, fall = c.fall!, spot = at(0);
    let frames = 0;
    for (; c.phase !== CUT_BURNS && frames < 400; frames++) step();
    expect([slope, [c.ux, c.uz].map((v) => Math.round(v * 1000))]).toEqual([slope, [1000, 0]]);
    expect(frames / 60).toBeGreaterThan(CUT_TIMES.lies - 0.15);
    expect(frames / 60).toBeLessThan(CUT_TIMES.lies - 0.12 + CUT_TIMES.waits + 0.05);
    // Its middle is within its crown's reach of the ground under it, and it has gone over onto its side.
    const over = spot.y + fall.y - w.hf.heightAt(spot.x + c.ux * fall.s, spot.z + c.uz * fall.s);
    expect(over).toBeGreaterThan(0.2);
    expect(over).toBeLessThan(2.6);
    expect(Math.abs(fall.tip)).toBeGreaterThan(0.7);
    expect(Math.abs(fall.tip)).toBeLessThan(2.6);
    // On the flat it lies calm before the longest wait is over.
    if (slope === 0) expect([frames / 60 < CUT_TIMES.lies + 0.6, fall.still || fall.calm >= 0.25]).toEqual([true, true]);
  }
});

test("the oldest top burns out when a tier's limit is passed, and its stump still cools", () => {
  const { refs, cuts, step, cut } = wood("lowpoly"), most = CUT_LIMITS.tops.lowpoly;
  expect(refs.length).toBeGreaterThan(most);
  step();
  for (let k = 0; k < most; k++) cut(k);
  step();
  expect([cuts.cuts.length, cuts.stats.forced]).toEqual([most, 0]);
  cut(most);
  expect([cuts.cuts.length, cuts.stats.forced, cuts.cuts.map((c) => c.ref)]).toEqual([most, 1, refs.slice(1, most + 1)]);
  // On the high tier the same four all show.
  const high = wood();
  high.step();
  for (let k = 0; k <= most; k++) high.cut(k);
  const p = high.step();
  expect([high.cuts.cuts.length, high.cuts.stats.forced, high.tops(p).length]).toEqual([most + 1, 0, most + 1]);
  // The stump of the one that burnt out is hot with the rest.
  expect(high.cuts.hot.count).toBe(most + 1);
  for (let k = 0; k < most; k++) high.cut(k + most + 1 < high.refs.length ? k + most + 1 : k);
});

test("a stump cut again or crushed shows no top: embers, and a new face that glows", () => {
  const { w, refs, at, cuts, step, cut, tops } = wood(), first = cutWord(3, 0, 0), lower = cutWord(2, 0, 0);
  step();
  cut(0, Math.PI / 2, Number.NaN, first);
  for (let k = 0; k < 330; k++) step();
  expect([cuts.cuts.length, cuts.hot.count]).toEqual([0, 0]);
  // Cut again, lower.
  w.cut(5, refs[0]! & 255, lower);
  cuts.told(refs[0]!, at(0), lower, first, null, -1, w.scene.now);
  const p = step();
  expect([cuts.cuts.length, cuts.stats.bursts, tops(p), cuts.hot.count, cuts.hot.refs[0]]).toEqual([0, 1, [], 1, refs[0]!]);
  // Crushed: nothing is left to glow.
  cuts.told(refs[0]!, at(0), 0, lower, null, -1, w.scene.now);
  step();
  expect([cuts.stats.bursts, cuts.hot.count]).toEqual([2, 0]);
  // A tree that grows back in the middle of its show ends it.
  cut(1);
  step();
  expect(cuts.cuts.length).toBe(1);
  cuts.drop(refs[1]!);
  expect([cuts.cuts.length, tops(step())]).toEqual([0, []]);
});

test("far from the eye the top falls with no particles, and further nothing is shown", () => {
  const { w, at, cuts, step, cut } = wood();
  step();
  const spot = { ...at(0) };
  // 100 m off: past the whole show's reach, inside the fall's.
  w.look(spot.x, spot.y + 4, spot.z - 100, 0);
  step();
  cut(0);
  step();
  expect([cuts.cuts.length, cuts.cuts[0]!.whole]).toEqual([1, false]);
  w.look(spot.x, spot.y + 4, spot.z - 200, 0);
  step();
  cut(1);
  expect(cuts.cuts.length).toBe(1);
});

test("a top holds the level its cell was drawn at as it was cut, and on the medium tier never the finest", () => {
  for (const [tier, held] of [["high", 0], ["medium", 1]] as const) {
    const { w, at, cuts, step, cut } = wood(tier), spot = { ...at(0) }, mesh = w.mesh(`${WOOD}_1`);
    // Close by, its cell is drawn at the finest level.
    w.look(spot.x, spot.y + 3, spot.z - 6, 0);
    const before = step(), stands = [...Array(before.drawCount).keys()].find((d) => before.drawBuffer[d] === NODE_BUFFERS + 5 && before.drawMesh[d] === mesh)!;
    expect([tier, before.drawLod[stands]]).toEqual([tier, 0]);
    cut(0);
    expect([tier, cuts.cuts[0]!.level]).toEqual([tier, held]);
    // It keeps it as the eye goes far off, where its cell would be drawn coarser.
    w.look(spot.x, spot.y + 3, spot.z - 60, 0);
    const p = step(), top = [...Array(p.drawCount).keys()].find((d) => p.drawBuffer[d] === TRANSIENT_BUFFER)!;
    expect([tier, p.drawLod[top]]).toEqual([tier, held]);
  }
});

test("a top between the rider's raised view and the mount has its leaves thinned, as a crown is", () => {
  const { w, cuts, step, cut } = wood();
  step();
  cut(0);
  step();
  expect(cuts.cuts[0]!.leaves).toBe(1);
  // The view's finder is asked of the top's crown where it is now, as of one tree of a chunk. The near store asks of its own ranges too.
  let asked = 0;
  w.scene.inTheWay = (b, first, count, _mesh, _size, ox, _oy, oz, out, share) => {
    if (b.places.length !== 5) return 0;
    asked++;
    expect([first, count, Math.round(b.minX * 100), Math.round(b.minZ * 100)]).toEqual([0, 1, Math.round((ox + w.cam.x) * 100), Math.round((oz + w.cam.z) * 100)]);
    out[0] = first;
    share[0] = 0.25;
    return 1;
  };
  step();
  expect([asked, cuts.cuts[0]!.leaves]).toEqual([1, 0.25]);
  w.scene.inTheWay = null;
  step();
  expect(cuts.cuts[0]!.leaves).toBe(1);
});

test("a running cut makes nothing frame to frame", () => {
  const { w, cuts, step, cut } = wood("ultra");
  step();
  for (let k = 0; k < 4; k++) cut(k);
  const frame = (w.scene as unknown as { frame: Parameters<typeof cuts.update>[0] }).frame, p = w.scene.packet;
  // From the beat, through the fall, into the burn: the show's own step and draws, the packet emptied between.
  const run = (frames: number): void => {
    for (let k = 0; k < frames; k++) {
      frame.now = w.scene.now += FRAME;
      cuts.update(frame);
      p.drawCount = p.casterCount = p.boneCount = p.transientCount = 0;
      cuts.draw(frame);
    }
  };
  run(20);
  Bun.gc(true);
  const before = heapStats().objectCount;
  run(190);
  Bun.gc(true);
  expect(heapStats().objectCount - before).toBeLessThan(40);
  expect(cuts.cuts.map((c) => c.phase)).toEqual([CUT_BURNS, CUT_BURNS, CUT_BURNS, CUT_BURNS]);
});

/** The rider's mount, and its handle as the blade's event names it. */
const MOUNT = 7, CUTTER = makeHandle(MOUNT, 1);

test("a guessed cut lights at once, and its beat is counted from the guess", () => {
  const { w, refs, at, cuts, step, tops } = wood(), word = cutWord(2, 0, 0);
  step();
  // The guess: the seam's sparks fly and its light is on. The tree is not touched: no top, no hot stump.
  const guessed = w.scene.now, lights: number[] = [];
  const lit = (): number => (lights.length = 0, cuts.light({ add: (_x: number, _y: number, _z: number, strength: number) => lights.push(strength) } as unknown as FireLights, w.cam), lights.length);
  expect(cuts.guess(refs[0]!, at(0), word, Math.PI / 2, guessed)).toBe(true);
  const p = step();
  expect([cuts.guesses.length, cuts.stats.lit, cuts.cuts.length, tops(p), cuts.hot.count, lit()]).toEqual([1, 1, 0, [], 0, 1]);
  expect(w.field.standing(5, refs[0]! & 255)).not.toBe(0);
  // A swing does not light a tree twice.
  expect([cuts.guess(refs[0]!, at(0), word, 0, w.scene.now), cuts.guesses.length, cuts.stats.lit]).toEqual([false, 1, 1]);
  // The server's word comes 100 ms on, with another word and push: the show is the word's, from the guess's time.
  for (let k = 0; k < 5; k++) step();
  const told = cutWord(2.5, 0.2, 0);
  w.cut(5, refs[0]! & 255, told);
  cuts.told(refs[0]!, at(0), told, 0, { tick: 5000, cutter: CUTTER, push: 0 }, MOUNT, w.scene.now);
  const c = cuts.cuts[0]!;
  expect([c.phase, c.start, c.lit, c.word, cuts.guessOf(refs[0]!)]).toEqual([CUT_BEAT, guessed, guessed, told, 0]);
  expect([Math.round(c.ux * 1000), Math.round(c.uz * 1000)]).not.toEqual([1000, 0]);
  step();
  // The seam on the mesh is as hot as one lit at the guess: fading already. Its light goes on by the same clock, once.
  expect([c.heat > 0.55, c.heat < 0.75, cuts.hot.count, lit()]).toEqual([true, true, 1, 1]);
  // The top slides 0.3 s after the guess, not after the word. The sparks flew once.
  let frames = 0;
  for (; c.phase === CUT_BEAT && frames < 60; frames++) step();
  expect(c.phase).toBe(CUT_FALLS);
  expect(w.scene.now - guessed).toBeWithin(CUT_TIMES.beat * 1000, CUT_TIMES.beat * 1000 + FRAME + 1e-6);
  expect([cuts.stats.lit, cuts.stats.begun, cuts.stats.guessed, cuts.stats.faded]).toEqual([1, 1, 1, 0]);
  // The guess gave way to the seam within a few frames of the word.
  expect(cuts.guesses.length).toBe(0);
  // A word with no guess starts as it comes, and throws its own sparks.
  w.cut(5, refs[1]! & 255, word);
  cuts.told(refs[1]!, at(1), word, 0, { tick: 5000, cutter: CUTTER, push: 0 }, MOUNT, w.scene.now);
  step();
  expect([cuts.cuts[1]!.phase, cuts.cuts[1]!.start, cuts.cuts[1]!.lit, cuts.stats.lit]).toEqual([CUT_BEAT, w.scene.now, w.scene.now, 2]);
});

test("a word that comes after a guess's beat starts the fall as it comes", () => {
  const { w, refs, at, cuts, step, tops } = wood(), word = cutWord(2, 0, 0);
  step();
  const guessed = w.scene.now;
  cuts.guess(refs[0]!, at(0), word, Math.PI / 2, guessed);
  // Half a second on: the beat is long over.
  for (let k = 0; k < 30; k++) step();
  w.cut(5, refs[0]! & 255, word);
  const came = w.scene.now;
  cuts.told(refs[0]!, at(0), word, 0, { tick: 5000, cutter: CUTTER, push: 64 }, MOUNT, came);
  const c = cuts.cuts[0]!;
  expect([c.phase, c.lit, c.start, [...c.pose]]).toEqual([CUT_BEAT, guessed, came - CUT_TIMES.beat * 1000, STILL]);
  // On the next frame it falls, from the start of its fall: the one frame since the word, not the 200 ms since the beat.
  const p = step(), fall = c.fall!, moved = Math.abs(fall.s - fall.s0);
  expect([c.phase, tops(p)]).toEqual([CUT_FALLS, [FELL_TOP]]);
  // A top with no guess, the same frame into its fall and 200 ms into it.
  const fresh = wood();
  fresh.step();
  fresh.cut(0);
  const other = fresh.cuts.cuts[0]!;
  for (let k = 0; other.phase !== CUT_FALLS && k < 30; k++) fresh.step();
  fresh.step();
  expect(moved).toBeLessThan(Math.abs(other.fall!.s - other.fall!.s0) + 1e-6);
  for (let k = 0; k < 11; k++) fresh.step();
  expect(moved).toBeLessThan(Math.abs(other.fall!.s - other.fall!.s0) / 5);
  // Its seam cooled from the guess's time, and no sparks flew at the word.
  expect([c.heat < 0.4, cuts.stats.lit]).toEqual([true, 1]);
});

test("a guess with no word in 20 ticks is dropped and shows no top", () => {
  const { w, refs, at, cuts, step, tops } = wood(), word = cutWord(2, 0, 0), wait = (GUESS_TICKS * 1000) / TICK_RATE;
  step();
  const guessed = w.scene.now;
  cuts.guess(refs[0]!, at(0), word, 0, guessed);
  let p = step();
  while (w.scene.now + FRAME - guessed < wait) {
    p = step();
    expect([cuts.guesses.length, tops(p), cuts.cuts.length]).toEqual([1, [], 0]);
  }
  p = step();
  expect([cuts.guesses.length, cuts.stats.faded, tops(p), cuts.cuts.length, cuts.hot.count, cuts.guessOf(refs[0]!)]).toEqual([0, 1, [], 0, 0, 0]);
  expect(w.field.standing(5, refs[0]! & 255)).not.toBe(0);
  // The word after that is a word with no guess: it starts as it comes.
  w.cut(5, refs[0]! & 255, word);
  cuts.told(refs[0]!, at(0), word, 0, { tick: 5000, cutter: CUTTER, push: 0 }, MOUNT, w.scene.now);
  step();
  expect([cuts.cuts[0]!.phase, cuts.cuts[0]!.start, cuts.stats.lit]).toEqual([CUT_BEAT, w.scene.now, 2]);
  // Another's blade cut a tree this client guessed: the guess is over, and the show waits for that blade's tick.
  cuts.guess(refs[1]!, at(1), word, 0, w.scene.now);
  w.cut(5, refs[1]! & 255, word);
  cuts.told(refs[1]!, at(1), word, 0, { tick: 5000, cutter: makeHandle(9, 1), push: 0 }, MOUNT, w.scene.now);
  expect([cuts.guessOf(refs[1]!), cuts.cuts[1]!.phase]).toEqual([0, CUT_WAITS]);
});

test("live guesses make nothing frame to frame, and a guessed stump glows from then", () => {
  const { w, refs, at, cuts, step } = wood("ultra"), first = cutWord(3, 0, 0), lower = cutWord(2, 0, 0);
  step();
  w.cut(5, refs[0]! & 255, first);
  cuts.cut(refs[0]!, at(0).kind, at(0).form, at(0).x, at(0).y, at(0).z, at(0).yaw, first, 0, Number.NaN, w.scene.now);
  for (let k = 0; k < 330; k++) step();
  expect([cuts.cuts.length, cuts.hot.count]).toEqual([0, 0]);
  // The stump is guessed cut again, lower, with three standing trees. Each has a ring, drawn after the frame's arcs.
  const arcs = (w.scene.swordArcs = new SwordArcs()), guessed = w.scene.now;
  for (let k = 0; k < 4; k++) cuts.guess(refs[k]!, at(k), lower, 0, guessed);
  const frame = (w.scene as unknown as { frame: Parameters<typeof cuts.update>[0] }).frame, p = w.scene.packet;
  const lights = { add: () => {} } as unknown as FireLights;
  const run = (frames: number): void => {
    for (let k = 0; k < frames; k++) {
      frame.now = w.scene.now += FRAME;
      arcs.start(frame);
      cuts.update(frame);
      p.drawCount = p.casterCount = p.boneCount = p.transientCount = 0;
      cuts.draw(frame);
      cuts.light(lights, w.cam);
    }
  };
  run(5);
  expect([cuts.guesses.length, arcs.seams, arcs.count > 4 * 10]).toEqual([4, 4, true]);
  Bun.gc(true);
  const before = heapStats().objectCount;
  run(25);
  Bun.gc(true);
  expect(heapStats().objectCount - before).toBeLessThan(40);
  expect(cuts.guesses.length).toBe(4);
  // The word of the stump's second cut: its slab bursts, and its new face is as hot as one lit at the guess.
  w.cut(5, refs[0]! & 255, lower);
  cuts.told(refs[0]!, at(0), lower, first, { tick: 5000, cutter: CUTTER, push: 0 }, MOUNT, w.scene.now);
  run(1);
  expect([cuts.stats.bursts, cuts.hot.count, cuts.hot.refs[0]]).toEqual([1, 1, refs[0]!]);
  expect(cuts.hot.heat[0]!).toBeLessThan(0.5);
  w.scene.swordArcs = null;
});

test("a cut tree's show gives the sword's sounds its moments: the cut, the slide, the landing and the burn", () => {
  const { w, refs, at, cuts, step, cut } = wood(), heard: WieldMoment[] = [], word = cutWord(2, 0, 0);
  // Until the sword's code has come there is nobody to hear: the show runs on.
  expect(WIELD.moments).toBe(null);
  step();
  cut(0);
  for (let k = 0; k < 400 && cuts.cuts.length > 0; k++) step();
  expect(cuts.cuts.length).toBe(0);
  WIELD.moments = heard;
  try {
    // A cut with no guess: heard as its seam lights, at the seam, 2 m up the trunk.
    cut(1);
    step();
    const spot = { ...at(1) }, c = cuts.cuts[0]!;
    expect(heard.map((m) => m.move)).toEqual(["fell"]);
    expect([Math.abs(heard[0]!.x - spot.x - c.cx) < 0.01, Math.abs(heard[0]!.y - spot.y - 2) < 0.01, Math.abs(heard[0]!.z - spot.z - c.cz) < 0.01]).toEqual([true, true, true]);
    // Through its show: the slide as the beat ends, its landing once or twice, the burn as the front leaves.
    const when: Record<string, number> = {};
    for (let k = 0; k < 400 && cuts.cuts.some((o) => o.ref === refs[1]); k++) {
      const before = heard.length;
      step();
      for (const m of heard.slice(before)) when[m.move] ??= (w.scene.now - c.start) / 1000;
    }
    const moves = heard.map((m) => m.move), lands = heard.filter((m) => m.move === "land");
    expect([moves.filter((m) => m === "fell").length, moves.filter((m) => m === "slide").length, moves.filter((m) => m === "burn").length]).toEqual([1, 1, 1]);
    expect(lands.length).toBeGreaterThan(0);
    expect(lands.length).toBeLessThan(3);
    for (const m of lands) expect([m.level! > 0.1, m.level! <= 1, Math.abs(m.y - w.hf.heightAt(m.x, m.z)) < 1e-6]).toEqual([true, true, true]);
    expect(when.slide!).toBeWithin(CUT_TIMES.beat, CUT_TIMES.beat + 2 / 60);
    expect(when.land!).toBeGreaterThan(when.slide!);
    expect(when.burn!).toBeGreaterThan(when.land!);
    // Every moment it gives is one the sword's table names.
    for (const m of heard) expect(WIELD_CUES[m.move]).toBeDefined();
    // The rider's guess is heard at once, and the server's word of it is not heard again.
    heard.length = 0;
    expect(cuts.guess(refs[2]!, at(2), word, 0, w.scene.now)).toBe(true);
    expect(heard.map((m) => m.move)).toEqual(["fell"]);
    step();
    w.cut(Math.floor(refs[2]! / 65536), refs[2]! & 255, word);
    cuts.told(refs[2]!, at(2), word, 0, { tick: 5000, cutter: CUTTER, push: 0 }, MOUNT, w.scene.now);
    step();
    expect(heard.map((m) => m.move)).toEqual(["fell"]);
    // A stump cut again, lower, is heard as its word comes. One crushed is not the sword's.
    heard.length = 0;
    const lower = cutWord(1, 0, 0);
    w.cut(5, refs[0]! & 255, lower);
    cuts.told(refs[0]!, at(0), lower, word, null, -1, w.scene.now);
    cuts.told(refs[0]!, at(0), 0, lower, null, -1, w.scene.now);
    expect(heard.map((m) => m.move)).toEqual(["fell"]);
  } finally {
    WIELD.moments = null;
  }
});
