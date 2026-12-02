import { expect, test } from "bun:test";
import { fastBlocks } from "../../shared/pack/fastblocks.ts";
import { bc7Mode, decodeBc5, decodeBc7 } from "../../tools/pack/bc.ts";

function picture(width: number, height: number, texel: (x: number, y: number) => number[]): Uint8Array {
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) bytes.set(texel(x, y), (y * width + x) * 4);
  return bytes;
}

function worst(want: Uint8Array, got: Uint8Array, channels: number): number {
  let error = 0;
  for (let at = 0; at < want.length; at += 4) {
    for (let c = 0; c < channels; c++) error = Math.max(error, Math.abs(want[at + c] - got[at + c]));
  }
  return error;
}

test("BC7 keeps opposite slopes and an opaque alpha on a colour ramp", () => {
  const rgba = picture(4, 4, (x, y) => {
    const level = 15 - (4 * y + x);
    return [level * 12, 240 - level * 10, level * 8, 255];
  });
  const blocks = fastBlocks(rgba, 4, 4, "bc7");
  const decoded = decodeBc7(blocks, 4, 4);
  expect(bc7Mode(blocks, 0)).toBe(6);
  expect(worst(rgba, decoded, 3)).toBeLessThanOrEqual(3);
  for (let at = 3; at < decoded.length; at += 4) expect(decoded[at]).toBe(255);
});

test("BC7 separates cutout alpha and independent packed channels", () => {
  for (const separate of [0, 1, 2, 3]) {
    const rgba = picture(4, 4, (x, y) => {
      const texel = [240 - 60 * x, 240 - 60 * x, 240 - 60 * x, 255];
      texel[separate] = 255 - y * 85;
      return texel;
    });
    const blocks = fastBlocks(rgba, 4, 4, "bc7");
    expect(bc7Mode(blocks, 0)).toBe(5);
    expect(worst(rgba, decodeBc7(blocks, 4, 4), 4)).toBeLessThanOrEqual(2);
  }
});

test("BC5 keeps both normal components on separate index streams", () => {
  const rgba = picture(4, 4, (x, y) => [232 - 24 * ((x + 4 * y) % 8), 3 + 30 * ((3 * x + y) % 8), 199, 12]);
  const blocks = fastBlocks(rgba, 4, 4, "bc5");
  const out = decodeBc5(blocks, 4, 4);
  expect(worst(rgba, out, 2)).toBe(0);
  expect([out[2], out[3]]).toEqual([0, 255]);
});

test("partial blocks repeat their edge texels and respect the input view", () => {
  const texel = (x: number, y: number) => [30 * x, 20 * y, 240 - 14 * x, x === y ? 0 : 255];
  const rgba = picture(7, 3, texel);
  const padded = picture(8, 4, (x, y) => texel(Math.min(x, 6), Math.min(y, 2)));
  const memory = new Uint8ClampedArray(rgba.length + 8);
  memory.set(rgba, 4);
  for (const format of ["bc5", "bc7"] as const) {
    const blocks = fastBlocks(memory.subarray(4, -4), 7, 3, format);
    expect(blocks.length).toBe(32);
    expect(blocks).toEqual(fastBlocks(padded, 8, 4, format));
    expect(fastBlocks(rgba, 7, 3, format)).toEqual(blocks);
  }
});

test("a single normal texel fills a block and mismatched dimensions fail", () => {
  const pixel = Uint8Array.of(123, 145, 67, 255);
  expect(decodeBc5(fastBlocks(pixel, 1, 1, "bc5"), 1, 1)).toEqual(Uint8Array.of(123, 145, 0, 255));
  expect(worst(pixel, decodeBc7(fastBlocks(pixel, 1, 1, "bc7"), 1, 1), 4)).toBeLessThanOrEqual(1);
  expect(() => fastBlocks(pixel, 0, 1, "bc7")).toThrow(RangeError);
  expect(() => fastBlocks(pixel, 1, 2, "bc5")).toThrow(RangeError);
});
