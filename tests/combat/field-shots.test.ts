// Shots against a field's shell (shared/sim/fields.ts, the seams in server/projectiles.ts and server/combat.ts): a shot
// goes where its shooter may walk. Outside in, one who does not pass stops at the shell and the pool is asked; inside
// out passes; a blast outside does not reach in; a rocket goes off just outside; a blow or a bite across is refused. In a
// dry dome under the sea a round flies as in air, and meets the water at the dome's wall, on the server as on the client.

import { expect, test } from "bun:test";
import type { Source } from "../../server/combat.ts";
import { BLAST_OUT, FIELD_TARGET } from "../../server/projectiles.ts";
import type { SkyTaken } from "../../server/sky.ts";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import type { CreatureAttackDef } from "../../shared/content/defs.ts";
import { EVENT_BLAST } from "../../shared/net/protocol.ts";
import { stanceEye } from "../../shared/sim/character.ts";
import { DMG_EXPLOSIVE } from "../../shared/sim/damage.ts";
import { FIELD_BAR_IN, FIELD_STOP_IN, FIELD_STOP_OUT } from "../../shared/sim/field-flags.ts";
import { FIELD_LEAD, RULE_TEAM } from "../../shared/sim/fields.ts";
import { WATER_SPEED } from "../../shared/sim/projectiles.ts";
import { waterAlong } from "../../shared/world/water.ts";
import "../../client/core/fields-late.ts";
import type { ClientFields } from "../../client/core/fields-late.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

/** What a field's pool was asked. */
interface Struck {
  id: number;
  share: number;
  heavy: boolean;
  type: number;
  mount: boolean;
  x: number;
  y: number;
  z: number;
}

/** Ada on a level map, a dummy 12 m ahead, and a way to raise a field round it and fire at it. */
function range() {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(flatMap(8)), log: () => {} });
  const s = h.join("ada", { latencyMs: 90 });
  h.run(500);
  h.say(s, "enablecheats");
  h.say(s, "tp 256 256");
  h.run(500);
  const c = h.client(s)!;
  const rec = h.host.records.byPid.get(c.pid)!;
  const ents = h.world.ents;
  const pilot = h.pilots[0]!;
  const reg = h.reg;
  const combat = h.host.combat;
  const table = combat.fields.table;
  const item = (name: string): number => reg.index.get(`core:${name}`)!;
  const eye = (): { x: number; y: number; z: number } => {
    const me = h.ent(s);
    return { x: ents.x[me]!, y: ents.y[me]! + stanceEye(reg.move[ents.kind[me]!]!, ents.stance[me]!), z: ents.z[me]! };
  };
  const struck: Struck[] = [];
  combat.fields.strike = (id: number, src: Source, share: number, heavy: boolean, x: number, y: number, z: number): SkyTaken => {
    struck.push({ id, share, heavy, type: src.type, mount: src.mount === true, x, y, z });
    return { taken: src.base * share, blocked: true, killed: false };
  };
  const e0 = eye();
  const dummy = h.host.spawnCreature("core:dummy", e0.x, e0.z + 12, 1);
  const dummyPid = ents.pid[dummy]!;
  h.run(300);
  const health = (pid: number): number => h.host.survival.value(h.host.records.byPid.get(pid)!, V_HEALTH);
  const chest = (e: number): number => ents.y[e]! + reg.bodyHeight[ents.kind[e]!]! * 0.6;
  /** A field of radius `r` round the dummy's middle, owned by `owner`, standing from `since`. */
  const raise = (r: number, owner: number, flags = FIELD_BAR_IN | FIELD_STOP_IN, since = h.world.tick): number => {
    const id = table.add(ents.x[dummy]!, chest(dummy), ents.z[dummy]!, r, owner, RULE_TEAM, flags, since - FIELD_LEAD);
    return id;
  };
  /** Turns her to (x, y, z) and lets the aim settle. */
  const aim = (x: number, y: number, z: number): void => {
    const e = eye();
    pilot.yaw = Math.atan2(x - e.x, z - e.z);
    pilot.pitch = Math.atan2(y - e.y, Math.hypot(x - e.x, z - e.z));
    h.run(500);
  };
  const fire = (weapon: string, ammo: string): void => h.host.projectiles.launch(c, rec, item(weapon), 0, item(ammo), 1);
  const land = (): void => {
    for (let k = 0; k < 400 && h.host.projectiles.flyingCount > 0; k++) h.run(1000 / 30);
  };
  const enemy = rec.team + 1000;
  return { h, s, c, rec, ents, reg, combat, table, item, eye, struck, dummy, dummyPid, health, chest, raise, aim, fire, land, enemy };
}

