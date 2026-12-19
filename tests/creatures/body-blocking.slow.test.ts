import { expect, test } from "bun:test";
import { CUE_DEAD, CUE_HELD, CUE_OUT } from "../../shared/anim/pose.ts";
import { BLOCK_LIGHT, Blockers, bodyBlocks, pushOut } from "../../shared/sim/blockers.ts";
import { bodyMass } from "../../shared/sim/body-mass.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry(), me = reg.index.get("core:survivor")!;
const height = reg.bodyHeight[me]!;

test("solid adults block both teams and heavy non-allies stop a survivor", () => {
  for (const [kind, d] of reg.defs.entries()) {
    if (d?.type !== "species" || d.class !== "creature") continue;
    const solid = d.solidBody ?? d.height >= 1;
    if (d.id === "core:electrophorus") expect(solid).toBe(true);
    const heavy = bodyMass(reg, kind) >= bodyMass(reg, me) * BLOCK_LIGHT;
    const z = (reg.footBack[kind]! + reg.footFront[kind]!) / 2;
    const y = reg.bellyHeight[kind]!, radius = reg.footRadius[me]!;
    let edge = radius + reg.footRadius[kind]!;
    // A shoulder can stand wider than the trunk at this cross-section.
    for (const part of d.footprint?.parts ?? []) {
      const half = part.halfHeight ?? part.radius;
      if (part.up + half <= y || part.up - half >= y + height) continue;
      const dz = Math.max(0, Math.min(part.from, part.to) - z, z - Math.max(part.from, part.to));
      const reach = radius + part.radius;
      if (dz < reach) edge = Math.max(edge, (part.side ?? 0) + Math.sqrt(reach * reach - dz * dz));
    }
    for (const allied of [false, true]) {
      expect(bodyBlocks(reg, kind, CUE_DEAD, allied), d.id).toBe(false);
      expect(bodyBlocks(reg, kind, CUE_HELD, allied), d.id).toBe(false);
      expect(bodyBlocks(reg, kind, CUE_OUT, allied), d.id).toBe(solid);
      const bl = new Blockers();
      if (bodyBlocks(reg, kind, 0, allied)) bl.add(reg, 1, kind, 0, 0, 0, 0, false, me, edge + 1, y, z, 0);
      expect(bl.count > 0 && pushOut(bl, me, edge + .02, y, z, 0, height, 0), d.id).toBe(false);
      expect(bl.count > 0 && pushOut(bl, me, edge - .02, y, z, 0, height, 0), d.id).toBe(solid || (!allied && heavy));
    }
  }
});
