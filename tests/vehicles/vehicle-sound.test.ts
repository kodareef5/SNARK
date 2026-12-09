// Vehicles are heard from the state their snapshots carry, each by its family before the shared car's; the horn as told,
// and the driven car's brakes and gears from its prediction.
import { expect, test } from "bun:test";
import { App } from "../../client/core/app.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { Resolver } from "../../client/core/sound/resolve.ts";
import { ActionSounds } from "../../client/core/sound/actions.ts";
import type { Hear } from "../../client/core/sound/bodies.ts";
import { VEHICLE_LOOPS, VehicleSounds, engineLayers, type DriveView } from "../../client/core/sound/vehicles.ts";
import { BOATS } from "../../content/vehicles/boat.ts";
import { HELICOPTERS } from "../../content/vehicles/helicopter.ts";
import { KEYS, cueKey, vehicleFamilies } from "../../shared/sound/cues.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { handleIndex, makeHandle } from "../../shared/ids.ts";
import { EVENT_HORN, RESULT_OK } from "../../shared/net/protocol.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { buildPack } from "../../tools/pack/write.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { LOOK_BYTES, LOOK_SEX } from "../../shared/anim/look.ts";
import { JACKED_OUT, packSeatMove } from "../../shared/anim/reactions.ts";
import { withVehicleDoor } from "../../shared/sim/vehicle-panels.ts";
import { Heightfield } from "../../shared/world/heightfield.ts";
import { flatWorld } from "../fixtures/world.ts";

test("every livery and wreck is heard by its vehicle's family before the shared car's", () => {
  for (const d of HELICOPTERS) expect(vehicleFamilies(d.id, d.aliases)).toEqual(["core:helicopter"]);
  for (const d of BOATS) expect(vehicleFamilies(d.id, d.aliases)).toEqual(["core:boat"]);
  expect(vehicleFamilies("core:boat_wreck")).toEqual(["core:boat"]);
  expect(vehicleFamilies("core:helicopter_wreck")).toEqual(["core:helicopter"]);
  expect(vehicleFamilies("core:compact_abandoned")).toEqual(["core:smallcar"]);
  const r = new Resolver(new Map([["core:helicopter/sound/engine/idle", 3], ["core:boat/sound/engine/idle", 4], ["core:vehicle/sound/engine/idle", 9]]), (id) => vehicleFamilies(id));
  expect(r.find(r.owner("core:helicopter_police"), cueKey("engine/idle"))).toBe(3);
  expect(r.find(r.owner("core:boat_rescue"), cueKey("engine/idle"))).toBe(4);
  expect(r.find(r.owner("core:compact"), cueKey("engine/idle"))).toBe(9);
});

test("a jet ski is heard as a speedboat by its aliases, and the hidden jet as a plane", () => {
  const reg = flatWorld().reg;
  // As the client finds a vehicle's families (client/core/sound/sounds.ts): from its id and its definition's aliases.
  const families = (id: string): string[] => {
    const d = reg.defs[reg.index.get(id)!]!;
    return vehicleFamilies(id, "aliases" in d ? (d.aliases ?? []) : []);
  };
  expect(families("core:riptide")).toEqual(["core:speedboat", "core:boat"]);
  expect(families("core:jet")).toEqual(["core:plane"]);
  const ids = ["core:plane/sound/engine/idle", "core:speedboat/sound/engine/idle", "core:speedboat/sound/slam", "core:boat/sound/hull/slow"];
  const r = new Resolver(new Map(ids.map((id, i) => [id, i])), families);
  const riptide = r.owner("core:riptide"), jet = r.owner("core:jet");
  expect([cueKey("engine/idle"), cueKey("vehicle/slam"), cueKey("vehicle/hull/slow")].map((k) => r.find(riptide, k))).toEqual([1, 2, 3]);
  expect(r.find(jet, cueKey("engine/idle"))).toBe(0);
});

