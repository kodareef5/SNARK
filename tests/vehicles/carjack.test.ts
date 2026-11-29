import { expect, test } from "bun:test";
import { seatWords } from "../../client/core/seat-notice.ts";
import type { Client } from "../../server/game.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_COOLDOWN, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, BTN_USE } from "../../shared/sim/character.ts";
import { DMG_MELEE } from "../../shared/sim/damage.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

const map = writeMap(flatMap(2));

function door(h: Harness, c: Client, car: number, slot = 0): void {
  const ents = h.world.ents, seat = h.reg.vehicle[ents.kind[car]!]!.seats[slot]!, at = [0, 0, 0];
  h.host.urban.door(car, seat, h.reg.bodyRadius[ents.kind[c.ent]!]!, at);
  ents.setPosition(c.ent, at[0]! + Math.sign(seat.entry[0]) * .55, at[1]!, at[2]! + .35);
  ents.vx[c.ent] = ents.vy[c.ent] = ents.vz[c.ent] = 0;
  h.world.history.discontinuity(c.ent);
}

function parked() {
  const h = new Harness({ lingerTicks: 0 }, 1, 30, { dev: true, clips: NO_CLIPS, rigs: [], map });
  const ada = h.join("Ada"), bea = h.join("Bea");
  h.run(450);
  const driver = h.client(ada)!, thief = h.client(bea)!, urban = h.host.urban, ents = h.world.ents;
  const car = h.host.spawnVehicle("core:compact", 32, 32, ents.team[driver.ent]!, 0);
  door(h, driver, car);
  expect(urban.mount(driver, car)).toBe(RESULT_OK);
  h.run(900);
  expect(driver.drive).toBe(car);
  door(h, thief, car);
  const pull = () => {
    expect(urban.mount(thief, car)).toBe(RESULT_OK);
    const action = urban.occupancy.pending(thief.pid)!;
    expect(action?.kind).toBe("carjack");
    return action;
  };
  return { h, ada, bea, driver, thief, car, urban, ents, pull };
}

function pressE(h: Harness, player: number): void {
  h.pilots[player]!.buttons = BTN_USE;
  h.run(100);
  h.pilots[player]!.buttons = 0;
  h.run(100);
}

test("the driver keeps the wheel until the last tick of the configured pull", () => {
  const { h, ada, bea, driver, thief, car, ents, urban, pull } = parked();
  try {
    expect(h.host.setSetting("CarjackSeconds", "1.39")).toBe("");
    const action = pull();
    expect(action.dueAt - action.startedAt).toBe(Math.round(1.39 * TICK_RATE));
    h.run(200);
    expect(ada.log.some(line => line.text === "Someone is pulling you out. Drive off to shake them.")).toBe(true);
    while (h.world.tick < action.dueAt - 1) h.server.tick();
    expect(urban.occupancy.control(ents.pid[car]!)?.actor).toBe(driver.pid);
    expect(driver.drive).toBe(car);
    expect(thief.drive).toBe(-1);
    h.server.tick();
    expect(thief.drive).toBe(car);
    expect(driver.drive).toBe(-1);
    expect(ents.team[car]).toBe(ents.team[thief.ent]);
    h.run(100);
    expect(bea.log.some(line => line.text.includes("Vehicle taken."))).toBe(true);
  } finally { h.host.shutdown(); }
});

test("the driver's throttle breaks a pull and the cooldown allows empty seats", () => {
  const { h, bea, driver, thief, car, urban, ents, pull } = parked();
  try {
    expect(h.host.setSetting("CarjackSlipMetres", "5")).toBe("");
    expect(h.host.setSetting("CarjackCooldownSeconds", "3")).toBe("");
    pull();
    const z = ents.z[car]!;
    h.pilots[0]!.moveZ = 127;
    h.run(500);
    expect(driver.drive).toBe(car);
    expect(ents.z[car]!).toBeGreaterThan(z);
    expect(Math.hypot(ents.vx[car]!, ents.vz[car]!)).toBeGreaterThan(1);
    expect(urban.occupancy.pending(thief.pid)).toBeNull();
    expect(bea.log.some(line => /pulled away/i.test(line.text) && /3 seconds/.test(line.text))).toBe(true);
    h.pilots[0]!.moveZ = 0;
    door(h, thief, car);
    const refusal = urban.mount(thief, car);
    expect(refusal).toBe(RESULT_COOLDOWN);
    expect(seatWords(refusal, "wheeled")).toBe("Wait before pulling another driver out");
    const empty = h.host.spawnVehicle("core:compact", 32, 48, 0, 0);
    door(h, thief, empty);
    expect(urban.mount(thief, empty)).toBe(RESULT_OK);
    h.run(800);
    expect(thief.drive).toBe(empty);
  } finally { h.host.shutdown(); }
});

test("a slow roll uses the slip set at begin and the cooldown ends on time", () => {
  const { h, thief, car, urban, ents, pull } = parked();
  try {
    expect(h.host.setSetting("CarjackSlipMetres", "0.5")).toBe("");
    expect(h.host.setSetting("CarjackCooldownSeconds", "0.51")).toBe("");
    const action = pull(), x = ents.x[car]!, y = ents.y[car]!, z = ents.z[car]!;
    expect(h.host.setSetting("CarjackSlipMetres", "4")).toBe("");
    ents.setPosition(car, x, y, z + .4);
    h.server.tick();
    expect(urban.occupancy.pending(thief.pid)?.id).toBe(action.id);
    ents.setPosition(car, x, y, z + .6);
    expect(Math.hypot(ents.vx[car]!, ents.vz[car]!)).toBeLessThan(1);
    h.server.tick();
    expect(urban.occupancy.pending(thief.pid)).toBeNull();
    const ready = h.world.tick + Math.ceil(.51 * TICK_RATE);
    door(h, thief, car);
    while (h.world.tick < ready - 1) h.server.tick();
    expect(urban.mount(thief, car)).toBe(RESULT_COOLDOWN);
    h.server.tick();
    pull();
  } finally { h.host.shutdown(); }
});

