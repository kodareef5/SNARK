// Sword play's rules (shared/sim/wield-late.ts, its state in wield.ts): a blade that rests on a side, cuts that carry it across, the chain timed by
// a press in a cut's window, the sweep wound up and let go, the toss, the guard and the recoveries. The moves are the
// Rex's as a later lane will give them (tests/fixtures/sword-moves.ts); the game's Rex still chops and spins.

import { expect, test } from "bun:test";
import { REX_SWORD } from "../../content/creatures/rex-sword.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { TICK_DT, TICK_RATE } from "../../shared/coords.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { readBody, writeBody } from "../../shared/net/protocol.ts";
import { Rng } from "../../shared/rng.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_RELOAD, BTN_SECONDARY, BTN_USE, Body, MF_OUT, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { HOLD_WIELD, cancelCreatureAction, stepCreature, usesBite } from "../../shared/sim/creature-actions.ts";
import { EntityStore } from "../../shared/sim/entities.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { CUT_JOINED, GIVE_GUARD, GIVE_TOSS, GIVE_WIND, HEIGHT_HIGH, HEIGHT_LOW, HEIGHT_MIDDLE, LOWER_GUARD, POWER_FULL, POWER_GIVES, QUICK_TICKS, POWER_HEIGHT_SHIFT, POWER_PERFECT, POWER_QUEUED, POWER_SPOILED, POWER_STEP, RECOVER_LOWER, RECOVER_RECOIL, RECOVER_REEL, RECOVER_THROWN, wieldBits, wieldWord, wordHeight, wordPerfect, wordSide, wordStep } from "../../shared/sim/wield.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { lifted } from "../fixtures/greatsword.ts";
import "../../shared/sim/wield-late.ts";
import { REX_MOVES, movesRegistry } from "../fixtures/sword-moves.ts";
import { flatWorld } from "../fixtures/world.ts";
import { camp, pilot, press, until } from "../kit/kit.ts";

const SLICE = REX_SWORD.sword_slice_1, BACK = REX_SWORD.sword_slice_2, FINISH = REX_SWORD.sword_finish;
const WIND = REX_SWORD.sword_wind, SWEEP = REX_SWORD.sword_sweep, TOSS = REX_SWORD.sword_toss;
const LEFT = 0, RIGHT = 1;
/** A cut's power bit that says it began on the join tick of the cut before. */
const JOINED = CUT_JOINED << POWER_HEIGHT_SHIFT;
/** Degrees of look as the input carries them. */
const look = (degrees: number): number => Math.round((degrees / 360) * 65536);

/** A ridden Rex with the sword in its jaws, at rest with the blade out its left, stepped a tick at a time by its buttons. */
function wielder(moves = REX_MOVES) {
  const w = flatWorld(), reg = movesRegistry(moves), rex = reg.index.get("core:rex")!;
  const c = reg.wield[rex]!.actions, p = reg.tamedMove[rex]!, b = new Body();
  b.x = 64;
  b.z = 64;
  b.grounded = true;
  b.staminaMax = 400;
  b.stamina = 400 * STAMINA_UNITS;
  const input = { yaw: 0, pitch: 0, move: 0, paid: true };
  let before = 0;
  /** One tick with `buttons` down. */
  const tick = (buttons = 0): void => {
    stepCreature(w, b, 0, input.move, input.yaw, input.pitch, buttons, buttons & ~before, p, c, TICK_DT, input.paid);
    before = buttons;
  };
  /** `n` ticks with `buttons` down throughout. */
  const run = (n: number, buttons = 0): void => {
    for (let i = 0; i < n; i++) tick(buttons);
  };
  const step = (): number => b.creaturePower & POWER_STEP;
  const perfect = (): boolean => (b.creaturePower & POWER_PERFECT) !== 0;
  /** The act, the cut of the string, the side and whether it is perfect. */
  const now = (): [number, number, number, boolean] => [b.act, step(), b.creatureSide, perfect()];
  const stamina = (): number => b.stamina / STAMINA_UNITS;
  return { b, c, input, tick, run, step, perfect, now, stamina };
}

test("a wielder's cuts alternate sides and the third is the finisher", () => {
  const { b, tick, run, now } = wielder();
  expect(now()).toEqual([ACT_NONE, 0, LEFT, false]);
  // Primary held: each cut runs its whole clip, and the next starts from the side it carried the blade to.
  tick(BTN_PRIMARY);
  expect(now()).toEqual([ACT_SWING, 1, LEFT, false]);
  run(SLICE.frames - 1, BTN_PRIMARY);
  expect([...now(), b.actTicks]).toEqual([ACT_SWING, 1, LEFT, false, SLICE.frames - 1]);
  tick(BTN_PRIMARY);
  expect([...now(), b.actTicks]).toEqual([ACT_SWING, 2, RIGHT, false, 0]);
  run(BACK.frames, BTN_PRIMARY);
  expect([...now(), b.actTicks]).toEqual([ACT_SWING, 3, LEFT, false, 0]);
  // Nothing chains from the finisher: it ends at rest on the other side, and a held primary starts again from there.
  run(FINISH.frames, BTN_PRIMARY);
  expect(now()).toEqual([ACT_NONE, 0, RIGHT, false]);
  tick(BTN_PRIMARY);
  expect(now()).toEqual([ACT_SWING, 1, RIGHT, false]);
  // Let go, a cut ends at rest on the other side.
  run(SLICE.frames);
  expect(now()).toEqual([ACT_NONE, 0, LEFT, false]);
});

