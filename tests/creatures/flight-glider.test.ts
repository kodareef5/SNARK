// A civilian carrying a frond glider, flown by the server's flight row (server/flight.ts) with the glider's craft
// (shared/flight/glider.ts): the keys it presses, a glide held, a soft landing, coming down before its stamina is spent,
// and the admin's cheat that sets one up (server/commands/flight-glider.ts).

import { heapStats } from "bun:jsc";
import { expect, test } from "bun:test";
import { TICK_DT, TICK_RATE } from "../../shared/coords.ts";
import { Course, GATE_LAND } from "../../shared/flight/course.ts";
import { Budget, Crowd, Pilot } from "../../shared/flight/pilot.ts";
import { GliderCraft, SEEK, shortOf } from "../../shared/flight/glider.ts";
import { BOLD, EVEN, TIMID, type Traits } from "../../shared/flight/traits.ts";
import { gliderEnvelope } from "../../shared/flight/glider-measure.ts";
import { BTN_CROUCH, BTN_JUMP, Body, GLIDE_SINK, GLIDE_SPEED, GLIDE_STEER, GLIDE_TURN, STAMINA_UNITS, stepBody, type MoveParams } from "../../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { lab, type Lab } from "../../tools/decide/world.ts";
import { gliderUp } from "../../tools/flight/glider-lab.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const MIDDLE = 256;

/** A flat world of 8 chunks with a glider-carrying civilian `y` metres up, flown by the glider's craft toward a landing. */
function aloft(y: number, landAt: number, stamina = 100): { l: Lab; e: number; health: () => number } {
  const l = lab(flatMap(8), 1);
  const e = gliderUp(l.host, MIDDLE, y, 40, 0, stamina);
  const f = l.host.flight.fly(e, "glider")!;
  f.course.add(GATE_LAND, MIDDLE, 0, 40 + landAt, 0, 1, 2, 2, 3);
  const rec = l.host.records.byPid.get(l.world.ents.pid[e]!)!;
  return { l, e, health: () => l.host.survival.value(rec, V_HEALTH) };
}

test("the step's trim is the ratio the craft plans by", () => {
  const l = lab(flatMap(4), 1), p = l.world.reg.move[l.world.reg.index.get("core:civilian")!]!;
  const b = new Body();
  b.x = 128;
  b.z = 10;
  b.y = 400;
  b.grounded = false;
  b.glideGear = 1;
  stepBody(l.world, b, 0, 127, 0, 0, BTN_CROUCH, p, TICK_DT);
  for (let t = 0; t < 4 * TICK_RATE; t++) stepBody(l.world, b, 0, 127, 0, 0, 0, p, TICK_DT);
  l.host.shutdown();
  expect([Math.hypot(b.vx, b.vz), -b.vy]).toEqual([expect.closeTo(GLIDE_SPEED, 3), expect.closeTo(GLIDE_SINK, 3)]);
  expect(Math.hypot(b.vx, b.vz) / -b.vy).toBeCloseTo(gliderEnvelope(p).ratio, 2);
});

test("the glider craft is one the server flies by name", () => {
  const l = lab(flatMap(4), 1);
  const e = gliderUp(l.host, 128, 20, 128, 0, 100);
  const f = l.host.flight.fly(e, "glider");
  l.host.shutdown();
  expect(f?.craft).toBeInstanceOf(GliderCraft);
});

test("the reflex opens the glider in the air with a press and holds a glide", () => {
  const { l, e } = aloft(60, 230);
  const ents = l.world.ents, f = l.host.flight.get(e)!;
  let crouchTicks = 0, jumps = 0;
  l.tick();
  expect(ents.glide[e]).toBe(1);
  for (let t = 0; t < 4 * TICK_RATE; t++) {
    l.tick();
    if ((f.buttons & BTN_CROUCH) !== 0) crouchTicks++;
    if ((f.buttons & BTN_JUMP) !== 0) jumps++;
  }
  const speed = Math.hypot(ents.vx[e]!, ents.vz[e]!), vy = ents.vy[e]!;
  l.host.shutdown();
  // Open since its first tick: no press after the one that opened it, and never jump, which folds it.
  expect([ents.glide[e], crouchTicks, jumps]).toEqual([1, 0, 0]);
  expect([speed, -vy]).toEqual([expect.closeTo(GLIDE_SPEED, 1), expect.closeTo(GLIDE_SINK, 1)]);
});

