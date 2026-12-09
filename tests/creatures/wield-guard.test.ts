// A raised guard on the server (server/wield.ts): what it stops and what it lets through, what it parries and what
// that does to the body whose blow it was, a blow kept until its rider has seen it, and what clients are told. The
// moves are the Rex's as a later lane will give them (tests/fixtures/sword-moves.ts).

import { expect } from "bun:test";
import { AnimState, CUE_STARTLE } from "../../shared/anim/pose.ts";
import { playing } from "../../shared/anim/wielded.ts";
import type { CreatureAttackDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { LinkOptions } from "../../shared/net/loopback.ts";
import { EVENT_GUARD } from "../../shared/net/protocol.ts";
import { BTN_CROUCH, BTN_PRIMARY, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { ACT_COOL, ACT_HOLD, ACT_NONE, ACT_SWING } from "../../shared/sim/weapon.ts";
import { GUARD_BLOCKED, GUARD_BROKEN, GUARD_PARRIED, LOWER_GUARD, POWER_HEIGHT_SHIFT, POWER_STEP, RECOVER_LOWER, RECOVER_REEL, RECOVER_THROWN } from "../../shared/sim/wield.ts";
import type { Source } from "../../server/combat.ts";
import { KEPT_MOST, TOLD_ONCE } from "../../server/wield.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { lifted } from "../fixtures/greatsword.ts";
import { test } from "../fixtures/needs-art.ts";
import type { Harness } from "../fixtures/net.ts";
import { REX_MOVES, movesRegistry } from "../fixtures/sword-moves.ts";
import { camp, creature, id, look, pilot, pos, press, survivor, until, type Body } from "../kit/kit.ts";

const TICK_MS = 1000 / TICK_RATE, LEFT = 0;
const GUARD = REX_MOVES.guard!, PARRY = GUARD.parry!, THROWN = REX_MOVES.recover[RECOVER_THROWN].ticks;
const [SLICED, BACKED, FINISHED] = REX_MOVES.string.map((c) => c.name);
/** A line with lag and jitter, as a far player's. */
const POOR: LinkOptions = { latencyMs: 120, jitterMs: 20 };

/** Ada, whom nothing harms, on a Rex with moves and the sword in its jaws, facing north with all its stamina. */
function guarding(link?: LinkOptions) {
  const { h, ada } = camp({ registry: movesRegistry(), ...(link ? { link } : {}) });
  h.host.survival.gods.add(h.client(ada)!.pid);
  const { rex } = lifted(h, ada), ents = h.world.ents;
  ents.stamina[rex.e] = ents.staminaMax[rex.e]! * STAMINA_UNITS;
  expect([ents.hold[rex.e], ents.creatureSide[rex.e], ents.act[rex.e]]).toEqual([HOLD_WIELD, LEFT, ACT_NONE]);
  const stamina = (): number => ents.stamina[rex.e]! / STAMINA_UNITS, health = (): number => h.host.survival.value(rex.rec, V_HEALTH);
  /** What the guard has in its power: a GUARD_, and the ticks its step kept. */
  const took = (): number[] => [(ents.creaturePower[rex.e]! >> POWER_HEIGHT_SHIFT) & 3, ents.creaturePower[rex.e]! & POWER_STEP];
  return { h, ada, rex, ents, at: pos(h, rex.e), p: pilot(h, ada), guards: h.host.guards, stamina, health, took };
}

/** That Rex, and a wild one with a sword in its own jaws `gap` metres north of it and facing it: south of it, behind it, if negative. */
function duel(o: { link?: LinkOptions; gap?: number } = {}) {
  const f = guarding(o.link), { h, ents, at } = f, gap = o.gap ?? 8.5;
  const rival = creature(h, "rex", { x: at.x, z: at.z + gap }, 30);
  ents.yaw[rival.e] = rival.rec.yaw = gap > 0 ? 32768 : 0;
  ents.hold[rival.e] = HOLD_WIELD;
  ents.pose(rival.e, h.world.tick);
  /** Sets the rival on ada's Rex and runs until a cut of its string is `s` ticks old. */
  const cuts = (s: number): void => {
    h.host.creatures.mind.attack(rival.e, f.rex.e);
    expect(until(h, () => ents.act[rival.e] === ACT_SWING && ents.actTicks[rival.e]! >= s, 10)).toBe(true);
  };
  const thrown = (e: number): boolean => ents.act[e] === ACT_COOL && (ents.creaturePower[e]! & POWER_STEP) === RECOVER_THROWN;
  return { ...f, rival, cuts, thrown };
}

/** Each blow a creature lands on a body, as Combat is told of it: what it took, the points it would have taken with no guard, and the share a guard let land. */
interface Blow {
  attack: CreatureAttackDef;
  pid: number;
  damage: number;
  full: number;
  through: number;
  tick: number;
}

/** Notes every creature blow the host lands from here on. */
function blows(h: Harness): Blow[] {
  const combat = h.host.combat, land = combat.creatureContact.bind(combat), guard = combat.guard!, out: Blow[] = [];
  let full = 0;
  combat.guard = (src, target, points, ...more) => guard(src, target, (full = points), ...more);
  combat.creatureContact = (by, target, attack, ...more) => {
    const pid = h.world.ents.pid[target]!;
    full = 0;
    land(by, target, attack, ...more);
    if (combat.last.victim === pid) out.push({ attack, pid, damage: combat.last.damage, full, through: combat.last.through, tick: h.world.tick });
  };
  return out;
}

/** The guard's events `s` was told of: each a GUARD_ in `id`, the guard's handle in `seed` and the other body's in `thrower`. */
const told = (s: { events: { kind: number }[] }) => s.events.filter((ev) => ev.kind === EVENT_GUARD) as import("../../client/core/session.ts").CombatEvent[];

test("a guard takes a blade from the front, not from behind, for stamina", () => {
  const d = duel(), { h, ada, rex, rival, ents, p, guards } = d, struck = blows(h), rider = h.client(ada)!.pid;
  // The guard goes up well before the rival cuts, and stays up through the rival's whole string.
  p.buttons = BTN_CROUCH;
  expect(until(h, () => ents.act[rex.e] === ACT_HOLD && ada.own.act === ACT_HOLD, 2)).toBe(true);
  h.run(PARRY.ticks * TICK_MS + 200);
  const health = d.health(), stamina = d.stamina(), from = h.world.tick, at = pos(h, rex.e);
  let acts = 0, finished = false;
  d.cuts(1);
  for (let k = 0; k < 8 * TICK_RATE && !(finished && ents.act[rival.e] === ACT_NONE); k++) {
    h.run(TICK_MS);
    finished ||= ents.act[rival.e] === ACT_SWING && (ents.creaturePower[rival.e]! & POWER_STEP) === 3;
    if (ents.act[rex.e] !== ACT_HOLD) acts++;
  }
  h.run(300);
  // Each cut of the string met the guard: its share landed, and the rest was stopped.
  const taken = struck.filter((b) => b.pid === rex.rec.pid);
  expect(taken.map((b) => [b.attack.name, b.through])).toEqual([[SLICED, GUARD.through], [BACKED, GUARD.through], [FINISHED, GUARD.through]]);
  expect(taken.every((b) => b.damage > 0 && Math.abs(b.damage - b.full * GUARD.through) < 0.01)).toBe(true);
  const landed = taken.reduce((sum, b) => sum + b.damage, 0);
  expect(health - d.health()).toBeWithin(landed - 2, landed + 0.01);
  // The blade went on to the rider, who sits behind the guard: the same share, and nothing whole.
  const ridden = struck.filter((b) => b.pid === rider);
  expect(ridden.length).toBeGreaterThan(0);
  expect(ridden.every((b) => b.through === GUARD.through)).toBe(true);
  expect(guards.stats).toMatchObject({ blocked: taken.length + ridden.length, parried: 0, broken: 0 });
  // Stamina for each point stopped of its own blows, and none for the rider's, beside the guard's own by the second.
  const stopped = taken.reduce((sum, b) => sum + b.full * (1 - GUARD.through), 0);
  const held = ((h.world.tick - from) * GUARD.staminaPerSecond) / TICK_RATE;
  expect(stamina - d.stamina()).toBeCloseTo(stopped * GUARD.staminaPerDamage + held, 0);
  // No blow pushed it or reeled it, the finisher's neither: it stood its ground with its guard up.
  expect(acts).toBe(0);
  expect([pos(h, rex.e), ents.act[rex.e], d.took()[0]]).toEqual([at, ACT_HOLD, GUARD_BLOCKED]);
  // The rival was not stopped by any of it.
  expect(finished).toBe(true);
  // Clients near were told of each cut once: blocked, where, and the two bodies.
  const events = told(ada);
  expect(events.map((ev) => [ev.id, ev.seed, ev.thrower])).toEqual(Array(3).fill([GUARD_BLOCKED, ents.handleOf(rex.e), ents.handleOf(rival.e)]));
  for (const ev of events) expect(ev.z - at.z).toBeWithin(0, 8.5);
  // From behind the same guard stops nothing: each blow lands whole, and the finisher reels the Rex out of its guard.
  const b = duel({ gap: -8.5 }), back = blows(b.h);
  b.p.buttons = BTN_CROUCH;
  expect(until(b.h, () => b.ents.act[b.rex.e] === ACT_HOLD, 2)).toBe(true);
  b.cuts(1);
  const reeled = (): boolean => b.ents.act[b.rex.e] === ACT_COOL && (b.ents.creaturePower[b.rex.e]! & POWER_STEP) === RECOVER_REEL;
  expect(until(b.h, reeled, 8)).toBe(true);
  expect(back.filter((s) => s.pid === b.rex.rec.pid).map((s) => [s.attack.name, s.through])).toEqual([[SLICED, 1], [BACKED, 1], [FINISHED, 1]]);
  expect(back.every((s) => s.through === 1)).toBe(true);
  expect([b.guards.stats.blocked, told(b.ada).length]).toEqual([0, 0]);
});

test("a guard has an arc, a parry's wait, and breaks when its stamina is gone", () => {
  const d = duel(), { h, ada, rex, rival, ents, p, guards } = d;
  p.buttons = BTN_CROUCH;
  expect(until(h, () => ents.act[rex.e] === ACT_HOLD && ents.actTicks[rex.e]! > PARRY.ticks, 2)).toBe(true);
  // A blow as Combat brings it to the guard: 40 points from a source `degrees` off the Rex's facing.
  const blow = (degrees: number): number => {
    const turn = (degrees * Math.PI) / 180, src = { by: rival.rec, x: d.at.x + Math.sin(turn) * 6, z: d.at.z + Math.cos(turn) * 6 } as Source;
    return guards.judge(src, rex.e, 40, d.at.x, d.at.y + 3, d.at.z + 3);
  };
  const stamina = d.stamina();
  expect([GUARD.arc - 2, 2 - GUARD.arc, GUARD.arc + 2, -GUARD.arc - 2, 180].map(blow)).toEqual([GUARD.through, GUARD.through, 1, 1, 1]);
  expect(stamina - d.stamina()).toBeCloseTo(2 * 40 * (1 - GUARD.through) * GUARD.staminaPerDamage, 5);
  // The guard began again on the tick of the last blow it stopped, and says how far up it was: all the way.
  expect([ents.actTicks[rex.e], d.took()]).toEqual([0, [GUARD_BLOCKED, POWER_STEP]]);
  // A fresh guard in its parry's ticks parries. With the parry's wait still running it only blocks.
  const fresh = (wait: number): void => {
    ents.actTicks[rex.e] = 2;
    ents.creaturePower[rex.e] = 0;
    ents.creaturePrimaryCooldown[rex.e] = wait;
  };
  fresh(5);
  expect([blow(0), d.took()]).toEqual([GUARD.through, [GUARD_BLOCKED, 2]]);
  fresh(0);
  ents.act[rival.e] = ACT_SWING;
  ents.creaturePower[rival.e] = 1;
  expect([blow(0), d.took(), d.thrown(rival.e)]).toEqual([0, [GUARD_PARRIED, 2], true]);
  // While its parry's clip plays, a second blow from its front lands nothing either, and the clip plays on.
  ents.actTicks[rex.e] = 5;
  const spent = d.stamina();
  expect([blow(0), ents.actTicks[rex.e], d.took(), d.stamina()]).toEqual([0, 5, [GUARD_PARRIED, 2], spent]);
  expect(blow(180)).toBe(1);
  // A crescent is parried as a blade is, but its thrower is far from it and is not thrown. It is kept for the
  // rider's lag as any creature's blow on a ridden guard is.
  h.run(TOLD_ONCE * TICK_MS);
  h.host.creatures.mind.stay(rival.e, h.world.tick + 10 * TICK_RATE);
  ents.act[rival.e] = ACT_SWING;
  ents.actTicks[rival.e] = 0;
  ents.creaturePower[rival.e] = 1;
  fresh(0);
  const parries = guards.stats.parried, health = d.health();
  guards.contact(rival.rec, rex.e, h.reg.wield[rex.rec.kind]!.actions.wield!.string[0]!, undefined, [d.at.x, d.at.y + 3, d.at.z + 3], 0, 1, true);
  expect([guards.stats.parried, guards.stats.kept]).toEqual([parries, 1]);
  expect(until(h, () => guards.stats.parried > parries, 1)).toBe(true);
  expect([d.health() >= health, d.thrown(rival.e), ents.act[rival.e]]).toEqual([true, false, ACT_SWING]);
  // Without the stamina for the points it would stop, the blow lands whole and the guard is thrown. Its parry waits.
  const kept = { ...guards.stats };
  ents.stamina[rex.e] = 40 * (1 - GUARD.through) * GUARD.staminaPerDamage * STAMINA_UNITS - 1;
  fresh(0);
  ents.actTicks[rex.e] = PARRY.ticks;
  expect([blow(0), d.thrown(rex.e), ents.creaturePrimaryCooldown[rex.e]]).toEqual([1, true, PARRY.cooldown]);
  // Its throw says it is a guard's own, which a parried attacker's does not.
  expect([ents.creaturePower[rex.e], ents.creaturePower[rival.e]! & ~POWER_STEP]).toEqual([RECOVER_THROWN | (LOWER_GUARD << POWER_HEIGHT_SHIFT), 0]);
  expect(guards.stats).toMatchObject({ blocked: kept.blocked, parried: kept.parried, broken: 1 });
  // Its rider's client takes the throw as a correction, and it runs whole though the key is still down.
  expect(until(h, () => ada.own.act === ACT_COOL && (ada.own.creaturePower & POWER_STEP) === RECOVER_THROWN, 2)).toBe(true);
  h.run((THROWN - 10) * TICK_MS);
  expect(d.thrown(rex.e)).toBe(true);
  // Blows of one body on one guard within a few ticks are told once: the three blocks, the parry, then the two later.
  expect(told(ada).map((ev) => ev.id)).toEqual([GUARD_BLOCKED, GUARD_PARRIED, GUARD_PARRIED, GUARD_BROKEN]);
});

test("a guard does not stop a bullet", () => {
  const f = guarding(), { h, rex, ents, p, at } = f;
  const bob = survivor(h, "bob", { gear: ["pistol"], at: { x: at.x + 5, z: at.z + 12 } });
  takeInHand(h, bob, id("pistol"));
  expect(until(h, () => bob.own.rounds > 0, 10)).toBe(true);
  p.buttons = BTN_CROUCH;
  expect(until(h, () => ents.act[rex.e] === ACT_HOLD, 2)).toBe(true);
  const hits = h.host.combat.hits, health = f.health();
  look(h, bob, rex.e);
  press(h, bob, BTN_PRIMARY);
  // From the front, inside the guard's arc, the round lands whole on the Rex.
  expect([h.host.combat.hits, h.host.combat.last.victim, h.host.combat.last.through, ents.act[rex.e]]).toEqual([hits + 1, rex.rec.pid, 1, ACT_HOLD]);
  expect(health - f.health()).toBeGreaterThan(1);
  expect(f.guards.stats).toMatchObject({ blocked: 0, parried: 0, broken: 0 });
});

test("a blow in the parry's ticks costs the parrier nothing and throws the attacker", () => {
  const d = duel(), { h, ada, rex, rival, ents, p, guards } = d, struck = blows(h), st = new AnimState();
  const anim = h.world.anims[rex.rec.kind]!, clip = (name: string) => anim.rig.clips.get(`${name}_l`)!;
  const health = d.health();
  // The guard goes up as the rival's blade comes round.
  d.cuts(7);
  p.buttons = BTN_CROUCH;
  expect(until(h, () => guards.stats.parried === 1, 2)).toBe(true);
  p.buttons = 0;
  const at = h.world.tick, stamina = d.stamina();
  // Nothing landed, and no stamina went for the blow: only the guard's own by the second.
  expect(struck.filter((b) => b.pid === rex.rec.pid).map((b) => [b.attack.name, b.through, b.damage])).toEqual([[SLICED, 0, 0]]);
  expect(d.health()).toBeGreaterThanOrEqual(health);
  expect(ents.staminaMax[rex.e]! - stamina).toBeLessThan(((PARRY.ticks + KEPT_MOST) * GUARD.staminaPerSecond) / TICK_RATE);
  // The rival is thrown in the middle of its cut. The guard says it parried, and began again on that tick.
  expect([d.thrown(rival.e), ents.actTicks[rival.e], ents.act[rex.e], ents.actTicks[rex.e], d.took()[0]]).toEqual([true, 0, ACT_HOLD, 0, GUARD_PARRIED]);
  // So the parrier is posed by its parry clip from the tick it happened, on the server and for whoever watches.
  const posed = () => {
    st.unpack(ents.anim[rex.e]!, ents.cue[rex.e]!);
    const now = playing(anim, st, h.world.tick);
    return [now.clip, now.frame];
  };
  expect(posed()).toEqual([clip("sword_parry"), 0]);
  h.run(5 * TICK_MS);
  expect(posed()).toEqual([clip("sword_parry"), h.world.tick - at]);
  // Its rider's client takes the parry as a correction.
  expect(until(h, () => ((ada.own.creaturePower >> POWER_HEIGHT_SHIFT) & 3) === GUARD_PARRIED, 1)).toBe(true);
  // The key is up, but the guard stays up through the parry's clip, then goes back to the guard and is lowered.
  expect(until(h, () => ents.act[rex.e] !== ACT_HOLD, 2)).toBe(true);
  expect([h.world.tick - at, ents.act[rex.e], ents.creaturePower[rex.e], ents.creaturePrimaryCooldown[rex.e]]).toEqual([PARRY.timing.frames, ACT_COOL, RECOVER_LOWER | (LOWER_GUARD << POWER_HEIGHT_SHIFT), PARRY.cooldown]);
  // The rival's throw runs whole, and it cuts no more in that time.
  expect(until(h, () => !d.thrown(rival.e), 3)).toBe(true);
  expect(h.world.tick - at).toBeWithin(THROWN, THROWN + 2);
  expect(struck.filter((b) => b.pid === rex.rec.pid).length).toBe(1);
  // Where the same blade went on to the rider behind the guard, nothing of it landed there either.
  expect(struck.filter((b) => b.pid === h.client(ada)!.pid).map((b) => b.through)).toEqual([0]);
  // Clients near were told: parried, where the blades met, the parrier and the body whose blow it was.
  const [ev, ...more] = told(ada);
  expect([more.length, ev!.id, ev!.seed, ev!.thrower]).toEqual([0, GUARD_PARRIED, ents.handleOf(rex.e), ents.handleOf(rival.e)]);
  expect(ev!.z - d.at.z).toBeWithin(0, 8.5);
});

test("a guard raised inside its rider's lag after the blow met still parries", () => {
  const d = duel({ link: POOR }), { h, rex, rival, ents, p, guards } = d, health = d.health();
  // Over a poor link the key reaches the server ticks after it is pressed: after the blade has met the Rex there.
  d.cuts(7);
  p.buttons = BTN_CROUCH;
  let met = -1, raised = -1;
  for (let k = 0; k < 2 * TICK_RATE && guards.stats.parried + guards.stats.blocked === 0 && d.health() >= health; k++) {
    h.run(TICK_MS);
    if (met < 0 && guards.stats.kept > 0) met = h.world.tick;
    if (raised < 0 && ents.act[rex.e] === ACT_HOLD) raised = h.world.tick - ents.actTicks[rex.e]!;
  }
  // The blow was kept for the rider's lag and judged then: by what the rider saw, the guard was up in time.
  expect(raised).toBeGreaterThan(met);
  expect(raised - met).toBeLessThanOrEqual(KEPT_MOST);
  expect(guards.stats).toMatchObject({ parried: 1, blocked: 0 });
  expect([d.health() >= health, d.thrown(rival.e)]).toEqual([true, true]);
  // A guard raised later than that is too late: the blow lands whole.
  const late = duel({ link: POOR }), before = late.health();
  late.cuts(14);
  late.p.buttons = BTN_CROUCH;
  expect(until(late.h, () => late.health() < before, 2)).toBe(true);
  expect(late.guards.stats).toMatchObject({ parried: 0, blocked: 0 });
  expect(late.guards.stats.kept).toBeGreaterThan(0);
});

test("a hand's blow on a ridden guard is kept for its rider's lag and judged by the guard as it is then", () => {
  const f = guarding(), { h, rex, ents, p, at, guards } = f;
  const bob = survivor(h, "bob", { items: { pike: 1 }, at: { x: at.x, z: at.z + 5 } });
  takeInHand(h, bob, id("pike"));
  look(h, bob, rex.e);
  const q = pilot(h, bob);
  /** Bob's thrust, with ada's guard key pressed as it is kept or not: the tick it met, the tick it landed, and the tick the guard went up. */
  const thrust = (guard: boolean): { met: number; landed: number; raised: number } => {
    const kept = guards.stats.kept, health = f.health();
    q.buttons |= BTN_PRIMARY;
    let raised = -1;
    const up = (): void => void (raised < 0 && ents.act[rex.e] === ACT_HOLD && (raised = h.world.tick - ents.actTicks[rex.e]!));
    expect(until(h, () => (up(), guards.stats.kept > kept), 3)).toBe(true);
    q.buttons &= ~BTN_PRIMARY;
    if (guard) p.buttons = BTN_CROUCH;
    const met = h.world.tick;
    // Nothing lands on the tick it meets: the Rex only heals a little.
    expect(f.health()).toBeGreaterThanOrEqual(health);
    expect(until(h, () => (up(), guards.stats.parried + guards.stats.blocked > 0 || f.health() < health - 1), 1)).toBe(true);
    return { met, landed: h.world.tick, raised };
  };
  // With no guard it lands whole, its rider's lag after it met.
  const bare = thrust(false);
  expect([bare.landed > bare.met, bare.landed - bare.met <= KEPT_MOST, guards.stats.parried]).toEqual([true, true, 0]);
  // Ada's key, pressed once the pike has met, raises the guard there after it. By what she saw it was up in time.
  h.run(1500);
  const health = f.health(), seen = thrust(true);
  expect(seen.raised).toBeGreaterThan(seen.met);
  expect([guards.stats.parried, f.health() >= health]).toEqual([1, true]);
});

test("a parried bite stops the creature that bit, as a roar does", () => {
  const f = guarding(), { h, rex, ents, p, at, guards } = f, health = f.health();
  // A wild Rex with nothing in its jaws, set on ada's.
  const wild: Body = creature(h, "rex", { x: at.x, z: at.z + 7 }, 30);
  ents.yaw[wild.e] = wild.rec.yaw = 32768;
  h.host.creatures.mind.attack(wild.e, rex.e);
  // Its jaws swing and meet the Rex before ada's guard is up. The bite is kept for her lag, and her guard, raised as it
  // was kept, is up by what she saw: it is parried.
  expect(until(h, () => guards.stats.kept > 0, 10)).toBe(true);
  p.buttons = BTN_CROUCH;
  expect(until(h, () => guards.stats.parried + guards.stats.blocked > 0 || f.health() < health, 3)).toBe(true);
  expect([guards.stats.parried, f.health() >= health]).toEqual([1, true]);
  const st = new AnimState();
  // It is stopped where it stands, startled, and hunts nothing for as long as a wielder is thrown.
  st.unpack(ents.anim[wild.e]!, ents.cue[wild.e]!);
  expect([ents.act[wild.e], st.cue, h.host.creatures.mind.targetOf(wild.e)]).toEqual([ACT_NONE, CUE_STARTLE, -1]);
  const stopped = h.world.tick;
  expect(until(h, () => h.host.creatures.mind.targetOf(wild.e) >= 0 || ents.act[wild.e] !== ACT_NONE, 5)).toBe(true);
  expect(h.world.tick - stopped).toBeGreaterThanOrEqual(THROWN - 1);
});
