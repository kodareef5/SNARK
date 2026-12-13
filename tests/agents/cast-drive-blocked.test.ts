import { expect, test } from "bun:test";
import { RESULT_BUSY, RESULT_OK } from "../../shared/net/protocol.ts";
import type { Story } from "../../shared/cast/state.ts";
import { city, type CityPiece } from "../fixtures/city.ts";

test("a car sent to a place inside a building stops at the nearest free ground", () => {
  // A building 12 m square of solid pieces, the place Cast picks in its middle; flat open ground about it.
  const mid = { x: 296, z: 286 }, pieces: CityPiece[] = [];
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) pieces.push({ shape: "zcore", finish: "concrete", x: mid.x + 4 * i, z: mid.z + 4 * j });
  const { h } = city(pieces, 8, { cast: { enabled: false, hostility: 0 }, wakeRadius: 1 }, { entityRadius: 1 });
  const ana = h.join("Ana");
  h.run(1500);
  const cast = h.host.cast!, c = h.client(ana)!;
  const spot = cast.cast.spots.add({ x: mid.x, z: mid.z, tags: ["parking", "road"], cap: 4 });
  const s: Story = { id: "pickup", scene: "cast:drive_to_meet", spot, x: mid.x, z: mid.z, region: cast.cast.spots.regionAt(mid.x, mid.z), phase: "planned", parts: [], choices: {}, slots: {}, for: [], engaged: [], importance: 0, made: 0, since: 0, planned: 0, history: [] };
  cast.cast.stories.set(s.id, s);
  const at = () => [{ name: "Ana", x: c.body.x, z: c.body.z }];
  cast.cast.wake(s, h.world.tick, at());
  // The step would be let go at 120 s; the drive is done well before, the car stopped beside the building.
  h.run(90_000, () => cast.stage.step(at()));
  expect(cast.stage.counts.cars).toBe(1);
  expect(cast.stage.counts.arrived).toBe(1);
});

/** Keep asking for forward motion even after the usual reverse and replan would have taken over. */
function atWall(z = 270, yaw = 0) {
  const x = 246;
  const { h } = city([{ shape: "zcore", finish: "concrete", x: x + Math.sin(yaw) * 6, z: z + 7 }], 8,
    { dev: true, wild: false, cast: { enabled: false, hostility: 0 }, wakeRadius: 2 }, { entityRadius: 2 });
  const ana = h.join("Ana");
  h.run(1000);
  const { stage } = h.host.cast;
  const pid = stage.errand({ by: "Ana", intent: "cruise", to: { x, z: 390 } },
    "core:compact", "cast:pedestrian", [{ x, z, yaw }]);
  if (typeof pid === "string") throw Error(pid);
  const { drive, car } = stage.errands()[0]!;
  drive.turn = () => drive.press(0, 127, false, "drive");
  const vehicle = h.host.records.entOf.get(car)!;
  return { h, ana, stage, car, drive, vehicle, driver: h.host.records.entOf.get(pid)! };
}

test("a wedged driver gets out and the car stays nearby on its parked beat", () => {
  const { h, stage, vehicle, driver, car } = atWall();
  const { urban } = h.host;
  h.run(10_000);
  expect(urban.seatedNpc(driver)).toBe(true);
  expect(h.world.ents.z[vehicle]).toBeGreaterThan(272);
  h.run(15_000);
  expect(urban.seatedNpc(driver)).toBe(false);
  expect(stage.errands()).toHaveLength(0);
  expect(urban.resting(vehicle)).toBe(true);
  const before = urban.stepped;
  h.pilots[0]!.yaw = Math.PI;
  h.run(30_000);
  expect(h.host.records.entOf.get(car)).toBe(vehicle);
  expect(urban.stepped - before).toBeLessThan(35);
});

test("waiting on the brake costs a heartbeat and the next pedal wakes it", () => {
  const { h, drive, vehicle, driver } = atWall();
  const { urban } = h.host;
  drive.turn = () => drive.press(50, 0, true, "drive");
  h.run(4000);
  const before = urban.stepped;
  h.run(18_000);
  expect(urban.seatedNpc(driver)).toBe(true);
  expect(urban.stepped - before).toBeLessThan(21);
  drive.turn = () => drive.press(0, 127, false, "drive");
  h.run(600);
  expect(h.world.ents.z[vehicle]).toBeGreaterThan(270.1);
  expect(urban.seatedNpc(driver)).toBe(true);
});

