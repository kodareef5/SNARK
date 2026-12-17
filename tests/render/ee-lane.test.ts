import { test, expect } from "bun:test";
import "../../client/core/render/beam-light.ts";
import { EeLane, passed } from "../../client/core/render/ee-lane.ts";
import { LANE_ARC, LANE_BEAM, LANE_DASH, LANE_PIN, LANE_RIBBON, LANE_RING } from "../../client/core/render/lane-light.ts";
import type { Camera } from "../../client/core/render/camera.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_LANE } from "../../client/core/render/packet.ts";
import type { EeGuide, EePoint } from "../../shared/net/ee.ts";

const cam = { x: 0, y: 3, z: 0 } as Camera;
const guide = (mode: NonNullable<EeGuide["route"]>["mode"], path: EePoint[], destination: EePoint, uncertain = false): EeGuide =>
  ({ view: "all", route: { mode, path, uncertain, destination }, project: "", progress: "", next: "", reason: "", seconds: 0, projects: [], history: [] });
/** The cards a lane built, as its style, its middle (the eye is over the origin) and what shows at its ends. */
function cards(lane: EeLane) {
  const f = (lane as unknown as { cards: Float32Array }).cards, w = new Uint32Array(f.buffer);
  return Array.from({ length: lane.count }, (_, n) => {
    const o = n * DETAIL_FLOATS, misc = w[o + DETAIL.misc]!, b = w[o + DETAIL.colourB]!;
    expect(misc >>> 8 & 255).toBe(DETAIL_LANE);
    return { style: misc >>> 24, x: f[o]!, y: f[o + 1]! + cam.y, z: f[o + 2]!, from: (b & 255) / 255, to: (b >>> 8 & 255) / 255 };
  });
}
const lane = (g: EeGuide, feet: EePoint, small = false) => {
  const l = new EeLane();
  Object.assign(l, { guide: g, feet, small, time: 4 });
  l.build(cam);
  return l;
};

test("The lane starts ahead of the feet, shows faintly at first and ends in a ring, a beam and a pin", () => {
  const end = { x: 60, y: 0, z: 0 }, all = cards(lane(guide("walking", [{ x: 20, y: 0, z: 0 }, end], end), { x: 0, y: 0, z: 0 }));
  const walked = all.filter(c => c.style === LANE_RIBBON);
  expect(walked.length).toBeGreaterThan(40);
  expect(Math.min(...walked.map(c => c.x))).toBeGreaterThan(1);
  expect(walked[0]!.from).toBe(0);
  expect(walked.at(-1)).toMatchObject({ from: 1, to: 1 });
  expect(Math.max(...walked.map(c => c.x))).toBeGreaterThan(58);
  expect(all.slice(-3).map(c => c.style)).toEqual([LANE_RING, LANE_BEAM, LANE_PIN]);
  // A destination near the eye has no beam over it.
  const near = { x: 8, y: 0, z: 0 };
  expect(cards(lane(guide("walking", [near], near), { x: 0, y: 0, z: 0 })).slice(-2).map(c => c.style)).toEqual([LANE_RING, LANE_PIN]);
});

test("A waypoint the feet have passed is left out, so the lane never runs back behind them", () => {
  const path = [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 0, z: 30 }], end = path[2]!;
  expect(passed({ x: 6, y: 0, z: 0.5 }, path[0]!, path[1])).toBe(true);
  expect(passed({ x: -4, y: 0, z: 0 }, path[0]!, path[1])).toBe(false);
  // On the stretch above, a storey up, is not on this one.
  expect(passed({ x: 6, y: 4, z: 0 }, path[0]!, path[1])).toBe(false);
  const walked = cards(lane(guide("walking", path, end), { x: 6, y: 0, z: 0.5 })).filter(c => c.style === LANE_RIBBON);
  expect(Math.min(...walked.map(c => c.x))).toBeGreaterThan(6.9);
  // The corner at (10, 0) is rounded: no card's middle is as far out as the corner itself.
  expect(walked.some(c => c.x > 9.9 && c.z < 0.4)).toBe(false);
});

test("The lane lies on the ground where it is higher than the route's own points", () => {
  const end = { x: 40, y: 0, z: 0 }, l = new EeLane();
  Object.assign(l, { guide: guide("walking", [end], end), feet: { x: 0, y: 0, z: 0 }, ground: { heightAt: (x: number) => x > 15 && x < 25 ? 2 : -1 } });
  l.build(cam);
  const walked = cards(l).filter(c => c.style === LANE_RIBBON);
  expect(walked.find(c => c.x > 18 && c.x < 22)!.y).toBeGreaterThan(2);
  expect(walked.find(c => c.x > 30 && c.x < 34)!.y).toBeLessThan(0.4);
});

test("A stretch with no known way is dashed, and a flight is an arc with a ring where it lands", () => {
  const end = { x: 90, y: 0, z: 0 }, feet = { x: 0, y: 0, z: 0 };
  const unsure = cards(lane(guide("walking", [{ x: 30, y: 0, z: 0 }], end, true), feet));
  expect(unsure.filter(c => c.style === LANE_DASH).every(c => c.x > 30)).toBe(true);
  expect(unsure.filter(c => c.style === LANE_DASH).length).toBeGreaterThan(5);
  expect(unsure.filter(c => c.style === LANE_RIBBON).every(c => c.x < 30)).toBe(true);
  const flown = cards(lane(guide("flying", [{ x: 50, y: 0, z: 0 }], end, true), feet));
  const arc = flown.filter(c => c.style === LANE_ARC);
  expect(Math.max(...arc.map(c => c.y))).toBeGreaterThan(6);
  expect(arc[0]!.from).toBe(0);
  expect(flown.filter(c => c.style === LANE_RING).map(c => Math.round(c.x))).toEqual([50, 90]);
});

test("The lane keeps to its cards, fewer on a small screen, and is not drawn when the view is the map's alone", () => {
  const end = { x: 2000, y: 0, z: 0 }, path = Array.from({ length: 24 }, (_, i) => ({ x: 80 * (i + 1), y: 0, z: i % 2 * 40 }));
  const wide = lane(guide("walking", path, end, true), { x: 0, y: 0, z: 0 }), small = lane(guide("walking", path, end, true), { x: 0, y: 0, z: 0 }, true);
  expect(wide.count).toBeLessThanOrEqual(208);
  expect(small.count).toBeLessThanOrEqual(96);
  expect(small.count).toBeLessThan(wide.count);
  // Cut short, it fades out where it stops.
  expect(cards(wide).filter(c => c.style === LANE_RIBBON).at(-1)!.to).toBe(0);
  const hidden = guide("walking", path, end);
  hidden.view = "map";
  expect(lane(hidden, { x: 0, y: 0, z: 0 }).count).toBe(0);
});
