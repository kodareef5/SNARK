// A wielded greatsword's blows on a client's screen, for the tests of what they show (tests/items/sword-effects.test.ts).

import { expect } from "bun:test";
import type { HeavyPass } from "../../client/core/render/passes/heavy.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { cutOf, pathAt, pathEnd, pathOf, type Cut, type CutPath } from "../../client/core/wield-cuts.ts";
import type { WieldShow } from "../../client/core/wield-late.ts";
import { wieldIn } from "../../shared/anim/wielded.ts";
import { BTN_PRIMARY, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { heldOf, heldWorld } from "../../shared/sim/heavy.ts";
import { ACT_DRAW, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { POWER_STEP, wieldBits } from "../../shared/sim/wield.ts";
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

/**
 * Holds secondary for entity `rex`'s wind-up until the rider's own screen shows it `release` ticks in, then lets go and
 * waits for the server's sweep. Let go a tick or two into a glint (client/core/wield-cuts.ts glintTicks) it is
 * perfect. `each` runs every frame till then.
 */
export function windUp(h: Harness, s: ClientSession, rex: number, release: number, each?: () => void): void {
  const p = pilot(h, s);
  p.buttons |= BTN_SECONDARY;
  expect(until(h, () => (each?.(), s.own.act === ACT_DRAW && s.own.actTicks >= release), 8)).toBe(true);
  p.buttons &= ~BTN_SECONDARY;
  expect(until(h, () => (each?.(), h.world.ents.act[rex] === ACT_RELOAD), 2)).toBe(true);
}

/** A tree the server felled: on which tick, its node and the word kept. */
export interface Felled {
  tick: number;
  ref: number;
  word: number;
}

/** A felled tree the rider's client guessed: its node and word, the scene's time it counts from, and the client's clock as it was first shown. */
export interface Guessed {
  ref: number;
  word: number;
  at: number;
  clock: number;
}

/** A cut tree's show as `view` began it: its node, when its word came, when its seam lit and what its beat is counted from. */
export interface Shown {
  ref: number;
  came: number;
  lit: number;
  start: number;
}

/**
 * Notes from here on each tree the server fells and, on every frame `each` is called, each guess `view` shows of a tree
 * its rider's blade felled and each cut tree's show it begins (client/core/tree-cut-late.ts).
 */
export function fellWatch(h: Harness, view: Screen): { felled: Felled[]; guessed: Guessed[]; shown: Shown[]; each: () => void } {
  const harvest = h.host.harvest!, fell = harvest.fell.bind(harvest), cuts = view.app.scene!.fx!.treeCuts, s = view.app.session;
  const felled: Felled[] = [], guessed: Guessed[] = [], shown: Shown[] = [], known = new Set<string>();
  harvest.fell = (chunk, slot, word) => {
    const kept = fell(chunk, slot, word);
    if (kept !== 0) felled.push({ tick: h.world.tick, ref: chunk * 65536 + slot, word: kept });
    return kept;
  };
  const each = (): void => {
    for (const g of cuts.guesses) {
      if (known.has(`g${g.ref}:${g.at}`)) continue;
      known.add(`g${g.ref}:${g.at}`);
      guessed.push({ ref: g.ref, word: g.word, at: g.at, clock: s.tickClock });
    }
    for (const c of cuts.cuts) {
      if (known.has(`c${c.ref}:${c.came}`)) continue;
      known.add(`c${c.ref}:${c.came}`);
      shown.push({ ref: c.ref, came: c.came, lit: c.lit, start: c.start });
    }
  };
  return { felled, guessed, shown, each };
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

/** The wield word of the string's first cut from the left, not chained. */
export const FIRST_CUT = wieldBits(0, 1);

/**
 * The blow `rex` plays in `act` with wield word `word` as `view` knows it, its baked path, and the way its tip goes as
 * its clip has it, set in the world where the Rex stands: three numbers a point, a quarter tick apart.
 */
export function blowPath(h: Harness, view: Screen, rex: Body, act: number, word = FIRST_CUT): { cut: Cut; baked: CutPath; path: Float64Array } {
  const ents = h.world.ents, anim = view.app.scene!.characters.creature(rex.rec.kind)!, wield = h.reg.wield[rex.rec.kind]!;
  const cut = cutOf(anim, wield, act, word)!, baked = pathOf(anim, cut, heldOf(anim, wield.def)!, h.reg.heavy[SWORD]!.blade!);
  const at = pos(h, rex.e), yaw = (ents.yaw[rex.e]! / 65536) * Math.PI * 2, c = Math.cos(yaw), s = Math.sin(yaw), both = new Float64Array(6);
  const path: number[] = [];
  for (let tick = baked.from; tick <= pathEnd(baked); tick += 0.25) {
    pathAt(baked, tick, both, 0);
    path.push(at.x + c * both[3]! + s * both[5]!, ents.y[rex.e]! + both[4]!, at.z + c * both[5]! - s * both[3]!);
  }
  return { cut, baked, path: Float64Array.from(path) };
}

/** Where the middle of `cut`'s blade is at `tick` of it, in the world, for a Rex standing as `rex` stands: x, y and z. */
export function bladeMiddle(h: Harness, rex: Body, baked: CutPath, tick: number): { x: number; y: number; z: number } {
  const ents = h.world.ents, yaw = (ents.yaw[rex.e]! / 65536) * Math.PI * 2, c = Math.cos(yaw), s = Math.sin(yaw), both = new Float64Array(6);
  pathAt(baked, tick, both, 0);
  const x = (both[0]! + both[3]!) / 2, y = (both[1]! + both[4]!) / 2, z = (both[2]! + both[5]!) / 2;
  return { x: ents.x[rex.e]! + c * x + s * z, y: ents.y[rex.e]! + y, z: ents.z[rex.e]! + c * z - s * x };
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

/**
 * How the sword `view` drew held last frame lies against the jaws of `rex` as drawn: `left`, 1 with its blade out the
 * jaw's left and -1 out its right; `up`, 1 with its blade standing over the snout; and `off`, the metres its grip is
 * from its socket. Null where no held sword or no Rex was drawn.
 */
export function inJaws(h: Harness, view: Screen, rex: Body): { left: number; up: number; off: number } | null {
  const scene = view.app.scene!, pass = scene.heavyPass as HeavyPass, kind = rex.rec.kind, place = new Float64Array(5);
  const anim = scene.characters.creature(kind)!, solved = pass.lifted > 0 ? scene.characters.drawnPlace(rex.e, kind, place) : null;
  if (!solved) return null;
  // The sword on the left socket of the pose drawn, in the world: its grip, then its flat, its spine and its length.
  const base = new Float64Array(12), m = pass.last;
  wieldIn(solved, heldOf(anim, h.reg.wield[kind]!.def)!, 0, null, 0, base);
  heldWorld(base, place[4]!, place[0]!, place[1]!, place[2]!, place[3]!, base);
  const dot = (at: number): number => m[9]! * base[at]! + m[10]! * base[at + 1]! + m[11]! * base[at + 2]!;
  return { left: dot(9), up: -dot(3), off: Math.hypot(m[0]! - base[0]!, m[1]! - base[1]!, m[2]! - base[2]!) };
}

/**
 * Chains a string in time as a rider does: to call each frame. It presses primary a tick into the window of each cut
 * `s`'s own screen shows, once a cut, and lets go two ticks later.
 */
export function chaining(h: Harness, s: ClientSession, rex: Body): () => void {
  const p = pilot(h, s), string = h.reg.wield[rex.rec.kind]!.actions.wield!.string;
  let pressed = 0, until = -1;
  return () => {
    const o = s.own, step = o.creaturePower & POWER_STEP, window = string[step - 1]?.timing.press;
    if (until >= 0 && s.simTick >= until) {
      p.buttons &= ~BTN_PRIMARY;
      until = -1;
    }
    if (o.act !== ACT_SWING || !window || pressed >= step || o.actTicks <= window[0] || o.actTicks >= window[1]) return;
    p.buttons |= BTN_PRIMARY;
    pressed = step;
    until = s.simTick + 2;
  };
}
