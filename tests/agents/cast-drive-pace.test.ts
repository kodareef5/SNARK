// The driver's model of what a car does on a surface (server/cast/pace.ts) against the physics played by keys alone
// in a lab host (tools/decide/drive-grip.ts), at the shipped grips and with asphalt's grip setting halved.

import { expect, test } from "bun:test";
import { cornerPace, stopIn, top } from "../../server/cast/pace.ts";
import type { VehicleSpec, VehicleSurface } from "../../shared/sim/vehicle.ts";
import { ASPHALT, MUD } from "../../shared/world/vehicle-surface.ts";
import { climb, corner, groundMap, Rig, stop } from "../../tools/decide/drive-grip.ts";

const KIND = "core:compact", SLICK = { asphalt: 3.5 };

/** The compact's spec and the surface its wheels meet on asphalt under `grips`, as the physics' own table gives it. */
function read(grips = {}): { spec: VehicleSpec; surface: VehicleSurface } {
  const rig = new Rig(groundMap("asphalt", 1, 1), KIND, 32, 32, 0, grips);
  const got = { spec: rig.spec, surface: { ...rig.surface } };
  rig.done();
  return got;
}
const plain = read(), slick = read(SLICK), p = plain.spec;

/** |model - play| / play. */
const off = (model: number, play: number): number => Math.abs(model - play) / play;

test("a halved asphalt grip setting reaches the wheels as asphalt with that grip", () => {
  expect(plain.surface).toEqual({ ...ASPHALT });
  expect(slick.surface).toEqual({ ...ASPHALT, grip: 3.5 });
});

test("corner pace on a 15 m circle is within 8% of play, and falls with the grip", () => {
  const firm = corner(KIND, "asphalt", 15, {}, 0.02, 0.85 * cornerPace(p, ASPHALT, 15));
  const soft = corner(KIND, "asphalt", 15, SLICK, 0.02, 0.85 * cornerPace(p, slick.surface, 15));
  expect(off(cornerPace(p, ASPHALT, 15), firm.v)).toBeLessThan(0.08);
  expect(off(cornerPace(p, slick.surface, 15), soft.v)).toBeLessThan(0.08);
  expect(off(cornerPace(p, slick.surface, 15) / cornerPace(p, ASPHALT, 15), soft.v / firm.v)).toBeLessThan(0.08);
}, 30_000);

test("the stop from 9 m/s is within 10% of play on asphalt, halved asphalt and mud", () => {
  const firm = stop(KIND, "asphalt", 9, "brake")!, soft = stop(KIND, "asphalt", 9, "brake", SLICK)!, mud = stop(KIND, "mud", 9, "brake")!;
  expect(off(stopIn(p, ASPHALT, firm.v0), firm.d)).toBeLessThan(0.1);
  expect(off(stopIn(p, slick.surface, soft.v0), soft.d)).toBeLessThan(0.1);
  expect(off(stopIn(p, MUD, mud.v0), mud.d)).toBeLessThan(0.1);
  // Halving the grip roughly doubles the stop, in play as in the model.
  expect(soft.d / firm.d).toBeGreaterThan(1.6);
  expect(off(stopIn(p, slick.surface, soft.v0) / stopIn(p, ASPHALT, firm.v0), soft.d / firm.d)).toBeLessThan(0.1);
}, 30_000);

test("the speed held up a 20% grade is within 8% of play; neither climbs 10% of mud", () => {
  const steep = climb(KIND, "asphalt", 0.2), soft = climb(KIND, "mud", 0.1);
  expect(off(top(p, ASPHALT, 0.2), steep.held)).toBeLessThan(0.08);
  expect([soft.held, top(p, MUD, 0.1)]).toEqual([0, 0]);
}, 30_000);