test("a press in the window starts the next cut at the join, and an early press spoils it", () => {
  // A press on the window's first tick and on its last both wait for the join tick.
  for (const at of [SLICE.press[0], SLICE.press[1]]) {
    const { b, tick, run, now } = wielder();
    tick(BTN_PRIMARY);
    run(at - 1);
    tick(BTN_PRIMARY);
    expect(b.creaturePower & (POWER_QUEUED | POWER_SPOILED)).toBe(POWER_QUEUED);
    run(SLICE.join - at - 1);
    expect([...now(), b.actTicks]).toEqual([ACT_SWING, 1, LEFT, false, SLICE.join - 1]);
    tick();
    expect([...now(), b.actTicks, b.creaturePower & JOINED]).toEqual([ACT_SWING, 2, RIGHT, true, 0, JOINED]);
    // The back cut's own window chains the finisher, perfect because both links were timed.
    run(BACK.press[0] - 1);
    tick(BTN_PRIMARY);
    run(BACK.join - BACK.press[0]);
    expect([...now(), b.actTicks]).toEqual([ACT_SWING, 3, LEFT, true, 0]);
    // The finisher has no window: a press in it does nothing, and it runs whole.
    run(20);
    tick(BTN_PRIMARY);
    run(FINISH.frames - 22);
    expect([...now(), b.actTicks]).toEqual([ACT_SWING, 3, LEFT, true, FINISH.frames - 1]);
    tick();
    expect(now()).toEqual([ACT_NONE, 0, RIGHT, false]);
  }
  // A press during the blow spoils the chain: one in the window after it then chains only at the clip's end.
  const early = wielder();
  early.tick(BTN_PRIMARY);
  early.run(SLICE.hit[0] - 1);
  early.tick(BTN_PRIMARY);
  expect(early.b.creaturePower & (POWER_QUEUED | POWER_SPOILED)).toBe(POWER_SPOILED);
  early.run(SLICE.press[0] - SLICE.hit[0]);
  early.tick(BTN_PRIMARY);
  early.run(SLICE.frames - SLICE.press[0] - 2);
  expect([...early.now(), early.b.actTicks]).toEqual([ACT_SWING, 1, LEFT, false, SLICE.frames - 1]);
  early.tick();
  expect([...early.now(), early.b.actTicks, early.b.creaturePower & JOINED]).toEqual([ACT_SWING, 2, RIGHT, false, 0, 0]);
  // An early press alone, let go again, chains nothing.
  const spoiled = wielder();
  spoiled.tick(BTN_PRIMARY);
  spoiled.run(3);
  spoiled.tick(BTN_PRIMARY);
  spoiled.run(SLICE.frames - 4);
  expect(spoiled.now()).toEqual([ACT_NONE, 0, RIGHT, false]);
  // A press on the join tick is late: it chains at the clip's end, and the cut it starts is not perfect.
  const late = wielder();
  late.tick(BTN_PRIMARY);
  late.run(SLICE.join - 1);
  late.tick(BTN_PRIMARY);
  expect([...late.now(), late.b.actTicks]).toEqual([ACT_SWING, 1, LEFT, false, SLICE.join]);
  late.run(SLICE.frames - SLICE.join);
  expect([...late.now(), late.b.actTicks]).toEqual([ACT_SWING, 2, RIGHT, false, 0]);
  // A finisher chained in time from a back cut that was not is not perfect. It still says it joined, for its pose.
  late.run(BACK.press[0] - 1);
  late.tick(BTN_PRIMARY);
  late.run(BACK.join - BACK.press[0]);
  expect([...late.now(), late.b.actTicks, late.b.creaturePower & JOINED]).toEqual([ACT_SWING, 3, LEFT, false, 0, JOINED]);
});

test("a cut turns to the look until its blow lands, then holds its place and facing", () => {
  const { b, input, tick, run } = wielder();
  input.move = 127;
  run(20);
  expect(Math.hypot(b.vx, b.vz)).toBeGreaterThan(1);
  input.yaw = 16384;
  tick(BTN_PRIMARY);
  let yaw = b.yaw;
  // Up to the blow it comes round to the look, and stops walking.
  for (let k = 1; k < SLICE.hit[0]; k++) {
    tick();
    expect(b.yaw).toBeGreaterThan(yaw);
    yaw = b.yaw;
  }
  // From the blow to the cut's end it does not turn, and it stands.
  input.yaw = 49152;
  tick();
  const at = [b.x, b.z];
  run(SLICE.frames - SLICE.hit[0] - 1);
  expect([b.act, b.actTicks, b.yaw, b.x, b.z]).toEqual([ACT_SWING, SLICE.frames - 1, yaw, ...at]);
  // At rest again it turns and walks as it likes.
  run(10);
  expect(b.act).toBe(ACT_NONE);
  expect(b.yaw).not.toBe(yaw);
  expect(Math.hypot(b.x - at[0]!, b.z - at[1]!)).toBeGreaterThan(0.1);
});

