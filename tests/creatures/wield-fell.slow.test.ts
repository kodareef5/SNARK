// Every kind of tree a blade cuts, as each of its variants at each of its sizes, against every cut of the Rex's sword
// and its crescent at each height (server/creature-combat.ts, shared/world/fell.ts). What the server fells is held
// against the blade itself: the trees its sweep of each tick came within its radius of, found by trying points all
// over it. One string and one sweep among a few trees are in wield-fell.test.ts.

import { expect } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { REX_SWORD } from "../../content/creatures/rex-sword.ts";
import { CreatureContacts } from "../../server/creature-combat.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EVENT_CRESCENT } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, BTN_SECONDARY, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { POWER_PERFECT, POWER_STEP } from "../../shared/sim/wield.ts";
import { crescentAcross, crescentPoints } from "../../shared/sim/wield-late.ts";
import { FELL_RISE, FELL_STEEPEST } from "../../shared/world/fell.ts";
import { frame, frameOf } from "../../shared/world/frame.ts";
import { CUT_HEIGHT_UNITS, CUT_LOW, CUT_SLOPE_UNITS, cutFormOf, cutHeight, cutSlopeX, cutSlopeZ, nodeForms } from "../../shared/world/nodes.ts";
import { WOOD_CHUNK, WOOD_SPAWN, wood, woodNode, type WoodNode } from "../fixtures/gather.ts";
import { lifted } from "../fixtures/greatsword.ts";
import { test } from "../fixtures/needs-art.ts";
import type { Harness } from "../fixtures/net.ts";
import { REX_MOVES, movesRegistry } from "../fixtures/sword-moves.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { camp, pilot, record, until } from "../kit/kit.ts";

const TICK_MS = 1000 / TICK_RATE, TAU = Math.PI * 2;
const GLINT = REX_SWORD.sword_wind.frames + REX_SWORD.sword_wound.glints[0];
const SWEEP = REX_MOVES.sweep!, CRESCENT = SWEEP.crescent!;
const REX = { x: WOOD_SPAWN.x, z: WOOD_SPAWN.z + 3 };
/** Where every cut of the string passes, to the Rex's right and ahead of it, and where a sweep's blade does as well. */
const AHEAD = [[-2, 7], [1, 10], [-2, 10], [-3.5, 8.5]] as const;
/** Past the blade's reach, in the way of a crescent thrown from either side: one leaves 1.3 m to the side the sweep began on. */
const BEYOND = [[-1, 13.5], [1, 15.5], [-1, 17.5], [1, 19.5]] as const;
/** The looks that wind a sweep up high, in the middle and low, in radians. */
const LOOKS = [0.3, 0, -0.5];
const SLOPE_STEP = 0.5 / CUT_SLOPE_UNITS;
/** Points tried each way across what a blade swept, and the metres between them that leaves unsure. */
const TRIED = 28, UNSURE = 0.25;

const forms = nodeForms(coreRegistry());
type V = readonly number[];

/**
 * How near what a blade swept, root `a` and tip `b` from 0 to 1, came to the tree in `slot`: `box` is its least distance
 * to the tree's boxes and the column over them. `middle` is the least, over those, of its distance to a box's upright
 * middle line less what the box reaches from that line every way: the blade's point nearest the line is no further
 * from the box.
 */
function gap(h: Harness, slot: number, a0: V, b0: V, a1: V, b1: V): { box: number; middle: number } {
  const spot = woodNode(h, slot), form = spot.form, box = forms.parts.box, from = forms.parts.start[form]! * 6, to = forms.parts.start[form + 1]! * 6;
  frameOf(spot.yaw, 0);
  const c = frame.cos, s = frame.sin, wide = frame.stretch;
  // The boxes as centre and half extents, and the column last.
  const parts: number[][] = [];
  let top = -Infinity, at = from;
  for (let b = from; b < to; b += 6) {
    parts.push([box[b]! * wide, box[b + 1]!, box[b + 2]! * wide, box[b + 3]! * wide, box[b + 4]!, box[b + 5]! * wide]);
    if (box[b + 1]! + box[b + 4]! > top) [top, at] = [box[b + 1]! + box[b + 4]!, b];
  }
  const tall = forms.tall[form]!;
  if (tall > top) parts.push([box[at]! * wide, (top + tall) / 2, box[at + 2]! * wide, box[at + 3]! * wide, (tall - top) / 2, box[at + 5]! * wide]);
  const least = { box: Infinity, middle: Infinity };
  for (let i = 0; i <= TRIED; i++) for (let j = 0; j <= TRIED; j++) {
    const t = i / TRIED, w = j / TRIED;
    const p = [0, 1, 2].map((k) => (a0[k]! + (b0[k]! - a0[k]!) * t) * (1 - w) + (a1[k]! + (b1[k]! - a1[k]!) * t) * w);
    const dx = p[0]! - spot.x, dz = p[2]! - spot.z, lx = c * dx - s * dz, ly = p[1]! - spot.y, lz = s * dx + c * dz;
    for (const q of parts) {
      const up = Math.max(0, Math.abs(ly - q[1]!) - q[4]!);
      least.box = Math.min(least.box, Math.hypot(Math.max(0, Math.abs(lx - q[0]!) - q[3]!), up, Math.max(0, Math.abs(lz - q[2]!) - q[5]!)));
      least.middle = Math.min(least.middle, Math.hypot(lx - q[0]!, up, lz - q[2]!) - Math.min(q[3]!, q[5]!));
    }
  }
  return least;
}

