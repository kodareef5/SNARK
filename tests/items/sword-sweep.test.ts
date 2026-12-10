// The Rex's sweep, toss and guard on a client (planning/workstreams/greatsword.md, "Second pass: sweep, toss and guard
// in play"): the sweep's arc at each height, the glint a release is timed on, the wind-up's hum, a perfect sweep's
// crescent on its thrower's screen and where it ends, a guard's blows told, and the rider's prediction over a poor link.

import { expect, test } from "bun:test";
import { askHeavy } from "../../client/core/heavy-load.ts";
import { DETAIL, DETAIL_FLOATS } from "../../client/core/render/packet.ts";
import type { Frame } from "../../client/core/render/pass.ts";
import { CUE_RING, SwordArcs } from "../../client/core/render/sword-arcs.ts";
import type { CombatEvent } from "../../client/core/session.ts";
import { HUM_RATE, WIELD_OWNER, WieldHearing, type WieldHeard, type WieldSwing } from "../../client/core/sound/wield.ts";
import { TIMED_NOT, cutOf, glintAt, glintTicks, pathOf, swordAt } from "../../client/core/wield-cuts.ts";
import { SWEEP_TURN } from "../../content/creatures/rex-sword.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { Solved } from "../../shared/anim/skeleton.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EVENT_CRESCENT, EVENT_GUARD } from "../../shared/net/protocol.ts";
import { BTN_CROUCH, BTN_RELOAD, BTN_SECONDARY, type Body as SimBody } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { heldWorld } from "../../shared/sim/heavy.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD } from "../../shared/sim/weapon.ts";
import { GUARD_BLOCKED, GUARD_BROKEN, GUARD_PARRIED, HEIGHT_HIGH, HEIGHT_LOW, HEIGHT_MIDDLE, LOWER_GUARD, POWER_FULL, POWER_HEIGHT_SHIFT, POWER_PERFECT, RECOVER_LOWER, wieldBits } from "../../shared/sim/wield.ts";
import { stepWieldAct } from "../../shared/sim/wield-late.ts";
import { cueKey } from "../../shared/sound/cues.ts";
import { lifted, swordPass } from "../fixtures/greatsword.ts";
import { swordPlay } from "../fixtures/rex-sword.ts";
import { showOf, windUp } from "../fixtures/sword-effects.ts";
import { camp, creature, pilot, screen, until } from "../kit/kit.ts";

const TICK_MS = 1000 / TICK_RATE;
const LEFT = 0, RIGHT = 1;
const DEGREES = 180 / Math.PI;

test("a client draws the sweep's arc as a level ring at each height", () => {
  const rex = swordPlay(), { anim, wield, held } = rex, blade = rex.facet.blade!;
  const arcs = new SwordArcs(), tier = { name: "high", details: { pool: 3072 } }, place = Float64Array.of(0, 0, 0, 0, 1);
  const pose = new Pose(anim.rig.bones), solved = new Solved(anim.rig.bones), sword = new Float64Array(12);
  // As the turn ends, from the rider's seat above the Rex's back and from 20 m to its right.
  const tick = SWEEP_TURN[1], eyes = { seat: { x: 0, y: 7, z: -1.5, fovY: 1 }, side: { x: -20, y: 4, z: 2, fovY: 1 } };
  const heights: number[] = [];
  for (const height of [HEIGHT_LOW, HEIGHT_MIDDLE, HEIGHT_HIGH]) {
    const cut = cutOf(anim, wield, ACT_RELOAD, wieldBits(LEFT, height << POWER_HEIGHT_SHIFT))!;
    pathOf(anim, cut, held, blade);
    swordAt(anim, cut, held, tick, pose, solved, sword);
    const root = Float64Array.of(...solved.pos.slice(0, 3), ...solved.rot.slice(0, 4));
    heldWorld(sword, 1, 0, 0, 0, 0, sword);
    for (const [name, cam] of Object.entries(eyes)) {
      arcs.start({ tier, cam, viewHeight: 900, now: 0, world: { hf: null } } as unknown as Frame);
      const cards = arcs.swing(anim, held, blade, cut, tick, TIMED_NOT, sword, root, place);
      // Its rim is the tip's way: round the Rex nearly the whole turn, and level.
      const ys: number[] = [];
      let turned = 0, last = NaN;
      for (let k = 0; k < arcs.rimPoints; k++) {
        const x = arcs.rim[k * 3]!, y = arcs.rim[k * 3 + 1]!, z = arcs.rim[k * 3 + 2]!, yaw = Math.atan2(x, z);
        if (!Number.isNaN(last)) turned += Math.atan2(Math.sin(yaw - last), Math.cos(yaw - last));
        last = yaw;
        ys.push(y);
      }
      expect([height, name, cards > 100, arcs.shine > 20, Math.abs(turned) * DEGREES > 300, Math.max(...ys) - Math.min(...ys) < 1.6, Math.min(...ys) > 0.4]).toEqual([height, name, true, true, true, true, true]);
      if (name === "side") heights.push(ys.reduce((a, b) => a + b, 0) / ys.length);
    }
  }
  // Low under middle under high, each by more than a metre.
  expect([heights[1]! - heights[0]! > 1, heights[2]! - heights[1]! > 1]).toEqual([true, true]);
});

