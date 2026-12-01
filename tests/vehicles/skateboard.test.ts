import { expect, test } from "bun:test";
import { isSkateRecoil, reactAge } from "../../shared/anim/reactions.ts";
import { Past } from "../../server/history.ts";
import { BOARD_ID, BOARD_KIT } from "../../content/vehicles/skateboard.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { makeHandle } from "../../shared/ids.ts";
import { CMD_CRAFT, CMD_LEARN, CMD_VEHICLE, RESULT_DENIED, RESULT_FULL, RESULT_INVALID, RESULT_OK, VEHICLE_PACK, VEHICLE_RIDE } from "../../shared/net/protocol.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_PRONE, BTN_RELOAD, BTN_USE } from "../../shared/sim/character.ts";
import { BOARD_OFF, BOARD_ON, FLIP, ROLL, BOARD_OFF_TICKS, boardOffTicks, boardFromX, boardFromZ, boardOnTicks } from "../../shared/sim/skate-state.ts";
import { GRADE_SLOPPY, T_POP_SHOVE } from "../../shared/sim/skate-tricks.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { listener } from "../fixtures/module.ts";
import { Harness } from "../fixtures/net.ts";
import { remoteVehiclePose } from "../../client/core/vehicle-view.ts";
import { RemoteSample } from "../../client/core/session.ts";

