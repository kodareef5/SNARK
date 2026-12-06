// The flight suit's numbers as server settings (shared/sim/suit-params.ts, the Flight suit sheet): read from the ini,
// changed while the server runs from the console and the page's road, in force for a wearer in the air on the server and
// in its page's prediction at once.

import { expect, test } from "bun:test";
import { loadConfig } from "../../server/settings/config.ts";
import { rowOf } from "../../server/settings/catalog.ts";
import { BTN_JUMP, BTN_SPRINT, JET_BOOST } from "../../shared/sim/character.ts";
import { SUIT_ROWS, SUIT_STEP_DEFAULT, type SuitTuning } from "../../shared/sim/suit-params.ts";
import { Harness } from "../fixtures/net.ts";

function served(gus = "") {
  const h = new Harness({}, 1, 60, { dev: true, config: loadConfig({ gus: `[SnarkSettings]\n${gus}\n` }).rules });
  const wearer = h.join("pilot", { latencyMs: 50 });
  h.run(500);
  h.say(wearer, "enablecheats");
  h.say(wearer, "armor meridian");
  h.say(wearer, "tp 245 255");
  h.run(400);
  const survivor = h.world.reg.index.get("core:survivor")!;
  return { h, wearer, input: h.pilots[0]!, suitOf: () => h.world.reg.move[survivor]!.suit! };
}

/** Climbs, levels off, then boosts for `ms`. */
function boost(h: Harness, input: { buttons: number }, ms: number): void {
  input.buttons = BTN_JUMP;
  h.run(700);
  input.buttons = BTN_JUMP | BTN_SPRINT;
  h.run(200);
  input.buttons = BTN_SPRINT;
  h.run(ms);
}

test("every number of the suit is a public setting that may be changed while the server runs", () => {
  for (const r of SUIT_ROWS) {
    const row = rowOf(r.name)!;
    expect([row.name, row.def, row.min, row.max, row.live, row.public]).toEqual([r.name, r.def, r.min, r.max, true, true]);
  }
});

test("a server at the defaults sends no suit tuning, and an ini line tunes the step", () => {
  const plain = served();
  expect(plain.h.world.reg.tuning.includes("suit")).toBe(false);
  expect(plain.suitOf()).toBe(SUIT_STEP_DEFAULT);
  const { h, wearer, input, suitOf } = served("SuitBoostSpeed=30");
  expect(suitOf().boostSpeed).toBe(30);
  boost(h, input, 1500);
  expect(wearer.own.jetThrust).toBe(JET_BOOST);
  expect(wearer.own.vz).toBeCloseTo(30, 1);
});

test("a boost speed set from the console reaches a wearer in the air and its page at once, with no correction after", () => {
  const { h, wearer, input, suitOf } = served();
  boost(h, input, 1200);
  expect(wearer.own.vz).toBeCloseTo(SUIT_STEP_DEFAULT.boostSpeed, 1);
  const before = wearer.stats.corrections;
  expect(h.host.setSetting("SuitBoostSpeed", "28")).toBe("");
  h.run(1500);
  expect(suitOf().boostSpeed).toBe(28);
  expect(wearer.registry.tamedMove[wearer.own.kind]!.suit!.boostSpeed).toBe(28);
  expect(wearer.own.vz).toBeCloseTo(28, 1);
  // The change may land a tick apart on the two ends; after it, the page predicts what the server steps.
  expect(wearer.stats.corrections - before).toBeLessThanOrEqual(1);
  const settled = wearer.stats.corrections;
  h.run(1000);
  expect(wearer.stats.corrections).toBe(settled);
});

test("a number out of its range is refused with its range, and the step keeps what it had", () => {
  const { h, suitOf } = served();
  expect(h.host.setSetting("SuitBoostSpeed", "500")).toContain("from 8 to 40");
  expect(suitOf()).toBe(SUIT_STEP_DEFAULT);
});

test("a wearer boosting at the fastest the settings allow does not pass through a survivor in its way", () => {
  const { h, wearer, input } = served("SuitBoostSpeed=40\nSuitBoostAccel=80");
  const target = h.join("standing");
  h.run(500);
  h.say(target, "enablecheats");
  h.say(target, "armor meridian");
  h.say(target, "tp 245 275");
  const other = h.pilots[1]!;
  input.buttons = other.buttons = BTN_JUMP;
  h.run(700);
  input.buttons = other.buttons = BTN_JUMP | BTN_SPRINT;
  h.run(400);
  const ents = h.world.ents, me = h.ent(wearer), them = h.ent(target);
  expect(Math.abs(ents.y[me]! - ents.y[them]!)).toBeLessThan(1);
  input.buttons = BTN_SPRINT;
  let most = -Infinity;
  for (let t = 0; t < 60; t++) {
    h.run(33);
    most = Math.max(most, ents.z[me]! - ents.z[them]!);
  }
  expect(most).toBeLessThan(0);
});

/** Each row by name, with a value inside its range that is not its default. */
const EVERY: readonly [name: string, key: keyof SuitTuning, value: number][] = [
  ["SuitHoverSeconds", "hoverSeconds", 45.03],
  ["SuitBoostSeconds", "boostSeconds", 44.715],
  ["SuitRechargeSeconds", "rechargeSeconds", 44.715],
  ["SuitHaulSeconds", "haulSeconds", 90.5],
  ["SuitBurstCost", "burstCost", 3.7],
  ["SuitPunchCost", "punchCost", 3.7],
  ["SuitBurstRecovery", "burstRecovery", 0.803],
  ["SuitTapSeconds", "tapSeconds", 0.248],
  ["SuitClimbSpeed", "climbSpeed", 8.03],
  ["SuitHoverSpeed", "hoverSpeed", 11.73],
  ["SuitHoverFastSpeed", "hoverFastSpeed", 11.73],
  ["SuitHoverAccel", "hoverAccel", 23.46],
  ["SuitLiftAccel", "liftAccel", 23.46],
  ["SuitBurstSpeed", "burstSpeed", 12.36],
  ["SuitBoostSpeed", "boostSpeed", 19.84],
  ["SuitBoostAccel", "boostAccel", 30.86],
  ["SuitBoostGrip", "boostGrip", 7.526],
  ["SuitBoostClimbLoss", "boostClimbLoss", 0.333],
  ["SuitBoostDiveGain", "boostDiveGain", 0.185],
  ["SuitCoastFrom", "coastFrom", 1.74],
  ["SuitCoastDrag", "coastDrag", 1.11],
  ["SuitCoastSink", "coastSink", 7.4],
  ["SuitCoastStall", "coastStall", 1.85],
  ["SuitCoastControl", "coastControl", 22.2],
  ["SuitCoastPull", "coastPull", 31.45],
  ["SuitCoastDive", "coastDive", 29.6],
  ["SuitCoastPitch", "coastPitch", 272.7],
  ["SuitPunchSpeed", "punchSpeed", 16.06],
  ["SuitPunchTapSpeed", "punchTapSpeed", 16.06],
  ["SuitPunchCharge", "punchCharge", 0.803],
  ["SuitPunchDamage", "punchDamage", 4.33],
  ["SuitViewWiden", "viewWiden", 11.1],
  ["SuitViewBack", "viewBack", 2.22],
];

test("each suit row set while the server runs is the number the step reads", () => {
  const { h, suitOf } = served();
  expect(EVERY.map(([name]) => name)).toEqual(SUIT_ROWS.map((r) => r.name));
  for (const [name, key, value] of EVERY) {
    expect(h.host.setSetting(name, String(value))).toBe("");
    h.run(100);
    expect([name, suitOf().raw[key]]).toEqual([name, value]);
  }
});
