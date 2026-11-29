// What of another tribe's base a client is sent (server/sight-feed.ts): what stands in a shut room is not in a stranger's
// store until they can see in, then it comes without a building's sounds; what is placed inside after the door shuts
// again is not sent them; their tribe's own base, and the same base to its own tribe, is sent whole. A body in the room
// is left out of a stranger's view as its walls' insides are.
import { expect, test } from "bun:test";
import { askBuildPreview, previewLimit } from "../../client/core/build-limits.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { handleIndex } from "../../shared/ids.ts";
import { writeNew } from "../../shared/net/place.ts";
import { CMD_PLACE, PLACED_NONE, PLACED_SMALL, RESULT_LIMIT } from "../../shared/net/protocol.ts";
import { makeVerdict } from "../../shared/world/lattice/place.ts";
import { freePose } from "../../shared/world/snap.ts";
import { Found } from "../../shared/world/structures.ts";
import { builder } from "../fixtures/build.ts";
import { camp, record, put, survivor } from "../kit/kit.ts";
import { field } from "../kit/places.ts";
import { house } from "../fixtures/house.ts";

const TRIBE = 999_005;

/** A camp on the field with a shut house of 3 by 3 cells at (140, 140), its door south, a box in it, of a tribe nobody is in. */
function shutHouse() {
  const c = camp({ place: field() });
  const { h } = c;
  const b = house(h.world.structs, 0, 140, 140, TRIBE);
  b.room(0, 0, 3, { s: (k) => (k === 1 ? "doorframe_stone" : null) });
  b.put("door_stone", 3, 0, 0, 0);
  const crate = h.reg.index.get("core:storage_box") ?? h.reg.index.get("core:crate")!;
  // On the floor: a box set over it is not held up, and falls.
  const floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
  const box = h.world.structs.add(crate, 144.5, floor + h.reg.halfY[crate]!, 144.5, 0, TRIBE, 100);
  // The test's first survivor is an admin, who is sent everything: here she is a stranger.
  h.client(c.ada)!.admin = false;
  return { ...c, b, crate, box, floor };
}

/** Takes `s` to `spot` on the ground, as an admin's teleport does, without making it one. */
function go(h: Parameters<typeof put>[0], s: Parameters<typeof put>[1], spot: { x: number; z: number; y?: number }): void {
  const e = h.client(s)!.ent;
  h.world.ents.setPosition(e, spot.x, spot.y ?? h.world.hf.heightAt(spot.x, spot.z), spot.z);
  h.world.history.discontinuity(e);
  h.run(100);
}

/** Whether the client's store holds a piece of `kind` at `ref`'s slot. */
const holds = (s: { world: { structs: { chunks: readonly ({ kind: Uint16Array } | null)[] } } | null }, ref: number, kind: number): boolean =>
  s.world!.structs.chunks[Math.floor(ref / 65536)]?.kind[ref & 0xffff] === kind;

test("a stranger's preview and refusal leave out the boxes behind a shut wall", () => {
  const { h, sessions, at, hold, structs } = builder();
  const ada = sessions[0]!;
  hold(ada, "pillar");
  h.say(ada, "setting MaxStructuresInSmallRadius 1");
  h.client(ada)!.admin = false;
  const pillar = h.reg.index.get("core:pillar_wood")!, crate = h.reg.index.get("core:storage_box")!;
  const verdict = makeVerdict(), pose = verdict.pose;
  freePose((x, z) => h.world.hf.heightAt(x, z), h.reg, pillar, at.x, at.z + 4, 0, 0, pose);
  const x = pose.x / STRUCT_UNITS, y = pose.y / STRUCT_UNITS, z = pose.z / STRUCT_UNITS;
  const room = house(structs, at.y, x - 1.5, z + 0.75, TRIBE);
  // A room with a slab floor leaves the ground outside clear of enemy foundations.
  const floor = room.put("ceiling_stone", 1, 1, 0, 0);
  const wall = room.put("wall_stone", 1, 0, 0, 0);
  room.put("wall_stone", 1, 2, 0, 0);
  room.put("wall_stone", 0, 1, 0, 9);
  room.put("wall_stone", 2, 1, 0, 9);
  room.put("ceiling_stone", 1, 1, 4, 0);
  const t = structs.chunks[Math.floor(floor / 65536)]!, s = floor & 0xffff;
  const boxY = t.y[s]! + h.reg.halfY[t.kind[s]!]! + h.reg.halfY[crate]!;
  const boxes = Array.from({ length: 6 }, () => structs.add(crate, x, boxY, z + 1.5, 0, TRIBE, 100));
  askBuildPreview(ada, pillar, x, y, z, 0, h.now);
  h.run(150);
  askBuildPreview(ada, pillar, x, y, z, 0, h.now);
  h.run(1200);
  expect(holds(ada, wall, h.reg.index.get("core:wall_stone")!)).toBe(true);
  expect(boxes.every(ref => holds(h, ref, crate))).toBe(true);
  expect(boxes.every(ref => !holds(ada, ref, crate))).toBe(true);
  expect(ada.buildPreview.seq).toBeGreaterThan(0);
  expect(ada.buildPreview.detail).toBe(PLACED_NONE);
  expect(previewLimit(ada, ada.world!.structs, pillar, x, y, z, null, verdict, new Found())).toBe(false);
  structs.add(crate, x - 1.5, at.y + h.reg.halfY[crate]!, z, 0, ada.tribe.team, 100);
  structs.add(crate, x + 1.5, at.y + h.reg.halfY[crate]!, z, 0, 0, 100);
  h.run(1200);
  expect([ada.buildPreview.detail, ada.buildPreview.a, ada.buildPreview.b]).toEqual([PLACED_SMALL, 2, 1]);
  const reply: number[] = [];
  ada.onPlaced = p => reply.push(p.code, p.detail, p.a, p.b);
  ada.command(CMD_PLACE, w => writeNew(w, 0, pose.x, pose.z, 0));
  h.run(200);
  expect(reply).toEqual([RESULT_LIMIT, PLACED_SMALL, 2, 1]);
  record(h, ada).team = 0;
  h.run(200);
  expect([ada.buildPreview.detail, ada.buildPreview.a]).toEqual([PLACED_SMALL, 1]);
  h.host.shutdown();
});

