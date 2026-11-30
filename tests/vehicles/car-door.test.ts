// A car door held open by the one who sits by it (VEHICLE_DOOR, server/urban.ts) strikes whoever it passes at speed: they
// are hurt by the car's speed, thrown out the way the door stands and on with the car, everyone near is told of the blow
// (EVENT_IMPACT), and the door is knocked shut. Parked, or with the door shut, nobody is struck.
import { JACK_HAUL, JACKED_OUT, packSeatMove, REACT_STAGGER, reactKind } from "../../shared/anim/reactions.ts";
import { AnimState, CUE_DOWN, HumanAnim } from "../../shared/anim/pose.ts";
import { expect, test } from "bun:test";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { IMPACT_VEHICLE } from "../../shared/net/protocol.ts";
import { vehicleDoor } from "../../shared/sim/vehicle-body.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { Harness } from "../fixtures/net.ts";
import { flatMap } from "../fixtures/map.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { B_HEAD, B_HIPS, B_LOWER_LEG_L, B_LOWER_LEG_R, B_UPPER_CHEST, HUMAN } from "../../shared/anim/human.ts";
import { createOccupantSeat, OccupantBody, occupantSeat } from "../../shared/anim/occupant.ts";
import { boneToModel } from "../../shared/anim/skeleton.ts";

function road() {
  const h = new Harness({}, 5, 60, { dev: true, clips: NO_CLIPS, rigs: [], wild: false, map: writeMap(flatMap(4)) });
  const s = h.join("walker");
  h.run(600);
  const a = h.world.ents, c = h.client(s)!;
  const car = h.host.spawnVehicle("core:compact", 100, 60, 0);
  const driver = h.host.spawnCreature("core:civilian", 101.5, 60, 1);
  expect(h.host.urban.seatNpc(driver, car, "driver")).toBe(0);
  h.run(1500);
  expect(h.host.urban.seatedNpc(driver)).toBe(true);
  // The walker stands where the driver's door, on the car's +X side, swings as the car comes up the road along +Z.
  a.setPosition(c.ent, 100 + 1.25 + 0.4, 0, 80);
  h.world.history.discontinuity(c.ent);
  h.run(300);
  return { h, s, a, c, car, driver, rec: h.host.records.byPid.get(c.pid)! };
}

/** Drives the car up the road at `speed` m/s until it has passed the walker. */
function driveBy(h: Harness, a: Harness["world"]["ents"], car: number, speed: number): void {
  h.run(4000, () => {
    if (a.z[car]! < 90) { a.vz[car] = speed; a.vx[car] = 0; }
  });
}

test("a door held open on a passing car strikes, throws and hurts the walker, everyone is told, and it is knocked shut", () => {
  const { h, s, a, c, car, driver, rec } = road();
  try {
    expect(h.host.urban.toggleDoor(a.pid[driver]!)).toBe(true);
    h.run(500);
    expect(vehicleDoor(a.vehicleDoors[a.vrow[car]!]!, 0)).toBe(1);
    const health = h.host.survival.value(rec, V_HEALTH);
    s.impacts.length = 0;
    const x = a.x[c.ent]!;
    driveBy(h, a, car, 9);
    expect(h.host.urban.doorStruck).toBe(1);
    expect(h.host.survival.value(rec, V_HEALTH)).toBeLessThan(health - 10);
    // Thrown out from the car's side, and on up the road with it.
    expect(a.x[c.ent]!).toBeGreaterThan(x + 1);
    expect(a.z[c.ent]!).toBeGreaterThan(80.5);
    expect(s.impacts.some((im) => im.kind === IMPACT_VEHICLE && im.id === c.ent)).toBe(true);
    // The blow knocked the door shut and let go of it.
    expect(vehicleDoor(a.vehicleDoors[a.vrow[car]!]!, 0)).toBe(0);
  } finally { h.host.shutdown(); }
});

test("struck off their feet, a survivor falls as a ragdoll thrown by the door and gets up (Knockdowns); with the rule off, they keep their footing", () => {
  const far: number[] = [];
  for (const on of [true, false]) {
    const { h, a, c, car, driver, rec } = road();
    try {
      h.host.setSetting("Knockdowns", String(on));
      h.host.urban.toggleDoor(a.pid[driver]!);
      h.run(500);
      const x = a.x[c.ent]!;
      let down = false;
      h.run(6000, () => {
        if (a.z[car]! < 90) { a.vz[car] = 9; a.vx[car] = 0; }
        if ((a.cue[c.ent]! & CUE_DOWN) !== 0) down = true;
      });
      expect(h.host.urban.doorStruck).toBe(1);
      expect([down, h.host.falls.stats.rose, h.host.falls.isDown(c.ent)]).toEqual([on, on ? 1 : 0, false]);
      expect(rec.buffs.length).toBe(0);
      far.push(a.x[c.ent]! - x);
    } finally { h.host.shutdown(); }
  }
  // Knocked off their feet they go farther than one who keeps them.
  expect(far[0]).toBeGreaterThan(far[1]! + 0.3);
});

