// Tame flyers on a course (server/courses.ts) flown by the server's pilot (server/flight.ts, shared/flight/creature.ts):
// to a pin and by the go-there whistle, down at the point; let go by a rider, by an order that replaces the course and by
// a hunt; a wild flyer never; the cheat; and the craft's own reflex and envelope.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { orderMove } from "../../client/core/courses.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { ORDERED } from "../../server/courses.ts";
import type { EntityRecord } from "../../server/records.ts";
import { Ref } from "../../shared/flight/craft.ts";
import { Course, GATE_LAND, GATE_PASS } from "../../shared/flight/course.ts";
import { Budget, Crowd, Pilot } from "../../shared/flight/pilot.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { BodyKeys } from "../../shared/flight/body.ts";
import { CENTRE, CreatureCraft, CreatureState, SEEK } from "../../shared/flight/creature.ts";
import { creatureEnvelope } from "../../shared/flight/creature-measure.ts";
import { CMD_ORDER, ORDER_ALL, ORDER_STAY, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_BRAKE, BTN_JUMP, BTN_SPRINT, MODE_FLYER, MODE_WALK, stepBody } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { COURSE_ONCE, course } from "../../shared/world/course.ts";
import type { Harness } from "../fixtures/net.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";
import { camp, pond, restart } from "../kit/kit.ts";

const reg = coreRegistry();
const PTERA = reg.index.get("core:pteranodon")!;

function tameAt(h: Harness, owner: EntityRecord, x: number, z: number): { e: number; rec: EntityRecord } {
  const e = h.host.spawnCreature("core:pteranodon", x, z, 1);
  expect(e).toBeGreaterThanOrEqual(0);
  const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
  expect(h.host.taming.give(rec, owner, 0.9, "forced")).toBe(true);
  return { e, rec };
}

function pin(h: Harness, rec: EntityRecord, x: number, z: number, radius = 2) {
  const p = h.host.pins.place(rec.team, rec.pid, x, z, 0, true, "");
  p.radius = radius;
  return p;
}

const order = (s: ClientSession, which: number, what: number): number => s.command(CMD_ORDER, (w) => (w.u32(which >>> 0), w.u8(what)));
const flat = (h: Harness, e: number, x: number, z: number): number => Math.hypot(h.world.ents.x[e]! - x, h.world.ents.z[e]! - z);

test("a tame pteranodon ordered to a pin is flown there by the pilot and comes down at it", () => {
  const { h, ada, me, at } = camp({ god: true });
  const t = tameAt(h, me, at.x + 3, at.z);
  const p = pin(h, me, at.x + 3, at.z + 60);
  orderMove(ada, t.e, p.id);
  let flew = false, listed = false;
  h.run(12000, () => {
    flew ||= h.world.ents.mode[t.e] === MODE_FLYER && h.host.flight.get(t.e) !== undefined;
    listed ||= h.host.flight.report().list.some((f) => f.e === t.e && f.craft === "creature");
  });
  expect([flew, listed]).toEqual([true, true]);
  expect(flat(h, t.e, p.x, p.z)).toBeLessThan(2);
  expect([h.world.ents.mode[t.e], (h.world.ents.flags[t.e]! & F_GROUNDED) !== 0]).toEqual([MODE_WALK, true]);
  // The course is over and the pilot has let it go: it stays where it came down.
  expect([h.host.courses.has(t.e), h.host.flight.get(t.e)]).toEqual([false, undefined]);
  h.run(3000);
  expect(flat(h, t.e, p.x, p.z)).toBeLessThan(2);
  h.host.shutdown();
});

test("the go-there whistle flies every tame flyer in range to where its owner looks", () => {
  const { h, ada, me, at } = camp({ god: true });
  const a = tameAt(h, me, at.x + 4, at.z), b = tameAt(h, me, at.x - 4, at.z);
  const pilot = h.pilots[h.sessions.indexOf(ada)]!;
  pilot.yaw = 0;
  pilot.pitch = -Math.atan2(1.6, 30);
  h.run(500);
  orderMove(ada, ORDER_ALL, 0);
  h.run(300);
  const o = a.rec.part(ORDERED)!;
  expect(o.what).not.toBe(0);
  h.run(12000);
  for (const t of [a, b]) expect(flat(h, t.e, o.x, o.z)).toBeLessThan(2.5);
  h.host.shutdown();
});

