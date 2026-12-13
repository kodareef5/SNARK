// More doors on a led body's way (server/led-doors.ts), each walked in and out: a door whose leaf swings toward him, an
// empty doorframe, a door on a raised floor. Then the trips that fail part way: he is never left with a door he opened
// standing open behind him. One door and one gate are in led-doors.test.ts.

import { expect, test } from "bun:test";
import { floor, walk } from "../fixtures/led-ways.ts";
import { hut, kindAt } from "../fixtures/wood-run.ts";
import { camp, id, pos, put, survivor } from "../kit/kit.ts";

test("A door on the far side of a hut is walked round to and opened from outside its swing", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const inside = { x: at.x, z: at.z + 12 }, own = hut(h, me.team, inside, true), c = h.client(ada)!;
    // The door stands in the wall at z + 3, and its leaf swings out toward where he comes from.
    let stood = 0;
    const each = () => {
      if (stood === 0 && kindAt(h, own.door) === own.open) stood = pos(h, ada).z - (inside.z + 3);
    };
    const went = walk(h, ada, inside, { fly: false, reach: 1, door: own.door, each });
    expect([went.refused, went.arrived, went.opened, went.open]).toEqual(["", true, true, false]);
    expect(stood).toBeGreaterThan(1.6);
    const back = walk(h, ada, { x: at.x, z: at.z + 24 }, { fly: false, reach: 1, door: own.door });
    expect([back.refused, back.arrived, back.opened, back.open]).toEqual(["", true, true, false]);
    expect(went.seconds + back.seconds).toBeLessThan(25);
    expect(h.host.led.passage(c)).toBeNull();
  } finally {
    h.host.shutdown();
  }
});

test("An empty doorframe is walked through, in and out", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const inside = { x: at.x, z: at.z + 12 }, own = hut(h, me.team, inside);
    h.world.structs.remove(own.door);
    h.run(100);
    const went = walk(h, ada, inside, { fly: false, reach: 1 });
    expect([went.refused, went.arrived]).toEqual(["", true]);
    expect(Math.hypot(pos(h, ada).x - inside.x, pos(h, ada).z - inside.z)).toBeLessThan(1.1);
    const back = walk(h, ada, at, { fly: false, reach: 1 });
    expect([back.refused, back.arrived]).toEqual(["", true]);
    expect(went.seconds + back.seconds).toBeLessThan(10);
  } finally {
    h.host.shutdown();
  }
});

test("A hut on a floor a metre up is entered by its door from the floor, and left", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    // A floor 12 m square, and on its north half a hut whose door faces south over three metres of open floor.
    const inside = { x: at.x, z: at.z + 15, y: 1 };
    floor(h, me.team, at.x, at.z + 12, 4, 1);
    const y = h.world.hf.heightAt(at.x, at.z), structs = h.world.structs;
    const add = (kind: string, x: number, up: number, z: number, yaw: number): number => structs.add(id(kind), x, y + 1 + up, z, yaw, me.team, 1000);
    for (const o of [-1.5, 1.5]) {
      add("wall_wood", inside.x + o, 1.5, inside.z + 3, 0);
      add("wall_wood", inside.x - 3, 1.5, inside.z + o, 16384);
      add("wall_wood", inside.x + 3, 1.5, inside.z + o, 16384);
    }
    add("wall_wood", inside.x + 1.5, 1.5, inside.z - 3, 0);
    add("doorframe_wood", inside.x - 1.5, 1.5, inside.z - 3, 0);
    const shut = id("door_wood"), door = add("door_wood", inside.x - 1.5, h.reg.halfY[shut]!, inside.z - 3, 0);
    h.run(100);
    const went = walk(h, ada, inside, { fly: false, reach: 1, door });
    expect([went.refused, went.arrived, went.opened, went.open]).toEqual(["", true, true, false]);
    expect(h.world.ents.y[h.ent(ada)]).toBeCloseTo(1, 1);
    const back = walk(h, ada, at, { fly: false, reach: 1, door });
    expect([back.refused, back.arrived, back.opened, back.open]).toEqual(["", true, true, false]);
    expect(went.seconds + back.seconds).toBeLessThan(25);
  } finally {
    h.host.shutdown();
  }
});

