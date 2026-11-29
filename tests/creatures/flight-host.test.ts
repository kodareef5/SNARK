// Bodies the server flies (server/flight.ts) in a real host: a suited civilian through gates by a player's keys, its
// boots taking a landing, others seen a reaction late, the admin's cheat, and nothing changed where nothing flies.
import { expect, test } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { GATE_LAND, GATE_PASS } from "../../shared/flight/course.ts";
import { SuitCraft } from "../../shared/flight/suit.ts";
import { JET_BOOTS, JET_CAPACITY, JET_FULL_SUIT } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { lab, stateHash } from "../../tools/decide/world.ts";
import { suitUp } from "../../tools/flight/lab.ts";
import { SCENES, hashes } from "../fixtures/decide-scenes.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

test("a suited civilian flown by the server passes its gates in order, unhurt", () => {
  const l = lab(flatMap(4), 1);
  try {
    const e = suitUp(l, 100, 2, 100, true, 0, JET_FULL_SUIT, 0);
    const f = l.host.flight.fly(e)!;
    f.course.add(GATE_PASS, 104, 4, 118, 0, 1, 2, 2, 0);
    f.course.add(GATE_PASS, 96, 6, 134, 0, 1, 2, 2, 0);
    f.course.add(GATE_PASS, 104, 4, 150, 0, 1, 2, 2, 0);
    f.course.faceAlong(100, 100);
    for (let t = 0; t < 12 * TICK_RATE && !f.pilot.done; t++) l.tick();
    expect([f.pilot.done, f.pilot.counts.gates, f.pilot.counts.hits]).toEqual([true, 3, 0]);
    const r = l.host.flight.report();
    expect(r.flyers).toBe(1);
    expect(r.decisions).toBeGreaterThan(3);
    expect(r.crafts.suit).toEqual({ flyers: 1, steps: f.pilot.counts.steps, decisions: f.pilot.counts.decisions, probes: f.pilot.counts.probes });
    expect(r.steps).toBeGreaterThanOrEqual(f.pilot.counts.steps);
  } finally {
    l.host.shutdown();
  }
});

/** A civilian dropped from `y` metres with `gear`, its jet spent, landing on flat ground: the share of its health lost. */
function drop(gear: number, y: number): number {
  const l = lab(flatMap(4), 2);
  try {
    const e = suitUp(l, 100, y, 100, true, 0, gear, JET_CAPACITY);
    const f = l.host.flight.fly(e)!;
    f.course.add(GATE_LAND, 100, 0, 100, 0, 1, 2, 2, 3);
    const rec = l.host.records.byPid.get(l.world.ents.pid[e]!)!;
    const before = rec.vitals!.at(V_HEALTH, l.world.tick);
    for (let t = 0; t < 4 * TICK_RATE; t++) l.tick();
    expect((l.world.ents.flags[e]! & F_GROUNDED) !== 0).toBe(true);
    return (before - rec.vitals!.at(V_HEALTH, l.world.tick)) / rec.vitals!.max[V_HEALTH]!;
  } finally {
    l.host.shutdown();
  }
}

test("boots take a hard landing unhurt, as a player's do, and a body without them is hurt", () => {
  expect(drop(JET_FULL_SUIT, 30)).toBe(0);
  expect(drop(JET_FULL_SUIT & ~JET_BOOTS, 30)).toBeGreaterThan(0);
});

test("another body comes into a flyer's sight only a reaction later", () => {
  const l = lab(flatMap(4), 3);
  try {
    const e = suitUp(l, 100, 3, 100, true, 0, JET_FULL_SUIT, 0);
    const f = l.host.flight.fly(e)!;
    f.course.add(GATE_PASS, 100, 4, 160, 0, 1, 2, 2, 0);
    const seen: number[] = [];
    const tick = f.pilot.tick.bind(f.pilot);
    f.pilot.tick = (w, t, crowd, budget) => {
      seen.push(crowd.n);
      return tick(w, t, crowd, budget);
    };
    l.tick();
    l.host.spawnCreature("core:dodo", 104, 108, 1);
    for (let t = 0; t < 10; t++) l.tick();
    const reaction = l.host.rules.num("FlightReactionTicks");
    expect(reaction).toBeGreaterThan(0);
    // The tick the dodo came is seen `reaction` ticks after it: the second tick of the run.
    expect(seen.slice(0, reaction + 1).every((n) => n === 0)).toBe(true);
    expect(seen[reaction + 1]).toBe(1);
  } finally {
    l.host.shutdown();
  }
});

