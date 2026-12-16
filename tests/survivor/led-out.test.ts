import { test, expect } from "bun:test";
import { BAR_AFTER, Headway, SEARCH_AFTER } from "../../server/ee/headway.ts";
import { isolated, FloorSearch, OUT_LIMIT } from "../../server/led-out.ts";
import { LedWays } from "../../server/led-route.ts";
import { floor, slope, walk } from "../fixtures/led-ways.ts";
import { hut } from "../fixtures/wood-run.ts";
import { camp, id, record, survivor } from "../kit/kit.ts";

test("Walking in a circle and restarting work cannot buy another three minutes", () => {
  const h = new Headway(), here = { x: 3, y: 20, z: 4 };
  h.sample(0, here, false);
  expect(h.failed(0, here, 12, 1, true)).toBe(false);
  h.sample(SEARCH_AFTER - 1, { ...here, x: 7 }, false);
  expect(h.force(SEARCH_AFTER - 1)).toBe(false);
  h.sample(SEARCH_AFTER, here, true);
  expect(h.force(SEARCH_AFTER)).toBe(true);
  expect([h.routed, h.moved, h.productive]).toEqual([SEARCH_AFTER, SEARCH_AFTER, 0]);
  expect(h.failed(SEARCH_AFTER, here, 12, 1, true)).toBe(false);
  expect(h.failed(BAR_AFTER, here, 12, 1, true)).toBe(false);
  expect(h.avoids(BAR_AFTER, 13, 1)).toBe(true);
  expect(h.avoids(BAR_AFTER, 13, 12)).toBe(false);
  expect(h.failed(BAR_AFTER + SEARCH_AFTER, here, 13, 12, true)).toBe(true);
  h.gain(BAR_AFTER + SEARCH_AFTER);
  expect(h.force(BAR_AFTER + SEARCH_AFTER + 1)).toBe(false);
  expect(h.failed(BAR_AFTER + SEARCH_AFTER + 1, here, 12, 1, true)).toBe(false);
  expect(h.failed(BAR_AFTER * 3, here, 12, 1, false)).toBe(false);
});

test("Assistance is barred at both ends near people and player buildings", () => {
  const { h, ada, at } = camp({ host: { wild: false } });
  try {
    expect(isolated(h.world, h.ent(ada), at.x, at.z)).toBeTrue();
    const guest = survivor(h, "bob", { at: { x: at.x + 8, z: at.z } });
    expect(isolated(h.world, h.ent(ada), at.x, at.z)).toBeFalse();
    const e = h.ent(guest);
    h.world.ents.setPosition(e, at.x + 152, at.y!, at.z);
    h.run(100);
    expect(isolated(h.world, h.ent(ada), at.x, at.z)).toBeTrue();
    expect(isolated(h.world, h.ent(ada), at.x + 8, at.z)).toBeFalse();
    hut(h, record(h, guest).team, { x: at.x, z: at.z + 12 });
    expect(isolated(h.world, h.ent(ada), at.x, at.z)).toBeFalse();
  } finally {
    h.host.shutdown();
  }
});

test("The fallback searches a ramp in slices and honours a locked door", () => {
  const { h, ada, at, me } = camp({ host: { wild: false } });
  try {
    const w = h.world, c = h.client(ada)!, e = c.ent, p = w.reg.tamedMove[w.ents.kind[e]!]!;
    const { x, z } = at, y = w.hf.heightAt(x, z);
    const route = (ways: LedWays, from: number, gx: number, gy: number, gz: number) => {
      const search = new FloorSearch(w, ways.room({ c, closed: new Set() }),
        { x, y, z: from }, p, p.stepUp, gx, gz, gy, true, false, h.host.survival.walkOff(me, p.gravity));
      let path = search.slice();
      while (!path) path = search.slice();
      expect(search.searched).toBeLessThanOrEqual(OUT_LIMIT);
      return path;
    };
    const open = new LedWays(w, { mayPass: () => true }, 32);
    const locked = new LedWays(w, null, 32);
    hut(h, me.team, { x, z: z + 12 });
    expect(route(locked, z + 12, x, y, z)).toHaveLength(0);
    expect(route(open, z + 12, x, y, z).length).toBeGreaterThan(2);
    floor(h, me.team, x, z - 4.5, 1, 1.5);
    slope(h, me.team, x, z - 4.5, 1, 1.5);
    const up = route(open, z - 9.5, x, y + 1.5, z - 4.5);
    expect(up.some(v => v.y > y && v.y < y + 1.5)).toBeTrue();
  } finally {
    h.host.shutdown();
  }
});

test("He steps down off a mortar under a low ceiling between the forge and a wall", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const { ents, structs, hf } = h.world, { x, z } = at, y = hf.heightAt(x, z) + 1;
    const add = (piece: string, dx: number, dy: number, dz: number, yaw = 0) =>
      structs.add(id(piece), x + dx, y + dy, z + dz, yaw, me.team, 2000);
    floor(h, me.team, x, z - 2, 5, 1);
    add("mortar", -0.14, 0.25, 0.42);
    add("forge", 1.21, 0.85, 0.27);
    add("wall_wood", -0.94, 1.5, -0.43, 16384);
    add("wall_wood", 0.56, 1.5, 1.07);
    add("ceiling_wood", 0, 2.75, 0);
    const e = h.ent(ada);
    ents.setPosition(e, x, y + 0.5, z);
    h.run(200);
    expect(ents.y[e]!).toBeGreaterThan(y + 0.4);
    const went = walk(h, ada, { x, y, z: z - 6 }, { fly: false, limit: 10 });
    expect(went.arrived).toBeTrue();
    expect(ents.y[e]!).toBeCloseTo(y, 1);
  } finally {
    h.host.shutdown();
  }
});

test("A low roof with just a centimetre of spare height still permits a level step out", () => {
  const { h, ada, at, me } = camp({ host: { wild: false } });
  try {
    const w = h.world, c = h.client(ada)!, p = w.reg.tamedMove[w.ents.kind[c.ent]!]!;
    const { x, z } = at, y = w.hf.heightAt(x, z) + 1;
    floor(h, me.team, x, z, 3, 1);
    const roof = id("ceiling_wood");
    w.structs.add(roof, x, y + p.height + .01 + w.reg.halfY[roof]!, z, 0, me.team, 2000);
    const search = new FloorSearch(w, w, { x, y, z }, p, p.stepUp, x + 3, z, y, true, false, 3);
    let path = search.slice();
    while (!path) path = search.slice();
    expect(path.at(-1)?.x).toBeGreaterThan(x + 2);
    expect(path.every(a => Math.abs(a.y - y) < .01)).toBeTrue();
  } finally {
    h.host.shutdown();
  }
});

test("A metre-high platform has a walkable landing under its lip", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const w = h.world, e = h.ent(ada), p = w.reg.tamedMove[w.ents.kind[e]!]!;
    const { x, z } = at, y = w.hf.heightAt(x, z);
    floor(h, me.team, x, z, 1, 1);
    const search = new FloorSearch(w, w, { x, y: y + 1, z }, p, p.stepUp, x + 6, z, y, false, false, 2);
    let path = search.slice();
    while (path === null) path = search.slice();
    expect(path.at(-1)?.y).toBeCloseTo(y, 1);
  } finally { h.host.shutdown(); }
});
