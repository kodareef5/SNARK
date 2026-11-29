import { expect, test } from "bun:test";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { vehiclePoint } from "../../shared/sim/vehicle-frame.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { coast, landing } from "../fixtures/cast-flight.ts";
import { COAST } from "../fixtures/coast.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

test("a car detours when a turret comes online during the drive", () => {
  const h = new Harness({ entityRadius: 1 }, 5, 30, { cast: { enabled: false, hostility: 0 }, wakeRadius: 1, map: writeMap(flatMap(8)) });
  const ana = h.join("Ana");
  h.run(1500);
  const { cast, stage } = h.host.cast, { ents } = h.world;
  const c = h.client(ana)!;
  const here = { x: c.body.x + 40, z: c.body.z + 30 };
  const sc = cast.scenes.get("cast:drive_to_meet")!;
  cast.scenes.set("test:detour", { ...sc, id: "test:detour", roles: [sc.roles[0]!], vehicles: ["core:compact"], script: { driver: [{ do: "drive", to: "place", stay: true }, { do: "wait", s: [240, 240] }, { do: "leave" }] } });
  const s = cast.play("test:detour", here)!;
  let center: { x: number; z: number } | null = null, nearest = Infinity;
  cast.world.defended = () => center !== null;
  cast.world.exposure = (a, b = a) => {
    if (!center) return 0;
    const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((center.x - a.x) * dx + (center.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    return Math.max(0, 16 - Math.hypot(a.x + dx * t - center.x, a.z + dz * t - center.z));
  };
  h.run(60_000, () => {
    stage.step([{ name: c.name, x: c.body.x, z: c.body.z }]);
    const pid = s.parts[0]?.pid, e = pid === undefined ? undefined : h.host.records.entOf.get(pid);
    if (e === undefined || !ents.seat[e]) return;
    const car = ents.seat[e]! - 1, x = ents.x[car]!, z = ents.z[car]!;
    if (!center && Math.hypot(ents.vx[car]!, ents.vz[car]!) > 2) center = { x: (x + s.x) / 2, z: (z + s.z) / 2 };
    if (center) nearest = Math.min(nearest, Math.hypot(x - center.x, z - center.z));
  });
  expect(center).not.toBeNull();
  expect(nearest).toBeGreaterThanOrEqual(16);
  expect(stage.counts.arrived).toBe(1);
  h.host.shutdown();
});

test("a pilot carries a passenger to a clear pad when a turret covers their stop", () => {
  const { h, ana, ch, ents, ent, at, body, client } = coast();
  landing(ch, "test:passenger_stop", [{ do: "wait", s: [240, 240] }]);
  const s = ch.cast.play("test:passenger_stop", { x: 135, z: 375 })!;
  for (let t = 0; t < 120 && ch.stage.counts.landed === 0; t++) h.run(1000);
  expect(ch.stage.counts.landed).toBe(1);
  const pilot = body(s, "pilot")!, heli = ent(pilot.car), v = ents.vrow[heli]!;
  const def = h.reg.vehicle[ents.kind[heli]!]!, seat = def.seats.find((row) => row.id === "front")!;
  const door = [0, 0, 0], base = at(pilot.car)!;
  vehiclePoint({ ...base, yaw: 0, pitch: 0, roll: 0, qx: ents.vehicleQx[v]!, qy: ents.vehicleQy[v]!, qz: ents.vehicleQz[v]!, qw: ents.vehicleQw[v]! }, seat.entry, door);
  h.say(ana, `tp ${door[0]} ${door[2]}`);
  h.run(1000);
  expect(h.host.urban.mount(client, heli)).toBe(RESULT_OK);
  for (let t = 0; t < 8 && !ents.seat[client.ent]; t++) h.run(500);
  expect(ents.seat[client.ent]).toBe(heli + 1);

  ch.cast.world.defended = () => true;
  ch.cast.world.exposure = (a, b = a) => {
    const ay = a.y ?? COAST.land, by = b.y ?? COAST.land;
    const dx = b.x - a.x, dy = by - ay, dz = b.z - a.z;
    const u = Math.max(0, Math.min(1, ((base.x - a.x) * dx + (base.y - ay) * dy + (base.z - a.z) * dz) / (dx * dx + dy * dy + dz * dz || 1)));
    return Math.max(0, 25 - Math.hypot(a.x + u * dx - base.x, ay + u * dy - base.y, a.z + u * dz - base.z));
  };
  let clear = false;
  for (let t = 0; t < 90 && !clear; t++) {
    h.run(1000);
    const p = at(pilot.car)!;
    clear = p.grounded && Math.hypot(p.x - base.x, p.z - base.z) > 25;
  }
  expect(clear).toBe(true);
  expect(ents.seat[client.ent]).toBe(heli + 1);
  expect(h.host.urban.seatedNpc(ent(pilot.pid))).toBe(true);
  h.host.shutdown();
});
