// The sweep on the server: the crescent a perfect one throws (server/creature-combat.ts, flown by
// shared/sim/wield-late.ts), what clients are told of it, and when a tame sweeps (server/creatures.ts). The moves are
// the Rex's as a later lane will give them (tests/fixtures/sword-moves.ts).

import { expect } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { CRESCENT_TICK, REX_SWORD } from "../../content/creatures/rex-sword.ts";
import type { CreatureAttackDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EVENT_CRESCENT } from "../../shared/net/protocol.ts";
import { BTN_SECONDARY, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { HEIGHT_HIGH, HEIGHT_LOW, POWER_FULL, POWER_HEIGHT_SHIFT, POWER_PERFECT } from "../../shared/sim/wield.ts";
import { crescentAcross, crescentEnd, crescentFlown, crescentPoints, crescentReach } from "../../shared/sim/wield-late.ts";
import { HIT_NONE, HIT_TERRAIN } from "../../shared/world/ray.ts";
import { lifted } from "../fixtures/greatsword.ts";
import { test } from "../fixtures/needs-art.ts";
import type { Harness } from "../fixtures/net.ts";
import { REX_MOVES, movesRegistry } from "../fixtures/sword-moves.ts";
import { flatWorld } from "../fixtures/world.ts";
import { camp, creature, pilot, pos, until, type Body } from "../kit/kit.ts";

const WIND = REX_SWORD.sword_wind, TICK_MS = 1000 / TICK_RATE;
const SWEEP = REX_MOVES.sweep!, CRESCENT = SWEEP.crescent!;
/** Ticks of the wind-up to its first glint, and the name the crescent's blow goes by. */
const GLINT = WIND.frames + REX_SWORD.sword_wound.glints[0], FLOWN = "Crescent";

/** A ridden Rex with moves and the sword in its jaws, at rest with the blade out its left, facing north. */
function wielding() {
  const { h, ada } = camp({ registry: movesRegistry() });
  const { rex } = lifted(h, ada), ents = h.world.ents;
  expect([ents.hold[rex.e], ents.act[rex.e]]).toEqual([HOLD_WIELD, ACT_NONE]);
  return { h, ada, rex, ents, at: pos(h, rex.e) };
}

/** The look that winds a sweep up low, in radians: a low sweep's blade passes at the height of a standing dummy. */
const LOOK_LOW = -0.5;

/** Ends the Rex's wait after a sweep and gives it its stamina back, so the next can follow at once. */
function rested(h: Harness, e: number): void {
  const ents = h.world.ents;
  ents.creatureCooldown[e] = 0;
  ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
  h.run(300);
}

/** Each blow a creature lands on a body, and each on a built piece, as Combat is told of them. */
interface Blow {
  attack: CreatureAttackDef;
  pid: number;
  damage: number;
  tick: number;
}

/** Notes every creature blow the host lands from here on: on bodies, and on what is built. */
function blows(h: Harness): { bodies: Blow[]; built: { attack: CreatureAttackDef; ref: number }[] } {
  const combat = h.host.combat, land = combat.creatureContact.bind(combat), strike = combat.creatureStructure.bind(combat);
  const out: ReturnType<typeof blows> = { bodies: [], built: [] };
  combat.creatureContact = (by, target, attack, ...more) => {
    const pid = h.world.ents.pid[target]!;
    land(by, target, attack, ...more);
    out.bodies.push({ attack, pid, damage: combat.last.victim === pid ? combat.last.damage : 0, tick: h.world.tick });
  };
  combat.creatureStructure = (by, ref, attack, ...more) => {
    strike(by, ref, attack, ...more);
    out.built.push({ attack, ref });
  };
  return out;
}

/** Winds a sweep up with secondary held `ticks` ticks, lets it go, and runs until the Rex rests. Its full and perfect bits. */
function sweep(h: Harness, ada: ClientSession, e: number, ticks: number): number {
  const p = pilot(h, ada), ents = h.world.ents;
  p.buttons = BTN_SECONDARY;
  h.run(ticks * TICK_MS);
  p.buttons = 0;
  expect(until(h, () => ents.act[e] === ACT_RELOAD, 2)).toBe(true);
  const bits = ents.creaturePower[e]! & (POWER_FULL | POWER_PERFECT);
  expect(until(h, () => ents.act[e] === ACT_NONE, 3)).toBe(true);
  h.run(200);
  return bits;
}

/** The crescents `s` was told of. */
const told = (s: ClientSession) => s.events.filter((ev) => ev.kind === EVENT_CRESCENT);

test("a perfect sweep throws a crescent that strikes each body in its way once, and a full or quick sweep throws none", () => {
  const { h, ada, rex, ents, at } = wielding(), struck = blows(h);
  // Dummies past the blade's reach: one ahead, one behind that, one off to the side of its way, and one beyond its reach.
  const [near, far, aside, beyond] = [[-1, 14], [-1, 20], [8, 14], [-1, 30]].map(([x, z]) => creature(h, "dummy", { x: at.x + x!, z: at.z + z! })) as [Body, Body, Body, Body];
  pilot(h, ada).pitch = LOOK_LOW;
  const flown = (b: Body): Blow[] => struck.bodies.filter((s) => s.pid === b.rec.pid && s.attack.name === FLOWN);
  // A tap and a full sweep let go short of the glint: no crescent, no word of one, and nothing so far away is struck.
  expect(sweep(h, ada, rex.e, 2)).toBe(0);
  rested(h, rex.e);
  expect(sweep(h, ada, rex.e, WIND.frames + 3)).toBe(POWER_FULL);
  expect([struck.bodies.filter((s) => s.attack.name === FLOWN).length, told(ada).length]).toEqual([0, 0]);
  // Let go on the glint: the crescent leaves on its tick of the sweep.
  rested(h, rex.e);
  const p = pilot(h, ada);
  p.buttons = BTN_SECONDARY;
  h.run((GLINT + 2) * TICK_MS);
  p.buttons = 0;
  expect(until(h, () => ents.act[rex.e] === ACT_RELOAD, 2)).toBe(true);
  const began = h.world.tick - ents.actTicks[rex.e]!;
  expect(ents.creaturePower[rex.e]! & (POWER_FULL | POWER_PERFECT)).toBe(POWER_FULL | POWER_PERFECT);
  expect(until(h, () => ents.act[rex.e] === ACT_NONE, 3)).toBe(true);
  h.run(200);
  // It struck the one ahead, passed through it and struck the one behind: each once, with its own numbers.
  expect([near, far, aside, beyond].map((b) => flown(b).length)).toEqual([1, 1, 0, 0]);
  for (const b of [...flown(near), ...flown(far)]) {
    expect([b.attack.damage, b.attack.type, b.attack.knockback]).toEqual([CRESCENT.damage, CRESCENT.type, CRESCENT.knockback!]);
    expect(b.damage).toBeGreaterThan(0);
  }
  // It flies: the further body is struck ticks later, and both after it left.
  expect(flown(near)[0]!.tick).toBeGreaterThan(began + CRESCENT.at);
  expect(flown(far)[0]!.tick).toBeGreaterThan(flown(near)[0]!.tick + 2);
  expect(flown(far)[0]!.tick).toBeLessThanOrEqual(began + CRESCENT.at + Math.ceil((CRESCENT.reach / CRESCENT.speed) * TICK_RATE));
  // The rider was told once, as any client near is: the tick it left, the blade's middle, the Rex's facing, the reach
  // and the thrower.
  const [ev, ...more] = told(ada);
  expect(more.length).toBe(0);
  expect([ev!.seed, ev!.vx, ev!.far, ev!.thrower, ev!.item]).toEqual([began + CRESCENT_TICK, ents.yaw[rex.e]!, CRESCENT.reach, ents.handleOf(rex.e), rex.rec.kind]);
  // The blade then points ahead: its middle is some metres before the Rex, at the height of a low sweep.
  expect(Math.abs(ev!.x - at.x)).toBeLessThan(3);
  expect(ev!.y - at.y).toBeWithin(0.8, 2.2);
  expect(ev!.z - at.z).toBeWithin(6, 10);
  // From that alone a client flies the same crescent in its own world: the same reach, and where it is each tick.
  expect(crescentReach(ada.world!, CRESCENT, ev!.x, ev!.y, ev!.z, ev!.vx)).toBe(ev!.far);
  expect([0, 1, 6, 15, 40].map((ticks) => crescentFlown(CRESCENT, ev!.far, ticks))).toEqual([0, 1, 6, 15, 15]);
  // Its points lie across its width, no further apart than their radius, the outer two a radius in from its ends.
  const n = crescentPoints(CRESCENT), across = Array.from({ length: n }, (_, k) => crescentAcross(CRESCENT, k, n));
  expect([across[0], across[n - 1]]).toEqual([CRESCENT.width / 2 - CRESCENT.radius, CRESCENT.radius - CRESCENT.width / 2]);
  expect(across[0]! - across[1]!).toBeLessThanOrEqual(CRESCENT.radius);
});

test("a crescent ends at the first built piece in its way, which it strikes once, and at the ground", () => {
  const { h, ada, rex, ents, at } = wielding(), struck = blows(h), store = h.world.structs;
  // A thatch wall of another tribe's across its way, and a dummy behind the wall.
  const wall = store.add(h.reg.index.get("core:wall_thatch")!, at.x - 1, at.y + 1.5, at.z + 14, 0, 9, 1600);
  const hp = (): number => store.chunks[Math.floor(wall / 65536)]!.hp[wall & 65535]!;
  const behind = creature(h, "dummy", { x: at.x - 1, z: at.z + 17 }), before = hp();
  expect(until(h, () => ada.world!.structs.count === store.count, 3)).toBe(true);
  pilot(h, ada).pitch = LOOK_LOW;
  expect(sweep(h, ada, rex.e, GLINT + 2)).toBe(POWER_FULL | POWER_PERFECT);
  // Its reach was cut at the wall as it left, and the rider's own world gives the same.
  const [ev] = told(ada);
  expect(ev!.far).toBeLessThan(at.z + 14 - ev!.z);
  expect(ev!.far).toBeGreaterThan(at.z + 13 - ev!.z);
  expect(crescentReach(ada.world!, CRESCENT, ev!.x, ev!.y, ev!.z, ev!.vx)).toBeCloseTo(ev!.far, 4);
  // The wall took its blow once, and what stood behind the wall took none.
  expect(struck.built.filter((b) => b.attack.name === FLOWN).map((b) => b.ref)).toEqual([wall]);
  expect(hp()).toBeLessThan(before);
  expect(struck.bodies.filter((b) => b.pid === behind.rec.pid).length).toBe(0);
  // Rising ground ends it too. On a flat world it flies its whole reach; a bank across its way cuts it short there.
  const w = flatWorld(), cell = 128 / (w.hf.nx - 1);
  expect([crescentReach(w, CRESCENT, 64, 1.5, 60, 0), crescentEnd.kind]).toEqual([CRESCENT.reach, HIT_NONE]);
  for (let j = 0; j < w.hf.nz; j++) for (let i = 0; i < w.hf.nx; i++) if (j * cell >= 70) w.hf.setSample(i, j, 4);
  expect(crescentReach(w, CRESCENT, 64, 1.5, 60, 0)).toBeWithin(70 - 60 - cell, 70 - 60);
  expect(crescentEnd.kind).toBe(HIT_TERRAIN);
});

/** A Rex with moves and the sword in its jaws, its rider got off: a tame that fights by itself. */
function tame() {
  const f = wielding();
  f.h.host.riding.dismount(f.h.client(f.ada)!);
  expect(until(f.h, () => f.ada.driving < 0, 3)).toBe(true);
  return f;
}

/** Sets the tame on `prey` and runs until it has swept once, or `seconds` pass. The sweep's power as it began, or -1, and the acts seen. */
function hunted(h: Harness, e: number, prey: Body, seconds: number): { power: number; acts: Set<number> } {
  const ents = h.world.ents, acts = new Set<number>();
  h.host.creatures.mind.attack(e, prey.e);
  let power = -1;
  for (let k = 0; k < seconds * TICK_RATE && !(power >= 0 && ents.act[e] !== ACT_RELOAD); k++) {
    h.run(TICK_MS);
    acts.add(ents.act[e]!);
    if (ents.act[e] === ACT_RELOAD && power < 0) power = ents.creaturePower[e]!;
  }
  return { power, acts };
}

test("a tame sweeps at what is behind it, high at what is above it and at a target in company, never perfect", () => {
  const height = (power: number): number => (power >> POWER_HEIGHT_SHIFT) & 3, quick = (power: number): boolean => (power & (POWER_FULL | POWER_PERFECT)) === 0;
  // A trike behind it: a tap, so a quick sweep, let go low, where the look at a low body puts it.
  const rear = tame(), low = creature(rear.h, "trike", { x: rear.at.x, z: rear.at.z - 7 }, 150);
  const back = hunted(rear.h, rear.rex.e, low, 10);
  expect([back.power >= 0, quick(back.power), height(back.power), back.acts.has(ACT_DRAW)]).toEqual([true, true, HEIGHT_LOW, true]);
  // A brachiosaur ahead, its middle metres over the Rex's feet: a high sweep, though it stands in front.
  const tall = tame(), over = creature(tall.h, "brachio", { x: tall.at.x, z: tall.at.z + 9 }, 150), crescents = blows(tall.h);
  const up = hunted(tall.h, tall.rex.e, over, 10);
  expect([up.power >= 0, quick(up.power), height(up.power)]).toEqual([true, true, HEIGHT_HIGH]);
  expect(crescents.bodies.some((b) => b.attack.name === FLOWN)).toBe(false);
  // Two trikes ahead, close together: it sweeps at the one it was set on. One alone ahead is cut, not swept.
  const pack = tame(), one = creature(pack.h, "trike", { x: pack.at.x - 1, z: pack.at.z + 8 }, 150);
  creature(pack.h, "trike", { x: pack.at.x + 3, z: pack.at.z + 9 }, 150);
  const both = hunted(pack.h, pack.rex.e, one, 10);
  expect([both.power >= 0, quick(both.power)]).toEqual([true, true]);
  const lone = tame(), single = creature(lone.h, "trike", { x: lone.at.x, z: lone.at.z + 8 }, 150);
  const alone = hunted(lone.h, lone.rex.e, single, 6);
  expect([alone.power, alone.acts.has(ACT_SWING)]).toEqual([-1, true]);
  // It never tosses and never guards.
  for (const seen of [back, up, both, alone]) expect([seen.acts.has(ACT_EQUIP), seen.acts.has(ACT_HOLD)]).toEqual([false, false]);
});