test("a stranger holds the walls of a shut house and not what is in it, until its door opens", () => {
  const { h, ada, b, crate, box, floor } = shutHouse();
  go(h, ada, { x: 144.5, z: 128 });
  h.run(2000);
  const wall = b.at("wall_stone", 1, 0, 0, 0);
  expect(holds(ada, wall, h.world.structs.chunks[Math.floor(wall / 65536)]!.kind[wall & 0xffff]!)).toBe(true);
  expect(holds(ada, box, crate)).toBe(false);
  // The door opens: the box comes, and the client hears no box set down.
  const heard: number[] = [];
  ada.onStructure = (_was, kind) => void heard.push(kind);
  const door = b.at("door_stone", 3, 0, 0, 0);
  h.world.structs.remove(door);
  b.put("door_open_stone", 3, 0, 0, 0);
  h.run(1000);
  expect(holds(ada, box, crate)).toBe(true);
  expect(heard).not.toContain(crate);
  // Shut again, a second box set inside is not sent.
  h.world.structs.remove(b.at("door_open_stone", 3, 0, 0, 0));
  b.put("door_stone", 3, 0, 0, 0);
  h.run(500);
  const second = h.world.structs.add(crate, 146, floor + h.reg.halfY[crate]!, 146, 0, TRIBE, 100);
  h.run(1000);
  expect([holds(ada, box, crate), holds(ada, second, crate)]).toEqual([true, false]);
  expect(h.host.sight.stats.withheld).toBeGreaterThan(0);
});

test("the house's own tribe is sent all of it, and a stranger behind the house nothing inside though the door is open", () => {
  const { h, ada, b, crate, box } = shutHouse();
  const bea = survivor(h, "bea");
  record(h, bea).team = TRIBE;
  go(h, bea, { x: 144.5, z: 170 });
  go(h, ada, { x: 144.5, z: 172 });
  h.world.structs.remove(b.at("door_stone", 3, 0, 0, 0));
  b.put("door_open_stone", 3, 0, 0, 0);
  h.run(2000);
  expect([holds(bea, box, crate), holds(ada, box, crate)]).toEqual([true, false]);
  // Round to the door's side, she sees in.
  go(h, ada, { x: 144.5, z: 125 });
  h.run(1500);
  expect(holds(ada, box, crate)).toBe(true);
});

test("a survivor hiding in a shut room is not in a stranger's view until the door opens", () => {
  const { h, ada, b, floor } = shutHouse();
  const cid = survivor(h, "cid");
  record(h, cid).team = TRIBE;
  go(h, cid, { x: 143, z: 143, y: floor + 0.01 });
  go(h, ada, { x: 144.5, z: 128 });
  h.run(1000);
  const sees = (): boolean => {
    const seen = new RemoteSample();
    ada.sampleRemote(seen);
    return [...seen.id.subarray(0, seen.count)].includes(handleIndex(cid.ownHandle));
  };
  expect(sees()).toBe(false);
  h.world.structs.remove(b.at("door_stone", 3, 0, 0, 0));
  b.put("door_open_stone", 3, 0, 0, 0);
  h.run(1000);
  expect(sees()).toBe(true);
});

test("an admin turned to a stranger's sight lets go of what is in a shut room, and gets it back turned again", () => {
  const { h, ada, box, crate } = shutHouse();
  h.client(ada)!.admin = true;
  go(h, ada, { x: 144.5, z: 128 });
  h.run(1500);
  expect(holds(ada, box, crate)).toBe(true);
  expect(h.say(ada, "sight stranger").at(-1)).toContain("as a stranger");
  h.run(3000);
  expect(holds(ada, box, crate)).toBe(false);
  expect(h.say(ada, "sight all").at(-1)).toBe("sent everything");
  h.run(1500);
  expect(holds(ada, box, crate)).toBe(true);
});
