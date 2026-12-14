import { expect, test } from "bun:test";
import { Homestead, type HomeSite } from "../../server/ee/homestead.ts";
import { house, raise } from "../fixtures/plans.ts";
import { camp, id, pos, survivor, until } from "../kit/kit.ts";

/** Walks and places until a box stands, or says what stopped him. */
function bring(w: ReturnType<typeof camp>, home: Homestead, site: HomeSite, step: () => ReturnType<Homestead["yard"]>): number {
  const { h, ada, me } = w, c = h.client(ada)!;
  for (let turn = 0; turn < 60; turn++) {
    const next = step();
    if (!next) throw new Error("no spot");
    if (next.kind === "box") return next.pid;
    if (next.kind === "blocked") throw new Error(next.words);
    if (next.kind === "need") expect(h.host.items.mint(me, next.item, 1)).toBe(1);
    if (next.kind === "go") {
      expect(h.host.led.take(c)).toBe("");
      expect(h.host.led.go(c, next.x, next.y, next.z, { reach: next.reach, run: true })).toBe("");
      expect(until(h, () => !h.host.led.has(c), 30)).toBe(true);
    }
    h.run(200);
  }
  throw new Error("he never placed it");
}

test("a finished house with full floors keeps getting boxes outside, clear of every later stage", () => {
  const w = camp({ host: { startingCreatures: 0 }, level: 40 });
  const { h, ada, me, at } = w, c = h.client(ada)!, home = new Homestead(h.host), { items, records } = h.host;
  const floor = raise(h, house(h.reg, 2, 2, 1).slice(0, 1), me.team, at.x, at.z + 4);
  const site: HomeSite = { progressive: true, fr: floor.fr, tier: "metal", finished: "stone", x: at.x, z: at.z, boxes: [] };
  // The one indoor spot goes first, and the yard is only for a full store.
  bring(w, home, site, () => home.extra(c, site, "auto", true));
  expect(home.hasShelf(c, site)).toBe(false);
  expect(home.hasShelf(c, site, true)).toBe(true);
  expect(home.hasShelf(c, { ...site, finished: undefined }, true)).toBe(false);
  const bob = survivor(h, "bob", { at: { x: at.x - 30, z: at.z } });
  expect(home.hasShelf(h.client(bob)!, site, true)).toBe(false);
  for (let n = 0; n < 12; n++) bring(w, home, site, () => home.extra(c, site, "auto", true));
  expect(new Set(site.boxes).size).toBe(13);
  const outside = site.boxes.slice(1).map(pid => records.byPid.get(pid)!);
  for (const a of outside) for (const b of outside) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(2.5);
  // Neither the metal house nor its walled yard finds a box in its way.
  const inside = home as unknown as { design(t: string, perimeter?: boolean): object[]; space(f: object, p: object[]): boolean };
  const frame = h.world.structs.frames.get(floor.fr)!;
  expect(inside.space(frame, inside.design("metal").slice(1))).toBe(true);
  expect(inside.space(frame, inside.design("metal", true))).toBe(true);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("an older house gets its boxes on the window side", () => {
  const w = camp({ host: { startingCreatures: 0 }, level: 40 });
  const { h, ada, me, at } = w, c = h.client(ada)!, home = new Homestead(h.host), { records, items } = h.host;
  const built = raise(h, house(h.reg, 2, 2, 1), me.team, at.x, at.z + 6);
  const site: HomeSite = { fr: built.fr, tier: "metal", finished: "stone", x: at.x, z: at.z, boxes: [] };
  expect(home.hasShelf(c, site, true)).toBe(true);
  for (let n = 0; n < 3; n++) bring(w, home, site, () => home.yard(c, site, "auto"));
  const s = h.world.structs, xOf = (ref: number) => s.chunks[ref >>> 16]!.x[ref & 65535]!, zOf = (ref: number) => s.chunks[ref >>> 16]!.z[ref & 65535]!;
  const doors = built.refs.filter(ref => h.reg.ids[s.chunks[ref >>> 16]!.kind[ref & 65535]!]!.includes("door"));
  for (const pid of site.boxes) {
    const box = records.byPid.get(pid)!;
    for (const ref of built.refs) expect(Math.hypot(box.x - xOf(ref), box.z - zOf(ref))).toBeGreaterThan(2);
    for (const ref of doors) expect(Math.hypot(box.x - xOf(ref), box.z - zOf(ref))).toBeGreaterThan(4);
  }
  expect(site.boxes).toHaveLength(3);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a spot the game refuses is left for the next one", () => {
  const w = camp({ host: { startingCreatures: 0 }, level: 40 });
  const { h, ada, me, at } = w, c = h.client(ada)!, home = new Homestead(h.host);
  const built = raise(h, house(h.reg, 2, 2, 1), me.team, at.x, at.z + 6);
  const site: HomeSite = { fr: built.fr, tier: "metal", finished: "stone", x: at.x, z: at.z, boxes: [] };
  const first = home.yard(c, site, "auto");
  expect(first?.kind).toBe("need");
  if (first?.kind === "need") h.host.items.mint(me, first.item, 1);
  const place = h.host.build.place.bind(h.host.build);
  let refused = 0;
  h.host.build.place = (...a) => refused++ ? place(...a) : 255;
  bring(w, home, site, () => home.yard(c, site, "auto"));
  expect(refused).toBe(2);
  expect(site.boxes).toHaveLength(1);
  h.host.shutdown();
});

test("he steps aside far enough for the walker to move him", () => {
  const w = camp({ host: { startingCreatures: 0 }, level: 40 });
  const { h, ada, me, at } = w, c = h.client(ada)!, home = new Homestead(h.host);
  const floors = house(h.reg, 4, 2, 1).slice(0, 8), built = raise(h, floors, me.team, at.x, at.z + 6);
  const s = h.world.structs, ref = built.refs[2]!, spot = { x: s.chunks[ref >>> 16]!.x[ref & 65535]!, z: s.chunks[ref >>> 16]!.z[ref & 65535]! };
  const box = id("storage_box"), top = s.chunks[ref >>> 16]!.y[ref & 65535]! + h.reg.halfY[id("foundation_wood")]!;
  h.host.items.mint(me, h.reg.pieceItem[box]!, 1);
  for (const [dx, dz] of [[0, 0], [.9, 0], [-.9, 0], [0, .9], [0, -.9]] as const) {
    // The console's tp stands him on the ground, which is inside the floor.
    h.world.ents.setPosition(c.ent, spot.x + dx, top + .05, spot.z + dz);
    h.world.history.discontinuity(c.ent);
    h.run(300);
    const step = home.storage(c, spot);
    expect(step.kind).toBe("go");
    if (step.kind !== "go") continue;
    expect(h.host.led.take(c)).toBe("");
    expect(h.host.led.go(c, step.x, step.y, step.z, { reach: step.reach })).toBe("");
    expect(until(h, () => !h.host.led.has(c), 20)).toBe(true);
    const now = pos(h, ada);
    expect(Math.hypot(now.x - spot.x, now.z - spot.z)).toBeGreaterThan(1.1);
  }
  expect(home.storage(c, spot).kind).toBe("box");
  h.host.shutdown();
});

test("with no slot for the piece he makes room instead of waiting on it", () => {
  const { h, ada, me } = camp({ host: { startingCreatures: 0 }, level: 40 });
  const c = h.client(ada)!, { items } = h.host, production = h.host.ee.work!.production;
  me.engrams.push(id("engram-hatchet"));
  for (const name of ["wood", "stone", "flint", "thatch", "fiber"]) expect(items.mint(me, id(name), 60)).toBe(60);
  // Picks never stack, so they fill what is left.
  const bag = items.inv(me);
  while (bag.item.subarray(0, bag.bag).includes(0)) expect(items.mint(me, id("pick"), 1)).toBe(1);
  const task = { mode: "make" as const, item: id("hatchet"), amount: 1, plan: 0 };
  const step = production.next(c, task);
  expect(step.kind).toBe("blocked");
  expect(step.words).toContain("free pack slot");
  expect(me.jobs).toHaveLength(0);
  // One slot is all it waits for.
  expect(items.burnItem(me, id("pick"), 1)).toBe(true);
  expect(production.next(c, task).kind).toBe("wait");
  expect(me.jobs).toHaveLength(1);
  h.host.shutdown();
});
