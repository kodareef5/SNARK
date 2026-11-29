import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RemoteSample } from "../../client/core/session.ts";
import { vehiclePrompt } from "../../client/core/vehicle-prompt.ts";
import { BOARD_ID, BOARD_KIT } from "../../content/vehicles/skateboard.ts";
import { hitchedPose } from "../../server/air-cargo-space.ts";
import { COMP_CAST } from "../../server/cast/host.ts";
import { DRIP_TICKS } from "../../server/experience.ts";
import type { Client } from "../../server/game.ts";
import { rebaseTicks } from "../../server/persist/codec.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { makeHandle } from "../../shared/ids.ts";
import { RESULT_BUSY, RESULT_NOT_YOURS, RESULT_OK } from "../../shared/net/protocol.ts";
import type { WheelVehicleDefinition } from "../../shared/sim/vehicle.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { until } from "../kit/kit.ts";

const map = writeMap(flatMap(2));
function yard(dbPath?: string) {
  return new Harness({}, 1, 30, { dev: true, clips: NO_CLIPS, rigs: [], map, dbPath });
}

function joinPlayer(h: Harness, name: string) {
  const session = h.join(name);
  h.run(400);
  const client = h.client(session)!;
  return { session, client, rec: h.host.records.byPid.get(client.pid)! };
}

function park(h: Harness, team = 0, kind = "core:compact", z = 32) {
  const e = h.host.spawnVehicle(kind, 32, z, team, 0);
  expect(e).toBeGreaterThanOrEqual(0);
  return { e, rec: h.host.records.byPid.get(h.world.ents.pid[e]!)! };
}

function atDoor(h: Harness, actor: number, car: number, slot = 0) {
  const ents = h.world.ents, def = h.reg.vehicle[ents.kind[car]!]!, at = [0, 0, 0];
  const seat = def.seats[slot]!;
  h.host.urban.door(car, seat, h.reg.bodyRadius[ents.kind[actor]!]!, at);
  ents.setPosition(actor, at[0]! + Math.sign(seat.entry[0]) * .55, at[1]!, at[2]! + .35);
  ents.vx[actor] = ents.vy[actor] = ents.vz[actor] = 0;
  h.world.history.discontinuity(actor);
}

function drive(h: Harness, c: Client, car: number) {
  atDoor(h, c.ent, car);
  expect(h.host.urban.mount(c, car)).toBe(RESULT_OK);
  until(h, () => c.drive === car, 3);
  expect(c.drive).toBe(car);
}

function leaveCar(h: Harness, c: Client) {
  h.host.urban.dismount(c);
  h.run(1100);
  expect(c.drive).toBe(-1);
  h.world.ents.setPosition(c.ent, 48, 0, 48);
  h.world.history.discontinuity(c.ent);
}

function clearDoor(h: Harness, c: Client, x: number) {
  expect(until(h, () => !h.host.falls.isDown(c.ent), 5)).toBe(true);
  h.world.ents.setPosition(c.ent, x, 0, 48);
  h.world.history.discontinuity(c.ent);
}

test("a survivor claims a street car at the wheel and earns no tame count or drip", () => {
  const h = yard();
  try {
    const ada = joinPlayer(h, "Ada"), passenger = joinPlayer(h, "Bea");
    const { e, rec } = park(h), before = h.host.taming.count(ada.rec.team);
    atDoor(h, passenger.client.ent, e, 1);
    expect(h.host.urban.mount(passenger.client, e)).toBe(RESULT_OK);
    h.run(800);
    expect(h.world.ents.seatSlot[passenger.client.ent]).toBe(2);
    expect(rec.claim).toBeNull();
    expect(rec.team).toBe(0);
    drive(h, ada.client, e);
    expect([rec.team, h.world.ents.team[e]]).toEqual([ada.rec.team, ada.rec.team]);
    expect(rec.claim?.driven).toBeGreaterThan(0);
    expect(h.host.claims.hot(rec)).toBe(false);
    expect(h.host.taming.count(ada.rec.team)).toEqual(before);

    expect(h.host.setSetting("GenericXPMultiplier", "1")).toBe("");
    h.world.tick += DRIP_TICKS - (h.world.tick - rec.pid + 1) % DRIP_TICKS;
    const xp = rec.xp;
    h.server.tick();
    expect(h.world.tick % DRIP_TICKS).toBe(rec.pid % DRIP_TICKS);
    expect(rec.xp).toBe(xp);
  } finally { h.host.shutdown(); }
});

