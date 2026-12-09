// The longer looks at the Rex's string of cuts on a client (sword-play.test.ts has one case of each): the whole string
// chained in time and with the button held, from each side, the fades a client draws where the pose jumps, and what a
// second player sees of another's re-grip.

import { expect, test } from "bun:test";
import type { HeavyPass } from "../../client/core/render/passes/heavy.ts";
import { arcLook } from "../../client/core/render/sword-arcs.ts";
import { FADE_TICKS } from "../../client/core/render/wield-fade.ts";
import { TIMED_JOINED, TIMED_NOT, TIMED_PERFECT } from "../../client/core/wield-cuts.ts";
import { GLINT_JOINED, GLINT_RUN } from "../../client/core/wield-late.ts";
import { recover } from "../../server/creature-combat.ts";
import { FADE_IN, wieldIn } from "../../shared/anim/wielded.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_RELOAD, BTN_SECONDARY, BTN_USE, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { heldOf } from "../../shared/sim/heavy.ts";
import { ACT_COOL, ACT_DRAW, ACT_HOLD, ACT_NONE, ACT_SWING } from "../../shared/sim/weapon.ts";
import { POWER_STEP, RECOVER_RECOIL, wieldBits } from "../../shared/sim/wield.ts";
import { lifted, swordPass } from "../fixtures/greatsword.ts";
import { blowPath, chaining, inJaws, offPath, showOf, start, tipDrawn } from "../fixtures/sword-effects.ts";
import { camp, look, pilot, pos, press, screen, seen, survivor, until } from "../kit/kit.ts";

const TICK_MS = 1000 / TICK_RATE;
const LEFT = 0, RIGHT = 1;

/** What a client drew of one cut of a string. */
interface Drawn {
  /** Frames it was lit on, the most its rim strayed from its path, and the most its head was off the blade's tip while its blow landed. */
  lit: number;
  astray: number;
  behind: number;
  /** How it was drawn chained (TIMED_), and frames a glint was drawn on: inside the ticks its timing gives one, and outside them. */
  timed: Set<number>;
  glints: number;
  stray: number;
}

/**
 * Runs a string on a screen of `fps` frames a second from the side the blade rests on, chained in time or with the
 * button held, and says what was drawn of each cut. The Rex stands still, so each cut's path is where its clip has it.
 */
async function string(timed: boolean, way: number, fps = 60): Promise<{ cuts: Drawn[]; slams: number; marked: number; scar: number; sides: number[]; steady: boolean; rest: number; fades: number; trailing: number }> {
  const { h, ada } = camp({ screen: true, fps });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada, undefined, way);
  h.run(300);
  const scene = view.app.scene!, arcs = scene.swordArcs!, show = showOf(view), ents = h.world.ents, e = rex.e, first = ents.creatureSide[e]!;
  const moves = h.reg.wield[rex.rec.kind]!.actions.wield!.string, names = ["slice", "back", "finish"];
  const paths = moves.map((_, k) => blowPath(h, view, rex, ACT_SWING, wieldBits(first ^ (k & 1), k + 1)));
  const cuts: Drawn[] = moves.map(() => ({ lit: 0, astray: 0, behind: 0, timed: new Set(), glints: 0, stray: 0 })), sides: number[] = [];
  const chain = chaining(h, ada, rex), p = pilot(h, ada);
  // The ways a held sword can jump, as its pass has counted them so far.
  const pass = scene.heavyPass as HeavyPass, counted = { ...pass.stats };
  let marked = 0, held = !timed, trailing = 0;
  start(h, ada, e, BTN_PRIMARY, ACT_SWING);
  if (held) p.buttons |= BTN_PRIMARY;
  const ticks = moves.reduce((n, c, k) => n + (timed && k < moves.length - 1 ? c.timing.join! : c.timing.frames), 0);
  h.run((ticks + 14) * TICK_MS, () => {
    if (timed) chain();
    // Held, the button is let go once the last cut is under way.
    else if (held && ents.act[e] === ACT_SWING && (ents.creaturePower[e]! & POWER_STEP) === moves.length) {
      p.buttons &= ~BTN_PRIMARY;
      held = false;
    }
    const s = show.swings[0];
    if (!s) {
      if (arcs.arcs === 0) marked = Math.max(marked, arcs.count);
      return;
    }
    const k = names.indexOf(s.move), cut = cuts[k]!, t = moves[k]!.timing;
    // The rider's own cut is drawn from its prediction, which runs ahead of the server.
    if (sides[k] === undefined) sides[k] = ada.own.creatureSide;
    cut.timed.add(s.timed);
    const glinting = (t.glints ?? []).some((from) => s.tick >= from && s.tick < from + GLINT_RUN) || (s.timed !== TIMED_NOT && s.tick < GLINT_JOINED);
    if (arcs.glints > 0 && glinting) cut.glints++;
    if (arcs.glints > 0 !== glinting) cut.stray++;
    // The arc of the cut before fades on behind this one's: the rim is the first arc drawn, which may be that one.
    if (arcs.rimOf !== null && arcs.rimOf.move !== s.move) trailing++;
    if (arcs.rimPoints === 0 || arcs.rimOf?.move !== s.move) return;
    cut.lit++;
    // A cut that comes in from the rest carries its path with its body until it is all its clip's.
    if (s.timed !== TIMED_NOT || s.tick >= FADE_IN) for (let n = 0; n < arcs.rimPoints; n++) cut.astray = Math.max(cut.astray, offPath(paths[k]!.path, arcs.rim, n * 3));
    const head = arcs.rim.subarray((arcs.rimPoints - 1) * 3, arcs.rimPoints * 3), blade = tipDrawn(h, view);
    if (s.tick <= t.hit![1]) cut.behind = Math.max(cut.behind, Math.hypot(head[0]! - blade[0]!, head[1]! - blade[1]!, head[2]! - blade[2]!));
  });
  expect(ents.act[e]).toBe(ACT_NONE);
  const steady = pass.stats.stale === counted.stale && pass.stats.fellBack === counted.fellBack && pass.stats.coarse === counted.coarse;
  return { cuts, slams: show.stats.slams, marked, scar: arcLook(scene.assets.tier).scar, sides, steady, rest: ents.creatureSide[e]!, fades: show.fade.begun, trailing };
}

