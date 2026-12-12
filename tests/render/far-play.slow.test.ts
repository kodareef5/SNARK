import { expect, test } from "bun:test";
import { TICK_RATE, chunkAt } from "../../shared/coords.ts";
import { OUTSIDE } from "../../shared/world/lattice/regions.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { house } from "../fixtures/house.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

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