test("each cut takes its stamina as it starts, and a wielder too tired does not chain", () => {
  const [slice, back, finisher] = REX_MOVES.string;
  const paid = wielder();
  paid.run(SLICE.frames + 1, BTN_PRIMARY);
  expect([paid.step(), paid.stamina()]).toEqual([2, 400 - slice!.stamina - back!.stamina]);
  // With stamina for two cuts only, the string ends after the second.
  const tired = wielder();
  tired.b.stamina = (slice!.stamina + back!.stamina + finisher!.stamina - 1) * STAMINA_UNITS;
  tired.run(SLICE.frames + BACK.frames, BTN_PRIMARY);
  expect([...tired.now(), tired.stamina()]).toEqual([ACT_SWING, 2, RIGHT, false, finisher!.stamina - 1]);
  tired.tick(BTN_PRIMARY);
  expect(tired.now()).toEqual([ACT_NONE, 0, LEFT, false]);
  // A tame nobody rides pays nothing.
  const tame = wielder();
  tame.input.paid = false;
  tame.b.stamina = 0;
  tame.run(SLICE.frames + 1, BTN_PRIMARY);
  expect([tame.step(), tame.stamina()]).toEqual([2, 0]);
});

test("a recoil, a reel and a throw run whole and hold the body, and a lowered blade lets it turn", () => {
  const ticks = REX_MOVES.recover.map((r) => r.ticks);
  for (const kind of [RECOVER_LOWER, RECOVER_RECOIL, RECOVER_REEL, RECOVER_THROWN]) {
    const { b, input, run, tick, now } = wielder();
    // As the server writes a clash or a heavy blow: the act, its start and which recovery, with the side kept.
    b.creatureSide = RIGHT;
    b.act = ACT_COOL;
    b.actTicks = 0;
    b.creaturePower = kind;
    input.yaw = 16384;
    run(ticks[kind]! - 1, BTN_PRIMARY | BTN_SECONDARY | BTN_RELOAD);
    expect([b.act, b.creaturePower, b.creatureSide]).toEqual([ACT_COOL, kind, RIGHT]);
    expect(b.yaw !== 0).toBe(kind === RECOVER_LOWER);
    tick(BTN_PRIMARY);
    expect(now()).toEqual([ACT_NONE, 0, RIGHT, false]);
    // Primary is still down: the next tick cuts from the side it kept.
    tick(BTN_PRIMARY);
    expect(now()).toEqual([ACT_SWING, 1, RIGHT, false]);
  }
});

test("a tap sweeps at the least wind-up, and release on the glint is a perfect", () => {
  const sweep = REX_MOVES.sweep!, first = WIND.frames + REX_SWORD.sword_wound.glints[0];
  /** Secondary held for `held` ticks, then let go until the sweep starts: the tick it started on, and its power. */
  const released = (held: number): { at: number; power: number; f: ReturnType<typeof wielder> } => {
    const f = wielder();
    f.run(held, BTN_SECONDARY);
    let at = held - 1;
    while (f.b.act === ACT_DRAW && at < 300) {
      f.tick();
      at++;
    }
    expect(f.b.act).toBe(ACT_RELOAD);
    return { at, power: f.b.creaturePower, f };
  };
  // A tap winds to the least and cuts quick. Stamina is taken as it lets go, and the wait starts then.
  const tap = wielder();
  tap.tick(BTN_SECONDARY);
  expect([tap.b.act, tap.stamina()]).toEqual([ACT_DRAW, 400]);
  tap.run(sweep.min - 1);
  expect([tap.b.act, tap.b.actTicks]).toEqual([ACT_DRAW, sweep.min - 1]);
  tap.tick();
  expect([tap.b.act, tap.b.actTicks, tap.b.creaturePower, tap.stamina(), tap.b.creatureCooldown]).toEqual([ACT_RELOAD, 0, 1, 400 - sweep.cut.stamina, sweep.cut.cooldown!]);
  // The sweep runs whole, braced, and ends with the blade out the other side. The wait holds off the next.
  tap.input.yaw = 16384;
  tap.run(SWEEP.frames - 1, BTN_PRIMARY);
  expect([tap.b.act, tap.b.yaw, tap.b.creatureSide]).toEqual([ACT_RELOAD, 0, LEFT]);
  tap.tick();
  expect(tap.now()).toEqual([ACT_NONE, 0, RIGHT, false]);
  tap.tick(BTN_SECONDARY);
  expect(tap.b.act).toBe(ACT_NONE);
  tap.run(sweep.cut.cooldown! - SWEEP.frames - 1);
  tap.tick(BTN_SECONDARY);
  expect(tap.b.act).toBe(ACT_DRAW);
  // Let go between the least and the wound pose it is quick, and its step says on which tick of the wind-up, for its
  // pose: one step for each QUICK_TICKS past the least. Wound, it is full; on a glint, perfect.
  expect(QUICK_TICKS).toBe(2);
  for (const [held, step] of [[sweep.min + 1, 1], [sweep.min + 2, 2], [sweep.min + 3, 2], [sweep.min + 4, 3], [WIND.frames - 1, 3]] as const) {
    expect(released(held)).toMatchObject({ at: held, power: step });
  }
  expect(released(WIND.frames)).toMatchObject({ at: WIND.frames, power: POWER_FULL });
  expect(released(first - 1).power).toBe(POWER_FULL);
  for (const at of [first, first + sweep.glint - 1, first + REX_SWORD.sword_wound.glintEvery]) expect(released(at)).toMatchObject({ at, power: POWER_FULL | POWER_PERFECT });
  expect(released(first + sweep.glint).power).toBe(POWER_FULL);
  // Held to the most, it lets go by itself as a plain full sweep, though a glint falls there.
  const kept = wielder();
  kept.run(sweep.most, BTN_SECONDARY);
  expect([kept.b.act, kept.b.actTicks]).toEqual([ACT_DRAW, sweep.most - 1]);
  kept.tick(BTN_SECONDARY);
  expect([kept.b.act, kept.b.creaturePower]).toEqual([ACT_RELOAD, POWER_FULL]);
  // Primary lowers a wind-up: no sweep, no stamina, no wait, and the blade stays on its side. The lowering says the
  // blade had come round to the wound pose, for its pose.
  const lowered = wielder();
  lowered.run(20, BTN_SECONDARY);
  lowered.tick(BTN_SECONDARY | BTN_PRIMARY);
  expect([lowered.b.act, lowered.b.creaturePower]).toEqual([ACT_COOL, RECOVER_LOWER | POWER_PERFECT]);
  lowered.run(REX_MOVES.recover[RECOVER_LOWER].ticks, BTN_SECONDARY);
  expect([...lowered.now(), lowered.stamina(), lowered.b.creatureCooldown]).toEqual([ACT_NONE, 0, LEFT, false, 400, 0]);
  // It keeps the height the look gave. Lowered before half its least wind-up, the blade had not come round.
  for (const [held, pitch, power] of [[sweep.min / 2, 0, RECOVER_LOWER], [sweep.min / 2 + 1, 0, POWER_PERFECT], [WIND.frames + 5, 30, (HEIGHT_HIGH << POWER_HEIGHT_SHIFT) | POWER_PERFECT], [4, -30, HEIGHT_LOW << POWER_HEIGHT_SHIFT]] as const) {
    const early = wielder();
    early.input.pitch = look(pitch);
    early.run(held, BTN_SECONDARY);
    early.tick(BTN_SECONDARY | BTN_PRIMARY);
    expect([held, early.b.act, early.b.actTicks, early.b.creaturePower]).toEqual([held, ACT_COOL, 0, power]);
  }
  // Too tired at the release, it lowers.
  const tired = wielder();
  tired.b.stamina = (sweep.cut.stamina - 1) * STAMINA_UNITS;
  tired.run(1, BTN_SECONDARY);
  tired.run(sweep.min);
  expect([tired.b.act, tired.b.creaturePower]).toEqual([ACT_COOL, RECOVER_LOWER | POWER_PERFECT]);
});

