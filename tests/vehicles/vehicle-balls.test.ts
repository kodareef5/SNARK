import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ballInfo, loosePrompt } from "../../client/core/balls.ts";
import { BOARD_ID } from "../../content/vehicles/skateboard.ts";
import type { Client } from "../../server/game.ts";
import type { HostOptions } from "../../server/host.ts";
import { LOOT_TAG } from "../../server/loot.ts";
import type { EntityRecord } from "../../server/records.ts";
import { VEHICLE_ORIGIN, vehiclePlaceProblem, type VehicleStart } from "../../server/vehicle-service.ts";
import { ARMS } from "../../server/vehicle-weapons.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_DENIED, RESULT_OBSTRUCTED, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { boatRestY } from "../../shared/sim/boat.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { isBoatVehicle } from "../../shared/sim/vehicle.ts";
import { V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

const map = writeMap(flatMap(2));
let current: Harness | undefined;

function yard(opts: HostOptions = {}) {
  current = new Harness({}, 1, 30, { dev: true, clips: NO_CLIPS, rigs: [], map, ...opts });
  return current;
}

afterEach(() => { current?.host.shutdown(); current = undefined; });

function player(h: Harness, name = "Ada") {
  const session = h.join(name);
  h.run(400);
  const c = h.client(session)!, rec = h.host.records.byPid.get(c.pid)!;
  h.world.ents.setPosition(c.ent, 32, 0, 25);
  h.world.history.discontinuity(c.ent);
  return { session, c, rec };
}

function park(h: Harness, team: number, kind = "core:compact", x = 32, z = 32, start: VehicleStart = {}) {
  const e = h.host.spawnVehicle(kind, x, z, team, 0, start);
  expect(e).toBeGreaterThanOrEqual(0);
  return { e, rec: h.host.records.byPid.get(h.world.ents.pid[e]!)! };
}

function emptyBall(h: Harness, me: EntityRecord) {
  const id = h.reg.index.get("core:soul_ball")!;
  h.host.items.mint(me, id, 1);
  return h.host.items.inv(me).item.indexOf(id);
}

function door(h: Harness, driver: Client, car: number) {
  const ents = h.world.ents, at = [0, 0, 0], seat = h.reg.vehicle[ents.kind[car]!]!.seats[0]!;
  h.host.urban.door(car, seat, h.reg.bodyRadius[ents.kind[driver.ent]!]!, at);
  ents.setPosition(driver.ent, at[0]! + Math.sign(seat.entry[0]) * .55, at[1]!, at[2]! + .35);
  ents.vx[driver.ent] = ents.vy[driver.ent] = ents.vz[driver.ent] = 0;
  h.world.history.discontinuity(driver.ent);
}

test("a survivor throws a ball at a car and releases it short of a wall", () => {
  const h = yard(), { rec: me, c, session } = player(h), { e, rec } = park(h, me.team, "core:compact", 32, 30);
  const pilot = h.pilots[0]!, ents = h.world.ents;
  emptyBall(h, me);
  h.run(200);
  const hand = takeInHand(h, session, h.reg.index.get("core:soul_ball")!);
  const click = (pitch: number) => {
    pilot.yaw = 0;
    pilot.pitch = pitch;
    h.run(700);
    pilot.buttons |= BTN_PRIMARY;
    h.run(350);
    pilot.buttons &= ~BTN_PRIMARY;
    h.run(1500);
  };
  click(Math.atan2(.65 - 1.62, ents.z[e]! - ents.z[c.ent]!));
  expect(h.host.records.entOf.has(rec.pid)).toBe(false);
  expect(h.host.items.inv(me).refOf(hand)).toBe(rec.pid);
  const wall = h.reg.index.get("core:wall")!, wallZ = 35, def = h.reg.vehicle[rec.kind]!;
  h.world.structs.add(wall, 32, h.reg.halfY[wall]!, wallZ, 0, me.team, h.reg.maxHp[wall]!);
  click(0);
  const back = h.host.records.entOf.get(rec.pid)!;
  expect(back).toBeGreaterThanOrEqual(0);
  expect(ents.z[back]!).toBeGreaterThan(ents.z[c.ent]! + 2);
  expect(ents.z[back]! + def.spec.halfLength).toBeLessThanOrEqual(wallZ);
  expect(h.host.items.inv(me).refOf(hand)).toBe(0);
  expect([h.host.balls.kept, h.host.balls.loosed]).toEqual([1, 1]);
});

test("a full ball keeps a car's record and panels while its cargo stays in a bag", () => {
  const h = yard(), ada = player(h), bea = player(h, "Bea"), ents = h.world.ents;
  const { e, rec } = park(h, ada.rec.team, "core:concept003", 32, 32, { origin: "test:garage", hull: .75 });
  const wood = h.reg.index.get("core:wood")!, slot = emptyBall(h, ada.rec), row = ents.vrow[e]!;
  rec.name = "Magpie";
  const origin = rec.extra.get(VEHICLE_ORIGIN)!.slice(), seal = rec.extra.get(LOOT_TAG)!.slice();
  h.host.urban.hitPanel(e, 0, 1e6);
  const panels = ents.vehicleMissingPanels[row]!;
  expect(panels & 1).toBe(1);
  h.host.items.mint(rec, wood, 3);
  ents.fuel[row] = 7.25;
  ents.vehicleEngineCondition[row] = .5;
  ents.vehicleYawRate[row] = .06;
  ents.vx[e] = .04;
  const hull = ents.vehicleHullCondition[row], hp = h.host.survival.value(rec, V_HEALTH);
  expect(h.host.balls.keepIn(ada.rec, slot, e)).toBe("");
  expect(h.host.urban.occupancy.control(rec.pid)).toBeNull();
  expect(h.host.records.entOf.has(rec.pid)).toBe(false);
  h.run(200);
  const detail = ada.session.kept[0].get(slot)!, inv = h.host.items.inv(ada.rec);
  expect(detail).toMatchObject({ kind: rec.kind, name: "Magpie" });
  expect(ballInfo(h.reg, inv.item[slot]!, detail, inv.spoilAt[slot]!, rec.stored)).toBe("soul ball holds Magpie (concept003); 30 days left");
  expect(loosePrompt(h.reg, detail)).toBe("click  loose Magpie (concept003)");
  const bags = [...h.host.records.byPid.values()].filter(r => r.kind === h.reg.index.get("core:bag"));
  expect(bags).toHaveLength(1);
  expect([bags[0]!.x, bags[0]!.z, h.host.items.inv(bags[0]!).total(wood), h.host.items.inv(rec).total(wood)]).toEqual([32, 32, 3, 0]);
  expect(h.host.balls.looseAt(ada.rec, slot, 32, 0, 32, 0)).toMatch(/no room/i);
  expect(h.host.items.inv(ada.rec).refOf(slot)).toBe(rec.pid);
  const hand = h.host.items.inv(bea.rec).item.indexOf(0);
  expect(h.host.items.move(ada.rec, slot, bea.rec, hand, 1)).toBe(1);
  expect(h.host.balls.looseAt(bea.rec, hand, 38, 0, 32, 16384)).toBe("");
  const body = h.host.records.entOf.get(rec.pid)!, v = ents.vrow[body]!;
  expect(h.host.records.byPid.get(rec.pid)).toBe(rec);
  expect([rec.name, rec.team, ents.team[body], rec.stored, rec.extra.get(VEHICLE_ORIGIN), rec.extra.get(LOOT_TAG)])
    .toEqual(["Magpie", bea.rec.team, bea.rec.team, 0, origin, seal]);
  expect([ents.fuel[v], ents.vehicleEngineCondition[v], ents.vehicleHullCondition[v], h.host.survival.value(rec, V_HEALTH), ents.vehicleMissingPanels[v]])
    .toEqual([7.25, .5, hull, hp, panels]);
  expect([ents.vx[body], ents.vy[body], ents.vz[body], ents.vehicleYawRate[v], ents.vehiclePitchRate[v], ents.vehicleRollRate[v]])
    .toEqual([0, 0, 0, 0, 0, 0]);
  expect(h.host.urban.occupancy.control(rec.pid)?.hostHandle).toBe(ents.handleOf(body));
  expect(h.host.items.audit()).toEqual([]);
});

test("the lamp setting and saved rounds survive release at the tame limit", () => {
  const h = yard(), { rec: me } = player(h), { e, rec } = park(h, me.team, "core:patrol_sedan");
  const dodo = h.host.spawnCreature("core:dodo", 60, 50, 1);
  const tame = h.host.records.byPid.get(h.world.ents.pid[dodo]!)!;
  expect(h.host.taming.give(tame, me, 1)).toBe(true);
  expect(h.host.setSetting("MaxPersonalTamedDinos", "1")).toBe("");
  expect(h.host.taming.full(me.team)).toMatch(/tamed/);
  h.host.urban.setLightMode(e, 2);
  rec.own(ARMS).rounds = 7;
  const slot = emptyBall(h, me);
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  expect(h.host.balls.looseAt(me, slot, 32, 0, 32, 0)).toBe("");
  const v = h.world.ents.vrow[h.host.records.entOf.get(rec.pid)!]!;
  expect([h.world.ents.vehicleLightMode[v], rec.own(ARMS).rounds]).toEqual([2, 7]);
  expect(h.host.taming.count(me.team).ours).toBe(1);
});

test("a vehicle must be eligible, claimed, well, cold, still and free of freight", () => {
  const h = yard(), { rec: me, c } = player(h), slot = emptyBall(h, me), balls = h.host.balls;
  const board = park(h, 0, BOARD_ID), car = park(h, me.team, "core:compact", 45, 32);
  const check = (e: number, why: RegExp) => {
    expect(balls.keepIn(me, slot, e)).toMatch(why);
    expect(h.host.items.inv(me).refOf(slot)).toBe(0);
    expect(h.host.records.entOf.get(h.world.ents.pid[e]!)).toBe(e);
  };
  check(board.e, /cannot/i);
  const nobody = park(h, 0, "core:compact", 54, 32);
  check(nobody.e, /drive/i);
  nobody.rec.team = me.team;
  nobody.rec.claim = { driven: 1, taken: 0, from: 0 };
  expect(h.host.setSetting("VehicleClaimLapseDays", ".000001")).toBe("");
  check(nobody.e, /drive/i);
  expect(nobody.rec.team).toBe(0);
  const other = park(h, me.team + 1, "core:compact", 64, 32);
  check(other.e, /tribe/i);
  car.rec.claim = { driven: 0, taken: h.world.tick, from: other.rec.team };
  h.host.buffs.give(car.rec, h.reg.index.get("core:ball_sick")!);
  check(car.e, /sick/i);
  h.host.buffs.clear(car.rec);
  check(car.e, /hot/i);
  car.rec.claim = null;
  h.world.ents.vz[car.e] = 2;
  check(car.e, /stop/i);
  h.world.ents.vz[car.e] = 0;
  expect(h.host.hitches.couple(car.rec.pid, nobody.rec.pid)).toBe(true);
  check(car.e, /hitch/i);
  expect(h.host.hitches.release(nobody.rec.pid)).toBe(true);
  expect(h.host.hitches.couple(nobody.rec.pid, car.rec.pid)).toBe(true);
  check(car.e, /hitch/i);
  expect(h.host.hitches.release(car.rec.pid)).toBe(true);
  h.host.airSupport.racks.set(1, { id: 1, pid: car.rec.pid, owner: me.pid, team: me.team, open: 0, opening: false, slots: 1, selected: 0 });
  check(car.e, /freight|rack/i);
  h.host.airSupport.racks.clear();
  door(h, c, nobody.e);
  expect(h.host.urban.mount(c, nobody.e)).toBe(RESULT_OK);
  h.run(800);
  expect(c.drive).toBe(nobody.e);
  check(car.e, /seat/i);
});

test("an entry and a jack at its commit tick both keep the car out of a ball", () => {
  const h = yard(), ada = player(h), thief = player(h, "Bea"), { e, rec } = park(h, ada.rec.team);
  const slot = emptyBall(h, ada.rec), theirs = emptyBall(h, thief.rec), balls = h.host.balls, urban = h.host.urban;
  door(h, ada.c, e);
  expect(urban.mount(ada.c, e)).toBe(RESULT_OK);
  expect(urban.hasOccupants(e)).toBe(false);
  expect(balls.keepIn(ada.rec, slot, e)).toMatch(/door|busy/i);
  h.run(800);
  expect(ada.c.drive).toBe(e);
  expect(balls.keepIn(ada.rec, slot, e)).toMatch(/door|busy/i);
  door(h, thief.c, e);
  expect(urban.mount(thief.c, e)).toBe(RESULT_OK);
  const action = urban.occupancy.pending(thief.rec.pid)!;
  expect(action.kind).toBe("carjack");
  h.world.tick = action.dueAt;
  expect(balls.keepIn(ada.rec, slot, e)).toMatch(/door|busy/i);
  urban.beforeStep();
  expect([rec.team, thief.c.drive, ada.c.drive]).toEqual([thief.rec.team, -1, -1]);
  expect(urban.occupancy.occupant(rec.pid, "driver")).toBe(thief.rec.pid);
  expect(balls.keepIn(thief.rec, theirs, e)).toMatch(/hot/i);
  expect([rec.stored, h.host.records.entOf.get(rec.pid), h.host.items.inv(ada.rec).refOf(slot), h.host.items.inv(thief.rec).refOf(theirs)])
    .toEqual([0, e, 0, 0]);
});

test("bodies, shells and walls block release and leave one full ball", () => {
  const mod = fieldsModule(), h = yard({ modules: [mod.def] });
  const ada = player(h), bea = player(h, "Bea"), { e, rec } = park(h, ada.rec.team);
  const slot = emptyBall(h, ada.rec), ents = h.world.ents, at = (entity: number, x: number, z: number) => ents.setPosition(entity, x, 0, z);
  expect(h.host.balls.keepIn(ada.rec, slot, e)).toBe("");
  const blocked = () => {
    expect(h.host.balls.looseAt(ada.rec, slot, 32, 0, 32, 0)).toMatch(/no room/i);
    expect([h.host.items.inv(ada.rec).refOf(slot), h.host.records.entOf.has(rec.pid)]).toEqual([rec.pid, false]);
  };
  at(bea.c.ent, 32, 32);
  blocked();
  at(bea.c.ent, 52, 32);
  const creature = h.host.spawnCreature("core:raptor", 32, 32, 1);
  blocked();
  at(creature, 50, 44);
  const car = park(h, 0);
  blocked();
  at(car.e, 45, 42);
  const fields = mod.heard.m!.fields;
  const shell = fields.raise(strangerShell(32, 1, 32, 3, { owner: bea.rec.team }));
  if (typeof shell !== "number") throw new Error(shell);
  h.run(1000);
  blocked();
  expect(h.host.balls.looseAt(ada.rec, slot, 32, 0, 28.5, 0)).toMatch(/no room/i);
  fields.lower(shell, 60);
  h.run(1000);
  const wall = h.reg.index.get("core:wall")!;
  const ref = h.world.structs.add(wall, 32, h.reg.halfY[wall]!, 28, 0, bea.rec.team, h.reg.maxHp[wall]!);
  blocked();
  h.world.structs.remove(ref);
  at(creature, 32, 34.25);
  expect(vehiclePlaceProblem(h.world, 32, 0, 32, 0, h.reg.vehicle[rec.kind]!, -1, true)).toBe(RESULT_OBSTRUCTED);
  expect(h.host.balls.looseAt(ada.rec, slot, 32, 0, 32, 0)).toBe("");
  const body = h.host.records.entOf.get(rec.pid)!;
  expect(ents.z[body]!).toBeLessThan(32);
  expect(vehiclePlaceProblem(h.world, ents.x[body]!, ents.y[body]!, ents.z[body]!, 0, h.reg.vehicle[rec.kind]!, body)).toBe(RESULT_OK);
});

for (const kind of ["compact", "raptor"]) {
  test(`a released ${kind} cannot shield a shot fired while it was kept`, () => {
    const h = yard(), { rec: me } = player(h), slot = emptyBall(h, me);
    const e = kind === "compact" ? park(h, me.team).e : h.host.spawnCreature("core:raptor", 32, 32, 1);
    const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
    if (kind === "raptor") expect(h.host.taming.give(rec, me, 1)).toBe(true);
    expect(h.host.balls.keepIn(me, slot, e)).toBe("");
    h.run(200);
    const old = h.world.tick - 2, ray = (tick: number) => h.host.combat.castBodies(-1, 27, .6, 32, 1, 0, 0, 10, 0, tick);
    expect(ray(old)).toBe(-1);
    expect(h.host.balls.looseAt(me, slot, 32, 0, 32, 0)).toBe("");
    expect(ray(h.world.tick)).toBe(h.host.records.entOf.get(rec.pid)!);
    expect(ray(old)).toBe(-1);
    expect(ray(h.world.tick - .5)).toBe(-1);
    const body = h.host.records.entOf.get(rec.pid)!, released = h.world.tick;
    h.run(100);
    expect(ray(released)).toBe(body);
    h.world.history.suspend(body);
    expect(ray(old)).toBe(-1);
  });
}

test("a throw over deep water releases the car on the lakebed", () => {
  const h = yard({ map: writeMap(flatMap(2, { seaLevel: 3 })) }), { c, rec: me } = player(h), ents = h.world.ents;
  const { e, rec } = park(h, me.team), slot = emptyBall(h, me);
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  ents.setPosition(c.ent, 32, 3.2, 25);
  c.heldYaw = 0;
  c.heldPitch = -Math.round(Math.atan2(3.2 + 1.62, 7) * 65536 / (2 * Math.PI));
  h.host.balls.click(c, me, slot);
  const back = h.host.records.entOf.get(rec.pid);
  expect(back).toBeDefined();
  expect(h.host.items.inv(me).refOf(slot)).toBe(0);
  expect(ents.y[back!]).toBeCloseTo(h.world.hf.heightAt(ents.x[back!]!, ents.z[back!]!));
  expect(ents.vehicleEngineCondition[ents.vrow[back!]!]).toBe(1);
  h.run(1500);
  expect(ents.vehicleEngineCondition[ents.vrow[back!]!]).toBe(0);
});

test("a sunk car keeps its flooded hull, broken engine, missing panel and fuel", () => {
  const h = yard({ map: writeMap(flatMap(2, { seaLevel: 3 })) }), { rec: me } = player(h), ents = h.world.ents;
  const { e, rec } = park(h, me.team, "core:concept003", 32, 32, { hull: .625, engine: 0 });
  const slot = emptyBall(h, me), v = ents.vrow[e]!;
  h.host.urban.hitPanel(e, 0, 1e6);
  ents.fuel[v] = 8.25;
  ents.vehicleFlooding[v] = .875;
  h.run(1600);
  expect(ents.y[e]!).toBeCloseTo(h.world.hf.heightAt(ents.x[e]!, ents.z[e]!), 1);
  const mechanics = (row: number) => [ents.vehicleHullCondition[row]!, ents.vehicleEngineCondition[row]!,
    ents.vehicleFlooding[row]!, ents.vehicleMissingPanels[row]!, ents.fuel[row]!];
  const saved = mechanics(v);
  expect(saved[0]!).toBeLessThan(1);
  expect(saved[1]).toBe(0);
  expect(saved[2]!).toBeGreaterThan(.8);
  expect(saved[3]! & 1).toBe(1);
  expect(saved[4]).toBe(8.25);
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  expect(h.host.records.entOf.has(rec.pid)).toBe(false);
  h.run(200);
  expect(h.host.balls.looseAt(me, slot, 32, 0, 32, 0)).toBe("");
  expect(mechanics(ents.vrow[h.host.records.entOf.get(rec.pid)!]!)).toEqual(saved);
});

test("water below a compact's intake leaves its engine whole", () => {
  const h = yard({ map: writeMap(flatMap(2, { seaLevel: .2 })) }), { rec: me } = player(h);
  const { e, rec } = park(h, me.team), slot = emptyBall(h, me);
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  expect(h.host.balls.looseAt(me, slot, 32, 0, 32, 0)).toBe("");
  const v = h.world.ents.vrow[h.host.records.entOf.get(rec.pid)!]!;
  h.run(200);
  expect(h.world.ents.vehicleEngineCondition[v]).toBe(1);
});

function deck(h: Harness, top: number) {
  const kind = h.reg.index.get("core:ceiling")!;
  for (const dx of [-3, 0, 3]) for (const dz of [-3, 0, 3]) {
    h.world.structs.add(kind, 32 + dx, top - h.reg.halfY[kind]!, 32 + dz, 0, 0, 100);
  }
}

test("a compact can be released beneath a bridge that clears its roof", () => {
  const h = yard(), { rec: me } = player(h), { e, rec } = park(h, me.team), slot = emptyBall(h, me);
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  deck(h, 1.7 + 2 * h.reg.halfY[h.reg.index.get("core:ceiling")!]!);
  expect(h.host.balls.looseAt(me, slot, 32, 0, 32, 0)).toBe("");
  expect(h.world.ents.y[h.host.records.entOf.get(rec.pid)!]).toBeCloseTo(0);
});

test("a ball sets the wheels on the elevated deck its ray hits", () => {
  const h = yard(), { c, rec: me } = player(h), { e, rec } = park(h, me.team), slot = emptyBall(h, me);
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  deck(h, 3);
  h.world.ents.setPosition(c.ent, 32, 3, 25);
  c.heldYaw = 0; c.heldPitch = -Math.round(Math.atan2(1.62, 7) * 65536 / (2 * Math.PI));
  h.host.balls.click(c, me, slot);
  const body = h.host.records.entOf.get(rec.pid);
  expect(body).toBeDefined();
  h.run(200);
  expect(h.world.ents.y[body!]).toBeCloseTo(3, 1);
});

test("a release moves the real bumper clear of a barred shell", () => {
  const mod = fieldsModule(), h = yard({ modules: [mod.def] }), { rec: me } = player(h);
  const { e, rec } = park(h, me.team), slot = emptyBall(h, me);
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  const shell = mod.heard.m!.fields.raise(strangerShell(35, .42, 36.10, 3, { owner: me.team + 1 }));
  expect(typeof shell).toBe("number");
  h.run(1000);
  expect(h.host.balls.looseAt(me, slot, 32, 0, 32, 0)).toBe("");
  const body = h.host.records.entOf.get(rec.pid)!, spec = h.reg.vehicle[rec.kind]!.spec;
  expect(Math.hypot(h.world.ents.x[body]! + spec.halfWidth - 35, h.world.ents.z[body]! + spec.halfLength - 36.10)).toBeGreaterThanOrEqual(3);
});

test("a released car rests on the same wheel plane as a parked car", () => {
  const slope = flatMap(2), width = Math.sqrt(slope.heights.length), grade = 1 / 16;
  for (let i = 0; i < slope.heights.length; i++) {
    const x = (i % width) * TERRAIN_CELL;
    slope.heights[i] = Math.round(((x - 32) * grade - slope.minY) / slope.stepY);
  }
  const h = yard({ map: writeMap(slope) }), { rec: me } = player(h), ents = h.world.ents;
  const { e, rec } = park(h, me.team), slot = emptyBall(h, me);
  const reference = h.host.spawnVehicle("core:compact", 32, 45, me.team, Math.PI / 2);
  expect(reference).toBeGreaterThanOrEqual(0);
  const pose = (body: number) => {
    const v = ents.vrow[body]!;
    return [ents.y[body], ents.vehiclePitch[v], ents.vehicleRoll[v], ents.vehicleQx[v], ents.vehicleQy[v], ents.vehicleQz[v], ents.vehicleQw[v]];
  };
  expect(ents.vehiclePitch[ents.vrow[reference]!]).toBeCloseTo(Math.atan(grade), 4);
  expect(ents.vehicleRoll[ents.vrow[e]!]).toBeCloseTo(Math.atan(grade), 4);
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  expect(h.host.balls.looseAt(me, slot, 32, 0, 32, 16384)).toBe("");
  const body = h.host.records.entOf.get(rec.pid)!, row = ents.vrow[body]!;
  expect(pose(body)).toEqual(pose(reference));
  expect([ents.vx[body], ents.vy[body], ents.vz[body], ents.vehicleYawRate[row], ents.vehiclePitchRate[row], ents.vehicleRollRate[row]])
    .toEqual([0, 0, 0, 0, 0, 0]);
});

test("the boat meets the water under the thrower's look and floats there", () => {
  const h = yard({ map: writeMap(flatMap(2, { seaLevel: 3 })) }), { c, rec: me } = player(h);
  const { e, rec } = park(h, me.team, "core:boat"), def = h.reg.vehicle[rec.kind]!, slot = emptyBall(h, me);
  if (!isBoatVehicle(def)) throw new Error("Missing boat definition");
  const ents = h.world.ents, surface = 3;
  expect(ents.flags[e]! & F_GROUNDED).toBe(0);
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  ents.setPosition(c.ent, 32, 3.2, 25);
  c.heldYaw = 0;
  c.heldPitch = -Math.round(.22 * 65536 / (2 * Math.PI));
  h.host.balls.click(c, me, slot);
  const body = h.host.records.entOf.get(rec.pid)!;
  expect(body).toBeGreaterThanOrEqual(0);
  expect(ents.y[body]).toBeCloseTo(boatRestY(def.spec, surface), 4);
  expect(ents.z[body]!).toBeCloseTo(25 + (3.2 + 1.62 - surface) / Math.tan(.22), 1);
  h.run(300);
  expect(ents.flags[body]! & F_GROUNDED).toBe(0);
  expect(Math.abs(ents.y[body]! - boatRestY(def.spec, surface))).toBeLessThan(.2);
});

test("a helicopter comes out at rest with its engine and rotor condition", () => {
  const h = yard(), { rec: me } = player(h), ents = h.world.ents;
  const { e, rec } = park(h, me.team, "core:helicopter", 32, 35, { engine: .5, rotor: .75 });
  const slot = emptyBall(h, me), row = ents.vrow[e]!;
  ents.vehicleRotorRpm[row] = 150;
  expect(h.host.balls.keepIn(me, slot, e)).toMatch(/stop/i);
  ents.vehicleRotorRpm[row] = 0;
  ents.vehicleYawRate[row] = .5;
  expect(h.host.balls.keepIn(me, slot, e)).toMatch(/stop/i);
  ents.vehicleYawRate[row] = 0;
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  expect(h.host.balls.looseAt(me, slot, 32, 0, 35, 32768)).toBe("");
  const body = h.host.records.entOf.get(rec.pid)!, v = ents.vrow[body]!;
  expect([ents.yaw[body], ents.vehicleEngineCondition[v], ents.vehicleRotorCondition[v], ents.vehicleEngineOn[v], ents.vehicleRotorRpm[v]])
    .toEqual([32768, .5, .75, 0, 0]);
  expect(ents.flags[body]! & F_GROUNDED).toBeTruthy();
});

test("a chilled survivor cannot let a car out until the chill passes, and it comes out well", () => {
  const h = yard(), { rec: me } = player(h), { e, rec } = park(h, me.team), slot = emptyBall(h, me);
  const sick = h.reg.index.get("core:ball_sick")!, chill = h.reg.index.get("core:ball_chill")!;
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  h.host.buffs.give(me, chill);
  // Refused while chilled, the time left named, and the car still kept.
  expect(h.host.balls.looseAt(me, slot, 32, 0, 32, 0)).toMatch(/^You are ball chilled: a vehicle comes out of its ball only once that has passed, in (300|299) s\.$/);
  expect([rec.stored > 0, h.host.records.entOf.has(rec.pid), h.host.items.inv(me).refOf(slot)]).toEqual([true, false, rec.pid]);
  // The chill gone, it comes out, not sick, and chills the survivor as any loosing does.
  h.host.buffs.take(me, chill);
  expect(h.host.balls.looseAt(me, slot, 32, 0, 32, 0)).toBe("");
  expect([h.host.records.entOf.has(rec.pid), h.host.buffs.has(rec, sick), h.host.buffs.has(me, chill)]).toEqual([true, false, true]);
});

test("a sick car refuses a ball and a driver and takes more harm in a ram", () => {
  const h = yard(), { c, rec: me, session } = player(h), { e, rec } = park(h, me.team), slot = emptyBall(h, me);
  const sick = h.reg.index.get("core:ball_sick")!, ents = h.world.ents;
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  expect(h.host.balls.looseAt(me, slot, 32, 0, 32, 0)).toBe("");
  const body = h.host.records.entOf.get(rec.pid)!;
  // No loosing sickens a car now; an admin's buff still can, and it acts as before.
  h.host.buffs.give(rec, sick);
  expect([h.host.buffs.has(rec, sick), rec.out, h.host.survival.value(rec, V_TORPOR)]).toEqual([true, false, 0]);
  expect(h.host.balls.keepIn(me, slot, body)).toMatch(/sick/i);
  door(h, c, body);
  expect(h.host.urban.mount(c, body)).toBe(RESULT_DENIED);
  h.run(100);
  expect(session.log.some(line => /ball sick/i.test(line.text))).toBe(true);
  const other = park(h, me.team + 1, "core:compact", 54, 32);
  const health = () => h.host.survival.value(rec, V_HEALTH);
  const party = (entity: number, deltaSpeed: number) => ({
    entity, handle: ents.handleOf(entity), pid: ents.pid[entity]!, vehicle: true,
    driverPid: 0, driverHandle: 0, mass: 1100, deltaSpeed,
  });
  const ram = () => {
    const before = health();
    h.host.urban.collisionPair({
      tick: h.world.tick, a: party(body, 7), b: party(other.e, 0), x: 32, y: .5, z: 33, nx: 0, ny: 0, nz: 1,
      signedClosingSpeed: 7, relativeSpeed: 7, impulse: 7700, fresh: true, protectedA: false, protectedB: false,
      rotorA: false, rotorB: false, propellerA: false, propellerB: false, hazardFreshA: false, hazardFreshB: false,
    });
    h.host.urban.beforeStep();
    return before - health();
  };
  const sickDamage = ram();
  h.host.buffs.clear(rec);
  const normalDamage = ram();
  expect(normalDamage).toBeGreaterThan(0);
  expect(sickDamage / normalDamage).toBeCloseTo((h.reg.defs[sick] as { taken: number }).taken);
  door(h, c, body);
  expect(h.host.urban.mount(c, body)).toBe(RESULT_OK);
  h.run(800);
  expect(h.host.urban.occupancy.control(rec.pid)?.actor).toBe(me.pid);
  h.host.buffs.give(rec, sick);
  expect(h.host.urban.occupancy.control(rec.pid)?.actor).toBe(0);
});

test("a kept car's claim clocks wait through a save and a change of owner", () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-vehicle-ball-")), dbPath = join(dir, "world.db");
  let h = yard({ dbPath });
  try {
    const ada = player(h), bea = player(h, "Bea"), { e, rec } = park(h, ada.rec.team), slot = emptyBall(h, ada.rec);
    const pid = rec.pid;
    rec.claim = { taken: h.world.tick - 1, from: bea.rec.team, driven: h.world.tick - 2 };
    expect(h.host.setSetting("StolenVehicleHotMinutes", "0")).toBe("");
    expect(h.host.balls.keepIn(ada.rec, slot, e)).toBe("");
    const saved = rec.stored, stamp = { ...rec.claim };
    h.host.shutdown();
    current = undefined;
    h = yard({ dbPath });
    const back = h.host.records.byPid.get(pid)!, owner = h.host.records.byPid.get(ada.rec.pid)!;
    expect(h.host.records.entOf.has(pid)).toBe(false);
    expect([back.stored, back.claim, h.host.items.inv(owner).refOf(slot)]).toEqual([saved, stamp, pid]);
    const receiver = player(h, "Cyd"), hand = h.host.items.inv(receiver.rec).item.indexOf(0);
    expect(h.host.items.move(owner, slot, receiver.rec, hand, 1)).toBe(1);
    h.world.tick += 4 * 86400 * TICK_RATE;
    expect(h.host.claims.hot(back)).toBe(true);
    expect(h.host.claims.teamOf(back)).toBe(owner.team);
    expect(h.host.balls.looseAt(receiver.rec, hand, 32, 0, 32, 0)).toBe("");
    const body = h.host.records.entOf.get(pid)!;
    expect([back.team, h.world.ents.team[body], back.claim, h.host.claims.hot(back)])
      .toEqual([receiver.rec.team, receiver.rec.team, { taken: 0, from: 0, driven: h.world.tick - 2 }, false]);
  } finally {
    current?.host.shutdown();
    current = undefined;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resume mends a duplicate body and waits for room to return an orphan", () => {
  const lines: string[] = [];
  const h = yard({ log: line => lines.push(line) }), { rec: me } = player(h), { e, rec } = park(h, me.team), slot = emptyBall(h, me);
  const ents = h.world.ents;
  rec.stored = h.world.tick;
  expect(h.host.items.turn(me, slot, h.reg.index.get("core:soul_ball_full")!, rec.pid)).toBe(true);
  h.host.balls.resume();
  expect([rec.stored, h.host.records.entOf.get(rec.pid), h.host.items.inv(me).refOf(slot), h.host.items.inv(me).item[slot]])
    .toEqual([0, e, 0, h.reg.index.get("core:soul_ball")]);
  const orphan = park(h, me.team, "core:compact", 42, 32), row = ents.vrow[orphan.e]!;
  ents.fuel[row] = 3.75;
  h.host.balls.stow(orphan.rec, orphan.e);
  expect(h.host.records.entOf.has(orphan.rec.pid)).toBe(false);
  const pose = [orphan.rec.x, orphan.rec.y, orphan.rec.z, orphan.rec.yaw];
  const blocker = park(h, 0, "core:compact", 42, 32), since = orphan.rec.stored;
  h.host.balls.resume();
  expect(h.host.records.entOf.has(orphan.rec.pid)).toBe(false);
  expect(orphan.rec.stored).toBe(since);
  expect(lines.some(line => line.includes(String(orphan.rec.pid)) && /room/i.test(line))).toBe(true);
  ents.setPosition(blocker.e, 52, 0, 32);
  h.host.balls.resume();
  const back = h.host.records.entOf.get(orphan.rec.pid)!;
  expect([ents.x[back], ents.y[back], ents.z[back], ents.yaw[back]]).toEqual(pose);
  expect([orphan.rec.stored, ents.fuel[ents.vrow[back]!], h.host.urban.occupancy.control(orphan.rec.pid)?.hostHandle])
    .toEqual([0, 3.75, ents.handleOf(back)]);
});

test("an expired ball loses the named car and leaves an empty ball", () => {
  const h = yard(), { rec: me, session } = player(h), { e, rec } = park(h, me.team), slot = emptyBall(h, me);
  rec.name = "June";
  expect(h.host.balls.keepIn(me, slot, e)).toBe("");
  const inv = h.host.items.inv(me);
  inv.spoilAt[slot] = h.world.tick + TICK_RATE;
  h.run(2200);
  expect([h.host.records.byPid.has(rec.pid), h.host.records.entOf.has(rec.pid), h.host.balls.lost]).toEqual([false, false, 1]);
  expect([inv.total(h.reg.index.get("core:soul_ball_full")!), inv.total(h.reg.index.get("core:soul_ball")!)]).toEqual([0, 1]);
  expect(session.log.some(line => /June was lost/i.test(line.text))).toBe(true);
});