test("a crafted board predicts tricks and throws the rider on a hard drop", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(3)) });
  try {
    const s = h.join("skater", { latencyMs: 45 }), watcher = h.join("watcher");
    h.run(600); h.say(s, "enablecheats"); h.say(s, "addxp 5");
    const c = h.client(s)!, me = h.host.records.byPid.get(c.pid)!, inv = h.host.items.inv(me);
    const item = h.reg.index.get(BOARD_KIT)!;
    for (const [name, count] of [["wood", 8], ["fiber", 6], ["stone", 4]] as const) h.say(s, `give ${name} ${count}`);
    s.command(CMD_LEARN, w => w.u16(h.reg.index.get("core:zzzzzskateboard_engram")!)); h.run(300);
    s.command(CMD_CRAFT, w => { w.u16(item); w.u8(1); }); h.run(5400);
    expect(inv.total(item)).toBe(1);
    h.say(s, "tp 82 84"); h.run(400);
    // Set down at the feet and stepped onto in one command.
    s.command(CMD_VEHICLE, w => { w.u8(VEHICLE_RIDE); w.u8(inv.item.indexOf(item)); w.u16(0); });
    h.run(500);
    expect(s.own.skate!.move).toBe(BOARD_ON);
    const gettingOn = new RemoteSample();
    watcher.sampleRemote(gettingOn);
    const mounted = gettingOn.id.subarray(0, gettingOn.count).indexOf(s.driving);
    expect(mounted).toBeGreaterThanOrEqual(0);
    const onView = remoteVehiclePose(gettingOn, mounted);
    expect(onView.skateMove).toBe(BOARD_ON);
    expect(onView.boardFrom).toBe(s.own.skate!.boardFrom);
    expect(boardFromX(onView.boardFrom!)).toBeCloseTo(-.34, 1);
    expect(onView.wheelAngle).toBeGreaterThan(0);
    h.run(200);
    expect(inv.total(item)).toBe(0);
    const rec = [...h.host.records.byPid.values()].find(r => r.kind === h.reg.index.get(BOARD_ID))!;
    const e = h.host.records.entOf.get(rec.pid)!;
    expect(s.driving).toBe(e);
    const keys = h.pilots[0]!;
    keys.moveZ = 1; h.run(1500);
    expect(s.own.vz).toBeGreaterThan(3);
    const corrections = s.stats.corrections, health = s.vitals.at(V_HEALTH, s.serverTick);
    // Choose a shove-it while crouched, then let the board pop after the key is up.
    keys.moveZ = -1; keys.buttons = BTN_JUMP | BTN_RELOAD; h.run(90);
    keys.moveZ = 0; keys.buttons = BTN_JUMP; h.run(160);
    keys.buttons = 0; h.run(70);
    expect(s.own.skate!.trick).toBe(T_POP_SHOVE);
    // The watcher draws a few ticks behind.
    h.run(150);
    const remote = new RemoteSample(); watcher.sampleRemote(remote);
    const i = remote.id.subarray(0, remote.count).indexOf(e);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(remote.vehicleGear[i]).toBe(FLIP);
    expect(remoteVehiclePose(remote, i).skateTrick).toBe(T_POP_SHOVE);
    const past = new Past(), previous = new Past();
    expect(h.world.history.at(h.world.tick - 1, c.ent, past)).toBe(true);
    expect(past.skateMove).toBe(FLIP);
    expect(past.skateTrick).toBe(T_POP_SHOVE);
    expect(past.skateMotion & 63).toBeGreaterThan(1);
    expect(h.world.history.at(h.world.tick - 2, c.ent, previous)).toBe(true);
    const phase = (past.skatePhase + previous.skatePhase)/2;
    expect(h.world.history.sample(h.world.tick - 1.5, c.ent, past)).toBe(true);
    expect(past.skatePhase).toBeCloseTo(phase, 4);
    expect(past.skateTime).toBeGreaterThan(1);
    keys.buttons = 0; keys.moveZ = 0; h.run(1850);
    expect(s.own.skate!.bank).toBe(100);
    expect(s.stats.corrections).toBe(corrections);
    expect(s.vitals.at(V_HEALTH, s.serverTick)).toBe(health);
    // A pop with A tapped in the air: a 180, landed switch, which the watcher sees.
    keys.buttons = BTN_JUMP; h.run(250);
    keys.buttons = 0; h.run(70);
    keys.moveX = -1; h.run(130); keys.moveX = 0; h.run(800);
    expect(s.own.skate!.switched).toBe(true);
    watcher.sampleRemote(remote);
    expect(remoteVehiclePose(remote, remote.id.subarray(0, remote.count).indexOf(e)).switched).toBe(true);
    expect(s.stats.corrections).toBe(corrections);
    // A grab held into the landing stays on the board with half points and full health.
    keys.buttons = BTN_JUMP; h.run(250);
    keys.buttons = 0; h.run(70);
    keys.buttons = BTN_CROUCH; h.run(1000);
    keys.buttons = 0; h.run(200);
    expect(s.driving).toBe(e);
    expect(s.own.skate!.grade).toBe(GRADE_SLOPPY);
    expect(s.vitals.at(V_HEALTH, s.serverTick)).toBe(health);
    expect(h.host.falls.stats.fell).toBe(0);
    // A hard drop throws the rider down as a ragdoll.
    h.world.ents.setPosition(e, h.world.ents.x[e]!, 7, h.world.ents.z[e]!); c.ownDirty = true;
    h.run(1800);
    expect(h.host.falls.stats.fell).toBe(1);
    expect(s.driving).toBe(-1);
    expect(h.host.urban.occupancy.seatOf(me.pid)).toBeNull();
    const lost = (health - s.vitals.at(V_HEALTH, s.serverTick)) / 1e6;
    expect(lost).toBeGreaterThan(0); expect(lost).toBeLessThanOrEqual(8);
    h.run(5000);
    expect(h.host.falls.stats.rose).toBe(1);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("packing returns one kit, protects cargo and restores the deck's condition", () => {
  const mod = listener("bonus", ["item.gain"]);
  mod.heard.each = event => {
    if (event.data.why === "pack skateboard") event.data.n = 2;
  };
  const h = new Harness({}, 1, 60, { dev: true, modules: [mod.def], clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(3)) });
  try {
    const s = h.join("skater");
    h.run(600);
    const c = h.client(s)!, me = h.host.records.byPid.get(c.pid)!, items = h.host.items;
    const inv = items.inv(me), ents = h.world.ents, kit = h.reg.index.get(BOARD_KIT)!;
    ents.setPosition(c.ent, 82, 0, 84);
    const board = h.host.spawnVehicle(BOARD_ID, 83, 84, me.team, 0, { hull: .65 });
    const handle = makeHandle(board, ents.gen[board]!), rec = h.host.records.byPid.get(ents.pid[board]!)!;
    expect(h.host.urban.mount(c, board)).toBe(RESULT_OK);
    h.run(700);
    // Ridden and rolling, it stays under the rider; stopped, F steps off and picks it up in one go.
    ents.vx[board] = 3;
    expect(h.host.vehicles.packBoard(c, handle)).toBe(RESULT_DENIED);
    ents.vx[board] = 0;
    const wood = h.reg.index.get("core:wood")!;
    items.mint(rec, wood, 1);
    h.host.vehicles.packBoard(c, handle);
    expect(c.drive).toBe(-1);
    expect(c.open).toBe(rec.pid);
    expect(inv.total(kit)).toBe(0);
    items.burn(rec, items.inv(rec).item.indexOf(wood), 1);
    const stone = h.reg.index.get("core:stone")!;
    items.mint(me, stone, 65535);
    expect(h.host.vehicles.packBoard(c, handle)).toBe(RESULT_FULL);
    expect(ents.resolve(handle)).toBe(board);
    for (let i = 0; i < 2; i++) {
      const slot = inv.item.indexOf(stone);
      items.burn(me, slot, inv.count[slot]!);
    }
    const condition = rec.vitals!.at(V_HEALTH, h.world.tick) / rec.vitals!.max[V_HEALTH]!;
    s.command(CMD_VEHICLE, w => { w.u8(VEHICLE_PACK); w.u32(handle); });
    h.run(250);
    expect(inv.total(kit)).toBe(1);
    const slot = inv.item.indexOf(kit);
    expect(inv.dur[slot]! / 1000).toBeCloseTo(condition, 3);
    const packedCondition = inv.dur[slot]! / 1000;
    expect(h.host.records.byPid.has(rec.pid)).toBe(false);
    expect(h.host.vehicles.packBoard(c, handle)).toBe(RESULT_INVALID);
    expect(h.host.vehicles.deploy(c, slot, 86, 0, 84, 0)).toBe(RESULT_OK);
    expect(inv.total(kit)).toBe(0);
    const placed = [...h.host.records.byPid.values()].find(r => r.kind === rec.kind)!;
    expect(placed.pid).not.toBe(rec.pid);
    expect(placed.vitals!.at(V_HEALTH, h.world.tick) / placed.vitals!.max[V_HEALTH]!).toBeCloseTo(packedCondition, 3);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("E walks onto a parked board and brakes a rolling board to step off", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(3)) });
  try {
    const s = h.join("rider"), w = h.join("observer");
    h.run(600);
    const c = h.client(s)!, rec = h.host.records.byPid.get(c.pid)!;
    h.say(s, "enablecheats"); h.say(s, "tp 82 84");
    const board = h.host.spawnVehicle(BOARD_ID, 82, 87, rec.team, 0);
    h.pilots[0]!.yaw = Math.PI;
    h.run(300);
    h.pilots[0]!.buttons = BTN_USE;
    h.run(120);
    h.pilots[0]!.buttons = 0;
    h.run(430);
    expect(s.driving).toBe(board);
    expect(s.own.skate!.move).toBe(BOARD_ON);
    const word = s.own.skate!.boardFrom;
    expect(boardFromZ(word)).toBeCloseTo(-3, 1);
    expect(boardOnTicks(word)).toBeGreaterThan(60);
    const actor = h.ent(s), history = new Past();
    expect(h.world.history.at(h.world.tick - 2, actor, history)).toBe(true);
    expect(history.boardFrom).toBe(word);
    expect(history.skatePhase).toBeGreaterThan(0);
    expect(history.z).toBeLessThan(h.world.ents.z[board]! - 1);
    const eye = new Float64Array(3);
    expect(h.host.combat.eye(actor, eye, h.world.tick - 2, false)).toBe(true);
    expect(eye[2]!).toBeLessThan(h.world.ents.z[board]! - 1);
    expect(h.host.combat.castBodies(-1, eye[0]! - 1.2, eye[1]!, eye[2]!, 1, 0, 0, 2, 0, h.world.tick - 2)).toBe(actor);
    const seen = new RemoteSample(); w.sampleRemote(seen);
    const at = seen.id.subarray(0, seen.count).indexOf(board);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(remoteVehiclePose(seen, at)).toMatchObject({ skateMove: BOARD_ON, boardFrom: word, skateTrick: 0 });
    h.pilots[0]!.moveZ = 1;
    h.run(3000);
    expect(s.own.z).toBeGreaterThan(88);
    const keys = h.pilots[0]!;
    keys.moveZ = 0; keys.buttons = BTN_USE;
    h.run(75); keys.buttons = 0; h.run(250);
    expect(s.driving).toBe(board);
    expect(s.own.skate!.move).toBe(BOARD_OFF);
    const exit = s.own.skate!.boardFrom;
    expect(boardOffTicks(exit)).toBeGreaterThan(30);
    w.sampleRemote(seen);
    expect(remoteVehiclePose(seen, seen.id.subarray(0, seen.count).indexOf(board))).toMatchObject({ skateMove: BOARD_OFF, boardFrom: exit });
    h.run(2300);
    expect(s.driving).toBe(-1);
    expect(h.world.ents.x[actor]! - h.world.ents.x[board]!).toBeCloseTo(boardFromX(exit), 1);
    expect(h.world.ents.y[actor]).toBeCloseTo(h.world.ents.y[board]!, 2);
    expect(Math.hypot(h.world.ents.vx[board]!, h.world.ents.vz[board]!)).toBeLessThan(.02);
  } finally { h.host.shutdown(); }
});

