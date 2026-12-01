import { expect, test } from "bun:test";
import { PredictedTrees } from "../../client/core/vehicle-trees.ts";
import { COMPACT_VEHICLE } from "../../content/vehicles/compact.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { Body } from "../../shared/sim/character.ts";
import { stepVehicleBody } from "../../shared/sim/vehicle-body.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

// A street lamp (or a wooden pole) on flat ground in the middle of a 4-chunk map, and a car driven at it from 8 m south. A
// tree stands in a far chunk: a world with plants is one whose cars break what they hit (server/host.ts).
function camp(kind: string) {
  const first = new Uint32Array(17); for (let i = 1; i < first.length; i++) first[i] = 1;
  const nodes = [{ kinds: ["core:tree"], first, kind: new Uint8Array([0]), x: new Uint16Array([24 * 1024]), z: new Uint16Array([28 * 1024]), yaw: new Uint16Array([0]) }];
  const map = writeMap(flatMap(4, { statics: [{ kind, x: 128, y: 0, z: 128, yaw: 90 }], nodes, spawns: [{ name: "Driver", x: 100, z: 100, yaw: 0 }] }));
  const h = new Harness({}, 19, 60, { dev: true, clips: NO_CLIPS, rigs: [], map });
  const kindHere = (): string => {
    for (const t of h.world.structs.chunks) if (t) for (let s = 0; s < t.high; s++) if (t.kind[s] && Math.hypot(t.x[s]! - 128, t.z[s]! - 128) < 0.5) return h.reg.defs[t.kind[s]!]!.id;
    return "";
  };
  return { h, kindHere };
}

for (const [kind, fallen] of [["core:zzstreet_lamp", "core:zzstreet_lamp_fallen"], ["core:zzstreet_pole", "core:zzstreet_pole_leaning"]] as const) {
  test(`a car into a ${kind.slice(14)} hard enough knocks it down where it stood, and loses speed`, () => {
    const { h, kindHere } = camp(kind);
    try {
      expect(kindHere()).toBe(kind);
      const car = h.host.spawnVehicle("core:compact", 128, 120, 0); expect(car).toBeGreaterThanOrEqual(0);
      const a = h.world.ents; a.vz[car] = 22; let before = 0, after = 0;
      for (let i = 0; i < 40; i++) {
        const speed = Math.hypot(a.vx[car]!, a.vz[car]!); h.server.tick();
        if (!after && kindHere() === fallen) { before = speed; after = Math.hypot(a.vx[car]!, a.vz[car]!); }
      }
      // It lies as its ruined form lies, and the car that felled it has paid for it, and for meeting what lies there.
      expect(kindHere()).toBe(fallen);
      expect(before).toBeGreaterThan(15); expect(after).toBeLessThan(before - 1);
    } finally { h.host.shutdown(); }
  });
}

test("a car that only nudges a lamp leaves it standing and stops against it", () => {
  const { h, kindHere } = camp("core:zzstreet_lamp");
  try {
    const car = h.host.spawnVehicle("core:compact", 128, 122, 0); const a = h.world.ents; a.vz[car] = 4;
    for (let i = 0; i < 60; i++) h.server.tick();
    expect(kindHere()).toBe("core:zzstreet_lamp");
    expect(a.z[car]!).toBeLessThan(128);
  } finally { h.host.shutdown(); }
});

test("a delayed driver's glancing pole hit agrees with the host through the fall", () => {
  const { h, kindHere } = camp("core:zzstreet_pole");
  try {
    const session = h.join("pole-driver", { tcp: true, latencyMs: 75, jitterMs: 10 });
    h.run(4000);
    const c = h.client(session)!, ents = h.world.ents;
    const car = h.host.spawnVehicle("core:compact", 129, 60, 0);
    ents.setPosition(c.ent, 130.6, 0, 60.12);
    h.world.history.discontinuity(c.ent);
    expect(h.host.urban.mount(c, car)).toBe(RESULT_OK);
    h.run(2500);
    const observer = session as unknown as { reconcile(tick: number, body: Body): void };
    const reconcile = observer.reconcile.bind(session);
    let raw = 0, drawn = 0, checks = 0, pending = false;
    observer.reconcile = (tick, b) => {
      const x = session.own.x, y = session.own.y, z = session.own.z, sim = session.simTick;
      const sx = session.smoothX, sy = session.smoothY, sz = session.smoothZ;
      reconcile(tick, b);
      if (tick >= sim || b.z < 119 || b.z > 141) return;
      checks++;
      raw = Math.max(raw, Math.hypot(session.own.x - x, session.own.y - y, session.own.z - z));
      drawn = Math.max(drawn, Math.hypot(session.own.x + session.smoothX - x - sx, session.own.y + session.smoothY - y - sy, session.own.z + session.smoothZ - z - sz));
    };
    h.run(8000, () => {
      h.pilots[0]!.moveZ = 1;
      pending ||= !!session.predictedTrees?.forms.size;
    });
    expect(pending).toBe(true);
    expect(checks).toBeGreaterThan(10);
    expect(raw).toBeLessThan(.03);
    expect(drawn).toBeLessThan(.01);
    expect(kindHere()).toBe("core:zzstreet_pole_leaning");
    expect(session.predictedTrees!.forms.size).toBe(0);
    expect(h.server.stats.faults).toBe(0);
  } finally { h.host.shutdown(); }
});

test("an unconfirmed lamp offers its fallen shape only on the driver's timeline", () => {
  const { h, kindHere } = camp("core:zzstreet_lamp");
  try {
    const overlay = new PredictedTrees(h.world, h.reg, h.world.nodeField!);
    const origin = new Body();
    origin.vehicle = true; origin.kind = h.reg.index.get("core:compact")!;
    origin.x = 128; origin.z = 125.8; origin.vz = 25; origin.fuel = 40;
    const car = new Body();
    const crash = (tick: number, speed: number, handle = 1) => {
      overlay.begin(tick, handle);
      car.copy(origin); car.vz = speed;
      stepVehicleBody(h.world, car, 0, 0, 0, COMPACT_VEHICLE, undefined, undefined, true, overlay);
    };
    crash(100, 25);
    expect(overlay.forms.size).toBe(1);
    expect(kindHere()).toBe("core:zzstreet_lamp");
    const first = new Body();
    first.copy(car);
    crash(100, 25);
    expect(car.equals(first)).toBe(true);
    crash(100, 2);
    expect(overlay.forms.size).toBe(0);
    crash(100, 25);
    overlay.acknowledge(103);
    expect(overlay.forms.size).toBe(0);
    crash(200, 25);
    overlay.begin(201, 2);
    expect(overlay.forms.size).toBe(0);
    expect(kindHere()).toBe("core:zzstreet_lamp");
  } finally { h.host.shutdown(); }
});
