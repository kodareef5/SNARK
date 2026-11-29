// Aiming at a survivor drawn twisted, its feet planted and its hips trailing a turn it made where it stands
// (client/core/render/planted.ts). The server hits it turned as one piece, so its head, chest and arms are drawn where
// they are hit and its legs and feet only near: held to what was measured on 2026-11-28, a little under.
import { expect, test } from "bun:test";
import { ZONE_ARM_L, ZONE_ARM_R, ZONE_FOOT_L, ZONE_FOOT_R, ZONE_HAND_L, ZONE_HAND_R, ZONE_HEAD, ZONE_LEG_L, ZONE_LEG_R, ZONE_TORSO } from "../../shared/anim/human.ts";
import { AIM_MALE, aimAudit, aimShares, aimView } from "../fixtures/aim-audit.ts";

/** Radians it turns before each shot: as far as its feet lag before they step. */
const TWIST = 0.45;

test("a survivor twisted where it stands is hit where its head and chest are drawn, and near its legs", () => {
  const c = aimAudit(aimView(), null, [0], undefined, TWIST), s = aimShares(c);
  const share = (z: number): number => c.agreed[z]! / c.drawn[z]!;
  // Measured: head 0.988, torso 0.908, arms 0.868 and 0.820, hands 0.963 and 0.865, legs 0.703 and 0.533, feet 0.324 and 0.284.
  const held: [number, number][] = [[ZONE_HEAD, AIM_MALE.head], [ZONE_TORSO, 0.88], [ZONE_ARM_L, 0.84], [ZONE_ARM_R, 0.79], [ZONE_HAND_L, 0.93],
    [ZONE_HAND_R, 0.83], [ZONE_LEG_L, 0.67], [ZONE_LEG_R, 0.5], [ZONE_FOOT_L, 0.29], [ZONE_FOOT_R, 0.25]];
  for (const [zone, least] of held) expect(share(zone)).toBeGreaterThan(least);
  // Measured 0.771 of the body and 13.6% of it on no capsule, where 0.904 and 0.7% standing square.
  expect(s.body).toBeGreaterThan(0.75);
  expect(s.missed).toBeLessThan(0.15);
});