test("got on by its rider, a flyer on a course is the rider's: the pilot lets go and the leg waits", () => {
  const { h, ada, me, at } = camp({ god: true });
  const t = tameAt(h, me, at.x + 2, at.z + 3);
  t.rec.saddle = reg.index.get("core:saddle_pteranodon")!;
  h.host.refreshBody(t.rec);
  const p = pin(h, me, at.x, at.z + 80);
  orderMove(ada, t.e, p.id);
  h.run(100);
  expect(h.host.flight.get(t.e)).toBeDefined();
  expect(h.host.riding.mount(h.client(ada)!, t.e)).toBe(RESULT_OK);
  h.run(2000);
  expect([h.host.flight.get(t.e), h.host.courses.has(t.e), h.world.ents.driven[t.e] !== 0]).toEqual([undefined, true, true]);
  expect(flat(h, t.e, p.x, p.z)).toBeGreaterThan(60);
  h.host.shutdown();
});

test("a stay order mid-flight ends the course and lets the pilot go", () => {
  const { h, ada, me, at } = camp({ god: true });
  const t = tameAt(h, me, at.x + 3, at.z);
  orderMove(ada, t.e, pin(h, me, at.x + 3, at.z + 120).id);
  h.run(2500);
  expect([h.host.flight.get(t.e) !== undefined, h.world.ents.mode[t.e]]).toEqual([true, MODE_FLYER]);
  order(ada, t.e, ORDER_STAY);
  h.run(200);
  expect([h.host.flight.get(t.e), h.host.courses.has(t.e)]).toEqual([undefined, false]);
  h.host.shutdown();
});

test("a wild flyer is refused a course, and nothing flies it", () => {
  const { h, at } = camp({ god: true });
  const e = h.host.spawnCreature("core:pteranodon", at.x + 3, at.z, 1);
  expect(h.host.courses.refuse(e)).toContain("wild");
  expect(h.host.courses.give(e, course([{ x: at.x, z: at.z + 30, radius: 2, kind: 0, priority: 0, pull: 0 }], COURSE_ONCE), {})).not.toBe("");
  h.run(1000);
  expect([h.host.flight.count, h.host.courses.has(e)]).toEqual([0, false]);
  h.host.shutdown();
});

test("flyto tames a pteranodon to the admin beside her and sends it where she looks", () => {
  const { h, ada, at } = camp({ god: true });
  const pilot = h.pilots[h.sessions.indexOf(ada)]!;
  pilot.yaw = 0;
  // 36 m off, so that where it lands, past the point, is within the whistle's 40 m.
  pilot.pitch = -Math.atan2(1.6, 36);
  h.run(500);
  const said = h.say(ada, "flyto")[0] ?? "";
  expect(said).toContain("1 flyer sent");
  const e = [...h.host.creatures.mind.owned].find((o) => h.world.ents.kind[o] === PTERA)!;
  expect(h.host.flight.get(e)).toBeDefined();
  h.run(10000);
  expect(h.world.ents.z[e]! - at.z).toBeGreaterThan(25);
  expect(h.say(ada, "flyto stop")[0]).toContain("stopped");
  // Told how far, it goes that far ahead whatever she looks at.
  expect(h.say(ada, "flyto 30")[0]).toContain("1 flyer sent ahead of you, 30 m off");
  // Plain, it is flown straight at the point with no look ahead, once its way is found.
  expect(h.say(ada, "flyto 30 plain")[0]).toContain("flown straight");
  h.run(500);
  expect(h.host.flight.get(e)!.pilot.only).toBe(CENTRE);
  h.host.shutdown();
});

test("its envelope is measured from the moves it flies, not written in", () => {
  const p = reg.tamedMove[PTERA]!;
  const env = creatureEnvelope(p);
  expect([env.speed, Math.round(env.sprint * 1000) / 1000, Math.round((env.turn * 180) / Math.PI)]).toEqual([p.flySpeed, Math.round(p.flySpeed * p.flySprintMul * 1000) / 1000, 120]);
  const tuned = creatureEnvelope({ ...p, flySpeed: 9, accelFly: 20 });
  expect([tuned.speed, Math.round(tuned.accel * 1000) / 1000, tuned.descent > env.descent]).toEqual([9, 20, true]);
});

test("the reflex holds jump to fly, sprints past its flying speed and brakes to stop", () => {
  const p = reg.tamedMove[PTERA]!;
  const craft = new CreatureCraft(p);
  const s = new CreatureState(), keys = new BodyKeys(), ref = new Ref();
  s.body.mode = MODE_FLYER;
  s.body.y = 30;
  ref.vz = 15;
  craft.reflex(s, ref, { turn: 0 }, keys);
  expect([keys.buttons & (BTN_JUMP | BTN_SPRINT), keys.moveZ > 90]).toEqual([BTN_JUMP | BTN_SPRINT, true]);
  ref.vz = 3;
  craft.reflex(s, ref, { turn: 0 }, keys);
  expect([keys.buttons & (BTN_JUMP | BTN_SPRINT), keys.moveZ]).toEqual([BTN_JUMP, Math.round((3 / p.flySpeed) * 127)]);
  s.body.vz = 18;
  ref.vz = 0;
  craft.reflex(s, ref, { turn: 0 }, keys);
  expect(keys.buttons & BTN_BRAKE).toBe(BTN_BRAKE);
  expect(craft.manoeuvres[SEEK]!.name).toBe("seek");
});