test("the cars, vans, patrol cars and flyers once heard as the shared car each find a family by their own words", () => {
  const want: Record<string, string[]> = {
    "core:berlinetta": ["core:sportscar"], "core:veloce": ["core:sportscar"], "core:fastback": ["core:sportscar"], "core:zephyr": ["core:sportscar"],
    "core:compact": ["core:smallcar"], "core:taxi": ["core:smallcar"], "core:panel_van": ["core:van"], "core:caravan": ["core:van"],
    "core:patrol_jeep": ["core:police", "core:muscle"], "core:patrol_sedan": ["core:police", "core:muscle"], "core:concept003": ["core:electric"],
    "core:survey_drone": ["core:drone"], "core:air_carrier": ["core:heavylift", "core:helicopter"], "core:air_trailer": ["core:trailer"],
  };
  const reg = flatWorld().reg, aliases = (id: string): readonly string[] => {
    const d = reg.defs[reg.index.get(id)!]!;
    return "aliases" in d ? (d.aliases ?? []) : [];
  };
  for (const [id, families] of Object.entries(want)) expect(vehicleFamilies(id, aliases(id))).toEqual(families);
  // A patrol car's siren is its family's, its engine the muscle car's, and its brakes the shared car's.
  const r = new Resolver(new Map([["core:police/sound/siren", 1], ["core:muscle/sound/engine/idle", 2], ["core:vehicle/sound/brake", 3], ["core:helicopter/sound/wash", 4], ["core:vehicle/sound/engine/idle", 9]]), (id) => vehicleFamilies(id, aliases(id)));
  const sedan = r.owner("core:patrol_sedan");
  expect([r.find(sedan, cueKey("vehicle/siren")), r.find(sedan, cueKey("engine/idle")), r.find(sedan, cueKey("vehicle/brake"))]).toEqual([1, 2, 3]);
  expect(r.find(r.owner("core:air_carrier"), cueKey("vehicle/wash"))).toBe(4);
  expect(r.find(r.owner("core:survey_drone"), cueKey("vehicle/wash"))).toBe(-1);
});

/** One vehicle in a sample, and what a frame of `VehicleSounds` asks for it: one-shots, and the loops it keeps on. */
function hearing(id: string, hf = flatWorld().hf) {
  const w = flatWorld(), r = new RemoteSample(), v = new VehicleSounds(w.reg, (o) => (o === id ? 5 : -1));
  r.vehicleHullCondition[0] = r.vehicleEngineCondition[0] = 1;
  r.count = 1; r.id[0] = 7; r.kind[0] = w.kind(id); r.x[0] = 30; r.y[0] = 4; r.z[0] = 30;
  const heard: string[] = [], looped: string[] = [], wanted: string[] = [];
  const frame = (ez = 40, drive: DriveView | null = null): void => {
    looped.length = 0;
    wanted.length = 0;
    v.update(r, hf, 30, 2, ez, -1, (owner, key) => heard.push(`${owner} ${KEYS[key]!.key}`), (slot, owner, key, _x, _y, _z, _level, on) => { if (on) looped.push(`${slot - VEHICLE_LOOPS - 7 * 8} ${owner} ${KEYS[key]!.key}`); }, (owner, key) => wanted.push(`${owner} ${KEYS[key]!.key}`), drive);
  };
  /** A driver in the driver's seat, and fuel: the car runs. */
  const drive = (): void => { r.vehicleFuel[0] = 1; r.count = 2; r.id[1] = 9; r.seat[1] = 8; r.seatSlot[1] = 1; };
  return { r, v, heard, looped, wanted, frame, drive };
}

