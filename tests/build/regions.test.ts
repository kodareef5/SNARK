// A base's closed rooms and their openings (shared/world/lattice/regions.ts), on a real store: a room is what its walls
// close with every window and doorway shut, its openings are portals, and a blown wall leaves a breach into the room.
import { expect, test } from "bun:test";
import { BaseRooms } from "../../server/base-rooms.ts";
import { OUTSIDE, PORTAL_BREACH, PORTAL_DOOR, PORTAL_WINDOW, type Portal } from "../../shared/world/lattice/regions.ts";
import { house as base } from "../fixtures/house.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const K = (name: string): number => reg.index.get(`core:${name}`)!;

const kinds = (ps: readonly Portal[]): number[] => ps.map((p) => p.what).sort();

test("a sealed room is one room with no portals, its inside pieces in it and its walls shell", () => {
  const b = base();
  b.room(0, 0, 3);
  const box = b.structs.add(K("storage_box") ?? K("crate"), 104.5, 1, 104.5, 0, 7, 100);
  const r = b.regions();
  expect([r.rooms, r.portals.length]).toEqual([1, 0]);
  // The middle of the room is in it; a point outside the walls and one over the roof are not.
  expect([r.roomAt(104.5, 1.5, 104.5), r.roomAt(110, 1.5, 104.5), r.roomAt(104.5, 6, 104.5)]).toEqual([0, OUTSIDE, OUTSIDE]);
  // Every keyed piece touches outside air: a one-room box is all shell. The box is no row of the frame.
  expect(box).toBeGreaterThanOrEqual(0);
  const refs: number[] = [];
  for (const c of b.structs.held) { const t = b.structs.chunks[c]!; for (let s = 0; s < t.high; s++) if (t.kind[s] !== 0 && t.fr![s] === b.frame()) refs.push(c * 65536 + s); }
  expect(refs.every((ref) => r.shell(ref))).toBe(true);
});

test("a doorway and a window are portals out of the room, the doorway open until its door hangs", () => {
  const b = base();
  b.room(0, 0, 3, { s: (c) => (c === 1 ? "doorframe_stone" : null), e: (c) => (c === 1 ? "windowframe_stone" : null) });
  let r = b.regions();
  expect(r.rooms).toBe(1);
  expect(kinds(r.portals)).toEqual([PORTAL_DOOR, PORTAL_WINDOW].sort());
  const door = r.portals.find((p) => p.what === PORTAL_DOOR)!;
  expect([door.open, [door.front, door.back].sort()]).toEqual([true, [OUTSIDE, 0].sort()]);
  b.put("door_stone", 3, 0, 0, 0);
  r = b.regions();
  expect(r.portals.find((p) => p.what === PORTAL_DOOR)!.open).toBe(false);
  expect(r.portals.find((p) => p.what === PORTAL_WINDOW)!.open).toBe(true);
});

test("a wall blown out leaves a breach into the room, which stays a room; a wall set there again closes it", () => {
  const b = base();
  b.room(0, 0, 3);
  let r = b.regions();
  const wall = b.at("wall_stone", 3, 0, 0, 0);
  expect(wall).toBeGreaterThanOrEqual(0);
  b.structs.remove(wall);
  expect(r.syncChunk(b.structs, Math.floor(wall / 65536))).toBe(true);
  expect(r.step()).toBe(true);
  expect([r.rooms, kinds(r.portals)]).toEqual([1, [PORTAL_BREACH]]);
  const hole = r.portals[0]!;
  expect([hole.open, [hole.front, hole.back].sort()]).toEqual([true, [OUTSIDE, 0].sort()]);
  // The hole faces out of the south side.
  expect(Math.abs(hole.nz)).toBeCloseTo(1, 5);
  b.put("wall_stone", 3, 0, 0, 0);
  expect(r.sync(b.structs)).toBe(true);
  r.step();
  expect([r.rooms, r.portals.length, r.breachCount]).toEqual([1, 0, 0]);
  // Without the breach kept, the room would be open air: a base with no walls is no room at all.
  const open = base();
  open.room(0, 0, 2, { s: () => "-", n: () => "-", w: () => "-", e: () => "-" });
  expect(open.regions().rooms).toBe(0);
});

