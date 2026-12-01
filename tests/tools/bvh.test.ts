import { expect, test } from "bun:test";
import { quatRotate } from "../../shared/math/quat.ts";
import { parseBvh } from "../../tools/pack/bvh.ts";
import { readAccessor } from "../../tools/pack/gltf.ts";

const motion = `HIERARCHY
ROOT Hips {
  OFFSET 0 0 0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Yrotation Xrotation
  JOINT LeftArm {
    OFFSET 5 0 0
    CHANNELS 3 Zrotation Xrotation Yrotation
    End Site { OFFSET 2 0 0 }
  }
}
MOTION
Frames: 3
Frame Time: 0.008333333
0 18 0 0 0 0 0 0 30
0 18 0 0 0 0 90 90 0
0 19 1 0 0 0 0 0 0`;

test("the first BVH frame sets the bind pose and the channel order sets each turn", () => {
  const file = parseBvh(motion, "test.bvh", false);
  const take = file.json.animations![0]!;
  const channel = take.channels.find(c => c.target.node === 1 && c.target.path === "rotation")!;
  const sampler = take.samplers[channel.sampler]!;
  const times = readAccessor(file, sampler.input);
  expect(times.count).toBe(2);
  expect(times.data[1]).toBeCloseTo(1 / 120, 6);
  expect(file.json.nodes![1]!.rotation![1]).toBeCloseTo(Math.sin(Math.PI / 12), 6);
  const q = readAccessor(file, sampler.output).data, point = [0, 0, 0];
  quatRotate(q, 0, 0, 0, 1, point, 0);
  expect(point[0]).toBeCloseTo(1, 5);
  expect(point[1]).toBeCloseTo(0, 5);
  expect(point[2]).toBeCloseTo(0, 5);
});

test("mirroring swaps sides and reflects the posed joint as well as its bind", () => {
  const file = parseBvh(motion, "test.bvh", true);
  const arm = file.json.nodes![1]!;
  expect(arm.name).toBe("RightArm");
  expect(arm.translation![0]).toBeCloseTo(-5 * .0254 / .45);
  expect(arm.rotation![1]).toBeCloseTo(-Math.sin(Math.PI / 12), 6);
  const take = file.json.animations![0]!;
  const channel = take.channels.find(c => c.target.node === 1)!;
  const q = readAccessor(file, take.samplers[channel.sampler]!.output).data;
  const point = [0, 0, 0];
  quatRotate(q, 0, 0, 0, 1, point, 0);
  expect(point[0]).toBeCloseTo(-1, 5);
  expect(() => parseBvh(motion.replace("Frames: 3", "Frames: 4"), "bad.bvh", true)).toThrow("invalid motion length");
});