test("a civilian can drive a street car without claiming it", () => {
  const h = yard();
  try {
    joinPlayer(h, "Ada");
    const { e, rec } = park(h), npc = h.host.spawnCreature("core:civilian", 34, 32, 1);
    atDoor(h, npc, e);
    expect(h.host.urban.seatNpc(npc, e)).toBe(RESULT_OK);
    h.run(800);
    expect(h.world.ents.seatSlot[npc]).toBe(1);
    expect(rec.team).toBe(0);
    expect(rec.claim).toBeNull();
  } finally { h.host.shutdown(); }
});

test("each theft renews the hot time until the first tribe takes its car back", () => {
  const h = yard();
  try {
    const ada = joinPlayer(h, "Ada"), bea = joinPlayer(h, "Bea"), cyd = joinPlayer(h, "Cyd");
    expect(h.host.tribes.create(ada.rec, "Larks")).toBe("");
    const { e, rec } = park(h, ada.rec.team);
    const log = h.host.tribes.logOf(ada.rec.team).length;
    drive(h, bea.client, e);
    const first = rec.claim!.taken;
    expect([rec.team, rec.claim!.from, rec.claim!.driven]).toEqual([bea.rec.team, ada.rec.team, 0]);
    expect(h.host.claims.hot(rec)).toBe(true);
    expect(h.host.tribes.logOf(ada.rec.team)).toHaveLength(log + 1);
    expect(until(h, () => bea.session.log.some(line => /10 min/i.test(line.text)), 1)).toBe(true);
    drive(h, cyd.client, e);
    expect(bea.client.drive).toBe(-1);
    expect(rec.team).toBe(cyd.rec.team);
    expect(rec.claim!.from).toBe(ada.rec.team);
    expect(rec.claim!.taken).toBeGreaterThan(first);

    const now = h.world.tick;
    h.world.tick = rec.claim!.taken + 10 * 60 * TICK_RATE - 1;
    expect(h.host.claims.hot(rec)).toBe(true);
    h.world.tick++;
    expect(h.host.claims.hot(rec)).toBe(false);
    h.world.tick = now;
    clearDoor(h, bea.client, 48);
    drive(h, ada.client, e);
    expect(rec.team).toBe(ada.rec.team);
    expect(h.host.claims.hot(rec)).toBe(false);
    expect(rec.claim?.taken ?? 0).toBe(0);
    expect(rec.claim?.from ?? 0).toBe(0);

    expect(h.host.setSetting("StolenVehicleHotMinutes", "0.02")).toBe("");
    clearDoor(h, cyd.client, 52);
    drive(h, bea.client, e);
    expect(h.host.claims.hot(rec)).toBe(true);
    h.run(1300);
    expect(h.host.claims.hot(rec)).toBe(false);
    clearDoor(h, ada.client, 54);
    drive(h, cyd.client, e);
    expect(rec.claim!.from).toBe(bea.rec.team);
    expect(h.host.claims.hot(rec)).toBe(true);
  } finally { h.host.shutdown(); }
});

