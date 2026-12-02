// The flight lab (tools/flight): its scenes come out the same from a seed, a scene plays the same twice, and the audit
// counts what a change gained and lost scene by scene.
import { expect, test } from "bun:test";
import { versus } from "../../tools/flight/audit.ts";
import { play } from "../../tools/flight/lab.ts";
import type { Played } from "../../tools/flight/played.ts";
import { FAMILIES, scene } from "../../tools/flight/scenes.ts";
import { LAB_SHEET, S_COAST, S_DONE, S_GROUNDED } from "../../tools/flight/sheet.ts";
import { playSpot } from "../../tools/flight/spot.ts";
import { playCity } from "../../tools/flight/city.ts";
import { GATE_NEAR } from "../../shared/flight/course.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { rowOf } from "../../server/settings/catalog.ts";
import { type Frame, legsOf, Watcher } from "../../tools/flight/watch.ts";
import { ContactSplit, type StepFacts } from "../../tools/flight/contacts.ts";
import { labRows, versusSeeds } from "../../tools/flight/exam.ts";

test("every family draws the same scene twice from a seed, and others from others", () => {
  for (const f of FAMILIES) {
    expect(JSON.stringify(scene(f, 3))).toBe(JSON.stringify(scene(f, 3)));
    expect(JSON.stringify(scene(f, 3))).not.toBe(JSON.stringify(scene(f, 4)));
  }
});

test("a slalom plays the same twice, through every gate with nothing struck", () => {
  const a = play(scene("slalom", 2), "pilot"), b = play(scene("slalom", 2), "pilot");
  expect(b).toEqual(a);
  expect([a.arrived, a.gates, a.of, a.contacts, a.faults]).toEqual([true, a.of, a.of, 0, []]);
});

test("a sheet keeps ten samples a second and every gate, and changes nothing played", () => {
  const plain = play(scene("slalom", 2), "pilot");
  LAB_SHEET.on = true;
  let kept: Played;
  try {
    kept = play(scene("slalom", 2), "pilot");
  } finally {
    LAB_SHEET.on = false;
  }
  expect(kept).toEqual(plain);
  const sheet = LAB_SHEET.last!, path = sheet.bodies[0]!.path;
  expect(sheet.bodies.length).toBe(1);
  expect(Math.abs(path.length - plain.seconds * 10)).toBeLessThanOrEqual(1);
  expect(path[0]!.length).toBe(17 + sheet.keys.length);
  expect(sheet.events.filter((e) => e.what === "gate").length).toBe(plain.of);
  expect(sheet.built.length).toBe(sheet.cols * sheet.rows);
});

test("a veer moves its gate once, and the plans made before and after are drawn", () => {
  const sc = scene("veer", 3);
  LAB_SHEET.on = true;
  let p: Played;
  try {
    p = play(sc, "pilot");
  } finally {
    LAB_SHEET.on = false;
  }
  const sheet = LAB_SHEET.last!;
  expect(p.arrived).toBe(true);
  expect(p.moved!.at).toBeCloseTo(sc.move!.at, 0);
  // The plan for the gate where it was is dropped; the one made after the move is set against the seconds flown.
  expect(sheet.plans!.length).toBe(2);
  expect(p.legs!.length).toBe(1);
  expect(p.legs![0]![1]).toBeGreaterThan(0);
  expect(sheet.gates.length).toBe(2);
});

test("a scene's watch counts are what its sheet's samples show", () => {
  LAB_SHEET.on = true;
  let p: Played;
  try {
    p = play(scene("spent", 3), "pilot");
  } finally {
    LAB_SHEET.on = false;
  }
  const sheet = LAB_SHEET.last!, path = sheet.bodies[0]!.path, w = p.watch!;
  // Columns of a sample (tools/flight/sheet.ts SheetBody): speed 4, mode 11, flags 12, rate 14.
  const tenths = (keep: (q: number[]) => boolean) => path.filter(keep).length / 10;
  const togo = (q: number[]) => (q[12]! & (S_DONE | S_GROUNDED)) === 0;
  expect(Math.abs(w.coast! - tenths((q) => (q[12]! & S_COAST) !== 0 && (q[12]! & S_DONE) === 0))).toBeLessThan(0.3);
  expect(Math.abs(w.air - tenths(togo))).toBeLessThan(0.3);
  expect(Math.abs(w.modes!.hover! - tenths((q) => togo(q) && sheet.modes[q[11]!] === "hover"))).toBeLessThan(0.4);
  expect(Math.abs(w.still - tenths((q) => togo(q) && q[4]! < 0.5))).toBeLessThan(0.3);
  expect(w.turnMost).toBeGreaterThanOrEqual(Math.max(...path.filter((q) => q[0]! > 0.5).map((q) => Math.abs(q[14]!))) - 1);
  const lands = sheet.events.filter((e) => e.what === "land");
  expect(w.lands.map((l) => [l[0], l[1]])).toEqual(lands.map((e) => [Math.round(e.t * 10) / 10, e.down!]));
  expect(lands.length).toBeGreaterThan(0);
});

