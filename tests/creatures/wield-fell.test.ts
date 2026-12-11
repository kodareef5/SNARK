// A ridden Rex's sword fells trees (server/creature-combat.ts, shared/world/fell.ts): which trees each cut and the
// crescent fell, who may fell, what hides a tree, a second cut, the caps, and what clients are told and when. Every
// kind and size of tree against every cut is in wield-fell.slow.test.ts.

import { expect } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { REX_SWORD } from "../../content/creatures/rex-sword.ts";
import { FELL_CRESCENT, FELL_ROWS, FELL_SWING } from "../../server/creature-combat.ts";
import type { CreatureAttackDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { EVENT_CRESCENT, EVENT_FELL, NODES_CHANGES, S_EVENT, S_NODES, TOLD_CUT } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, BTN_SECONDARY, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { POWER_FULL, POWER_PERFECT, POWER_STEP } from "../../shared/sim/wield.ts";
import { crescentReach } from "../../shared/sim/wield-late.ts";
import { woodForms } from "../../shared/world/fell.ts";
import { CUT_HEIGHT_UNITS, CUT_LOW, CUT_STEP, cutHeight, cutSlopeX, cutSlopeZ, cutWord } from "../../shared/world/nodes.ts";
import { HIT_NODE, HIT_NONE, castWorld, rayHit } from "../../shared/world/ray.ts";
import { WOOD_CHUNK, WOOD_SPAWN, wood, woodNode, type WoodNode } from "../fixtures/gather.ts";
import { lifted } from "../fixtures/greatsword.ts";
import { test } from "../fixtures/needs-art.ts";
import type { Harness } from "../fixtures/net.ts";
import { REX_MOVES, movesRegistry } from "../fixtures/sword-moves.ts";
import { camp, creature, pilot, pos, put, record, ride, survivor, until, type Body } from "../kit/kit.ts";

const TICK_MS = 1000 / TICK_RATE, DEG = 180 / Math.PI;
const CRESCENT = REX_MOVES.sweep!.crescent!;
/** Ticks of the wind-up to its first glint, and the look that winds a sweep up low: its blade passes 1.6 m up. */
const GLINT = REX_SWORD.sword_wind.frames + REX_SWORD.sword_wound.glints[0], LOOK_LOW = -0.5;
/** Where the Rex stands once its rider has taken the sword, facing north: 3 m north of the wood's spawn point. */
const REX = { x: WOOD_SPAWN.x, z: WOOD_SPAWN.z + 3 };
/** A node `dx` metres to the Rex's right and `dz` ahead of it: an upright young tree or palm at its largest, or a tall rock. */
const node = (kind: string, variant: number) => (dx: number, dz: number): WoodNode => ({ kind, variant, x: REX.x + dx, z: REX.z + dz });
const tree = node("core:tree", 0), palm = node("core:palm", 0), rock = node("core:rock", 5);

/** A tree the server was asked to fell: when, in which cut of the string, which, the word asked and the word kept, 0 for refused. */
interface Fell {
  tick: number;
  act: number;
  step: number;
  slot: number;
  word: number;
  kept: number;
}

/** What a session was sent of felled trees and of the wood's used-up nodes, in the order sent, with the server's tick then. */
interface Sent {
  at: number;
  tick: number;
  event?: { tick: number; cutter: number; trees: { slot: number; push: number }[] };
  nodes?: { slot: number; word: number }[];
}

/** Notes what the server sends `s` from here on: each EVENT_FELL and each S_NODES of the wood's chunk. */
function sentTo(h: Harness, s: ClientSession): Sent[] {
  const server = h.ends[h.sessions.indexOf(s)]!.peer, send = server.send.bind(server), out: Sent[] = [];
  let at = 0;
  server.send = (channel, data) => {
    const r = new BitReader(data), type = r.u8();
    if (type === S_EVENT && r.u8() === EVENT_FELL) {
      const tick = r.u32(), cutter = r.u32(), trees = Array.from({ length: r.u8() }, () => ({ chunk: r.u16(), slot: r.u8(), push: r.u8() }));
      expect(trees.every((t) => t.chunk === WOOD_CHUNK)).toBe(true);
      out.push({ at: at++, tick: h.world.tick, event: { tick, cutter, trees: trees.map(({ slot, push }) => ({ slot, push })) } });
    } else if (type === S_NODES && r.u16() === WOOD_CHUNK) {
      const count = (r.u32(), r.u16()) & (NODES_CHANGES - 1), nodes: { slot: number; word: number }[] = [];
      for (let k = 0; k < count; k++) {
        const slot = r.u8(), state = r.bits(2);
        nodes.push({ slot, word: state === TOLD_CUT ? r.bits(24) : 0 });
      }
      out.push({ at: at++, tick: h.world.tick, nodes });
    }
    send(channel, data);
  };
  return out;
}

/** A ridden Rex with the sword in its jaws in a wood of `nodes`, facing north, and every tree the server is asked to fell from then on. */
function felling(nodes: readonly WoodNode[], o: { link?: { latencyMs: number; jitterMs: number } } = {}) {
  const { h, ada } = camp({ registry: movesRegistry(), place: { map: wood(nodes), at: () => WOOD_SPAWN }, ...o });
  const { rex } = lifted(h, ada), ents = h.world.ents, harvest = h.host.harvest!, at = pos(h, rex.e);
  expect([ents.hold[rex.e], ents.act[rex.e], Math.hypot(at.x - REX.x, at.z - REX.z) < 0.05]).toEqual([HOLD_WIELD, ACT_NONE, true]);
  const fells: Fell[] = [], fell = harvest.fell.bind(harvest);
  harvest.fell = (chunk, slot, word) => {
    const kept = fell(chunk, slot, word);
    fells.push({ tick: h.world.tick, act: ents.act[rex.e]!, step: ents.creaturePower[rex.e]! & POWER_STEP, slot, word, kept });
    return kept;
  };
  return { h, ada, rex, ents, harvest, fells };
}

/** Plays the string of three cuts with the primary held, until the Rex rests. `each` runs every frame. */
function string(h: Harness, ada: ClientSession, e: number, each?: () => void): void {
  const p = pilot(h, ada), ents = h.world.ents;
  let began = false;
  p.buttons = BTN_PRIMARY;
  for (let k = 0; k < 8 * TICK_RATE && !(began && ents.act[e] === ACT_NONE); k++) {
    h.run(TICK_MS, each);
    began ||= ents.act[e] === ACT_SWING;
    // The finisher takes no press: let go, so no new string follows it.
    if (ents.act[e] === ACT_SWING && (ents.creaturePower[e]! & POWER_STEP) === 3) p.buttons = 0;
  }
  p.buttons = 0;
  expect([began, ents.act[e]]).toEqual([true, ACT_NONE]);
}

/**
 * Winds a low sweep up for `ticks` ticks, lets it go, and runs until the Rex rests and a crescent has flown out. Its
 * full and perfect bits. `each` runs every frame from when it is let go.
 */
function sweep(h: Harness, ada: ClientSession, e: number, ticks: number, each?: () => void): number {
  const p = pilot(h, ada), ents = h.world.ents;
  ents.creatureCooldown[e] = 0;
  ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
  p.pitch = LOOK_LOW;
  h.run(300);
  p.buttons = BTN_SECONDARY;
  h.run(ticks * TICK_MS);
  p.buttons = 0;
  expect(until(h, () => ents.act[e] === ACT_RELOAD, 2)).toBe(true);
  const bits = ents.creaturePower[e]! & (POWER_FULL | POWER_PERFECT);
  expect(until(h, () => (each?.(), ents.act[e] === ACT_NONE), 3)).toBe(true);
  h.run(700, each);
  return bits;
}

/** A word's tilt from level in degrees. */
const tilt = (word: number): number => Math.atan(Math.hypot(cutSlopeX(word), cutSlopeZ(word))) * DEG;
const within = (v: number, low: number, high: number): boolean => v >= low && v <= high;

// One string in a wood, over a line with lag and jitter, with a second survivor too far off to be told of a cut.
// A: only the slice passes it. B: only the back cut. F: only the finisher. S: the back cut, then the finisher lower.
// R: the slice, low, and then nothing lower.
const [A, B, F, S, R] = [0, 1, 2, 3, 4];
let strung: ReturnType<typeof playString> | null = null;
function playString() {
  const f = felling([tree(7, 1), tree(-8, 4), tree(-3.6, 11.6), tree(-2.4, 11.4), tree(-3, 11)], { link: { latencyMs: 120, jitterMs: 20 } });
  const { h, ada, rex, harvest } = f, items = h.host.items, me = record(h, ada);
  const bo = survivor(h, "bo", { at: { x: 20, z: 20 } });
  h.run(500);
  const carried = (): unknown[] => [me.xp, rex.rec.xp, harvest.hits, [...items.inv(me).item], [...items.inv(me).count], [...items.inv(rex.rec).item], [...items.minted]];
  const before = carried(), toAda = sentTo(h, ada), toBo = sentTo(h, bo);
  // Each frame: the trees her field shows cut, and whether she had the word of each one's felling by then.
  const news = new Map<number, { tick: number; cutter: number; push: number }>(), late: number[] = [];
  string(h, ada, rex.e, () => {
    for (const slot of [A, B, F, S, R]) {
      const ref = WOOD_CHUNK * 65536 + slot, told = ada.fellOf(ref);
      if (told) news.set(slot, told);
      else if (ada.nodeField!.cutAt(WOOD_CHUNK, slot) !== 0 && !news.has(slot)) late.push(slot);
    }
  });
  h.run(600);
  return { ...f, bo, before, after: carried(), toAda, toBo, news, late, audit: items.audit() };
}
const theString = (): ReturnType<typeof playString> => (strung ??= playString());

test("each of the Rex's cuts fells a tree in its path once, and gives nothing", () => {
  const { h, harvest, fells, before, after, audit } = theString(), forms = harvest.field.forms;
  const [SLICE, BACK, FINISH] = [1, 2, 3];
  const felled = (step: number): number[] => fells.filter((f) => f.step === step && f.kept !== 0).map((f) => f.slot).sort();
  // The slice fells the tree only it passes and the low one, the back cut its own and the one both later cuts pass,
  // the finisher its own and that one again.
  expect([felled(SLICE), felled(BACK), felled(FINISH)]).toEqual([[A, R], [B, S], [F, S]]);
  expect(fells.every((f) => f.act === ACT_SWING)).toBe(true);
  // A cut meets a tree once, felled or refused.
  const met = fells.map((f) => `${f.step}:${f.slot}`);
  expect(new Set(met).size).toBe(met.length);
  // Each tree is cut between a metre up and the top of its clean trunk. The slice falls to the Rex's left at about
  // 24 degrees, the back cut to its right, and the finisher is steep.
  for (const f of fells.filter((f) => f.kept !== 0)) {
    const stem = Math.floor(forms.stem[woodNode(h, f.slot).form]! * CUT_HEIGHT_UNITS) / CUT_HEIGHT_UNITS;
    expect([f.slot, cutHeight(f.kept) >= CUT_LOW, cutHeight(f.kept) <= stem]).toEqual([f.slot, true, true]);
  }
  const word = (step: number, slot: number): number => fells.find((f) => f.step === step && f.slot === slot)!.kept;
  expect([cutSlopeX(word(SLICE, R)) > 0, within(tilt(word(SLICE, R)), 15, 40)]).toEqual([true, true]);
  expect([cutSlopeX(word(BACK, B)) < 0, within(tilt(word(BACK, B)), 15, 40)]).toEqual([true, true]);
  expect([cutSlopeX(word(FINISH, F)) > 0, within(tilt(word(FINISH, F)), 45, 61)]).toEqual([true, true]);
  // The slice passes its own tree through the crown, and severs it at the top of its trunk.
  expect(cutHeight(word(SLICE, A))).toBe(Math.floor(forms.stem[woodNode(h, A).form]! * CUT_HEIGHT_UNITS) / CUT_HEIGHT_UNITS);
  // Nobody was given wood, thatch or experience: not the rider, not the Rex.
  expect(after).toEqual(before);
  expect(audit).toEqual([]);
  expect([harvest.goneCount, [A, B, F, S, R].map((slot) => harvest.field.standing(WOOD_CHUNK, slot))]).toEqual([5, [0, 0, 0, 0, 0]]);
});

test("a second cut at a stump fells it only where it is half a metre lower", () => {
  const { harvest, fells, ada } = theString();
  const at = (slot: number): Fell[] => fells.filter((f) => f.slot === slot);
  // The back cut left this one a tall stump, and the finisher came through it lower and steeper.
  const [first, second] = at(S) as [Fell, Fell];
  expect([at(S).length, second.kept !== 0, cutHeight(second.kept) <= cutHeight(first.kept) - CUT_STEP, tilt(second.kept) > tilt(first.kept)]).toEqual([2, true, true, true]);
  expect([harvest.cut(WOOD_CHUNK, S), ada.nodeField!.cutAt(WOOD_CHUNK, S)]).toEqual([second.kept, second.kept]);
  // The slice cut this one a metre up. The back cut and the finisher met its stump no lower, and left it.
  const low = at(R);
  expect(low.map((f) => [f.step, f.kept !== 0])).toEqual([[1, true], [2, false], [3, false]]);
  expect(low.slice(1).every((f) => cutHeight(f.word) > cutHeight(low[0]!.kept) - CUT_STEP)).toBe(true);
  expect([harvest.cut(WOOD_CHUNK, R), ada.nodeField!.cutAt(WOOD_CHUNK, R)]).toEqual([low[0]!.kept, low[0]!.kept]);
});

test("the event names the cutter, the tick and each tree, and comes before the node feed", () => {
  const { h, ada, bo, rex, ents, harvest, fells, toAda, toBo, news, late } = theString();
  const done = fells.filter((f) => f.kept !== 0), events = toAda.filter((m) => m.event), feeds = toAda.filter((m) => m.nodes);
  // One event a blade a tick, sent on the tick of the cut, naming the Rex and that tick's trees.
  const ticks = [...new Set(done.map((f) => f.tick))];
  expect(events.map((m) => [m.tick, m.event!.tick, m.event!.cutter])).toEqual(ticks.map((tick) => [tick, tick, ents.handleOf(rex.e)]));
  expect(events.map((m) => m.event!.trees.map((t) => t.slot))).toEqual(ticks.map((tick) => done.filter((f) => f.tick === tick).map((f) => f.slot)));
  // The node feed's message with a tree's row leaves on the same tick, after the event.
  for (const f of done) {
    const event = events.find((m) => m.event!.tick === f.tick && m.event!.trees.some((t) => t.slot === f.slot))!;
    const feed = feeds.find((m) => m.nodes!.some((n) => n.slot === f.slot && n.word === f.kept))!;
    expect([f.slot, feed.tick, feed.at > event.at]).toEqual([f.slot, f.tick, true]);
  }
  // Each tree is pushed the way the blade went through it. The slice ends going to the Rex's left: west, 192 of 256.
  // The back cut went east through the stump the finisher then cut again going west.
  const pushOf = (slot: number, tick = -1): number => events.find((m) => (tick < 0 || m.event!.tick === tick) && m.event!.trees.some((t) => t.slot === slot))!.event!.trees.find((t) => t.slot === slot)!.push;
  const again = fells.filter((f) => f.slot === S)[1]!.tick;
  expect([within(pushOf(R), 150, 235), within(pushOf(S), 22, 107), within(pushOf(S, again), 150, 235)]).toEqual([true, true, true]);
  // Over the poor line her client had each tree's word no later than its row, and keeps the newest for a stump cut twice.
  expect(late).toEqual([]);
  expect([...news.keys()].sort()).toEqual([A, B, F, S, R]);
  expect(news.get(S)).toEqual({ tick: again, cutter: ents.handleOf(rex.e), push: pushOf(S, again) });
  expect(news.get(A)).toEqual({ tick: done.find((f) => f.slot === A)!.tick, cutter: ents.handleOf(rex.e), push: pushOf(A) });
  // A survivor 190 m off is sent the rows and no event: there the top just goes.
  expect(Math.hypot(pos(h, bo).x - pos(h, rex.e).x, pos(h, bo).z - pos(h, rex.e).z)).toBeGreaterThan(120);
  expect([toBo.filter((m) => m.event).length, [A, B, F, S, R].map((slot) => bo.nodeField!.cutAt(WOOD_CHUNK, slot))]).toEqual([0, [A, B, F, S, R].map((slot) => harvest.cut(WOOD_CHUNK, slot))]);
  expect([A, F].map((slot) => bo.fellOf(WOOD_CHUNK * 65536 + slot))).toEqual([null, null]);
  // Two seconds on, the word is no longer news.
  h.run(2200);
  expect([A, B, F, S, R].map((slot) => ada.fellOf(WOOD_CHUNK * 65536 + slot))).toEqual([null, null, null, null, null]);
});

/** Each blow a creature lands on a body from here on: the attack and whom it struck. */
function blows(h: Harness): { attack: CreatureAttackDef; by: number; pid: number }[] {
  const combat = h.host.combat, land = combat.creatureContact.bind(combat), out: ReturnType<typeof blows> = [];
  combat.creatureContact = (by, target, attack, ...more) => {
    land(by, target, attack, ...more);
    out.push({ attack, by: by.pid, pid: h.world.ents.pid[target]! });
  };
  return out;
}

test("a tame with no rider and a wild Rex fell nothing", () => {
  // Trees where the ridden Rex's string would fell them, and more to the north, where the tame will stand.
  const rows = [3, 6, 9, 12, 15, 18, 21].flatMap((dz) => [tree(-5, dz), tree(5, dz)]);
  const { h, ada, rex, ents, harvest, fells } = felling([...rows, ...rows.map((n) => ({ ...n, x: n.x + 24 }))]);
  h.host.riding.dismount(h.client(ada)!);
  expect(until(h, () => ada.driving < 0, 3)).toBe(true);
  const struck = blows(h), names = [...REX_MOVES.string.map((c) => c.name), REX_MOVES.sweep!.cut.name];
  /** Sets `by` on a brachiosaur 14 m north of it and runs until it has landed three of the sword's blows on it. Whether each was one. */
  const hunts = (by: Body): boolean[] => {
    const at = pos(h, by.e), prey = creature(h, "brachio", { x: at.x, z: at.z + 14 }, 150);
    h.host.creatures.mind.attack(by.e, prey.e);
    const landed = (): string[] => struck.filter((b) => b.by === by.rec.pid && b.pid === prey.rec.pid).map((b) => b.attack.name);
    until(h, () => landed().length >= 3, 30);
    return landed().slice(0, 3).map((name) => names.includes(name));
  };
  // The tame keeps the sword and cuts with it. Its blade passes the trees beside its way, and fells none.
  expect([ents.hold[rex.e], rex.rec.team !== 0, ents.driven[rex.e]]).toEqual([HOLD_WIELD, true, 0]);
  expect(hunts(rex)).toEqual([true, true, true]);
  // A wild Rex with a sword in its jaws does the same among the other trees.
  const wild = creature(h, "rex", { x: REX.x + 24, z: REX.z }, 30);
  ents.hold[wild.e] = HOLD_WIELD;
  expect(wild.rec.team).toBe(0);
  expect(hunts(wild)).toEqual([true, true, true]);
  expect([fells, harvest.goneCount]).toEqual([[], 0]);
  // The trees were in a blade's way: ridden again where it stands, the tame's next string fells some.
  put(h, ada, { x: pos(h, rex.e).x + 2.6, z: pos(h, rex.e).z + 1 });
  ride(h, ada, rex.e);
  until(h, () => ents.act[rex.e] === ACT_NONE, 5);
  string(h, ada, rex.e);
  expect(fells.filter((f) => f.kept !== 0).length).toBeGreaterThan(0);
});

// One low sweep let go on a glint, among things that may hide a tree, with palms and a rock in its crescent's way.
const [WALLED, OPEN, STONE, HIDDEN, BARE, NEAR, FAR, P1, P2, P3, BOULDER, P4, BANYAN] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
let swept: ReturnType<typeof playSweep> | null = null;
function playSweep() {
  const f = felling([
    // To the east, a tree behind a wall and one in the open beside it.
    tree(10, -1), tree(10, 2.5),
    // To the west, a tall rock, a tree behind it and one in the open.
    rock(-8.3, -0.8), tree(-10.4, -1), tree(-10.2, 3),
    // To the south, two trees in line with the Rex.
    tree(0, -7.5), tree(0, -10),
    // To the north, past the blade's reach: three palms, a tall rock and a palm behind the rock.
    palm(-1.2, 13.5), palm(-1.2, 16), palm(0.8, 18), rock(-1.2, 20.5), palm(-1.2, 22.4),
    // To the south-east, in the blade's way: a banyan, which no blade cuts yet.
    node("core:banyan", 1)(7, -7),
  ]);
  const { h, ada, rex, harvest } = f, store = h.world.structs;
  // A thatch wall across the line from the Rex to the first tree.
  store.add(h.reg.index.get("core:wall_thatch")!, REX.x + 8.6, 1.5, REX.z - 1, 16384, 9, 1600);
  expect(until(h, () => ada.world!.structs.count === store.count, 3)).toBe(true);
  // A ray from the Rex's middle to the further of the two trees in line, 1.6 m up: plain, and passing over trees.
  const far = woodNode(h, FAR), from = [REX.x, 2.8, REX.z] as const, to = [far.x - from[0], 1.6 - from[1], far.z - from[2]], length = Math.hypot(...to);
  const cast = (over?: Uint8Array): number[] => [castWorld(h.world, from[0], from[1], from[2], to[0]! / length, to[1]! / length, to[2]! / length, length, true, -1, undefined, over), rayHit.ref & 255];
  const sight = { plain: cast(), over: cast(woodForms(harvest.field.forms, h.reg)) };
  const toAda = sentTo(h, ada);
  // As her client is told of the crescent, with the palms still standing: its reach in her own world, with trees passed over and without.
  let reach: { over: number; plain: number; standing: boolean } | null = null;
  const bits = sweep(h, ada, rex.e, GLINT + 2, () => {
    const ev = ada.events.find((x) => x.kind === EVENT_CRESCENT);
    if (!ev || reach) return;
    const mask = woodForms(ada.nodeField!.forms, ada.registry);
    reach = { over: crescentReach(ada.world!, CRESCENT, ev.x, ev.y, ev.z, ev.id, mask), plain: crescentReach(ada.world!, CRESCENT, ev.x, ev.y, ev.z, ev.id), standing: [P1, P2, P3].every((slot) => ada.nodeField!.standing(WOOD_CHUNK, slot) !== 0) };
  });
  const thrown = ada.events.filter((ev) => ev.kind === EVENT_CRESCENT);
  return { ...f, bits, toAda, thrown, sight, reach: reach as { over: number; plain: number; standing: boolean } | null, cuts: [...Array(13).keys()].map((slot) => harvest.cut(WOOD_CHUNK, slot)) };
}
const theSweep = (): ReturnType<typeof playSweep> => (swept ??= playSweep());

test("a tree behind a wall or a rock is not felled, and one behind another tree is", () => {
  const { harvest, fells, cuts, sight } = theSweep();
  const felled = fells.filter((f) => f.kept !== 0 && f.slot < P1).map((f) => f.slot).sort((a, b) => a - b);
  // The blade passed all seven trees, level, 1.6 m up. It felled the ones it could see from the Rex's middle.
  expect(felled).toEqual([OPEN, BARE, NEAR, FAR]);
  expect([WALLED, HIDDEN].map((slot) => [cuts[slot], harvest.field.standing(WOOD_CHUNK, slot) !== 0])).toEqual([[0, true], [0, true]]);
  for (const slot of [OPEN, BARE, NEAR, FAR]) expect([slot, within(cutHeight(cuts[slot]!), 1.4, 1.8), tilt(cuts[slot]!) < 2]).toEqual([slot, true, true]);
  // The rock is no tree, and stands. So does the banyan the blade went through: it was never tried.
  expect([STONE, BANYAN].map((slot) => [cuts[slot], harvest.field.standing(WOOD_CHUNK, slot) !== 0, fells.some((f) => f.slot === slot)])).toEqual([[0, true, false], [0, true, false]]);
  // The further tree of the two in line was in sight only because sight passes over trees: a plain ray meets the nearer.
  expect([sight.plain, sight.over[0]]).toEqual([[HIT_NODE, NEAR], HIT_NONE]);
});

test("a crescent fells the palms in its path, flies on, and stops at a rock", () => {
  const { h, rex, harvest, fells, bits, thrown, toAda, cuts, ents, reach } = theSweep();
  expect([bits, thrown.length]).toEqual([POWER_FULL | POWER_PERFECT, 1]);
  const ev = thrown[0]!, launched = ev.seed;
  // The three palms were felled after it left, level at its own height, each further one later.
  const flown = fells.filter((f) => f.tick > launched);
  expect(flown.map((f) => [f.slot, f.kept !== 0])).toEqual([[P1, true], [P2, true], [P3, true]]);
  expect(flown[1]!.tick - flown[0]!.tick).toBeWithin(2, 4);
  expect(flown[2]!.tick - flown[1]!.tick).toBeWithin(1, 4);
  for (const slot of [P1, P2, P3]) expect([slot, Math.abs(cutHeight(cuts[slot]!) - ev.y) < 0.05, tilt(cuts[slot]!)]).toEqual([slot, true, 0]);
  // Its reach was cut at the rock, not at a palm, and the palm behind the rock stands.
  const rockAt = woodNode(h, BOULDER), last = woodNode(h, P3);
  expect(ev.far).toBeWithin(last.z - ev.z + 0.5, rockAt.z - ev.z);
  expect(ev.far).toBeLessThan(CRESCENT.reach - 2);
  expect([cuts[P4], cuts[BOULDER], harvest.field.standing(WOOD_CHUNK, P4) !== 0]).toEqual([0, 0, true]);
  // The events name the Rex as the cutter and push each palm the way the crescent flew: north.
  const events = toAda.filter((m) => m.event && m.event.tick > launched);
  expect(events.flatMap((m) => m.event!.trees.map((t) => [t.slot, m.event!.cutter, t.push]))).toEqual([P1, P2, P3].map((slot) => [slot, ents.handleOf(rex.e), 0]));
  // Her own world gave the same reach with the trees passed over. Without that it would end at the first palm.
  expect([reach!.standing, reach!.plain < woodNode(h, P1).z - ev.z]).toEqual([true, true]);
  expect(reach!.over).toBeCloseTo(ev.far, 3);
});

test("the caps hold in a dense wood", () => {
  // Palms 0.8 m apart in a block ahead of the Rex, where a sweep's blade and then its crescent pass.
  const block: WoodNode[] = [];
  for (let dz = 7.6; dz < 16; dz += 0.8) for (let dx = -4.4; dx < 4.5; dx += 0.8) block.push(palm(dx, dz));
  const { h, ada, rex, harvest, fells } = felling(block);
  expect(block.length).toBeGreaterThan(100);
  // A sweep fells no more than its cap, and its crescent no more than its own.
  expect(sweep(h, ada, rex.e, GLINT + 2)).toBe(POWER_FULL | POWER_PERFECT);
  const launched = ada.events.find((ev) => ev.kind === EVENT_CRESCENT)!.seed;
  const done = fells.filter((f) => f.kept !== 0);
  expect([done.filter((f) => f.tick <= launched).length, done.filter((f) => f.tick > launched).length, harvest.goneCount]).toEqual([FELL_SWING, FELL_CRESCENT, FELL_SWING + FELL_CRESCENT]);
  // Every palm of the block cut a metre up, as low as a blade cuts: the next sweep meets stumps it cannot cut lower.
  for (let slot = 0; slot < block.length; slot++) harvest.fell(WOOD_CHUNK, slot, cutWord(CUT_LOW, 0, 0));
  fells.length = 0;
  expect(sweep(h, ada, rex.e, 2)).toBe(0);
  // It tried no more than its cap of rows in any tick, and in some tick as many: a tried tree is not tried again.
  const tried = new Map<number, number>();
  for (const f of fells) tried.set(f.tick, (tried.get(f.tick) ?? 0) + 1);
  expect([fells.every((f) => f.kept === 0), Math.max(...tried.values()), new Set(fells.map((f) => f.slot)).size === fells.length]).toEqual([true, FELL_ROWS, true]);
  expect(fells.length).toBeGreaterThan(2 * FELL_ROWS);
});
