// Measure both dye masks together after the desktop cook, including bilinear taps across the two grids.
import { resolve } from "node:path";
import { parsePack } from "../../../../../shared/pack/pack.ts";
import { findAssets } from "../../../../../tools/art/assets.ts";
import { materialsOf, mipsOf } from "../../../../../tools/art/materials.ts";
import { desktopPictures } from "./review_textures.ts";

function maskTap(mip: Uint8Array, side: number, u: number, v: number, c: number): number {
  const x = u * side - .5, y = v * side - .5, left = Math.floor(x), upper = Math.floor(y);
  const dx = x - left, dy = y - upper;
  const at = (i: number, j: number) => mip[4 * (((j + side) % side) * side + (i + side) % side) + c]!;
  return (1 - dy) * ((1 - dx) * at(left, upper) + dx * at(left + 1, upper))
    + dy * ((1 - dx) * at(left, upper + 1) + dx * at(left + 1, upper + 1));
}

function ownership(masks: Uint8Array[], side: number) {
  const sizes = masks.map(m => Math.sqrt(m.length / 4));
  const hist = Array.from({ length: 6 }, () => new Uint32Array(256));
  const owners = new Uint32Array(6), w = new Float64Array(6);
  let painted = 0, strong = 0, enough = 0, over = 0, maxSum = 0;
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const u = (x + .5) / side, v = (y + .5) / side;
    let sum = 0, winner = 0;
    for (let c = 0; c < 6; c++) {
      const group = c < 3 ? 0 : 1;
      w[c] = maskTap(masks[group]!, sizes[group]!, u, v, c % 3);
      sum += w[c]!;
      if (w[c]! > w[winner]!) winner = c;
      hist[c]![Math.round(w[c]!)]!++;
    }
    if (!sum) continue;
    painted++;
    owners[winner]!++;
    if (sum >= .75 * 255) {
      enough++;
      if (w[winner]! >= .7 * 255) strong++;
    }
    if (sum > 256) over++;
    maxSum = Math.max(maxSum, sum / 255);
  }
  const regions = hist.map((h, i) => {
    const present = side * side - h[0]!;
    let median = 0, count = 0;
    while (count < present / 2) count += h[++median]!;
    return { present, median: median / 255, owners: owners[i]!, strong: h.slice(179).reduce((a, b) => a + b, 0) };
  });
  return { painted, strong, enough, over, maxSum, regions };
}

if (import.meta.main) {
  const dir = resolve(import.meta.dir, "..", process.argv[2]!);
  const [asset] = await findAssets(dir);
  const source = process.argv[3] ?? dir;
  const material = { ...materialsOf(asset!).find(m => m.name === "body")!, dir: source };
  const pack = parsePack(new Uint8Array(await Bun.file(resolve(source, asset!.name + ".snpk")).arrayBuffer()));
  const body = pack.header.materials!.find(m => m.id.endsWith("/body"))!;
  const textures = [body.mask, body.mask2].map(i => pack.header.textures![i]!);
  const maps = await desktopPictures(textures.map(t => ({ ...t, mips: () => mipsOf(material, t.role, t.top) })),
    `${process.env.HOME}/.venvs/snark-art/bin/python`);
  const chains = [maps.get("mask")!, maps.get("mask2")!];
  console.log("Desktop BC7. Painted includes every nonzero texel. Medians use nonzero byte weights.");
  for (const side of [...new Set([256, 512, Math.max(...textures.map(t => t.top))])].sort((a, b) => a - b)) {
    const result = ownership(chains.map(m => m[Math.min(m.length - 1, Math.log2(side))]!), side);
    const pct = (count: number) => (100 * count / result.painted).toFixed(3);
    console.log(`\n${side}px, ${result.painted} painted. Sum >= .75: ${pct(result.enough)}%. Sum >= .75 and winner >= .70: ${pct(result.strong)}%. Sum > 256/255: ${pct(result.over)}%. Max sum: ${result.maxSum.toFixed(3)}.`);
    console.log("region | present (% of atlas) | median where present | wins (% of painted) | weight >= .70 (% of painted)");
    for (const [k, region] of result.regions.entries()) console.log(`${k} | ${(100 * region.present / side ** 2).toFixed(3)} | ${region.median.toFixed(3)} | ${pct(region.owners)} | ${pct(region.strong)}`);
  }
}
