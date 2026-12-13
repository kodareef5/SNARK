// What a led body's way meets, built in a running world for a test of its walking (server/led.ts): a raised floor, a
// walled yard with a gate or a narrow gap, a wall across the way, a narrow passage. And one trip walked to its end, with
// what it met.

import type { ClientSession } from "../../client/core/session.ts";
import type { TripFault, TripOptions } from "../../server/led.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { id, type Spot } from "../kit/kit.ts";
import type { Harness } from "./net.ts";

const QUARTER = 16384;
const TICK_MS = 1000 / TICK_RATE;

function add(h: Harness, kind: string, x: number, y: number, z: number, yaw: number, team: number): number {
  const ref = h.world.structs.add(id(kind), x, y, z, yaw, team, 1000);
  if (ref < 0) throw new Error(`no room for a ${kind} at ${x}, ${z}`);
  return ref;
}

/** A floor of foundations `n` by `n` with its middle at (x, z) and its top `top` metres over the ground. */
export function floor(h: Harness, team: number, x: number, z: number, n: number, top: number): void {
  const y = h.world.hf.heightAt(x, z) + top - h.reg.halfY[id("foundation_wood")]!;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) add(h, "foundation_wood", x + 3 * (i - (n - 1) / 2), y, z + 3 * (j - (n - 1) / 2), 0, team);
}

/** A slope up to the south edge of a floor `n` foundations square with its middle at (x, z), `top` metres up: a roof piece, 3 m wide, at the edge's west end. */
export function slope(h: Harness, team: number, x: number, z: number, n: number, top: number): void {
  const half = h.reg.halfY[id("roof_wood")]!;
  add(h, "roof_wood", x - 1.5 * (n - 1), h.world.hf.heightAt(x, z) + top - half, z - 1.5 * n - 1.5, 0, team);
}

/**
 * A house of two floors with no walls round the lower one, its south-west cell's middle at `at`: 6 m by 9 m, a flight of
 * stairs up its west side rising north, and walls all round the upper floor. `on` is a place on the upper floor far from
 * the stairs' head, `top` that floor's height, `foot` where the flight comes down.
 */
export function upstairs(h: Harness, team: number, at: Spot): { on: Spot; top: number; foot: Spot } {
  const ground = h.world.hf.heightAt(at.x, at.z), low = ground + 2 * h.reg.halfY[id("foundation_wood")]!, top = low + 2 * h.reg.halfY[id("stairs_wood")]!;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) {
    add(h, "foundation_wood", at.x + 3 * i, low - h.reg.halfY[id("foundation_wood")]!, at.z + 3 * j, 0, team);
    // The stairwell and the cell the flight comes down in are open above.
    if (i === 1 || j === 2) add(h, "ceiling_wood", at.x + 3 * i, top - h.reg.halfY[id("ceiling_wood")]!, at.z + 3 * j, 0, team);
  }
  add(h, "stairs_wood", at.x, (low + top) / 2, at.z + 3, 0, team);
  for (const i of [0, 1]) for (const z of [at.z - 1.5, at.z + 7.5]) add(h, "wall_wood", at.x + 3 * i, top + 1.5, z, 0, team);
  for (const j of [0, 1, 2]) for (const x of [at.x - 1.5, at.x + 4.5]) add(h, "wall_wood", x, top + 1.5, at.z + 3 * j, 16384, team);
  return { on: { x: at.x + 3, z: at.z }, top, foot: { x: at.x, z: at.z + 0.95 } };
}

/**
 * A house of one room 9 m square with its middle at (x, z): a floor 0.3 m over the ground, walls round it but for the
 * middle of the south side, and a flat roof. Gives the heights of its floor and its roof.
 */
export function house(h: Harness, team: number, x: number, z: number): { floor: number; roof: number } {
  const level = h.world.hf.heightAt(x, z) + 0.3, roof = level + 3;
  floor(h, team, x, z, 3, 0.3);
  for (const o of [-3, 0, 3]) {
    add(h, "wall_wood", x + o, level + 1.5, z + 4.5, 0, team);
    if (o !== 0) add(h, "wall_wood", x + o, level + 1.5, z - 4.5, 0, team);
    for (const side of [-4.5, 4.5]) add(h, "wall_wood", x + side, level + 1.5, z + o, QUARTER, team);
    for (const q of [-3, 0, 3]) add(h, "ceiling_wood", x + o, roof - h.reg.halfY[id("ceiling_wood")]!, z + q, 0, team);
  }
  return { floor: level, roof };
}