test("a sweep latches high, middle or low from the look at release", () => {
  const { high, low } = REX_MOVES.sweep!.look;
  for (const [degrees, height] of [[high + 1, HEIGHT_HIGH], [high - 1, HEIGHT_MIDDLE], [0, HEIGHT_MIDDLE], [low + 1, HEIGHT_MIDDLE], [low - 1, HEIGHT_LOW]] as const) {
    const { b, input, run, tick } = wielder();
    // The look through the wind-up leans the body to its height and is not kept, nor is the look after.
    input.pitch = look(degrees > 0 ? -40 : 40);
    run(WIND.frames, BTN_SECONDARY);
    expect([b.act, b.creaturePower]).toEqual([ACT_DRAW, (degrees > 0 ? HEIGHT_LOW : HEIGHT_HIGH) << POWER_HEIGHT_SHIFT]);
    input.pitch = look(degrees);
    tick();
    expect([b.act, b.creaturePower]).toEqual([ACT_RELOAD, (height << POWER_HEIGHT_SHIFT) | POWER_FULL]);
    input.pitch = look(degrees > 0 ? -40 : 40);
    run(10);
    expect(wordHeight(wieldBits(b.creatureSide, b.creaturePower))).toBe(height);
  }
});

test("R tosses the blade across, and the next cut comes from there", () => {
  const { b, input, tick, run, now, stamina } = wielder();
  tick(BTN_RELOAD);
  expect([b.act, stamina()]).toEqual([ACT_EQUIP, 400 - REX_MOVES.toss!.stamina]);
  // It stands through the toss but turns, and nothing else starts.
  input.yaw = 16384;
  input.move = 127;
  run(TOSS.frames - 1, BTN_PRIMARY | BTN_SECONDARY);
  expect([b.act, b.creatureSide, b.x, b.z]).toEqual([ACT_EQUIP, LEFT, 64, 64]);
  expect(b.yaw).toBeGreaterThan(0);
  tick();
  expect(now()).toEqual([ACT_NONE, 0, RIGHT, false]);
  tick(BTN_PRIMARY);
  expect(now()).toEqual([ACT_SWING, 1, RIGHT, false]);
});

