// Adversarial review of the teleporter: a node that grows back where a pad was set over its stump. Meant to fail on the
// code under review.

import { expect, test } from "bun:test";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import type { NodeSpot } from "../../shared/world/nodes.ts";
import { goTo, pad, padCamp, stand, PAD_R } from "../fixtures/teleport.ts";
import { clearing, put } from "../kit/kit.ts";

test("a node cleared for a pad does not grow back through it", () => {
  const { h, ada, at } = padCamp({ place: clearing(60, 60, 30), rules: { ResourcesRespawnPeriodMultiplier: 0.001 } });
  const a = pad(h, ada, at);
  const field = h.world.nodeField!, harvest = h.host.harvest!;
  const spot: NodeSpot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
  const slots: [number, number, number, number][] = [];
  for (let c = 0; c < h.world.dims.chunksX * h.world.dims.chunksZ; c++) {
    for (let i = 0; i < 256; i++) {
      if (field.kindAt(c, i) === 0) continue;
      field.source.at(c, i, spot);
      slots.push([c, i, spot.x, spot.z]);
    }
  }
  // A node 70 m or more from the first pad, on ground a pad can be set on once what stands round it is cleared.
  const far = slots.filter(([, , x, z]) => Math.hypot(x - at.x, z - at.z) > 70 && Math.hypot(x - at.x, z - at.z) < 200);
  expect(far.length).toBeGreaterThan(0);
  let b = -1, centre = { x: 0, z: 0 };
  for (const [, , x, z] of far) {
    put(h, ada, { x, z: z - 30 });
    h.run(500);
    // Ada clears every node within 16 m of it, as a builder clears ground for a pad.
    const near = slots.filter(([, , nx, nz]) => Math.hypot(nx - x, nz - z) < PAD_R + 4);
    for (const [c, i] of near) for (let k = 0; k < 200 && field.standing(c, i) !== 0; k++) harvest.strike(h.client(ada)!, c, i);
    if (near.some(([c, i]) => field.standing(c, i) !== 0)) continue;
    try {
      b = pad(h, ada, { x, z });
      centre = { x, z };
      break;
    } catch {
      continue;
    }
  }
  expect(b).toBeGreaterThanOrEqual(0);
  // Nobody stays near it while the stumps grow back.
  stand(h, ada, a);
  h.run(30_000);
  const inside = slots.filter(([c, i, x, z]) => field.standing(c, i) !== 0 && Math.hypot(x - centre.x, z - centre.z) < PAD_R);
  expect(inside.map(([c, i]) => h.reg.ids[field.standing(c, i)])).toEqual([]);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(4500);
  expect(ada.log.map((l) => l.text)).not.toContain("Something grows on the far pad.");
  expect(h.host.teleports.moved).toBe(1);
});
