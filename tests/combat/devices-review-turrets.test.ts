// Cross review of the device features: turrets against fields. A turret does not spend rounds on a body no round can
// harm. Meant to fail on the code under review.

import { expect, test } from "bun:test";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { fired, turret, turretCamp } from "../fixtures/turrets.ts";
import { put, record, survivor } from "../kit/kit.ts";

/** Ada's turret; bob stands 12 m east of it in a zone of `mode` round him; cara walks up 12 m west 3 s later. */
function decoy(mode: "safe" | "none") {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  // Both join far out of reach before the turret stands.
  const bob = survivor(h, "bob", { at: { x: at.x + 100, z: at.z }, tribe: "Blues" });
  const cara = survivor(h, "cara", { at: { x: at.x - 100, z: at.z }, tribe: "Greens" });
  const t = turret(h, ada, 0, 3);
  const v = h.host.mounts.api().get(t.id)!;
  put(h, bob, { x: v.x + 12, z: v.z });
  const e = h.ent(bob), ents = h.world.ents;
  if (mode !== "none") expect(h.say(ada, `field add ${ents.x[e]!.toFixed(2)} ${(ents.y[e]! + 1).toFixed(2)} ${ents.z[e]!.toFixed(2)} 3 ${mode}`)[0]).toContain("raised");
  h.run(3000);
  const atBob = fired(h, t);
  const health = (): number => h.host.survival.value(record(h, cara), V_HEALTH);
  const was = health();
  put(h, cara, { x: v.x - 12, z: v.z });
  h.run(8000);
  return { h, atBob, caraHurt: was - health() };
}

test("control: with no zone the turret fires on bob", () => {
  const r = decoy("none");
  expect(r.atBob).toBeGreaterThan(0);
});

test("a turret does not empty its rounds into a safe zone", () => {
  const r = decoy("safe");
  expect(r.atBob).toBe(0);
});
