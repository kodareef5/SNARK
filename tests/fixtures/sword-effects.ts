// A wielded greatsword's blows on a client's screen, for the tests of what they show (tests/items/sword-effects.test.ts).

import { expect } from "bun:test";
import type { HeavyPass } from "../../client/core/render/passes/heavy.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { cutOf, pathAt, pathEnd, pathOf, type Cut } from "../../client/core/wield-cuts.ts";
import type { WieldShow } from "../../client/core/wield-late.ts";
import { heldOf } from "../../shared/sim/heavy.ts";
import { pilot, pos, until, type Body } from "../kit/kit.ts";
import type { Screen } from "../kit/screen.ts";
import { SWORD } from "./greatsword.ts";
import type { Harness } from "./net.ts";

/** Holds `buttons` down until entity `rex`'s act is `act`, then lets go. */
export function start(h: Harness, s: ClientSession, rex: number, buttons: number, act: number): void {
  const p = pilot(h, s);
  p.buttons |= buttons;
  expect(until(h, () => h.world.ents.act[rex] === act, 2)).toBe(true);
  p.buttons &= ~buttons;
}

/** What shows the blows on `view`, once the sword's code has come. */
export function showOf(view: Screen): WieldShow {
  return (view.app.scene!.heavyPass as HeavyPass).show!;
}

/** The tip of the sword `view` drew held last frame, in the world. */
export function tipDrawn(h: Harness, view: Screen): number[] {
  const m = (view.app.scene!.heavyPass as HeavyPass).last, to = h.reg.heavy[SWORD]!.blade!.to;
  return [m[0]! + m[9]! * to, m[1]! + m[10]! * to, m[2]! + m[11]! * to];
}

/**
 * The blow `rex` plays in `act` as `view` knows it, and the way its tip goes as its clip has it, set in the world where
 * the Rex stands: three numbers a point, a quarter tick apart.
 */
export function blowPath(h: Harness, view: Screen, rex: Body, act: number): { cut: Cut; path: Float64Array } {
  const ents = h.world.ents, anim = view.app.scene!.characters.creature(rex.rec.kind)!, wield = h.reg.wield[rex.rec.kind]!;
  const cut = cutOf(anim, wield, act)!, baked = pathOf(anim, cut, heldOf(anim, wield.def)!, h.reg.heavy[SWORD]!.blade!);
  const at = pos(h, rex.e), yaw = (ents.yaw[rex.e]! / 65536) * Math.PI * 2, c = Math.cos(yaw), s = Math.sin(yaw), both = new Float64Array(6);
  const path: number[] = [];
  for (let tick = baked.from; tick <= pathEnd(baked); tick += 0.25) {
    pathAt(baked, tick, both, 0);
    path.push(at.x + c * both[3]! + s * both[5]!, ents.y[rex.e]! + both[4]!, at.z + c * both[5]! - s * both[3]!);
  }
  return { cut, path: Float64Array.from(path) };
}

/** Metres the point at `at` of `p` is off the line through `path`'s points. */
export function offPath(path: Float64Array, p: ArrayLike<number>, at: number): number {
  let least = Infinity;
  for (let o = 0; o + 5 < path.length; o += 3) {
    const ux = path[o + 3]! - path[o]!, uy = path[o + 4]! - path[o + 1]!, uz = path[o + 5]! - path[o + 2]!, l = ux * ux + uy * uy + uz * uz;
    const t = l > 1e-12 ? Math.max(0, Math.min(1, ((p[at]! - path[o]!) * ux + (p[at + 1]! - path[o + 1]!) * uy + (p[at + 2]! - path[o + 2]!) * uz) / l)) : 0;
    least = Math.min(least, Math.hypot(path[o]! + ux * t - p[at]!, path[o + 1]! + uy * t - p[at + 1]!, path[o + 2]! + uz * t - p[at + 2]!));
  }
  return least;
}
