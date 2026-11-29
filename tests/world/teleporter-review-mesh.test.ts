// Adversarial review of the teleporter's arrival: what stands on the far pad that the proof does not see. Meant to fail on
// the code under review.

import { expect, test } from "bun:test";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { TP_BEGIN } from "../../shared/net/teleport.ts";
import { goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import type { Harness } from "../fixtures/net.ts";
import { pos, until, vehicle } from "../kit/kit.ts";

/** Whether a point lies within a vehicle's plan footprint, its half width and half length about its middle and facing. */
function inside(h: Harness, car: number, p: { x: number; z: number }): boolean {
  const ents = h.world.ents, spec = h.reg.vehicle[ents.kind[car]!]!.spec!;
  const yaw = (ents.yaw[car]! * Math.PI * 2) / 65536;
  const dx = p.x - ents.x[car]!, dz = p.z - ents.z[car]!;
  const along = dx * Math.sin(yaw) + dz * Math.cos(yaw), across = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  return Math.abs(along) < spec.halfLength && Math.abs(across) < spec.halfWidth;
}

for (const kind of ["bus"]) {
  test(`a survivor does not arrive inside a ${kind} parked on the far pad`, () => {
    const { h, ada, at } = padCamp();
    const a = pad(h, ada, at);
    const b = pad(h, ada, { x: at.x + 60, z: at.z });
    // Parked lengthwise a little off the far pad's middle: its middle clear of her, its body not.
    const along = 3;
    stand(h, ada, b, 6, -6);
    const car = vehicle(h, ada, kind, { at: onPad(h, b, 0, along), yaw: 0 });
    h.run(1000);
    expect(inside(h, car.e, onPad(h, b, 0, 0))).toBe(true);
    stand(h, ada, a, 0, 0);
    takeTeleports(ada);
    expect(goTo(h, ada, a)).toBe(RESULT_OK);
    const begin = takeTeleports(ada).find((m) => m.op === TP_BEGIN)!;
    expect(until(h, () => h.world.tick >= begin.at, 10)).toBe(true);
    expect(h.host.teleports.moved).toBe(1);
    expect(pos(h, ada).x).toBeGreaterThan(at.x + 40);
    // At the floor of the far pad, within the bus's length and width.
    expect(pos(h, ada).y).toBeCloseTo(onPad(h, b).y, 1);
    expect(inside(h, car.e, pos(h, ada))).toBe(false);
  });
}