test("a string chained in time is drawn cut by cut: each arc on its path, timed, glinting, and the last biting the ground", async () => {
  const { cuts, slams, marked, scar, sides, steady, rest, fades, trailing } = await string(true, Math.PI / 2);
  // Each cut begins where the one before left it, so nothing is faded.
  expect([sides, rest, fades]).toEqual([[LEFT, RIGHT, LEFT], RIGHT, 0]);
  for (const [k, cut] of cuts.entries()) expect([k, cut.lit > 8, cut.astray < 0.05, cut.behind < 0.04]).toEqual([k, true, true, true]);
  // A cut chained in time begins before the arc of the one before has faded, which fades on behind it.
  expect(trailing).toBeGreaterThan(2);
  // The first cut was chained from nothing, the second in time, and the third in time after one that was: perfect.
  expect(cuts.map((c) => [...c.timed])).toEqual([[TIMED_NOT], [TIMED_JOINED], [TIMED_PERFECT]]);
  // A glint runs up the blade in the first cut's coil, in the last cut's hang and as a timed cut begins, and at no other time.
  expect(cuts.map((c) => [c.glints > 4, c.stray <= 1])).toEqual([[true, true], [true, true], [true, true]]);
  // The last cut's edge bit the ground once, and its mark stayed when its arc had gone.
  expect([slams, marked > 0, marked <= scar]).toEqual([1, true, true]);
  // None of the ways a held sword can jump was counted through it.
  expect(steady).toBe(true);
});

test("a string run with the button held, from the right, is drawn with each arc on its path and none of them timed", async () => {
  // The sword laid blade out to the Rex's right is lifted out its right, and the string starts from there.
  const { cuts, slams, sides, rest, fades } = await string(false, -Math.PI / 2);
  expect([sides, rest, fades]).toEqual([[RIGHT, LEFT, RIGHT], LEFT, 0]);
  for (const [k, cut] of cuts.entries()) expect([k, cut.lit > 8, cut.astray < 0.05, cut.behind < 0.04, [...cut.timed]]).toEqual([k, true, true, true, [TIMED_NOT]]);
  expect(slams).toBe(1);
});

test("at twenty frames a second a string chained in time is drawn timed, and begins no fade", async () => {
  // A frame is a tick and a half: a cut is first drawn a tick or more past the tick it began on.
  const { cuts, slams, sides, fades } = await string(true, Math.PI / 2, 20);
  expect([sides, slams, fades]).toEqual([[LEFT, RIGHT, LEFT], 1, 0]);
  expect(cuts.map((c) => [...c.timed])).toEqual([[TIMED_NOT], [TIMED_JOINED], [TIMED_PERFECT]]);
  for (const [k, cut] of cuts.entries()) expect([k, cut.lit > 3, cut.astray < 0.05]).toEqual([k, true, true]);
});

/** Runs `ticks` on `view` and gives the most the drawn sword's tip went in a frame, in metres. */
function mostStep(h: Parameters<typeof tipDrawn>[0], view: Parameters<typeof tipDrawn>[1], ticks: number): number {
  let was = tipDrawn(h, view), most = 0;
  h.run(ticks * TICK_MS, () => {
    const now = tipDrawn(h, view);
    most = Math.max(most, Math.hypot(now[0]! - was[0]!, now[1]! - was[1]!, now[2]! - was[2]!));
    was = now;
  });
  return most;
}

