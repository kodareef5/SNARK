// The lab's chases whose prey moves (tools/decide/random.ts `chased`): a line crossing in front of the hunter and a flight
// from it, each on open ground, in a wood and round a wall, the prey driven by the scene and arriving at the first bite.
import { expect, test } from "bun:test";
import { bitInHunt, chaseText, see } from "../../tools/decide/audit.ts";
import { draw } from "../../tools/decide/random.ts";
import { build, healthShare, play, progress } from "../../tools/decide/setups.ts";

test("the three layouts of one chase share hunter, prey, pace and places", () => {
  for (const family of ["chaseLine", "chaseFlee"] as const) {
    const [open, wood, wall] = [4, 5, 6].map((seed) => draw(family, seed));
    expect([open!.intent!.moves!.layout, wood!.intent!.moves!.layout, wall!.intent!.moves!.layout]).toEqual(["open", "wood", "wall"]);
    for (const s of [wood!, wall!]) {
      expect([s.kind, s.intent!.prey, s.intent!.moves!.pace, s.intent!.id]).toEqual([open!.kind, open!.intent!.prey, open!.intent!.moves!.pace, 2]);
      expect([s.start, s.goal, s.intent!.moves!.to]).toEqual([open!.start, open!.goal, open!.intent!.moves!.to]);
    }
    expect([open!.pieces.length, open!.trees, wood!.pieces.length, wall!.trees]).toEqual([0, undefined, 0, undefined]);
    expect([wood!.trees !== undefined, wall!.pieces.length > 3]).toEqual([true, true]);
  }
});

test("an old intent chase keeps its prey standing at the goal", () => {
  expect(draw("intentU", 2).intent!.moves).toBeUndefined();
  const b = build(draw("intentU", 2)), ents = b.lab.world.ents, x = ents.x[b.prey]!, z = ents.z[b.prey]!;
  b.lab.host.creatures.mind.stay(b.mover, 1 << 20);
  play(b, { point: "nav.ring", policy: "off", stop: (tick) => tick >= 90 });
  expect(Math.hypot(ents.x[b.prey]! - x, ents.z[b.prey]! - z)).toBeLessThan(0.5);
  b.lab.host.shutdown();
});

test("a line's prey walks toward the far end of its line", () => {
  const s = draw("chaseLine", 1), b = build(s), ents = b.lab.world.ents, mind = b.lab.host.creatures.mind;
  const to = { x: mind.goalX[b.prey]!, z: mind.goalZ[b.prey]! }, d0 = Math.hypot(to.x - ents.x[b.prey]!, to.z - ents.z[b.prey]!);
  expect(Math.hypot(to.x - s.intent!.moves!.to!.x, to.z - s.intent!.moves!.to!.z)).toBeLessThan(20);
  mind.stay(b.mover, 1 << 20);
  play(b, { point: "nav.ring", policy: "off", stop: (tick) => tick >= 90 });
  // Three seconds at a dodo's run, give or take its start.
  expect(d0 - Math.hypot(to.x - ents.x[b.prey]!, to.z - ents.z[b.prey]!)).toBeGreaterThan(2.5);
  b.lab.host.shutdown();
});

test("a fleeing prey opens distance from a hunter that stands still", () => {
  const b = build(draw("chaseFlee", 4)), ents = b.lab.world.ents, mind = b.lab.host.creatures.mind;
  mind.stay(b.mover, 1 << 20);
  const apart = () => Math.hypot(ents.x[b.prey]! - ents.x[b.mover]!, ents.z[b.prey]! - ents.z[b.mover]!), d0 = apart();
  play(b, { point: "nav.ring", policy: "off", stop: (tick) => tick >= 150 });
  // A trike's run for five seconds, less its start.
  expect(apart() - d0).toBeGreaterThan(15);
  b.lab.host.shutdown();
});

test("a prey killed outright counts as bitten though no health is left to read", () => {
  const b = build(draw("chaseLine", 1)), w = b.lab, mind = w.host.creatures.mind;
  mind.stay(b.mover, 1 << 20);
  expect(progress(b).arrived).toBe(false);
  w.host.survival.hurt(w.host.records.byPid.get(w.world.ents.pid[b.prey]!)!, 1e6, 0);
  for (let i = 0; i < 3; i++) w.tick();
  expect([healthShare(b, b.prey), progress(b).arrived]).toEqual([1, true]);
  w.host.shutdown();
});

test("an audited chase plays past the first bite and counts the bites landed", () => {
  // A raptor runs down a trike that has spent its stamina, and the trike turns on it.
  const seen = see(draw("chaseFlee", 4));
  expect(seen.chase).toMatchObject({ how: "flee", layout: "open", prey: "core:trike", pace: "run" });
  for (const p of ["off", "rule"] as const) {
    expect(bitInHunt(seen, p)).toBe(true);
    expect(seen[p].bites!).toBeGreaterThanOrEqual(1);
    expect(seen[p].unbitten).toBe(-1);
  }
  expect(chaseText([seen])[0]).toContain("chaseFlee open: 1 played");
});