test("PvE refuses an outsider the wheel of another tribe's empty car", () => {
  const h = yard();
  try {
    const ada = joinPlayer(h, "Ada"), bea = joinPlayer(h, "Bea");
    expect(h.host.setSetting("serverPVE", "True")).toBe("");
    const { e, rec } = park(h, ada.rec.team);
    atDoor(h, bea.client.ent, e);
    expect(h.host.urban.mount(bea.client, e)).toBe(RESULT_NOT_YOURS);
    expect(rec.team).toBe(ada.rec.team);
    expect(rec.claim).toBeNull();
    const street = park(h, 0, "core:compact", 44);
    drive(h, ada.client, street.e);
    leaveCar(h, ada.client);
    expect(h.host.setSetting("VehicleClaimLapseDays", "0.00001")).toBe("");
    expect(h.host.claims.teamOf(street.rec)).toBe(0);
    expect(street.rec.team).toBe(ada.rec.team);
    atDoor(h, bea.client.ent, street.e);
    expect(h.host.urban.mount(bea.client, street.e)).toBe(RESULT_OK);
    expect([street.rec.team, h.world.ents.team[street.e], street.rec.claim]).toEqual([0, 0, null]);
    h.run(1100);
    expect(bea.client.drive).toBe(street.e);
    expect(street.rec.team).toBe(bea.rec.team);
    expect(h.host.claims.hot(street.rec)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("a solo driver's car joins the tribe and stays when the driver leaves", () => {
  const h = yard();
  try {
    const ada = joinPlayer(h, "Ada"), bea = joinPlayer(h, "Bea"), { e, rec } = park(h);
    drive(h, bea.client, e);
    const driven = rec.claim!.driven;
    expect(h.host.tribes.create(ada.rec, "Larks")).toBe("");
    expect(h.host.tribes.invite(ada.rec, bea.rec, true)).toBe("");
    expect(h.host.tribes.accept(bea.rec)).toBe("");
    expect([rec.team, h.world.ents.team[e]]).toEqual([ada.rec.team, ada.rec.team]);
    atDoor(h, ada.client.ent, e);
    h.run(200);
    const sample = new RemoteSample(), ents = h.world.ents;
    ada.session.sampleRemote(sample);
    const hit = sample.id.subarray(0, sample.count).indexOf(e);
    expect(hit).toBeGreaterThanOrEqual(0);
    const prompt = () => vehiclePrompt(h.reg, sample, hit, ents.x[ada.client.ent]!, 0, ents.z[ada.client.ent]!,
      -Infinity, false, ada.session.pve ? 0 : ada.session.tribe.team);
    expect(ada.session.pve).toBe(false);
    expect(prompt()).toBe("Driver seat occupied");
    expect(h.host.urban.mount(ada.client, e)).toBe(RESULT_BUSY);
    expect(h.host.urban.occupancy.pending(ada.rec.pid)).toBeNull();
    expect(bea.client.drive).toBe(e);
    expect(h.host.setSetting("serverPVE", "True")).toBe("");
    h.run(250);
    expect(ada.session.pve).toBe(true);
    expect(prompt()).toBe("E  carjack driver");
    drive(h, ada.client, e);
    expect(bea.client.drive).toBe(-1);
    expect(rec.claim!.driven).toBeGreaterThan(driven);
    expect(h.host.tribes.leave(bea.rec)).toBe("");
    expect(bea.rec.team).not.toBe(ada.rec.team);
    expect(rec.team).toBe(ada.rec.team);
    expect(h.host.claims.hot(rec)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("a street claim lapses after the last drive, unless a member holds the wheel", () => {
  const h = yard();
  try {
    const ada = joinPlayer(h, "Ada"), street = park(h), crafted = park(h, ada.rec.team, "core:compact", 44);
    drive(h, ada.client, street.e);
    const first = street.rec.claim!.driven, days = 3 * 24 * 60 * 60 * TICK_RATE, now = h.world.tick;
    h.world.tick = first + days + 1;
    expect(h.host.claims.teamOf(street.rec)).toBe(ada.rec.team);
    h.world.tick = now;
    leaveCar(h, ada.client);
    drive(h, ada.client, street.e);
    const driven = street.rec.claim!.driven;
    expect(driven).toBeGreaterThan(first);
    leaveCar(h, ada.client);

    const left = h.world.tick;
    h.world.tick = driven + days;
    expect(h.host.claims.teamOf(street.rec)).toBe(ada.rec.team);
    h.world.tick++;
    expect(h.host.claims.teamOf(street.rec)).toBe(0);
    expect(street.rec.team).toBe(ada.rec.team);
    expect(h.host.claims.teamOf(crafted.rec)).toBe(ada.rec.team);
    expect(h.host.setSetting("VehicleClaimLapseDays", "0")).toBe("");
    expect(h.host.claims.teamOf(street.rec)).toBe(ada.rec.team);
    h.world.tick = left;
    expect(h.host.setSetting("VehicleClaimLapseDays", "0.00001")).toBe("");
    h.host.records.dirty.delete(street.rec.pid);
    const ents = h.world.ents;
    ents.setPosition(ada.client.ent, ents.x[street.e]!, ents.y[street.e]!, ents.z[street.e]! - 4);
    h.world.history.discontinuity(ada.client.ent);
    h.pilots[0]!.yaw = 0;
    h.pilots[0]!.pitch = -.25;
    h.run(400);
    expect(h.host.overhead.lookedAt(ada.client)).toBe(street.e);
    expect([street.rec.team, h.world.ents.team[street.e], street.rec.claim]).toEqual([0, 0, null]);
    expect(h.host.records.dirty.has(street.rec.pid)).toBe(true);
  } finally { h.host.shutdown(); }
});

test("a street claim lapses while the original theft stays hot until recovery", () => {
  const h = yard();
  try {
    const ada = joinPlayer(h, "Ada"), bea = joinPlayer(h, "Bea"), { e, rec } = park(h);
    expect(h.host.setSetting("VehicleClaimLapseDays", "0.000001")).toBe("");
    drive(h, ada.client, e);
    expect(until(h, () => h.world.tick - rec.claim!.driven > .000001 * 86400 * TICK_RATE, 1)).toBe(true);
    expect(h.host.claims.teamOf(rec)).toBe(ada.rec.team);
    drive(h, bea.client, e);
    expect(rec.claim!.from).toBe(ada.rec.team);
    expect(h.host.claims.hot(rec)).toBe(true);
    const taken = rec.claim!.taken;
    clearDoor(h, ada.client, 52);
    leaveCar(h, bea.client);
    expect(h.host.claims.teamOf(rec)).toBe(0);
    expect(h.host.claims.hot(rec)).toBe(true);
    drive(h, bea.client, e);
    expect(rec.team).toBe(bea.rec.team);
    expect(rec.claim!.from).toBe(ada.rec.team);
    expect(rec.claim!.taken).toBe(taken);
    expect(h.host.claims.hot(rec)).toBe(true);
    leaveCar(h, bea.client);
    drive(h, ada.client, e);
    expect(rec.claim!.from).toBe(0);
    expect(h.host.claims.hot(rec)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("a robbed solo owner can recover the car after joining a tribe", () => {
  const h = yard();
  try {
    const ada = joinPlayer(h, "Ada"), bea = joinPlayer(h, "Bea"), cyd = joinPlayer(h, "Cyd");
    const { rec, e } = park(h, ada.rec.team);
    drive(h, bea.client, e);
    expect(rec.claim!.from).toBe(ada.rec.team);
    expect(h.host.tribes.create(cyd.rec, "Larks")).toBe("");
    expect(h.host.tribes.invite(cyd.rec, ada.rec, true)).toBe("");
    h.host.records.dirty.delete(rec.pid);
    expect(h.host.tribes.accept(ada.rec)).toBe("");
    expect(rec.claim!.from).toBe(cyd.rec.team);
    expect(h.host.records.dirty.has(rec.pid)).toBe(true);
    drive(h, ada.client, e);
    expect(rec.team).toBe(cyd.rec.team);
    expect(h.host.claims.hot(rec)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("a seatless trailer has no boarding prompt", () => {
  const h = yard();
  try {
    const sample = new RemoteSample();
    sample.count = 1;
    sample.kind[0] = h.reg.index.get("core:air_trailer")!;
    expect(vehiclePrompt(h.reg, sample, 0, 1, 0, 0, -Infinity, false)).toBe("");
  } finally { h.host.shutdown(); }
});

test("a freight trailer and its rack follow coupling and a change of tractor driver", () => {
  const h = yard();
  try {
    const ada = joinPlayer(h, "Ada"), bea = joinPlayer(h, "Bea"), cyd = joinPlayer(h, "Cyd");
    const semi = park(h, ada.rec.team, "core:semi");
    drive(h, ada.client, semi.e);
    const ents = h.world.ents, def = h.reg.vehicle[semi.rec.kind] as WheelVehicleDefinition;
    const at = hitchedPose({ x: ents.x[semi.e]!, y: ents.y[semi.e]!, z: ents.z[semi.e]!,
      yaw: 0, qx: 0, qy: 0, qz: 0, qw: 1 }, def.spec.fifthWheel!);
    const trailer = h.host.spawnVehicle("core:air_trailer", at.x, at.z, bea.rec.team, 0, { y: at.y });
    const rec = h.host.records.byPid.get(ents.pid[trailer]!)!;
    const rack = { id: 1, pid: rec.pid, owner: bea.rec.pid, team: bea.rec.team, open: 0, opening: false, slots: 1, selected: 0 };
    h.host.airSupport.racks.set(rack.id, rack);
    ents.vz[semi.e] = -.2;
    expect(h.host.setSetting("serverPVE", "True")).toBe("");
    h.host.hitches.latch();
    expect(h.host.hitches.trailerOf(semi.e)).toBe(-1);
    expect(h.host.setSetting("serverPVE", "False")).toBe("");
    h.host.hitches.latch();
    ents.vz[semi.e] = 0;
    expect(h.host.hitches.trailerOf(semi.e)).toBe(trailer);
    expect([rec.team, ents.team[trailer], rack.team, rack.owner])
      .toEqual([ada.rec.team, ada.rec.team, ada.rec.team, ada.rec.pid]);
    expect(rec.claim).toEqual({ from: bea.rec.team, taken: h.world.tick, driven: 0 });
    expect(h.host.claims.hot(rec)).toBe(true);
    drive(h, cyd.client, semi.e);
    expect(h.host.hitches.trailerOf(semi.e)).toBe(trailer);
    expect([rec.team, ents.team[trailer], rack.team, rack.owner])
      .toEqual([cyd.rec.team, cyd.rec.team, cyd.rec.team, cyd.rec.pid]);
    expect(rec.claim).toEqual({ from: bea.rec.team, taken: semi.rec.claim!.taken, driven: 0 });
    expect(h.host.hitches.release(rec.pid)).toBe(true);
    expect(h.host.claims.hot(rec)).toBe(true);
    ents.setPosition(trailer, 64, 0, 64);
    const free = h.host.spawnVehicle("core:air_trailer", at.x, at.z, 0, 0, { y: at.y });
    const unowned = h.host.records.byPid.get(ents.pid[free]!)!;
    const freeRack = { ...rack, id: 2, pid: unowned.pid, team: 0 };
    h.host.airSupport.racks.set(freeRack.id, freeRack);
    expect(h.host.tribes.create(ada.rec, "Larks")).toBe("");
    expect(h.host.tribes.invite(ada.rec, cyd.rec, true)).toBe("");
    expect(h.host.tribes.accept(cyd.rec)).toBe("");
    expect(h.host.tribes.leave(cyd.rec)).toBe("");
    expect(cyd.client.drive).toBe(semi.e);
    expect(semi.rec.team).not.toBe(cyd.rec.team);
    ents.vz[semi.e] = -.2;
    h.host.hitches.latch();
    expect(h.host.hitches.trailerOf(semi.e)).toBe(free);
    expect([unowned.team, ents.team[free], freeRack.team]).toEqual(Array(3).fill(semi.rec.team));
    expect(h.host.claims.hot(unowned)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("a hot skateboard can be pocketed only after it cools", () => {
  const h = yard();
  try {
    const ada = joinPlayer(h, "Ada"), bea = joinPlayer(h, "Bea"), board = park(h, ada.rec.team, BOARD_ID);
    drive(h, bea.client, board.e);
    const handle = makeHandle(board.e, h.world.ents.gen[board.e]!);
    expect(h.host.claims.hot(board.rec)).toBe(true);
    expect(h.host.vehicles.packBoard(bea.client, handle)).not.toBe(RESULT_OK);
    expect(bea.client.drive).toBe(board.e);
    expect(h.host.records.byPid.has(board.rec.pid)).toBe(true);
    expect(h.host.setSetting("StolenVehicleHotMinutes", "0")).toBe("");
    expect(h.host.vehicles.packBoard(bea.client, handle)).toBe(RESULT_OK);
    expect(h.host.items.inv(bea.rec).total(h.reg.index.get(BOARD_KIT)!)).toBe(1);
  } finally { h.host.shutdown(); }
});

test("Cast keeps a claimed car on restart and its claim keeps both exact clocks", () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-claim-")), dbPath = join(dir, "world.db");
  let h = yard(dbPath);
  try {
    const ada = joinPlayer(h, "Ada"), bea = joinPlayer(h, "Bea"), { e, rec } = park(h);
    const tag = new TextEncoder().encode("car");
    rec.extra.set(COMP_CAST, tag);
    drive(h, ada.client, e);
    expect(rec.extra.has(COMP_CAST)).toBe(false);
    drive(h, bea.client, e);
    expect(h.host.claims.hot(rec)).toBe(true);
    const taken = rec.claim!.taken, driven = rec.claim!.driven;
    const away = 2 ** 24 + 1 - taken % 2;
    h.world.tick += away;
    rebaseTicks(rec, away);
    expect(rec.claim).toEqual({ taken: taken + away, driven: driven + away, from: ada.rec.team });
    const legacy = park(h, ada.rec.team, "core:compact", 56);
    legacy.rec.extra.set(COMP_CAST, tag);
    const wild = park(h, 0, "core:compact", 72);
    wild.rec.extra.set(COMP_CAST, tag);
    h.host.shutdown();
    h = yard(dbPath);
    const back = h.host.records.byPid.get(rec.pid)!;
    expect(back.team).toBe(bea.rec.team);
    expect(back.claim).toEqual(rec.claim);
    expect(h.host.claims.hot(back)).toBe(true);
    expect(h.host.records.byPid.get(legacy.rec.pid)?.team).toBe(ada.rec.team);
    expect(h.host.records.byPid.has(wild.rec.pid)).toBe(false);
  } finally { h.host.shutdown(); rmSync(dir, { recursive: true, force: true }); }
});