test("a spot scene of each kind swaps its course at its seeded tick and plays the same twice", () => {
  const reaction = Number(rowOf("FlightReactionTicks")!.def);
  for (const seed of [55, 28]) {
    const s = scene("spot", seed), a = playSpot(s, "pilot");
    expect(playSpot(scene("spot", seed), "pilot")).toEqual(a);
    const w = a.watch!.swap!;
    expect([w.kind, a.faults]).toEqual([s.spot!.kind, []]);
    expect(Math.round(w.at * TICK_RATE)).toBe(Math.round(s.spot!.at * TICK_RATE) + reaction);
    // How it ends is the pilot's; the scene must carry on past its swap.
    expect(["away", "caught", "hurt", "catch", "none"]).toContain(w.end);
  }
});

test("a city scene plays the same twice and changes its objective at its seeded tick", () => {
  const reaction = Number(rowOf("FlightReactionTicks")!.def);
  for (const seed of [5, 4]) {
    const s = scene("city", seed), c = s.city!, a = playCity(s, "pilot");
    if (seed === 5) expect(playCity(scene("city", seed), "pilot")).toEqual(a);
    expect([a.faults, a.watch!.swap!.kind, c.change.kind]).toEqual([[], seed === 5 ? "move" : "quarry", seed === 5 ? "move" : "quarry"]);
    // The change comes its seeded delay after the route's middle is passed, or at the latest if it never is.
    const [passed, changed] = a.middle!, latest = Math.round(c.latest * TICK_RATE);
    expect(changed).toBe(passed >= 0 ? Math.min(passed + Math.round(c.delay * TICK_RATE), latest) : latest);
    // A moved landing is the new course at once; a dinosaur swaps the course a reaction after it comes.
    expect(Math.round(a.watch!.swap!.at * TICK_RATE)).toBe(changed + (c.change.kind === "move" ? 0 : reaction));
    expect(a.turns!.length).toBeGreaterThan(0);
    // Every contact the pilot counts is sorted into a wall or a touchdown, and every touchdown is banded.
    const sp = a.split!;
    expect(sp.counted[0] + sp.counted[1]).toBe(a.contacts);
    expect(sp.down.reduce((x, y) => x + y, 0)).toBe(sp.downTotal.reduce((x, y) => x + y, 0));
    expect(sp.down.reduce((x, y) => x + y, 0)).toBeGreaterThanOrEqual(sp.counted[1]);
  }
});

test("the split bands touchdowns by speed whoever made them, and parts walls and time on foot", () => {
  const split = new ContactSplit(100, TICK_RATE);
  const air: StepFacts = { grounded: false, grounded0: false, vy0: -2, vy: -2, land: 0, wall: 0, level0: 6, spent: 100, togo: true, counted: false };
  const step = (f: Partial<StepFacts>, n = 1) => {
    for (let i = 0; i < n; i++) split.step({ ...air, ...f });
  };
  step({}, 5);
  // Pressing a wall for three steps is one contact; a graze is none; a ceiling stopping a rise is one.
  step({ wall: 2, counted: true });
  step({ wall: 1 }, 2);
  step({ wall: 0.1 });
  step({ vy0: 3, vy: 0 });
  // Down at 3 m/s and 2 level: soft by its fall and by its whole speed; then two seconds refilling.
  step({ grounded: true, land: 3, level0: 2 });
  for (let i = 0; i < 2 * TICK_RATE; i++) step({ grounded: true, grounded0: true, spent: 99 - i });
  // Full and standing: idle; then up, and down hard at 8 m/s with 10 level (unsafe by its whole speed), counted.
  step({ grounded: true, grounded0: true, spent: 0 }, TICK_RATE);
  step({ spent: 20 }, 3);
  step({ grounded: true, land: 8, level0: 10, spent: 20, counted: true });
  step({ grounded: true, grounded0: true, spent: 20 }, 3);
  // A touchdown at 13 m/s down is unsafe, and with nowhere left to go time on foot is not counted.
  step({ spent: 30 });
  step({ grounded: true, land: 13, spent: 30, togo: false });
  step({ grounded: true, grounded0: true, spent: 29, togo: false }, 2 * TICK_RATE);
  const s = split.result();
  expect([s.walls, s.down, s.downTotal, s.downShort, s.worstDown]).toEqual([2, [1, 1, 1], [1, 0, 2], 3, 13]);
  expect([s.rests, s.counted]).toEqual([1, [1, 1, 0]]);
  // Refilling until full; idle the tick it came down, a second standing full and three ticks after the hard touchdown.
  expect([s.refuel, s.idle]).toEqual([Math.round(((2 * TICK_RATE + 1) / TICK_RATE) * 10) / 10, Math.round(((1 + TICK_RATE - 1 + 1 + 3) / TICK_RATE) * 10) / 10]);
});

