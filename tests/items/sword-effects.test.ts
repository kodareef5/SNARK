// What a wielded greatsword's blows show, feel and sound like on a client (planning/workstreams/greatsword.md, "Second
// pass: energy"): the arc along the blade, the hit stop and the sounds' cues, on the first cut of the string. The spin,
// the view's settings and a watcher's view are in sword-effects.slow.test.ts. The string itself, the finisher's mark in
// the ground and a timed cut's reward are in sword-play.test.ts.

import { expect, test } from "bun:test";
import { TIERS, forTouch } from "../../client/core/assets/tiers.ts";
import { HitStop } from "../../client/core/render/hit-stop.ts";
import type { Frame } from "../../client/core/render/pass.ts";
import { ARC_SHARE, GLINT_CARDS, SwordArcs, arcLook } from "../../client/core/render/sword-arcs.ts";
import { TIMED_RATES, WIELD_CUES, WIELD_OWNER, WieldHearing, type WieldHeard } from "../../client/core/sound/wield.ts";
import { TIMED_JOINED, TIMED_PERFECT, cutOf, pathOf, swordAt } from "../../client/core/wield-cuts.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { Solved } from "../../shared/anim/skeleton.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { heldOf, heldWorld } from "../../shared/sim/heavy.ts";
import { ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { wieldBits } from "../../shared/sim/wield.ts";
import { cueKey } from "../../shared/sound/cues.ts";
import { lifted, swordPass, SWORD } from "../fixtures/greatsword.ts";
import { swordPlay } from "../fixtures/rex-sword.ts";
import { FIRST_CUT, bladeMiddle, blowPath, offPath, showOf, start, tipDrawn } from "../fixtures/sword-effects.ts";
import { camp, creature, screen } from "../kit/kit.ts";

const TICK_MS = 1000 / TICK_RATE;

test("a client draws a cut's arc along the blade's path, and none with arcs off", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  h.run(200);
  const scene = view.app.scene!, arcs = scene.swordArcs!, ents = h.world.ents, look = arcLook(scene.assets.tier);
  expect(arcs.count).toBe(0);
  // The string's first cut, from the left: the button is let go as it begins, so nothing chains from it.
  const { cut, path } = blowPath(h, view, rex, ACT_SWING), hit = cut.timing.hit!;
  start(h, ada, rex.e, BTN_PRIMARY, ACT_SWING);
  let most = 0, cards = 0, astray = 0, behind = 0, off = -1, back = -1;
  h.run((cut.timing.frames + 6) * TICK_MS, () => {
    const tick = ents.actTicks[rex.e]!;
    // Turned off for one frame in the middle of the blow, and on again.
    if (tick === hit[0] + 2 && off < 0) return void ((off = arcs.count), (arcs.on = false));
    if (!arcs.on) return void ((off = arcs.count), (arcs.on = true));
    if (off >= 0 && back < 0) back = arcs.count;
    most = Math.max(most, arcs.arcs);
    cards = Math.max(cards, arcs.count);
    if (arcs.rimPoints === 0) return;
    // Every point of its rim is on the path, and while the blow lands its head is the blade's tip as drawn.
    for (let k = 0; k < arcs.rimPoints; k++) astray = Math.max(astray, offPath(path, arcs.rim, k * 3));
    const head = arcs.rim.subarray((arcs.rimPoints - 1) * 3, arcs.rimPoints * 3), blade = tipDrawn(h, view);
    if (tick <= hit[1]) behind = Math.max(behind, Math.hypot(head[0]! - blade[0]!, head[1]! - blade[1]!, head[2]! - blade[2]!));
  });
  // One arc, and over it the glint that runs up the blade from its coil.
  expect([most, cards > 0.7 * look.cards, cards <= look.cards + GLINT_CARDS]).toEqual([1, true, true]);
  expect([astray < 0.05, behind < 0.02]).toEqual([true, true]);
  expect([off, back > 0.5 * look.cards]).toEqual([0, true]);
  // A cut through the air leaves no mark, and nothing is drawn once it has faded and the blow is over.
  expect([showOf(view).stats.slams, arcs.arcs, arcs.count, ents.act[rex.e]]).toEqual([0, 0, 0, ACT_NONE]);
});

