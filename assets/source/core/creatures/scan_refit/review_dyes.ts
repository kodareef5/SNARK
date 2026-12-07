// Render colour regions from the same desktop blocks and palette entries the player sees.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sampleClip } from "../../../../../shared/anim/clip.ts";
import { buildRig } from "../../../../../shared/anim/rigs.ts";
import { solve } from "../../../../../shared/anim/skeleton.ts";
import { nearestColour } from "../../../../../shared/pack/palette.ts";
import { parsePack, type Pack } from "../../../../../shared/pack/pack.ts";
import { mipsOf } from "../../../../../tools/art/materials.ts";
import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { label, ModelView } from "../../../../../tools/snap.ts";
import { encodePng } from "../../../../../tools/snap/png.ts";
import { desktopPictures } from "./review_textures.ts";

interface Camera {
  around: number;
  above: number;
  centre: [number, number, number];
  distance: number;
}
interface Dyes {
  sets: Record<string, string[]>;
  nightSet: string;
  cameras: Record<"front" | "above" | "rear" | "leg", Camera>;
  nightProbes: Record<"front" | "leg", Record<string, [number, number, number, number]>>;
}

const [species, destination, sourceDir] = process.argv.slice(2);
if (!species || !destination) throw Error("Give the species, output directory and optional archived asset directory");
const speciesDir = resolve(import.meta.dir, "..", species);
const source = sourceDir ? resolve(sourceDir) : speciesDir;
const packBytes = readFileSync(join(source, species + ".snpk"));
const pack = parsePack(packBytes);
const spec: CreatureAsset = (await import(join(speciesDir, "asset.ts"))).default;
const plan: Dyes = JSON.parse(readFileSync(join(speciesDir, "review.json"), "utf8")).dyes;
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
sampleClip(rig.clips.get("idle")!, 0, rig.a);
solve(rig, rig.a, rig.solved);
const mesh = pack.meshIndex.get("core:" + species)!;
const material = { name: "body", id: "core:" + species + "/body", dir: source, spec: spec.materials!.body! };
const maps = await desktopPictures(pack.header.textures!.map(t => ({ ...t, mips: () => mipsOf(material, t.role, t.top) })),
  process.env.SNARK_ART_PYTHON ?? `${process.env.HOME}/.venvs/snark-art/bin/python`);
const width = 720, height = 480;

function setup(hour: number, data = pack): ModelView {
  const sky = hour === 14 ? [.62, .72, .81] as const : [.035, .045, .065] as const;
  const view = new ModelView(data, width, height, sky);
  for (const [slot, tex] of pack.header.textures!.entries()) view.texture(slot, tex.role, maps.get(tex.role)!);
  return view;
}

function picture(view: ModelView, hour: number, camera: Camera, colors: number[]): Uint8ClampedArray {
  view.draw({ ...camera, perspective: { distance: camera.distance, fovY: .54 }, radius: 6, mesh, level: 0,
    rig, colors, textured: true, hour });
  return view.raster.color.slice();
}

interface Tile { caption: string; pixels: Uint8ClampedArray }
function sheet(name: string, tiles: Tile[], columns: number): void {
  const rowHeight = height + 30, w = (width + 2) * columns - 2, h = rowHeight * Math.ceil(tiles.length / columns);
  const pixels = new Uint8ClampedArray(w * h * 4);
  const background = Uint8Array.of(24, 31, 33, 255);
  for (let i = 0; i < pixels.length; i += 4) pixels.set(background, i);
  tiles.forEach((tile, i) => {
    const x = i % columns * (width + 2), y = Math.floor(i / columns) * rowHeight;
    label(pixels, w, tile.caption, x + 9, y + 8, 2);
    for (let row = 0; row < height; row++) {
      pixels.set(tile.pixels.subarray(row * width * 4, (row + 1) * width * 4), ((y + 30 + row) * w + x) * 4);
    }
  });
  writeFileSync(join(destination!, name + ".png"), encodePng(w, h, pixels));
}