test("a city encounter earns a catch or sustained clearance at the bodies", () => {
  const s = scene("spot", 28);
  s.map = { kind: "flat", chunks: 8 };
  s.pieces = [];
  s.start = { x: 180, y: 8, z: 180, yaw: 0, aloft: true };
  s.gates = [{ kind: GATE_NEAR, x: 180, y: 9, z: 180, hw: 2, hh: 2, radius: 4 }];
  const sighting = { air: false, dist: 100, bearing: 0, up: 0 };
  s.city = { parts: [], turns: [], half: 0, halfWay: 0, delay: 0.2, latest: 0.5,
    change: { ...sighting, kind: "quarry", species: "core:dodo", radius: 2 } };
  s.limit = TICK_RATE * 2;
  const quarry = playCity(s, "pilot", undefined, false);
  expect(quarry.faults).toEqual([]);
  expect(quarry.middle![0]).toBeGreaterThanOrEqual(0);
  expect(quarry.watch!.swap!.kind).toBe("quarry");
  expect(quarry.arrived).toBe(false);

  s.city.change = { ...sighting, kind: "quarry", species: "core:dodo", radius: 110 };
  s.limit = TICK_RATE;
  const reached = playCity(s, "pilot", undefined, false);
  expect(reached.watch!.swap!.end).toBe("catch");
  expect(reached.arrived).toBe(true);

  s.limit = TICK_RATE * 2;
  s.city.change = { ...sighting, kind: "threat", species: "core:rex", radius: 25 };
  const threat = playCity(s, "pilot", undefined, false);
  expect(threat.watch!.swap!.end).toBe("away");
  expect(threat.seconds - threat.watch!.swap!.at).toBeCloseTo((TICK_RATE - 1) / TICK_RATE, 1);
});

test("a dip of pace inside a leg that turns at its gate is a saw, not a swing", () => {
  // Two pass gates at a right angle: the first leg turns at its gate.
  const legs = legsOf(0, 0, [{ kind: 0, x: 0, z: 40 }, { kind: 0, x: 40, z: 40 }], 0);
  const w = new Watcher({ energy: false, coast: false, kite: false, afoot: false, top: 21 }, legs);
  const frame = (t: number, level: number): Frame => ({
    t, x: 0, y: 5, z: t * 0.2, vx: 0, vy: 0, vz: level, yaw: 0, speed: level, level, grounded: false, done: false, resting: false, mode: 0, coast: false, glide: false,
    energy: -1, stamina: 0, charge: 0, rate: 0, gate: 0, hand: 0, keys: [], ahead: 0, right: 0, far: 40,
  });
  // 20 m/s, down to 5 and back to 20 within two seconds, all before the first gate.
  for (let t = 0; t < 90; t++) w.tick(frame(t, t < 20 ? 20 : t < 40 ? 20 - (t - 20) * 0.75 : t < 60 ? 5 + (t - 40) * 0.75 : 20));
  const got = w.finish(0, 20, 0);
  expect([got.swings, got.saws]).toEqual([0, 1]);
});

/** A play of `family` `seed` that arrived or not, with `contacts`. */
const played = (family: string, seed: number, arrived: boolean, contacts = 0): Played => ({
  family, seed, mode: "pilot", gates: arrived ? 1 : 0, of: 1, arrived, seconds: arrived ? 5 : NaN, bound: 4, contacts, worst: 0, health: 0,
  reserve: 0, stamina: 0, switches: 0, turn: 0, stopped: 0, decisions: 0, steps: 0, faults: [], hash: 0,
});

test("the audit names the scenes a change gained and lost, by family", () => {
  const then = [played("slalom", 1, true), played("slalom", 2, false), played("roof", 1, true)];
  const now = [played("slalom", 1, false), played("slalom", 2, true, 2), played("roof", 1, true)];
  const lines = versus(now, then);
  expect(lines[0]).toBe("gained 1, lost 1, contacts +2, stopped +0.0 s");
  expect(lines.find((l) => l.includes("slalom"))).toContain("gained 1 (2), lost 1 (1)");
});

test("the exam compares seconds only where every pilot arrived, and names seeds gained and lost", () => {
  const route = (seed: number, arrived: boolean, passed: number, seconds = 50): Played => ({ ...played("city", seed, arrived), seconds: arrived ? seconds : NaN, route: [passed, 3], routeOf: 6 });
  const hand = [route(1, true, 3, 40), route(2, true, 3), route(3, false, 1), { ...route(4, false, 0), faults: ["no way"] }];
  const shipped = [route(1, true, 2, 60), route(2, false, 1), route(3, true, 2), route(4, true, 0)];
  const rows = labRows({ hand, shipped, candidate: shipped });
  expect([rows.hand.scenes, rows.hand.arrived, rows.hand.middle, rows.hand.gates, rows.hand.of]).toEqual([3, 2, 2, 7, 18]);
  expect([rows.hand.shared, rows.shipped.shared, rows.shipped.sharedN]).toEqual([40, 60, 1]);
  const by = (list: Played[]) => new Map(list.filter((p) => !p.faults.length).map((p) => [`city/${p.seed}`, p]));
  expect(versusSeeds(by(shipped), by(hand), (p) => p.arrived)).toEqual({ gained: ["city/3"], lost: ["city/2"] });
});
