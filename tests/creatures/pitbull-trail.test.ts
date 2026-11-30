import { expect, test } from "bun:test";
import { GOAL_STAY, STANCE_PASSIVE } from "../../server/behavior.ts";
import { PitbullTrail } from "../../server/pitbull-trail.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { CUE_HURT_SHIFT } from "../../shared/anim/pose.ts";
import { CUE_DOG_SIT } from "../../shared/pitbull.ts";
import { MF_OUT, MODE_FLYER, MODE_WALK } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { ACT_NONE, ACT_SWING } from "../../shared/sim/weapon.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

function field() {
  const h = new Harness({}, 19, 60, { map: writeMap(flatMap()), clips: NO_CLIPS, rigs: [] });
  const session = h.join("Ada");
  h.run(500);
  const c = h.client(session)!, { ents } = h.world, { creatures } = h.host, mind = creatures.mind;
  const dog = h.host.spawnCreature("core:pitbull", 122, 119, 1);
  expect(dog).toBeGreaterThanOrEqual(0);
  const rec = h.host.records.byPid.get(ents.pid[dog]!)!, owner = h.host.records.byPid.get(c.pid)!;
  rec.grown = rec.span = 0;
  ents.setYoung(dog, 0, 0);
  rec.team = owner.team;
  rec.follow = owner.pid;
  ents.setTeam(dog, rec.team);
  creatures.claimed(dog);
  const barks: number[] = [], pins: boolean[] = [];
  const trail = new PitbullTrail(h.world, mind, {
    bark: (_dog, target) => { barks.push(target); },
    keepMoving: (e, on) => { pins.push(on); creatures.keepMoving(e, on); },
  });
  const run = (ticks: number, stay = false, travel = false): void => {
    for (let i = 0; i < ticks; i++) {
      trail.step(dog, c.ent, stay, travel);
      h.server.tick();
    }
  };
  return { h, dog, c, ents, mind, trail, run, pins, barks };
}

test("a dog heels off the owner's walking line and waits through mounted travel", () => {
  const { h, dog, c, ents, mind, trail, run, pins } = field();
  try {
    run(90);
    expect(Math.abs(ents.x[dog]! - ents.x[c.ent]!)).toBeGreaterThan(1);
    expect(Math.hypot(ents.x[dog]! - 130.1, ents.z[dog]! - 126.5)).toBeLessThan(1.4);
    ents.setPosition(c.ent, 161, 0, 128);
    trail.step(dog, c.ent, false, true);
    expect(mind.goalPace[dog]).toBe(GOAL_STAY);
    expect(pins).toEqual([]);
    trail.recall(dog);
    run(1);
    expect(pins).toEqual([true]);
    run(1, true);
    expect(pins).toEqual([true, false]);
    expect(ents.cue[dog]! & CUE_DOG_SIT).toBe(CUE_DOG_SIT);
    trail.recall(dog);
    expect(ents.cue[dog]! & CUE_DOG_SIT).toBe(0);
    expect(mind.goalPace[dog]).toBe(GOAL_STAY);
  } finally { h.host.shutdown(); }
});

