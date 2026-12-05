// What fields' shells are heard by (client/core/sound/fields.ts): a hum at the nearest shell's point nearest the ear, a
// ring where a strike lands, and a far blast when a shell falls.

import { expect, test } from "bun:test";
import { FieldSight } from "../../client/core/render/field-sight.ts";
import { FIELD_LOOP, FieldSounds, HUM_RANGE } from "../../client/core/sound/fields.ts";
import { GROUND_WATER, groundAt } from "../../client/core/sound/ground.ts";
import { WorldSounds } from "../../client/core/sound/world.ts";
import { cueKey } from "../../shared/sound/cues.ts";
import { FIELD_BAR_IN, FIELD_DRY, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { FIELD_DOWN, FIELD_LEAD, FIELD_UP, FieldStanding, Fields, RULE_TEAM } from "../../shared/sim/fields.ts";
import { flatWorld } from "../fixtures/world.ts";

const [X, Z, R] = [128, 128, 10];

function heard(): { sight: FieldSight; t: Fields; sounds: FieldSounds; loops: number[][]; hears: number[][]; frame: (ex: number, ez: number) => void } {
  const t = new Fields(4, 4);
  const sight = new FieldSight();
  [sight.table, sight.standing, sight.tick] = [t, new FieldStanding(), 100];
  const sounds = new FieldSounds(), loops: number[][] = [], hears: number[][] = [];
  const frame = (ex: number, ez: number): void => {
    loops.length = hears.length = 0;
    sounds.update(sight, ex, 0, ez, 7, (_o, key, _e, x, y, z, _l, level) => void hears.push([key, x, y, z, level]), (id, key, x, y, z, level, on) => void loops.push([id, key, x, y, z, level, on ? 1 : 0]));
  };
  return { sight, t, sounds, loops, hears, frame };
}

test("the nearest shell hums at its point nearest the ear, and none out of hearing", () => {
  const { t, loops, frame } = heard();
  t.add(X, 0, Z, R, 7, RULE_TEAM, FIELD_BAR_IN | FIELD_STOP_IN, -100, FIELD_UP);
  frame(X, Z - 15);
  expect(loops.length).toBe(1);
  const [id, key, x, , z, level, on] = loops[0]!;
  expect([id, key, on]).toEqual([FIELD_LOOP, cueKey("orb/hum"), 1]);
  expect([x, z]).toEqual([X, Z - R]);
  expect(level).toBeGreaterThan(0);
  frame(X, Z - R - HUM_RANGE - 1);
  expect(loops[0]![6]).toBe(0);
});

test("a strike rings once where it landed, and a shell that falls is a far blast", () => {
  const { sight, t, hears, frame } = heard();
  const i = t.add(X, 0, Z, R, 7, RULE_TEAM, FIELD_BAR_IN | FIELD_STOP_IN, -100, FIELD_UP);
  frame(X, Z - 15);
  sight.ended(X, 0, Z - R, 500);
  frame(X, Z - 15);
  expect(hears.map((h) => h[0])).toEqual([cueKey("impact/glass")]);
  frame(X, Z - 15);
  expect(hears.length).toBe(0);
  t.setState(i, FIELD_DOWN, 100);
  sight.tick = 100 + FIELD_LEAD;
  frame(X, Z - 15);
  expect(hears.map((h) => h[0])).toEqual([cueKey("blast/far")]);
});

test("inside a dry shell under the sea the ear is not under water, nor the feet wet", () => {
  const { hf } = flatWorld(4);
  hf.seaLevel = 3;
  const t = new Fields(4, 4);
  t.add(X, 0, Z, R, 7, RULE_TEAM, FIELD_DRY, -100, FIELD_UP);
  [hf.dry, hf.dryTick] = [t, 100];
  const world = new WorldSounds(), under = (x: number): boolean => {
    world.update(0, hf, x, 1.6, Z, 12, () => 0, () => {}, () => {});
    return world.under;
  };
  expect([under(X), under(X + 3 * R)]).toEqual([false, true]);
  expect([groundAt(hf, X, 0, Z) === GROUND_WATER, groundAt(hf, X + 3 * R, 0, Z)]).toEqual([false, GROUND_WATER]);
});