test("a guard is held six ticks at least and while its key is down, costs stamina, and lowers", () => {
  const guard = REX_MOVES.guard!, lower = REX_MOVES.recover[RECOVER_LOWER].ticks;
  const tap = wielder();
  tap.tick(BTN_CROUCH);
  expect(tap.b.act).toBe(ACT_HOLD);
  tap.run(guard.min - 1);
  expect([tap.b.act, tap.b.actTicks]).toEqual([ACT_HOLD, guard.min - 1]);
  tap.tick();
  // The lowering says it comes down from a guard, for its pose.
  expect([tap.b.act, tap.b.creaturePower, tap.b.creaturePrimaryCooldown]).toEqual([ACT_COOL, RECOVER_LOWER | (LOWER_GUARD << POWER_HEIGHT_SHIFT), guard.parry!.cooldown]);
  expect(tap.stamina()).toBeCloseTo(400 - (guard.staminaPerSecond * (guard.min - 1)) / TICK_RATE, 2);
  tap.run(lower);
  expect(tap.now()).toEqual([ACT_NONE, 0, LEFT, false]);
  // Held, it stays up to its most; the key outranks primary, and the body stands but turns.
  const held = wielder();
  held.input.yaw = 16384;
  held.input.move = 127;
  held.run(guard.most, BTN_CROUCH | BTN_PRIMARY);
  expect([held.b.act, held.b.actTicks, held.b.x, held.b.z]).toEqual([ACT_HOLD, guard.most - 1, 64, 64]);
  expect(held.b.yaw).toBeGreaterThan(0);
  held.tick(BTN_CROUCH | BTN_PRIMARY);
  expect(held.b.act).toBe(ACT_COOL);
  // It goes up only with stamina for a second of it, and comes down when that is gone.
  const spent = wielder();
  spent.b.stamina = guard.staminaPerSecond * STAMINA_UNITS - 1;
  spent.tick(BTN_CROUCH);
  expect(spent.b.act).toBe(ACT_NONE);
  spent.b.stamina = guard.staminaPerSecond * STAMINA_UNITS;
  spent.run(TICK_RATE, BTN_CROUCH);
  expect(spent.b.act).toBe(ACT_HOLD);
  spent.run(3, BTN_CROUCH);
  expect(spent.b.act).toBe(ACT_COOL);
  spent.run(lower + 5, BTN_CROUCH);
  expect(spent.b.act).toBe(ACT_NONE);
  // The guard key turns a wind-up into a guard.
  const feint = wielder();
  feint.run(5, BTN_SECONDARY);
  feint.tick(BTN_SECONDARY | BTN_CROUCH);
  expect([feint.b.act, feint.b.actTicks, feint.b.creatureCooldown]).toEqual([ACT_HOLD, 0, 0]);
});

test("from its window on a cut gives way to a toss, a guard or a wind-up on its join tick, and the string is dropped", () => {
  const moves = [[BTN_RELOAD, ACT_EQUIP, GIVE_TOSS], [BTN_CROUCH, ACT_HOLD, GIVE_GUARD], [BTN_SECONDARY, ACT_DRAW, GIVE_WIND]] as const;
  for (const [button, act, gives] of moves) {
    // Before the window the cut goes on, and nothing is kept.
    const { b, tick, run, now } = wielder();
    tick(BTN_PRIMARY);
    run(SLICE.press[0] - 2);
    tick(button);
    expect([...now(), b.creaturePower]).toEqual([ACT_SWING, 1, LEFT, false, 1]);
    tick();
    // A tap in it is kept while the sword turns over in the air: the cut goes on, its blade out the side it began on.
    tick(button);
    expect([...now(), b.actTicks, b.creaturePower]).toEqual([ACT_SWING, 1, LEFT, false, SLICE.press[0] + 1, 1 | gives]);
    // The string is dropped: a press of primary chains nothing, and leaves no mark of a press.
    tick(BTN_PRIMARY);
    run(SLICE.join - SLICE.press[0] - 3);
    expect([...now(), b.actTicks, b.creaturePower]).toEqual([ACT_SWING, 1, LEFT, false, SLICE.join - 1, 1 | gives]);
    // On the join tick the sword is in the jaws again, out the other side, and the move starts there. Its step says
    // which cut it took over from, for its pose.
    tick();
    expect([b.act, b.actTicks, b.creatureSide, b.creaturePower]).toEqual([act, 0, RIGHT, 1]);
    tick(act === ACT_HOLD ? BTN_CROUCH : 0);
    expect([b.act, b.actTicks, b.creaturePower & POWER_STEP]).toEqual([act, 1, 1]);
  }
  for (const [button, act] of moves) {
    // Past the join the sword is on its new side, and the cut gives way on the tick of the press: from no join's pose.
    const { b, tick, run } = wielder();
    tick(BTN_PRIMARY);
    run(SLICE.join);
    tick(button);
    expect([b.act, b.actTicks, b.creatureSide, b.creaturePower]).toEqual([act, 0, RIGHT, 0]);
  }
  // The back cut's join is its own. Of two moves asked for, the guard comes before the toss and the toss before the wind-up.
  expect([GIVE_WIND < GIVE_TOSS, GIVE_TOSS < GIVE_GUARD, GIVE_GUARD === POWER_GIVES, POWER_GIVES & (POWER_STEP | JOINED | POWER_PERFECT | POWER_QUEUED | POWER_SPOILED)]).toEqual([true, true, true, 0]);
  const two = wielder();
  two.run(SLICE.frames + 1, BTN_PRIMARY);
  two.run(BACK.press[0] - 1);
  two.tick(BTN_SECONDARY);
  two.tick(BTN_RELOAD);
  two.tick(BTN_SECONDARY);
  expect([...two.now(), two.b.actTicks, two.b.creaturePower & POWER_GIVES]).toEqual([ACT_SWING, 2, RIGHT, false, BACK.press[0] + 2, GIVE_TOSS]);
  // A press timed in the window, then a move asked for: the cut gives way, and its press's mark stays as it was.
  const both = wielder();
  both.tick(BTN_PRIMARY);
  both.run(SLICE.press[0] - 1);
  both.tick(BTN_PRIMARY);
  both.tick(BTN_RELOAD);
  expect(both.b.creaturePower).toBe(1 | POWER_QUEUED | GIVE_TOSS);
  both.run(SLICE.join - SLICE.press[0] - 1);
  expect([both.b.act, both.b.creatureSide, both.b.creaturePower]).toEqual([ACT_EQUIP, RIGHT, 1]);
  two.run(BACK.join - BACK.press[0] - 3);
  expect(two.b.act).toBe(ACT_SWING);
  two.tick();
  expect([two.b.act, two.b.creatureSide, two.b.creaturePower, two.stamina()]).toEqual([ACT_EQUIP, LEFT, 2, 400 - REX_MOVES.string[0]!.stamina - REX_MOVES.string[1]!.stamina - REX_MOVES.toss!.stamina]);
  // The finisher gives way to nothing, and leaving a cut does not start the string again.
  const last = wielder();
  last.run(SLICE.frames + BACK.frames + 1, BTN_PRIMARY);
  last.run(FINISH.frames - 2, BTN_PRIMARY | BTN_RELOAD | BTN_CROUCH | BTN_SECONDARY);
  expect(last.now()).toEqual([ACT_SWING, 3, LEFT, false]);
  const tired = wielder();
  tired.b.stamina = (REX_MOVES.string[0]!.stamina + REX_MOVES.toss!.stamina - 1) * STAMINA_UNITS;
  tired.tick(BTN_PRIMARY);
  tired.run(SLICE.press[0] - 1, BTN_PRIMARY);
  tired.tick(BTN_PRIMARY | BTN_RELOAD);
  tired.run(SLICE.join - SLICE.press[0] - 1, BTN_PRIMARY);
  expect(tired.now()).toEqual([ACT_SWING, 1, LEFT, false]);
  tired.tick(BTN_PRIMARY);
  expect(tired.now()).toEqual([ACT_NONE, 0, RIGHT, false]);
});

