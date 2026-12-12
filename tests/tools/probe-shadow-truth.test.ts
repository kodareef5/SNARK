// The lit probe's shadow truth: rays against the staged boxes, grown or shrunk by the filter's reach.
import { expect, test } from "bun:test";
import { FRAME, FramePacket, LAMP_AT } from "../../client/core/render/packet.ts";
import { Heightfield } from "../../shared/world/heightfield.ts";
import { citySamples } from "../../tools/probe-lit/city.ts";
import { enter, surelyShaded } from "../../tools/probe-lit/shadow.ts";
import { Shot } from "../../tools/probe-lit/shot.ts";

test("a thin wall covers one city sample and leaves both projections intact", () => {
  const p = new FramePacket();
  p.viewProj[15] = 1;
  p.farViewProj[15] = 2;
  const near = p.viewProj.slice(), far = p.farViewProj.slice();
  const color = citySamples(p, 1, 1, () => {
    const x = p.viewProj[12]!, y = p.viewProj[13]!;
    expect([p.farViewProj[12], p.farViewProj[13]]).toEqual([2 * x, 2 * y]);
    return new Uint8ClampedArray([x > 0.5 ? 255 : 0, y < 0 ? 100 : 0, 0, 255]);
  });
  expect([...color]).toEqual([64, 50, 0, 255]);
  expect(p.viewProj).toEqual(near);
  expect(p.farViewProj).toEqual(far);
});

test("a shadowless shot keeps sky openness and leaves the next shot alone", async () => {
  const ground = new Heightfield({ chunksX: 1, chunksZ: 1 }, 2, 0, 1 / 256);
  const shot = new Shot("street", 1, 1, ground, new Uint8Array());
  const p = new FramePacket();
  p.cascadeCount = p.cascadesDrawn = 2;
  p.frame[FRAME.farScale] = 0.5;
  p.frame[LAMP_AT + 7] = 3;
  shot.add(p);
  shot.shadows = true;
  shot.add(p);
  const bytes = await shot.send().arrayBuffer();
  const lights = shot.frames.map(({ arrays, scalars }) => {
    const [, start, count] = arrays.find(([name]) => name === "frame")!;
    const f = new Float32Array(bytes, start, count);
    return [scalars.cascadeCount, scalars.cascadesDrawn, f[FRAME.farScale], f[LAMP_AT + 7]];
  });
  expect(lights).toEqual([[0, 0, -0.5, -1], [2, 2, 0.5, 3]]);
});

const up = [0, 1, 0];
/** A wall 20 cm thick, 3 m tall, along x. */
const wall = { min: [-1.5, 0, -0.1], max: [1.5, 3, 0.1] };

test("a wall shrunk by more than half its thickness surely shades nothing", () => {
  expect(enter([0, -1, 0], up, wall, -0.05)).toBe(1.05);
  expect(enter([0, -1, 0], up, wall, -0.28)).toBe(Infinity);
  // Turned inside out it would stand 36 cm thick, past its own faces.
  expect(enter([0, -1, 0.15], up, wall, -0.28)).toBe(Infinity);
});

test("a wall grown by the filter's reach maybe shades past its faces", () => {
  expect(enter([0, -1, 0.15], up, wall, 0)).toBe(Infinity);
  expect(enter([0, -1, 0.15], up, wall, 0.28)).toBe(0.72);
});

/** A ceiling 25 cm thick over a 3 m square, in two halves that touch at x = 0. */
const halves = [{ min: [-1.5, 2.75, -1.5], max: [0, 3, 1.5] }, { min: [0, 2.75, -1.5], max: [1.5, 3, 1.5] }];

test("a ceiling thinner than the filter's reach surely shades the floor well inside it", () => {
  expect(surelyShaded(halves, [0.5, 0, 0], up, 0.28)).toBe(true);
  expect(surelyShaded(halves, [1.3, 0, 0], up, 0.28)).toBe(false);
});

test("two pieces that touch shade the seam between them together", () => {
  expect(surelyShaded(halves, [0, 0, 0], up, 0.28)).toBe(true);
  expect(surelyShaded([halves[0]!], [0, 0, 0], up, 0.28)).toBe(false);
});