test("with the door shut, or the car slow, the walker is not struck", () => {
  for (const [open, speed] of [[false, 9], [true, 1.5]] as const) {
    const { h, a, car, driver } = road();
    try {
      if (open) h.host.urban.toggleDoor(a.pid[driver]!);
      h.run(500);
      driveBy(h, a, car, speed);
      expect(h.host.urban.doorStruck).toBe(0);
    } finally { h.host.shutdown(); }
  }
});

test("the door stays open through the sixteenth tick after a jack", () => {
  const { h, a, car, driver } = road();
  try {
    const at = [0, 0, 0], urban = h.host.urban;
    urban.door(car, h.reg.vehicle[a.kind[car]!]!.seats[0]!, .4, at);
    const thief = h.host.spawnCreature("core:civilian", at[0]! + .4, at[2]!, 1);
    expect(urban.jackNpc(thief, car)).toBe(0);
    const due = urban.occupancy.pending(a.pid[thief]!)!.dueAt;
    const open = () => vehicleDoor(a.vehicleDoors[a.vrow[car]!]!, 0);
    while (h.world.tick < due) h.server.tick();
    expect(urban.occupancy.occupant(a.pid[car]!, "driver")).toBe(a.pid[thief]);
    expect(open()).toBe(1);
    while (h.world.tick < due + 16) h.server.tick();
    expect(open()).toBe(1);
    expect(a.seatSlot[driver]).toBe(0);
    expect(reactKind(a.react[driver]!)).toBe(REACT_STAGGER);
    expect(a.driven[driver]).toBe(3);
    h.server.tick();
    expect(open()).toBeLessThan(1);
    while (h.world.tick < due + 22) h.server.tick();
    expect(open()).toBeGreaterThan(0);
    expect(open()).toBeLessThan(.5);
    while (h.world.tick < due + 29) h.server.tick();
    expect(open()).toBe(0);
    expect([a.driven[driver], a.react[driver]]).toEqual([0, 0]);
    expect(a.x[driver]!).toBeGreaterThan(a.x[car]!);
  } finally { h.host.shutdown(); }
});

test("the driver and thief clear the open door as the pull turns rearward", () => {
  const reg = coreRegistry(), car = reg.vehicle[reg.index.get("core:compact")!]!;
  const carrier = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  const anim = new HumanAnim(NO_CLIPS), st = new AnimState();
  for (const seat of car.seats) {
    const side = Math.sign(seat.entry[0]), door = car.doors[seat.door!]!, [hx, , hz] = door.hinge!;
    const behindPanel = (x: number, z: number) => side * ((hx - x) * Math.cos(door.open!) - (hz - z) * Math.sin(door.open!));
    const slot = createOccupantSeat(), body = new OccupantBody();
    st.react = packSeatMove(JACKED_OUT, 0, 9);
    occupantSeat(car, { ...seat, driver: true }, carrier, 0, slot);
    for (const t of [0, 2, 4, 5, 6, 7, 8]) {
      body.vehicle(anim, st, t, slot, HUMAN.rest);
      for (const bone of [B_HIPS, B_UPPER_CHEST, B_HEAD]) {
        for (const cap of [HUMAN.capA, HUMAN.capB]) {
          const i = bone * 3, p = [0, 0, 0];
          boneToModel(body.solved, bone, cap[i]!, cap[i + 1]!, cap[i + 2]!, p);
          const x = body.frame[0]! + p[0]!, z = body.frame[2]! + p[2]!;
          expect(behindPanel(x, z)).toBeGreaterThan(HUMAN.capR[bone]!);
          // The back edge of the compact door is 0.80 m aft of the car origin.
          if (z - HUMAN.capR[bone]! < -.80) expect(side * x - HUMAN.capR[bone]!).toBeGreaterThan(car.spec.halfWidth);
        }
      }
      if (t === 4) {
        expect(side * body.anchor[0]!).toBeGreaterThan(car.spec.halfWidth);
        expect(seat.anchor[2] - body.anchor[2]!).toBeLessThan(side * (body.anchor[0]! - seat.anchor[0]));
      }
      if (t === 8) {
        const aft = seat.anchor[2] - body.anchor[2]!, out = side * body.anchor[0]! - car.spec.halfWidth;
        expect(aft).toBeGreaterThan(.8);
        expect(aft).toBeGreaterThan(out);
        expect(body.anchor[2]!).toBeGreaterThan(-car.spec.halfLength);
      }
    }
    const knee = side > 0 ? B_LOWER_LEG_L : B_LOWER_LEG_R;
    st.react = packSeatMove(JACK_HAUL, 0, 22);
    for (const t of [0, 2, 4, 6, 8, 10, 12, 14]) {
      body.vehicle(anim, st, t, slot, HUMAN.rest);
      for (const bone of [B_HIPS, knee]) {
        const x = body.frame[0]! + body.solved.pos[bone * 3]!, z = body.frame[2]! + body.solved.pos[bone * 3 + 2]!;
        expect(behindPanel(x, z), `bone ${bone} at tick ${t}`).toBeGreaterThan(HUMAN.capR[bone]!);
      }
    }
  }
});