test("a quick sweep is lighter than a wound one, and a perfect one more than either", () => {
  const rex = swordPlay(), { anim, wield, held } = rex, blade = rex.facet.blade!;
  const arcs = new SwordArcs(), tier = { name: "high", details: { pool: 3072 } }, place = Float64Array.of(0, 0, 0, 0, 1), cam = { x: -20, y: 4, z: 2, fovY: 1 };
  const pose = new Pose(anim.rig.bones), solved = new Solved(anim.rig.bones), sword = new Float64Array(12), tick = 15;
  // Let go on the wind-up's least tick, wound, and on a glint: each passes where the wound one does.
  const [quick, full, perfect] = [wieldBits(LEFT, 1), wieldBits(LEFT, 0), wieldBits(LEFT, POWER_PERFECT)].map((word) => cutOf(anim, wield, ACT_RELOAD, word)!);
  expect([quick.move, full.move, perfect.move, quick.same, perfect.same]).toEqual(["quick", "sweep", "perfect", full, full]);
  const shine = [quick, full, perfect].map((cut) => {
    swordAt(anim, cut, held, tick, pose, solved, sword);
    const root = Float64Array.of(...solved.pos.slice(0, 3), ...solved.rot.slice(0, 4));
    heldWorld(sword, 1, 0, 0, 0, 0, sword);
    arcs.start({ tier, cam, viewHeight: 900, now: 0, world: { hf: null } } as unknown as Frame);
    arcs.swing(anim, held, blade, cut, tick, TIMED_NOT, sword, root, place);
    return arcs.shine;
  });
  expect([shine[0]! < 0.8 * shine[1]!, shine[2]! > 1.2 * shine[1]!]).toEqual([true, true]);
  // A quick one whooshes light and does not grunt; a perfect one rings as it goes; each is in the catalogue.
  const names = (cut: typeof quick): string[] => cut.cues.map((c) => c.cue);
  expect([names(quick).includes("sword/whoosh/light"), names(quick).includes("sword/grunt"), names(full).includes("sword/whoosh/heavy"), names(perfect).includes("sword/perfect")]).toEqual([true, false, true, true]);
  // The wind-up glints, the toss flicks and is caught, and a guard is set, each by a cue the catalogue has.
  const toss = cutOf(anim, wield, ACT_EQUIP, wieldBits(LEFT, 0))!, wind = cutOf(anim, wield, ACT_DRAW, wieldBits(LEFT, 0))!, guard = cutOf(anim, wield, ACT_HOLD, wieldBits(LEFT, 0))!;
  expect([names(toss), names(guard), names(wind).every((c) => c === "sword/glint")]).toEqual([["sword/toss", "sword/catch"], ["sword/guard"], true]);
  for (const cut of [quick, full, perfect, toss, wind, guard]) for (const c of cut.cues) expect(cueKey(c.cue)).toBeGreaterThanOrEqual(0);
  // A guard struck again is heard by its event, not set again.
  expect(cutOf(anim, wield, ACT_HOLD, wieldBits(LEFT, GUARD_BLOCKED << POWER_HEIGHT_SHIFT))!.cues).toEqual([]);
});

