// A whole day of the server list on the fake Cloudflare (tests/fixtures/list-cloud.ts), by an injected clock: each
// thing a free plan meters, counted and held against that plan's figures. tests/server/worker.test.ts has half an hour of it.

import { expect, test } from "bun:test";
import { BATCH, FREE, PAID, paceOf } from "../../shared/cascade.ts";
import { listDay, type DayCounts } from "../fixtures/list-cloud.ts";

const DAY = 86_400_000;

/** What a day came to as parts of `budget`'s allowance, each to three places: under 1 is inside the plan. */
const parts = (got: DayCounts, budget = FREE) => ({
  requests: +(got.asked / budget.requests).toFixed(3),
  wakes: +(got.wakes / budget.wakes).toFixed(3),
  written: +(got.written / budget.written).toFixed(3),
  read: +(got.read / budget.read).toFixed(3),
  duration: +(got.duration / budget.duration).toFixed(3),
});
const under = (part: Record<string, number>, most: Record<string, number>) => Object.fromEntries(Object.keys(most).map((name) => [name, part[name]! <= most[name]!]));
const all = (most: Record<string, number>) => Object.fromEntries(Object.keys(most).map((name) => [name, true]));
/** The list's own ledger against the counts made outside it: the most they differ by. The ledger was asked for after the count, which read each page twice. */
const ledgerOff = (got: DayCounts) => Math.max(Math.abs(got.day.wakes! - got.wakes), Math.abs(got.day.written! - got.written), Math.abs(got.day.read! - got.read) - 2 * got.day.pages!, Math.abs(got.day.asked! - got.asked));

test("a day of 2,000 worlds, a tenth of them failing by turns, is inside a free plan", async () => {
  const got = await listDay({ worlds: 2000, ms: DAY, outages: true });
  const pace = paceOf(2000, FREE);
  console.log("2,000 worlds on the free plan's figures, a day:", JSON.stringify({ ...got, parts: parts(got) }));
  // Under a third of each allowance, but the time in memory: batches 6.5 s apart keep the list awake all day, which a free plan's 13,000 GB-s cover.
  const most = { requests: 0.25, wakes: 0.33, written: 0.5, read: 0.25, duration: 0.86 };
  expect(under(parts(got), most)).toEqual(all(most));
  // A batch each 6.48 s: a wake-up, three rows and at most 45 reads of worlds, well under a Worker's 50 a request.
  expect([got.alarms > 12_900 && got.alarms <= 13_500, got.reads <= BATCH * got.alarms + 2 * 2000]).toEqual([true, true]);
  // Every world that answered was read again within a cycle and a quarter: here five minutes, six at most.
  expect([Math.round(pace.cycle / 1000), got.longest <= 1.25 * pace.cycle]).toEqual([292, true]);
  // All are listed still, and those failing as the day ends are the only ones offline.
  expect([got.listed, got.online >= 1950, got.online < 2000]).toEqual([2000, true, true]);
  // The list's own account of the day agrees with the counts made outside it, and it ends the day on pace.
  expect([ledgerOff(got) <= 3, got.day.slow]).toEqual([true, 1]);
});

test("a day of 4,096 worlds, the most a list takes, is inside a free plan at a cycle of ten minutes", async () => {
  const got = await listDay({ worlds: 4096, ms: DAY });
  const pace = paceOf(4096, FREE);
  console.log("4,096 worlds on the free plan's figures, a day:", JSON.stringify({ ...got, parts: parts(got) }));
  const most = { requests: 0.3, wakes: 0.4, written: 0.6, read: 0.5, duration: 0.86 };
  expect(under(parts(got), most)).toEqual(all(most));
  expect([Math.round(pace.cycle / 1000), got.longest <= 1.25 * pace.cycle, got.listed, got.online]).toEqual([596, true, 4096, 4096]);
});

test("a day of ten worlds reads each once a minute, and sleeps between", async () => {
  const got = await listDay({ worlds: 10, ms: DAY });
  console.log("10 worlds on the free plan's figures, a day:", JSON.stringify({ ...got, parts: parts(got) }));
  const most = { requests: 0.35, wakes: 0.06, written: 0.05, read: 0.01, duration: 0.3 };
  expect(under(parts(got), most)).toEqual(all(most));
  expect([got.alarms, got.reads, got.longest <= 61_000, got.online]).toEqual([1439, 14_400, true, 10]);
});

test("a day of 2,000 worlds is inside what five dollars a month include", async () => {
  const got = await listDay({ worlds: 2000, ms: DAY, budget: "paid" });
  console.log("2,000 worlds on the paid plan's included figures, a day:", JSON.stringify({ ...got, parts: parts(got, PAID) }));
  // The wake-ups are the meter that plan is short of: 33,333 a day are included, and more cost cents.
  const most = { requests: 0.1, wakes: 0.75, written: 0.05, read: 0.01, duration: 0.86 };
  expect(under(parts(got, PAID), most)).toEqual(all(most));
  expect([got.longest <= 1.25 * paceOf(2000, PAID).cycle, got.online]).toEqual([true, 2000]);
});
