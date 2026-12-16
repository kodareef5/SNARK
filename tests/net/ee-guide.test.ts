import { expect, test } from "bun:test";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { EE_DEFAULTS, EE_JOB_NONE, type EeGuide, readEeNews, writeEeNews } from "../../shared/net/ee.ts";

const point = { x: 16003, y: 10, z: 11000 };
const guide: EeGuide = {
  view: "all", project: "South camp", progress: "Need 3 metal", seconds: 17, next: "Roof", reason: "Supplies are low",
  projects: [{ key: "camp", title: "Outpost", priority: "first" }], history: ["Survey", "Collect"], site: { x: 11000, z: 32 },
  route: { mode: "flying", destination: point, path: [point], uncertain: false },
};
function pack(g: EeGuide) {
  const w = new BitWriter(4096);
  const pilot = { active: true, policy: EE_DEFAULTS, stage: "Wood", guide: g, packup: { token: 111, count: 3, x: 6, z: 4 } };
  writeEeNews(w, null, null, undefined, pilot);
  return { pilot, bytes: w.buf.slice(0, w.byteLength) };
}
test("An owner route and a pack-up preview travel together and torn routes fail closed", () => {
  const { pilot, bytes } = pack(guide);
  expect(readEeNews(new BitReader(bytes), EE_JOB_NONE)?.pilot).toEqual(pilot);
  expect(readEeNews(new BitReader(bytes.slice(0, -2)), EE_JOB_NONE)).toBeNull();
  const bad = pack({ ...guide, route: { ...guide.route!, path: [{ ...point, x: NaN }] } });
  expect(readEeNews(new BitReader(bad.bytes), EE_JOB_NONE)).toBeNull();
});
test("A clipped route marks the leg ahead as uncertain", () => {
  const { bytes } = pack({ ...guide, route: { ...guide.route!, path: Array(200).fill(point) } });
  const route = readEeNews(new BitReader(bytes), 0)?.pilot?.guide?.route;
  expect(route?.path).toHaveLength(24);
  expect(route?.uncertain).toBe(true);
  expect(bytes.length).toBeLessThan(512);
});