test("a glint is drawn on just the ticks a release would be judged perfect", () => {
  const sweep = swordPlay().wield.actions.wield!.sweep!, actions = swordPlay().wield.actions;
  // The rules' answer for a release first seen on act tick `t`: held through the ticks before, and let go then.
  const perfectAt = (t: number): boolean => {
    const b = { act: ACT_NONE, actTicks: 0, creaturePower: 0, creatureSide: 0, creatureCooldown: 0, creaturePrimaryCooldown: 0, stamina: 1e9 } as unknown as SimBody;
    stepWieldAct(b, 0, BTN_SECONDARY, BTN_SECONDARY, actions, false);
    for (let k = 1; k < t; k++) stepWieldAct(b, 0, BTN_SECONDARY, 0, actions, false);
    stepWieldAct(b, 0, 0, 0, actions, false);
    return b.act === ACT_RELOAD && (b.creaturePower & POWER_PERFECT) !== 0;
  };
  // A release is seen on the tick after the one drawn: one drawn anywhere in tick s is judged on tick s + 1.
  for (let s = 0; s < sweep.most - 1; s++) expect([s, glintAt(sweep, s + 0.5) >= 0]).toEqual([s, perfectAt(s + 1)]);
  expect(glintTicks(sweep).length).toBeGreaterThan(1);
});

test("a release's glint is outlined, ringed and 70 pixels long at any distance", () => {
  const arcs = new SwordArcs(), tier = { name: "high", details: { pool: 3072 } }, blade = { from: 1.3, to: 6.95 };
  /** A glint `big` times a cut's on a sword lying across the view `far` metres ahead: its cards, its longest in pixels, and its dark ones. */
  const glint = (big: number, far: number) => {
    arcs.start({ tier, cam: { x: 0, y: 0, z: 0, fovY: 1 }, viewHeight: 900, now: 0, world: { hf: null } } as unknown as Frame);
    arcs.glint(Float64Array.of(0, 0, far, 0, 1, 0, 0, 1, 0, 1, 0, 0), blade, 1, 0.5, 1, big);
    const { cards, words } = arcs as unknown as { cards: Float32Array; words: Uint32Array }, metre = (far * 2 * Math.tan(0.5)) / 900;
    let longest = 0, dark = 0;
    for (let n = 0; n < arcs.count; n++) {
      const o = n * DETAIL_FLOATS;
      longest = Math.max(longest, Math.hypot(cards[o + DETAIL.across]!, cards[o + DETAIL.across + 1]!, cards[o + DETAIL.across + 2]!) / metre);
      // The arcs' dark ink, red lowest.
      if ((words[o + DETAIL.colourA]! & 0xffffff) === (3 | (8 << 8) | (34 << 16))) dark++;
    }
    return { cards: arcs.count, longest, dark };
  };
  // A cut's glint has no outline; a wind-up's, which a release is timed on, has, and keeps its size on the screen far off.
  expect(glint(1, 30).dark).toBe(0);
  for (const far of [20, 60, 120]) {
    const cue = glint(3.2, far);
    expect([far, cue.dark, cue.longest >= 69]).toEqual([far, 3 + CUE_RING, true]);
  }
});

test("a wind-up hums as long as it is held, rising, and stops as it is let go", () => {
  const swing: WieldSwing = { id: 7, move: "wind", start: 0, tick: 0, x: 1, y: 2, z: 3, cues: [], timed: 0, wind: 0 };
  const from: WieldHeard = { swings: [swing], moments: [] }, hearing = new WieldHearing(from), ear = { x: 0, y: 0, z: 0 } as Parameters<WieldHearing["update"]>[0];
  const loops: { key: number; rate: number; level: number }[] = [];
  const run = (): void => hearing.update(ear, (id) => (id === WIELD_OWNER ? 9 : -1), () => {}, (_id, _owner, key, _x, _y, _z, level, _on, _flat, _fade, rate = 1) => void loops.push({ key, rate, level }));
  for (const wind of [0, 0.5, 1, 1.5, 2]) {
    swing.wind = wind;
    run();
  }
  expect(loops.map((l) => l.key)).toEqual(Array(5).fill(cueKey("sword/wind")));
  expect(loops.every((l, k) => k === 0 || (l.rate > loops[k - 1]!.rate && l.level >= loops[k - 1]!.level))).toBe(true);
  expect([loops[0]!.rate, loops[4]!.rate]).toEqual([HUM_RATE[0], HUM_RATE[2]]);
  // Let go: the sweep that follows asks for no hum, so the loop fades.
  swing.move = "sweep";
  swing.wind = -1;
  run();
  expect(loops.length).toBe(5);
});

