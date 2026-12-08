// The greatsword in a Rex's mouth, drawn frame by frame for seconds at a time: the ways it could jump, each measured
// (planning/workstreams/greatsword.md, second pass). One turning case is in greatsword.test.ts.

import { expect, test } from "bun:test";
import { BTN_PRIMARY, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { ACT_NONE } from "../../shared/sim/weapon.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { lifted, median, swordPass, tipSteps, turning, uneven } from "../fixtures/greatsword.ts";
import { flatMap } from "../fixtures/map.ts";
import { MIDDLE, camp, look, pilot, press, screen, survivor, type Place } from "../kit/kit.ts";

/** The blade laid back to the Rex's left with its handle's end under the mouth: taken there it is dragged, not lifted. */
const DRAG_WAY = Math.atan2(0.8, -0.6), DRAG_BACK = 0.6;
const POOR = { latencyMs: 100, jitterMs: 20 };

/** Rolling ground, `amp` metres up and down, level for 12 m round the middle. */
function hills(amp: number): Place {
  const side = (4 * CHUNK_SIZE) / TERRAIN_CELL + 1;
  const heights = Uint16Array.from({ length: side * side }, (_, k) => {
    const x = (k % side) * TERRAIN_CELL - MIDDLE.x, z = Math.floor(k / side) * TERRAIN_CELL - MIDDLE.z;
    return Math.round((Math.min(1, Math.hypot(x, z) / 12) * amp * Math.sin(x / 7) * Math.cos(z / 9) + 4 + 32) * 256);
  });
  return { map: writeMap(flatMap(4, { id: "test:hills", heights })), at: () => MIDDLE };
}

for (const [name, o] of [["60 frames a second", {}], ["120 frames a second", { fps: 120 }], ["a poor link", { link: POOR }]] as const) {
  test(`a turning Rex's sword moves evenly at ${name}, standing and walking`, async () => {
    const { h, ada } = camp({ screen: true, ...o });
    const view = screen(h, ada);
    const pass = await swordPass(h, view);
    const { rex } = lifted(h, ada);
    const turn = turning(h, ada);
    for (const walks of [false, true]) {
      pilot(h, ada).moveZ = walks ? 1 : 0;
      h.run(600, turn);
      // Three seconds of it: standing, that is through a quarter turn and more, where its turn clip comes round.
      const steps = tipSteps(h, view, rex, 3000, turn).turn;
      expect([walks, uneven(steps) < 0.25, Math.min(...steps) > 0.3 * median(steps)]).toEqual([walks, true, true]);
    }
    expect([pass.lifted, pass.stats.stale, pass.stats.fellBack]).toEqual([1, 0, 0]);
  });
}

test("a held sword's place does not jump when its attack ends", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  h.run(500);
  for (const button of [BTN_PRIMARY, BTN_SECONDARY]) {
    press(h, ada, button, 1);
    const acts: number[] = [];
    const steps = tipSteps(h, view, rex, 4000, () => acts.push(ada.own.act)).move;
    const end = acts.findIndex((a, k) => k > 0 && a === ACT_NONE && acts[k - 1] !== ACT_NONE);
    expect(end).toBeGreaterThan(20);
    // Each frame's step across its end is no more than twice the largest of the six frames before them.
    const before = Math.max(...steps.slice(end - 10, end - 4)), across = Math.max(...steps.slice(end - 4, end + 4));
    expect([button, across <= 2 * before]).toEqual([button, true]);
  }
});

test("a watcher draws a held sword from the Rex as posed that frame, near or far", async () => {
  const { h, ada, at } = camp({ screen: true });
  const watchers = [15, 30, 60].map((far) => survivor(h, `bob${far}`, { screen: true, at: { x: at.x + far, z: at.z + 4 } }));
  const { rex } = lifted(h, ada);
  const turn = turning(h, ada);
  for (const bob of watchers) look(h, bob, rex.e);
  h.run(500, turn);
  for (const bob of watchers) {
    const view = screen(h, bob), pass = await swordPass(h, view);
    // A view's first frames are not counted: until the Rex is first drawn, its sword is where the server has it.
    h.run(1000, turn);
    const before = { ...pass.stats };
    const turned = tipSteps(h, view, rex, 2000, turn).move;
    // A chop, which moves the tip every frame of it.
    press(h, ada, BTN_PRIMARY, 1);
    const chop = tipSteps(h, view, rex, 2000).move;
    expect([bob.name, pass.lifted, pass.stats.stale - before.stale, pass.stats.fellBack - before.fellBack]).toEqual([bob.name, 1, 0, 0]);
    expect([bob.name, turned.filter((m) => !(m > 1e-6)).length, chop.filter((m) => !(m > 1e-6)).length]).toEqual([bob.name, 0, 0]);
    h.run(1500, turn);
  }
});

test("a dragged sword stays in the drawn jaws through turns over a poor link", async () => {
  const { h, ada } = camp({ screen: true, link: POOR });
  const view = screen(h, ada);
  const pass = await swordPass(h, view);
  const { rex } = lifted(h, ada, undefined, DRAG_WAY, DRAG_BACK);
  h.run(1500);
  const p = pilot(h, ada);
  p.moveZ = 1;
  h.run(1000);
  // A slalom: the server's jaws run ahead of the drawn ones, to one side and then the other.
  let k = 0;
  const steps = tipSteps(h, view, rex, 6000, () => {
    p.yaw = (ada.own.yaw / 65536) * Math.PI * 2 + (Math.floor(k++ / 90) % 2 ? 1 : -1);
  }).move;
  expect([pass.dragged, pass.stats.stale, pass.stats.fellBack]).toEqual([1, 0, 0]);
  expect(Math.max(...steps)).toBeLessThan(3 * median(steps));
});

test("dragged over steep hills a sword does not jump, and keeps to its side", async () => {
  const { h, ada } = camp({ screen: true, place: hills(4) });
  const view = screen(h, ada);
  const pass = await swordPass(h, view);
  const { rex, sword } = lifted(h, ada, undefined, DRAG_WAY, DRAG_BACK);
  h.run(1500);
  // The blade's side settles as the head turns to it at the grab. From here it keeps to it.
  const grabbed = { ...h.host.heavy.stats };
  const p = pilot(h, ada), pitches: number[] = [], heights: number[] = [];
  p.moveZ = 1;
  let k = 0;
  const steps = tipSteps(h, view, rex, 24000, () => {
    p.yaw = (ada.own.yaw / 65536) * Math.PI * 2 + (Math.floor(k++ / 300) % 2 ? 0.5 : -0.5);
    pitches.push((Math.asin(Math.max(-1, Math.min(1, pass.last[10]!))) * 180) / Math.PI);
    heights.push(h.world.ents.y[rex.e]!);
  }).move;
  expect(h.world.ents.seat[sword]).toBe(rex.e + 1);
  expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(3);
  // Where the ground under the tip is too far from the wire's coarse pitch, that pitch's steps are eased, not drawn.
  const turns = pitches.slice(1).map((x, i) => Math.abs(x - pitches[i]!));
  expect([Math.max(...turns) < 1.5, Math.max(...steps) < 3 * median(steps)]).toEqual([true, true]);
  expect(h.host.heavy.stats).toMatchObject({ sideFlips: grabbed.sideFlips, swingCapped: 0 });
});