test("a round stops at a shell its shooter does not pass, and the pool is asked once", () => {
  const r = range();
  const id = r.raise(4, r.enemy);
  r.aim(r.ents.x[r.dummy]!, r.chest(r.dummy), r.ents.z[r.dummy]!);
  const was = r.health(r.dummyPid);
  r.fire("pistol", "round_pistol");
  r.h.run(200);
  expect(r.health(r.dummyPid)).toBeGreaterThanOrEqual(was);
  expect(r.struck.map((s) => [s.id, s.share, s.heavy, s.mount])).toEqual([[id, 1, false, false]]);
  const end = r.h.host.projectiles.lastEnd;
  expect(end.on).toBe(FIELD_TARGET);
  // It ended on the shell, on the near side.
  expect(Math.hypot(end.x - r.table.x[id]!, end.y - r.table.y[id]!, end.z - r.table.z[id]!)).toBeCloseTo(4, 3);
  expect(end.z).toBeLessThan(r.table.z[id]!);
});

test("the owner's own round passes its shell both ways and lands", () => {
  const r = range();
  r.raise(4, r.rec.team);
  r.aim(r.ents.x[r.dummy]!, r.chest(r.dummy), r.ents.z[r.dummy]!);
  const was = r.health(r.dummyPid);
  r.fire("pistol", "round_pistol");
  r.h.run(200);
  expect(r.health(r.dummyPid)).toBeLessThan(was);
  expect(r.struck).toEqual([]);
});

test("a round from inside goes out, unless the shell stops shots from inside", () => {
  const r = range();
  const e = r.eye();
  // Ada is inside a shell 5 m round her, the dummy outside it.
  const id = r.table.add(e.x, e.y, e.z, 5, r.enemy, RULE_TEAM, FIELD_STOP_IN, r.h.world.tick - FIELD_LEAD);
  r.aim(r.ents.x[r.dummy]!, r.chest(r.dummy), r.ents.z[r.dummy]!);
  const was = r.health(r.dummyPid);
  r.fire("pistol", "round_pistol");
  r.h.run(200);
  expect(r.health(r.dummyPid)).toBeLessThan(was);
  expect(r.struck).toEqual([]);
  r.table.setFlags(id, FIELD_STOP_IN | FIELD_STOP_OUT, r.h.world.tick - FIELD_LEAD);
  // Her view tick passes the change.
  r.h.run(300);
  const then = r.health(r.dummyPid);
  r.fire("pistol", "round_pistol");
  r.h.run(200);
  expect(r.health(r.dummyPid)).toBeGreaterThanOrEqual(then);
  expect(r.struck.map((s) => s.id)).toEqual([id]);
});

test("an arrow in flight stops at the shell, does its own blow to the pool and stands nowhere", () => {
  const r = range();
  const id = r.raise(4, r.enemy);
  r.aim(r.ents.x[r.dummy]!, r.chest(r.dummy) + 0.3, r.ents.z[r.dummy]!);
  const was = r.health(r.dummyPid);
  r.fire("bow", "arrow_stone");
  r.land();
  expect(r.health(r.dummyPid)).toBeGreaterThanOrEqual(was);
  expect(r.struck.map((s) => [s.id, s.share, s.heavy])).toEqual([[id, 1, false]]);
  expect(r.h.host.projectiles.stuckCount).toBe(0);
});