test("hit stop holds the drawn clock and never the simulation", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  const ents = h.world.ents, s = view.app.session, show = showOf(view);
  // A trike where the first cut's blade passes in the middle of its blow.
  const { cut, baked } = blowPath(h, view, rex, ACT_SWING), under = bladeMiddle(h, rex, baked, cut.timing.hit![0] + 2);
  const trike = creature(h, "trike", { x: under.x, z: under.z }, 60);
  h.run(200);
  start(h, ada, rex.e, BTN_PRIMARY, ACT_SWING);
  const from = h.world.tick - ents.actTicks[rex.e]!, began = s.simTick - s.own.actTicks, health = trike.rec.vitals!.value[0]!;
  let most = 0, held = 0, run = 0, last = -1, backward = false, lands = -1, ended = -1, predicted = 0;
  h.run((cut.timing.frames + 6) * TICK_MS, () => {
    if (lands < 0 && trike.rec.vitals!.value[0]! < health) lands = h.world.tick - from;
    if (ended < 0 && ents.act[rex.e] === ACT_NONE) ended = h.world.tick - from;
    const drawn = show.swings[0]?.tick;
    if (drawn === undefined) return;
    const own = s.tickClock - began;
    // The client's own blow runs on while the drawn one holds.
    if (drawn === last) predicted = Math.max(predicted, s.own.actTicks);
    run = drawn === last ? run + 1 : 0;
    held = Math.max(held, run);
    if (drawn < last - 1e-6) backward = true;
    most = Math.max(most, own - drawn);
    last = drawn;
  });
  // It held for the cut's ticks, two frames a tick less the one the hold began in, and caught up by the blow's end.
  expect(show.stats.stops).toBe(1);
  expect([most > cut.feel.stop - 0.6, most <= cut.feel.stop + 0.01, held >= 2 * cut.feel.stop - 2, backward]).toEqual([true, true, true, false]);
  expect(show.stops.lag(rex.e, s.tickClock)).toBe(0);
  // The server's blow landed in its window and the act took its own ticks, as with no hold; the client's own ran on too.
  expect([lands >= cut.timing.hit![0], lands <= cut.timing.hit![1] + 1, ended, predicted > cut.timing.hit![0]]).toEqual([true, true, cut.timing.frames, true]);
  // The blow the server told of was taken as the blade's, for its burst and its sparks.
  expect(show.stats.blows).toBe(1);
});

test("hit stop holds nothing on a blow at the rider's own tribe", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  const show = showOf(view);
  // Ada's own trike, standing where the first cut's blade passes in the middle of its blow.
  const { cut, baked } = blowPath(h, view, rex, ACT_SWING), under = bladeMiddle(h, rex, baked, cut.timing.hit![0] + 2);
  const trike = creature(h, "trike", { x: under.x, z: under.z }, 60);
  h.host.taming.give(trike.rec, h.host.records.byPid.get(h.client(ada)!.pid)!, 1);
  h.host.creatures.mind.order(trike.e, 0);
  h.run(400);
  expect([trike.rec.team, trike.rec.team === rex.rec.team]).toEqual([expect.any(Number), true]);
  start(h, ada, rex.e, BTN_PRIMARY, ACT_SWING);
  h.run((cut.timing.frames + 6) * TICK_MS);
  // The blade met the trike, and the server spared it.
  const last = h.host.combat.last;
  expect([show.stats.stops, last.victim === trike.rec.pid, last.damage]).toEqual([0, true, 0]);
});

test("a held clock holds, then catches up over twice as long", () => {
  const stop = new HitStop();
  expect(stop.lag(7, 100)).toBe(0);
  stop.hold(7, 4, 100);
  expect([100, 102, 104, 108, 112, 113].map((tick) => stop.lag(7, tick))).toEqual([0, 2, 4, 2, 0, 0]);
  expect(stop.lag(8, 104)).toBe(0);
  // A second hold while it is behind is added to what it is behind by.
  stop.hold(7, 3, 200);
  stop.hold(7, 2, 202);
  expect([202, 204, 205, 206, 212, 214].map((tick) => stop.lag(7, tick))).toEqual([2, 4, 3.5, 3, 0, 0]);
});

