import { expect, test } from "bun:test";
import { FarRoadLights } from "../../client/core/far-road-lights.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { makeHandle } from "../../shared/ids.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { RESULT_OK, S_ROAD_LIGHTS } from "../../shared/net/protocol.ts";
import { writeRoadLight } from "../../shared/net/road-lights.ts";
import { type EntityView, quantX, quantY, type ViewRing } from "../../shared/net/view.ts";
import { BTN_JUMP } from "../../shared/sim/character.ts";
import { packVehiclePose } from "../../shared/sim/vehicle-body.ts";
import { vehicleRotation } from "../../shared/sim/vehicle-frame.ts";
import { packVehicleQuaternionPair } from "../../shared/sim/vehicle-presentation.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { house } from "../fixtures/house.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

function rows(lights: FarRoadLights, tick: number) {
  const result: { id: number; gen: number; kind: number; x: number; y: number; z: number; yaw: number; pitch: number; roll: number; reverse: boolean }[] = [];
  lights.sample(tick, (id, gen, kind, x, y, z, yaw, pitch, roll, reverse) => result.push({ id, gen, kind, x, y, z, yaw, pitch, roll, reverse }));
  return result;
}

function packet(tick: number, x: number, yaw: number, gen = 1, count = 1): Uint8Array {
  const w = new BitWriter(512);
  w.u32(tick);
  w.u8(count);
  for (let i = 0; i < count; i++) writeRoadLight(w, makeHandle(i + 20, gen), 55, x, -12.5, 8021.125, yaw, .125, -.25, true);
  return w.bytes();
}

test("far lamps sample turns through loss and ignore stale or incomplete sets", () => {
  const lights = new FarRoadLights();
  lights.delay = 2;
  const receive = (bytes: Uint8Array) => lights.receive(new BitReader(bytes));
  receive(packet(100, 4, 3.1));
  receive(packet(106, 10, -3.1));
  receive(packet(106, 100, 1));
  receive(packet(103, 80, 1));
  receive(packet(112, 20, 1, 1, 2).slice(0, -2));
  receive(packet(112, 30, 1, 1, 9));
  const [lamp] = rows(lights, 105);
  expect(lamp).toMatchObject({ id: 20, gen: 1, kind: 55, x: 7, y: -12.5, z: 8021.125, reverse: true });
  expect(Math.abs(Math.abs(lamp!.yaw) - Math.PI)).toBeLessThan(.02);
  expect(lamp!.pitch).toBeCloseTo(.125, 2);
  expect(lamp!.roll).toBeCloseTo(-.25, 1);
  expect(rows(lights, 119)[0]!.x).toBe(16);
  expect(rows(lights, 124)).toHaveLength(0);
  receive(packet(130, 40, 1, 2));
  expect(rows(lights, 130)[0]).toMatchObject({ gen: 2, x: 40 });
  receive(packet(136, 420, 0, 2));
  expect(rows(lights, 138)[0]!.x).toBe(420);
  receive(packet(142, 0, 0, 2, 0));
  expect(rows(lights, 143)).toHaveLength(0);
  lights.clear();
  receive(packet(4, 10, 0));
  expect(rows(lights, 4)).toHaveLength(1);
});

const world = () => new Harness({}, 2, 60, { dev: true, wild: false, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(16)) });
const seen = (s: ClientSession) => rows(s.roadLights, s.renderClock);

test("a car's distant and full poses agree at street and motorway speeds", () => {
  const h = world();
  try {
    const watcher = h.join("watcher");
    h.run(500);
    const full = new RemoteSample(), kind = h.reg.index.get("core:compact")!;
    const views = (watcher as unknown as { drawn: ViewRing<EntityView> }).drawn;
    const car = 180, gen = 1, handle = makeHandle(car, gen);
    for (const [speed, delay] of [[12, 2], [45, 4]] as const) {
      const pose = (tick: number) => ({ x: 400 - (tick - 100) * speed / 30, y: 0, z: 300,
        yaw: 3 + (tick - 100) * .035, pitch: .04 + (tick - 100) * .003, roll: -.05 + (tick - 100) * .004 });
      const q = new Float64Array(4);
      watcher.roadLights.clear();
      for (const tick of [100, 106]) {
        const w = new BitWriter(80), p = pose(tick);
        w.u32(tick); w.u8(1);
        writeRoadLight(w, handle, kind, p.x, p.y, p.z, p.yaw, p.pitch, p.roll, false);
        watcher.roadLights.receive(new BitReader(w.bytes()));
      }
      for (let tick = 100; tick <= 114; tick++) {
        if (tick === 104) continue;
        const frame = views.alloc(tick);
        if (tick < 105 || tick >= 112) continue;
        const p = pose(tick);
        vehicleRotation(p, q);
        frame.push(car, gen, kind, quantX(p.x), quantY(p.y), quantX(p.z), Math.round(p.yaw * 1024 / (2 * Math.PI)) & 1023, 0, 0);
        frame.vehiclePose[0] = packVehiclePose(p.pitch, p.roll, 0);
        frame.vehicleAttitudeA[0] = packVehicleQuaternionPair(q[0]!, q[1]!);
        frame.vehicleAttitudeB[0] = packVehicleQuaternionPair(q[2]!, q[3]!);
      }
      for (const at of [103.25, 104.5, 105, 107.5, 110.5]) {
        watcher.renderClock = at + delay;
        watcher.sampleRemote(full, delay);
        expect(full.id[0]).toBe(car);
        const lamp = seen(watcher)[0]!;
        expect(Math.abs(lamp.x - full.x[0]!)).toBeLessThan(.09);
        vehicleRotation(lamp, q);
        const dot = q[0]! * full.vehicleQx[0]! + q[1]! * full.vehicleQy[0]! + q[2]! * full.vehicleQz[0]! + q[3]! * full.vehicleQw[0]!;
        expect(2 * Math.acos(Math.min(1, Math.abs(dot)))).toBeLessThan(.04);
      }
      watcher.renderClock = 112 + delay;
      watcher.sampleRemote(full, delay);
      expect(full.count).toBe(0);
      expect(Math.abs(seen(watcher)[0]!.x - pose(112).x)).toBeLessThan(.09);
    }
  } finally { h.host.shutdown(); }
});

