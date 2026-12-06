// Weigh the desktop BC ranges, including the coarser mips each tier downloads.
import { resolve } from "node:path";
import { ladder } from "./cook_quality.ts";
import { defaultPalette } from "../../../../../shared/pack/palette.ts";
import type { TextureRole } from "../../../../../shared/pack/texture.ts";
import { describe, mipsOf, type Material } from "../../../../../tools/art/materials.ts";
import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { eachTexture } from "../../../../../tools/pack/encode.ts";
import { PartStore, textureFilters } from "../../../../../tools/pack/store.ts";
import { laidOut } from "../../../../../tools/pack/texture.ts";

const species = process.argv[2];
if (!species) throw new Error("Give the species folder name");
const dir = resolve(import.meta.dir, "..", species);
const spec = (await import(resolve(dir, "asset.ts"))).default as CreatureAsset;
const named = Object.entries(spec.materials ?? {});
if (named.length !== 1) throw new Error("Expected one material");
const [name, surface] = named[0]!;
const material = { name, id: `core:${species}/${name}`, dir, spec: surface };
const budget = spec.budgets.texture!;
const trials = process.argv.includes("--trials");
const python = process.argv.slice(3).find(arg => !arg.startsWith("--")) ?? `${process.env.HOME}/.venvs/snark-art/bin/python`;
const store = new PartStore({ workers: 3 });
type Range = { role: TextureRole; side: number; picture: boolean; bytes: number };

async function cook(m: Material, only?: TextureRole): Promise<Range[]> {
  const { textures } = describe(m, budget.top, defaultPalette(), budget.layer);
  const sources = textures.filter(t => !only || t.role === only).map(t => ({ ...t, mips: () => mipsOf(m, t.role, t.top) }));
  const ranges: Range[] = [];
  await eachTexture(sources, { workers: 3, pictures: true, python }, async ({ bc }) => {
    for (const [step, bytes] of laidOut("bc", bc, 0).steps.entries()) {
      const picture = Boolean((bc.pictureSteps ?? 0) & (1 << step));
      const stored = picture ? bytes : await store.part(bytes, textureFilters("bc", bc.role, step), m.id);
      ranges.push({ role: bc.role, side: 64 << step, picture, bytes: stored.length });
    }
  });
  return ranges;
}

function totals(label: string, ranges: readonly Range[]): void {
  const sum = (top: number) => ranges.reduce((n, r) => n + (r.side <= top ? r.bytes : 0), 0);
  console.log(`${label}: High ${sum(2048)} bytes, Medium ${sum(1024)} bytes`);
}

try {
  const full = trials ? { ...material, spec: { ...surface, tops: { ...surface.tops, mro: 512, mask: 512, mask2: 512 } } } : material;
  const ranges = await cook(full);
  for (const r of ranges) console.log(`${r.role} ${r.side} ${r.picture ? "AVIF" : "blocks"} ${r.bytes} bytes`);
  if (trials) {
    await ladder(full, python);
    const raw = await cook({ ...full, spec: { ...full.spec, normalSteps: undefined } }, "normal");
    totals("Rebake before normal conditioning, three maps at 512", [...ranges.filter(r => r.role !== "normal"), ...raw]);
    totals("Conditioned normals, three maps at 512", ranges);
    for (const role of ["mro", "mask", "mask2"]) {
      totals(`${role} at 256 alone`, ranges.filter(r => r.role !== role || r.side <= 256));
    }
  }
  totals("BC downloads", ranges.filter(r => r.side <= (surface.tops?.[r.role] ?? Infinity)));
  for (const [role, side] of [["base", 2048], ["normal", 2048], ["normal", 1024]] as const) {
    if (!ranges.some(r => r.role === role && r.side === side && r.picture)) process.exitCode = 1;
  }
} finally {
  await store.close();
}
