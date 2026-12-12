import { expect, test } from "bun:test";
import { TICK_RATE, chunkAt } from "../../shared/coords.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { makeVerdict, validate, type Site } from "../../shared/world/lattice/place.ts";
import { OUTSIDE } from "../../shared/world/lattice/regions.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { house, keyOf } from "../fixtures/house.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

/** Each builder adds a supported wall once a second. They take turns on a single base. */
function construction(builders: number): void {
  const map = writeMap(flatMap(10, { spawns: [{ name: "West", x: 40, z: 40, yaw: 0 }] }));
  const h = new Harness({}, 1, 60, { map });
  try {
    const ada = h.join("ada");
    h.run(1000);
    h.client(ada)!.admin = false;
    const { structs, hf } = h.world, team = 999, edge = 318.75;
    const base = house(structs, 0, edge, edge, team);
    // The floor at the open corner reaches a neighbouring chunk with no keyed rows.
    base.room(0, 0, 88, { s: i => i === 0 ? "-" : null });
    for (let i = 2; i < 88; i += 2) for (let j = 0; j < 88; j++) base.put("wall_stone", 2 * i, 2 * j + 1, 0, 9);
    // Cross walls bring the supported single-storey building to 20,000 pieces.
    for (let i = 0; i < 377; i++) base.put("wall_stone", 2 * (i % 88) + 1, 100 + 2 * Math.floor(i / 88), 0, 0);
    const x = 319.5, kind = h.reg.index.get("core:turret_auto")!;
    // Another of the same kind stands outdoors in the same chunk, visible on both maps.
    structs.add(kind, 304, h.reg.halfY[kind]!, 304, 0, team, 100);
    const ask = (): void => ada.askFar(1024);
    h.run(12000, ask);
    // Place just before the public sweep, when the room cannot yet have settled.
    while (h.world.tick % TICK_RATE !== TICK_RATE - 1) h.run(16, ask);
    const fr = base.frame(), rooms = h.host.baseRooms, region = rooms.of(fr)!;
    const floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
    const fixture = () => structs.add(kind, x, floor + h.reg.halfY[kind]!, x, 0, team, 100);
    expect(region.pieces).toBe(20000);
    expect(region.roomAt(x, floor + 0.2, x)).toBe(OUTSIDE);
    const { support, limits } = h.host.build;
    const site: Site = {
      structs, tables: h.reg, heightAt: (x, z) => hf.heightAt(x, z),
      standsAt: (k, f, a, b) => support.standsAt(k, f, a, b),
      full: (k, x, y, z, f, out) => limits.full(k, x, y, z, f, team, out),
    };
    const verdict = makeVerdict(), wall = h.reg.index.get("core:wall_stone")!;
    const place = (i: number, level: number, j = 0, own = 0) => {
      const key = keyOf("wall_stone", i, j, level, own);
      const code = validate(site, wall, team, fr, ...key, edge + 1.5 * i, floor + level * 0.75 + 1.6, edge + 1.5 * j - 2, verdict);
      expect(code, `wall at ${i}, ${j}, level ${level}`).toBe(RESULT_OK);
      return base.put("wall_stone", i, j, level, own);
    };
    // Count only cells along the parapet, never an unrelated update elsewhere on the map.
    const front = (store: typeof ada.far | typeof ada.tactical) => {
      let sum = 0;
      for (let x = 322; x < 416; x += 4) sum += store.cellAt(x, edge) & 255;
      return sum;
    };
    const feeds = [ada.far, ada.tactical].map(store => ({ store, last: front(store), updates: [] as number[] }));
    for (const { store, last } of feeds) {
      expect(last).toBeGreaterThan(0);
      expect(store.cellAt(304, 304)).toBeGreaterThan(0);
    }
    const start = h.world.tick;
    let placed = 0, seal = -1, inside = -1, settled = 0, longest = 0, leaks = 0, breached = false;
    const frame = () => {
      ask();
      const tick = h.world.tick - start;
      if (placed < 30 * builders && tick === Math.ceil(placed * TICK_RATE / builders)) {
        const other = placed % builders, second = Math.floor(placed / builders);
        if (other) place(4 * other, 4, 2 * second + 1, 9);
        else if (second === 1 || second === 15) {
          if (second === 15) {
            expect(region.roomAt(x, floor + 0.2, x)).not.toBe(OUTSIDE);
            expect(region.breachCount).toBe(1);
          }
          seal = place(1, 0);
          if (inside >= 0) expect(structs.remove(inside)).toBe(true);
          inside = fixture();
        } else place(2 * second + 5, 4);
        placed++;
      }
      if (tick >= 14 * TICK_RATE && !breached) {
        expect(structs.remove(seal)).toBe(true);
        breached = true;
      }
      longest = Math.max(longest, tick - settled);
      if (!rooms.pending(fr)) settled = tick;
      for (const feed of feeds) {
        const now = front(feed.store);
        if (now !== feed.last) {
          expect(now).toBeGreaterThan(feed.last);
          feed.updates.push(tick);
        }
        feed.last = now;
        if (feed.store.cellAt(x, x)) leaks++;
      }
    };
    frame();
    h.run(30000, frame);
    expect(longest).toBeGreaterThan(1);
    expect(longest).toBeLessThanOrEqual(TICK_RATE);
    expect([placed, leaks]).toEqual([30 * builders, 0]);
    expect([region.pieces, region.breachCount]).toEqual([20000 + placed - 1, 0]);
    expect(region.roomAt(x, floor + 0.2, x)).not.toBe(OUTSIDE);
    expect(structs.chunks[Math.floor(inside / 65536)]?.kind[inside & 0xffff]).toBe(kind);
    for (const { updates, store } of feeds) {
      expect(store.cellAt(304, 304)).toBeGreaterThan(0);
      expect(updates.length).toBeGreaterThanOrEqual(5);
      let previous = 0;
      for (const tick of [...updates, 30 * TICK_RATE]) {
        expect(tick - previous).toBeLessThanOrEqual(6 * TICK_RATE);
        previous = tick;
      }
    }
  } finally {
    h.host.shutdown();
  }
}

