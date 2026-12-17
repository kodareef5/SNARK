import { expect, test } from "bun:test";
import { RemoteSample } from "../../client/core/session.ts";
import { GOAL_RUN, GOAL_STAY, GOAL_WALK, STANCE_PASSIVE } from "../../server/behavior.ts";
import { PitbullTrail } from "../../server/pitbull-trail.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { advanceCreature } from "../../shared/anim/creature.ts";
import { Gait } from "../../shared/anim/gait.ts";
import { AnimState, CUE_HURT_SHIFT } from "../../shared/anim/pose.ts";
import { CUE_DOG_SIT } from "../../shared/pitbull.ts";
import { BTN_SPRINT, MF_OUT, MODE_FLYER, MODE_WALK } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { ACT_NONE, ACT_SWING } from "../../shared/sim/weapon.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { striderGaits } from "../fixtures/strider.ts";

function field(motion?: ReturnType<typeof striderGaits>) {
  const clips = motion ? { clips: motion.clips, index: new Map(motion.clips.map((c, i) => [c.id, i])), hash: 0 } : NO_CLIPS;
  const h = new Harness({}, 19, 60, { map: writeMap(flatMap()), clips, rigs: motion ? [motion.rig] : [] });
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
    trail.step(dog, c.ent);
    expect(mind.goalPace[dog]).toBe(GOAL_RUN);
    run(90);
    expect(mind.goalPace[dog]).toBe(GOAL_WALK);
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

test("a dog at heel matches the survivor's pace and canters to catch up", () => {
  const { h, dog, c, ents } = field(striderGaits("core:pitbull"));
  try {
    const records = h.host.records.byPid, ada = h.sessions[0]!;
    h.host.pitbull.join(records.get(ents.pid[dog]!)!, records.get(c.pid)!);
    ents.setPosition(dog, 130.1, 0, 120);
    ents.yaw[dog] = 0;
    const view = new RemoteSample(), state = new AnimState(), gait = new Gait();
    const anim = h.world.anims[ents.kind[dog]!]!;
    const check = (steps: number, name: string): void => {
      ada.sampleRemote(view);
      const i = view.id.subarray(0, view.count).indexOf(dog);
      expect(i).toBeGreaterThanOrEqual(0);
      state.unpack(view.anim[i]!);
      expect(state.speed).toBe(steps);
      advanceCreature(anim, gait, state, view.tick, view.x[i]!, view.z[i]!, view.yaw[i]!, 1);
      const clip = anim.gaits.findIndex(g => g.clip.id === "core:pitbull/" + name);
      expect(anim.rig.w[clip]).toBeGreaterThan(.5);
    };
    h.run(600);
    check(10, "canter");
    h.run(1400);
    const phases = [[.25, 0, 2, "walk"], [.5, 0, 4, "walk_fast"], [.7, 0, 5, "trot"], [1, 0, 7, "trot"], [1, BTN_SPRINT, 12, "run"]] as const;
    for (const [forward, buttons, steps, name] of phases) {
      h.pilots[0]!.moveZ = forward;
      h.pilots[0]!.buttons = buttons;
      if (forward === 1) ents.stamina[dog] = 1;
      h.run(1000);
      expect(ents.vz[c.ent]).toBeCloseTo(4.5 * Math.round(127 * forward) / 127 * (buttons ? 1.6 : 1), 2);
      h.run(250, () => { check(steps, name); });
      expect(Math.hypot(ents.x[dog]! - ents.x[c.ent]! - 2.1, ents.z[dog]! - ents.z[c.ent]! + 1.5)).toBeLessThan(2);
    }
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

test("a pup holds its own canter until it reaches the inner heel distance", () => {
  const { h, dog, c, ents, trail, mind } = field(striderGaits("core:pitbull"));
  try {
    ents.setYoung(dog, 108000, h.world.tick + 108000);
    const pose = new AnimState();
    const pace = (distance: number): number => {
      ents.setPosition(dog, 130.1, 0, 126.5 - distance);
      ents.yaw[dog] = mind.look[dog] = 0;
      ents.vx[dog] = ents.vz[dog] = 0;
      for (let i = 0; i < 9; i++) {
        trail.step(dog, c.ent);
        h.server.tick();
      }
      pose.unpack(ents.anim[dog]!);
      return pose.speed;
    };
    expect(pace(4)).toBe(5);
    expect(pace(2.5)).toBe(5);
    expect(pace(1.4)).toBe(1);
    expect(pace(2.5)).toBe(1);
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