test("harm breaks the pull and reconnecting keeps the survivor's cooldown", () => {
  const { h, bea, thief, car, ents, urban, pull } = parked();
  try {
    pull();
    const e = thief.ent, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    h.host.combat.land({ by: null, x, z, item: 0, base: 1, type: DMG_MELEE, attack: 1, quality: 1, draw: 1,
      torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0 }, e, ZONE_TORSO, x, y + 1, z, 1);
    expect(urban.occupancy.pending(thief.pid)).toBeNull();
    h.run(100);
    expect(bea.log.some(line => /hit/i.test(line.text) && /5 seconds/.test(line.text))).toBe(true);
    const pid = thief.pid;
    bea.close();
    h.run(300);
    const back = h.join("Bea");
    h.run(500);
    const rejoined = h.client(back)!;
    expect(rejoined === thief).toBe(false);
    expect(rejoined.pid).toBe(pid);
    door(h, rejoined, car);
    expect(urban.mount(rejoined, car)).toBe(RESULT_COOLDOWN);
  } finally { h.host.shutdown(); }
});

test("the driver's E leaves a pull alone and the thief's E lets go", () => {
  const { h, thief, urban, pull } = parked();
  try {
    const action = pull();
    pressE(h, 0);
    expect(urban.occupancy.pending(thief.pid)?.id).toBe(action.id);
    pressE(h, 1);
    expect(urban.occupancy.pending(thief.pid)).toBeNull();
    expect(pull().id).not.toBe(action.id);
  } finally { h.host.shutdown(); }
});

test("harm outside combat cancels the pull with no wait when cooldown is zero", () => {
  const { h, thief, urban, pull } = parked();
  try {
    expect(h.host.setSetting("CarjackCooldownSeconds", "0")).toBe("");
    pull();
    const rec = h.host.records.byPid.get(thief.pid)!;
    expect(h.host.survival.hurt(rec, 1, 0)).toBeGreaterThan(0);
    h.server.tick();
    expect(urban.occupancy.pending(thief.pid)).toBeNull();
    pull();
  } finally { h.host.shutdown(); }
});

test("repeated E presses finish the driver's exit and free the seat", () => {
  const { h, driver, thief, car, urban, ents } = parked();
  try {
    ents.setPosition(thief.ent, 48, 0, 48);
    pressE(h, 0);
    const exit = urban.occupancy.pending(driver.pid)!;
    expect(exit?.kind).toBe("exit");
    expect(exit.dueAt - exit.startedAt).toBe(h.reg.vehicle[ents.kind[car]!]!.actionTicks);
    pressE(h, 0);
    expect(urban.occupancy.pending(driver.pid)?.id).toBe(exit.id);
    while (h.world.tick < exit.dueAt) h.server.tick();
    expect(driver.drive).toBe(-1);
    ents.setPosition(driver.ent, 48, 0, 40);
    door(h, thief, car);
    expect(urban.mount(thief, car)).toBe(RESULT_OK);
  } finally { h.host.shutdown(); }
});

test("a driver knocked out during the pull frees the thief to try again", () => {
  const { h, driver, thief, car, urban, ents, pull } = parked();
  try {
    pull();
    const rec = h.host.records.byPid.get(driver.pid)!;
    rec.out = true;
    h.server.tick();
    expect(driver.drive).toBe(-1);
    expect(urban.occupancy.pending(thief.pid)).toBeNull();
    ents.setPosition(thief.ent, 48, 0, 48);
    rec.out = false;
    door(h, driver, car);
    expect(urban.mount(driver, car)).toBe(RESULT_OK);
    h.run(800);
    door(h, thief, car);
    pull();
  } finally { h.host.shutdown(); }
});

test("a passenger can fire during a pull on the driver", () => {
  const { h, car, thief, urban, pull } = parked();
  try {
    const passenger = h.join("Cyd");
    h.run(450);
    const c = h.client(passenger)!, rec = h.host.records.byPid.get(c.pid)!, items = h.host.items;
    const pistol = h.reg.index.get("core:pistol")!, ammo = h.reg.index.get("core:round_pistol")!;
    items.mint(rec, pistol, 1);
    items.mint(rec, ammo, 1);
    expect(items.load(rec, items.inv(rec).item.indexOf(pistol), ammo, 1)).toBe(1);
    h.run(250);
    const slot = takeInHand(h, passenger, pistol);
    door(h, c, car, 1);
    expect(urban.mount(c, car)).toBe(RESULT_OK);
    h.run(800);
    expect(passenger.own.seatSlot).toBe(2);
    const action = pull(), fired = h.host.projectiles.fired;
    h.pilots[2]!.buttons = BTN_PRIMARY;
    h.run(250);
    expect(items.inv(rec).loaded[slot]).toBe(0);
    expect(h.host.projectiles.fired).toBe(fired + 1);
    expect(urban.occupancy.pending(thief.pid)?.id).toBe(action.id);
  } finally { h.host.shutdown(); }
});