test("both public maps keep up with building on a 20,000-piece base", () => construction(1));
test("five builders raise one shared roof while a private room stays hidden", () => construction(5));
test("ten builders keep a changing roof visible on both maps", () => construction(10));
test("a wall every tick keeps both public maps current and private rooms hidden", () => construction(TICK_RATE));

test("the far roof keeps shrinking through a raid without exposing a shut room", () => {
  const map = writeMap(flatMap(8, { spawns: [{ name: "West", x: 40, z: 40, yaw: 0 }] }));
  const h = new Harness({}, 1, 60, { map });
  try {
    const ada = h.join("ada");
    h.run(1000);
    h.client(ada)!.admin = false;
    const { structs, dims } = h.world;
    const base = house(structs, 0, 318.75, 318.75, 999);
    // 3,136 faces and as many air cells take four flood slices.
    base.room(0, 0, 56, { s: (i) => i === 0 ? "-" : null });
    // Each pair of columns has a supporting wall, so breaking one slab leaves the rest standing.
    for (let i = 2; i < 56; i += 2) for (let j = 0; j < 56; j++) base.put("wall_stone", 2 * i, 2 * j + 1, 0, 9);
    const x = 319.5, kind = h.reg.index.get("core:turret_auto")!;
    const floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
    const fixture = (): number => structs.add(kind, x, floor + h.reg.halfY[kind]!, x, 0, 999, 100);
    let inside = -1;
    const ask = (): void => ada.askFar(1024);
    h.run(4000, ask);
    const rooms = h.host.baseRooms;
    const region = rooms.of(base.frame())!;
    expect(region.roomAt(x, floor + 0.2, x)).toBe(OUTSIDE);
    const chunk = chunkAt(dims, 344, 344);
    const heights = (): number => ada.far.chunks.get(chunk)!.top.reduce((n, top) => n + top, 0);
    let last = heights();
    expect(last).toBeGreaterThan(0);
    expect(ada.tactical.cellAt(344, 344)).toBeGreaterThan(0);
    // The floor reaches the next chunk. Its only piece is the hidden fixture.
    expect([ada.far.cellAt(x, x), ada.tactical.cellAt(x, x)]).toEqual([0, 0]);
    const start = h.world.tick;
    let losses = 0, leaks = 0, pending = 0;
    const updates: number[] = [];
    h.run(30000, () => {
      ask();
      const tick = h.world.tick - start;
      // Close the room and add its first fixture just before the tactical sweep.
      if (inside < 0 && h.world.tick % TICK_RATE === TICK_RATE - 1) {
        base.put("wall_stone", 1, 0, 0, 0);
        inside = fixture();
      }
      if (losses < 300 && tick >= losses * 3) {
        const i = 2 + losses % 18, j = 2 + Math.floor(losses / 18);
        expect(structs.remove(base.at("ceiling_stone", 2 * i + 1, 2 * j + 1, 4, 0)), String(losses)).toBe(true);
        losses++;
        if (losses === 100) {
          expect(structs.remove(inside)).toBe(true);
          inside = fixture();
        }
      }
      const now = heights();
      if (rooms.pending(base.frame())) pending++;
      if (now < last) updates.push(tick);
      last = now;
      if (ada.far.cellAt(x, x) || ada.tactical.cellAt(x, x)) leaks++;
    });
    expect([losses, leaks]).toEqual([300, 0]);
    expect(structs.chunks[Math.floor(inside / 65536)]?.kind[inside & 0xffff]).toBe(kind);
    expect(pending).toBeGreaterThan(0);
    expect(region.roomAt(x, floor + 0.2, x)).not.toBe(OUTSIDE);
    expect(updates.length).toBeGreaterThanOrEqual(5);
    let previous = 0;
    for (const tick of [...updates, 30 * TICK_RATE]) {
      expect(tick - previous).toBeLessThanOrEqual(6 * TICK_RATE);
      previous = tick;
    }
  } finally {
    h.host.shutdown();
  }
});
