// What a wielded greatsword's blows show, feel and sound like on a client (planning/workstreams/greatsword.md, "Second
// pass: energy"): the arc along the blade, the hit stop, the mark in the ground and the sounds' cues.

import { expect, test } from "bun:test";
import type { HeavyPass } from "../../client/core/render/passes/heavy.ts";
import { HitStop } from "../../client/core/render/hit-stop.ts";
import { ARC_SHARE, arcLook } from "../../client/core/render/sword-arcs.ts";
import { WIELD_CUES, WieldHearing, type WieldHeard } from "../../client/core/sound/wield.ts";
import { cutOf, pathAt, pathEnd, pathOf } from "../../client/core/wield-cuts.ts";
import { cueKey } from "../../shared/sound/cues.ts";
import { BTN_PRIMARY, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { heldOf } from "../../shared/sim/heavy.ts";
import { ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { lifted, swordPass, SWORD } from "../fixtures/greatsword.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, creature, pilot, pos, screen, until } from "../kit/kit.ts";
import type { Screen } from "../kit/screen.ts";

const TICK_MS = 1000 / 30;

/** Holds `buttons` down until the Rex's act is `act`, then lets go. */
function start(h: Harness, ada: Parameters<typeof pilot>[1], rex: number, buttons: number, act: number): void {
  const p = pilot(h, ada);
  p.buttons |= buttons;
  expect(until(h, () => h.world.ents.act[rex] === act, 2)).toBe(true);
  p.buttons &= ~buttons;
}

/** The tip of the sword `view` drew held last frame. */
function tip(h: Harness, view: Screen): number[] {
  const m = (view.app.scene!.heavyPass as HeavyPass).last, to = h.reg.heavy[SWORD]!.blade!.to;
  return [m[0]! + m[9]! * to, m[1]! + m[10]! * to, m[2]! + m[11]! * to];
}

test("a client draws a cut's arc along the blade's path, and none with arcs off", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  h.run(300);
  const scene = view.app.scene!, arcs = scene.swordArcs!, ents = h.world.ents;
  expect(arcs.count).toBe(0);
  // The chop's path as its clip has it, set where the Rex stands.
  const anim = scene.characters.creature(rex.rec.kind)!, wield = h.reg.wield[rex.rec.kind]!, cut = cutOf(anim, wield, ACT_SWING)!;
  const path = pathOf(anim, cut, heldOf(anim, wield.def)!, h.reg.heavy[SWORD]!.blade!);
  const at = pos(h, rex.e), yaw = (ents.yaw[rex.e]! / 65536) * Math.PI * 2, both = new Float64Array(6);
  const along: number[][] = [];
  for (let tick = path.from; tick <= pathEnd(path); tick += 0.25) {
    pathAt(path, tick, both, 0);
    along.push([at.x + Math.cos(yaw) * both[3]! + Math.sin(yaw) * both[5]!, ents.y[rex.e]! + both[4]!, at.z + Math.cos(yaw) * both[5]! - Math.sin(yaw) * both[3]!]);
  }
  const off = (p: number[]): number => Math.min(...along.map((q) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!)));
  start(h, ada, rex.e, BTN_PRIMARY, ACT_SWING);
  let most = 0, cards = 0, astray = 0, behind = 0;
  h.run(2400, () => {
    most = Math.max(most, arcs.arcs);
    cards = Math.max(cards, arcs.count);
    if (arcs.rimPoints === 0) return;
    // Every point of its rim is on the path, and its head is the blade as drawn.
    for (let k = 0; k < arcs.rimPoints; k++) astray = Math.max(astray, off([...arcs.rim.subarray(k * 3, k * 3 + 3)]));
    const head = [...arcs.rim.subarray((arcs.rimPoints - 1) * 3, arcs.rimPoints * 3)], blade = tip(h, view);
    if (ents.actTicks[rex.e]! <= cut.timing.hit![1]) behind = Math.max(behind, Math.hypot(head[0]! - blade[0]!, head[1]! - blade[1]!, head[2]! - blade[2]!));
  });
  console.log({ most, cards, astray, behind });
  expect([most, cards > 40, cards <= arcLook(scene.assets.tier).cards]).toEqual([1, true, true]);
  expect([astray < 0.35, behind < 0.02]).toEqual([true, true]);
  expect(arcs.count).toBe(0);
  // With the effect off nothing is drawn, and the blow goes on.
  arcs.on = false;
  start(h, ada, rex.e, BTN_PRIMARY, ACT_SWING);
  cards = 0;
  h.run(2400, () => (cards = Math.max(cards, arcs.count)));
  expect([cards, ents.act[rex.e]]).toEqual([0, ACT_NONE]);
});
