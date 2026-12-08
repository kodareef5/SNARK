// What a wielded greatsword's blows show, feel and sound like on a client (planning/workstreams/greatsword.md, "Second
// pass: energy"): the arc along the blade, the hit stop, the mark in the ground and the sounds' cues. The spin, the
// tiers and a watcher's view are in sword-effects.slow.test.ts.

import { expect, test } from "bun:test";
import { TIERS, forTouch } from "../../client/core/assets/tiers.ts";
import { HitStop } from "../../client/core/render/hit-stop.ts";
import type { Frame } from "../../client/core/render/pass.ts";
import { ARC_SHARE, SwordArcs, arcLook } from "../../client/core/render/sword-arcs.ts";
import { WIELD_CUES, WIELD_OWNER, WieldHearing, type WieldHeard } from "../../client/core/sound/wield.ts";
import { cutOf, swordAt } from "../../client/core/wield-cuts.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { Solved } from "../../shared/anim/skeleton.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { heldOf, heldWorld } from "../../shared/sim/heavy.ts";
import { ACT_NONE, ACT_SWING } from "../../shared/sim/weapon.ts";
import { cueKey } from "../../shared/sound/cues.ts";
import { lifted, swordPass, SWORD } from "../fixtures/greatsword.ts";
import { blowPath, offPath, showOf, start, tipDrawn } from "../fixtures/sword-effects.ts";
import { camp, creature, pos, screen } from "../kit/kit.ts";

test("a client draws a cut's arc along the blade's path, and none with arcs off", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  h.run(200);
  const scene = view.app.scene!, arcs = scene.swordArcs!, ents = h.world.ents, look = arcLook(scene.assets.tier);
  expect(arcs.count).toBe(0);
  const { cut, path } = blowPath(h, view, rex, ACT_SWING);
  start(h, ada, rex.e, BTN_PRIMARY, ACT_SWING);
  let most = 0, cards = 0, astray = 0, behind = 0, off = -1, back = -1, marked = 0;
  h.run(1900, () => {
    const tick = ents.actTicks[rex.e]!;
    // Turned off for one frame in the middle of the blow, and on again.
    if (tick === 46 && off < 0) return void ((off = arcs.count), (arcs.on = false));
    if (!arcs.on) return void ((off = arcs.count), (arcs.on = true));
    if (off >= 0 && back < 0) back = arcs.count;
    most = Math.max(most, arcs.arcs);
    cards = Math.max(cards, arcs.count);
    if (arcs.arcs === 0) marked = Math.max(marked, arcs.count);
    if (arcs.rimPoints === 0) return;
    // Every point of its rim is on the path, and while the blow lands its head is the blade's tip as drawn.
    for (let k = 0; k < arcs.rimPoints; k++) astray = Math.max(astray, offPath(path, arcs.rim, k * 3));
    const head = arcs.rim.subarray((arcs.rimPoints - 1) * 3, arcs.rimPoints * 3), blade = tipDrawn(h, view);
    if (tick <= cut.timing.hit![1]) behind = Math.max(behind, Math.hypot(head[0]! - blade[0]!, head[1]! - blade[1]!, head[2]! - blade[2]!));
  });
  expect([most, cards > 0.7 * look.cards, cards <= look.cards + look.scar]).toEqual([1, true, true]);
  expect([astray < 0.05, behind < 0.02]).toEqual([true, true]);
  expect([off, back > 0.5 * look.cards]).toEqual([0, true]);
  // The blade met the ground once: its mark is still drawn when the arc has gone and the blow is over.
  expect([showOf(view).stats.slams, marked > 0, marked <= look.scar]).toEqual([1, true, true]);
  h.run(600);
  expect([arcs.arcs, arcs.count > 0, arcs.count <= look.scar, ents.act[rex.e]]).toEqual([0, true, true, ACT_NONE]);
});