/** What is wrong with the word a tree in `slot` was cut on, as its row holds it, if anything. */
function faults(h: Harness, slot: number, word: number): string[] {
  const spot = woodNode(h, slot), form = spot.form, out: string[] = [];
  const stem = Math.floor(forms.stem[form]! * CUT_HEIGHT_UNITS) / CUT_HEIGHT_UNITS, height = cutHeight(word), sx = cutSlopeX(word), sz = cutSlopeZ(word);
  if (height < CUT_LOW || height > stem) out.push(`height ${height} outside ${CUT_LOW} to ${stem}`);
  if (Math.hypot(sx, sz) > FELL_STEEPEST + 2 * SLOPE_STEP) out.push(`slope ${Math.hypot(sx, sz)}`);
  // The face's rise from the tree's upright line to the far edge of the box at the cut's height.
  frameOf(spot.yaw, 0);
  const c = frame.cos, s = frame.sin, box = forms.parts.box;
  let at = forms.parts.start[form]! * 6, off = Infinity;
  for (let b = at; b < forms.parts.start[form + 1]! * 6; b += 6) {
    const o = Math.max(0, Math.abs(height - box[b + 1]!) - box[b + 4]!);
    if (o < off) [off, at] = [o, b];
  }
  const lx = c * sx - s * sz, lz = s * sx + c * sz, reach = Math.hypot(box[at]!, box[at + 2]!) + box[at + 3]! + box[at + 5]!;
  const rise = Math.abs(lx * box[at]! + lz * box[at + 2]!) + Math.abs(lx) * box[at + 3]! + Math.abs(lz) * box[at + 5]!;
  if (rise > FELL_RISE + 2 * SLOPE_STEP * reach) out.push(`rise ${rise}`);
  if (h.host.harvest!.field.store.chunks[WOOD_CHUNK]!.kind[slot] !== cutFormOf(forms, form, word)) out.push("not its cut form");
  return out;
}

/** The Rex's blade after a server tick: the tick, its act, the cut of the string, the act's ticks, and the blade's root and tip. */
interface Blade {
  tick: number;
  act: number;
  step: number;
  ticks: number;
  root: number[];
  tip: number[];
}

/** A ridden Rex with the sword, among four trees ahead of it and four beyond its blade, of one variant at four sizes. */
function among(kind: string, variant: number, steps: readonly number[]) {
  const nodes: WoodNode[] = [...AHEAD, ...BEYOND].map(([dx, dz], k) => ({ kind, variant, step: steps[k % 4]!, x: REX.x + dx, z: REX.z + dz }));
  const { h, ada } = camp({ registry: movesRegistry(), place: { map: wood(nodes), at: () => WOOD_SPAWN }, rules: { ResourceNoReplenishRadiusPlayers: 0 } });
  const { rex } = lifted(h, ada), ents = h.world.ents, harvest = h.host.harvest!, e = rex.e;
  expect([ents.hold[e], ents.act[e]]).toEqual([HOLD_WIELD, ACT_NONE]);
  // Each tree felled, with what is wrong with its word as its row then holds it.
  const fells: { tick: number; slot: number; word: number; faults: string[] }[] = [], fell = harvest.fell.bind(harvest);
  harvest.fell = (chunk, slot, word) => {
    const kept = fell(chunk, slot, word);
    if (kept !== 0) fells.push({ tick: h.world.tick, slot, word: kept, faults: faults(h, slot, kept) });
    return kept;
  };
  // The blade after every tick, from a second set of contacts that lands nothing and keeps the points it found.
  const watch = new CreatureContacts({ world: h.world, records: h.host.records, harvest: null, test: () => null, hit: () => {} });
  const swings = (watch as unknown as { swings: Map<number, { was: Float64Array }> }).swings, blades: Blade[] = [], tick = h.server.tick.bind(h.server);
  h.server.tick = () => {
    tick();
    watch.step([e], 1);
    const was = swings.get(e)?.was;
    if (was) blades.push({ tick: h.world.tick, act: ents.act[e]!, step: ents.creaturePower[e]! & POWER_STEP, ticks: ents.actTicks[e]!, root: [...was.subarray(0, 3)], tip: [...was.subarray(was.length - 3)] });
  };
  return { h, ada, rex, ents, fells, blades, count: nodes.length };
}

