// Where sword play's blows land on the server (server/creature-combat.ts): the blade where wieldIn has it through a
// cut and its re-grip, each cut of the string an attack of its own, a perfect finisher's power, its lift and its
// stagger, and a tame's string. The moves are the Rex's as a later lane will give them (tests/fixtures/sword-moves.ts).

import { expect } from "bun:test";
import { REX_SWORD } from "../../content/creatures/rex-sword.ts";
import { CreatureContacts, landCut } from "../../server/creature-combat.ts";
import { poseCreatureOn } from "../../shared/anim/creature.ts";
import { AnimState, bodySeed } from "../../shared/anim/pose.ts";
import { wieldIn } from "../../shared/anim/wielded.ts";
import type { CreatureAttackDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { heldIn, heldOf, heldWorld } from "../../shared/sim/heavy.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { CUT_JOINED, POWER_FULL, POWER_HEIGHT_SHIFT, POWER_PERFECT, POWER_STEP, RECOVER_REEL } from "../../shared/sim/wield.ts";
import { lifted } from "../fixtures/greatsword.ts";
import { test } from "../fixtures/needs-art.ts";
import type { Harness } from "../fixtures/net.ts";
import { REX_MOVES, REX_SLICES, movesRegistry } from "../fixtures/sword-moves.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { camp, creature, pilot, pos, until, type Body } from "../kit/kit.ts";

const SLICE = REX_SWORD.sword_slice_1, BACK = REX_SWORD.sword_slice_2, FINISH = REX_SWORD.sword_finish, WIND = REX_SWORD.sword_wind;
const LEFT = 0, RIGHT = 1, TAU = Math.PI * 2, TICK_MS = 1000 / TICK_RATE;
const JOINED = CUT_JOINED << POWER_HEIGHT_SHIFT;
const [SLICED, BACKED, FINISHED] = REX_MOVES.string.map((c) => c.name);

/** A ridden Rex with moves and the sword in its jaws, at rest with the blade out its left. */
function wielding(moves = REX_MOVES) {
  const { h, ada } = camp({ registry: movesRegistry(moves) });
  const { rex } = lifted(h, ada), ents = h.world.ents;
  expect([ents.hold[rex.e], ents.creatureSide[rex.e], ents.act[rex.e]]).toEqual([HOLD_WIELD, LEFT, ACT_NONE]);
  return { h, ada, rex, ents, at: pos(h, rex.e) };
}

/** Says whether an act that started on `tick` is new: a run of the harness may step the server twice, or not at all. */
function firsts(): (tick: number) => boolean {
  let last = -1;
  return (tick) => {
    const fresh = tick !== last;
    last = tick;
    return fresh;
  };
}

/**
 * Plays a string of three cuts on the rider's buttons, a tick at a time, until the Rex rests again. Held, the primary
 * stays down until the finisher is under way on the rider's own screen. Timed, it is pressed once to start and once
 * in each window that screen shows. `each` runs after every tick.
 */
function string(h: Harness, ada: ClientSession, e: number, timed: boolean, each?: () => void): void {
  const p = pilot(h, ada), ents = h.world.ents;
  let presses = 0, began = false, held = true;
  p.buttons = BTN_PRIMARY;
  for (let k = 0; k < 8 * TICK_RATE && !(began && ents.act[e] === ACT_NONE && ada.own.act === ACT_NONE); k++) {
    h.run(TICK_MS);
    began ||= ents.act[e] === ACT_SWING;
    each?.();
    const o = ada.own, step = o.creaturePower & POWER_STEP, window = step === 1 ? SLICE.press : step === 2 ? BACK.press : null;
    const press = o.act === ACT_SWING && window !== null && presses < step && o.actTicks > window[0] && o.actTicks < window[0] + 3;
    if (press) presses++;
    if (o.act === ACT_SWING && step === 3) held = false;
    p.buttons = (timed ? press : held) ? BTN_PRIMARY : 0;
  }
  p.buttons = 0;
  h.run(200);
  expect([began, ents.act[e], ada.own.act]).toEqual([true, ACT_NONE, ACT_NONE]);
}

/** Each blow the server lands, as Combat is told of it: the attack, its power, whom it struck and what it took. */
interface Blow {
  attack: CreatureAttackDef;
  power: number;
  pid: number;
  zone: number;
  damage: number;
}

/** Notes every creature blow the host lands from here on. */
function blows(h: Harness): Blow[] {
  const combat = h.host.combat, land = combat.creatureContact.bind(combat), out: Blow[] = [];
  combat.creatureContact = (by, target, attack, mode, point, zone, power, ...more) => {
    const pid = h.world.ents.pid[target]!;
    land(by, target, attack, mode, point, zone, power, ...more);
    out.push({ attack, power, pid, zone, damage: combat.last.victim === pid ? combat.last.damage : 0 });
  };
  return out;
}

test("the server's blade is where wieldIn has it through each cut and its re-grip", () => {
  const { h, ada, rex, ents } = wielding(), e = rex.e, kind = ents.kind[e]!;
  const anim = h.world.anims[kind]!, wield = h.reg.wield[kind]!, held = heldOf(anim, wield.def)!, blade = h.reg.heavy[wield.item]!.blade!, moves = wield.actions.wield!;
  // A second set of contacts on the same world, which lands nothing: its swing keeps the points it found.
  const watch = new CreatureContacts({ world: h.world, records: h.host.records, harvest: null, test: () => null, hit: () => {} });
  const swings = (watch as unknown as { swings: Map<number, { was: Float64Array }> }).swings;
  const st = new AnimState(), g = new Float64Array(12), socket = new Float64Array(12);
  const seen = { hit: [0, 0, 0], air: [0, 0, 0], sides: new Set<number>(), joins: 0 };
  string(h, ada, e, true, () => {
    watch.step([e], 1);
    if (ents.act[e] !== ACT_SWING) return;
    const step = ents.creaturePower[e]! & POWER_STEP, cut = moves.string[step - 1]!, s = ents.actTicks[e]!, side = ents.creatureSide[e]!;
    const yaw = (ents.yaw[e]! / 65536) * TAU, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    // The pose the server's hits use, and the sword in it: out the body's side, in the air through the cut's flight.
    st.unpack(ents.anim[e]!, ents.cue[e]!);
    st.seed = bodySeed(e);
    poseCreatureOn(anim, st, h.world.tick, h.world, x, y, z, yaw, 1);
    wieldIn(anim.rig.solved, held, side, cut.timing.regrip ?? null, s, g);
    heldIn(anim.rig.solved, held, socket);
    const flown = Math.hypot(g[0]! - socket[0]!, g[1]! - socket[1]!, g[2]! - socket[2]!);
    heldWorld(g, 1, x, y, z, yaw, g);
    const was = swings.get(e)!.was, n = was.length / 3;
    const want = [blade.from, blade.to].flatMap((d) => [g[0]! + g[9]! * d, g[1]! + g[10]! * d, g[2]! + g[11]! * d]);
    const far = Math.max(...[...was.subarray(0, 3), ...was.subarray(n * 3 - 3)].map((v, k) => Math.abs(v - want[k]!)));
    expect([step, s, far < 1e-9]).toEqual([step, s, true]);
    // Spheres no further apart than the cut's radius.
    expect(n).toBe(Math.ceil((blade.to - blade.from) / cut.radius) + 1);
    if (s >= cut.lands && s <= cut.through) seen.hit[step - 1]!++;
    if (flown > 0.5) seen.air[step - 1]!++;
    if (s === 0) {
      seen.sides.add(side);
      // As a cut begins the blade is out the side it rests on: to the Rex's left is +X while it faces north.
      expect([step, Math.sign(g[9]!)]).toEqual([step, side === LEFT ? 1 : -1]);
      if (ents.creaturePower[e]! & JOINED) seen.joins++;
    }
  });
  // Every cut was watched through its blow and its flight, from both sides, and two of them joined in time.
  expect(seen.hit.every((n) => n >= 2)).toBe(true);
  expect(seen.air.every((n) => n >= 2)).toBe(true);
  expect([[...seen.sides].sort(), seen.joins]).toEqual([[LEFT, RIGHT], 2]);
});

/** A string at a brachiosaur that stands across the front, where all three cuts pass: its blows on it, and each cut's power as it began. */
function strung(timed: boolean): { blows: Blow[]; power: number[] } {
  const { h, ada, rex, ents, at } = wielding();
  const prey = creature(h, "brachio", { x: at.x, z: at.z + 9 }, 150), struck = blows(h), power: number[] = [], began = firsts();
  string(h, ada, rex.e, timed, () => {
    if (ents.act[rex.e] === ACT_SWING && began(h.world.tick - ents.actTicks[rex.e]!)) power.push(ents.creaturePower[rex.e]!);
  });
  return { blows: struck.filter((b) => b.pid === prey.rec.pid), power };
}

test("each cut strikes a body once with its own numbers, a perfect finisher harder", () => {
  // Held: slice, back cut, finisher, each once at its own damage, and none perfect.
  const held = strung(false);
  expect(held.power).toEqual([1, 2, 3]);
  expect(held.blows.map((b) => [b.attack.name, b.attack.damage, b.power])).toEqual([[SLICED, 110, 1], [BACKED, 120, 1], [FINISHED, 220, 1]]);
  expect(held.blows.every((b) => b.damage > 0)).toBe(true);
  // Chained in time: the finisher is perfect and lands a quarter harder. The back cut is perfect too, and says no more.
  const timed = strung(true);
  expect(timed.power).toEqual([1, 2 | JOINED | POWER_PERFECT, 3 | JOINED | POWER_PERFECT]);
  expect(timed.blows.map((b) => [b.attack.name, b.power])).toEqual([[SLICED, 1], [BACKED, 1], [FINISHED, 1.25]]);
  const [plain, perfect] = [held.blows[2]!, timed.blows[2]!];
  expect([plain.zone, perfect.damage / plain.damage > 1.24]).toEqual([perfect.zone, true]);
});

test("a finisher throws up what it strikes and reels a wielder that is not guarding", () => {
  const { h, ada, rex, ents, at } = wielding(), p = pilot(h, ada), finisher = h.reg.wield[rex.rec.kind]!.actions.wield!.string[2]!;
  const struck = blows(h);
  /** Starts a string and, as its finisher begins, puts a body where that comes down. Returns it once the Rex rests. */
  const finish = (species: string, level: number, armed: boolean): { body: Body; rise: number; reeled: number } => {
    p.buttons = BTN_PRIMARY;
    expect(until(h, () => ents.act[rex.e] === ACT_SWING && (ents.creaturePower[rex.e]! & POWER_STEP) === 3, 5)).toBe(true);
    // The finisher takes no press and runs whole: let go, so no new string follows it.
    p.buttons = 0;
    const body = creature(h, species, { x: at.x - 2, z: at.z + 9 }, level), floor = ents.y[body.e]!;
    if (armed) ents.hold[body.e] = HOLD_WIELD;
    expect(ents.actTicks[rex.e]!).toBeLessThan(FINISH.hit[0]);
    let rise = 0, reeled = 0;
    for (let k = 0; k < FINISH.frames && ents.act[rex.e] !== ACT_NONE; k++) {
      h.run(TICK_MS);
      rise = Math.max(rise, ents.y[body.e]! - floor);
      if (ents.act[body.e] === ACT_COOL && (ents.creaturePower[body.e]! & POWER_STEP) === RECOVER_REEL) reeled++;
    }
    expect(until(h, () => ents.act[rex.e] === ACT_NONE && ada.own.act === ACT_NONE, 3)).toBe(true);
    return { body, rise, reeled };
  };
  // A raptor: struck by the finisher alone, it leaves the ground. It wields nothing, so it does not reel.
  const raptor = finish("raptor", 150, false);
  expect(struck.filter((b) => b.pid === raptor.body.rec.pid).map((b) => b.attack.name)).toEqual([FINISHED]);
  expect(raptor.rise).toBeGreaterThan(0.4);
  expect(raptor.reeled).toBe(0);
  // Another Rex with a sword in its jaws, at rest: it reels while the cut ends, and keeps its feet.
  struck.length = 0;
  const rival = finish("rex", 30, true);
  expect(struck.filter((b) => b.pid === rival.body.rec.pid).map((b) => b.attack.name)).toEqual([FINISHED]);
  expect(rival.reeled).toBeGreaterThan(20);
  expect(rival.rise).toBe(0);
  // The rider's own Rex: guarding, a staggering blow does not reel it. At rest it does, and her client is told.
  const reels = (): boolean => ents.act[rex.e] === ACT_COOL && (ents.creaturePower[rex.e]! & POWER_STEP) === RECOVER_REEL;
  p.buttons = BTN_CROUCH;
  expect(until(h, () => ents.act[rex.e] === ACT_HOLD && ada.own.act === ACT_HOLD, 2)).toBe(true);
  landCut(h.world, rex.e, finisher, 1);
  h.run(100);
  expect([reels(), ents.act[rex.e]]).toEqual([false, ACT_HOLD]);
  p.buttons = 0;
  expect(until(h, () => ents.act[rex.e] === ACT_NONE && ada.own.act === ACT_NONE, 3)).toBe(true);
  const corrected = ada.stats.corrections + ada.stats.stateCorrections;
  landCut(h.world, rex.e, finisher, 1);
  expect(reels()).toBe(true);
  expect(until(h, () => ada.own.act === ACT_COOL && (ada.own.creaturePower & POWER_STEP) === RECOVER_REEL, 2)).toBe(true);
  expect(ada.stats.corrections + ada.stats.stateCorrections).toBeGreaterThan(corrected);
  // It runs whole on both, and the Rex rests on the side it was struck on.
  expect(until(h, () => ents.act[rex.e] === ACT_NONE && ada.own.act === ACT_NONE, 3)).toBe(true);
  expect(ada.own.creatureSide).toBe(ents.creatureSide[rex.e]!);
  // A wielder is not thrown: both blows left it on the ground.
  expect(ents.flags[rex.e]! & F_GROUNDED).toBe(F_GROUNDED);
});

test("a sweep let go early strikes softer, and one let go on a glint harder", () => {
  const sweep = REX_MOVES.sweep!, glint = WIND.frames + REX_SWORD.sword_wound.glints[0];
  /** A sweep with secondary held `ticks` ticks, at a brachiosaur across the front: its power on it, and its full and perfect bits. */
  const swept = (ticks: number): number[] => {
    const { h, ada, rex, ents, at } = wielding(), p = pilot(h, ada);
    const prey = creature(h, "brachio", { x: at.x, z: at.z + 9 }, 150), struck = blows(h);
    p.buttons = BTN_SECONDARY;
    h.run(ticks * TICK_MS);
    p.buttons = 0;
    expect(until(h, () => ents.act[rex.e] === ACT_RELOAD, 2)).toBe(true);
    const bits = ents.creaturePower[rex.e]! & (POWER_FULL | POWER_PERFECT);
    expect(until(h, () => ents.act[rex.e] === ACT_NONE, 3)).toBe(true);
    const landed = struck.filter((b) => b.pid === prey.rec.pid);
    // The blade strikes it once. A perfect sweep's crescent strikes it after (tests/creatures/wield-crescent.test.ts).
    expect(landed.map((b) => b.attack.name)).toEqual(bits & POWER_PERFECT ? [sweep.cut.name, "Crescent"] : [sweep.cut.name]);
    return [landed[0]!.power, bits];
  };
  // A tap, a hold past the wind-up and short of the glint, and a hold into the glint.
  expect(swept(2)).toEqual([sweep.quick, 0]);
  expect(swept(WIND.frames + 3)).toEqual([1, POWER_FULL]);
  expect(swept(glint + 2)).toEqual([sweep.perfect, POWER_FULL | POWER_PERFECT]);
});

test("a tame with moves chains its string at what is ahead, and never tosses", () => {
  const { h, ada, rex, ents, at } = wielding(), e = rex.e;
  h.host.riding.dismount(h.client(ada)!);
  expect(until(h, () => ada.driving < 0, 3)).toBe(true);
  // A brachiosaur stands ahead, and outlasts two strings.
  const prey = creature(h, "brachio", { x: at.x, z: at.z + 14 }, 150), struck = blows(h);
  h.host.creatures.mind.attack(e, prey.e);
  // Each cut it starts: its step, its side, its power's other bits and its first tick. Half ticks, so no tick is missed.
  const cuts: number[][] = [], acts = new Set<number>(), began = firsts();
  for (let k = 0; k < 60 * TICK_RATE && cuts.length < 6; k++) {
    h.run(TICK_MS / 2);
    acts.add(ents.act[e]!);
    const start = h.world.tick - ents.actTicks[e]!;
    if (ents.act[e] === ACT_SWING && began(start)) cuts.push([ents.creaturePower[e]! & POWER_STEP, ents.creatureSide[e]!, ents.creaturePower[e]! & (JOINED | POWER_PERFECT), start]);
  }
  // A whole string from the left, each cut from the side the last carried the blade to, and then another.
  expect(cuts.slice(0, 3).map(([step, side]) => [step, side])).toEqual([[1, LEFT], [2, RIGHT], [3, LEFT]]);
  expect(cuts.map(([step]) => step)).toEqual([1, 2, 3, 1, 2, 3]);
  // It holds its primary: each chained cut starts as the clip before it ends, and none is timed or perfect.
  for (const k of [0, 3]) expect([cuts[k + 1]![3]! - cuts[k]![3]!, cuts[k + 2]![3]! - cuts[k + 1]![3]!]).toEqual([SLICE.frames, BACK.frames]);
  expect(cuts.every(([, , bits]) => bits === 0)).toBe(true);
  // It never tosses and never guards. Between strings it may sweep at a target come beside it, as a tame did before.
  for (const act of [ACT_EQUIP, ACT_HOLD]) expect([act, acts.has(act)]).toEqual([act, false]);
  // Its cuts landed, each with its own numbers, and none perfect.
  const names = struck.filter((b) => b.pid === prey.rec.pid).map((b) => b.attack.name);
  expect(names.slice(0, 3)).toEqual([SLICED, BACKED, FINISHED]);
  expect(struck.every((b) => b.power <= 1)).toBe(true);
});

test("a tame whose moves have no sweep spins at what is behind it, as before", () => {
  const { h, ada, rex, ents, at } = wielding(REX_SLICES), e = rex.e, spin = h.reg.wield[rex.rec.kind]!.def.secondary;
  h.host.riding.dismount(h.client(ada)!);
  expect(until(h, () => ada.driving < 0, 3)).toBe(true);
  const prey = creature(h, "brachio", { x: at.x, z: at.z - 7 }, 150), struck = blows(h), acts = new Set<number>();
  h.host.creatures.mind.attack(e, prey.e);
  let spun = false;
  for (let k = 0; k < 10 * TICK_RATE && !(spun && ents.act[e] !== ACT_RELOAD); k++) {
    h.run(TICK_MS);
    acts.add(ents.act[e]!);
    spun ||= ents.act[e] === ACT_RELOAD;
  }
  // The wield's own second attack, with no wind-up, struck it once.
  expect([spun, acts.has(ACT_DRAW)]).toEqual([true, false]);
  expect(struck.filter((b) => b.pid === prey.rec.pid && b.attack === spin).length).toBe(1);
});
