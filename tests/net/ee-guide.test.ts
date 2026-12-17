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

test("Only a visible guide sends bounded personal visits and field camps", () => {
  const g = { ...guide, atlas: Array(90).fill({ x: 9, z: 13, productive: true }),
    camps: [{ x: 500, z: 400, linked: true }] };
  const show = readEeNews(new BitReader(pack(g).bytes), 0)?.pilot?.guide;
  expect(show?.atlas).toHaveLength(32);
  expect(show?.camps).toEqual(g.camps);
  const off = readEeNews(new BitReader(pack({ ...g, view: "off", route: undefined }).bytes), 0)?.pilot?.guide;
  expect(off?.atlas).toBeUndefined();
  expect(off?.camps).toBeUndefined();
});

test("The owner gets one page of the collection and the requested kind", () => {
  const row = { kind: "core:compact", car: true, level: 1, seen: false };
  const book = { page: 1, pages: 4, wish: "core:trike", rows: Array(8).fill(row) };
  const decode = (collection: typeof book) => readEeNews(new BitReader(pack({ ...guide, collection }).bytes), 0);
  expect(decode(book)?.pilot?.guide?.collection).toEqual({ ...book, rows: Array(6).fill(row) });
  expect(decode({ ...book, page: 4 })).toBeNull();
  expect(decode({ ...book, wish: "not an id" })).toBeNull();
});

test("Personal project details survive a stop, hide locations and reject torn or inconsistent counts", () => {
  const input = { name: "Pearls", required: 4000, available: 307, reserved: 90, incoming: 12 };
  const report = { index: 0, milestone: "Power both pads", benefit: "Move deliveries", blocker: "Fuel",
    site: { x: 370, z: 900 }, supplies: [input] };
  const plan = { now: "Packing", waiting: "Fuel", minutes: 32, recent: ["Warehouse"], details: [report] };
  const read = (bytes: Uint8Array) => readEeNews(new BitReader(bytes), EE_JOB_NONE)?.pilot?.guide;
  const bytes = pack({ ...guide, route: undefined, plan }).bytes;
  expect(read(bytes)?.plan).toEqual(plan);
  expect(read(bytes.slice(0, -2))).toBeUndefined();
  const send = (details: typeof report[]) => read(pack({ ...guide, view: "off", route: undefined, site: undefined,
    plan: { ...plan, recent: Array(7).fill("Coast"), details } }).bytes)?.plan;
  const clipped = send([{ ...report, supplies: Array(10).fill(input) }]);
  expect(clipped?.details[0]?.site).toBeUndefined();
  expect(clipped?.details[0]?.supplies).toHaveLength(3);
  expect(clipped?.recent).toHaveLength(3);
  expect(send([{ ...report, index: 1 }])).toBeUndefined();
  expect(send([{ ...report, supplies: [{ ...input, reserved: 308 }] }])).toBeUndefined();
  expect(send([report, report])).toBeUndefined();
});