/** Grows back every node of the wood that is used up. */
function regrow(h: Harness, count: number): void {
  const harvest = h.host.harvest!;
  for (let slot = 0; slot < count; slot++) if (harvest.regrowsAt(WOOD_CHUNK, slot) > 0) harvest.due(WOOD_CHUNK * 256 + slot, harvest.regrowsAt(WOOD_CHUNK, slot));
  for (let slot = 0; slot < count; slot++) expect(harvest.field.standing(WOOD_CHUNK, slot)).not.toBe(0);
}

/** Plays the string with the primary held. As each cut begins every tree is grown back, so each cut meets them whole. */
function string(h: Harness, ada: ClientSession, e: number, count: number): void {
  const p = pilot(h, ada), ents = h.world.ents;
  let began = false, grown = 0;
  p.buttons = BTN_PRIMARY;
  for (let k = 0; k < 8 * TICK_RATE && !(began && ents.act[e] === ACT_NONE); k++) {
    h.run(TICK_MS);
    began ||= ents.act[e] === ACT_SWING;
    const step = ents.creaturePower[e]! & POWER_STEP;
    if (ents.act[e] === ACT_SWING && step > grown && ents.actTicks[e]! <= 3) {
      regrow(h, count);
      grown = step;
    }
    if (ents.act[e] === ACT_SWING && step === 3) p.buttons = 0;
  }
  p.buttons = 0;
  expect([began, ents.act[e]]).toEqual([true, ACT_NONE]);
}

/**
 * The trees a blade must have felled and may have, from its ticks in `blades` that were in its blow, `lands` to
 * `through`: one its sweep came well within `radius` of, and one it came within it of or nearly.
 */
function met(h: Harness, blades: readonly Blade[], lands: number, through: number, radius: number, count: number): { must: number[]; may: number[] } {
  const box = new Array<number>(count).fill(Infinity), middle = new Array<number>(count).fill(Infinity);
  for (let k = 1; k < blades.length; k++) {
    const was = blades[k - 1]!, now = blades[k]!;
    if (now.ticks < lands || now.ticks > through || was.tick !== now.tick - 1) continue;
    for (let slot = 0; slot < count; slot++) {
      const near = gap(h, slot, was.root, was.tip, now.root, now.tip);
      box[slot] = Math.min(box[slot]!, near.box);
      middle[slot] = Math.min(middle[slot]!, near.middle);
    }
  }
  const slots = [...Array(count).keys()];
  return { must: slots.filter((slot) => middle[slot]! < radius - UNSURE), may: slots.filter((slot) => box[slot]! <= radius + UNSURE) };
}

/** Whether every one of `must` is in `felled`, and every one of `felled` in `may`. */
const fits = (felled: readonly number[], must: readonly number[], may: readonly number[]): boolean => must.every((slot) => felled.includes(slot)) && felled.every((slot) => may.includes(slot));