/** Leads `s` beside a floor 6 m square and `top` metres up with no slope, onto its middle, and off again: both trips. */
export function upAndDown(h: Harness, s: ClientSession, team: number, mid: Spot, top: number): { up: Walked; down: Walked; high: number; low: number } {
  const ents = h.world.ents, e = h.ent(s), ground = h.world.hf.heightAt(mid.x, mid.z);
  floor(h, team, mid.x, mid.z, 2, top);
  ents.setPosition(e, mid.x, ground, mid.z - 4.5);
  h.run(300);
  const up = walk(h, s, { x: mid.x, y: ground + top, z: mid.z }, { fly: false, reach: 1 }), high = ents.y[e]! - ground;
  const down = walk(h, s, { x: mid.x, z: mid.z - 6 }, { fly: false, reach: 1 });
  return { up, down, high, low: ents.y[e]! - ground };
}

/** A wall `wide` metres long across the way north through (x, z), its top `top` metres up. */
export function across(h: Harness, x: number, z: number, wide: number, top = 3): void {
  const y = h.world.hf.heightAt(x, z) + top - 1.5;
  for (let o = -wide / 2 + 1.5; o < wide / 2; o += 3) add(h, "wall", x + o, y, z, 0, 0);
}

/**
 * Two rooms walled all round, south and north of (x, z + 15), `wide` metres across and 30 m deep each, joined by one gap
 * `gap` metres wide in the wall between them at (x, z + 15).
 */
export function pen(h: Harness, x: number, z: number, wide = 36, gap = 6): void {
  const y = h.world.hf.heightAt(x, z) + 1.5, half = wide / 2;
  for (let o = -15 + 1.5; o < 45; o += 3) for (const side of [-1, 1]) add(h, "wall", x + side * (half + 0.1), y, z + o, QUARTER, 0);
  across(h, x, z - 15, wide);
  across(h, x, z + 45, wide);
  const part = (wide - gap) / 2;
  for (const side of [-1, 1]) across(h, x + side * (gap / 2 + part / 2), z + 15, part);
  h.run(100);
}

/**
 * A passage running `long` metres north from (x, z) and shut at its north end, `wide` metres between its walls: room for
 * a survivor, and under the 1.3 m the search for a way wants. With `shut` its south end is walled too.
 */
export function passage(h: Harness, x: number, z: number, long: number, wide: number, shut = false): void {
  const y = h.world.hf.heightAt(x, z) + 1.5;
  for (let o = 1.5; o < long; o += 3) for (const side of [-1, 1]) add(h, "wall", x + side * (wide / 2 + 0.1), y, z + o, QUARTER, 0);
  add(h, "wall", x, y, z + long + 0.1, 0, 0);
  if (shut) add(h, "wall", x, y, z - 0.1, 0, 0);
  h.run(100);
}

/** A yard's way in: the gate's ref and the kinds it has shut and open, or -1 for a yard with a gap. */
export interface Yard {
  gate: number;
  shut: number;
  open: number;
}

/**
 * A yard 12 m square round `at`, walled 3 m high, with its way in on the south side: a gateway with a shut gate of
 * `team`'s, or with `gap` a gap that many metres wide round x = at.x + 0.5 and no gate.
 */
