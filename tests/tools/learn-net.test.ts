import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { forward, forwardFast, layoutHash, readNet, type Layout } from "../../shared/learn/net.ts";

const fixture = JSON.parse(readFileSync(new URL("../fixtures/learn-net.json", import.meta.url), "utf8"));
const toy: Layout = { name: "toy", inputs: fixture.inputs, outputs: fixture.outputs };

test("a network trained in torch gives the server the same outputs, to a hundred-thousandth", () => {
  expect(layoutHash(toy)).toBe(fixture.file.hash);
  const net = readNet(fixture.file, toy);
  if (typeof net === "string") throw new Error(net);
  for (const [i, x] of (fixture.x as number[][]).entries()) {
    const want = fixture.y[i] as number[];
    for (const pass of [forward, forwardFast]) {
      const y = pass(net, x);
      for (let k = 0; k < want.length; k++) expect(Math.abs(y[k]! - want[k]!)).toBeLessThan(1e-5 * Math.max(1, Math.abs(want[k]!)));
    }
  }
});

test("a network file is refused for another layout, other inputs, or layers of the wrong size", () => {
  expect(readNet(fixture.file, { ...toy, name: "other" })).toBe("made for toy, not other");
  expect(readNet(fixture.file, { ...toy, inputs: [["pose", 4], ["goal", 2], ["more", 1]] })).toBe("made for other inputs or outputs of toy");
  const short = { ...fixture.file, weights: [fixture.file.weights[0].slice(1), ...fixture.file.weights.slice(1)] };
  expect(readNet(short, toy)).toBe("layer 1 of the wrong length");
});

test("a mostly zero layer runs sparse and gives the dense sums exactly", () => {
  const layout: Layout = { name: "sparse-check", inputs: [["x", 12]], outputs: [["y", 3]] };
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  const sizes = [12, 40, 3];
  const weights = [Array.from({ length: 12 * 40 }, () => (rand() < -0.4 ? rand() : 0)), Array.from({ length: 40 * 3 }, rand)];
  const file = { layout: layout.name, hash: layoutHash(layout), sizes, mean: Array(12).fill(0), scale: Array(12).fill(1),
    weights, biases: [Array.from({ length: 40 }, rand), [0, 0, 0]] };
  const net = readNet(file, layout);
  if (typeof net === "string") throw Error(net);
  const xs = Array.from({ length: 32 }, () => Array.from({ length: 12 }, () => (rand() < -0.5 ? 0 : rand())));
  const sparse = xs.map((x) => Array.from(forwardFast(net, x)));
  expect(net.sparse!.map((l) => l !== undefined)).toEqual([true, false]);
  net.sparse = [undefined, undefined];
  expect(xs.map((x) => Array.from(forwardFast(net, x)))).toEqual(sparse);
});
