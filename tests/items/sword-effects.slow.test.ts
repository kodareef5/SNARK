// The longer looks at a wielded greatsword's blows on a client (sword-effects.test.ts has one case of each): a sweep
// through its whole turn, the view's kick, narrowing and widening and the settings that turn them off, and what a
// second player sees of another's blow. The blows are the string's first cut and the sweep.

import { expect, test } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { ACT_DRAW, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { wieldBits } from "../../shared/sim/wield.ts";
import type { Cut } from "../../client/core/wield-cuts.ts";
import { lifted, swordPass } from "../fixtures/greatsword.ts";
import { bladeMiddle, blowPath, offPath, showOf, start, tipDrawn, windUp } from "../fixtures/sword-effects.ts";
import { camp, creature, look, pilot, pos, screen, survivor } from "../kit/kit.ts";

const TICK_MS = 1000 / TICK_RATE;
/** A tick of the hold past the wound pose and before the first glint: a full sweep, not a perfect one. */
const WOUND = 20;

test("the sweep's arc keeps to the blade through its whole turn, and the view narrows through the hold and widens as it goes", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  pilot(h, ada).pitch = 0;
  h.run(200);
  const scene = view.app.scene!, arcs = scene.swordArcs!, ents = h.world.ents, cam = view.app.cam, own = view.app.session;
  // A full sweep from the left at the middle height.
  const { cut, path } = blowPath(h, view, rex, ACT_RELOAD, wieldBits(0, 0)), hit = cut.timing.hit!;
  const fov = cam.fovY;
  let narrowest = Infinity, most = 0, astray = 0, behind = 0, lit = 0, widest = 0, widened = -1;
  // The view goes by the rider's own tick of the move, which runs ahead of the server's.
  const viewed = (): void => {
    if (own.own.act === ACT_DRAW) narrowest = Math.min(narrowest, cam.fovY);
    if (own.own.act === ACT_RELOAD && cam.fovY > widest) [widest, widened] = [cam.fovY, own.tickClock - (own.simTick - own.own.actTicks)];
  };
  windUp(h, ada, rex.e, WOUND, viewed);
  h.run(3100, () => {
    const tick = ents.actTicks[rex.e]!;
    most = Math.max(most, arcs.arcs);
    viewed();
    if (arcs.rimPoints === 0) return;
    lit++;
    for (let k = 0; k < arcs.rimPoints; k++) astray = Math.max(astray, offPath(path, arcs.rim, k * 3));
    const head = arcs.rim.subarray((arcs.rimPoints - 1) * 3, arcs.rimPoints * 3), blade = tipDrawn(h, view);
    if (ents.act[rex.e] === ACT_RELOAD && tick <= hit[1]) behind = Math.max(behind, Math.hypot(head[0]! - blade[0]!, head[1]! - blade[1]!, head[2]! - blade[2]!));
  });
  // One arc, lit from just before the blow lands until it has faded: through the whole turn and the pass across the front.
  expect([most, lit > 2 * (hit[1] - hit[0]), astray < 0.05, behind < 0.02]).toEqual([1, true, true, true]);
  // The view is a little narrower through the hold, a twentieth wider as it is let go, and as it was by the blow's end.
  expect([narrowest / fov < 0.98, narrowest / fov > 0.96]).toEqual([true, true]);
  expect([widest / fov > 1.035, widest / fov < 1.055, widened >= 0, widened <= 3]).toEqual([true, true, true, true]);
  expect([ents.act[rex.e], Math.abs(cam.fovY - fov) < 1e-6, arcs.count]).toEqual([ACT_NONE, true, 0]);
});

