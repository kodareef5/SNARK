// The ion cannon's strike at every radius the bench measures, in each of its places (tools/bench/ion.ts): it comes down on
// what is built, harms nothing standing past its reach, tells the tribes it harmed, and what it broke has fallen within seconds.

import { expect, test } from "bun:test";
import { ION_DAMAGE } from "../../server/ion.ts";
import { SURFACE_BUILT } from "../../shared/net/rockets.ts";
import { PLACES, RADII } from "../../tools/bench/ion.ts";

/** Metres past the reach a piece's middle may be and still be struck: half the widest city piece. */
const PIECE = 10;

for (const name of ["base", "fortress", "city"] as const) {
  test(`a strike on ${PLACES[name].label} lands on what is built and harms nothing past its reach, each radius`, () => {
    const { h, by, ion, spots } = PLACES[name].make();
    const structs = h.world.structs, host = h.host;
    h.run(1000);
    for (const [k, radius] of RADII.entries()) {
      const { x, z } = spots[k + 1]!;
      const top = structs.topIn(x, z, x, z);
      // Every piece within a wide square, and its health.
      const before = new Map<number, number>();
      for (const chunk of structs.held) {
        const t = structs.chunks[chunk]!;
        for (let slot = 0; slot < t.high; slot++) {
          if (t.kind[slot] !== 0 && Math.abs(t.x[slot]! - x) < radius + 40 && Math.abs(t.z[slot]! - z) < radius + 40) before.set(chunk * 65536 + slot, t.hp[slot]!);
        }
      }
      const harmed = ion.landAt(by, x, z, radius, ION_DAMAGE);
      // On what is built, under the highest box over the place: a box is wider than a turned or sloped piece in it.
      expect([ion.meet.surface, ion.meet.y > h.world.hf.heightAt(x, z) + 2, ion.meet.y < top + 0.6]).toEqual([SURFACE_BUILT, true, true]);
      let struck = 0, far = 0;
      for (const [ref, hp] of before) {
        const t = structs.chunks[Math.floor(ref / 65536)]!, slot = ref & 0xffff;
        if (t.kind[slot] === 0 || t.hp[slot]! === hp) continue;
        struck++;
        if (Math.hypot(t.x[slot]! - x, t.z[slot]! - z) > radius + PIECE) far++;
      }
      expect([radius, struck > 0, far]).toEqual([radius, true, 0]);
      // A tribe's base tells its tribe; the city is nobody's.
      expect(harmed.size).toBe(name === "city" ? 0 : 1);
      let ticks = 0;
      while ((host.build.collapse.busy || host.cityCollapse.waiting > 0) && ticks < 300) {
        h.run(1000 / 30);
        ticks++;
      }
      expect(ticks).toBeLessThan(300);
    }
    host.shutdown();
  });
}
