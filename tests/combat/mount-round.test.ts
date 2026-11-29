// A mount's rounds (Projectiles.mountRound and mountBolt): fired by no client, judged now, credited to the structure's
// record. They pass the mount's friends, are spared on PvE, take StructureDamageMultiplier, harm creatures the more, name
// the mount on a death line, earn no XP and tell nobody of an impact.

import { expect, test } from "bun:test";
import type { EntityRecord } from "../../server/records.ts";
import { EVENT_DEATH, EVENT_HIT, EVENT_KILL } from "../../shared/net/protocol.ts";
import { FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { FIELD_LEAD, RULE_TEAM } from "../../shared/sim/fields.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

const MOUNT_TEAM = 777001;

/** Ada on a level map, a turret's record 20 m south of her, and a way to fire its rounds at a point. */
function yard() {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(flatMap(8)), log: () => {} });
  const s = h.join("ada", { latencyMs: 60 });
  h.run(500);
  h.say(s, "enablecheats");
  h.say(s, "tp 256 256");
  h.run(500);
  const c = h.client(s)!;
  const ada = h.host.records.byPid.get(c.pid)!;
  h.host.survival.gods.delete(c.pid);
  const ents = h.world.ents;
  const reg = h.reg;
  const combat = h.host.combat;
  const item = (name: string): number => reg.index.get(`core:${name}`)!;
  const turret: EntityRecord = h.host.records.create(item("piece_foundation_stone"), "Auto Turret");
  turret.at = 4242;
  turret.team = MOUNT_TEAM;
  const me = h.ent(s);
  const muzzle = { x: ents.x[me]!, y: ents.y[me]! + 1.2, z: ents.z[me]! - 20 };
  const health = (pid: number): number => h.host.survival.value(h.host.records.byPid.get(pid)!, V_HEALTH);
  const chest = (e: number): number => ents.y[e]! + reg.bodyHeight[ents.kind[e]!]! * 0.6;
  /** One round from the turret at body `e`'s chest. Returns the metres it went. */
  const shoot = (e: number, team = MOUNT_TEAM, weapon = "rifle_assault", ammo = "round_advanced_rifle"): number => {
    const dx = ents.x[e]! - muzzle.x, dy = chest(e) - muzzle.y, dz = ents.z[e]! - muzzle.z;
    const l = Math.hypot(dx, dy, dz);
    turret.team = team;
    return h.host.projectiles.mountRound(turret, team, item(weapon), item(ammo), muzzle.x, muzzle.y, muzzle.z, [dx / l, dy / l, dz / l], 120);
  };
  const spawn = (kind: string, dz: number, dx = 0): number => {
    const e = h.host.spawnCreature(`core:${kind}`, muzzle.x + dx, muzzle.z + dz, 1);
    return e;
  };
  return { h, s, c, ada, ents, reg, combat, item, turret, muzzle, health, chest, shoot, spawn, me };
}

test("a mount's round kills, credits the mount, earns no XP and tells no kill", () => {
  const y = yard();
  const dodo = y.spawn("dodo", 8);
  const pid = y.ents.pid[dodo]!;
  y.h.run(200);
  const kills: [number, number][] = [];
  y.combat.onMountKill.on((killer, victim) => void kills.push([killer.pid, victim.pid]));
  let went = 0;
  for (let k = 0; k < 20 && (y.h.host.records.byPid.get(pid)?.vitals ? y.health(pid) > 0 : false); k++) {
    went = y.shoot(dodo);
    y.h.run(40);
  }
  expect(went).toBeGreaterThan(6);
  expect(went).toBeLessThan(10);
  expect(kills).toEqual([[y.turret.pid, pid]]);
  expect(y.turret.xp).toBe(0);
  expect(y.ada.xp).toBe(0);
  expect(y.s.events.filter((e) => e.kind === EVENT_KILL || e.kind === EVENT_HIT)).toEqual([]);
});

test("a mount's round passes the bodies of its own team and spares them", () => {
  const y = yard();
  const friend = y.spawn("dummy", 6);
  const behind = y.spawn("dummy", 12);
  y.h.run(200);
  const fr = y.h.host.records.byPid.get(y.ents.pid[friend]!)!;
  fr.team = MOUNT_TEAM;
  y.ents.setTeam(friend, MOUNT_TEAM);
  const a = y.health(fr.pid), b = y.health(y.ents.pid[behind]!);
  const went = y.shoot(behind);
  expect(went).toBeGreaterThan(11);
  expect(y.health(fr.pid)).toBeGreaterThanOrEqual(a);
  expect(y.health(y.ents.pid[behind]!)).toBeLessThan(b);
});

test("on PvE a mount's round harms no other tribe's survivor", () => {
  const y = yard();
  expect(y.h.host.setSetting("serverPVE", "True")).toBe("");
  const was = y.health(y.ada.pid);
  y.shoot(y.me);
  y.h.run(100);
  expect(y.health(y.ada.pid)).toBeGreaterThanOrEqual(was);
});

