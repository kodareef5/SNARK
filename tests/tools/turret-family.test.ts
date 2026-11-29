import { expect, test } from "bun:test";
import { Camera } from "../../client/core/render/camera.ts";
import { frameModel } from "../../tools/snap/turret-family.ts";

test("the review camera keeps both turret poses in view throughout the orbit", () => {
  const corners: [number, number, number][] = [];
  for (const x of [-0.7, 0.7]) {
    for (const y of [0, 1.62]) {
      for (const z of [-0.48, 0.81]) corners.push([x, y, z]);
    }
  }
  const cam = new Camera();
  cam.fovY = (31 * Math.PI) / 180;
  cam.aspect = 1280 / 864;
  const pixel = [0, 0, 0];
  for (const angle of [0.47, 0.89, 1.41]) {
    frameModel(cam, corners, angle, 0.255);
    cam.update();
    let nearestEdge = 1;
    for (const [x, y, z] of corners) {
      expect(cam.project(128 + x, y, 128 + z, pixel)).toBe(true);
      nearestEdge = Math.min(nearestEdge, pixel[0]!, pixel[1]!, 1 - pixel[0]!, 1 - pixel[1]!);
    }
    expect(nearestEdge).toBeGreaterThan(0.03);
    expect(nearestEdge).toBeLessThan(0.06);
  }
});