test("a perfect sweep's rider sees its crescent at once, ending where the server's", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  pilot(h, ada).pitch = 0;
  h.run(200);
  const show = showOf(view), arcs = view.app.scene!.swordArcs!, s = view.app.session, ents = h.world.ents;
  const sweep = h.reg.wield[rex.rec.kind]!.actions.wield!.sweep!;
  // Every frame of the hold: the tick drawn, and whether a glint was drawn then.
  const frames: [number, boolean][] = [];
  const watch = (): void => {
    const w = show.swings[0];
    if (w?.move === "wind") frames.push([w.tick, arcs.glints > 0]);
  };
  windUp(h, ada, rex.e, glintTicks(sweep)[0]! + 2, watch);
  expect(frames.filter(([, glinted]) => glinted).length).toBeGreaterThan(1);
  for (const [tick, glinted] of frames) expect([tick, glinted]).toEqual([tick, glintAt(sweep, tick) >= 0]);
  expect(ents.creaturePower[rex.e]! & POWER_PERFECT).toBe(POWER_PERFECT);
  // Her own crescent leaves as her sweep reaches its tick, before the server tells her of it: its word is noted as her session reads it.
  let frame = 0, ownAt = -1, toldAt = -1, flashed = 0, drawn = 0;
  let own: { x: number; z: number; dx: number; dz: number; reach: number } | null = null, told: CombatEvent | null = null;
  const read = s.events.push.bind(s.events);
  s.events.push = (...events: CombatEvent[]): number => {
    for (const e of events) if (e.kind === EVENT_CRESCENT && !told) [told, toldAt] = [e, frame];
    return read(...events);
  };
  h.run(1500, () => {
    frame++;
    const fl = show.flights[0];
    if (fl && !own) [own, ownAt] = [{ x: fl.x, z: fl.z, dx: fl.dx, dz: fl.dz, reach: fl.reach }, frame];
    flashed = Math.max(flashed, arcs.flashes);
    drawn = Math.max(drawn, arcs.crescents);
  });
  expect([ownAt > 0, toldAt >= ownAt, show.stats.owned, show.stats.crescents, show.stats.broke, show.flights.length]).toEqual([true, true, 1, 1, 1, 0]);
  // It flew where the server's did and ended within a stride of its end.
  const yaw = (told!.id! / 65536) * Math.PI * 2, end = { x: told!.x + Math.sin(yaw) * told!.far!, z: told!.z + Math.cos(yaw) * told!.far! };
  expect(Math.hypot(own!.x + own!.dx * own!.reach - end.x, own!.z + own!.dz * own!.reach - end.z)).toBeLessThan(0.5);
  expect([drawn, flashed > 0]).toEqual([1, true]);
});

test("a parry told flashes, holds both bodies and is heard; a block and a break too", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  const ents = h.world.ents, s = view.app.session, show = showOf(view), arcs = view.app.scene!.swordArcs!;
  const trike = creature(h, "trike", { x: ents.x[rex.e]! + 2, z: ents.z[rex.e]! + 10 }, 60);
  h.run(400);
  // The server's word of a blow on her Rex's guard, from the trike, as her session reads it.
  const told = (what: number): void => void s.events.push({ kind: EVENT_GUARD, x: ents.x[rex.e]!, y: ents.y[rex.e]! + 3, z: ents.z[rex.e]! + 5, seed: ents.handleOf(rex.e), thrower: ents.handleOf(trike.e), far: 0, id: what, item: 0 } as unknown as CombatEvent);
  told(GUARD_PARRIED);
  let flashes = 0, held = 0, struck = 0;
  h.run(4 * TICK_MS, () => {
    flashes = Math.max(flashes, arcs.flashes);
    held = Math.max(held, show.stops.lag(rex.e, s.tickClock));
    struck = Math.max(struck, show.stops.lag(trike.e, view.app.remote.tick));
  });
  expect([show.stats.parries, flashes, held > 1, struck > 1, show.moments.some((m) => m.move === "parry")]).toEqual([1, 1, true, true, true]);
  told(GUARD_BLOCKED);
  told(GUARD_BROKEN);
  h.run(100);
  expect([show.stats.guards, show.stats.parries, ["block", "broken"].every((move) => show.moments.some((m) => m.move === move))]).toEqual([3, 1, true]);
  // On foot and far off, a parry whose attacker is gone (handle 0) is nobody's of hers: her view does not shake.
  h.host.riding.dismount(h.client(ada)!);
  h.run(3000);
  const shake = view.app.scene!.fx!.blasts.shake;
  expect([ada.driving, shake.ringing(view.app.nowMs)]).toEqual([-1, false]);
  s.events.push({ kind: EVENT_GUARD, x: ents.x[rex.e]! + 60, y: ents.y[rex.e]! + 3, z: ents.z[rex.e]!, seed: ents.handleOf(trike.e), thrower: 0, far: 0, id: GUARD_PARRIED, item: 0 } as unknown as CombatEvent);
  let rang = false;
  const ringing = (): void => void (rang ||= shake.ringing(view.app.nowMs));
  h.run(100, ringing);
  expect([show.stats.parries, rang]).toEqual([2, false]);
});