test("a wield with a string and no sweep keeps its old secondary", () => {
  const { sweep: _, ...string } = REX_MOVES;
  const { b, c, input, tick, run, now, stamina } = wielder(string);
  const spin = c.secondary!;
  expect([spin.name, c.primary!.name, usesBite(c, ACT_NONE), usesBite(c, ACT_SWING)]).toEqual(["Spin", "Slice", false, false]);
  tick(BTN_SECONDARY);
  expect([b.act, stamina(), b.creatureCooldown]).toEqual([ACT_RELOAD, 400 - spin.stamina, spin.cooldown!]);
  input.yaw = 16384;
  run(spin.ticks - 1);
  expect([b.act, b.yaw]).toEqual([ACT_RELOAD, 0]);
  // It ends on the side it began on, and the string still cuts.
  tick();
  expect(now()).toEqual([ACT_NONE, 0, LEFT, false]);
  tick(BTN_PRIMARY);
  expect(now()).toEqual([ACT_SWING, 1, LEFT, false]);
});

test("a bite its client began before it knew of the wield ends at once", () => {
  // A lift reaches the rider a round trip late. A swing guessed as a bite in between is no cut of the string.
  const { b, tick, now } = wielder();
  b.creatureSide = RIGHT;
  b.act = ACT_SWING;
  b.actTicks = 4;
  tick(BTN_PRIMARY);
  expect(now()).toEqual([ACT_NONE, 0, RIGHT, false]);
  tick(BTN_PRIMARY);
  expect(now()).toEqual([ACT_SWING, 1, RIGHT, false]);
});

test("a wielder knocked out or afloat stops its move and keeps its blade's side", () => {
  for (const act of [ACT_SWING, ACT_DRAW, ACT_HOLD] as const) {
    const { b, c, tick, run, now } = wielder();
    b.creatureSide = RIGHT;
    run(8, act === ACT_SWING ? BTN_PRIMARY : act === ACT_DRAW ? BTN_SECONDARY : BTN_CROUCH);
    expect(b.act).toBe(act);
    b.mflags = MF_OUT;
    tick(BTN_PRIMARY);
    expect([...now(), b.creatureCooldown]).toEqual([ACT_NONE, 0, RIGHT, false, 0]);
    // A rider getting off cancels the same way.
    b.mflags = 0;
    run(3, BTN_PRIMARY);
    cancelCreatureAction(b, c);
    expect([...now(), b.creatureCooldown]).toEqual([ACT_NONE, 0, RIGHT, false, 0]);
  }
});

test("a wielder's look bits carry side, step, height and perfect", () => {
  const st = new AnimState(), back = new AnimState();
  for (let side = 0; side < 2; side++) for (let step = 0; step < 4; step++) for (const height of [HEIGHT_MIDDLE, HEIGHT_HIGH, HEIGHT_LOW]) for (const perfect of [false, true]) {
    // The bits that are not sent make no difference to the word.
    const power = step | (height << POWER_HEIGHT_SHIFT) | (perfect ? POWER_PERFECT : 0) | POWER_FULL | POWER_SPOILED | POWER_QUEUED;
    st.pitch = wieldBits(side, power);
    st.setAction(ACT_SWING, HOLD_WIELD, 77);
    back.unpack(st.pack(), 0);
    const word = wieldWord(back);
    expect([wordSide(word), wordStep(word), wordHeight(word), wordPerfect(word)]).toEqual([side, step, height, perfect]);
  }
  // The store packs the word for a kind whose wield has moves while it holds its item, and the look for any other.
  const reg = movesRegistry(), rex = reg.index.get("core:rex")!, dodo = reg.index.get("core:dodo")!;
  const ents = new EntityStore({ chunksX: 1, chunksZ: 1 }, 8, 8, [], [], [], reg.wield.map((w) => !!w?.actions.wield));
  const posed = (kind: number, hold: number): AnimState => {
    const e = ents.create(kind, 8, 0, 8, 0);
    ents.hold[e] = hold;
    ents.pitch[e] = look(30);
    ents.creatureSide[e] = RIGHT;
    ents.creaturePower[e] = 2 | (HEIGHT_LOW << POWER_HEIGHT_SHIFT) | POWER_PERFECT | POWER_QUEUED;
    ents.pose(e, 100);
    back.unpack(ents.anim[e]!, ents.cue[e]!);
    return back;
  };
  const word = wieldWord(posed(rex, HOLD_WIELD));
  expect([wordSide(word), wordStep(word), wordHeight(word), wordPerfect(word)]).toEqual([RIGHT, 2, HEIGHT_LOW, true]);
  const pitch = posed(rex, 0).pitch;
  expect(pitch).toBeGreaterThan(0);
  expect(posed(dodo, HOLD_WIELD).pitch).toBe(pitch);
});