test("a client draws a wielder through each jump in its pose, and a sword let go where it was held", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex, sword } = lifted(h, ada, undefined, -Math.PI / 2);
  h.run(300);
  const ents = h.world.ents, e = rex.e, show = showOf(view), p = pilot(h, ada);
  expect([ents.creatureSide[e], inJaws(h, view, rex)!.left < -0.999]).toEqual([RIGHT, true]);
  // A guard raised out of a wind-up from the right: the guard comes up from the rest, far from the wound pose.
  p.buttons |= BTN_SECONDARY;
  expect(until(h, () => ada.own.act === ACT_DRAW && ada.own.actTicks >= 24, 2)).toBe(true);
  h.run(60);
  let from = tipDrawn(h, view), begun = show.fade.begun;
  p.buttons = (p.buttons & ~BTN_SECONDARY) | BTN_CROUCH;
  expect(until(h, () => ents.act[e] === ACT_HOLD, 2)).toBe(true);
  let most = mostStep(h, view, FADE_TICKS + 3), to = tipDrawn(h, view), far = Math.hypot(to[0]! - from[0]!, to[1]! - from[1]!, to[2]! - from[2]!);
  // The drawn sword came round to the guard across those ticks: no frame took more than a third of the way.
  expect([show.fade.begun, far > 3, most < far / 3, ents.creatureSide[e], inJaws(h, view, rex)!.off < 0.001]).toEqual([begun + 1, true, true, RIGHT, true]);
  p.buttons &= ~BTN_CROUCH;
  expect(until(h, () => ents.act[e] === ACT_NONE, 5)).toBe(true);
  ents.creatureCooldown[e] = 0;
  // A recoil from the middle of a cut, as a clash sends it: the recoil's clip starts on the rest, far from the cut's pose.
  const cut = h.reg.wield[rex.rec.kind]!.actions.wield!.string[0]!;
  start(h, ada, e, BTN_PRIMARY, ACT_SWING);
  expect(until(h, () => ents.actTicks[e]! >= cut.lands + 1, 2)).toBe(true);
  h.run(100);
  from = tipDrawn(h, view);
  begun = show.fade.begun;
  recover(h.world, e, RECOVER_RECOIL);
  expect(until(h, () => ada.own.act === ACT_COOL, 2)).toBe(true);
  most = mostStep(h, view, FADE_TICKS + 3);
  to = tipDrawn(h, view);
  far = Math.hypot(to[0]! - from[0]!, to[1]! - from[1]!, to[2]! - from[2]!);
  expect([show.fade.begun > begun, far > 3, most < far / 2.5]).toEqual([true, true, true]);
  expect(until(h, () => ents.act[e] === ACT_NONE, 5)).toBe(true);
  // A cut from the right asked for the wind-up in its window gives way to it on its join tick, with the sword in the
  // jaws again and out the left. The wind-up comes in from the cut's pose there, so nothing jumps and no fade begins.
  ents.creatureCooldown[e] = 0;
  ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
  h.run(300);
  start(h, ada, e, BTN_PRIMARY, ACT_SWING);
  expect(until(h, () => ada.own.act === ACT_SWING && ada.own.actTicks > cut.timing.press![0], 2)).toBe(true);
  begun = show.fade.begun;
  p.buttons |= BTN_SECONDARY;
  // The press is kept in the cut's word. That changes no pose, so no fade begins while the rider's own Rex still cuts.
  // The drawn tip's step from the last frame her own Rex cuts to the first it winds up.
  let cutFrom = -1, cutting = begun, across = -1, cutTip: number[] | null = null;
  const spun = (): boolean => {
    const o = ada.own, now = tipDrawn(h, view);
    if (o.act === ACT_SWING) [cutting, cutTip] = [show.fade.begun, now];
    else if (o.act === ACT_DRAW && cutTip && across < 0) across = Math.hypot(now[0]! - cutTip[0]!, now[1]! - cutTip[1]!, now[2]! - cutTip[2]!);
    if (ents.act[e] === ACT_SWING) cutFrom = h.world.tick - ents.actTicks[e]!;
    return ents.act[e] === ACT_DRAW;
  };
  expect(until(h, spun, 2)).toBe(true);
  p.buttons &= ~BTN_SECONDARY;
  const wound = h.world.tick - ents.actTicks[e]!;
  expect([wound - cutFrom, cutting - begun, ents.creatureSide[e], show.fade.begun - begun, across >= 0, across < 0.6]).toEqual([cut.timing.join!, 0, LEFT, 0, true, true]);
  expect(until(h, () => ents.act[e] === ACT_NONE, 5)).toBe(true);
  // The sweep that followed carried the blade to the right, and a toss takes it back.
  press(h, ada, BTN_RELOAD);
  expect(until(h, () => ents.act[e] === ACT_NONE && ada.own.act === ACT_NONE, 3)).toBe(true);
  expect(ents.creatureSide[e]).toBe(LEFT);
  // A cut to the right, and the sword let go from there: the Rex's head comes round to its own idle over the fade.
  start(h, ada, e, BTN_PRIMARY, ACT_SWING);
  expect(until(h, () => ents.act[e] === ACT_NONE, 3)).toBe(true);
  expect(ents.creatureSide[e]).toBe(RIGHT);
  h.run(300);
  // Where the grip's socket on the jaw is drawn, in the Rex's own space.
  const scene = view.app.scene!, anim = scene.characters.creature(rex.rec.kind)!, held = heldOf(anim, h.reg.wield[rex.rec.kind]!.def)!, place = new Float64Array(5), socket = new Float64Array(12);
  const snout = (): number[] => {
    wieldIn(scene.characters.drawnPlace(e, rex.rec.kind, place)!, held, 0, null, 0, socket);
    return [socket[0]!, socket[1]!, socket[2]!];
  };
  const was = snout(), pass = scene.heavyPass as HeavyPass, grip = [...pass.last.subarray(0, 3)], words = new Set<string>();
  begun = show.fade.begun;
  p.buttons |= BTN_USE;
  let last = was, step = 0, strayed = 0, fell = Infinity;
  h.run((FADE_TICKS + 12) * TICK_MS, () => {
    if (ents.hold[e] === 0) p.buttons &= ~BTN_USE;
    const now = snout(), there = seen(ada, sword);
    step = Math.max(step, Math.hypot(now[0]! - last[0]!, now[1]! - last[1]!, now[2]! - last[2]!));
    last = now;
    words.add(view.app.hud.prompt);
    // The sword's grip as drawn, while it is drawn held; then how far from there its own row first has it.
    if (pass.lifted > 0) strayed = Math.max(strayed, Math.hypot(pass.last[0]! - grip[0]!, pass.last[1]! - grip[1]!, pass.last[2]! - grip[2]!));
    else if (fell === Infinity && there) fell = Math.hypot(there.x - grip[0]!, there.y - grip[1]!, there.z - grip[2]!);
  });
  const swung = Math.hypot(last[0]! - was[0]!, last[1]! - was[1]!, last[2]! - was[2]!);
  expect([ents.hold[e], show.fade.begun > begun, swung > 1, step < swung / 2.5]).toEqual([0, true, true, true]);
  // The mount's own state says it let go a few frames before the sword's row does. Through those the sword stays where
  // it was drawn, which is where it falls from, the head does not turn to it as to one dragged, and no words offer to let it go.
  expect([strayed < 0.15, fell < 0.6, words.has("E  let go of the greatsword")]).toEqual([true, true, false]);
});

