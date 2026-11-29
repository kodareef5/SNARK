import { expect, test } from "bun:test";
import { App } from "../../client/core/app.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { ROAD_LIGHT_AT } from "../../client/core/render/packet.ts";
import { roadLight } from "../../client/core/render/road-beams.ts";
import { Scene, type OwnBody } from "../../client/core/render/scene.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { AnimState, CUE_DEAD } from "../../shared/anim/pose.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { F_PROP } from "../../shared/sim/entities.ts";
import { boxMesh, buildPack } from "../../tools/pack/write.ts";
import { flatMap } from "../fixtures/map.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { Harness } from "../fixtures/net.ts";
import { flatWorld } from "../fixtures/world.ts";

const first = ROAD_LIGHT_AT + 4;
function street() {
  const world = flatWorld(3), cam = new Camera(), remote = new RemoteSample();
  const scene = new Scene(world, world.reg, parsePack(buildPack([], defaultPalette())));
  cam.x = 96; cam.y = 1.7; cam.z = 64;
  scene.assets.tier = tierOf("lowpoly");
  scene.hour = 22;
  const addCar = (id: number, x: number, z: number) => {
    const i = remote.count++;
    remote.id[i] = id;
    remote.gen[i] = 5;
    remote.kind[i] = world.kind("core:compact");
    remote.x[i] = cam.x + x;
    remote.z[i] = cam.z + z;
    remote.vehicleEngineOn[i] = 1;
    return i;
  };
  const frame = () => { scene.now += 200; return scene.build(cam, remote).frame; };
  return { scene, world, cam, remote, addCar, frame };
}

test("a car behind the camera lights the street into view", () => {
  const { scene, remote, addCar, frame } = street();
  const i = addCar(42, 0, -14);
  const night = frame();
  expect(roadLight(night, 0, -1.7, 32, 0, 1, 0)).toBeGreaterThan(.15);
  expect(scene.roadLighting.lenses.count).toBe(0);
  scene.hour = 12;
  expect(frame()[ROAD_LIGHT_AT]).toBe(0);
  remote.z[i] += 30;
  remote.vehicleGear[i] = -1;
  const day = frame();
  expect(day[first + 3]).toBe(0);
  expect(roadLight(day, 0, -1.7, 10, 0, 1, 0)).toBeGreaterThan(0);
  expect(scene.roadLighting.lenses.count).toBe(2);
  remote.vehicleEngineOn[i] = 0;
  expect(frame()[ROAD_LIGHT_AT]).toBe(0);
  expect(scene.roadLighting.lenses.count).toBe(0);
});

test("the driver and passenger keep their own car's beam in traffic", () => {
  const { scene, world, cam, remote, addCar, frame } = street();
  const close = addCar(1, 0, 5), host = addCar(2, 4, 16);
  expect(frame()[first]).toBeCloseTo(0);
  const body: OwnBody = { kind: world.kind("core:survivor"), x: cam.x + 4, y: 0, z: cam.z + 16, yaw: 0,
    state: new AnimState(), tick: 1, firstPerson: false, colors: new Uint8Array(6), gear: new Uint16Array(6), look: null,
    id: 3, attachment: { host: 2, slot: 2, generation: 5 } };
  scene.own = body;
  expect(frame()[first]).toBeCloseTo(4);
  body.id = 2; body.generation = 5; body.attachment = undefined;
  body.kind = remote.kind[host]!; body.x = cam.x + 6;
  body.vehicle = { pitch: 0, roll: 0, steering: 0, wheelAngle: 0, engineOn: true, gear: -1 };
  scene.skip = body.id;
  remote.vehicleEngineOn[host] = 0;
  expect(frame()[first]).toBeCloseTo(6);
  expect(scene.roadLighting.lenses.count).toBe(6);
  body.vehicle.engineOn = false;
  remote.vehicleEngineOn[host] = 1;
  remote.flags[close] = F_PROP >>> 1;
  expect(frame()[ROAD_LIGHT_AT]).toBe(0);
  expect(scene.roadLighting.lenses.count).toBe(0);
});

test("a full body takes over its distant lights, including death and ID reuse", () => {
  const { scene, cam, world, remote, addCar, frame } = street();
  const kind = world.kind("core:compact");
  scene.roadLighting.distant = { sample: (_, show) => show(42, 5, kind, cam.x, 0, cam.z + 200, 0, 0, 0, false) };
  expect(frame()[ROAD_LIGHT_AT]).toBe(0);
  const far = scene.roadLighting.lenses.count;
  expect(far).toBeGreaterThan(0);
  const i = addCar(42, 0, 200);
  frame();
  expect(scene.roadLighting.lenses.count).toBe(far);
  remote.cue[i] = CUE_DEAD;
  frame();
  expect(scene.roadLighting.lenses.count).toBe(0);
  remote.gen[i] = 6; remote.kind[i] = world.kind("core:survivor"); remote.cue[i] = 0;
  frame();
  expect(scene.roadLighting.lenses.count).toBe(0);
  remote.count = 0;
  scene.roadLighting.on = false;
  frame();
  expect(scene.roadLighting.lenses.count).toBe(0);
});

test("a driver sees the headlights in the playing client's frame", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(4)) });
  try {
    const session = h.join("driver", {}, { manual: true });
    const pack = buildPack([{ id: "core:missing", lods: [boxMesh([.1, .1, .1], 1)] }], defaultPalette());
    const app = new App(session, h.reg, parsePack(pack));
    const run = (ms: number) => h.run(ms, now => { app.frame(now, 640, 360); });
    run(450);
    const { x, z } = h.world.spawn, ents = h.world.ents, client = h.client(session)!;
    const car = h.host.spawnVehicle("core:compact", x, z - 8, 0);
    const entry = h.reg.vehicle[ents.kind[car]!]!.seats[0]!.entry;
    ents.setPosition(client.ent, x + entry[0], 0, z - 8 + entry[2]);
    h.world.history.discontinuity(client.ent);
    h.host.exec("settime 22");
    run(400);
    expect(h.host.urban.mount(client, car)).toBe(0);
    run(1300);
    app.key("KeyW", true);
    run(500);
    expect(session.driving).toBe(car);
    expect(app.scene!.own!.vehicle!.engineOn).toBe(true);
    const night = app.scene!.packet.frame;
    expect(night[first + 3]).toBeGreaterThan(0);
    expect(night[first + 7]).toBe(0);
    h.host.exec("settime 12");
    run(500);
    expect(app.scene!.packet.frame[ROAD_LIGHT_AT]).toBe(0);
  } finally { h.host.shutdown(); }
});