test("a seeded string of sword play replays bit for bit through owner packets", () => {
  const { b, c, tick } = wielder(), replay = new Body(), rng = new Rng(4127), writer = new BitWriter(256), reader = new BitReader();
  const w = flatWorld(), p = movesRegistry().tamedMove[movesRegistry().index.get("core:rex")!]!;
  replay.copy(b);
  const seen = new Set<number>();
  let before = 0, held = 0;
  for (let i = 0; i < 3000; i++) {
    // Buttons change every few ticks, so presses fall inside windows and holds outlast clips.
    if (rng.int(6) === 0) held = [0, BTN_PRIMARY, BTN_PRIMARY, BTN_PRIMARY, BTN_PRIMARY, BTN_SECONDARY, BTN_RELOAD, BTN_CROUCH][rng.int(8)]!;
    tick(held);
    stepCreature(w, replay, 0, 0, 0, 0, held, held & ~before, p, c, TICK_DT);
    before = held;
    expect(replay).toEqual(b);
    seen.add(b.act | (b.act === ACT_SWING ? (b.creaturePower & POWER_STEP) << 3 : 0));
    if (b.stamina < 100 * STAMINA_UNITS) b.stamina = replay.stamina = 400 * STAMINA_UNITS;
    if (i % 7 === 0) {
      writer.reset();
      writeBody(writer, b);
      reader.reset(writer.bytes());
      readBody(reader, replay);
      expect(reader.overflow).toBe(false);
      expect(replay).toEqual(b);
    }
  }
  // Every act came up, and each cut of the string.
  for (const act of [ACT_NONE, ACT_DRAW, ACT_RELOAD, ACT_EQUIP, ACT_HOLD, ACT_COOL, ACT_SWING | (1 << 3), ACT_SWING | (2 << 3), ACT_SWING | (3 << 3)]) expect(seen.has(act)).toBe(true);
});

/** Says whether a cut that started on `tick` is new: a run of the harness may step the server twice, or not at all. */
function firsts(): (tick: number) => boolean {
  let last = -1;
  return (tick) => {
    const fresh = tick !== last;
    last = tick;
    return fresh;
  };
}

/** A line with lag and jitter, as a far player's. */
const POOR = { latencyMs: 120, jitterMs: 20 };
const TICK_MS = 1000 / TICK_RATE;