function palette(rgb: string): number {
  const value = parseInt(rgb, 16);
  return nearestColour(pack.palette, value >> 16, (value >> 8) & 255, value & 255);
}

mkdirSync(destination, { recursive: true });
const day = setup(14), night = setup(23);
const dayRegions: Tile[] = [], daySets: Tile[] = [], nightSets: Tile[] = [];
const grey = palette("8a8a8a"), magenta = palette("ff10f0");
for (const [col, key] of (["front", "above"] as const).entries()) {
  const neutral = picture(day, 14, plan.cameras[key], spec.regions.map(() => grey));
  const responses = new Uint8Array(width * height);
  for (const [index, region] of spec.regions.entries()) {
    const colors = spec.regions.map((_, j) => index === j ? magenta : grey);
    const pixels = picture(day, 14, plan.cameras[key], colors);
    dayRegions[index * 2 + col] = { caption: `${index}  ${region.name}   /   ${key}`, pixels };
    for (let p = 0; p < responses.length; p++) {
      const i = p * 4;
      const change = Math.max(Math.abs(pixels[i]! - neutral[i]!), Math.abs(pixels[i + 1]! - neutral[i + 1]!),
        Math.abs(pixels[i + 2]! - neutral[i + 2]!));
      if (change >= 24) responses[p]!++;
    }
  }
  const active = responses.reduce((n, v) => n + Number(v > 0), 0);
  const multiple = responses.reduce((n, v) => n + Number(v > 1), 0);
  console.log(`${key}: ${multiple}/${active} responding pixels change by at least 24 sRGB codes for multiple isolated dyes`);
}
sheet("regions", dayRegions, 4);
const palettes: Record<string, number[]> = { Natural: spec.regions.map(r => r.sample),
  ...Object.fromEntries(Object.entries(plan.sets).map(([name, rgb]) => [name, rgb.map(palette)])) };
for (const [set, colors] of Object.entries(palettes)) {
  for (const key of ["front", "rear"] as const) {
    daySets.push({ caption: `${set}   /   ${key}   /   14:00`, pixels: picture(day, 14, plan.cameras[key], colors) });
  }
}
sheet("dyed", daySets, 2);

// The probe rectangles exclude the glass. Only strip and lens emission changes between draws.
const unlit: Pack = { ...pack, header: { ...pack.header, materials: pack.header.materials!.map(m => ({ ...m, emissive: 0 })) } };
const noGlow = setup(23, unlit);
for (const set of ["Natural", plan.nightSet]) {
  const colors = palettes[set]!;
  for (const key of ["front", "leg"] as const) {
    const pixels = picture(night, 23, plan.cameras[key], colors);
    nightSets.push({ caption: `${set}   /   ${key === "leg" ? "leg detail" : "front"}   /   23:00`, pixels });
    const off = picture(noGlow, 23, plan.cameras[key], colors);
    for (const [part, [left, top, right, bottom]] of Object.entries(plan.nightProbes[key])) {
      const gains: number[] = [];
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
        const i = 4 * (width * y + x);
        const change = Math.max(pixels[i]! - off[i]!, pixels[i + 1]! - off[i + 1]!, pixels[i + 2]! - off[i + 2]!);
        if (change >= 16) gains.push(change);
      }
      gains.sort((a, b) => a - b);
      console.log(`${set} ${part}: ${gains.length} night pixels gain at least 16 sRGB codes, median +${gains[Math.floor(gains.length / 2)] ?? 0}`);
    }
  }
}
sheet("night", nightSets, 2);
console.log("Pack", createHash("sha256").update(packBytes).digest("hex"));
for (const [role, mips] of maps) {
  const hash = createHash("sha256");
  for (const mip of mips) hash.update(mip);
  console.log(`${role} desktop pixels`, hash.digest("hex"));
}
