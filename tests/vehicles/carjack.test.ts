import { expect, spyOn, test } from "bun:test";
import { isDoorRecoil, jackSettleFrom, JACK_SETTLE_TICKS, JACK_FREE, JACK_HAUL, JACK_HELD, JACK_WIND, JACKED_OUT, REACT_FALL, REACT_STAGGER, reactFrames, reactKind, seatMoveOf } from "../../shared/anim/reactions.ts";
import { jackExitPath } from "../../shared/anim/seat-move.ts";
import { vehiclePoint } from "../../shared/sim/vehicle-frame.ts";
import { DOOR_SLOT } from "../../shared/sim/seats.ts";
import { FALL_UNITS_MOST } from "../../server/falls.ts";
import { Seating } from "../../server/seating.ts";
import { seatWords } from "../../client/core/seat-notice.ts";
import { ACTION_NONE, ACTION_PULL, ACTION_PULLED, fillAction } from "../../client/core/hud/action.ts";
import type { Client } from "../../server/game.ts";
import { NO_CLIPS, Pose } from "../../shared/anim/clip.ts";
import { HUMAN, HUMAN_BONES, SOCKET_EYE, ZONE_TORSO } from "../../shared/anim/human.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { boneToModel, Solved, solve } from "../../shared/anim/skeleton.ts";
import { humanHitPose } from "../../shared/anim/zones.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_COOLDOWN, RESULT_DENIED, RESULT_OBSTRUCTED, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, BTN_USE } from "../../shared/sim/character.ts";
import { DMG_BULLET, DMG_MELEE } from "../../shared/sim/damage.ts";
import { TIER_STAGGER } from "../../shared/sim/react.ts";
import { withVehicleDoor } from "../../shared/sim/vehicle-body.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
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

