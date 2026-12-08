// A ridden Rex with the greatsword, for the tests of it: laid at the Rex's mouth and taken with the use key, and what a
// client draws of a held sword from frame to frame.

import { expect } from "bun:test";
import { askHeavy } from "../../client/core/heavy-load.ts";
import type { HeavyPass } from "../../client/core/render/passes/heavy.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { BTN_USE } from "../../shared/sim/character.ts";
import { mouthAt } from "../../shared/sim/heavy.ts";
import { id, pilot, press, ride, tame, until, type Body } from "../kit/kit.ts";
import type { Screen } from "../kit/screen.ts";
import type { Harness } from "./net.ts";

export const SWORD = id("greatsword");
const TAU = Math.PI * 2;

/**
 * Ada on a saddled Rex facing north, a greatsword laid crosswise with its grip under the Rex's mouth, and the use key
 * pressed: after `before`, if given. With `way` the blade points that way from the Rex's facing, toward its left, and
 * the point `back` metres back from the grip is under the mouth.
 */
export function lifted(h: Harness, ada: ClientSession, before?: () => void, way = Math.PI / 2, back = 0): { rex: Body; sword: number } {
  const rex = tame(h, ada, "rex", { saddled: true });
  ride(h, ada, rex.e);
  pilot(h, ada).yaw = 0;
  const ents = h.world.ents;
  expect(until(h, () => Math.min(ents.yaw[rex.e]!, 65536 - ents.yaw[rex.e]!) < 30, 5)).toBe(true);
  h.run(200);
  const mouth = new Float64Array(3);
  mouthAt(h.world.anims[rex.rec.kind], h.reg, rex.rec.kind, mouth);
  const yaw = (ents.yaw[rex.e]! / 65536) * TAU, s = Math.sin(yaw), c = Math.cos(yaw);
  const mx = ents.x[rex.e]! + c * mouth[0]! + s * mouth[2]!, mz = ents.z[rex.e]! + c * mouth[2]! - s * mouth[0]!;
  const side = yaw + way;
  const sword = h.host.heavy.spawn(SWORD, mx + Math.sin(side) * back, mz + Math.cos(side) * back, ents.y[rex.e]!, Math.round((side / TAU) * 65536) & 0xffff);
  expect(until(h, () => h.host.heavy.fallingCount === 0, 10)).toBe(true);
  before?.();
  press(h, ada, BTN_USE);
  return { rex, sword };
}

/** The pass that draws the sword on `view`, once its code has come. */
export async function swordPass(h: Harness, view: Screen): Promise<HeavyPass> {
  await askHeavy();
  expect(until(h, () => view.app.scene?.heavyPass != null, 2)).toBe(true);
  return view.app.scene!.heavyPass as HeavyPass;
}

/** What a held sword's tip did over some frames: each frame's step in metres, and in degrees round its holder. */
export interface TipSteps {
  readonly move: number[];
  readonly turn: number[];
}

/**
 * Runs `ms` and notes how the tip of the sword `view` draws held moved in each frame: the metres it went, and the degrees
 * its bearing from where its holder `rex` is drawn changed. `each` runs after every frame. A frame that draws no held
 * sword notes NaN.
 */
export function tipSteps(h: Harness, view: Screen, rex: Body, ms: number, each?: () => void): TipSteps {
  const scene = view.app.scene!, pass = scene.heavyPass as HeavyPass, to = h.reg.heavy[SWORD]!.capsule.to;
  const place = new Float64Array(5), out: TipSteps = { move: [], turn: [] };
  let was: number[] | null = null, first = true;
  h.run(ms, () => {
    const m = pass.last;
    const tip = pass.lifted + pass.dragged > 0 ? [m[0]! + m[9]! * to, m[1]! + m[10]! * to, m[2]! + m[11]! * to] : null;
    const drawn = tip && scene.characters.drawnPlace(rex.e, rex.rec.kind, place) !== null;
    const now = tip ? [...tip, drawn ? Math.atan2(tip[0]! - place[0]!, tip[2]! - place[2]!) : NaN] : null;
    if (was && now) {
      const d = now[3]! - was[3]!;
      out.move.push(Math.hypot(now[0]! - was[0]!, now[1]! - was[1]!, now[2]! - was[2]!));
      out.turn.push(Math.abs(d - Math.round(d / TAU) * TAU) * (360 / TAU));
    } else if (!first) {
      out.move.push(NaN);
      out.turn.push(NaN);
    }
    first = false;
    was = now;
    each?.();
  });
  return out;
}

/** The middle one of `steps` by size. */
export function median(steps: readonly number[]): number {
  const sorted = [...steps].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

/**
 * How far from even `steps` are: the most any one is off the mean of the two beside it, as a share of the median. Steps
 * that alternate short and long are near 1; a motion that speeds up and slows down smoothly is near 0.
 */
export function uneven(steps: readonly number[]): number {
  let most = 0;
  for (let i = 1; i + 1 < steps.length; i++) most = Math.max(most, Math.abs(steps[i]! - (steps[i - 1]! + steps[i + 1]!) / 2));
  return most / median(steps);
}

/** The look of `s` kept a radian ahead of the creature it rides, so that it turns at its full rate: to call each frame. */
export function turning(h: Harness, s: ClientSession): () => void {
  const p = pilot(h, s);
  return () => {
    p.yaw = (s.own.yaw / 65536) * TAU + 1;
  };
}