test("a distant stalled car stays while watched and goes after a sustained turn", () => {
  const { h, car, stage } = atWall(310);
  h.join("Ben");
  h.run(55_000);
  expect(stage.errands()).toHaveLength(0);
  expect(h.host.records.entOf.has(car)).toBe(true);
  h.pilots[0]!.yaw = Math.PI;
  h.run(7000);
  expect(h.host.records.entOf.has(car)).toBe(true);
  h.pilots[1]!.yaw = Math.PI;
  h.run(2000);
  expect(h.host.records.entOf.has(car)).toBe(true);
  h.run(5000);
  expect(h.host.records.entOf.has(car)).toBe(false);
  expect(stage.vehicles).toBe(0);
});

test("a blocked door leaves the driver parked until the exit is clear", () => {
  const { h, driver, vehicle } = atWall();
  const { urban } = h.host;
  const exit = urban.alightNpc;
  let attempts = 0;
  urban.alightNpc = () => { attempts++; return RESULT_BUSY; };
  h.run(24_000);
  expect(urban.seatedNpc(driver)).toBe(true);
  expect(urban.resting(vehicle)).toBe(true);
  expect(attempts).toBeGreaterThan(1);
  expect(attempts).toBeLessThan(10);
  urban.alightNpc = exit;
  h.run(4000);
  expect(urban.seatedNpc(driver)).toBe(false);
});

test("a survivor's claim releases the traffic slot and keeps the parked car", () => {
  const { h, ana, car, stage, vehicle } = atWall();
  h.run(24_000);
  expect(stage.vehicles).toBe(1);
  const rec = h.host.records.byPid.get(car)!;
  const c = h.client(ana)!, { ents } = h.world;
  const door = [0, 0, 0], seat = h.reg.vehicle[ents.kind[vehicle]!]!.seats.find(s => s.driver)!;
  h.host.urban.door(vehicle, seat, h.reg.bodyRadius[ents.kind[c.ent]!]!, door);
  ents.setPosition(c.ent, door[0]! + Math.sign(seat.entry[0]) * .55, door[1]!, door[2]! + .35);
  h.world.history.discontinuity(c.ent);
  expect(h.host.urban.mount(c, vehicle)).toBe(RESULT_OK);
  h.run(2500);
  expect(c.drive).toBe(vehicle);
  expect(stage.vehicles).toBe(0);
  expect(h.host.records.entOf.get(car)).toBe(vehicle);
  expect(rec.team).toBe(h.host.records.byPid.get(c.pid)!.team);
  const z = ents.z[vehicle]!;
  h.pilots[0]!.moveZ = -127;
  h.run(2000);
  expect(ents.z[vehicle]).toBeLessThan(z - .5);
});

test("a car parked at an angle stops rubbing sideways along the wall", () => {
  const { h, driver, vehicle } = atWall(270, .22);
  const { urban } = h.host;
  h.run(30_000);
  expect(urban.seatedNpc(driver)).toBe(false);
  const before = urban.stepped, x = h.world.ents.x[vehicle]!;
  h.run(6000);
  expect(urban.stepped - before).toBeLessThan(9);
  expect(Math.abs(h.world.ents.x[vehicle]! - x)).toBeLessThan(.03);
});

test("a stalled car holding cargo stays after everyone looks away", () => {
  const { h, car, vehicle } = atWall(310);
  h.run(25_000);
  const rec = h.host.records.byPid.get(car)!, wood = h.reg.index.get("core:wood")!;
  h.host.items.mint(rec, wood, 5);
  h.pilots[0]!.yaw = Math.PI;
  h.run(35_000);
  expect(h.host.records.entOf.get(car)).toBe(vehicle);
  expect(rec.inv?.total(wood)).toBe(5);
});

test("traffic takes the next entry when a parked car fills the first", () => {
  const { h } = city([], 8, { cast: { enabled: false, hostility: 0 } });
  h.join("Ana");
  h.run(1000);
  const { stage } = h.host.cast;
  const parked = h.host.spawnVehicle("core:compact", 246, 270);
  expect(parked).toBeGreaterThanOrEqual(0);
  const pid = stage.errand({ by: "Ana", intent: "cruise", to: { x: 246, z: 390 } },
    "core:compact", "cast:pedestrian", [{ x: 246, z: 270, yaw: 0 }, { x: 224, z: 270, yaw: 0 }]);
  if (typeof pid === "string") throw Error(pid);
  const e = h.host.records.entOf.get(stage.errands()[0]!.car)!;
  expect(h.world.ents.x[e]).toBeCloseTo(224);
});