test("a rotorcraft's engine layers follow its rotor, its start is heard once and held before while it is near, and its wash only near what is under it", () => {
  const layers = (share: number): number[] => engineLayers(share).map((l) => Math.round(l * 100) / 100);
  expect(layers(0)).toEqual([0, 0, 0, 0]);
  expect(layers(0.4)).toEqual([0.07, 1, 0, 0]);
  expect(layers(1)).toEqual([0, 0, 0, 1]);
  const { r, heard, looped, wanted, frame } = hearing("core:helicopter_police");
  frame(100);
  expect(wanted).toEqual([]);
  frame();
  expect([heard, looped, wanted]).toEqual([[], [], ["5 engine/start", "5 engine/stop", "5 vehicle/door/open", "5 vehicle/door/close"]]);
  r.vehicleEngineOn[0] = 1; r.vehicleRotorRpm[0] = 410;
  frame(); frame();
  expect(heard).toEqual(["5 engine/start"]);
  expect(looped).toEqual(["3 5 engine/high", "5 5 vehicle/wash"]);
  r.y[0] = 40;
  frame();
  expect(looped).toEqual(["3 5 engine/high"]);
});

test("a car's engine runs while its driver's seat is taken and it has fuel: started as the driver sits, its layers by rpm, stopped as they leave", () => {
  const { r, heard, looped, frame } = hearing("core:compact");
  r.vehicleFuel[0] = 1; r.vehicleRpm[0] = 850;
  frame();
  expect([heard, looped]).toEqual([[], []]);
  r.count = 2; r.id[1] = 9; r.seat[1] = 8; r.seatSlot[1] = 2;
  frame();
  expect([heard, looped]).toEqual([[], []]);
  r.seatSlot[1] = 1;
  frame();
  expect(heard).toEqual(["5 engine/start"]);
  expect(looped).toEqual(["0 5 engine/idle", "1 5 engine/low"]);
  r.vehicleRpm[0] = 6800;
  frame();
  expect(looped).toEqual(["3 5 engine/high"]);
  r.seat[1] = 0;
  frame();
  expect([heard, looped]).toEqual([["5 engine/start", "5 engine/stop"], []]);
  r.seat[1] = 8; r.vehicleFuel[0] = 0;
  frame();
  expect(heard.length).toBe(2);
});

test("a boat's engine follows its rpm, and the water at its hull runs fast at speed", () => {
  const sea = new Heightfield({ chunksX: 2, chunksZ: 2 }, 2, -32, 1 / 256);
  sea.heights.fill(4096);
  sea.seaLevel = 0;
  const { r, heard, looped, frame } = hearing("core:boat_police", sea);
  r.y[0] = -0.35;
  frame();
  expect(looped).toEqual(["5 5 vehicle/hull/slow"]);
  r.vehicleEngineOn[0] = 1; r.vehicleRpm[0] = 5600;
  frame();
  expect(heard).toEqual(["5 engine/start"]);
  expect(looped).toEqual(["3 5 engine/high", "6 5 vehicle/hull/fast"]);
});

test("each door sounds at the latch and a torn hinge stays quiet", () => {
  const { r, frame, heard } = hearing("core:concept003");
  frame();
  r.vehicleDoors[0] = withVehicleDoor(0, 0, .25);
  frame();
  r.vehicleDoors[0] = withVehicleDoor(r.vehicleDoors[0]!, 0, 1);
  frame();
  r.vehicleDoors[0] = withVehicleDoor(r.vehicleDoors[0]!, 1, .4);
  frame();
  r.vehicleDoors[0] = withVehicleDoor(r.vehicleDoors[0]!, 0, .2);
  frame();
  expect(heard).toEqual(["5 vehicle/door/open", "5 vehicle/door/open"]);
  r.vehicleMissingPanels[0] = 1 << 1;
  r.vehicleDoors[0] = 0;
  frame();
  frame();
  expect(heard).toEqual(["5 vehicle/door/open", "5 vehicle/door/open", "5 vehicle/door/close"]);
  r.gen[0] = 2;
  r.vehicleDoors[0] = withVehicleDoor(0, 0, 1);
  frame();
  expect(heard).toHaveLength(3);
});

