import { expect, test } from "bun:test";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { PROGRAMS } from "../../client/core/render/programs.ts";
import "../../client/core/render/splash-late.ts";
import "../../client/core/render/fell-late.ts";

// Chrome on a Mac turns our GLSL into Metal. Into any loop it cannot prove will end, it adds a write to a `volatile`
// variable, so Metal's compiler cannot treat the loop as endless. A loop is proven only if its condition is one compare
// of its counter with a constant. `for (k = 0; k < 12 && on > 0.5; k++)` in the contact shade got the write, and the
// buildings' shader then cost 12 ms more a frame at a Miami street on an M5 (planning/workstreams/frame.md, frame-7).
// So: every shader loop is a `for` whose condition is `counter < constant`. Test anything else inside the loop.
test("every shader loop has a plain constant bound", () => {
  const odd = new Map<string, string>();
  for (const tierName of ["lowpoly", "medium", "high", "ultra"]) {
    const tier = tierOf(tierName);
    for (const [name, make] of Object.entries(PROGRAMS)) {
      for (const light of [true, false]) {
        const text = make(tier, "bc", false, light);
        for (const source of [text.vertex, text.fragment]) {
          for (const m of source.matchAll(/\b(?:for\s*\(([^)]*)\)|(while)\s*\(|(do)\s*\{)/g)) {
            const header = m[2] ?? m[3] ?? m[1]!.replace(/\s+/g, " ");
            // The counter may be made before the loop: `for (; k <= 6; k++)`.
            if (!/^(int \w+ ?= ?\d+)?; ?(\w+) ?<=? ?(\d+|[A-Z][A-Z0-9_]*); ?\w+\+\+$/.test(header)) odd.set(header, name);
          }
        }
      }
    }
  }
  expect([...odd]).toEqual([]);
});

// The contact and car-beam loops in the buildings' shader each skipped a slot with `continue`. Written as
// `if (!(c)) { ... }` instead, the same loops cost 8 ms less a frame at a Las Vegas street on an M5
// (planning/workstreams/shading.md, shading-1). `!(c)` keeps the test as it was, NaN included.
test("no shader loop skips with continue", () => {
  const found = new Map<string, string>();
  for (const tierName of ["lowpoly", "medium", "high", "ultra"]) {
    const tier = tierOf(tierName);
    for (const [name, make] of Object.entries(PROGRAMS)) {
      for (const light of [true, false]) {
        const text = make(tier, "bc", false, light);
        for (const source of [text.vertex, text.fragment]) {
          for (const line of source.split("\n")) if (/\bcontinue\s*;/.test(line)) found.set(line.trim(), name);
        }
      }
    }
  }
  expect([...found]).toEqual([]);
});
