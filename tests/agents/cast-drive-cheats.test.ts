// The cheats that put a driver of Cast's near an admin with an intent: chase, get away, park, drive somewhere, stop.
import { expect, spyOn, test } from "bun:test";
import { COMP_CAST } from "../../server/cast/host.ts";
import { TrainedRoadDriver } from "../../shared/driving/trained-driver.ts";
import { styleOf } from "../../server/cast/style.ts";
import * as roadSight from "../../shared/driving/road-sight.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

/** A flat kilometre with Ana in its middle, cheats on, Cast itself off. */
function world() {
  const h = new Harness({ entityRadius: 1 }, 7, 30, { dev: true, cast: { enabled: false, hostility: 0 }, wakeRadius: 1, map: writeMap(flatMap(16)) });
  const ana = h.join("Ana");
  h.run(1500);
  expect(h.say(ana, "enablecheats")).toContain("cheats enabled");
  return { h, ana, c: h.client(ana)!, stage: h.host.cast.stage };
}

const castRecords = (h: Harness) => [...h.host.records.byPid.values()].filter((r) => r.extra.has(COMP_CAST)).length;

/** Metres from a car (by pid) to a point. */
function carFrom(h: Harness, car: number, x: number, z: number): number {
  const e = h.host.records.entOf.get(car)!;
  return Math.hypot(h.world.ents.x[e]! - x, h.world.ents.z[e]! - z);
}

test("castchase puts an officer in a car who chases the admin, followed each tick", () => {
  const { h, ana, c, stage } = world();
  try {
    expect(h.say(ana, "castchase")[0]).toMatch(/^an officer in a core:patrol_sedan near you, getting in; it chases you$/);
    const [o] = stage.errands();
    expect([o!.errand.intent, o!.errand.by, h.host.records.byPid.get(o!.pid)?.name !== undefined]).toEqual(["chase", "Ana", true]);
    h.run(3000);
    expect(o!.drive.style.intent).toBe("chase");
    expect(o!.drive.quarry).not.toBeNull();
    expect(Math.hypot(o!.drive.quarry!.x - c.body.x, o!.drive.quarry!.z - c.body.z)).toBeLessThan(0.5);
    expect(h.say(ana, `tp ${Math.round(c.body.x + 60)} ${Math.round(c.body.z)}`)[0]).toMatch(/^at /);
    h.run(100);
    expect(Math.hypot(o!.drive.quarry!.x - c.body.x, o!.drive.quarry!.z - c.body.z)).toBeLessThan(0.5);
    const from = carFrom(h, o!.car, c.body.x, c.body.z);
    h.run(15_000);
    expect(carFrom(h, o!.car, c.body.x, c.body.z)).toBeLessThan(Math.min(15, from - 20));
  } finally {
    h.host.shutdown();
  }
});

test("castgetaway runs from the admin: the admin is its quarry, its way leads off", () => {
  const { h, ana, c, stage } = world();
  try {
    expect(h.say(ana, "castgetaway")[0]).toContain("in a core:muscle_car near you");
    const [o] = stage.errands();
    const from = carFrom(h, o!.car, c.body.x, c.body.z);
    h.run(10_000);
    expect(carFrom(h, o!.car, c.body.x, c.body.z)).toBeGreaterThan(from + 40);
    expect(o!.errand.intent).toBe("getaway");
    expect(o!.drive.style.intent).toBe("getaway");
    expect(Math.hypot(o!.drive.quarry!.x - c.body.x, o!.drive.quarry!.z - c.body.z)).toBeLessThan(0.5);
    const at = h.host.cast.stage.list().find((b) => b.pid === o!.pid)!;
    expect(at.step).toBe("getaway for Ana");
  } finally {
    h.host.shutdown();
  }
});

test("castpark parks where the admin stands with its heading, forwards or backing in", () => {
  const { h, ana, c, stage } = world();
  try {
    const yaw = (c.heldYaw / 65536) * 2 * Math.PI;
    expect(h.say(ana, "castpark here")[0]).toMatch(/it parks where you stand$/);
    expect(h.say(ana, "castpark back here taxi")[0]).toMatch(/in a core:taxi near you, getting in; it parks backing in where you stand$/);
    const [a, b] = stage.errands();
    for (const o of [a!, b!]) {
      expect(o.errand.intent).toBe("park");
      expect(o.drive.spot).toEqual(o.errand.spot!);
      expect([Math.round(o.drive.spot!.x - c.body.x), Math.round(o.drive.spot!.z - c.body.z), o.drive.spot!.yaw]).toEqual([0, 0, yaw]);
    }
    expect([a!.drive.spot!.back, b!.drive.spot!.back]).toEqual([false, true]);
    // Out of its way, Ana watches it park where she stood.
    const sx = c.body.x, sz = c.body.z;
    h.say(ana, `tp ${Math.round(sx + 15)} ${Math.round(sz)}`);
    h.run(20_000);
    expect(a!.drive.style.intent).toBe("park");
    expect(carFrom(h, a!.car, sx, sz)).toBeLessThan(3);
  } finally {
    h.host.shutdown();
  }
});