test("the driver and a watcher hear one thump, and a survivor pulled out its hurt voice", () => {
  const w = flatWorld(), a = new ActionSounds(w.reg, () => 0), r = new RemoteSample();
  const own = { alive: true, x: 0, y: 0, z: 0, act: 0, actTicks: 0, held: 0, female: false, react: 0, vitals: null, tick: 0, level: 1, engrams: 0 };
  r.count = 2;
  r.id[0] = 9; r.id[1] = 10;
  r.kind[1] = w.kind("core:civilian");
  r.look[LOOK_BYTES + LOOK_SEX] = 1;
  const heard: string[] = [];
  const hear: Hear = (_, key, id, _x, _y, _z, _lift, _level, flat) => heard.push(`${flat ? "ear" : id} ${KEYS[key]!.key}`);
  const frame = () => a.update(r, 0, 0, 0, own, 9, 0, 1, () => false, hear, () => {});
  frame();
  own.react = r.react[0] = r.react[1] = packSeatMove(JACKED_OUT, 10, 9);
  frame();
  frame();
  // A person pulled out cries in its own voice (sound/people.ts), not a survivor's.
  expect(heard).toEqual(["ear thump", "ear voice/male/hurt", "10 thump"]);
});

test("tyre roll follows travel and a sliding axle adds a surface skid", () => {
  const { r, looped, frame } = hearing("core:compact");
  r.tyreSpeed[0] = 18;
  frame();
  expect(looped).toEqual(["5 5 tire/roll/dirt"]);
  r.tyreSlip[0] = 4;
  frame();
  expect(looped).toEqual(["5 5 tire/roll/dirt", "6 5 tire/skid/dirt"]);
  r.tyreSpeed[0] = 0;
  frame();
  expect(looped).toEqual([]);
});

test("a wreck with fuel and a driver stops its engine sound", () => {
  const { r, heard, looped, frame } = hearing("core:compact");
  r.vehicleFuel[0] = 1; r.vehicleRpm[0] = 1000;
  r.count = 2; r.seat[1] = 8; r.seatSlot[1] = 1;
  frame();
  expect(looped.length).toBeGreaterThan(0);
  r.vehicleHullCondition[0] = r.vehicleEngineCondition[0] = 0;
  frame();
  expect(looped).toEqual([]);
  expect(heard).toEqual(["5 engine/stop"]);
});

test("a patrol car's siren loops while it runs with its lights at Response, and yelps at Pursuit", () => {
  const { r, looped, frame, drive } = hearing("core:patrol_sedan");
  r.vehicleLightMode[0] = 2;
  frame();
  expect(looped).toEqual([]);
  drive();
  frame();
  expect(looped).toContain("7 5 vehicle/siren");
  r.vehicleLightMode[0] = 3;
  frame();
  expect(looped.filter((l) => l.startsWith("7 "))).toEqual(["7 5 vehicle/siren/yelp"]);
  r.vehicleLightMode[0] = 1;
  frame();
  expect(looped.filter((l) => l.startsWith("7 "))).toEqual([]);
});

test("the driven car's handbrake, hard braking, gears, beeper and hard landing come from its prediction", () => {
  const { r, heard, looped, wanted, frame, drive } = hearing("core:compact");
  drive();
  const own = { active: true, id: 7, speed: 12, vertical: 0, brake: 0, handbrake: false, gear: 2, grounded: true };
  frame(40, own);
  expect(wanted).toEqual(expect.arrayContaining(["5 vehicle/brake", "5 vehicle/handbrake", "5 shift", "5 vehicle/suspension", "5 vehicle/horn"]));
  expect(heard).toEqual([]);
  own.handbrake = true; own.brake = 1;
  frame(40, own);
  own.handbrake = false; own.brake = .8;
  frame(40, own);
  own.brake = 1;
  frame(40, own);
  own.brake = 0; own.gear = 3;
  frame(40, own);
  own.gear = -1; own.speed = 2;
  frame(40, own);
  expect(looped).toContain("4 5 vehicle/reverse");
  own.grounded = false; own.vertical = -9;
  frame(40, own);
  own.grounded = true; own.vertical = 0;
  frame(40, own);
  expect(heard).toEqual(["5 vehicle/handbrake", "5 vehicle/brake", "5 shift", "5 shift", "5 vehicle/suspension"]);
  // Driven by another, the beeper is the snapshot's: in reverse and moving back.
  frame(40);
  expect(looped).not.toContain("4 5 vehicle/reverse");
  r.vehicleGear[0] = -1; r.tyreSpeed[0] = 1.5;
  frame(40);
  expect(looped).toContain("4 5 vehicle/reverse");
});

