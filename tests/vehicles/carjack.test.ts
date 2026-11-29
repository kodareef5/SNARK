import { expect, test } from "bun:test";
import { isDoorRecoil, JACK_FREE, JACK_HAUL, JACK_HELD, JACK_WIND, JACKED_OUT, REACT_FALL, REACT_STAGGER, reactFrames, reactKind, seatMoveOf } from "../../shared/anim/reactions.ts";
import { DOOR_SLOT } from "../../shared/sim/seats.ts";
import { FALL_UNITS_MOST } from "../../server/falls.ts";
import { seatWords } from "../../client/core/seat-notice.ts";
import { ACTION_NONE, ACTION_PULL, ACTION_PULLED, fillAction } from "../../client/core/hud/action.ts";
import type { Client } from "../../server/game.ts";
import { NO_CLIPS, Pose } from "../../shared/anim/clip.ts";
import { HUMAN, HUMAN_BONES, SOCKET_EYE, ZONE_TORSO } from "../../shared/anim/human.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { boneToModel, Solved, solve } from "../../shared/anim/skeleton.ts";
import { humanHitPose } from "../../shared/anim/zones.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_COOLDOWN, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, BTN_USE } from "../../shared/sim/character.ts";
import { DMG_MELEE } from "../../shared/sim/damage.ts";
import { TIER_STAGGER } from "../../shared/sim/react.ts";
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
  test(`the driver leaves the door on its checked side with a ${end}`, () => {
    const { h, driver, thief, car, urban, ents, pull } = parked();
    try {
      h.host.setSetting("Knockdowns", String(end !== "stumble"));
      if (end === "topple") h.host.falls.units = FALL_UNITS_MOST;
      const action = pull();
      while (h.world.tick < action.dueAt + 8) h.server.tick();
      expect([ents.seatSlot[driver.ent], seatMoveOf(ents.react[driver.ent]!)]).toEqual([DOOR_SLOT, JACKED_OUT]);
      h.server.tick();
      expect([ents.seatSlot[driver.ent], urban.occupancy.occupant(ents.pid[car]!, "driver")]).toEqual([0, thief.pid]);
      expect(ents.x[driver.ent]!).toBeGreaterThan(ents.x[car]!);
      expect(h.host.falls.isDown(driver.ent)).toBe(end === "ragdoll");
      if (end === "topple") {
        expect(h.host.falls.stats.refused).toBe(1);
        expect(reactKind(ents.react[driver.ent]!)).toBe(REACT_FALL);
      }
      if (end === "stumble") {
        expect(reactKind(ents.react[driver.ent]!)).toBe(REACT_STAGGER);
        const out = ents.x[driver.ent]!;
        for (let i = 0; i < 20; i++) h.server.tick();
        expect(ents.x[driver.ent]!).toBeGreaterThan(out);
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
