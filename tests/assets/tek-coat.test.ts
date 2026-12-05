import { expect } from "bun:test";
import { join } from "node:path";
import { dyed, materialEmission, regionDyes, srgbToLinear } from "../../client/core/render/surface.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import { describe, mipsOf, type Material } from "../../tools/art/materials.ts";
import { artModule, SOURCE } from "../../tools/art/source.ts";
import { normalAgainstHeight, readPicture } from "../../tools/pack/image.ts";
import { test } from "../fixtures/needs-art.ts";

const folder = "core/creatures/tek_parasaur";
const dir = join(SOURCE, folder);
const { TEK_MATERIALS } = await artModule(folder + "/materials.ts");
const material = (name: string): Material => ({ name, id: "core:tek_parasaur/" + name, dir, spec: TEK_MATERIALS[name] });
const shell = material("tek_shell"), lens = material("tek_lens");

function swatch(picture: Uint8Array, cell: number, u = .5): number[] {
  const side = Math.sqrt(picture.length / 4);
  const pixel = (Math.floor((Math.floor(cell / 4) + .5) * side / 4) * side + Math.floor((cell % 4 + u) * side / 4)) * 4;
  return Array.from(picture.subarray(pixel, pixel + 3));
}

test("the four armor dyes stay separate at a distance and stop at the machinery", () => {
  const mask = mipsOf(shell, "mask", 64).at(-1)!;
  const mask2 = mipsOf(shell, "mask2", 64).at(-1)!;
  function weights(cell: number) { return [...swatch(mask, cell), ...swatch(mask2, cell)]; }
  for (const cell of [0, 1, 2, 3]) {
    const mix = weights(cell);
    expect(mix[cell]).toBeGreaterThan(175);
    expect(mix.filter((_, i) => i !== cell)).toEqual([0, 0, 0, 0, 0]);
  }
  for (const part of [4, 6, 9, 10]) expect(weights(part)).toEqual([0, 0, 0, 0, 0, 0]);
});

test("the rubber, enamel and metal have distinct finishes and only the optic glows", () => {
  const maps = mipsOf(shell, "mro", 64).at(-1)!;
  const enamel = swatch(maps, 0), rim = swatch(maps, 9), rubber = swatch(maps, 10);
  expect(rim[2]!).toBeGreaterThan(200);
  expect(enamel[2]!).toBeLessThan(24);
  expect(rubber[2]!).toBeLessThan(10);
  expect(rubber[1]! - rim[1]!).toBeGreaterThan(90);
  const shellMat = describe(shell, 512, defaultPalette(), 128);
  const optic = describe(lens, 512, defaultPalette(), 128);
  expect([...shellMat.faults, ...optic.faults]).toEqual([]);
  expect(materialEmission(shellMat.material, 1, 15)).toBe(0);
  expect(materialEmission(optic.material, 0, 1)).toBeGreaterThan(1);
  expect(materialEmission(optic.material, 1, 15)).toBeGreaterThan(.2);
  expect(materialEmission(optic.material, 1, 15)).toBeLessThan(optic.material.emissive);
  const alignment = normalAgainstHeight(readPicture(join(dir, shell.spec.normal!)), readPicture(join(dir, shell.spec.height!)));
  expect(Math.min(alignment.x, alignment.y)).toBeGreaterThan(.95);
});

test("the crest glass stays dark and glossy beside a dyeable service panel", () => {
  const base = mipsOf(shell, "base", 64).at(-1)!;
  const finish = mipsOf(shell, "mro", 64).at(-1)!;
  const mask = mipsOf(shell, "mask", 64).at(-1)!;
  const [occlusion, roughness, metal] = swatch(finish, 13, .85);
  expect(Math.max(...swatch(base, 13, .85))).toBeLessThan(70);
  expect(occlusion!).toBeGreaterThan(220);
  expect(roughness!).toBeLessThan(swatch(finish, 13, .45)[1]! - 35);
  expect(metal!).toBeLessThan(12);
  expect(swatch(mask, 13, .85)).toEqual([0, 0, 0]);
  expect(swatch(mask, 13, .45)[1]!).toBeGreaterThan(180);
});

test("the optic emits the selected circuit dye in daylight and adapted darkness", () => {
  const palette = defaultPalette(), optic = describe(lens, 64, palette).material;
  const base = mipsOf(lens, "base", 64).at(-1)!, mask = mipsOf(lens, "mask2", 64).at(-1)!;
  const iris = (32 * 64 + 19) * 4, gasket = (32 * 64 + 5) * 4;
  expect(mask[gasket + 1]!).toBe(0);
  expect(mask[iris + 1]!).toBeGreaterThan(240);
  const glass = Array.from(base.subarray(iris, iris + 3), x => srgbToLinear(x / 255));
  const weights = Array.from(mask.subarray(iris, iris + 3), x => x / 255);
  function glow(colour: number, dark: boolean) {
    const dyes = new Float64Array(18), light = new Float64Array(3);
    regionDyes(dyes, palette, [0, 0, 0, 0, colour, 0], 0, optic.grey);
    dyed(light, glass, optic.tint, dyes, [0, 0, 0], weights);
    const exposure = dark ? 15 : 1;
    return light.map(x => x * materialEmission(optic, dark ? 1 : 0, exposure) * exposure);
  }
  for (const dark of [false, true]) {
    const teal = glow(nearestColour(palette, 52, 217, 239), dark);
    const amber = glow(nearestColour(palette, 241, 141, 38), dark);
    const violet = glow(nearestColour(palette, 158, 64, 225), dark);
    expect(teal[1]!).toBeGreaterThan(2.5 * teal[0]!);
    expect(amber[0]!).toBeGreaterThan(2.5 * amber[2]!);
    expect(violet[2]!).toBeGreaterThan(2.5 * violet[1]!);
  }
});