/** A pilot of the creature on a flat world, flown from (128, 10, 40) through a way point to land at (150, 200). */
function piloted() {
  const w = flatWorld(4), p = w.reg.tamedMove[w.kind("core:pteranodon")]!;
  const craft = new CreatureCraft(p);
  const course = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel);
  course.add(GATE_PASS, 140, 12, 120, 0, 1, 3, 2, 0);
  course.add(GATE_LAND, 150, 0, 200, 0, 1, 2, 2, 2);
  course.faceAlong(128, 40);
  const pilot = new Pilot(craft, course, p.radius, p.height);
  pilot.prices = { ...pilot.prices, ...craft.looks };
  const reset = (): void => {
    const b = pilot.now.body;
    b.x = 128;
    b.y = 10;
    b.z = 40;
    b.vx = b.vy = b.vz = 0;
    b.mode = MODE_FLYER;
    b.grounded = false;
  };
  reset();
  const crowd = new Crowd(), budget = new Budget();
  const run = (ticks: number): void => {
    for (let t = 0; t < ticks && !pilot.done; t++) {
      budget.left = budget.full = 300;
      const b = pilot.now.body;
      const k = pilot.tick(w, t, crowd, budget);
      stepBody(w, b, 0, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT);
      pilot.struck(craft.after(pilot.now, k.buttons, 0, false));
    }
  };
  return { pilot, run, reset };
}

test("on its own the pilot flies a way point and lands at its place, nothing struck", () => {
  const { pilot, run } = piloted();
  run(600);
  expect([pilot.done, pilot.counts.gates, pilot.counts.hits, pilot.now.body.mode]).toEqual([true, 2, 0, MODE_WALK]);
});

test("a look allocates nothing", () => {
  const { pilot, run, reset } = piloted();
  // Warmed over two whole legs first, so the engine's compiling of each path is done before it is measured.
  for (let rep = 0; rep < 2; rep++) {
    reset();
    pilot.course.version++;
    run(150);
  }
  const stepped = pilot.counts.steps;
  Bun.gc(true);
  const before = heapStats().heapSize;
  for (let rep = 0; rep < 12; rep++) {
    reset();
    pilot.course.version++;
    run(150);
  }
  // Thousands of look-ahead steps: a step that allocated even 100 bytes would leave half a megabyte. The heap grows by a
  // block of about 150 kB now and then for the engine's own.
  expect(pilot.counts.steps - stepped).toBeGreaterThan(4000);
  expect(heapStats().heapSize - before).toBeLessThan(320 * 1024);
});

test("a flyer's go-there order is flown again after a restart", () => {
  let { h, ada, me, at } = camp({ god: true, save: true });
  try {
    const t = tameAt(h, me, at.x + 3, at.z);
    const p = h.host.pins.place(me.team, me.pid, at.x + 3, at.z + 100, 0, true, "");
    orderMove(ada, t.e, p.id);
    h.run(1500);
    expect(h.host.flight.get(t.e)).toBeDefined();
    const pid = t.rec.pid;
    h = restart(h);
    const e = h.host.records.entOf.get(pid)!;
    expect(h.host.records.byPid.get(pid)!.part(ORDERED)).toBeDefined();
    expect(h.host.courses.has(e)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("a flyer sent over water holds over it when its leg ends, not down in it", () => {
  const place = pond();
  const { h, ada, me, at } = camp({ god: true, place });
  try {
    const t = tameAt(h, me, at.x + 3, at.z);
    const water = (place as unknown as { water: { x?: number; z: number } }).water;
    const p = h.host.pins.place(me.team, me.pid, water.x ?? at.x, water.z, 0, true, "");
    p.radius = 2;
    orderMove(ada, t.e, p.id);
    let ended = false;
    for (let ms = 0; ms < 20000; ms += 250) {
      h.run(250);
      if (!h.host.courses.has(t.e)) ended = true;
    }
    expect(ended).toBe(true);
    expect(h.world.ents.mode[t.e]).toBe(MODE_FLYER);
    expect(h.world.ents.y[t.e]!).toBeGreaterThan(h.world.hf.waterAt(h.world.ents.x[t.e]!, h.world.ents.z[t.e]!));
  } finally {
    h.host.shutdown();
  }
});
