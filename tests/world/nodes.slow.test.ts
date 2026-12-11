// Every cut form of every tree. One palm's is in nodes.test.ts.

import { expect, test } from "bun:test";
import type { NodeDef } from "../../shared/content/defs.ts";
import { CUT_LOW, CUT_STEP, SIZE_UNITS, cutFormOf, cutWord, nodeForms } from "../../shared/world/nodes.ts";
import { boxesOf, clippedAt } from "../fixtures/nodes.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const forms = nodeForms(reg);

test("every tree's cut forms, at every size and height, are its boxes clipped there", () => {
  let trees = 0;
  for (let stood = 1; stood < forms.count; stood++) {
    const def = reg.defs[forms.kind[stood]!] as NodeDef;
    if (forms.depleted[stood] === 1) continue;
    const heights = forms.cutSteps[stood]!, stem = (def.variants?.[forms.variant[stood]!]?.stem ?? 0) * (forms.size[stood]! / SIZE_UNITS);
    if (def.material !== "wood" || stem < CUT_LOW) {
      expect([def.id, heights, forms.cuts[stood]]).toEqual([def.id, 0, 0]);
      continue;
    }
    trees++;
    // A form for each half metre from CUT_LOW that the stem reaches.
    expect([def.id, heights]).toEqual([def.id, Math.floor((stem - CUT_LOW) / CUT_STEP) + 1]);
    expect(forms.stem[stood]!).toBeCloseTo(stem, 4);
    for (let h = 0; h < heights; h++) {
      const at = CUT_LOW + h * CUT_STEP, cut = forms.cuts[stood]! + h;
      expect([forms.cut[cut], forms.whole[cut], forms.depleted[cut], forms.mesh[cut], forms.size[cut], cutFormOf(forms, stood, cutWord(at, 0, 0))]).toEqual([h + 1, stood, 1, forms.mesh[stood]!, forms.size[stood]!, cut]);
      const want = clippedAt(forms, stood, at), got = boxesOf(forms, cut);
      expect(got.length).toBe(want.length);
      expect(got.length).toBeGreaterThan(0);
      for (let k = 0; k < got.length; k++) for (let a = 0; a < 6; a++) expect(Math.abs(got[k]![a]! - want[k]![a]!)).toBeLessThan(1e-4);
    }
  }
  expect(trees).toBeGreaterThan(100);
});
