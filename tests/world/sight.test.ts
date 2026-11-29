// What of a base a stranger sees into (server/sight.ts): through a hole from its side and not from behind the base,
// through a window, through an open door and not a shut one, not over a hill, into a second room only along a line
// through both doors, and through any open door from a few metres whatever the line.
import { expect, test } from "bun:test";
import { Sight, type Eye } from "../../server/sight.ts";
import type { BaseRegions } from "../../shared/world/lattice/regions.ts";
import { house } from "../fixtures/house.ts";
import { flatWorld } from "../fixtures/world.ts";

/** A flat world 256 m a side with a base on it, and a sight that sees through a leaf. */
function world() {
  const w = flatWorld(4);
  const b = house(w.structs);
  const leaf = (ref: number): boolean => w.reg.forms!.def[w.structs.chunks[Math.floor(ref / 65536)]?.kind[ref & 0xffff] ?? 0]?.layer === "leaf";
  return { w, b, sight: new Sight(w, leaf) };
}
const eye = (x: number, z: number, y = 1.7): Eye => ({ x, y, z });
const seen = (sight: Sight, e: Eye, r: BaseRegions): number[] => [...sight.rooms(e, r, new Uint8Array(0)).subarray(0, r.rooms)];

// The house's room of 3 by 3 cells spans x and z from 100 to 109; its middle is (104.5, 104.5).

test("a hole blown in a wall shows the room from its side, not from behind the house", () => {
  const { b, sight } = world();
  b.room(0, 0, 3);
  const r = b.regions();
  expect(seen(sight, eye(104.5, 80), r)).toEqual([0]);
  b.structs.remove(b.at("wall_stone", 3, 0, 0, 0));
  r.syncChunk(b.structs, Math.floor(b.at("wall_stone", 1, 0, 0, 0) / 65536));
  r.step();
  // From the south, 20 m off, in line with the hole; and from the east, past the plane of the south wall; and from the
  // north, behind the house. A glance along the wall from outside it does see in, through the hole's edge.
  expect(seen(sight, eye(101.5, 80), r)).toEqual([1]);
  expect(seen(sight, eye(130, 102), r)).toEqual([0]);
  expect(seen(sight, eye(130, 98), r)).toEqual([1]);
  expect(seen(sight, eye(104.5, 130), r)).toEqual([0]);
  // From a plane 60 m up over the house's north side the walls and roof are in the way.
  expect(seen(sight, eye(104.5, 125, 60), r)).toEqual([0]);
});

test("a window shows the room from its side; a hill in the way hides it", () => {
  const { w, b, sight } = world();
  b.room(0, 0, 3, { e: (c) => (c === 1 ? "windowframe_stone" : null) });
  const r = b.regions();
  expect(seen(sight, eye(140, 104.5), r)).toEqual([1]);
  expect(seen(sight, eye(70, 104.5), r)).toEqual([0]);
  // A ridge 6 m high across the line, 20 m out.
  const hf = w.hf;
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) if (Math.abs(i * hf.cell - 125) < 3) hf.setSample(i, j, 6);
  expect(seen(sight, eye(140, 104.5), r)).toEqual([0]);
});

test("a shut door hides the room and an open one shows it", () => {
  const { b, sight } = world();
  b.room(0, 0, 3, { s: (c) => (c === 1 ? "doorframe_stone" : null) });
  b.put("door_stone", 3, 0, 0, 0);
  const r = b.regions();
  expect(seen(sight, eye(104.5, 85), r)).toEqual([0]);
  const door = b.at("door_stone", 3, 0, 0, 0);
  b.structs.remove(door);
  b.put("door_open_stone", 3, 0, 0, 0);
  r.syncChunk(b.structs, Math.floor(door / 65536));
  r.step();
  expect(seen(sight, eye(104.5, 85), r)).toEqual([1]);
});

test("a room behind an inner door shows only along a line through both doors", () => {
  const { b, sight } = world();
  // Room A of 2 by 2 cells from (100, 100) with its door south; room B east of it, through an open inner door.
  b.room(0, 0, 2, { s: (c) => (c === 0 ? "doorframe_stone" : null), e: (c) => (c === 0 ? "doorframe_stone" : null) });
  b.room(2, 0, 2, { w: () => "-" });
  const r = b.regions();
  expect(r.rooms).toBe(2);
  const a = r.roomAt(101.5, 1, 101.5), bRoom = r.roomAt(107.5, 1, 101.5);
  const at = (e: Eye): number[] => {
    const s = seen(sight, e, r);
    return [s[a]!, s[bRoom]!];
  };
  // Straight south of the outer door, 12 m off: A, and B is out of line through the inner door, which faces east.
  expect(at(eye(101.5, 88))).toEqual([1, 0]);
  // Off to the south-west, on the line through the outer door's middle and the inner door's.
  expect(at(eye(86.5, 95))).toEqual([1, 1]);
});

test("a few metres from an open doorway an eye sees through it whatever the line", () => {
  const { b, sight } = world();
  b.room(0, 0, 3, { s: (c) => (c === 1 ? "doorframe_stone" : null) });
  const r = b.regions();
  // Beside the doorway, almost along the wall: no line reaches the doorway's points past its own frame.
  expect(seen(sight, eye(108, 99.6), r)).toEqual([1]);
  // Inside the room it is in it.
  expect(seen(sight, eye(104.5, 104.5), r)).toEqual([1]);
});
