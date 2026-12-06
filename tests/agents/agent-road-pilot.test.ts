import { expect, spyOn, test } from "bun:test";
import { RoadPilot } from "../../agent/road-pilot.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { DrivingArcs } from "../../shared/driving/arc.ts";
import { Driver } from "../../shared/driving/drive.ts";
import { TrainedRoadDriver } from "../../shared/driving/trained-driver.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { play } from "../fixtures/agent.ts";
import { flatGround } from "../fixtures/arena.ts";

async function mounted() {
  const p = play();
  const g = flatGround(p.h, 40, 70);
  const x = g.x + 20;
  await p.typed("enablecheats");
  await p.typed(`tp ${x} ${g.z + 4}`);
  const car = p.h.host.spawnVehicle("core:compact", x, g.z + 10, 0, 0);
  p.run(500);
  expect(await p.call("mount", { id: `e${car}` })).toMatchObject({ state: "done" });
  return { p, g, x, car };
}

test("go_to chooses a driving arc around a parked car and stops at its destination", async () => {
  const { p, g, x, car } = await mounted();
  const parked = p.h.host.spawnVehicle("core:compact", x, g.z + 30, 0, 0);
  p.run(500);
  const applied = spyOn(DrivingArcs.prototype, "apply");
  try {
    const to = { x, z: g.z + 56 };
    expect(await p.call("go_to", { ...to, wait_s: 50 })).toMatchObject({ state: "done" });
    expect(applied.mock.calls.some(([q, pick]) => q.car.self === car && pick >= 0)).toBe(true);
    const e = p.h.world.ents;
    expect(Math.hypot(e.x[car]! - to.x, e.z[car]! - to.z)).toBeLessThan(4.5);
    expect(Math.hypot(e.x[parked]! - x, e.z[parked]! - g.z - 30)).toBeLessThan(0.5);
  } finally {
    applied.mockRestore();
  }
});

test("go_to drives around a received wall with the trained driver", async () => {
  const { p, g, x, car } = await mounted();
  const wall = p.id("wall_stone");
  for (let dx = -4; dx <= 4; dx += 2) {
    p.h.world.structs.add(wall, x + dx, g.y + p.h.reg.halfY[wall]!, g.z + 31, 0, 1, 1000);
  }
  p.run(500);
  const goal = { x, z: g.z + 54 }, trained = spyOn(TrainedRoadDriver.prototype, "turn");
  try {
    expect(await p.call("go_to", { ...goal, wait_s: 50 })).toMatchObject({ state: "done" });
    expect(trained).toHaveBeenCalled();
  } finally {
    trained.mockRestore();
  }
  const e = p.h.world.ents;
  expect(Math.hypot(e.x[car]! - goal.x, e.z[car]! - goal.z)).toBeLessThan(4.5);
});

test("a pilot brakes to rest in range before completing a trip", async () => {
  const { p } = await mounted();
  const pilot = new RoadPilot(p.s, new RemoteSample());
  const b = p.s.own;
  b.vx = 0;
  b.vz = 4;
  b.vehicleYaw = 0;
  expect(pilot.step(b.x, b.z + 8, 10)).toBe("drive");
  expect(pilot.moveZ).toBe(-1);
  expect(pilot.handbrake).toBe(true);
  b.vz = 0;
  expect(pilot.step(b.x, b.z + 8, 10)).toBe("done");
  expect(pilot.moveZ).toBe(0);
  expect(pilot.handbrake).toBe(true);
});

test("the driver reads crossing speeds and drops traffic that leaves the view", async () => {
  const { p, car } = await mounted();
  const b = p.s.own, r = new RemoteSample(), pilot = new RoadPilot(p.s, r);
  const turn = spyOn(Driver.prototype, "turn");
  try {
    r.count = 3;
    r.id.set([car, car + 1, car + 2]);
    r.kind.set([p.s.bodyKind, p.id("survivor"), p.id("survivor")]);
    r.x.fill(b.x, 0, r.count);
    r.z.fill(b.z + 8, 0, r.count);
    r.y.fill(b.y, 0, r.count);
    r.seat[2] = car + 1;
    r.tick = 10;
    pilot.step(b.x, b.z + 25, 3);
    const road = turn.mock.calls[0]![0];
    const nearby = () => road.movers!(b.x, b.z, 20, car);
    expect(nearby()).toHaveLength(1);
    expect(nearby()[0]!.vx).toBe(0);
    r.tick += TICK_RATE / 10;
    r.x[1]! += 0.5;
    p.s.tickClock += TICK_RATE / 10;
    pilot.step(b.x, b.z + 25, 3);
    expect(nearby()[0]!.vx).toBeCloseTo(5);
    r.tick++;
    r.count = 0;
    p.s.tickClock++;
    pilot.step(b.x, b.z + 25, 3);
    expect(nearby()).toHaveLength(0);
  } finally {
    turn.mockRestore();
  }
});
