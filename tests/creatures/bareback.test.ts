// Riding with no saddle (planning/workstreams/bareback.md): the seats a tame has are its saddle's, or with no saddle its
// species' own. Until a species of the game's has seats, stand-ins do (tests/fixtures/bareback.ts): a Raptor and a
// Pteranodon no saddle is made for, and a Parasaur that keeps its saddle.

import { expect, test } from "bun:test";
import { seatWords } from "../../client/core/seat-notice.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { anchorFrame, mountSeats, SEAT_FLOATS } from "../../shared/anim/seat.ts";
import type { Def } from "../../shared/content/defs.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { BOX_SELF, CMD_OPEN, CMD_SADDLE, RESULT_BUSY, RESULT_NOT_YOURS, RESULT_OK, RESULT_SHORT } from "../../shared/net/protocol.ts";
import { BTN_JUMP, BTN_USE, MODE_FLYER, MODE_WALK } from "../../shared/sim/character.ts";
import { F_GROUNDED, GEAR_WORN } from "../../shared/sim/entities.ts";
import { V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { PARASAUR_SEATS, PTERANODON_SEATS, RAPTOR_SEATS, barebackRegistry } from "../fixtures/bareback.ts";
import type { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { BAD_LINK, camp, creature, drawn, id, look, pilot, pos, press, put, record, ride, screen, send, survivor, tame, tap, until, use, walk, type Body } from "../kit/kit.ts";

const core = coreRegistry();
const reg = barebackRegistry();

/** Puts a creature under, as a tranquilliser would. */
function knockOut(h: Harness, body: Body): void {
  h.host.survival.add(body.rec, V_TORPOR, body.rec.vitals!.max[V_TORPOR]! / 1e6 + 1);
  h.run(300);
}

/** The health a 60 point blow to its body takes from a creature. */
function blow(h: Harness, body: Body): number {
  const at = pos(h, body.e), before = h.host.survival.value(body.rec, V_HEALTH);
  h.host.combat.land({ by: null, x: at.x, z: at.z, item: 0, base: 60, type: 0, quality: 1, draw: 1, attack: 1, torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0 }, body.e, 2, at.x, at.y + 1, at.z, 3);
  return before - h.host.survival.value(body.rec, V_HEALTH);
}

/** Presses use to get off, and waits until the client knows it. */
function getOff(h: Harness, s: ClientSession): void {
  press(h, s, BTN_USE);
  const off = (): boolean => s.driving < 0 && h.world.ents.seat[h.ent(s)] === 0;
  until(h, off);
}

test("the seats a tame has are its saddle's, or with no saddle its species' own", () => {
  const [raptor, parasaur, trike] = [id("raptor"), id("parasaur"), id("trike")];
  expect([mountSeats(reg, raptor, 0), mountSeats(reg, id("pteranodon"), 0), mountSeats(reg, parasaur, 0)]).toEqual([RAPTOR_SEATS, PTERANODON_SEATS, PARASAUR_SEATS]);
  // Saddled, a species with both has its saddle's seats. A species with none of its own has none unsaddled.
  const worn = (r: typeof reg, kind: number, saddle: string): boolean => mountSeats(r, kind, id(saddle)) === r.saddleSeats[id(saddle)]!;
  expect([worn(reg, parasaur, "saddle_parasaur"), mountSeats(reg, parasaur, id("saddle_parasaur"))!.map((s) => s.id)]).toEqual([true, ["rider"]]);
  expect([mountSeats(reg, trike, 0), worn(reg, trike, "saddle_trike")]).toEqual([null, true]);
  // The game's own Raptor and Trike take a saddle and have no seats of their own.
  expect([mountSeats(core, raptor, 0), mountSeats(core, trike, 0), worn(core, raptor, "saddle_raptor")]).toEqual([null, null, true]);
});

test("a species' seats are checked as a saddle's are; only a creature may have them", () => {
  const faults = (species: string, more: object): string[] => compileContent(CORE_CONTENT.map((d): Def => (d.type === "species" && d.id === species ? ({ ...d, ...more } as Def) : d))).errors;
  expect(faults("core:raptor", { seats: RAPTOR_SEATS })).toEqual([]);
  expect(faults("core:raptor", { seats: RAPTOR_SEATS.slice(1) })).toEqual(["core:raptor: a species must have one driver seat"]);
  expect(faults("core:raptor", { seats: [] })).toEqual(["core:raptor: a species has 1 to 16 seats"]);
  expect(faults("core:raptor", { seats: [{ ...RAPTOR_SEATS[0]!, door: 0 }] })).toEqual(["core:raptor: invalid species seat"]);
  // A rider's hands and feet go on sockets of the seat's rig, as a saddle's do.
  expect(faults("core:parasaur", { seats: PARASAUR_SEATS })).toEqual([]);
  expect(faults("core:parasaur", { seats: [{ ...PARASAUR_SEATS[0]!, socket: undefined }] })).toEqual(["core:parasaur: invalid species rider sockets"]);
  expect(faults("core:survivor", { seats: RAPTOR_SEATS })).toEqual(['core:survivor: class species/survivor may not declare "seats"']);
});

test("a tribe member rides a bareback tame; a stranger and a wild one are refused", () => {
  const { h, ada, me, at } = camp({ registry: reg });
  const ents = h.world.ents, riding = h.host.riding;
  const mine = tame(h, ada, "raptor");
  expect([mine.rec.team, mine.rec.saddle, ents.gears.get(mine.e)?.[GEAR_WORN] ?? 0]).toEqual([me.team, 0, 0]);
  const bob = survivor(h, "bob", { at: { x: at.x - 2, z: at.z + 3 } });
  expect([use(h, bob, mine.e), bob.driving, ents.seat[h.ent(bob)], riding.mount(h.client(bob)!, mine.e)]).toEqual([-1, -1, 0, RESULT_NOT_YOURS]);
  const wild = creature(h, "raptor", { x: at.x + 5, z: at.z + 2 });
  use(h, ada, wild.e);
  expect([wild.rec.team, ada.driving, riding.mount(h.client(ada)!, wild.e)]).toEqual([0, -1, RESULT_NOT_YOURS]);

  ride(h, ada, mine.e);
  const rider = h.ent(ada);
  expect([ada.driving, h.client(ada)!.drive, ents.seat[rider], ents.seatSlot[rider], ents.driven[mine.e], riding.riderOf(mine.e)]).toEqual([mine.e, mine.e, mine.e + 1, 1, 1, me]);
  // She sits over its back. A ray from her side finds her there, and one lower finds her mount.
  h.run(500);
  expect(Math.hypot(ents.x[rider]! - ents.x[mine.e]!, ents.z[rider]! - ents.z[mine.e]!)).toBeLessThan(1);
  expect(ents.y[rider]! - ents.y[mine.e]!).toBeGreaterThan(0.3);
  const ray = (up: number): number => h.host.combat.castBodies(h.ent(bob), ents.x[rider]! - 12, ents.y[rider]! + up, ents.z[rider]!, 1, 0, 0, 40);
  expect([ray(0.75), ray(0.8), ray(0.4)]).toEqual([rider, rider, mine.e]);
  // Her keys walk it, with nothing corrected.
  expect(walk(h, ada, { x: at.x, z: at.z + 25 })).toBe(true);
  expect([pos(h, mine.e).z > at.z + 24, ada.stats.corrections]).toEqual([true, 0]);
  getOff(h, ada);
  const beside = Math.hypot(ents.x[rider]! - ents.x[mine.e]!, ents.z[rider]! - ents.z[mine.e]!);
  expect([ada.driving, h.client(ada)!.drive, ents.seat[rider], ents.driven[mine.e], beside > 0.8 && beside < 2.2]).toEqual([-1, -1, 0, 0, true]);
});

test("a passenger sits the second seat and weighs on the mount; a third finds no seat", () => {
  const { h, ada } = camp({ registry: reg, tribe: "Riders" });
  const ents = h.world.ents, riding = h.host.riding;
  const mine = tame(h, ada, "raptor");
  const [bob, cy] = ["bob", "cy"].map((name, i) => survivor(h, name, { at: { x: pos(h, mine.e).x - 2, z: pos(h, mine.e).z - 1 + 2 * i }, tribe: "Riders" })) as [ClientSession, ClientSession];
  ride(h, ada, mine.e);
  const empty = mine.rec.carryWeight![0];
  ride(h, bob, mine.e);
  expect([ents.seatSlot[h.ent(ada)], ents.seatSlot[h.ent(bob)], bob.driving, h.client(bob)!.drive, riding.riders(mine.e).length]).toEqual([1, 2, -1, -1, 2]);
  // On no socket, the passenger sits at its seat's anchor, turned as the mount faces.
  const frame = new Float64Array(SEAT_FLOATS), seated = h.ent(bob);
  anchorFrame(RAPTOR_SEATS[1]!.anchor, ents.x[mine.e]!, ents.y[mine.e]!, ents.z[mine.e]!, (ents.yaw[mine.e]! / 65536) * Math.PI * 2, frame);
  expect(Math.hypot(ents.x[seated]! - frame[0]!, ents.y[seated]! - frame[1]!, ents.z[seated]! - frame[2]!)).toBeLessThan(1e-3);
  // What he carries weighs on it.
  h.say(bob, "give core:stone 100");
  h.run(200);
  expect(mine.rec.carryWeight![0] - empty).toBeCloseTo(100 * reg.weight[id("stone")]! * reg.riderWeight[mine.rec.kind]!, 3);
  expect([riding.mount(h.client(cy)!, mine.e), use(h, cy, mine.e), ents.seat[h.ent(cy)]]).toEqual([RESULT_BUSY, RESULT_BUSY, 0]);
  // The rider off, the passenger stays on and nobody steers.
  getOff(h, ada);
  expect([riding.riderOf(mine.e), ents.seat[seated], ents.driven[mine.e], riding.occupied(mine.e)]).toEqual([null, mine.e + 1, 0, true]);
});

test("a species that takes a saddle is still not ridden without one", () => {
  for (const [registry, species] of [[reg, "trike"], [core, "raptor"]] as const) {
    const { h, ada } = camp({ registry });
    const mine = tame(h, ada, species);
    // The use key opens its inventory, and asked outright the server says it has no saddle.
    expect([use(h, ada, mine.e), ada.driving, ada.open !== null, h.host.riding.mount(h.client(ada)!, mine.e)]).toEqual([-1, -1, true, RESULT_SHORT]);
  }
  expect(seatWords(RESULT_SHORT, "creature")).toBe("It has no saddle");
});

test("a bareback mount knocked out or killed puts its rider off", () => {
  const { h, ada, at } = camp({ registry: reg });
  const ents = h.world.ents;
  const first = tame(h, ada, "raptor");
  ride(h, ada, first.e);
  knockOut(h, first);
  expect([first.rec.out, ada.driving, h.client(ada)!.drive, ents.seat[h.ent(ada)], h.host.riding.dismounted]).toEqual([true, -1, -1, 0, 1]);
  expect(Math.abs(ents.y[h.ent(ada)]! - at.y)).toBeLessThan(0.1);
  // It is not got onto while it is out.
  expect([use(h, ada, first.e), ada.driving]).toEqual([-1, -1]);
  put(h, ada, { x: at.x + 8, z: at.z });
  const second = tame(h, ada, "raptor");
  ride(h, ada, second.e);
  h.host.survival.add(second.rec, V_HEALTH, -1e9);
  h.run(300);
  // Its record goes with it; she is off it and alive.
  expect([h.host.records.byPid.has(second.rec.pid), ada.driving, ents.seat[h.ent(ada)], record(h, ada).dead, h.host.riding.dismounted]).toEqual([false, -1, 0, false, 2]);
});

test("seats and a saddle: its own seats bare, the saddle's seat and armour saddled", () => {
  const { h, ada } = camp({ registry: reg, tribe: "Riders" });
  const ents = h.world.ents, riding = h.host.riding, saddle = id("saddle_parasaur");
  const mine = tame(h, ada, "parasaur");
  const bob = survivor(h, "bob", { at: { x: pos(h, mine.e).x - 2.5, z: pos(h, mine.e).z }, tribe: "Riders" });
  // Bare, a blow lands whole, and two ride.
  expect(blow(h, mine)).toBeCloseTo(60, 1);
  ride(h, ada, mine.e);
  ride(h, bob, mine.e);
  expect([ents.seatSlot[h.ent(ada)], ents.seatSlot[h.ent(bob)]]).toEqual([1, 2]);
  // No saddle goes on while anyone sits on it.
  h.say(ada, "give core:saddle_parasaur 1");
  expect(send(h, ada, CMD_OPEN, (w) => w.u32(mine.e))).toBe(RESULT_OK);
  const fit = (): number => send(h, ada, CMD_SADDLE, (w) => (w.bits(BOX_SELF, 1), w.varint(ada.inventory!.item.indexOf(saddle)), w.u16(saddle)));
  expect([fit(), mine.rec.saddle]).toEqual([RESULT_BUSY, 0]);
  getOff(h, bob);
  getOff(h, ada);
  expect([fit(), mine.rec.saddle]).toEqual([RESULT_OK, saddle]);
  // Saddled, it has the saddle's one seat, and the saddle's 25 halves the blow.
  h.run(200);
  ride(h, ada, mine.e);
  expect([ents.seatSlot[h.ent(ada)], riding.mount(h.client(bob)!, mine.e), ents.seat[h.ent(bob)]]).toEqual([1, RESULT_BUSY, 0]);
  expect(blow(h, mine)).toBeCloseTo(30, 1);
});

test("one of the world's people gets onto a wild creature by its species' seats", () => {
  const { h, at } = camp({ registry: reg });
  const riding = h.host.riding, ents = h.world.ents;
  const raptor = creature(h, "raptor", { x: at.x + 5, z: at.z }), trike = creature(h, "trike", { x: at.x - 8, z: at.z });
  const [near, far] = [h.host.spawnCreature("core:civilian", at.x + 3.5, at.z, 1), h.host.spawnCreature("core:civilian", at.x - 5, at.z, 1)];
  expect(riding.seatNpc(near, raptor.e)).toBe(RESULT_OK);
  h.run(300);
  expect([riding.mountOf(near), ents.seatSlot[near]]).toEqual([raptor.e, 1]);
  expect(riding.alightNpc(near)).toBe(RESULT_OK);
  h.run(300);
  expect([riding.mountOf(near), ents.seat[near]]).toEqual([-1, 0]);
  // A Trike with no saddle seats nobody.
  expect(riding.seatNpc(far, trike.e)).toBe(RESULT_SHORT);
});

/** A Pteranodon ridden up and forward for four seconds, then let down: where it was in the air and where it landed. */
function flight(bare: boolean): number[] {
  const { h, ada, at } = camp(bare ? { registry: reg } : {});
  const from = h.world.tick;
  const mine = tame(h, ada, "pteranodon", { saddled: !bare });
  // Both are got onto at the same tick, however long the saddling took.
  const rested = (): boolean => h.world.tick >= from + 90;
  until(h, rested);
  ride(h, ada, mine.e);
  const p = pilot(h, ada), ents = h.world.ents;
  [p.yaw, p.pitch, p.moveZ, p.buttons] = [0, 0.4, 1, BTN_JUMP];
  h.run(4000);
  const up = [ents.mode[mine.e]!, ents.x[mine.e]!, ents.y[mine.e]! - at.y, ents.z[mine.e]!];
  [p.pitch, p.moveZ, p.buttons] = [0, 0, 0];
  h.run(6000);
  const down = [ents.mode[mine.e]!, ents.flags[mine.e]! & F_GROUNDED, ents.x[mine.e]!, ents.y[mine.e]! - at.y, ents.z[mine.e]!, ents.seat[h.ent(ada)]! - mine.e, mine.rec.saddle === 0 ? 1 : 0];
  h.host.shutdown();
  return [...up, ...down];
}

test("a Pteranodon ridden bareback takes off, flies and lands as a saddled one does", () => {
  const bare = flight(true), saddled = flight(false);
  expect([bare[0], bare[2]! > 8, bare[3]! - bare[8]! < 0, bare[4], bare[5], Math.abs(bare[7]!) < 0.05, bare[9]]).toEqual([MODE_FLYER, true, true, MODE_WALK, F_GROUNDED, true, 1]);
  // The same keys take both to the same places, tick for tick; only the saddle differs.
  expect(bare.slice(0, 10)).toEqual(saddled.slice(0, 10));
  expect([bare[10], saddled[10]]).toEqual([1, 0]);
});

test("on a poor link, riding and flying bareback are never corrected", () => {
  for (const species of ["raptor", "pteranodon"]) {
    const { h, ada } = camp({ registry: reg, link: BAD_LINK });
    const mine = tame(h, ada, species);
    h.run(1000);
    const settled = [ada.stats.corrections, ada.stats.stateCorrections];
    ride(h, ada, mine.e);
    const p = pilot(h, ada), ents = h.world.ents, flies = species === "pteranodon";
    [p.yaw, p.pitch, p.moveZ, p.buttons] = [0, flies ? 0.4 : 0, 1, flies ? BTN_JUMP : 0];
    h.run(4000);
    expect(ents.mode[mine.e]).toBe(flies ? MODE_FLYER : MODE_WALK);
    [p.pitch, p.moveZ, p.buttons] = [0, 0, 0];
    h.run(flies ? 6000 : 1500);
    // Come to rest, the client has its mount where the server has it.
    expect([ents.mode[mine.e], Math.hypot(ada.own.x - ents.x[mine.e]!, ada.own.y - ents.y[mine.e]!, ada.own.z - ents.z[mine.e]!) < 0.05]).toEqual([MODE_WALK, true]);
    getOff(h, ada);
    p.moveZ = 1;
    h.run(1500);
    expect([species, ada.driving, ada.stats.corrections - settled[0]!, ada.stats.stateCorrections - settled[1]!]).toEqual([species, -1, 0, 0]);
    h.host.shutdown();
  }
});

test("the whole client words a bareback tame's prompt and draws its rider seated", () => {
  const { h, ada, at } = camp({ registry: reg, screen: true, tribe: "Riders" });
  const view = screen(h, ada), app = view.app, ents = h.world.ents;
  const prompt = (e: number): string => (look(h, ada, e), app.hud.prompt);
  /** A tame, and the panel that asks its name shut. */
  const unnamed = (species: string, x: number, z: number): Body => {
    const made = tame(h, ada, species, { at: { x, z } });
    tap(h, view, "Escape");
    return made;
  };
  // A tame that takes a saddle and wears none has no ride in its prompt; a wild bareback one has none either.
  const trike = unnamed("trike", at.x - 4, at.z + 4);
  const wild = creature(h, "raptor", { x: at.x + 3, z: at.z - 3 });
  expect([prompt(trike.e).includes("ride"), prompt(wild.e).includes("ride")]).toEqual([false, false]);
  const mine = unnamed("raptor", at.x, at.z + 3);
  expect(prompt(mine.e)).toBe("E  ride the raptor    hold E  options");
  // Its steering seat taken, the prompt offers the passenger's; both taken, it says so.
  const bob = survivor(h, "bob", { at: { x: at.x - 2, z: at.z + 3 }, tribe: "Riders" });
  ride(h, bob, mine.e);
  expect(prompt(mine.e)).toBe("E  ride the raptor as a passenger    hold E  options");
  const cy = survivor(h, "cy", { at: { x: at.x + 2, z: at.z + 3 }, tribe: "Riders" });
  ride(h, cy, mine.e);
  expect(prompt(mine.e)).toBe("Every seat is taken    hold E  options");
  // They get off and stand clear of her look. She gets on by the key.
  for (const [s, dx] of [[cy, 6], [bob, 8]] as const) {
    getOff(h, s);
    put(h, s, { x: at.x + dx, z: at.z });
  }
  look(h, ada, mine.e);
  tap(h, view, "KeyE");
  const on = (): boolean => ada.driving === mine.e;
  expect(until(h, on)).toBe(true);
  h.run(500);
  // The mount is drawn as her own body, with no saddle, from behind.
  const scene = app.scene!, own = scene.own!, seat = new Float64Array(SEAT_FLOATS);
  expect([own.kind, own.id, own.gear[GEAR_WORN], scene.skip, own.firstPerson, drawn(view, "core:raptor") > 0]).toEqual([id("raptor"), mine.e, 0, mine.e, false, true]);
  expect(Math.hypot(app.cam.x - ada.own.x, app.cam.y - ada.own.y, app.cam.z - ada.own.z)).toBeGreaterThan(2);
  // The seat the client draws her in is the species' first, where the server has her.
  expect(scene.characters.seat(own.kind, own.x, own.y, own.z, own.yaw, own.state, own.tick, seat, 1, undefined, 0)).toBe(true);
  const rider = h.ent(ada);
  expect(Math.hypot(seat[0]! - ents.x[rider]!, seat[1]! - ents.y[rider]!, seat[2]! - ents.z[rider]!)).toBeLessThan(0.35);
  h.host.shutdown();
});