test("another's car thumps on a hard landing, and a jet's gear, touchdown and close fast pass are each heard once", () => {
  const car = hearing("core:compact");
  car.r.vehicleGrounded[0] = 1;
  car.frame();
  car.r.vehicleGrounded[0] = 0; car.r.tick = 3; car.r.y[0] = 4.2;
  car.frame();
  car.r.tick = 6; car.r.y[0] = 3.1;
  car.frame();
  car.r.vehicleGrounded[0] = 1; car.r.tick = 7;
  car.frame();
  expect(car.heard).toEqual(["5 vehicle/suspension"]);
  const jet = hearing("core:jet");
  const at = (tick: number, z: number, grounded = 0, gear = 1): void => {
    jet.r.tick = tick; jet.r.z[0] = z; jet.r.vehicleGrounded[0] = grounded; jet.r.vehicleGear[0] = gear;
    jet.frame();
  };
  at(0, 340); at(10, 200); at(20, 140); at(30, 40, 0, 0); at(40, -100, 0, 0);
  expect(jet.heard).toEqual(["5 vehicle/flyby", "5 vehicle/gear"]);
  at(50, -300, 0, 0); at(60, -100, 0, 1); at(70, 80, 0, 1); at(80, 70, 1, 1);
  expect(jet.heard).toEqual(["5 vehicle/flyby", "5 vehicle/gear", "5 vehicle/gear", "5 vehicle/flyby", "5 vehicle/touchdown"]);
});

test("the driver's horn key is told once to a client near, who hears it where the car is", () => {
  const h = new Harness({}, 5, 60, { dev: true, clips: NO_CLIPS, rigs: [], wild: false, map: writeMap(flatMap(4)) });
  try {
    const driver = h.join("driver"), watcher = h.join("watcher");
    h.run(600);
    h.say(driver, "enablecheats"); h.say(watcher, "enablecheats");
    h.say(driver, "tp 101.1 60.3"); h.say(watcher, "tp 108 60");
    const ents = h.world.ents, car = h.host.spawnVehicle("core:compact", 100, 60, 0, 0), handle = makeHandle(car, ents.gen[car]!);
    h.run(300);
    expect(h.host.urban.mount(h.client(driver)!, car)).toBe(RESULT_OK);
    h.run(1200);
    expect(driver.driving).toBe(car);
    const app = new App(driver, h.reg, parsePack(buildPack([], defaultPalette())));
    driver.sampleRemote(app.remote);
    expect(app.key("KeyH", true)).toBe(true);
    app.key("KeyH", true, true); app.key("KeyH", false);
    h.run(300);
    const horns = (s: typeof driver) => s.events.filter((e) => e.kind === EVENT_HORN).map((e) => e.id);
    expect([horns(watcher), horns(driver)]).toEqual([[handle], []]);
    const v = new VehicleSounds(h.reg, (id) => (id === "core:compact" ? 5 : -1)), remote = new RemoteSample(), heard: string[] = [];
    for (const id of horns(watcher)) v.honk(handleIndex(id));
    watcher.sampleRemote(remote);
    const frame = () => v.update(remote, h.world.hf, watcher.own.x, watcher.own.y, watcher.own.z, -1, (owner, key, entity) => heard.push(`${owner} ${entity} ${KEYS[key]!.key}`), () => {}, () => {});
    frame(); frame();
    expect(heard.filter((k) => k.endsWith("horn"))).toEqual([`5 ${car} vehicle/horn`]);
  } finally { h.host.shutdown(); }
});