test("StructureDamageMultiplier scales a mount's round, and a creature takes 2.2 times DinoTurretDamageMultiplier", () => {
  const y = yard();
  const dummy = y.spawn("dummy", 8);
  const beast = y.spawn("trike", 14, -6);
  y.h.run(200);
  const blow = (e: number): number => {
    y.shoot(e);
    expect(y.combat.last.victim).toBe(y.ents.pid[e]!);
    return y.combat.last.damage;
  };
  const base = blow(dummy);
  expect(base).toBeGreaterThan(0);
  expect(y.combat.last.by).toBe(y.turret.pid);
  expect(y.h.host.setSetting("StructureDamageMultiplier", "2")).toBe("");
  expect(blow(dummy)).toBeCloseTo(base * 2, 6);
  expect(y.h.host.setSetting("StructureDamageMultiplier", "1")).toBe("");
  // A creature: the mount's factor, then the row. A dummy is a survivor's shape, not a creature.
  const big = blow(beast);
  expect(big).toBeGreaterThan(0);
  y.combat.mountCreature = () => 1;
  expect(blow(beast)).toBeCloseTo(big / 2.2, 6);
  y.combat.mountCreature = () => 2.2;
  expect(y.h.host.setSetting("DinoTurretDamageMultiplier", "3")).toBe("");
  expect(blow(beast)).toBeCloseTo(big * 3, 6);
  expect(blow(dummy)).toBeCloseTo(base, 6);
});

test("a mount's kill names it on the death line, and nobody is told of its impacts", () => {
  const y = yard();
  const dummy = y.spawn("dummy", 8, 3);
  y.h.run(300);
  const impacts = y.s.impacts.length;
  y.shoot(dummy);
  y.h.run(200);
  expect(y.s.impacts.length).toBe(impacts);
  y.combat.nameOf = (by) => `Raiders's ${by.name}`;
  y.ada.team = 5;
  for (let k = 0; k < 40 && !y.ada.dead && y.health(y.ada.pid) > 0; k++) {
    y.shoot(y.me);
    y.h.run(40);
  }
  y.h.run(300);
  const deaths = y.s.events.filter((e) => e.kind === EVENT_DEATH);
  expect(deaths.length).toBe(1);
  expect(deaths[0]!.name).toBe("Raiders's Auto Turret");
  expect(y.s.events.filter((e) => e.kind === EVENT_HIT)).toEqual([]);
});

test("a mount's round stops at a shell it does not pass and the pool hears it is a mount's", () => {
  const y = yard();
  const dummy = y.spawn("dummy", 10);
  y.h.run(200);
  const asked: boolean[] = [];
  y.combat.fields.strike = (_id, src) => {
    asked.push(src.mount === true);
    return { taken: 0, blocked: true, killed: false };
  };
  const t = y.combat.fields.table;
  t.add(y.ents.x[dummy]!, y.chest(dummy), y.ents.z[dummy]!, 3, 99, RULE_TEAM, FIELD_STOP_IN, y.h.world.tick - FIELD_LEAD);
  const was = y.health(y.ents.pid[dummy]!);
  const went = y.shoot(dummy);
  expect(went).toBeCloseTo(7, 0);
  expect(asked).toEqual([true]);
  expect(y.health(y.ents.pid[dummy]!)).toBeGreaterThanOrEqual(was);
  // Its own tribe's shell it fires out of and through.
  t.setRule(0, RULE_TEAM, MOUNT_TEAM, y.h.world.tick - FIELD_LEAD);
  expect(y.shoot(dummy)).toBeGreaterThan(9);
  expect(y.health(y.ents.pid[dummy]!)).toBeLessThan(was);
});

test("a mount's bolt flies, passes its friends and lands as the mount's", () => {
  const y = yard();
  const friend = y.spawn("dummy", 5);
  const target = y.spawn("dummy", 14);
  y.h.run(200);
  const fr = y.h.host.records.byPid.get(y.ents.pid[friend]!)!;
  fr.team = MOUNT_TEAM;
  y.ents.setTeam(friend, MOUNT_TEAM);
  const a = y.health(fr.pid), b = y.health(y.ents.pid[target]!);
  const dx = y.ents.x[target]! - y.muzzle.x, dy = y.chest(target) - y.muzzle.y, dz = y.ents.z[target]! - y.muzzle.z;
  const l = Math.hypot(dx, dy, dz);
  y.h.host.projectiles.mountBolt(y.turret, MOUNT_TEAM, y.item("bow"), y.item("arrow_stone"), y.muzzle.x, y.muzzle.y, y.muzzle.z, [dx / l, dy / l, dz / l]);
  for (let k = 0; k < 200 && y.h.host.projectiles.flyingCount > 0; k++) y.h.run(1000 / 30);
  expect(y.health(fr.pid)).toBeGreaterThanOrEqual(a);
  expect(y.health(y.ents.pid[target]!)).toBeLessThan(b);
  expect(y.combat.last.by).toBe(y.turret.pid);
  expect(y.s.events.filter((e) => e.kind === EVENT_HIT)).toEqual([]);
});