test("A door a tribe-mate holds shut ends the trip at the door, and the fault names it", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const bo = survivor(h, "bo", { at: { x: at.x + 6, z: at.z } });
    expect(h.say(ada, "tribe create Doors")[0]).toMatch(/Doors/);
    h.say(ada, "tribe invite bo");
    h.say(bo, "tribe accept");
    const inside = { x: at.x, z: at.z + 12 }, own = hut(h, me.team, inside), c = h.client(ada)!;
    // Bo stands where the leaf swings to. A door does not push its own tribe aside.
    put(h, bo, { x: inside.x - 2.1, z: inside.z - 2.2 });
    const went = walk(h, ada, inside, { fly: false, reach: 1, door: own.door });
    expect([went.refused, went.arrived, went.opened, went.open]).toEqual(["", false, false, false]);
    expect(went.why).toBe("he found no way there: a door on the way would not let him through");
    expect(went.fault).toEqual({ code: "barred", x: inside.x - 1.5, z: inside.z - 3, door: own.door });
    expect(went.seconds).toBeLessThan(10);
    expect(h.host.led.passage(c)).toBeNull();
  } finally {
    h.host.shutdown();
  }
});

test("A stranger standing inside his door does not keep it open behind him", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const inside = { x: at.x, z: at.z + 12 }, own = hut(h, me.team, inside);
    survivor(h, "bob", { at: { x: inside.x - 1.5, z: inside.z - 1.9 } });
    const went = walk(h, ada, inside, { fly: false, reach: 1, door: own.door });
    expect([went.refused, went.arrived, went.opened, went.open]).toEqual(["", true, true, false]);
  } finally {
    h.host.shutdown();
  }
});

test("A wall put up inside a door he has opened ends the trip with the door shut", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const inside = { x: at.x, z: at.z + 12 }, own = hut(h, me.team, inside);
    let walled = false;
    const each = () => {
      if (walled || kindAt(h, own.door) !== own.open) return;
      walled = true;
      h.world.structs.add(id("wall"), inside.x - 1.5, h.world.hf.heightAt(at.x, at.z) + 1.5, inside.z - 2.2, 0, 0, 1000);
    };
    const went = walk(h, ada, inside, { fly: false, reach: 1, door: own.door, each });
    expect([went.refused, went.arrived, went.opened, went.open, walled]).toEqual(["", false, true, false, true]);
    expect([went.why, went.fault]).toEqual(["he found no way there", { code: "unreachable", x: inside.x, z: inside.z }]);
    expect(pos(h, ada).z).toBeLessThan(inside.z - 3.4);
    expect(went.seconds).toBeLessThan(10);
  } finally {
    h.host.shutdown();
  }
});

test("Halted in a doorway he opened, he first shuts the door, then stands", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const inside = { x: at.x, z: at.z + 12 }, own = hut(h, me.team, inside), c = h.client(ada)!, lead = h.host.led;
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, inside.x, NaN, inside.z, { fly: false, reach: 1 })).toBe("");
    // The door's plane is at the hut's south wall. He is halted in it, not as the door opens.
    const plane = inside.z - 3;
    for (let left = 300; left > 0 && Math.abs(pos(h, ada).z - plane) > 0.2; left--) h.run(1000 / 30);
    expect([kindAt(h, own.door), Math.abs(pos(h, ada).z - plane) <= 0.2]).toEqual([own.open, true]);
    lead.halt(c);
    for (let left = 300; left > 0 && lead.passage(c); left--) h.run(1000 / 30);
    expect([lead.passage(c), kindAt(h, own.door)]).toEqual([null, own.shut]);
    expect(lead.has(c)).toBe(true);
    const still = pos(h, ada);
    expect(Math.abs(still.z - plane)).toBeGreaterThan(0.6);
    h.run(1000);
    expect(Math.hypot(pos(h, ada).x - still.x, pos(h, ada).z - still.z)).toBeLessThan(0.05);
  } finally {
    h.host.shutdown();
  }
});