test("an interrupted flood catches up and the next one starts small again", () => {
  const b = base();
  b.room(0, 0, 33, { s: i => i === 0 ? "-" : null });
  const rooms = new BaseRooms(b.structs, reg), fr = b.frame(), region = rooms.of(fr)!;
  expect(region.rooms).toBe(0);
  b.put("wall_stone", 1, 0, 0, 0);
  rooms.step();
  expect(rooms.pending(fr)).toBe(true);
  b.put("wall_stone", 3, 0, 4, 0);
  rooms.step();
  expect([rooms.pending(fr), region.rooms]).toEqual([false, 1]);
  b.put("wall_stone", 5, 0, 4, 0);
  rooms.step();
  expect(rooms.pending(fr)).toBe(true);
  rooms.step();
  expect(rooms.pending(fr)).toBe(false);
});

test("a closing wall finishes its flood while roof pieces keep falling", () => {
  const b = base();
  b.room(0, 0, 4, { s: (i) => i === 0 ? "-" : null });
  const r = b.regions();
  expect(r.rooms).toBe(0);
  b.put("wall_stone", 1, 0, 0, 0);
  r.sync(b.structs);
  // Sixteen faces and sixteen cells, in four slices with a new breach before each.
  for (let i = 0; i < 4; i++) {
    b.structs.remove(b.at("ceiling_stone", 2 * i + 1, 1, 4, 0));
    r.sync(b.structs);
    expect(r.step(8)).toBe(i === 3);
  }
  expect([r.rooms, r.breachCount, r.openToSky()[0]]).toEqual([1, 4, 1]);
  for (let i = 0; i < 4; i++) b.put("ceiling_stone", 2 * i + 1, 1, 4, 0);
  r.sync(b.structs);
  r.step();
  expect([r.rooms, r.breachCount, r.openToSky()[0]]).toEqual([1, 0, 0]);
});

test("two rooms through an inner door: the wall between belongs to both, the door is a portal between them", () => {
  const b = base();
  b.room(0, 0, 2, { e: (c) => (c === 0 ? "doorframe_stone" : null) });
  b.room(2, 0, 2, { w: () => "-", s: (c) => (c === 0 ? "doorframe_stone" : null) });
  const r = b.regions();
  expect(r.rooms).toBe(2);
  const inner = r.portals.find((p) => p.front !== OUTSIDE && p.back !== OUTSIDE)!;
  const outer = r.portals.find((p) => p.front === OUTSIDE || p.back === OUTSIDE)!;
  expect([inner.what, outer.what]).toEqual([PORTAL_DOOR, PORTAL_DOOR]);
  // The middle wall's second cell is in both rooms.
  const between = b.at("wall_stone", 4, 3, 0, 9);
  expect(r.roomsOf(between, []).sort()).toEqual([0, 1]);
  expect(r.shell(between)).toBe(false);
});

test("a base keeps up with pieces as they come and go, as a fresh one finds it", () => {
  const b = base();
  b.room(0, 0, 4, { s: (c) => (c === 2 ? "doorframe_stone" : null) });
  const kept = b.regions();
  const fresh = (): string => {
    const r = b.regions();
    return JSON.stringify([r.rooms, kinds(r.portals)]);
  };
  // An inner wall splits it in two.
  for (let c = 0; c < 4; c++) b.put("wall_stone", 4, 2 * c + 1, 0, 9);
  kept.sync(b.structs);
  kept.step();
  expect(JSON.stringify([kept.rooms, kinds(kept.portals)])).toBe(fresh());
  expect(kept.rooms).toBe(2);
});