test("a distant driver shows lamps by night and while reversing by day", () => {
  const h = world();
  try {
    const driver = h.join("driver"), watcher = h.join("watcher");
    h.run(600);
    const c = h.client(driver)!, w = h.client(watcher)!, ents = h.world.ents;
    const car = h.host.spawnVehicle("core:compact", 300, 300, 0);
    const entry = h.reg.vehicle[ents.kind[car]!]!.seats[0]!.entry;
    ents.setPosition(c.ent, 300 + entry[0], 0, 300 + entry[2]);
    ents.setPosition(w.ent, 700, 0, 300);
    h.host.exec("settime 22");
    h.run(400);
    expect(seen(watcher)).toHaveLength(0);
    expect(h.host.urban.mount(c, car)).toBe(RESULT_OK);
    h.run(1000);
    h.pilots[0]!.moveZ = 1;
    h.run(600);
    expect(seen(watcher)[0]).toMatchObject({ id: car, gen: ents.gen[car], kind: ents.kind[car], reverse: false });
    const full = new RemoteSample();
    watcher.sampleRemote(full);
    expect(full.id.subarray(0, full.count)).not.toContain(car);
    expect(seen(driver)).toHaveLength(0);
    const far = (metres: number) => ents.setPosition(w.ent, ents.x[car]! + metres, 0, ents.z[car]!);
    h.pilots[0]!.moveZ = 0;
    h.pilots[0]!.buttons = BTN_JUMP;
    far(175);
    h.run(700);
    watcher.sampleRemote(full);
    expect(full.id.subarray(0, full.count)).toContain(car);
    expect(seen(watcher)[0]!.id).toBe(car);
    far(520);
    h.run(300);
    expect(seen(watcher)).toHaveLength(0);
    far(400);
    h.host.exec("settime 12");
    h.run(300);
    expect(seen(watcher)).toHaveLength(0);
    h.pilots[0]!.moveZ = -1;
    h.run(500);
    expect(seen(watcher)[0]).toMatchObject({ id: car, reverse: true });
    h.pilots[0]!.moveZ = 0;
    h.host.urban.dismount(c);
    h.run(1500);
    expect(seen(watcher)).toHaveLength(0);
  } finally { h.host.shutdown(); }
});

test("a capped distant street spends under a kilobyte per second", () => {
  const h = world();
  try {
    const watcher = h.join("watcher");
    h.run(600);
    h.world.ents.setPosition(h.client(watcher)!.ent, 600, 0, 300);
    h.host.exec("settime 22");
    const cars: number[] = [];
    for (let i = 0; i < 9; i++) {
      const x = 300 - 6 * i;
      const car = h.host.spawnVehicle("core:compact", x, 300, 0);
      const npc = h.host.spawnCreature("core:civilian", x + 1.5, 300, 1);
      expect(h.host.urban.seatNpc(npc, car)).toBe(RESULT_OK);
      cars.push(car);
    }
    h.run(1300);
    const drive = () => { for (const car of cars) h.host.urban.drive(car, 0, 127, BTN_JUMP); };
    h.run(700, drive);
    expect(seen(watcher).map(row => row.id)).toEqual(cars.slice(0, 8));
    let packets = 0, bytes = 0;
    watcher.tap = { sent() {}, snapshot() {}, received(kind, _sub, size) {
      if (kind === S_ROAD_LIGHTS) { packets++; bytes += size; }
    } };
    const start = h.world.tick;
    while (h.world.tick < start + 30) h.run(10, drive);
    expect(packets).toBe(5);
    expect(bytes).toBeLessThan(1000);

    const car = cars[0]!, ents = h.world.ents;
    const garage = house(h.world.structs, 0, 295.5, 295.5, 999_005);
    garage.room(0, 0, 3);
    const floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
    ents.setPosition(car, 300, floor + .01, 300);
    h.world.history.discontinuity(car);
    h.run(700, drive);
    expect(seen(watcher).map(row => row.id)).toEqual(cars.slice(1));
    h.client(watcher)!.admin = true;
    h.run(400, drive);
    expect(seen(watcher).map(row => row.id)).toContain(car);
  } finally { h.host.shutdown(); }
});