/** A line with lag and jitter, as a far player's. */
const POOR = { latencyMs: 120, jitterMs: 20 };

test("over a poor link client and server agree through a sweep, a toss and a guard", async () => {
  await askHeavy();
  const { h, ada } = camp({ link: POOR });
  const ents = h.world.ents, p = pilot(h, ada);
  const { rex } = lifted(h, ada);
  const e = rex.e, sweep = h.reg.wield[rex.rec.kind]!.actions.wield!.sweep!;
  expect(until(h, () => ada.mountHold === HOLD_WIELD && ada.own.creatureSide === LEFT, 2)).toBe(true);
  p.pitch = 0;
  h.run(300);
  const word = (act: number, side: number, power: number): number => act | (wieldBits(side, power) << 3);
  const server = new Map<number, number>(), client = new Map<number, number>(), acts: number[][] = [];
  const corrected = ada.stats.corrections + ada.stats.stateCorrections;
  let last = -1;
  /** Runs until `done` or `most` ticks, with the buttons `keys` gives each tick for what the rider's own screen shows. */
  const play = (most: number, keys: () => number, done = (): boolean => false): void => {
    for (let k = 0; k < most && !done(); k++) {
      h.run(TICK_MS);
      const o = ada.own, began = h.world.tick - ents.actTicks[e]!;
      server.set(h.world.tick, word(ents.act[e]!, ents.creatureSide[e]!, ents.creaturePower[e]!));
      client.set(ada.simTick, word(o.act, o.creatureSide, o.creaturePower));
      if (ents.act[e] !== ACT_NONE && began !== last) acts.push([ents.act[e]!, ents.creaturePower[e]!, ents.creatureSide[e]!]);
      if (ents.act[e] !== ACT_NONE) last = began;
      p.buttons = keys();
    }
  };
  const rest = (): boolean => ents.act[e] === ACT_NONE && ada.own.act === ACT_NONE;
  // Held, and let go two ticks into the first glint her screen shows: a perfect sweep, which ends on the right.
  const glint = glintTicks(sweep)[0]! + 2;
  let let_go = false;
  p.buttons = BTN_SECONDARY;
  play(sweep.most + sweep.cut.ticks + 30, () => ((let_go ||= ada.own.act === ACT_DRAW && ada.own.actTicks >= glint) ? 0 : BTN_SECONDARY), () => let_go && rest());
  // A tap of reload tosses the blade back to the left.
  p.buttons = BTN_RELOAD;
  play(60, () => 0, () => rest() && acts.length > 2);
  // The guard held for twenty ticks of her screen, then let down.
  let guarded = 0;
  p.buttons = BTN_CROUCH;
  play(80, () => (guarded > 20 || (ada.own.act === ACT_HOLD && ++guarded > 20) ? 0 : BTN_CROUCH), () => guarded > 20 && rest());
  // Tick for tick the client's first guess was the server's answer, and nothing was corrected.
  const both = [...server.keys()].filter((tick) => client.has(tick));
  expect(both.length).toBeGreaterThan(server.size / 2);
  expect(both.filter((tick) => client.get(tick) !== server.get(tick))).toEqual([]);
  expect(ada.stats.corrections + ada.stats.stateCorrections).toBe(corrected);
  expect(acts).toEqual([
    [ACT_DRAW, 0, LEFT], [ACT_RELOAD, POWER_FULL | POWER_PERFECT, LEFT], [ACT_EQUIP, 0, RIGHT], [ACT_HOLD, 0, LEFT],
    [ACT_COOL, RECOVER_LOWER | (LOWER_GUARD << POWER_HEIGHT_SHIFT), LEFT],
  ]);
  expect([ents.act[e], ents.creatureSide[e], ada.own.act, ada.own.creatureSide]).toEqual([ACT_NONE, LEFT, ACT_NONE, LEFT]);
});
