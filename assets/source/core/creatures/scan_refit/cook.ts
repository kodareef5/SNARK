// Weigh the desktop BC ranges, including the coarser mips each tier downloads.
import { resolve } from "node:path";
import { spillCount } from "./mask_blocks.ts";
import { ladder, normalGate } from "./cook_quality.ts";
import { defaultPalette } from "../../../../../shared/pack/palette.ts";
import type { TextureRole } from "../../../../../shared/pack/texture.ts";
import { describe, mipsOf, type Material } from "../../../../../tools/art/materials.ts";
import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { decodeBc5 } from "../../../../../tools/pack/bc.ts";
import { pictureBlocks } from "../../../../../tools/pack/pictures.ts";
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

async function cook(m: Material): Promise<Range[]> {
  const { textures } = describe(m, budget.top, defaultPalette(), budget.layer);
  const sources = textures.map(t => ({ ...t, mips: () => mipsOf(m, t.role, t.top) }));
  const ranges: Range[] = [];
  await eachTexture(sources, { workers: 3, pictures: true, python }, async ({ bc, astc }) => {
    if (bc.role === "mask2" && m.spec.mask2Steps) {
      const masks = mipsOf(m, "mask2", 2 ** (bc.pictures.length - 1));
      for (const [level, paint] of masks.entries()) {
        const side = 2 ** level;
        const leaks = spillCount(paint, side, bc.pictures[level]!, astc.pictures[level]!);
        console.log(`stored mask2 ${side} optical samples outside the paint: BC7 ${leaks.bc}, ASTC ${leaks.mobile}`);
        if (leaks.bc || leaks.mobile) process.exitCode = 1;
      }
    }
    if (bc.role === "normal") {
      const mips = mipsOf(m, "normal", 2 ** (bc.pictures.length - 1));
      for (const [level, stored] of bc.pictures.entries()) {
        const side = 2 ** level;
        const avif = level >= 8 && Boolean((bc.pictureSteps ?? 0) & (1 << (level - 6)));
        const blocks = avif ? pictureBlocks(stored, side, "normal", python) : stored;
        const { pass, summary } = normalGate(mips[level]!, decodeBc5(blocks, side, side));
        console.log(`stored normal ${side} ${avif ? "AVIF+BC5" : "BC5"} ${summary}`);
        if (!pass) process.exitCode = 1;
      }
    }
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
  const ranges = await cook(material);
  for (const r of ranges) console.log(`${r.role} ${r.side} ${r.picture ? "AVIF" : "blocks"} ${r.bytes} bytes`);
  totals("BC downloads", ranges);
  const top = (role: TextureRole) => Math.max(...ranges.filter(r => r.role === role).map(r => r.side));
  const tops = { base: top("base"), normal: top("normal") };
  for (const [role, side] of Object.entries(tops)) {
    if (!ranges.some(r => r.role === role && r.side === side && r.picture)) process.exitCode = 1;
  }
  if (trials) await ladder(material, tops, python);
} finally {
  await store.close();
}
