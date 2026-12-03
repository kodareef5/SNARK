import { expect, test } from "bun:test";
import { tierOf, type Tier } from "../../client/core/assets/tiers.ts";
import { decodeTexture, sample } from "../../client/core/render/cpu-texture.ts";
import { RockPaint } from "../../client/core/render/rock-grain.ts";
import { paintedGrainMaterial } from "../../content/rock-grain.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { rockGrainMesh } from "../../tools/art/rock-grain.ts";
import { buildPack } from "../../tools/pack/write.ts";
import { rockGrain, rockLook } from "../../tools/snap/rock-grain.ts";
import { generatedRockTile } from "../../tools/snap/rock-tile.ts";
import { Stage, squareMesh } from "../fixtures/stage.ts";

test("the CPU rust tile matches WebGL texels across its wrapping edge", () => {
  const tile = generatedRockTile(12), colour = new Float64Array(4);
  // These texels come from the actual WebGL height and finish passes on the 512-pixel atlas.
  const texels = [[0, 0, 227, 160, 188], [511, 511, 228, 126, 165], [83, 143, 159, 233, 194], [411, 27, 161, 212, 58]];
  for (const [x, y, ...rgb] of texels) {
    sample(tile, 1 + (x! + 0.5) / 512, -1 + (y! + 0.5) / 512, -20, colour);
    for (let c = 0; c < 3; c++) expect(Math.abs(colour[c]! * 255 - rgb[c]!)).toBeLessThan(1.01);
  }
  sample(tile, 0.21, 0.14, 8, colour);
  expect(colour[0]).toBeCloseTo(tile.pictures[0]![0]!, 7);
  expect(generatedRockTile(12)).toBe(tile);
});

test("rubble blends its two strongest layers and eases off with distance", () => {
  const { materials } = rockGrainMesh();
  const textures = new Map(materials!.map((m, i) => [m.mask, decodeTexture("mask", [[64 + 64 * i, 4 + 42 * i, 240 - 31 * i, 255]])]));
  const material = { ...materials![0]!, id: "core:rocks/rubble_2", mask: 2, mask2: 3 };
  textures.set(2, decodeTexture("mask", [[128, 128, 128, 255]]));
  textures.set(3, decodeTexture("mask2", [[0, 0, 0, 255]]));
  const look = rockLook(2, material, new RockPaint(materials!), textures)!;
  const shade = (distance: number) => {
    const albedo = Float64Array.of(1, 1, 1), bump = Float64Array.of(0.5, 0.5);
    rockGrain(look, albedo, bump, Float64Array.of(0.5, 0.5, 0.5), new Float64Array(3), 0.3, 0.7, -10, distance);
    return [albedo[0]!, bump[0]!, bump[1]!];
  };
  const light = (2 * 128 + 64) / (3 * 255), x = (2 * 46 + 4) / (3 * 255), y = (2 * 209 + 240) / (3 * 255);
  const full = shade(12);
  expect(full[0]).toBeCloseTo(2 * light * light, 6);
  expect(full[1]).toBeCloseTo(0.5 + (2*x - 1) * (0.5*127/255), 6);
  expect(full[2]).toBeCloseTo(0.5 + (2*y - 1) * (0.5*127/255), 6);
  expect(shade(20)).toEqual([1, 0.5, 0.5]);
  expect(shade(16)[0]).toBeCloseTo((1 + full[0]!) / 2, 6);
});

test("the software frame keeps undyed rubble while paint is missing or evicted", () => {
  const rubble = "core:rocks/rubble_2";
  const pack = parsePack(buildPack([squareMesh(rubble, 1, ["base", "mask", "mask2"]), rockGrainMesh()], defaultPalette()));
  const stage = new Stage(pack, 48, 40);
  [stage.cam.x, stage.cam.y, stage.cam.z, stage.cam.yaw] = [0, 0.5, 1.5, Math.PI];
  const slot = (id: string) => pack.header.textures!.findIndex(t => t.id === id);
  const draw = (setup: () => void, dye = 1, tier: Tier = tierOf("high")): number[] => {
    stage.begin();
    stage.packet.tier = tier;
    setup();
    stage.add(rubble, 0, { x: 0, y: 0, z: 0, regions: [dye, dye, dye, dye, dye, dye] });
    const picture = stage.render(), middle = 4 * (24 + 20 * 48);
    return Array.from(picture.slice(middle, middle + 3));
  };
  const send = (id: string, role: "base" | "mask" | "mask2", bytes: number[]) => stage.texture(slot(id), role, [Uint8Array.from(bytes)]);
  const plain = draw(() => send(rubble + "/base", "base", [160, 140, 120, 255]));
  const uploadMasks = () => {
    send(rubble + "/mask", "mask", [0, 255, 0, 255]);
    send(rubble + "/mask2", "mask2", [0, 0, 0, 255]);
  };
  expect(draw(uploadMasks, 38)).toEqual(plain);
  const painted = draw(() => {
    for (const layer of [9, 10]) send(paintedGrainMaterial(layer) + "/mask", "mask", [80, 180, 90, 255]);
  });
  expect(painted).not.toEqual(plain);
  expect(draw(() => {}, 38)).toEqual(painted);
  expect(draw(() => {}, 38, { ...tierOf("medium"), finish: "light" })).toEqual(plain);
  expect(draw(() => stage.packet.texDrops.push(slot(paintedGrainMaterial(9) + "/mask")))).toEqual(plain);
});