test("castdrive sends a driver to a point ahead or a place with its intent", () => {
  const { h, ana, c, stage } = world();
  try {
    const yaw = (c.heldYaw / 65536) * 2 * Math.PI;
    expect(h.say(ana, "castdrive highway 300")[0]).toMatch(/it drives to 300 m off \(highway\)$/);
    expect(h.say(ana, "castdrive creep middle")[0]).toMatch(/it drives to Middle \(creep\)$/);
    expect(h.say(ana, "castdrive sideways")[0]).toBe("say how: castdrive cruise, hurry, highway or creep");
    expect(h.say(ana, "castdrive hurry dodo")[0]).toContain("is not a car");
    const [hw, cr] = stage.errands();
    expect([hw!.errand.intent, Math.round(hw!.errand.to!.x - c.body.x - Math.sin(yaw) * 300), Math.round(hw!.errand.to!.z - c.body.z - Math.cos(yaw) * 300)]).toEqual(["highway", 0, 0]);
    expect([cr!.errand.intent, cr!.errand.to]).toEqual(["creep", { x: 512, z: 512 }]);
    h.run(2000);
    expect([hw!.drive.style.intent, cr!.drive.style.intent]).toEqual(["highway", "creep"]);
  } finally {
    h.host.shutdown();
  }
});

test("Cast cars take the trained driver until CastDriver says hand", () => {
  const { h, ana, stage } = world();
  try {
    expect(h.say(ana, "castdrive cruise 90")[0]).toContain("drives to 90 m");
    const [order] = stage.errands();
    expect(order!.drive).toBeInstanceOf(TrainedRoadDriver);
    const { x, z } = order!.errand.to!;
    const start = carFrom(h, order!.car, x, z);
    h.run(10_000);
    expect(carFrom(h, order!.car, x, z)).toBeLessThan(start - 15);
    expect(h.host.rules.assign("CastDriver", "hand", "admin page")).toBe("");
    h.host.cast.retune();
    expect(h.say(ana, "castdrive hurry 60")[0]).toContain("drives to 60 m");
    expect(stage.errands()[1]!.drive).not.toBeInstanceOf(TrainedRoadDriver);
  } finally {
    h.host.shutdown();
  }
});

test("a trained Cast driver checks raster-hidden cars at vehicle height", () => {
  const { h, ana, stage } = world();
  const ray = spyOn(roadSight, "carHeightVisible");
  try {
    h.say(ana, "castdrive hurry 70");
    h.host.rules.assign("CastDriver", "hand", "admin page");
    h.host.cast.retune();
    h.say(ana, "castdrive cruise 70");
    const [trained, stock] = stage.errands();
    const x = 100, z = 100, peer = {x, z:z+18, vx:0, vz:0, car:true, r:1, halfLength:2, yaw:Math.PI};
    h.world.structs.add(h.reg.index.get("core:wall")!, x, h.world.hf.heightAt(x, z+8)+1.5, z+8, 0, 0, 1000);
    const driving = {...h.host.cast.cast.world, movers:() => [peer]};
    const car = {x,z,yaw:0,speed:5,along:5};
    for (const order of [stock!,trained!]) {
      order.drive.route = {x:[x,x],z:[z,z+70]};
      order.drive.next = 1;
      order.drive.turn(driving,3,car,x,z+70,()=>false);
      if (order === stock) expect(ray).not.toHaveBeenCalled();
    }
    expect(ray).toHaveBeenCalledWith(h.world,x,z,peer);
  } finally {
    ray.mockRestore();
    h.host.shutdown();
  }
});

test("a cheat's bold driver wishes more pace than its timid one, by their characters", () => {
  const { h, ana, stage } = world();
  try {
    h.say(ana, "castdrive cruise 200 bold");
    h.say(ana, "castdrive cruise 200 timid");
    h.run(500);
    const [bold, timid] = stage.errands();
    expect(bold!.drive.style.wish).toBeGreaterThan(timid!.drive.style.wish);
    const who = [...h.host.cast.cast.people.byId.values()];
    for (const o of [bold!, timid!]) {
      const name = h.host.records.byPid.get(o.pid)!.name;
      const c = who.find((p) => p.name === name && Math.abs(styleOf("cruise", p.seed, p.traits).wish - o.drive.style.wish) < 1e-9);
      expect(c).toBeDefined();
    }
  } finally {
    h.host.shutdown();
  }
});

test("a cheat's driver stays while its admin is near, goes when far; caststop ends it", () => {
  const { h, ana, stage } = world();
  try {
    h.say(ana, "castchase");
    h.say(ana, "castdrive cruise 40");
    // Cast is off, and the stage's quiet sweep leaves them be while Ana is about.
    h.run(60_000);
    expect(stage.errands().map((o) => o.errand.intent)).toEqual(["chase", "cruise"]);
    expect(h.say(ana, "caststop")[0]).toBe("2 drivers taken away");
    expect([stage.errands().length, stage.count, castRecords(h)]).toEqual([0, 0, 0]);
    expect(h.say(ana, "caststop")[0]).toBe("no drivers of yours about");
    // Ordered, then left behind: let go, it is no longer anyone's to follow.
    h.say(ana, "castdrive creep 20");
    h.run(1000);
    expect(h.say(ana, "tp 20 20")[0]).toMatch(/^at /);
    h.run(1000);
    expect(stage.errands()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("the cast driving cheats are staff's: refused without cheats", () => {
  const h = new Harness({ entityRadius: 1 }, 7, 30, { cast: { enabled: false } });
  try {
    const ana = h.join("Ana");
    h.run(1000);
    for (const line of ["castchase", "castgetaway", "castpark", "castdrive cruise", "caststop"]) expect(h.say(ana, line).join(" ")).not.toMatch(/getting in|taken away|no drivers/);
    expect(h.host.cast.stage.errands()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});
