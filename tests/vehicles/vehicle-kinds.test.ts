// A second kind of vehicle is content: its seats, doors, wheels and steering wheel are data, checked when it compiles,
// carried on the wire part by part and drawn from its definition. Nothing here names the compact.
import { expect, test } from "bun:test";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { EntityView, SentView, readViewDelta, writeViewDelta } from "../../shared/net/view.ts";
import { compilePacks, type DefPatch } from "../../shared/content/packs.ts";
import { CORE_PACK } from "../../content/core.ts";
import type { SpeciesDef } from "../../shared/content/defs.ts";
import { EntityStore } from "../../shared/sim/entities.ts";
import { MAX_VEHICLE_DOORS, type WheelVehicleDefinition } from "../../shared/sim/vehicle.ts";
import { validateVehicleDefinition } from "../../shared/sim/vehicle-checks.ts";
import { packVehiclePose, vehicleDoor, withVehicleDoor } from "../../shared/sim/vehicle-body.ts";
import { COMPACT, COMPACT_SPECIES } from "../../content/vehicles/compact.ts";
import { validateSeats, type Seat } from "../../shared/sim/seats.ts";
import { Occupancy } from "../../server/occupancy.ts";

/** A pickup with a bench of three and a tailgate: four doors, three seats, a wheel bone named its own way. */
export const PICKUP: WheelVehicleDefinition = {
  id: "t:pickup",
  spec: { ...COMPACT, halfWidth: 1, halfLength: 2.7, height: 1.9, wheelbase: 3.4, track: 1.7, wheelRadius: 0.38, mass: 1900 },
  seats: [
    { id: "driver", driver: true, anchor: [0.45, 0.8, 0.4], entry: [1.4, 0, 0.4], door: 0 },
    { id: "passenger", anchor: [-0.45, 0.8, 0.4], entry: [-1.4, 0, 0.4], door: 1 },
    { id: "bed", anchor: [0, 0.9, -1.6], entry: [0, 0, -3.2], door: 3 },
  ],
  doors: [
    { bone: "door_fl", axis: [0, 1, 0], open: -1.2, openTicks: 8, closeTicks: 12 },
    { bone: "door_fr", axis: [0, 1, 0], open: 1.2, openTicks: 8, closeTicks: 12 },
    { bone: "hood", axis: [1, 0, 0], open: -0.9, openTicks: 20, closeTicks: 20 },
    { bone: "tailgate", axis: [1, 0, 0], open: 1.5, openTicks: 10, closeTicks: 10 },
  ],
  wheels: [{ bone: "hub_fl", steers: true }, { bone: "hub_fr", steers: true }, { bone: "hub_rl" }, { bone: "hub_rr" }],
  steeringWheel: { bone: "wheel", axis: [0, 0, 1], ratio: -6 },
  actionTicks: 24,
  beltline: 1.15,
};

test("a second kind compiles beside the compact as content, with its own seats, doors and wheels", () => {
  const species: SpeciesDef = { ...COMPACT_SPECIES, id: "t:pickup", mesh: "t:pickup", skeleton: "t:pickup", aliases: ["pickup"], radius: 1, height: 1.9, mass: 1900, vehicle: PICKUP };
  const out = compilePacks([CORE_PACK, { name: "t", requires: ["core"], defs: [species as unknown as DefPatch] }]);
  expect(out.errors).toEqual([]);
  const reg = out.registry!, kind = reg.index.get("t:pickup")!;
  expect(reg.vehicle[kind]!.seats.map((s) => s.id)).toEqual(["driver", "passenger", "bed"]);
  expect(reg.vehicle[kind]!.doors.length).toBe(4);
  expect(reg.vehicle[reg.index.get("core:compact")!]!.doors.length).toBe(2);
});

test("a vehicle that would not register or draw is refused when it compiles, with what is wrong", () => {
  const bad = (change: Partial<WheelVehicleDefinition>): string => {
    try { validateVehicleDefinition({ ...PICKUP, ...change }); return ""; } catch (e) { return (e as Error).message; }
  };
  expect(bad({})).toBe("");
  expect(bad({ seats: [...PICKUP.seats, { ...PICKUP.seats[1]!, id: "other", driver: true }] })).toBe("a vehicle must have one driver seat");
  expect(bad({ seats: [{ ...PICKUP.seats[0]!, door: 4 }] })).toBe("invalid vehicle seat");
  expect(bad({ seats: [{ ...PICKUP.seats[0]!, id: "Driver" }] })).toBe("invalid vehicle seat");
  expect(bad({ doors: [...PICKUP.doors, PICKUP.doors[0]!] })).toBe("a vehicle has at most 4 doors");
  expect(bad({ doors: [{ ...PICKUP.doors[0]!, openTicks: 0 }, ...PICKUP.doors.slice(1)] })).toBe("invalid vehicle door");
  expect(bad({ cargoDoor: 4 })).toBe("invalid vehicle cargo door");
  expect(bad({ doors: [{ bone: "slider", slide: { outward: .1, along: NaN }, openTicks: 8, closeTicks: 10 }] })).toBe("invalid vehicle door");
  expect(bad({ spec: { ...PICKUP.spec, frontDriveShare: 1.1 } })).toBe("invalid vehicle axle split or downforce");
  expect(bad({ actionTicks: 0 })).toBe("invalid vehicle action ticks");
  expect(bad({ beltline: 2 })).toBe("invalid vehicle belt line");
  expect(bad({ steeringWheel: { bone: "", axis: [0, 0, 1], ratio: 1 } })).toBe("invalid steering wheel");
  const species: SpeciesDef = { ...COMPACT_SPECIES, id: "t:broken", aliases: [], radius: 1, height: 1.9, vehicle: { ...PICKUP, id: "t:broken", doors: [] } };
  const wide: SpeciesDef = { ...COMPACT_SPECIES, id: "t:wide", aliases: [], vehicle: { ...PICKUP, id: "t:wide" } };
  const out = compilePacks([CORE_PACK, { name: "t", requires: ["core"], defs: [species, wide] as unknown as DefPatch[] }]);
  expect(out.errors).toEqual(["t:broken: invalid vehicle seat", "t:wide: its radius and height must be its chassis half width and height"]);
});