test("a blow's sounds are cued to its ticks, a timed cut's ring higher, and a missing sound is skipped", () => {
  // Every cue a moment or a blow of the Rex's names is in the catalogue.
  for (const cues of Object.values(WIELD_CUES)) for (const c of cues) expect(cueKey(c.cue)).toBeGreaterThanOrEqual(0);
  const rex = swordPlay(), string = rex.wield.actions.wield!.string;
  for (const [act, step] of [...string.map((_, k) => [ACT_SWING, k + 1] as const), [ACT_RELOAD, 0] as const]) {
    for (const side of [0, 1]) for (const c of cutOf(rex.anim, rex.wield, act, wieldBits(side, step))!.cues) expect(cueKey(c.cue)).toBeGreaterThanOrEqual(0);
  }
  const cues = [{ cue: "sword/grunt", tick: 3 }, { cue: "sword/none-such", tick: 5 }, { cue: "sword/energy", tick: 6.5, rate: 0.85 }, { cue: "sword/glint", tick: 8, timed: TIMED_JOINED }];
  const from: WieldHeard = { swings: [{ id: 5, move: "cut", start: 0, tick: 0, x: 1, y: 2, z: 3, cues, timed: 0, wind: -1 }], moments: [] };
  const hearing = new WieldHearing(from);
  const heard: (readonly [key: number, tick: number, rate: number | undefined, owner: number])[] = [];
  const swing = from.swings[0]!, ear = { x: 0, y: 0, z: 0 } as Parameters<WieldHearing["update"]>[0];
  const run = (to: number): void => {
    for (; swing.tick <= to; swing.tick += 0.5) {
      hearing.update(ear, (id) => (id === WIELD_OWNER ? 9 : -1), (owner, key, _entity, _x, _y, _z, _lift, _level, _flat, delay = 0, rate) => void heard.push([key, swing.tick + delay * 30, rate, owner]), () => {});
    }
  };
  run(10);
  expect(heard).toEqual([[cueKey("sword/grunt"), 3, 1, 9], [cueKey("sword/energy"), 6.5, 0.85, 9]]);
  expect([hearing.asked, hearing.skipped]).toEqual([2, 1]);
  // A blow first seen in its middle is heard from there on, and a moment is heard once.
  heard.length = 0;
  Object.assign(swing, { start: 40, tick: 6 });
  from.moments.push({ move: "hit", x: 0, y: 0, z: 0 });
  run(10);
  expect(heard.map((r) => r[0])).toEqual([cueKey("sword/energy"), cueKey("sword/hit/flesh")]);
  expect(from.moments.length).toBe(0);
  // A cut chained in time plays every sound of it faster, and the ring that is its own.
  heard.length = 0;
  Object.assign(swing, { start: 80, tick: 0, timed: TIMED_JOINED });
  run(10);
  const lift = TIMED_RATES[TIMED_JOINED];
  expect(lift).toBeGreaterThan(1);
  expect(heard.map((r) => [r[0], r[2]])).toEqual([[cueKey("sword/grunt"), lift], [cueKey("sword/energy"), 0.85 * lift], [cueKey("sword/glint"), lift]]);
});