test("it lands softly on a spot near its reach and hurts nothing", () => {
  // 30 m up reaches about 128 m; the spot is at 100.
  const { l, e, health } = aloft(30, 100);
  const ents = l.world.ents, f = l.host.flight.get(e)!;
  const before = health();
  let vy = 0, touchdown = -1;
  for (let t = 0; t < 30 * TICK_RATE && !f.pilot.done; t++) {
    l.tick();
    if (touchdown < 0 && (ents.flags[e]! & F_GROUNDED) !== 0) touchdown = -vy;
    vy = ents.vy[e]!;
  }
  const out = { done: f.pilot.done, hits: f.pilot.counts.hits, lost: before - health(), miss: Math.hypot(ents.x[e]! - MIDDLE, ents.z[e]! - 140) };
  l.host.shutdown();
  expect([out.done, out.hits, out.lost]).toEqual([true, 0, 0]);
  expect(touchdown).toBeGreaterThan(0);
  expect(touchdown).toBeLessThan(4);
  expect(out.miss).toBeLessThan(3);
});

test("short of stamina high up, it comes down alive before the glider folds", () => {
  // 120 m up on 40 points: a glide down at trim would cost 87.
  const { l, e, health } = aloft(120, 600, 40);
  const ents = l.world.ents, f = l.host.flight.get(e)!;
  const before = health();
  let t = 0;
  for (; t < 90 * TICK_RATE && (ents.flags[e]! & F_GROUNDED) === 0; t++) l.tick();
  const out = { alive: (ents.flags[e]! & F_ALIVE) !== 0, down: (ents.flags[e]! & F_GROUNDED) !== 0, rests: f.pilot.counts.rests, hits: f.pilot.counts.hits, lost: before - health(), left: ents.stamina[e]! / STAMINA_UNITS };
  l.host.shutdown();
  expect(out).toEqual({ alive: true, down: true, rests: 1, hits: 0, lost: 0, left: expect.any(Number) });
  expect(out.left).toBeGreaterThan(0);
});

test("the plain glide alone spends its stamina high up and falls", () => {
  const { l, e, health } = aloft(120, 600, 40);
  const ents = l.world.ents, f = l.host.flight.get(e)!;
  f.pilot.only = SEEK;
  const before = health();
  for (let t = 0; t < 90 * TICK_RATE && (ents.flags[e]! & F_GROUNDED) === 0 && (ents.flags[e]! & F_ALIVE) !== 0; t++) l.tick();
  const lost = (ents.flags[e]! & F_ALIVE) === 0 ? before : before - health();
  l.host.shutdown();
  expect(lost).toBeGreaterThan(50);
});

test("the glider cheat sets one up beside the admin and lands it where they look", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  const s = h.join("ada");
  h.run(500);
  h.say(s, "enablecheats");
  h.say(s, "tp 256 244");
  h.run(300);
  const pilot = h.pilots[0]!;
  // South and down at the ground some 30 m off.
  pilot.yaw = Math.PI;
  pilot.pitch = -Math.atan2(1.6, 30);
  h.run(300);
  const said = h.say(s, "glider 25");
  const list = h.host.flight.report().list;
  expect([said[0]?.startsWith("a glider 25 m up beside you"), list.length]).toEqual([true, 1]);
  const e = list[0]!.e, f = h.host.flight.get(e)!, ents = h.world.ents;
  const rec = h.host.records.byPid.get(ents.pid[e]!)!;
  const before = h.host.survival.value(rec, V_HEALTH);
  for (let t = 0; t < 300 && !f.pilot.done; t++) h.run(100);
  const miss = Math.hypot(ents.x[e]! - f.course.gx[0]!, ents.z[e]! - f.course.gz[0]!);
  expect([f.pilot.done, f.pilot.counts.hits, before - h.host.survival.value(rec, V_HEALTH)]).toEqual([true, 0, 0]);
  expect(miss).toBeLessThan(2);
});

test("its envelope is measured from the moves it flies, not written in", () => {
  const p = coreRegistry().move[coreRegistry().index.get("core:civilian")!]!;
  const plain = gliderEnvelope(p), heavy = gliderEnvelope({ ...p, gravity: 2 * p.gravity });
  expect([plain.trimSpeed, plain.trimSink]).toEqual([expect.closeTo(GLIDE_SPEED, 3), expect.closeTo(GLIDE_SINK, 3)]);
  // A fold falls faster under more gravity, so each drop loses less before it opens again.
  expect(heavy.dropMetres).toBeLessThan(plain.dropMetres);
  expect(new GliderCraft({ ...p, gravity: 2 * p.gravity }).env).toEqual(heavy);
});

test("the server tells the pilot its safe landing, by its rules", () => {
  const { l, e } = aloft(30, 100);
  l.host.rules.assign("MaxFallSpeedMultiplier", "0.5", "console");
  l.tick();
  const f = l.host.flight.get(e)!, safe = l.host.survival.safeLanding(l.world.ents.kind[e]!);
  l.host.shutdown();
  expect(f.pilot.now.safeLanding).toBe(safe);
  expect(safe).toBeCloseTo(8, 6);
});