for (const kind of ["core:tree", "core:palm", "core:fig", "core:oak", "core:mangrove"]) {
  test(`every ${kind.slice(5)}, at every size, is felled by the cuts and the crescents that meet it`, () => {
    const k = coreRegistry().index.get(kind)!, steps = forms.steps[k]!, variants = forms.sums[k]!.length;
    expect(steps).toBe(16);
    // Trees a blade or a crescent surely met, and trees felled, over the whole kind: by cut, 1 to 3 the string's and 4 a sweep's.
    const sure = [0, 0, 0, 0, 0], done = [0, 0, 0, 0, 0];
    for (let variant = 0; variant < variants; variant++) {
      for (let first = 0; first < steps; first += 4) {
        const { h, ada, rex, ents, fells, blades, count } = among(kind, variant, [first, first + 1, first + 2, first + 3]), me = record(h, ada), p = pilot(h, ada);
        const xp = [me.xp, rex.rec.xp], label = `${kind} ${variant} sizes ${first} to ${first + 3}`, e = rex.e;
        string(h, ada, e, count);
        // Each cut of the string felled the trees its blade met, each once.
        for (const cut of [1, 2, 3]) {
          const attack = REX_MOVES.string[cut - 1]!, [lands, through] = attack.timing.hit!, mine = blades.filter((b) => b.act === ACT_SWING && b.step === cut);
          const felled = fells.filter((f) => f.tick >= mine[0]!.tick && f.tick <= mine[mine.length - 1]!.tick).map((f) => f.slot).sort(), { must, may } = met(h, mine, lands, through, attack.radius, count);
          expect([label, cut, felled, must, may, fits(felled, must, may), new Set(felled).size]).toEqual([label, cut, felled, must, may, true, felled.length]);
          sure[cut]! += must.length;
          done[cut]! += felled.length;
        }
        // A sweep at each height, let go on a glint: its blade fells the trees it met, and its crescent those in its way.
        for (const look of LOOKS) {
          regrow(h, count);
          const before = fells.length, from = h.world.tick;
          ents.creatureCooldown[e] = 0;
          ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
          p.pitch = look;
          h.run(300);
          ada.events.length = 0;
          p.buttons = BTN_SECONDARY;
          h.run((GLINT + 2) * TICK_MS);
          p.buttons = 0;
          expect(until(h, () => ents.act[e] === ACT_RELOAD, 2)).toBe(true);
          expect([label, look, ents.creaturePower[e]! & POWER_PERFECT]).toEqual([label, look, POWER_PERFECT]);
          expect(until(h, () => ents.act[e] === ACT_NONE, 3)).toBe(true);
          h.run(700);
          const ev = ada.events.find((x) => x.kind === EVENT_CRESCENT)!, felled = fells.slice(before).map((f) => f.slot).sort();
          const [lands, through] = SWEEP.cut.timing.hit!, blade = met(h, blades.filter((b) => b.tick > from && b.act === ACT_RELOAD), lands, through, SWEEP.cut.radius, count);
          // The crescent's line from its left point to its right, as it left and at the end of its reach.
          const turn = (ev.id / 65536) * TAU, dx = Math.sin(turn), dz = Math.cos(turn), half = crescentAcross(CRESCENT, 0, crescentPoints(CRESCENT));
          const end = (side: number, along: number): number[] => [ev.x + dz * half * side + dx * along, ev.y, ev.z - dx * half * side + dz * along];
          const least = [...Array(count).keys()].map((slot) => gap(h, slot, end(1, 0), end(-1, 0), end(1, ev.far), end(-1, ev.far)));
          const must = [...blade.must, ...least.flatMap((d, slot) => (d.middle < CRESCENT.radius - UNSURE ? [slot] : []))];
          const may = [...blade.may, ...least.flatMap((d, slot) => (d.box <= CRESCENT.radius + UNSURE ? [slot] : []))];
          expect([label, look, felled, must, may, fits(felled, must, may), new Set(felled).size]).toEqual([label, look, felled, must, may, true, felled.length]);
          // A sweep's cut and a crescent's are level.
          expect([label, look, fells.slice(before).every((f) => Math.hypot(cutSlopeX(f.word), cutSlopeZ(f.word)) <= 0.07)]).toEqual([label, look, true]);
          sure[4]! += new Set(must).size;
          done[4]! += felled.length;
        }
        // Every word was one its tree may be cut on, and its row held the form for it. Nobody gained experience.
        for (const f of fells) expect([label, f.slot, f.faults]).toEqual([label, f.slot, []]);
        expect([label, me.xp, rex.rec.xp]).toEqual([label, ...xp]);
        h.host.shutdown();
      }
    }
    // The trees stand where the blades go: each cut surely met most of those ahead of it, and a sweep with its crescent most of all eight.
    const worlds = variants * (steps / 4);
    expect([kind, ...sure.slice(1, 4).map((n) => n >= worlds * 4 * 0.6), sure[4]! >= worlds * 3 * 8 * 0.6]).toEqual([kind, true, true, true, true]);
    expect(done.slice(1).every((n, cut) => n >= sure[cut + 1]!)).toBe(true);
  });
}