test("a dog picks the other flank when fire covers its usual place", () => {
  const { h, dog, c, mind, trail } = field();
  try {
    const fire = h.world.structs.add(h.reg.index.get("core:campfire")!, 131.1, .18, 126.5, 0, 0, 100);
    expect(trail.walkTo(dog, 130.1, 126.5)).toBe(true);
    h.world.structs.swap(fire, h.reg.index.get("core:campfire_lit")!);
    trail.step(dog, c.ent);
    expect(mind.goalX[dog]).toBeCloseTo(125.9);
    expect(trail.walkTo(dog, 130.1, 126.5)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("a warning points to a visible hunter and never orders the dog to bite", () => {
  const { h, dog, c, ents, mind, trail, barks } = field();
  try {
    const rex = h.host.spawnCreature("core:rex", 122, 129, 1);
    mind.attack(rex, c.ent);
    const wall = h.world.structs.add(h.reg.index.get("core:wall")!, 122, 1.5, 124, 0, 0, 100);
    trail.step(dog, c.ent, true);
    expect(barks).toEqual([]);
    h.world.structs.remove(wall);
    h.world.tick += 12;
    trail.step(dog, c.ent, true);
    h.world.tick += 30;
    trail.step(dog, c.ent, true);
    expect(barks).toEqual([rex]);
    expect(mind.look[dog]).toBe(0);
    expect(mind.targetOf(dog)).toBe(-1);
    expect(mind.stance[dog]).toBe(STANCE_PASSIVE);
    expect(ents.x[dog]).toBe(122);
  } finally { h.host.shutdown(); }
});

test("recall and an unconscious target both cancel a dog's pending bite", () => {
  const { h, dog, c, ents, mind, trail } = field();
  try {
    const target = h.host.spawnCreature("core:dodo", 123, 121, 1);
    expect(trail.attack(dog, c.ent, c.ent)).toBe(false);
    expect(trail.attack(dog, c.ent, target)).toBe(true);
    expect(mind.targetOf(dog)).toBe(target);
    ents.act[dog] = ACT_SWING;
    trail.recall(dog);
    expect([mind.targetOf(dog), ents.act[dog]]).toEqual([-1, ACT_NONE]);
    expect(trail.attack(dog, c.ent, target)).toBe(true);
    ents.mflags[target] = MF_OUT;
    trail.step(dog, c.ent);
    expect(mind.targetOf(dog)).toBe(-1);
    ents.mflags[target] = 0;
    ents.setTeam(target, ents.team[dog]!);
    expect(trail.attack(dog, c.ent, target)).toBe(false);
    ents.setTeam(target, 0);
    ents.setYoung(dog, 600, h.world.tick + 590);
    expect(trail.attack(dog, c.ent, target)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("a dog warns of a flying hunter and only engages it on the ground", () => {
  const { h, dog, c, ents, mind, trail, barks } = field();
  try {
    const flyer = h.host.spawnCreature("core:pteranodon", 123, 121, 1);
    mind.attack(flyer, c.ent);
    ents.mode[flyer] = MODE_FLYER;
    ents.flags[flyer]! &= ~F_GROUNDED;
    trail.guard(dog, c.ent);
    expect(barks).toEqual([flyer]);
    expect(trail.attack(dog, c.ent, flyer)).toBe(false);
    ents.mode[flyer] = MODE_WALK;
    ents.flags[flyer]! |= F_GROUNDED;
    expect(trail.attack(dog, c.ent, flyer)).toBe(true);
    ents.flags[flyer]! &= ~F_GROUNDED;
    trail.step(dog, c.ent);
    expect(mind.targetOf(dog)).toBe(-1);
  } finally { h.host.shutdown(); }
});

test("a dog circles a large threat and breaks off when badly hurt", () => {
  const { h, dog, c, mind, trail, ents, barks } = field();
  try {
    const rex = h.host.spawnCreature("core:rex", 122, 126, 1);
    expect(trail.attack(dog, c.ent, rex)).toBe(true);
    trail.step(dog, c.ent);
    expect(mind.targetOf(dog)).toBe(-1);
    expect(mind.targetOf(rex)).toBe(dog);
    expect(barks).toEqual([rex]);
    expect(Math.abs(mind.goalX[dog]! - ents.x[rex]!)).toBeGreaterThan(1.5);
    ents.cue[dog] = 2 << CUE_HURT_SHIFT;
    trail.step(dog, c.ent);
    expect(mind.goalZ[dog]).toBeCloseTo(126.5);
    expect(trail.attack(dog, c.ent, rex)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("the dog bites a small wild dinosaur through the normal combat step", () => {
  const { h, dog, c, mind, trail, ents, run } = field();
  try {
    const target = h.host.spawnCreature("core:dodo", 125, 122, 1);
    mind.stay(target, h.world.tick + 300);
    const pid = ents.pid[target]!;
    expect(trail.attack(dog, c.ent, target)).toBe(true);
    run(50);
    expect(h.host.combat.last.victim).toBe(pid);
  } finally { h.host.shutdown(); }
});

test("a returning dog walks around a lit fire between it and the survivor", () => {
  const { h, dog, c, trail, ents, mind } = field();
  try {
    ents.setPosition(dog, 130, 0, 105);
    ents.yaw[dog] = mind.look[dog] = 0;
    h.world.structs.add(h.reg.index.get("core:campfire_lit")!, 130, .18, 115, 0, 0, 100);
    let closest = 100;
    for (let i = 0; i < 180; i++) {
      trail.step(dog, c.ent);
      h.server.tick();
      closest = Math.min(closest, Math.hypot(ents.x[dog]! - 130, ents.z[dog]! - 115));
      if (ents.z[dog]! > 125) break;
    }
    expect(closest).toBeGreaterThan(1.15);
    expect(ents.z[dog]!).toBeGreaterThan(125);
  } finally { h.host.shutdown(); }
});
