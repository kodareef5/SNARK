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