test("a world where nothing flies moves as it does with the flight row taken out", () => {
  const runs = [false, true].map((detached) => {
    const s = SCENES.woodWander!(1);
    try {
      if (detached) s.w.host.flight.step = () => {};
      s.ticks = 10 * TICK_RATE;
      return [...hashes(s), stateHash(s.w.world)];
    } finally {
      s.w.host.shutdown();
    }
  });
  expect(runs[0]).toEqual(runs[1]);
});

test("the flyer cheat puts a suited flyer by the admin and sends it through its gates", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  const admin = h.join("admin");
  h.run(500);
  h.say(admin, "enablecheats");
  expect(h.say(admin, "flyer slalom 4").join(" ")).toContain("8 gates");
  h.run(8000);
  const r = h.host.flight.report();
  expect(r.flyers).toBe(1);
  expect(r.list[0]!.gates).toBe(8);
  expect(r.list[0]!.hits).toBe(0);
  expect(h.host.flight.get(r.list[0]!.e)!.pilot.counts.gates).toBeGreaterThanOrEqual(2);
  expect(h.say(admin, "flyer clear").join(" ")).toContain("took away 1 flyer");
  h.run(200);
  expect(h.host.flight.report().flyers).toBe(0);
});

test("FlightTurnRate holds the flyer's view to its rate, and FlightStepsPerTick its looks to their cap", () => {
  const l = lab(flatMap(4), 4);
  try {
    l.host.rules.assign("FlightTurnRate", "90", "console");
    l.host.rules.assign("FlightStepsPerTick", "48", "console");
    const e = suitUp(l, 100, 3, 100, true, 0, JET_FULL_SUIT, 0);
    const f = l.host.flight.fly(e)!;
    // A gate behind it: the view must come round.
    f.course.add(GATE_PASS, 100, 4, 70, 0, -1, 2, 2, 0);
    const most = Math.ceil(((90 / 360) * 65536) / TICK_RATE);
    let last = l.world.ents.yaw[e]!, turned = 0, over = 0;
    for (let t = 0; t < 3 * TICK_RATE; t++) {
      l.tick();
      const step = Math.abs((((l.world.ents.yaw[e]! - last + 32768) & 0xffff) - 32768));
      turned += step;
      if (step > most) over++;
      last = l.world.ents.yaw[e]!;
      // The first look of all has a tick to itself; after it, no tick passes the cap.
      if (t > 5) expect(l.host.flight.report().lastSteps).toBeLessThanOrEqual(48);
    }
    expect(over).toBe(0);
    expect(turned).toBeGreaterThan(most * 10);
  } finally {
    l.host.shutdown();
  }
});

test("a suit setting changed while a flyer is in the air reaches its pilot on its gate", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  const admin = h.join("admin");
  h.run(500);
  h.say(admin, "enablecheats");
  h.say(admin, "flyer slalom 4");
  h.run(2500);
  const f = h.host.flight.get(h.host.flight.report().list[0]!.e)!;
  const craft = f.craft as SuitCraft, gate = f.pilot.gate;
  expect(craft.env.boost).toBeCloseTo(22, 1);
  expect((h.world.ents.flags[f.e]! & F_GROUNDED) === 0).toBe(true);
  expect(h.host.setSetting("SuitBoostSpeed", "28")).toBe("");
  h.run(100);
  expect(f.craft).not.toBe(craft);
  expect(f.pilot.craft).toBe(f.craft);
  expect((f.craft as SuitCraft).env.boost).toBeCloseTo(28, 1);
  expect(f.course.fast).toBeCloseTo(28, 1);
  expect(f.pilot.gate).toBeGreaterThanOrEqual(gate);
  h.run(6000);
  expect(f.pilot.counts.gates).toBeGreaterThan(gate);
  expect(f.pilot.counts.hits).toBe(0);
});