test("a cut tree's four moments ask for their cues, at the moment's level and rate", () => {
  const from: WieldHeard = { swings: [], moments: [] }, ear = { x: 0, y: 0, z: 0 } as Parameters<WieldHearing["update"]>[0];
  const heard: (readonly [key: number, level: number, rate: number | undefined, x: number, owner: number])[] = [];
  const run = (hearing: WieldHearing): void => hearing.update(ear, (id) => (id === WIELD_OWNER ? 9 : -1), (owner, key, _entity, x, _y, _z, _lift, level, _flat, _delay, rate) => void heard.push([key, level, rate, x, owner]), () => {});
  // The cut, the slide, the landing and the burn: each is asked of the sword once, where it happened.
  const hearing = new WieldHearing(from), moves = ["fell", "slide", "land", "burn"], cues = ["sword/fell/cut", "sword/fell/slide", "sword/fell/land", "sword/fell/burn"];
  for (const [k, move] of moves.entries()) from.moments.push({ move, x: 10 + k, y: 0, z: 0 });
  run(hearing);
  expect(heard).toEqual(cues.map((cue, k) => [cueKey(cue), 1, 1, 10 + k, 9]));
  expect([from.moments.length, hearing.asked, hearing.skipped]).toEqual([0, 4, 0]);
  // A slow fall lands softer and lower. A moment's level and rate are over its cue's own, as a block's are.
  heard.length = 0;
  from.moments.push({ move: "land", x: 0, y: 0, z: 0, level: 0.4, rate: 0.9 }, { move: "block", x: 0, y: 0, z: 0, level: 0.5, rate: 2 });
  run(hearing);
  const block = WIELD_CUES.block![0]!;
  expect(heard.map((r) => [r[0], r[1], r[2]])).toEqual([[cueKey("sword/fell/land"), 0.4, 0.9], [cueKey("sword/clash"), block.level! * 0.5, block.rate! * 2]]);
  // A moment whose cue the catalogue lacks is skipped and counted, and one the table lacks asks for nothing.
  heard.length = 0;
  const other = new WieldHearing(from, { fell: [{ cue: "sword/fell/none-such", tick: 0 }, { cue: "sword/fell/cut", tick: 0 }] });
  from.moments.push({ move: "fell", x: 0, y: 0, z: 0, level: 0.7 }, { move: "none-such", x: 0, y: 0, z: 0 });
  run(other);
  expect([heard.map((r) => [r[0], r[1]]), other.asked, other.skipped]).toEqual([[[cueKey("sword/fell/cut"), 0.7]], 1, 1]);
});

test("arcs and marks never take more cards than a tier's share, however many swing", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  const scene = view.app.scene!, anim = scene.characters.creature(rex.rec.kind)!, wield = h.reg.wield[rex.rec.kind]!;
  const held = heldOf(anim, wield.def)!, blade = h.reg.heavy[SWORD]!.blade!, cut = cutOf(anim, wield, ACT_SWING, FIRST_CUT)!;
  // The first cut's sword at its fastest tick, on a Rex standing at the origin.
  const pose = new Pose(anim.rig.bones), solved = new Solved(anim.rig.bones), sword = new Float64Array(12), peak = pathOf(anim, cut, held, blade).peak;
  swordAt(anim, cut, held, peak, pose, solved, sword);
  const root = Float64Array.of(solved.pos[0]!, solved.pos[1]!, solved.pos[2]!, solved.rot[0]!, solved.rot[1]!, solved.rot[2]!, solved.rot[3]!), place = Float64Array.of(0, 0, 0, 0, 1);
  heldWorld(sword, 1, 0, 0, 0, 0, sword);
  const arcs = new SwordArcs(), cam = view.app.cam;
  for (const whole of TIERS) {
    for (const tier of [whole, forTouch(whole, true)]) {
      const look = arcLook(tier), most = Math.floor(tier.details.pool / ARC_SHARE);
      // Six marks fresh in the ground, then eight blows at once, each chained as well as a cut can be, and their glints.
      for (let k = 0; k < 6; k++) arcs.scar(k * 3, 0, 5, 0, 1, 1000);
      arcs.start({ tier, cam, viewHeight: 720, now: 1100, world: { hf: h.world.hf } } as unknown as Frame);
      const marks = arcs.count, made: number[] = [];
      for (let k = 0; k < 8; k++) {
        made.push(arcs.swing(anim, held, blade, cut, peak, TIMED_PERFECT, sword, root, place));
        arcs.glint(sword, blade, 1, 0.5, 1);
      }
      expect([tier.name, arcs.arcs, marks <= 6 * look.scar, Math.max(...made) <= look.cards, arcs.count <= most]).toEqual([tier.name, look.arcs, true, true, true]);
      expect(made.filter((n) => n > 0).length).toBe(look.arcs);
    }
  }
});