test("under twice the gravity, short of stamina, it still comes down alive", () => {
  const reg = coreRegistry(), kind = reg.index.get("core:civilian")!, p = reg.move[kind]!;
  const moves = reg.move as (MoveParams | null)[];
  moves[kind] = { ...p, gravity: 2 * p.gravity };
  try {
    const { l, e, health } = aloft(120, 600, 40);
    const ents = l.world.ents, before = health();
    for (let t = 0; t < 90 * TICK_RATE && (ents.flags[e]! & F_GROUNDED) === 0; t++) l.tick();
    const out = { alive: (ents.flags[e]! & F_ALIVE) !== 0, down: (ents.flags[e]! & F_GROUNDED) !== 0, lost: before - health() };
    l.host.shutdown();
    expect(out).toEqual({ alive: true, down: true, lost: 0 });
  } finally {
    moves[kind] = p;
  }
});

test("a bold pilot counts on more of its glide than a timid one", () => {
  const p = coreRegistry().move[coreRegistry().index.get("core:civilian")!]!;
  const c = new GliderCraft(p), g = c.state();
  g.kind = GATE_LAND;
  g.tz = 100;
  g.body.y = 20;
  g.body.vz = GLIDE_SPEED;
  const short = (t: Traits): number => {
    g.traits = t;
    return shortOf(g, c);
  };
  expect(short(BOLD)).toBeLessThan(short(EVEN));
  expect(short(EVEN)).toBeLessThan(short(TIMID));
});

test("under way its view turns no faster than the step swings its flight", () => {
  // A landing off to its right: it turns a quarter round under way.
  const l = lab(flatMap(8), 1);
  const e = gliderUp(l.host, MIDDLE, 60, 40, 0, 100);
  const f = l.host.flight.fly(e, "glider")!;
  f.course.add(GATE_LAND, MIDDLE - 200, 0, 140, 0, 1, 2, 2, 3);
  const ents = l.world.ents, most = 1.5 * GLIDE_TURN * TICK_DT * (65536 / (2 * Math.PI)) + 1;
  let last = ents.yaw[e]!, fastest = 0, opened = false;
  for (let t = 0; t < 6 * TICK_RATE; t++) {
    l.tick();
    const turn = Math.abs((((ents.yaw[e]! - last + 32768) & 0xffff) - 32768));
    last = ents.yaw[e]!;
    if (Math.hypot(ents.vx[e]!, ents.vz[e]!) > GLIDE_STEER) opened = true;
    if (opened) fastest = Math.max(fastest, turn);
  }
  const heading = Math.atan2(ents.vx[e]!, ents.vz[e]!), way = Math.atan2(MIDDLE - 200 - ents.x[e]!, 140 - ents.z[e]!);
  l.host.shutdown();
  expect(fastest).toBeLessThanOrEqual(most);
  expect(Math.abs(heading - way)).toBeLessThan(0.1);
});

test("a glider's look allocates nothing", () => {
  const w = flatWorld(4), p = w.reg.move[w.kind("core:civilian")]!;
  const craft = new GliderCraft(p), course = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel);
  course.add(GATE_LAND, 128, w.hf.heightAt(128, 200), 200, 0, 1, 2, 2, 3);
  const pilot = new Pilot(craft, course, p.radius, p.height), crowd = new Crowd(), budget = new Budget();
  pilot.prices = { ...pilot.prices, ...craft.looks };
  const b = pilot.now.body;
  const reset = (): void => {
    b.x = 128;
    b.z = 60;
    b.y = w.hf.heightAt(128, 60) + 30;
    b.vx = b.vy = b.vz = 0;
    b.grounded = false;
    b.glideGear = 1;
    b.glide = 0;
    b.staminaMax = 100;
    b.stamina = 100 * STAMINA_UNITS;
    course.version++;
  };
  let t = 0;
  const run = (ticks: number): void => {
    for (let i = 0; i < ticks; i++, t++) {
      if (pilot.done || b.grounded || t % 400 === 0) reset();
      const vy0 = b.vy, g0 = b.grounded, k = pilot.tick(w, t, crowd, budget);
      stepBody(w, b, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT);
      craft.after(pilot.now, k.buttons, vy0, g0);
    }
  };
  run(600);
  Bun.gc(true);
  const before = heapStats().heapSize, looks = pilot.counts.decisions;
  run(1200);
  const grew = heapStats().heapSize - before;
  expect(pilot.counts.decisions - looks).toBeGreaterThan(100);
  // A few kilobytes of the engine's own; a look that allocated would leave tens of kilobytes a look.
  expect(grew).toBeLessThan(64 * 1024);
});