test("a rocket goes off 5 cm outside the shell: inside is spared, the pool takes it whole, outside is splashed", () => {
  const r = range();
  const id = r.raise(3, r.enemy);
  // A second dummy outside the shell, a metre to the near side and off the line.
  const near = r.h.host.spawnCreature("core:dummy", r.ents.x[r.dummy]! + 1.2, r.ents.z[r.dummy]! - 4.2, 1);
  const nearPid = r.ents.pid[near]!;
  r.h.run(300);
  r.aim(r.ents.x[r.dummy]!, r.chest(r.dummy), r.ents.z[r.dummy]!);
  const inside = r.health(r.dummyPid);
  const outside = r.health(nearPid);
  r.fire("rocket_launcher", "rocket");
  r.land();
  r.h.run(300);
  expect(r.health(r.dummyPid)).toBeGreaterThanOrEqual(inside);
  expect(r.health(nearPid)).toBeLessThan(outside);
  expect(r.struck.map((s) => [s.id, s.share, s.heavy, s.type])).toEqual([[id, 1, true, DMG_EXPLOSIVE]]);
  const blasts = r.s.events.filter((e) => e.kind === EVENT_BLAST);
  expect(blasts.length).toBe(1);
  const b = blasts[0]!;
  expect(Math.hypot(b.x - r.table.x[id]!, b.y - r.table.y[id]!, b.z - r.table.z[id]!)).toBeCloseTo(3 + BLAST_OUT, 2);
});

test("a blast outside does not reach in and the pool takes its fade; a blast inside harms inside and the pool nothing", () => {
  const r = range();
  const id = r.raise(4, r.enemy);
  r.h.run(100);
  const src = (): Source => ({ by: r.rec, x: 0, z: 0, item: r.item("grenade"), base: 175, type: DMG_EXPLOSIVE, quality: 1, draw: 1, attack: 1, torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0 });
  const cx = r.table.x[id]!, cy = r.table.y[id]!, cz = r.table.z[id]!;
  const was = r.health(r.dummyPid);
  // 2 m outside the shell with a 6 m blast: the dummy 6 m off is in reach but behind the shell.
  r.combat.blast(src(), cx, cy, cz - 6, 6);
  expect(r.health(r.dummyPid)).toBeGreaterThanOrEqual(was);
  expect(r.struck.length).toBe(1);
  expect([r.struck[0]!.id, r.struck[0]!.heavy]).toEqual([id, true]);
  expect(r.struck[0]!.share).toBeCloseTo(1 - (2 - 1) / (6 - 1), 6);
  // Inside, beside the dummy.
  r.struck.length = 0;
  r.combat.blast(src(), cx + 1, cy, cz, 6);
  expect(r.health(r.dummyPid)).toBeLessThan(was);
  expect(r.struck).toEqual([]);
});

test("a grenade bounces off a shell its thrower does not pass and goes off outside", () => {
  const r = range();
  const id = r.raise(4, r.enemy);
  r.aim(r.ents.x[r.dummy]!, r.chest(r.dummy) + 1, r.ents.z[r.dummy]!);
  const was = r.health(r.dummyPid);
  r.h.host.projectiles.lob(r.c, r.rec, r.item("grenade"), 0);
  for (let k = 0; k < 300 && r.h.host.projectiles.thrownCount > 0; k++) r.h.run(1000 / 30);
  const end = r.h.host.projectiles.lastEnd;
  expect(Math.hypot(end.x - r.table.x[id]!, end.y - r.table.y[id]!, end.z - r.table.z[id]!)).toBeGreaterThan(4);
  expect(r.health(r.dummyPid)).toBeGreaterThanOrEqual(was);
});

