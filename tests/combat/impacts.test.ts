// Where a blow lands, every client near is told (EVENT_IMPACT, server/combat.ts): the body, the bone of it struck, the way
// the blow went and how hard, and its draw snaps back from it and settles (client/core/render/impact-springs.ts). A body
// that goes out cold is told too (EVENT_OUT, server/out-told.ts), for others to hear it go down.
import { expect, test } from "bun:test";
import { ImpactSprings } from "../../client/core/render/impact-springs.ts";
import { HUMAN } from "../../shared/anim/human.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { IMPACT_MELEE } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { V_TORPOR } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

test("a punch on a dummy tells the puncher and a bystander which bone it struck, the way it went and how hard", () => {
  const h = new Harness({}, 3, 60, { dev: true, wild: false, map: writeMap(flatMap(4)) });
  try {
    const ada = h.join("ada"), bo = h.join("bo");
    h.run(800);
    const ents = h.world.ents, a = h.client(ada)!.ent, b = h.client(bo)!.ent;
    ents.setPosition(a, 100, 0, 100);
    ents.setPosition(b, 104, 0, 100);
    h.world.history.discontinuity(a);
    h.world.history.discontinuity(b);
    const e = h.host.spawnCreature("core:dummy", 100, 101.2, 1);
    ents.yaw[e] = h.host.records.byPid.get(ents.pid[e]!)!.yaw = 32768;
    const pilot = h.pilots[0]!;
    pilot.yaw = 0;
    pilot.pitch = Math.atan2(1.25 - 1.62, 1.2);
    h.run(600);
    bo.impacts.length = ada.impacts.length = 0;
    const hits = h.host.combat.hits;
    pilot.buttons = BTN_PRIMARY;
    h.run(300);
    pilot.buttons = 0;
    h.run(800);
    expect(h.host.combat.hits).toBe(hits + 1);
    expect(ada.strikes.peek()?.node).toBe(0);
    expect(bo.strikes.peek()).toBeNull();
    for (const who of [ada, bo]) {
      const seen = who.impacts.filter((im) => im.id === e);
      expect(seen.length).toBe(1);
      const im = seen[0]!;
      // A bone of its chest, struck going north, level, by a blow of some strength.
      expect(im.bone).toBeGreaterThanOrEqual(0);
      expect(im.bone).toBeLessThan(HUMAN.bones);
      expect(im.dz).toBeGreaterThan(0.9);
      expect(im.strength).toBeGreaterThan(0);
      expect(im.kind).toBe(IMPACT_MELEE);
      expect(im.x).toBeCloseTo(0, 1);
      expect(im.y!).toBeWithin(0.8, 1.65);
      expect(im.z!).toBeWithin(-0.5, 0);
    }
  } finally { h.host.shutdown(); }
});

test("a body struck turns away from the blow at once, a heavy one less, and settles back within half a second", () => {
  const springs = new ImpactSprings();
  const pose = new Pose(HUMAN.bones), solved = new Solved(HUMAN.bones);
  const angleOf = (rot: Float32Array, b: number): number => 2 * Math.acos(Math.min(1, Math.abs(rot[b * 4 + 3]!)));
  // A chest bone: the third from the root is in the spine.
  const chest = 3;
  springs.hit(1, HUMAN, 0, chest, 0, 0, 1, 1, 80);
  springs.hit(2, HUMAN, 0, chest, 0, 0, 1, 1, 8000);
  let most = [0, 0];
  for (let t = 0; t < 6; t++) {
    springs.step(TICK_DT);
    for (const [k, id] of [[0, 1], [1, 2]] as const) {
      pose.rot.fill(0);
      for (let b = 0; b < HUMAN.bones; b++) pose.rot[b * 4 + 3] = 1;
      springs.apply(id, HUMAN, pose, solved);
      most[k] = Math.max(most[k]!, angleOf(pose.rot, chest));
    }
  }
  // A survivor's chest snaps back some tens of degrees; a rex's barely.
  expect(most[0]).toBeGreaterThan(0.15);
  expect(most[1]).toBeLessThan(most[0]! * 0.2);
  expect(springs.active(1)).toBe(true);
  for (let t = 0; t < 15; t++) springs.step(TICK_DT);
  expect(springs.active(1)).toBe(false);
  expect(springs.active(2)).toBe(false);
  solve(HUMAN, pose, solved);
});

test("a creature's blow is told by the way it went, and the blow that kills is told too", () => {
  const h = new Harness({}, 3, 60, { dev: true, wild: false, map: writeMap(flatMap(4)) });
  try {
    const ada = h.join("ada");
    h.run(800);
    const ents = h.world.ents, a = h.client(ada)!.ent, combat = h.host.combat, records = h.host.records;
    ents.setPosition(a, 100, 0, 100);
    h.world.history.discontinuity(a);
    const rex = records.byPid.get(ents.pid[h.host.spawnCreature("core:rex", 100, 90, 1)]!)!, blow = h.reg.wield[rex.kind]!.actions.primary!;
    const e = h.host.spawnCreature("core:trike", 100, 110, 1);
    h.run(600);
    // A ray cast to the east first: what it leaves must not be taken for the blow's way.
    combat.castBodies(a, 100, 1.5, 100, 1, 0, 0, 30);
    // A blade's sweep going north into the trike, as the contacts test it and then land it.
    const sweep = (damage: number): void => {
      ada.impacts.length = 0;
      const x = ents.x[e]!, z = ents.z[e]!, met = combat.creatureTest(e, [x, 1.3, z - 4], [x, 1.3, z - 1], 0.5);
      expect(met).not.toBeNull();
      combat.creatureContact(rex, e, blow, undefined, [x, 1.3, z - 1], met!.zone, 1, false, damage);
      h.run(200);
    };
    sweep(blow.damage);
    expect(ada.impacts.filter((im) => im.id === e).map((im) => [im.dz > 0.9, im.kind, im.x !== undefined])).toEqual([[true, IMPACT_MELEE, true]]);
    sweep(1e9);
    expect(combat.last.killed).toBe(true);
    expect(ada.impacts.filter((im) => im.id === e).map((im) => [im.dz > 0.9, im.x !== undefined])).toEqual([[true, true]]);
  } finally { h.host.shutdown(); }
});

test("a survivor going out cold and coming round is told to a bystander, and not to itself", () => {
  const h = new Harness({}, 3, 60, { dev: true, wild: false, map: writeMap(flatMap(4)) });
  try {
    const ada = h.join("ada"), bo = h.join("bo");
    h.run(800);
    const a = h.client(ada)!, rec = h.host.records.byPid.get(a.pid)!;
    h.world.ents.setPosition(a.ent, 100, 0, 100);
    h.world.ents.setPosition(h.client(bo)!.ent, 104, 0, 100);
    h.run(300);
    ada.outs.length = bo.outs.length = 0;
    h.host.survival.add(rec, V_TORPOR, rec.vitals!.max[V_TORPOR]! / 1e6 + 1);
    h.run(500);
    expect(rec.out).toBe(true);
    expect(bo.outs).toEqual([{ id: a.ent, out: true }]);
    expect(ada.outs).toEqual([]);
    h.host.survival.add(rec, V_TORPOR, -(rec.vitals!.max[V_TORPOR]! / 1e6 + 1));
    h.run(500);
    expect(rec.out).toBe(false);
    expect(bo.outs).toEqual([{ id: a.ent, out: true }, { id: a.ent, out: false }]);
  } finally { h.host.shutdown(); }
});