test("over a poor link the rider's client and the server agree on side, step and perfect", () => {
  const { h, ada } = camp({ registry: movesRegistry(), link: POOR });
  const ents = h.world.ents, p = pilot(h, ada), st = new AnimState(), view = new RemoteSample();
  // What a lift finds in the body's side and power is not the blade's: it starts at rest on the left.
  const { rex } = lifted(h, ada, () => {
    ents.creatureSide[ada.driving] = RIGHT;
    ents.creaturePower[ada.driving] = 2 | POWER_QUEUED;
  });
  const e = rex.e;
  expect([ents.hold[e], ents.creatureSide[e], ents.creaturePower[e]]).toEqual([HOLD_WIELD, LEFT, 0]);
  // The rider's client knows of the wield a round trip after the key.
  expect(until(h, () => ada.mountHold === HOLD_WIELD && ada.own.creatureSide === LEFT, 2)).toBe(true);
  h.run(300);
  const word = (act: number, side: number, power: number): number => act | (wieldBits(side, power) << 3);
  const server = new Map<number, number>(), client = new Map<number, number>(), acts: number[][] = [], watched = new Set<number>();
  const corrected = ada.stats.corrections + ada.stats.stateCorrections, began = firsts();
  /** Runs `ticks`, with the buttons `keys` gives each tick for what the rider's own screen shows, and notes both sides. */
  const play = (ticks: number, keys: (own: Body) => number): void => {
    for (let k = 0; k < ticks; k++) {
      h.run(TICK_MS);
      const o = ada.own;
      server.set(h.world.tick, word(ents.act[e]!, ents.creatureSide[e]!, ents.creaturePower[e]!));
      client.set(ada.simTick, word(o.act, o.creatureSide, o.creaturePower));
      // The server's pose carries the word with the act, for its hit pose and for whoever watches.
      st.unpack(ents.anim[e]!, ents.cue[e]!);
      expect(wieldWord(st)).toBe(wieldBits(ents.creatureSide[e]!, ents.creaturePower[e]!));
      if (ents.act[e] !== ACT_NONE && began(h.world.tick - ents.actTicks[e]!)) acts.push([ents.act[e]!, ents.creaturePower[e]!, ents.creatureSide[e]!]);
      ada.sampleRemote(view);
      const i = view.id.subarray(0, view.count).indexOf(e);
      if (i >= 0) {
        st.unpack(view.anim[i]!, view.cue[i]!);
        watched.add(wieldWord(st));
      }
      p.buttons = keys(o);
    }
  };
  // The string: a press to start it, then one a tick or two into the window of each cut her screen shows.
  let presses = 0;
  p.buttons = BTN_PRIMARY;
  play(190, (o) => {
    const step = o.creaturePower & POWER_STEP, window = step === 1 ? SLICE.press : step === 2 ? BACK.press : null;
    const timed = o.act === ACT_SWING && window !== null && presses < step && o.actTicks > window[0] && o.actTicks < window[0] + 3;
    if (timed) presses++;
    return timed ? BTN_PRIMARY : 0;
  });
  // A toss, then a sweep let go on the first glint with the look up.
  p.buttons = BTN_RELOAD;
  play(TOSS.frames + 15, () => 0);
  const glint = WIND.frames + REX_SWORD.sword_wound.glints[0];
  let wound = false;
  p.pitch = 0.3;
  p.buttons = BTN_SECONDARY;
  play(glint + SWEEP.frames + 30, (o) => {
    if (o.act === ACT_DRAW && o.actTicks > glint) wound = true;
    return wound ? 0 : BTN_SECONDARY;
  });
  // Tick for tick the client's first guess was the server's answer, and nothing was corrected.
  const both = [...server.keys()].filter((tick) => client.has(tick));
  expect(both.length).toBeGreaterThan(200);
  expect(both.filter((tick) => client.get(tick) !== server.get(tick))).toEqual([]);
  expect(ada.stats.corrections + ada.stats.stateCorrections).toBe(corrected);
  // The server ran the string from left, right, left, the back cut and the finisher perfect; the toss from the right;
  // the wind-up and the sweep from the left, full, perfect and high. It rests on the right.
  expect(acts).toEqual([
    [ACT_SWING, 1, LEFT], [ACT_SWING, 2 | JOINED | POWER_PERFECT, RIGHT], [ACT_SWING, 3 | JOINED | POWER_PERFECT, LEFT],
    [ACT_EQUIP, 0, RIGHT], [ACT_DRAW, 0, LEFT], [ACT_RELOAD, (HEIGHT_HIGH << POWER_HEIGHT_SHIFT) | POWER_FULL | POWER_PERFECT, LEFT],
  ]);
  expect([ents.act[e], ents.creatureSide[e], ada.own.act, ada.own.creatureSide]).toEqual([ACT_NONE, RIGHT, ACT_NONE, RIGHT]);
  // The rider's copy of its mount, as any watcher's, was sent each word.
  for (const sent of [wieldBits(LEFT, 1), wieldBits(RIGHT, 2 | JOINED | POWER_PERFECT), wieldBits(LEFT, 3 | JOINED | POWER_PERFECT), wieldBits(RIGHT, 0), wieldBits(LEFT, (HEIGHT_HIGH << POWER_HEIGHT_SHIFT) | POWER_PERFECT)]) {
    expect(watched.has(sent)).toBe(true);
  }
  // Let go, the side is the Rex's own again: none.
  p.pitch = 0;
  press(h, ada, BTN_USE);
  expect([ents.hold[e], ents.creatureSide[e], ents.creaturePower[e]]).toEqual([0, 0, 0]);
  expect(until(h, () => ada.mountHold === 0 && ada.own.creatureSide === 0, 2)).toBe(true);
});

test("a sweep's wait is not ended by letting the sword go and taking it again", () => {
  const { h, ada } = camp({ registry: movesRegistry() });
  const ents = h.world.ents, { rex } = lifted(h, ada);
  press(h, ada, BTN_SECONDARY);
  expect(until(h, () => ents.act[rex.e] === ACT_RELOAD, 2)).toBe(true);
  expect(until(h, () => ents.act[rex.e] === ACT_NONE, 3)).toBe(true);
  // The sweep left the blade out the right, where the Rex's head is turned away from where its own idle has it. A
  // toss brings it back, so the sword falls under the mouth that is to take it again.
  press(h, ada, BTN_RELOAD);
  expect(until(h, () => ents.act[rex.e] === ACT_EQUIP, 2)).toBe(true);
  expect(until(h, () => ents.act[rex.e] === ACT_NONE, 3)).toBe(true);
  expect(ents.creatureSide[rex.e]).toBe(LEFT);
  const left = ents.creatureCooldown[rex.e]!;
  expect(left).toBeGreaterThan(30);
  press(h, ada, BTN_USE);
  expect([ents.hold[rex.e], ents.creatureCooldown[rex.e], ents.creaturePrimaryCooldown[rex.e]]).toEqual([0, 0, 0]);
  press(h, ada, BTN_USE);
  expect(ents.hold[rex.e]).toBe(HOLD_WIELD);
  expect(ents.creatureCooldown[rex.e]!).toBeGreaterThan(left - 40);
  expect(ents.creatureCooldown[rex.e]!).toBeLessThan(left);
  press(h, ada, BTN_SECONDARY);
  expect(ents.act[rex.e]).toBe(ACT_NONE);
});