test("a blow across a shell is refused, and so is a bite", () => {
  const r = range();
  // A dummy 1.4 m ahead of Ada, inside a shell whose near side is 0.4 m ahead of her.
  const e = r.eye();
  const close = r.h.host.spawnCreature("core:dummy", e.x, e.z + 1.4, 1);
  const closePid = r.ents.pid[close]!;
  r.h.run(300);
  r.aim(r.ents.x[close]!, r.chest(close), r.ents.z[close]!);
  const flags = FIELD_BAR_IN | FIELD_STOP_IN;
  const id = r.table.add(r.ents.x[close]!, r.chest(close), r.ents.z[close]!, 1, r.enemy, RULE_TEAM, flags, r.h.world.tick - FIELD_LEAD);
  const was = r.health(closePid);
  (r.combat as unknown as { strikeBy(e: number, rec: unknown, c: unknown): void }).strikeBy(r.h.ent(r.s), r.rec, r.c);
  expect(r.health(closePid)).toBeGreaterThanOrEqual(was);
  expect(r.struck.map((s) => [s.id, s.heavy])).toEqual([[id, false]]);
  // The same blow with the shell gone lands.
  r.table.free(id);
  (r.combat as unknown as { strikeBy(e: number, rec: unknown, c: unknown): void }).strikeBy(r.h.ent(r.s), r.rec, r.c);
  expect(r.health(closePid)).toBeLessThan(was);
  // A creature outside bites one inside: refused. With no shell, the bite lands.
  const biter = r.h.host.spawnCreature("core:raptor", e.x + 3, e.z + 1.4, 1);
  r.h.run(100);
  const biterRec = r.h.host.records.byPid.get(r.ents.pid[biter]!)!;
  r.table.add(r.ents.x[close]!, r.chest(close), r.ents.z[close]!, 1.2, r.enemy, RULE_TEAM, flags, r.h.world.tick - FIELD_LEAD);
  const bite = { type: "melee", damage: 30 } as unknown as CreatureAttackDef;
  const point = [r.ents.x[close]!, r.chest(close), r.ents.z[close]!] as const;
  const before = r.health(closePid);
  r.combat.creatureContact(biterRec, close, bite, undefined, point, ZONE_TORSO, 1);
  expect(r.health(closePid)).toBeGreaterThanOrEqual(before);
  for (let i = 0; i < r.table.used.length; i++) r.table.free(i);
  r.combat.creatureContact(biterRec, close, bite, undefined, point, ZONE_TORSO, 1);
  expect(r.health(closePid)).toBeLessThan(before);
});

test("a shot judged at a view tick before the shell rose passes; one after is stopped", () => {
  const r = range();
  r.aim(r.ents.x[r.dummy]!, r.chest(r.dummy), r.ents.z[r.dummy]!);
  const now = r.h.world.tick;
  const view = r.combat.viewTick(r.c);
  expect(view).toBeLessThan(now - 1);
  // It stands from the tick before now: after her view, before the server's now.
  const id = r.raise(4, r.enemy, FIELD_BAR_IN | FIELD_STOP_IN, now - 1);
  expect(r.table.since[id]).toBeGreaterThan(view);
  const was = r.health(r.dummyPid);
  r.fire("pistol", "round_pistol");
  r.h.run(100);
  expect(r.health(r.dummyPid)).toBeLessThan(was);
  expect(r.struck).toEqual([]);
  // Long risen by the next shot.
  r.h.run(500);
  const then = r.health(r.dummyPid);
  r.fire("pistol", "round_pistol");
  r.h.run(100);
  expect(r.health(r.dummyPid)).toBeGreaterThanOrEqual(then);
  expect(r.struck.map((s) => s.id)).toEqual([id]);
});

/** Ada swimming at the surface of a sea 10 m deep over flat ground, in a dry dome of radius 14 on the seabed under her. */
function dome() {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(flatMap(8, { seaLevel: 10 })), log: () => {} });
  const s = h.join("ada");
  h.run(500);
  h.say(s, "enablecheats");
  h.say(s, "tp 256 256");
  const id = Number(/field (\d+) raised/.exec(h.say(s, "field add 256 0 256 14 shots dry").join("\n"))![1]);
  h.run(1500);
  const c = h.client(s)!;
  const rec = h.host.records.byPid.get(c.pid)!;
  const pilot = h.pilots[0]!;
  const item = (name: string): number => h.reg.index.get(`core:${name}`)!;
  const ents = h.world.ents;
  /** Turns her to (x, y, z) and lets the aim settle. */
  const aim = (x: number, y: number, z: number): void => {
    const me = h.ent(s), ey = ents.y[me]! + 1.5;
    pilot.yaw = Math.atan2(x - ents.x[me]!, z - ents.z[me]!);
    pilot.pitch = Math.atan2(y - ey, Math.hypot(x - ents.x[me]!, z - ents.z[me]!));
    h.run(500);
  };
  const fire = (weapon: string, ammo: string): void => h.host.projectiles.launch(c, rec, item(weapon), 0, item(ammo), 1);
  const out = (p: { x: number; y: number; z: number }): number => Math.hypot(p.x - 256, p.y, p.z - 256);
  return { h, s, id, item, aim, fire, out };
}