test("losing manual balance sends both views the running recovery", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(3)) });
  try {
    const s = h.join("skater"), watcher = h.join("watcher");
    h.run(400);
    const c = h.client(s)!, ents = h.world.ents, actor = c.ent;
    const board = h.host.spawnVehicle(BOARD_ID, 83, 84, h.host.records.byPid.get(c.pid)!.team, 0);
    ents.setPosition(actor, 82.6, 0, 84);
    expect(h.host.urban.mount(c, board)).toBe(RESULT_OK);
    h.run(1500);
    const keys = h.pilots[0]!;
    keys.moveZ = 1; h.run(1600);
    keys.moveZ = 0; keys.moveX = 1; keys.buttons = BTN_PRONE;
    for (let t = 0; t < 45 && c.drive >= 0; t++) h.run(34);
    expect(c.drive).toBe(-1);
    keys.moveX = 0; keys.buttons = 0;
    const word = ents.react[actor]!;
    expect(isSkateRecoil(word)).toBe(true);
    expect(reactAge(word, h.world.tick)).toBeLessThan(3);
    const p = [ents.x[actor]!, ents.z[actor]!];
    h.run(260);
    expect(s.own.react).toBe(word);
    const view = new RemoteSample(); watcher.sampleRemote(view);
    const found = view.id.subarray(0, view.count).indexOf(actor);
    expect(view.react[found]).toBe(word);
    expect(Math.hypot(ents.x[actor]!-p[0]!, ents.z[actor]!-p[1]!)).toBeGreaterThan(.04);
    expect(h.host.falls.stats.fell).toBe(0);
    h.run(800);
    expect(ents.react[actor]).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a blocked sidewalk side redirects the step and a late blocker cancels it", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(3)) });
  try {
    const s = h.join("skater"), blocker = h.join("pedestrian");
    h.run(600);
    const c = h.client(s)!, actor = h.ent(blocker), ents = h.world.ents;
    const board = h.host.spawnVehicle(BOARD_ID, 83, 84, h.host.records.byPid.get(c.pid)!.team, 0);
    ents.setPosition(c.ent, 82.6, 0, 84);
    expect(h.host.urban.mount(c, board)).toBe(RESULT_OK);
    h.run(1500);
    ents.setPosition(actor, 82.13, 0, 84);
    h.host.urban.dismount(c); h.run(200);
    expect(s.own.skate!.move).toBe(BOARD_OFF);
    const exit = s.own.skate!.boardFrom;
    expect(boardFromX(exit)).toBeCloseTo(.55, 2);
    expect(boardOffTicks(exit)).toBe(BOARD_OFF_TICKS);
    ents.setPosition(actor, 83.9, 0, 84);
    h.run(1050);
    expect(s.driving).toBe(board);
    expect(s.own.skate!.move).toBe(ROLL);
    ents.setPosition(actor, 90, 0, 84);
    h.host.urban.dismount(c); h.run(1500);
    expect(s.driving).toBe(-1);
    expect(ents.x[c.ent]! - ents.x[board]!).toBeCloseTo(-.55, 1);
  } finally { h.host.shutdown(); }
});