test("hit stop holds the drawn clock and never the simulation", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  const at = pos(h, rex.e), ents = h.world.ents, s = view.app.session, show = showOf(view);
  // A trike where the chop comes down.
  const trike = creature(h, "trike", { x: at.x - 0.4, z: at.z + 8.5 }, 60);
  h.run(200);
  const cut = cutOf(view.app.scene!.characters.creature(rex.rec.kind)!, h.reg.wield[rex.rec.kind]!, ACT_SWING)!;
  start(h, ada, rex.e, BTN_PRIMARY, ACT_SWING);
  const from = h.world.tick - ents.actTicks[rex.e]!, began = s.simTick - s.own.actTicks, health = trike.rec.vitals!.value[0]!;
  let most = 0, held = 0, run = 0, last = -1, backward = false, lands = -1, ended = -1, predicted = 0;
  h.run(2600, () => {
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
  // It held for the chop's four ticks, eight frames less the one the hold began in, and caught up by the blow's end.
  expect(show.stats.stops).toBe(1);
  expect([most > cut.feel.stop - 0.6, most <= cut.feel.stop + 0.01, held >= 6, backward]).toEqual([true, true, true, false]);
  expect(show.stops.lag(rex.e, s.tickClock)).toBe(0);
  // The server's blow landed in its window and the act took its own ticks, as with no hold; the client's own ran on too.
  expect([lands >= cut.timing.hit![0], lands <= cut.timing.hit![1] + 1, ended, predicted > cut.timing.hit![0] + 2]).toEqual([true, true, cut.timing.frames, true]);
  // The blow the server told of was taken as the blade's, for its burst and its sparks.
  expect(show.stats.blows).toBe(1);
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

test("a blow's sounds are cued to its ticks, and a missing sound is skipped", () => {
  // Every cue the table names is in the catalogue.
  for (const cues of Object.values(WIELD_CUES)) for (const c of cues) expect(cueKey(c.cue)).toBeGreaterThanOrEqual(0);
  const from: WieldHeard = { swings: [{ id: 5, move: "chop", start: 0, tick: 0, x: 1, y: 2, z: 3 }], moments: [] };
  const hearing = new WieldHearing(from, { chop: [{ cue: "sword/grunt", tick: 3 }, { cue: "sword/none-such", tick: 5 }, { cue: "sword/energy", tick: 6.5, rate: 0.85 }], hit: [{ cue: "sword/hit/flesh", tick: 0 }] });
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
});

test("arcs and marks never take more cards than a tier's share, however many swing", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  const scene = view.app.scene!, anim = scene.characters.creature(rex.rec.kind)!, wield = h.reg.wield[rex.rec.kind]!;
  const held = heldOf(anim, wield.def)!, blade = h.reg.heavy[SWORD]!.blade!, cut = cutOf(anim, wield, ACT_SWING)!;
  // The chop's sword at its fastest tick, on a Rex standing at the origin.
  const pose = new Pose(anim.rig.bones), solved = new Solved(anim.rig.bones), sword = new Float64Array(12);
  swordAt(anim, cut, held, 45, pose, solved, sword);
  const root = Float64Array.of(solved.pos[0]!, solved.pos[1]!, solved.pos[2]!, solved.rot[0]!, solved.rot[1]!, solved.rot[2]!, solved.rot[3]!), place = Float64Array.of(0, 0, 0, 0, 1);
  heldWorld(sword, 1, 0, 0, 0, 0, sword);
  const arcs = new SwordArcs(), cam = view.app.cam;
  for (const whole of TIERS) {
    for (const tier of [whole, forTouch(whole, true)]) {
      const look = arcLook(tier), most = Math.floor(tier.details.pool / ARC_SHARE);
      // Six marks fresh in the ground, then eight blows at once.
      for (let k = 0; k < 6; k++) arcs.scar(k * 3, 0, 5, 0, 1, 1000);
      arcs.start({ tier, cam, viewHeight: 720, now: 1100, world: { hf: h.world.hf } } as unknown as Frame);
      const marks = arcs.count, made: number[] = [];
      for (let k = 0; k < 8; k++) made.push(arcs.swing(anim, held, blade, cut, 45, sword, root, place));
      expect([tier.name, arcs.arcs, marks <= 6 * look.scar, Math.max(...made) <= look.cards, arcs.count <= most]).toEqual([tier.name, look.arcs, true, true, true]);
      expect(made.filter((n) => n > 0).length).toBe(look.arcs);
    }
  }
});