test("a watcher sees another's sword turn over in its jaws, near and as a stand-in far off", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  const at = pos(h, rex.e), ents = h.world.ents, t = h.reg.wield[rex.rec.kind]!.actions.wield!.string[0]!.timing, flight = t.regrip!;
  for (const far of [16, 100]) {
    // Bo stands to the Rex's right and looks at it.
    const bo = survivor(h, `bo${far}`, { screen: true, at: { x: at.x + far, z: at.z + 4 } }), watch = screen(h, bo);
    look(h, bo, rex.e);
    h.run(600);
    const show = showOf(watch), side = ents.creatureSide[rex.e]!;
    start(h, ada, rex.e, BTN_PRIMARY, ACT_SWING);
    const seen: { tick: number; left: number; up: number; off: number }[] = [];
    h.run((t.frames + 4) * TICK_MS, () => {
      const tick = show.swings[0]?.tick, lies = inJaws(h, watch, rex);
      if (tick !== undefined && lies) seen.push({ tick, ...lies });
    });
    // Out the side the cut began on through its blow, over the snout in the flight, and out the other side after.
    const sign = side ? -1 : 1, before = seen.filter((s) => s.tick <= flight.from), flying = seen.filter((s) => s.tick > flight.from && s.tick < flight.to), after = seen.filter((s) => s.tick >= flight.to);
    expect([far, before.length > 4, flying.length > 4, after.length > 4]).toEqual([far, true, true, true]);
    expect([far, before.every((s) => s.left * sign > 0.9999 && s.off < 0.001), after.every((s) => s.left * sign < -0.9999 && s.off < 0.001)]).toEqual([far, true, true]);
    expect([far, Math.max(...flying.map((s) => s.up)) > 0.95, Math.max(...flying.map((s) => s.off)) > 0.7 * Math.hypot(flight.lift, flight.ahead)]).toEqual([far, true, true]);
    expect(until(h, () => ents.act[rex.e] === ACT_NONE, 3)).toBe(true);
    press(h, bo, 0);
  }
});
