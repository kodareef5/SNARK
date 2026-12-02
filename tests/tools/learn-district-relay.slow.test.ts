import { expect, test } from "bun:test";
import { BodyKeys } from "../../shared/flight/body.ts";
import { nativeSurface } from "../../shared/flight/suit-native.ts";
import { BTN_JUMP } from "../../shared/sim/character.ts";
import { DistrictRelay, DISTRICT_EXPANDED, DISTRICT_WIDE } from "../../tools/learn/district-course.ts";

test("training relays connect supported stops on changing headings", () => {
  const c = new DistrictRelay(), k = new BodyKeys(), wide = new Set<string>();
  for (let i = 0; i < 384; i++) {
    const stages = 2 + i % 3, split = i % 4 === 0 ? "expanded" : "wide";
    c.reset(24_000_001 + i, (i % 5) / 4, split, stages);
    expect((split === "wide" ? DISTRICT_WIDE : DISTRICT_EXPANDED).some(name => name === c.slice)).toBe(true);
    if (split === "wide") wide.add(c.slice);
    let a = { ...c.start }, prevX = 0, prevZ = 0;
    for (let j = 0; j < stages; j++) {
      const b = { ...c.goal }, dx = b.x - a.x, dz = b.z - a.z, flat = Math.hypot(dx, dz);
      expect(c.leg).toBe(j);
      expect(flat).toBeGreaterThanOrEqual(15);
      expect(flat).toBeLessThanOrEqual(50);
      expect(Math.abs(b.y - nativeSurface(c.world, b.x, b.z))).toBeLessThan(.23);
      if (j) expect(Math.abs((dx * prevX + dz * prevZ) / flat)).toBeLessThanOrEqual(.88);
      k.buttons = BTN_JUMP;
      c.step(k);
      Object.assign(c.body, b, { y: b.y + .015, vy: -1, vx: 0, vz: 0 });
      k.buttons = 0;
      for (let tick = 0; tick < 4; tick++) c.step(k);
      expect(c.completedLegs).toBe(j + 1);
      a = b; prevX = dx / flat; prevZ = dz / flat;
    }
    expect(c.success).toBe(true);
  }
  expect([...wide].sort()).toEqual([...DISTRICT_WIDE].sort());
});