test("one door uses a short update and the wheel adds 16 bits to a full door update", () => {
  let packed = 0;
  for (let d = 0; d < MAX_VEHICLE_DOORS; d++) packed = withVehicleDoor(packed, d, d / 3);
  for (let d = 0; d < MAX_VEHICLE_DOORS; d++) expect(vehicleDoor(packed, d)).toBeCloseTo(d / 3, 2);
  expect(vehicleDoor(withVehicleDoor(packed, 2, 1), 1)).toBe(vehicleDoor(packed, 1));

  const store = new EntityStore({ chunksX: 2, chunksZ: 2 }, 2, 4);
  const car = store.create(1, 10, 0, 10, 0);
  const cur = new SentView(), sent = new SentView(), seen = new EntityView();
  cur.push(car, store.gen[car]!, 1, 100, 100, 100, 0, 0, 0, 0, 0, packVehiclePose(0, 0, 0), 7, 0, 0, 3);
  const w = new BitWriter(4096), r = new BitReader();
  writeViewDelta(w, null, cur, sent, 8192, 0, store);
  r.reset(w.bytes());
  expect(readViewDelta(r, null, seen)).toBe(true);
  const opened = new SentView();
  opened.push(car, store.gen[car]!, 1, 100, 100, 100, 0, 0, 0, 0, 0, packVehiclePose(0, 0, 0), 7, 0, withVehicleDoor(0, 3, 1), 3);
  const next = new SentView(), shown = new EntityView();
  w.reset();
  writeViewDelta(w, sent, opened, next, 8192, 0, store);
  const doorOnly = w.pos;
  r.reset(w.bytes());
  expect(readViewDelta(r, seen, shown)).toBe(true);
  expect([vehicleDoor(shown.vehicleDoors[0]!, 3), shown.vehicleWheel[0], shown.vehicleDrive[0]]).toEqual([1, 7, 3]);
  opened.vehicleDoors[0] = withVehicleDoor(opened.vehicleDoors[0]!, 1, 1);
  w.reset();
  writeViewDelta(w, sent, opened, new SentView(), 8192, 0, store);
  const twoDoors = w.pos;
  expect(doorOnly).toBeLessThan(twoDoors);
  opened.vehicleWheel[0] = 9;
  w.reset();
  writeViewDelta(w, sent, opened, new SentView(), 8192, 0, store);
  expect(w.pos - twoDoors).toBe(16);
  r.reset(w.bytes());
  const turned = new EntityView();
  expect(readViewDelta(r, seen, turned)).toBe(true);
  expect([turned.vehicleDoors[0], turned.vehicleWheel[0]]).toEqual([opened.vehicleDoors[0], 9]);
});

test("a saddle's seats are seats as a car's are: the same check, and occupancy takes them as it takes a car's", () => {
  // A passenger saddle on a large mount: the rider steers, two sit behind, no doors.
  const saddle: Seat[] = [
    { id: "driver", driver: true, anchor: [0, 4.1, 0.6], entry: [2.6, 0, 0.6] },
    { id: "passenger_left", anchor: [0.5, 4, -0.6], entry: [2.6, 0, -0.6] },
    { id: "passenger_right", anchor: [-0.5, 4, -0.6], entry: [-2.6, 0, -0.6] },
  ];
  expect(() => validateSeats(saddle, 0, "saddle")).not.toThrow();
  expect(() => validateSeats([{ ...saddle[1]!, door: 0 }], 0, "saddle")).toThrow("invalid saddle seat");
  expect(() => validateSeats(saddle.slice(1), 0, "saddle")).toThrow("a saddle must have one driver seat");
  const occupancy = new Occupancy({ actor: () => null, host: () => null, check: () => ({ ok: true }), canControl: () => true }, { runtimeEpoch: 1 });
  occupancy.addHost(7, 1, saddle);
  occupancy.addHost(8, 2, PICKUP.seats);
  expect([occupancy.occupant(7, "passenger_right"), occupancy.occupant(8, "bed")]).toEqual([0, 0]);
});