test("the view's settings turn the kick, the hold and the widening off", async () => {
  // What the view does through the first cut on a trike, then a sweep: its most pitch over where it began, how wide it gets, and the holds.
  const play = async (kick: boolean, shake: boolean): Promise<{ lift: number; wide: number; stops: number; lag: number; feel: Cut["feel"] }> => {
    const { h, ada } = camp({ screen: true });
    const view = screen(h, ada);
    await swordPass(h, view);
    const { rex } = lifted(h, ada);
    const ents = h.world.ents, cam = view.app.cam, s = view.app.session, show = showOf(view);
    const { cut, baked } = blowPath(h, view, rex, ACT_SWING), under = bladeMiddle(h, rex, baked, cut.timing.hit![0] + 2);
    creature(h, "trike", { x: under.x, z: under.z }, 60);
    view.app.ui.settings.viewKick = kick;
    view.app.ui.settings.viewShake = shake;
    h.run(300);
    const pitch = cam.pitch, fov = cam.fovY;
    let lift = 0, wide = 0, lag = 0;
    const watch = (): void => {
      lift = Math.max(lift, cam.pitch - pitch);
      wide = Math.max(wide, cam.fovY / fov);
      lag = Math.max(lag, show.stops.lag(rex.e, s.tickClock));
    };
    start(h, ada, rex.e, BTN_PRIMARY, ACT_SWING);
    h.run((cut.timing.frames + 6) * TICK_MS, watch);
    expect(ents.act[rex.e]).toBe(ACT_NONE);
    windUp(h, ada, rex.e, WOUND, watch);
    h.run(1500, watch);
    return { lift, wide, stops: show.stats.stops, lag, feel: cut.feel };
  };
  // With no shake to turn the view, the cut's kick is all that lifts it, and the hold is the cut's ticks.
  const kicked = await play(true, false), feel = kicked.feel;
  expect([kicked.lift > 0.75 * feel.kick, kicked.lift < feel.kick + 1e-4, kicked.wide, kicked.stops >= 1, kicked.lag > feel.stop - 1]).toEqual([true, true, 1, true, true]);
  // With the kick off and the shake on: no lift past what a shake turns it, no hold, and the sweep's wider view.
  const shaken = await play(false, true);
  expect([shaken.stops, shaken.lag, shaken.wide > 1.035]).toEqual([0, 0, true]);
});

test("a watcher sees another's blow: the arc on the blade it draws, and a shudder as the blow is told", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  const at = pos(h, rex.e), ents = h.world.ents;
  const first = blowPath(h, view, rex, ACT_SWING), under = bladeMiddle(h, rex, first.baked, first.cut.timing.hit![0] + 2);
  const trike = creature(h, "trike", { x: under.x, z: under.z }, 60);
  // Bo stands 16 m to the Rex's right and looks at it.
  const bo = survivor(h, "bo", { screen: true, at: { x: at.x + 16, z: at.z + 4 } }), watch = screen(h, bo);
  look(h, bo, rex.e);
  h.run(600);
  const scene = watch.app.scene!, arcs = scene.swordArcs!, show = showOf(watch);
  const { cut, path } = blowPath(h, watch, rex, ACT_SWING), hit = cut.timing.hit!;
  start(h, ada, rex.e, BTN_PRIMARY, ACT_SWING);
  let most = 0, astray = 0, behind = 0, lit = 0, shudder = 0, victim = 0;
  h.run((cut.timing.frames + 6) * TICK_MS, () => {
    most = Math.max(most, arcs.arcs);
    shudder = Math.max(shudder, show.stops.lag(rex.e, watch.app.remote.tick));
    victim = Math.max(victim, show.stops.lag(trike.e, watch.app.remote.tick));
    if (arcs.rimPoints === 0) return;
    lit++;
    for (let k = 0; k < arcs.rimPoints; k++) astray = Math.max(astray, offPath(path, arcs.rim, k * 3));
    const head = arcs.rim.subarray((arcs.rimPoints - 1) * 3, arcs.rimPoints * 3), blade = tipDrawn(h, watch), drawn = show.swings[0]?.tick ?? Infinity;
    if (drawn <= hit[1]) behind = Math.max(behind, Math.hypot(head[0]! - blade[0]!, head[1]! - blade[1]!, head[2]! - blade[2]!));
  });
  expect([most, lit > 20, astray < 0.05, behind < 0.02]).toEqual([1, true, true, true]);
  // It made no hold of its own, took the blow told as the blade's, and both bodies shuddered for two ticks.
  expect([show.stats.stops, show.stats.blows, show.stats.slams]).toEqual([0, 1, 0]);
  expect([shudder > 1, shudder <= 2, victim > 1, victim <= 2]).toEqual([true, true, true, true]);
  expect(ents.act[rex.e]).toBe(ACT_NONE);
});
