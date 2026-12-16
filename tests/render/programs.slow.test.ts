import { expect, test } from "bun:test";
import { TIERS } from "../../client/core/assets/tiers.ts";
import { PROGRAMS } from "../../client/core/render/programs.ts";
import { rockSurface } from "../../client/core/render/rock-grain.ts";
import { TEXTURE_FORMATS } from "../../shared/pack/texture.ts";
import { lateGradient } from "../fixtures/glsl.ts";
import "../../client/core/render/orb-late.ts";
import "../../client/core/render/splash-late.ts";
import "../../client/core/render/fell-late.ts";
import "../../client/core/render/field-sight.ts";
import "../../client/core/render/beam-light.ts";
import "../../client/core/effects-late.ts";

test("all fragment variants take gradients before any pixel can drop out", () => {
  const seen = new Set<string>(), errors: string[] = [];
  for (const tier of TIERS) for (const format of TEXTURE_FORMATS) for (const [name, make] of Object.entries(PROGRAMS)) {
    for (const hard of [false, true]) for (const light of [false, true]) {
      const text = make(tier, format, hard, light);
      const variants = [text];
      if (name.startsWith("surface")) variants.push(rockSurface(text, 0), rockSurface(text, 2));
      for (const { fragment, defines } of variants) {
        const source = defines + fragment;
        if (seen.has(source)) continue;
        seen.add(source);
        const label = `${tier.name} ${format} ${name}`;
        if (defines.includes("#define FIELD_LINE") && !fragment.includes("fieldSees(vRel);")) errors.push(`${label} lost the field light`);
        const error = lateGradient(source);
        if (error) errors.push(`${label} ${error}`);
      }
    }
  }
  expect(errors).toEqual([]);
});