function parked(kind = "core:compact", lingerTicks = 0, yaw = 0) {
  const h = new Harness({ lingerTicks }, 1, 30, { dev: true, clips: NO_CLIPS, rigs: [], map });
  const ada = h.join("Ada"), bea = h.join("Bea");
  h.run(450);
  const driver = h.client(ada)!, thief = h.client(bea)!, urban = h.host.urban, ents = h.world.ents;
  const car = h.host.spawnVehicle(kind, 32, 32, ents.team[driver.ent]!, yaw);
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

function exitRoute(h: Harness, car: number) {
  const ents = h.world.ents, v = ents.vrow[car]!, def = h.reg.vehicle[ents.kind[car]!]!;
  const frame = { x: ents.x[car]!, y: ents.y[car]!, z: ents.z[car]!, yaw: ents.vehicleYaw[v]!, pitch: ents.vehiclePitch[v]!, roll: ents.vehicleRoll[v]!,
    qx: ents.vehicleQx[v]!, qy: ents.vehicleQy[v]!, qz: ents.vehicleQz[v]!, qw: ents.vehicleQw[v]! };
  const route = jackExitPath(def, def.seats[0]!, frame);
  const point = (local: ArrayLike<number>) => {
    const out = new Float64Array(3);
    vehiclePoint(frame, local, out);
    return { x: out[0]!, y: out[1]!, z: out[2]! };
  };
  return { sill: point(route.sill), release: point(route.release), landing: point(route.landing) };
}

function pressE(h: Harness, player: number): void {
  h.pilots[player]!.buttons = BTN_USE;
  h.run(100);
  h.pilots[player]!.buttons = 0;
  h.run(100);
}

test("the thief's bar fills and the driver's warning drains over a long pull", () => {
  const { h, ada, bea, car, pull } = parked();
  try {
    const bar = { actionKind: ACTION_NONE, actionFraction: 0, ammo: "" };
    fillAction(bar, ada, h.reg);
    expect(bar.actionKind).toBe(ACTION_NONE);
    fillAction(bar, bea, h.reg);
    expect(bar.actionKind).toBe(ACTION_NONE);
    expect(h.host.setSetting("CarjackSeconds", "10")).toBe("");
    const action = pull(), length = action.dueAt - action.startedAt;
    for (const milliseconds of [800, 4300, 3900]) {
      h.run(milliseconds);
      expect(ada.driving).toBe(car);
      fillAction(bar, ada, h.reg);
      expect(bar.actionKind).toBe(ACTION_PULLED);
      expect(bar.actionFraction).toBeCloseTo(1 - (ada.renderClock - action.startedAt) / length, 5);
      fillAction(bar, bea, h.reg);
      expect(bar.actionKind).toBe(ACTION_PULL);
      expect(bar.actionFraction).toBeCloseTo((bea.renderClock - action.startedAt) / length, 5);
    }
    h.run(1200);
    for (const s of [ada, bea]) {
      fillAction(bar, s, h.reg);
      expect(bar.actionKind).toBe(ACTION_NONE);
    }
  } finally { h.host.shutdown(); }
});

test("the driver keeps the wheel through the pull and the thief takes it after the haul", () => {
  const { h, ada, bea, driver, thief, car, ents, urban, pull } = parked();
  try {
    expect(h.host.setSetting("CarjackSeconds", "1.39")).toBe("");
    const action = pull();
    expect([ents.seatSlot[thief.ent], ents.seatSlot[driver.ent]]).toEqual([DOOR_SLOT, 1]);
    expect([seatMoveOf(ents.react[thief.ent]!), seatMoveOf(ents.react[driver.ent]!)]).toEqual([JACK_WIND, JACK_HELD]);
    expect(action.dueAt - action.startedAt).toBe(Math.round(1.39 * TICK_RATE));
    h.run(200);
    expect(ada.log.some(line => line.text === "Someone is pulling you out. Drive off to shake them.")).toBe(true);
    while (h.world.tick < action.dueAt - 1) h.server.tick();
    expect(urban.occupancy.control(ents.pid[car]!)?.actor).toBe(driver.pid);
    expect(driver.drive).toBe(car);
    expect(thief.drive).toBe(-1);
    h.server.tick();
    expect([ents.seatSlot[thief.ent], ents.seatSlot[driver.ent]]).toEqual([1, DOOR_SLOT]);
    expect([seatMoveOf(ents.react[thief.ent]!), seatMoveOf(ents.react[driver.ent]!)]).toEqual([JACK_HAUL, JACKED_OUT]);
    expect(thief.drive).toBe(-1);
    urban.dismount(thief);
    expect(urban.occupancy.pending(thief.pid)).toBeNull();
    expect(driver.drive).toBe(-1);
    expect(ents.team[car]).toBe(ents.team[thief.ent]);
    h.run(100);
    expect(bea.log.some(line => line.text.includes("Vehicle taken."))).toBe(true);
    while (h.world.tick < action.dueAt + 21) h.server.tick();
    expect([thief.drive, urban.occupancy.control(ents.pid[car]!)?.actor]).toEqual([-1, 0]);
    h.server.tick();
    expect([thief.drive, ents.react[thief.ent]]).toEqual([car, 0]);
  } finally { h.host.shutdown(); }
});

test("a body entering the outside approach stops the pull at commit", () => {
  const { h, driver, thief, car, ents, urban, pull } = parked();
  try {
    const bystander = h.join("Cyd");
    h.run(400);
    door(h, thief, car);
    const x = ents.x[thief.ent]!, y = ents.y[thief.ent]!, z = ents.z[thief.ent]! + 1.2;
    ents.setPosition(thief.ent, x, y, z);
    const action = pull();
    while (h.world.tick < action.dueAt - 1) h.server.tick();
    ents.setPosition(h.client(bystander)!.ent, x, y, z - .1);
    h.server.tick();
    expect(urban.occupancy.pending(thief.pid)).toBeNull();
    expect(ents.seatSlot[thief.ent]).toBe(0);
    expect(driver.drive).toBe(car);
    ents.setPosition(h.client(bystander)!.ent, 48, 0, 48);
    door(h, thief, car);
    expect(urban.mount(thief, car)).toBe(RESULT_COOLDOWN);
  } finally { h.host.shutdown(); }
});

test("a rearward landing must stay clear from approach through commit", () => {
  const { h, driver, thief, car, ents, urban, pull } = parked("core:compact", 0, Math.PI / 4);
  try {
    const { landing } = exitRoute(h, car);
    const other = h.host.spawnCreature("core:civilian", landing.x, landing.z, 1);
    expect(urban.mount(thief, car)).toBe(RESULT_OBSTRUCTED);
    expect(driver.drive).toBe(car);
    ents.setPosition(other, 44, 0, 44);
    const action = pull();
    while (h.world.tick < action.dueAt - 1) h.server.tick();
    ents.setPosition(other, landing.x, landing.y, landing.z);
    h.server.tick();
    expect(driver.drive).toBe(car);
    expect(urban.occupancy.pending(thief.pid)).toBeNull();
    expect(ents.seatSlot[thief.ent]).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a bystander directly outside the thrower leaves the rearward throw clear", () => {
  const { h, driver, thief, car, ents, pull } = parked();
  try {
    const seat = h.reg.vehicle[ents.kind[car]!]!.seats[0]!, x = ents.x[car]!, z = ents.z[car]!;
    ents.setPosition(thief.ent, x + seat.entry[0] + .15, 0, z + seat.entry[2] + .85);
    const other = h.host.spawnCreature("core:civilian", x + seat.entry[0] + 1.1, z + seat.entry[2], 1);
    expect(other).toBeGreaterThanOrEqual(0);
    const action = pull();
    while (h.world.tick < action.dueAt + 8) h.server.tick();
    expect(ents.seatSlot[driver.ent]).toBe(DOOR_SLOT);
    h.server.tick();
    expect(h.host.falls.isDown(driver.ent)).toBe(true);
  } finally { h.host.shutdown(); }
});

test("a semi rolling away staggers the thief and delays the next pull", () => {
  const { h, thief, car, urban, ents, pull } = parked("core:semi");
  try {
    pull();
    expect(ents.seatSlot[thief.ent]).toBe(0);
    ents.setPosition(car, ents.x[car]!, ents.y[car]!, ents.z[car]! + .6);
    h.server.tick();
    expect(urban.occupancy.pending(thief.pid)).toBeNull();
    expect(reactKind(ents.react[thief.ent]!)).toBe(REACT_STAGGER);
    door(h, thief, car);
    expect(urban.mount(thief, car)).toBe(RESULT_COOLDOWN);
  } finally { h.host.shutdown(); }
});

test("a driver joining from a second session leaves the thief's pull in place", () => {
  const { h, driver, thief, car, urban, ents, pull } = parked("core:compact", 90);
  try {
    const action = pull(), again = h.join("Ada");
    h.run(400);
    expect(h.client(again)).toBe(driver);
    expect(urban.occupancy.pending(thief.pid)?.id).toBe(action.id);
    while (h.world.tick < action.dueAt + 22) h.server.tick();
    expect(urban.occupancy.occupant(ents.pid[car]!, "driver")).toBe(thief.pid);
    expect(thief.drive).toBe(car);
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
    expect(ents.seatSlot[thief.ent]).toBe(0);
    expect(reactKind(ents.react[thief.ent]!)).toBe(REACT_STAGGER);
    expect(seatMoveOf(ents.react[h.client(h.sessions[0]!)!.ent]!)).toBe(JACK_FREE);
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
    expect(isDoorRecoil(ents.react[e]!)).toBe(true);
    expect(h.host.reactions.shove(e, 3, 1, 0, 1, true)).toBe(TIER_STAGGER);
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

test("a shaken thief lets go in place and steps back from the open door", () => {
  const { h, car, driver, thief, urban, ents } = parked();
  try {
    const e = h.host.spawnCreature("core:civilian", ents.x[thief.ent]!, ents.z[thief.ent]!, 1);
    ents.setPosition(thief.ent, 48, 0, 48);
    h.host.creatures.mind.stay(e, 0xffffffff);
    expect(urban.jackNpc(e, car)).toBe(RESULT_OK);
    for (let i = 0; i < 18; i++) h.server.tick();
    const before = new Float64Array(3), after = new Float64Array(3);
    expect(urban.eye(e, before)).toBe(true);
    const x = ents.x[e]!, z = ents.z[e]!;
    urban.harmed(ents.pid[e]!);
    expect([ents.x[e], ents.z[e], ents.seat[e], driver.drive]).toEqual([x, z, 0, car]);
    const word = ents.react[e]!, state = new AnimState(), pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
    expect(isDoorRecoil(word)).toBe(true);
    state.unpack(ents.anim[e]!, ents.cue[e]!, 0, word);
    humanHitPose(h.world.anim, state, h.world.tick, x, ents.y[e]!, z, ents.yaw[e]!, null, pose);
    solve(HUMAN, pose, solved);
    boneToModel(solved, SOCKET_EYE.bone, SOCKET_EYE.x, SOCKET_EYE.y, SOCKET_EYE.z, after);
    const yaw = ents.yaw[e]! * Math.PI / 32768, c = Math.cos(yaw), s = Math.sin(yaw);
    expect(Math.hypot(x + c * after[0]! + s * after[2]! - before[0]!, ents.y[e]! + after[1]! - before[1]!,
      z - s * after[0]! + c * after[2]! - before[2]!)).toBeLessThan(.12);
    for (let i = 0; i < 12; i++) h.server.tick();
    expect(ents.x[e]! - x).toBeGreaterThan(.18);
    expect(ents.react[e]).toBe(word);
    for (let i = 0; i < 8; i++) h.server.tick();
    expect(ents.react[e]).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a thief knocked out at the door drops the pull without stepping back", () => {
  const { h, thief, urban, ents, pull } = parked();
  try {
    pull();
    const e = thief.ent, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    h.host.combat.land({ by: null, x, z, item: 0, base: 1, type: DMG_MELEE, attack: 1, quality: 1, draw: 1,
      torporInstant: 1000, torporOver: 0, torporSeconds: 0, buff: 0 }, e, ZONE_TORSO, x, y + 1, z, 1);
    expect(h.host.records.byPid.get(thief.pid)!.out).toBe(true);
    expect(urban.occupancy.pending(thief.pid)).toBeNull();
    expect([ents.seat[thief.ent], ents.react[thief.ent], ents.vx[thief.ent], ents.vz[thief.ent]]).toEqual([0, 0, 0, 0]);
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

for (const end of ["ragdoll", "topple", "stumble"] as const) {
  test(`the driver falls toward the rear on the door side with a ${end}`, () => {
    const { h, driver, thief, car, urban, ents, pull } = parked();
    try {
      h.host.setSetting("Knockdowns", String(end !== "stumble"));
      if (end === "topple") h.host.falls.units = FALL_UNITS_MOST;
      const action = pull();
      while (h.world.tick < action.dueAt + 8) h.server.tick();
      expect([ents.seatSlot[driver.ent], seatMoveOf(ents.react[driver.ent]!)]).toEqual([DOOR_SLOT, JACKED_OUT]);
      const { landing } = exitRoute(h, car);
      const launch = urban.onJackOut!;
      urban.onJackOut = (...args) => {
        expect(ents.vz[driver.ent]!).toBeLessThan(-2 * Math.abs(ents.vx[driver.ent]!));
        return launch(...args);
      };
      h.server.tick();
      expect([ents.seatSlot[driver.ent], urban.occupancy.occupant(ents.pid[car]!, "driver")]).toEqual([0, thief.pid]);
      expect(ents.x[driver.ent]! - ents.x[car]!).toBeGreaterThan(h.reg.vehicle[ents.kind[car]!]!.spec.halfWidth);
      expect(ents.z[driver.ent]!).toBeLessThan(ents.z[car]! - .6);
      expect(h.host.falls.isDown(driver.ent)).toBe(end === "ragdoll");
      if (end === "ragdoll") {
        while (h.world.tick < action.dueAt + 40) h.server.tick();
        const beforeX = ents.x[driver.ent]!, beforeZ = ents.z[driver.ent]!;
        while (h.world.tick < action.dueAt + 48) h.server.tick();
        const x = ents.x[driver.ent]!, y = ents.y[driver.ent]!, z = ents.z[driver.ent]!;
        expect(Math.hypot(x - beforeX, z - beforeZ)).toBeLessThan(.08);
        expect(y - h.world.hf.heightAt(x, z)).toBeLessThan(.35);
        expect(Math.hypot(x - landing.x, z - landing.z)).toBeLessThan(.20);
        expect(z).toBeGreaterThan(ents.z[car]! - h.reg.vehicle[ents.kind[car]!]!.spec.halfLength);
      }
      if (end === "topple") {
        expect(h.host.falls.stats.refused).toBe(1);
        expect(reactKind(ents.react[driver.ent]!)).toBe(REACT_FALL);
      }
      if (end === "stumble") {
        expect(reactKind(ents.react[driver.ent]!)).toBe(REACT_STAGGER);
        for (let i = 0; i < 20; i++) h.server.tick();
        expect(ents.x[driver.ent]!).toBeCloseTo(landing.x, 2);
        expect(ents.z[driver.ent]!).toBeCloseTo(landing.z, 2);
        expect(ents.react[driver.ent]).toBe(0);
      }
    } finally { h.host.shutdown(); }
  });
}

test("a ten-second pull keeps its grab through the reaction clock wrap", () => {
  const { h, thief, driver, car, ents, pull } = parked();
  try {
    h.host.setSetting("CarjackSeconds", "10");
    const action = pull();
    expect(action.dueAt - action.startedAt).toBe(300);
    h.world.tick = action.startedAt + 125;
    h.server.tick();
    expect(reactFrames(ents.react[thief.ent]!)).toBe(0);
    h.world.tick = action.startedAt + 255;
    h.server.tick();
    expect([seatMoveOf(ents.react[thief.ent]!), seatMoveOf(ents.react[driver.ent]!)]).toEqual([JACK_WIND, JACK_HELD]);
    expect(driver.drive).toBe(car);
    h.world.tick = action.dueAt - 1;
    h.server.tick();
    expect(seatMoveOf(ents.react[thief.ent]!)).toBe(JACK_HAUL);
  } finally { h.host.shutdown(); }
});

function shot(h: Harness, target: number, damage: number): void {
  const ents = h.world.ents, x = ents.x[target]!, z = ents.z[target]!;
  h.host.combat.land({ by: null, x: x + 2, z, item: 0, base: damage, type: DMG_BULLET, attack: 1, quality: 1, draw: 1,
    torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0 }, target, ZONE_TORSO, x, ents.y[target]! + 1, z, 1);
}

for (const interference of ["blocked landing", "full fall cap", "shoved car", "tipping car", "struck car", "shot driver", "shut door", "blocked doorway"] as const) {
  test(`the driver leaves the current pose during a pull with a ${interference}`, () => {
    const { h, driver, thief, car, ents, urban, pull } = parked();
    try {
      const e = driver.ent, seat = h.reg.vehicle[ents.kind[car]!]!.seats[0]!, action = pull();
      while (h.world.tick < action.dueAt + (interference === "full fall cap" ? 8 : 2)) h.server.tick();
      const from = ents.x[e]!, x = ents.x[car]!, z = ents.z[car]!, { landing, sill } = exitRoute(h, car);
      if (interference === "shot driver") {
        const launch = urban.onJackOut!;
        urban.onJackOut = (...args) => {
          expect(ents.vx[e]!).toBeGreaterThan(0);
          expect(Math.abs(ents.vz[e]!)).toBeGreaterThan(.01);
          expect(Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!)).toBeLessThan(2.81);
          return launch(...args);
        };
      }
      if (interference === "blocked landing" || interference === "full fall cap" || interference === "blocked doorway") {
        if (interference === "full fall cap") {
          h.host.falls.units = FALL_UNITS_MOST;
          const launch = urban.onJackOut!;
          urban.onJackOut = (...args) => {
            const pose = [ents.x[e], ents.y[e], ents.z[e]];
            const result = launch(...args);
            expect([ents.x[e], ents.y[e], ents.z[e]]).toEqual(pose);
            return result;
          };
        }
        const wall = h.reg.index.get("core:wall")!, at = interference === "blocked doorway" ? sill : landing;
        h.world.structs.add(wall, at.x, h.reg.halfY[wall]!, at.z, 0, 0, h.reg.maxHp[wall]!);
      } else if (interference === "shoved car") ents.setPosition(car, x - .7, ents.y[car]!, z);
      else if (interference === "tipping car") ents.vehiclePitchRate[ents.vrow[car]!] = .4;
      else if (interference === "shot driver" || interference === "struck car") shot(h, interference === "shot driver" ? e : car, 4);
      else {
        const v = ents.vrow[car]!;
        ents.vehicleDoors[v] = withVehicleDoor(ents.vehicleDoors[v]!, seat.door!, 0);
      }
      h.server.tick();
      expect(ents.seat[e]).toBe(0);
      expect(urban.occupancy.occupant(ents.pid[car]!, "driver")).toBe(thief.pid);
      if (interference === "full fall cap") {
        expect(reactKind(ents.react[e]!)).toBe(REACT_FALL);
        expect(h.host.falls.stats.refused).toBe(1);
        expect(Math.abs(ents.x[e]! - from)).toBeLessThan(.32);
        expect(ents.z[e]! - landing.z).toBeGreaterThan(.55);
      } else {
        expect(h.host.falls.isDown(e)).toBe(true);
        if (interference === "shoved car" || interference === "struck car" || interference === "tipping car") {
          expect(jackSettleFrom(ents.react[thief.ent]!)).toBeGreaterThanOrEqual(2);
          expect(thief.drive).toBe(-1);
          for (let i = 0; i < JACK_SETTLE_TICKS; i++) h.server.tick();
          expect([thief.drive, ents.react[thief.ent]]).toEqual([car, 0]);
        }
      }
    } finally { h.host.shutdown(); }
  });
}

test("a clear rearward pull is swept again when a bystander steps into it", () => {
  const { h, driver, car, ents, pull } = parked();
  const sweeps = spyOn(Seating.prototype, "corridor");
  try {
    const action = pull(), { sill, release } = exitRoute(h, car);
    const bystander = h.host.spawnCreature("core:civilian", 42, 32, 1);
    expect(bystander).toBeGreaterThanOrEqual(0);
    while (h.world.tick < action.dueAt - 1) h.server.tick();
    const commit = h.host.urban.occupancy.step.bind(h.host.urban.occupancy);
    spyOn(h.host.urban.occupancy, "step").mockImplementationOnce(tick => {
      const effects = commit(tick);
      sweeps.mockClear();
      return effects;
    });
    h.server.tick();
    expect(sweeps).toHaveBeenCalledTimes(0);
    expect(ents.seatSlot[driver.ent]).toBe(DOOR_SLOT);
    while (h.world.tick < action.dueAt + 2) h.server.tick();
    sweeps.mockClear();
    ents.setPosition(bystander, 43, 0, 32);
    h.server.tick();
    expect(sweeps).toHaveBeenCalledTimes(0);
    expect(ents.seatSlot[driver.ent]).toBe(DOOR_SLOT);
    ents.setPosition(bystander, (sill.x + release.x) / 2, release.y, (sill.z + release.z) / 2);
    h.server.tick();
    expect(sweeps).toHaveBeenCalled();
    expect(h.host.falls.isDown(driver.ent)).toBe(true);
  } finally { sweeps.mockRestore(); h.host.shutdown(); }
});

test("a body entering the release path on the commit tick drops the driver", () => {
  const { h, driver, car, ents, urban, pull } = parked();
  try {
    const action = pull(), { release } = exitRoute(h, car);
    const other = h.host.spawnCreature("core:civilian", 43, 32, 1);
    while (h.world.tick < action.dueAt - 1) h.server.tick();
    const commit = urban.occupancy.step.bind(urban.occupancy);
    spyOn(urban.occupancy, "step").mockImplementationOnce(tick => {
      const effects = commit(tick);
      ents.setPosition(other, release.x, release.y, release.z);
      return effects;
    });
    h.server.tick();
    expect(urban.occupancy.occupant(ents.pid[car]!, "driver")).toBe(action.actor);
    expect(h.host.falls.isDown(driver.ent)).toBe(true);
  } finally { h.host.shutdown(); }
});

test("a parked car turning its bumper into the landing releases the driver", () => {
  const { h, driver, car, ents, pull } = parked();
  try {
    const { landing } = exitRoute(h, car);
    const other = h.host.spawnVehicle("core:compact", landing.x + 1.7, landing.z);
    expect(other).toBeGreaterThanOrEqual(0);
    const action = pull();
    while (h.world.tick < action.dueAt + 2) h.server.tick();
    expect(ents.seatSlot[driver.ent]).toBe(DOOR_SLOT);
    const v = ents.vrow[other]!;
    ents.vehicleYaw[v] = Math.PI / 2;
    ents.vehicleQy[v] = ents.vehicleQw[v] = Math.SQRT1_2;
    h.server.tick();
    expect(h.host.falls.isDown(driver.ent)).toBe(true);
  } finally { h.host.shutdown(); }
});

test("a shove releases the driver where the door last carried them", () => {
  const { h, driver, car, ents, urban, pull } = parked();
  try {
    const e = driver.ent, action = pull();
    while (h.world.tick < action.dueAt + 4) h.server.tick();
    const x = ents.x[car]!, y = ents.y[car]!, z = ents.z[car]!, before = ents.z[e]!;
    ents.setPosition(car, x, y, z + .065);
    urban.syncAfterContact(car);
    expect(ents.seatSlot[e]).toBe(DOOR_SLOT);
    expect(ents.z[e]! - before).toBeCloseTo(.065, 4);
    const at = [ents.x[e], ents.y[e], ents.z[e]];
    h.host.falls.units = FALL_UNITS_MOST;
    ents.setPosition(car, x, y, z + .7);
    urban.syncAfterContact(car);
    expect(h.host.falls.stats.refused).toBe(1);
    expect(reactKind(ents.react[e]!)).toBe(REACT_FALL);
    expect([ents.x[e], ents.y[e], ents.z[e]]).toEqual(at);
  } finally { h.host.shutdown(); }
});

test("a hard hit shortens the thief's haul and a graze leaves it alone", () => {
  const { h, driver, thief, car, ents, pull } = parked();
  try {
    const action = pull(), e = thief.ent;
    while (h.world.tick < action.dueAt + 4) h.server.tick();
    shot(h, e, 1);
    expect(jackSettleFrom(ents.react[e]!)).toBe(-1);
    shot(h, e, 30);
    h.server.tick();
    expect(ents.seatSlot[e]).toBe(1);
    expect(jackSettleFrom(ents.react[e]!)).toBeGreaterThanOrEqual(4);
    expect(ents.seatSlot[driver.ent]).toBe(DOOR_SLOT);
    for (let i = 0; i < JACK_SETTLE_TICKS; i++) h.server.tick();
    expect([thief.drive, ents.react[e]]).toEqual([car, 0]);
  } finally { h.host.shutdown(); }
});

test("a late hit leaves the thief the last three ticks of the haul", () => {
  const { h, thief, car, ents, pull } = parked();
  try {
    const action = pull(), e = thief.ent;
    while (h.world.tick < action.dueAt + 19) h.server.tick();
    shot(h, e, 30);
    for (let i = 0; i < 3; i++) h.server.tick();
    expect([thief.drive, ents.react[e]]).toEqual([car, 0]);
  } finally { h.host.shutdown(); }
});

test("a stumbling driver stops on this side of a wall built during the stumble", () => {
  const { h, driver, car, ents, pull } = parked();
  try {
    h.host.setSetting("Knockdowns", "false");
    const action = pull(), e = driver.ent, { landing } = exitRoute(h, car);
    while (h.world.tick < action.dueAt + 12) h.server.tick();
    expect(reactKind(ents.react[e]!)).toBe(REACT_STAGGER);
    const x = ents.x[e]!, z = ents.z[e]!, move = h.reg.move[ents.kind[e]!]!;
    const wall = h.reg.index.get("core:wall")!;
    h.world.structs.add(wall, landing.x, h.reg.halfY[wall]!, landing.z - h.reg.halfZ[wall]!, 0, 0, h.reg.maxHp[wall]!);
    while (h.world.tick < action.dueAt + 29) {
      h.server.tick();
      expect(capsuleFree(h.world, ents.x[e]!, ents.y[e]!, ents.z[e]!, move.radius, move.height)).toBe(true);
    }
    expect(ents.z[e]!).toBeLessThan(z - .10);
    expect(ents.z[e]!).toBeGreaterThan(landing.z + move.radius - .03);
    expect(Math.abs(ents.x[e]! - x)).toBeLessThan(.30);
    expect(ents.react[e]).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a driver still down after a jack cannot board the next car", () => {
  const { h, driver, urban, pull } = parked();
  try {
    const action = pull(), e = driver.ent;
    while (h.world.tick < action.dueAt + 10) h.server.tick();
    expect(h.host.falls.isDown(e)).toBe(true);
    const other = h.host.spawnVehicle("core:compact", 48, 32, 0, 0);
    door(h, driver, other);
    expect(urban.mount(driver, other)).toBe(RESULT_DENIED);
    expect(urban.occupancy.pending(driver.pid)).toBeNull();
  } finally { h.host.shutdown(); }
});