test("a pistol in a dry dome on the seabed hits a dummy inside; one outside, the water stops", () => {
  const d = dome();
  const ents = d.h.world.ents;
  const near = d.h.host.spawnCreature("core:dummy", 256, 262, 1), far = d.h.host.spawnCreature("core:dummy", 276, 256, 1);
  d.h.run(300);
  const health = (e: number): number => d.h.host.survival.value(d.h.host.records.byPid.get(ents.pid[e]!)!, V_HEALTH);
  const was = [health(near), health(far)];
  d.aim(256, ents.y[near]! + 1, 262);
  d.fire("pistol", "round_pistol");
  d.h.run(200);
  expect(health(near)).toBeLessThan(was[0]!);
  // The way to the far one leaves the dome under the surface: the round ends at the wall, in the water.
  d.aim(276, ents.y[far]! + 1, 256);
  d.fire("pistol", "round_pistol");
  d.h.run(200);
  const end = d.h.host.projectiles.lastEnd;
  expect([health(far), end.on, end.y < 10]).toEqual([was[1], -2, true]);
  expect(d.out(end)).toBeCloseTo(14, 3);
});

test("a crossbow bolt flies from a dry dome at full speed, and slows where it leaves", () => {
  const d = dome();
  d.aim(256, 4, 256 + 30);
  const full = d.h.reg.ammoSpeed[d.item("arrow_stone")]!;
  d.fire("crossbow", "arrow_stone");
  const p = d.h.host.projectiles;
  const ground = (f: { vx: number; vz: number }): number => Math.hypot(f.vx, f.vz);
  const first = p.flyingAt(0);
  const across = ground(first);
  expect(d.out(first)).toBeLessThan(14);
  expect(across).toBeGreaterThan(full * 0.5);
  // Server and client find the wall at the same metre along its next piece.
  const server = d.h.host.combat.fields.table, client = (d.s.fields as ClientFields).table!;
  const n = Math.hypot(first.vx, first.vy, first.vz), tick = d.h.world.tick;
  const at = (hf: typeof d.h.world.hf, t: typeof server): number => waterAlong(hf, t, first.x, first.y, first.z, first.vx / n, first.vy / n, first.vz / n, 40, tick);
  const wall = at(d.h.world.hf, server);
  expect([wall < 40, at(d.s.world!.hf, client)]).toEqual([true, wall]);
  const speeds: [boolean, number][] = [];
  for (let k = 0; k < 20 && p.flyingCount > 0; k++) {
    d.h.server.tick();
    if (p.flyingCount > 0) speeds.push([d.out(p.flyingAt(0)) < 14, ground(p.flyingAt(0))]);
  }
  // From its first place, inside, until it is out of the dome it keeps its speed; out in the water it has lost the rest.
  const inside = speeds.filter(([i]) => i), outside = speeds.filter(([i]) => !i);
  expect([outside.length > 0, speeds.findIndex(([i]) => !i)]).toEqual([true, inside.length]);
  for (const [, v] of inside) expect(v).toBeCloseTo(across, 6);
  for (const [, v] of outside) expect(v).toBeCloseTo(across * WATER_SPEED, 6);
});

test("an arrow from a bow in a dry dome stops in the water at its wall", () => {
  const d = dome();
  d.aim(256, 4, 256 + 30);
  d.fire("bow", "arrow_stone");
  for (let k = 0; k < 60 && d.h.host.projectiles.flyingCount > 0; k++) d.h.server.tick();
  const end = d.h.host.projectiles.lastEnd;
  expect([end.on, end.y < 10]).toEqual([-2, true]);
  expect(d.out(end)).toBeCloseTo(14, 3);
});
