import { expect, test } from "bun:test";
import { CUE_DEAD, CUE_HELD, CUE_OUT } from "../../shared/anim/pose.ts";
import { Blockers, bodyBlocks, pushOut } from "../../shared/sim/blockers.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry(), me = reg.index.get("core:survivor")!;
const height = reg.bodyHeight[me]!;

test("wild and tamed adults stop the same survivor at the same flank", () => {
  for (const [kind, d] of reg.defs.entries()) {
    if (d?.type !== "species" || d.class !== "creature") continue;
    expect(bodyBlocks(reg, kind, CUE_DEAD, false), d.id).toBe(false);
    expect(bodyBlocks(reg, kind, CUE_HELD, true), d.id).toBe(false);
    const z = (reg.footBack[kind]! + reg.footFront[kind]!) / 2;
    const edge = reg.footRadius[me]! + reg.footRadius[kind]!;
    const y = reg.bellyHeight[kind]!;
    for (const allied of [false, true]) {
      const bl = new Blockers();
      if (bodyBlocks(reg, kind, 0, allied)) bl.add(reg, 1, kind, 0, 0, 0, 0, false, me, edge + 1, y, z, 0);
      expect(bl.count > 0 && pushOut(bl, me, edge + .02, y, z, 0, height, 0), d.id).toBe(false);
      expect(bl.count > 0 && pushOut(bl, me, edge - .02, y, z, 0, height, 0), d.id).toBe(d.height >= 1);
      if (d.height >= 1) expect(bodyBlocks(reg, kind, CUE_OUT, allied), d.id).toBe(true);
    }
  }
});