export function yard(h: Harness, team: number, at: Spot, gap = 0): Yard {
  const y = h.world.hf.heightAt(at.x, at.z), south = at.z - 6;
  for (const o of [-4.5, -1.5, 1.5, 4.5]) {
    add(h, "wall_wood", at.x + o, y + 1.5, at.z + 6, 0, team);
    add(h, "wall_wood", at.x - 6, y + 1.5, at.z + o, QUARTER, team);
    add(h, "wall_wood", at.x + 6, y + 1.5, at.z + o, QUARTER, team);
  }
  if (gap > 0) {
    // Two walls each side of the gap, the outer ones overlapping the corners.
    for (const side of [-1, 1]) for (const k of [0, 1]) add(h, "wall_wood", at.x + 0.5 + side * (gap / 2 + 1.5 + 3 * k), y + 1.5, south, 0, team);
    h.run(100);
    return { gate: -1, shut: 0, open: 0 };
  }
  for (const o of [-4.5, 4.5]) add(h, "wall_wood", at.x + o, y + 1.5, south, 0, team);
  add(h, "gateway_wood", at.x, y + 3, south, 0, team);
  const shut = id("gate_wood"), gate = add(h, "gate_wood", at.x, y + h.reg.halfY[shut]!, south, 0, team);
  h.run(100);
  return { gate, shut, open: h.reg.opens[shut]! };
}

/** How one trip went. */
export interface Walked {
  /** What `go` answered: "" where he set off. */
  refused: string;
  arrived: boolean;
  why: string;
  fault: TripFault | null;
  /** Game seconds from the order to the trip's end. */
  seconds: number;
  /** The seconds at which he first stood still against something, and at which he next moved on: -1 where he never did. */
  stopped: number;
  moved: number;
  /** He flew some of it. */
  flew: boolean;
  /** The door named in the options stood open at some tick, and at the end. */
  opened: boolean;
  open: boolean;
}

const ends = new WeakMap<Harness, { arrived: boolean; why: string }[]>();

/**
 * Leads `s` to a place and runs the world until the trip ends, or `limit` game seconds pass. `door` is a door or gate to
 * watch, `each` runs every tick, and `after` runs once, that many ticks after he sets off.
 */
export function walk(h: Harness, s: ClientSession, to: Spot, o: TripOptions & { limit?: number; door?: number; each?: () => void; after?: [ticks: number, run: () => void] } = {}): Walked {
  const lead = h.host.led, c = h.client(s)!, ents = h.world.ents, structs = h.world.structs;
  let done = ends.get(h);
  if (!done) {
    const list: { arrived: boolean; why: string }[] = [];
    lead.onTrip.on((who, arrived, why) => void (who === c && list.push({ arrived, why })));
    ends.set(h, (done = list));
  }
  const out: Walked = { refused: "", arrived: false, why: "", fault: null, seconds: 0, stopped: -1, moved: -1, flew: false, opened: false, open: false };
  const took = lead.take(c);
  if (took !== "") throw new Error(`${s.name} cannot be led: ${took}`);
  const was = done.length, began = h.world.tick, e = c.ent;
  const shut = o.door === undefined ? 0 : structs.chunks[o.door >>> 16]!.kind[o.door & 0xffff]!;
  const isOpen = (): boolean => o.door !== undefined && structs.chunks[o.door >>> 16]!.kind[o.door & 0xffff] !== shut;
  out.refused = lead.go(c, to.x, to.y ?? NaN, to.z, o);
  out.fault = lead.fault(c);
  if (out.refused !== "") return out;
  let still = 0, x = ents.x[e]!, z = ents.z[e]!;
  for (let left = (o.limit ?? 60) * TICK_RATE; left > 0 && done.length === was; left--) {
    if (o.after && h.world.tick - began >= o.after[0]) {
      o.after[1]();
      o.after = undefined;
    }
    h.run(TICK_MS);
    o.each?.();
    out.flew ||= lead.flying(c);
    out.opened ||= isOpen();
    const gone = Math.hypot(ents.x[e]! - x, ents.z[e]! - z), t = (h.world.tick - began) / TICK_RATE;
    x = ents.x[e]!;
    z = ents.z[e]!;
    // A third of a second without a step is standing; a tick's step at a walk is 0.15 m.
    still = gone < 0.03 ? still + 1 : 0;
    if (still === 10 && out.stopped < 0) out.stopped = t - 10 / TICK_RATE;
    if (out.stopped >= 0 && out.moved < 0 && gone > 0.1) out.moved = t;
  }
  const end = done[was];
  out.seconds = (h.world.tick - began) / TICK_RATE;
  out.arrived = !!end?.arrived;
  out.why = end ? end.why : "the trip did not end";
  out.fault = lead.fault(c);
  out.open = isOpen();
  return out;
}
