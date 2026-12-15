import { expect, test } from "bun:test";
import { TICK_DT } from "../../shared/coords.ts";
import { Body, stepBody } from "../../shared/sim/character.ts";
import { EE } from "../../server/ee/ee.ts";
import { Homestead, type HomeSite, validSite } from "../../server/ee/homestead.ts";
import { baseLayout } from "../../shared/autopilot/base.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { pieceBook } from "../../shared/world/plan.ts";
import { Found } from "../../shared/world/structures.ts";
import { WOOD_CHUNK, WOOD_SPAWN, wood } from "../fixtures/gather.ts";
import { at as lattice, grid, METAL, raise, STONE } from "../fixtures/plans.ts";
import { boxOf, woods, type Woods } from "../fixtures/wood-run.ts";
import { camp, id, pos, restart, survivor, until } from "../kit/kit.ts";

test("a starter becomes a metal house in place with all four boxes intact", () => {
  const made = camp({ save: true, host: { startingCreatures: 0 } });
  let { h, me, ada } = made;
  let c = h.client(ada)!, builder = new Homestead(h.host);
  let site: HomeSite = { tier: "wood", starter: true, x: made.at.x, z: made.at.z, boxes: [] };
  me.own(EE).site = site;
  const stage = () => {
    const bill = builder.bill(c, site), { items } = h.host;
    if (!site.starter) {
      expect(bill.get(id("piece_foundation_" + site.tier))).toBe(4);
      expect(bill.get(id("piece_wall_" + site.tier))).toBe(8);
      expect(bill.get(id("piece_door_" + site.tier))).toBe(2);
      expect(bill.get(id("piece_ceiling_" + site.tier))).toBe(4);
    }
    expect(bill.get(id("piece_storage_box"))).toBe(1);
    for (const [item, count] of bill) expect(items.mint(me, item, count)).toBe(count);
    for (let n = 0; n < 24; n++) {
      const step = builder.next(c, site);
      if (step.kind === "box") break;
      if (step.kind !== "wait") throw new Error(step.words);
      h.run(100);
    }
    for (const item of bill.keys()) expect(items.inv(me).total(item)).toBe(0);
    const box = h.host.records.byPid.get(site.boxes.at(-1)!)!;
    expect(items.mint(box, id("fiber"), site.boxes.length)).toBe(site.boxes.length);
    h.host.ee.touch(c);
    h.run(300);
  };
  stage();
  const frame = site.fr, first = site.parts![0]!, starter = site.boxes[0]!;
  stage();
  expect(site.finished).toBe("wood");
  const stations: number[] = [];
  for (const name of ["forge", "smithy", "mortar"]) {
    const kind = id(name), item = id("piece_" + name);
    expect(builder.station(c, site, kind)).toMatchObject({ kind: "need", item });
    expect(h.host.items.mint(me, item, 1)).toBe(1);
    expect(builder.station(c, site, kind).kind).toBe("wait");
    expect(h.host.items.inv(me).total(item)).toBe(0);
    const ref = h.host.build.last;
    expect(h.world.structs.deck.at(ref)?.fr).toBe(frame!);
    stations.push(h.host.fixtures.find(ref)!.pid);
    h.run(100);
  }
  expect(site.parts).toHaveLength(18);
  expect(site.parts).toContain(first);
  const pids = [...site.parts!];
  const door = pids.map(pid => h.host.records.byPid.get(pid)!).find(p => p.kind === id("door_wood"))!;
  door.pin = 1234;
  expect(h.host.build.swapKind(door.at, id("door_open_wood"))).toBe(true);
  h = restart(h);
  try {
    ada = survivor(h, "ada", { cheats: false });
    c = h.client(ada)!;
    me = h.host.records.byPid.get(c.pid)!;
    site = me.own(EE).site!;
    builder = new Homestead(h.host);
    const book = pieceBook(h.reg);
    for (const tier of ["stone", "metal"] as const) {
      site.tier = tier;
      stage();
      expect(site.finished).toBe(tier);
      expect(site.fr).toBe(frame);
      expect(site.depth).toBe(2);
      expect(site.parts).toEqual(pids);
      for (const pid of stations) {
        const bench = h.host.records.byPid.get(pid)!;
        expect(h.world.structs.deck.at(bench.at)?.fr).toBe(frame!);
      }
      expect(site.boxes).toHaveLength(tier === "stone" ? 3 : 4);
      expect(site.boxes[0]).toBe(starter);
      expect(h.host.records.byPid.get(door.pid)).toMatchObject({ pin: 1234, kind: id("door_open_" + tier) });
      for (const pid of pids) {
        const { kind, at } = h.host.records.byPid.get(pid)!;
        expect(book.tier[kind]).toBe(tier === "stone" ? 2 : 3);
        expect(h.world.structs.frameAt(at)).toBe(frame!);
        expect(h.world.structs.chunks[at >>> 16]!.hp[at & 65535]).toBe(h.reg.maxHp[kind]);
      }
      for (const [i, pid] of site.boxes.entries()) expect(boxOf(h, h.host.records.byPid.get(pid)!)).toEqual({ fiber: i + 1 });
      expect(h.host.items.audit()).toEqual([]);
    }
    for (const pid of site.boxes.slice(0, 2)) {
      const box = h.host.records.byPid.get(pid)!;
      expect(h.host.items.mint(me, id("piece_storage_box"), 1)).toBe(1);
      const next = builder.storage(c, { x: box.x, z: box.z - .95 });
      if (next.kind !== "box") throw new Error(next.words);
      site.boxes.push(next.pid);
    }
    expect(site.boxes).toHaveLength(6);
    for (const pid of stations) expect(builder.approach(c, site, h.host.records.byPid.get(pid)!)).toBeDefined();
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("a led builder walks home and opens the boxes in both rooms", () => {
  const { h, ada, me, at } = camp({ host: { startingCreatures: 0 } });
  const { led, items, records, containers } = h.host, c = h.client(ada)!;
  const builder = new Homestead(h.host), { structs } = h.world;
  const site: HomeSite = { tier: "wood", x: at.x, z: at.z + 16, boxes: [] };
  let trips = 0;
  const walk = (x: number, y: number, z: number, reach: number) => {
    if (!led.has(c)) expect(led.take(c)).toBe("");
    expect(led.go(c, x, y, z, { reach, run: true })).toBe("");
    expect(until(h, () => !led.has(c), 60)).toBe(true);
    const p = pos(h, ada);
    if (Math.hypot(p.x - x, p.z - z) > reach + 0.5) throw new Error(`Trip to ${x}, ${z} stopped at ${p.x}, ${p.z}`);
    trips++;
  };
  for (let n = 0; n < 3; n++) {
    for (let i = 0; i < 60 && site.boxes.length === n; i++) {
      const next = builder.next(c, site);
      if (next.kind === "blocked") throw new Error(next.words);
      if (next.kind === "need") {
        for (const { item, count } of next.bill) expect(items.mint(me, item, count)).toBe(count);
      }
      if (next.kind === "go") walk(next.x, next.y, next.z, next.reach);
      h.run(100);
    }
    expect(site.boxes).toHaveLength(n + 1);
    expect(site.depth).toBe(n < 2 ? 2 : 3);
    if (n === 0) {
      expect(trips).toBeGreaterThan(0);
      const benches = [];
      for (const name of ["forge", "smithy", "mortar"]) {
        expect(items.mint(me, id("piece_" + name), 1)).toBe(1);
        const next = builder.station(c, site, id(name));
        if (next.kind !== "wait") throw new Error(next.words);
        const station = h.host.fixtures.find(h.host.build.last)!;
        expect(structs.deck.at(station.at)?.fr).toBe(site.fr!);
        benches.push(station);
        h.run(100);
      }
      for (const station of benches) {
        const aisle = builder.approach(c, site, station)!;
        walk(aisle.x, aisle.y, aisle.z, .75);
        expect(led.take(c)).toBe("");
        led.face(c, station.x, station.y, station.z);
        led.use(c, station.at, station.kind);
        expect(until(h, () => c.open === station.pid, 1)).toBe(true);
        containers.close(c);
        walk(at.x, at.y, at.z, 1.5);
      }
    }
    const box = records.byPid.get(site.boxes[n]!)!;
    walk(box.x, box.y - h.reg.halfY[box.kind]!, box.z, 1.5);
    expect(led.take(c)).toBe("");
    led.face(c, box.x, box.y, box.z);
    led.use(c, box.at, box.kind);
    expect(until(h, () => c.open === box.pid, 1)).toBe(true);
    containers.close(c);
    walk(at.x, at.y, at.z, 1.5);
  }
  const rows = new Found();
  const n = structs.rowsOf(site.fr!, rows);
  let floors = 0, roofs = 0;
  for (let i = 0; i < n; i++) {
    const ref = rows.refs[i]!, kind = structs.chunks[ref >>> 16]!.kind[ref & 65535]!;
    if (kind === id("foundation_wood")) floors++;
    if (kind === id("ceiling_wood")) roofs++;
  }
  expect([floors, roofs]).toEqual([6, 6]);
  expect(items.audit()).toEqual([]);
});

function supply(w: Woods, tier: "wood" | "stone", carried = false): void {
  const { h, me, box } = w, dest = carried ? me : box;
  const give = (name: string, count: number) => expect(h.host.items.mint(dest, id(name), count)).toBe(count);
  give(`piece_foundation_${tier}`, 4);
  give(`piece_wall_${tier}`, 8);
  give(`piece_ceiling_${tier}`, 4);
  give(`piece_door_${tier}`, 2);
  if (tier === "wood" && !carried) {
    me.engrams.push(id("engram-piece_storage_box"));
    give("wood", 25);
    give("thatch", 20);
    give("fiber", 10);
  } else give("piece_storage_box", 1);
}

function order(w: Woods, command: string, maxVisits?: number) {
  const { h, ada, st, box } = w;
  const reply = h.say(ada, command);
  if (!st.leading) throw new Error(reply.join(" "));
  let visits = 0, open = false;
  const finished = () => {
    if (w.c.open === box.pid && !open) visits++;
    open = w.c.open === box.pid;
    return !st.leading;
  };
  if (!until(h, finished, 300)) throw new Error(st.doing);
  if (st.queue.length) throw new Error(st.note || st.why);
  if (maxVisits) {
    expect(visits).toBeGreaterThan(0);
    expect(visits).toBeLessThanOrEqual(maxVisits);
  }
  expect(st.home).not.toBe(box.pid);
  expect(st.boxes).toContain(st.home);
  const store = h.host.records.byPid.get(st.home)!;
  expect(store.kind).toBe(id("storage_box"));
  expect(h.host.items.audit()).toEqual([]);
  return store;
}

test("settling in wood collects pieces from home and crafts an indoor box", () => {
  const w = woods({ off: 12 });
  supply(w, "wood");
  order(w, "ee settle wood");
  expect(boxOf(w.h, w.box)).toEqual({});
  w.h.host.shutdown();
});

test("settling from raw supplies crafts every piece at its normal cost", () => {
  const w = woods({ off: 12, level: 15 });
  const { h, me, box } = w;
  const kit = ["foundation_wood", "wall_wood", "ceiling_wood", "door_wood", "storage_box"];
  for (const name of kit) me.engrams.push(id(`engram-piece_${name}`));
  for (const [name, count] of Object.entries({ wood: 945, thatch: 254, fiber: 174 })) {
    expect(h.host.items.mint(box, id(name), count)).toBe(count);
  }
  order(w, "ee settle wood");
  expect(boxOf(h, box)).toEqual({});
  for (const name of kit) expect(h.host.items.inv(me).total(id(`piece_${name}`))).toBe(0);
  h.host.shutdown();
});

test("a shortfall sends a builder to the grove before finishing the box", () => {
  const w = woods({ off: 12 });
  supply(w, "wood");
  w.h.host.items.burnItem(w.box, id("wood"), 25);
  const store = order(w, "ee settle wood");
  expect(store.pid).not.toBe(w.box.pid);
  expect(boxOf(w.h, w.box).wood).toBeUndefined();
  w.h.host.shutdown();
});

test("settling in stone carries the pieces in batches from the old box", () => {
  const w = woods({ off: 12, rules: { SirEEStorageReach: 0 } });
  supply(w, "stone");
  order(w, "ee settle stone", 2);
  expect(boxOf(w.h, w.box)).toEqual({});
  w.h.host.shutdown();
});

test("a restart keeps the unfinished frame and the load it was built for", () => {
  const w = woods({ off: 12, save: true });
  supply(w, "wood", true);
  w.h.host.items.mint(w.box, id("stone"), 1500);
  w.h.say(w.ada, "ee gather 20 wood");
  expect(until(w.h, () => !!w.st.site?.fr, 60)).toBe(true);
  const frame = w.st.site!.fr;
  const h = restart(w.h);
  try {
    const ada = survivor(h, "ada", { cheats: false });
    const st = h.host.ee.state(h.client(ada)!)!;
    expect(st.site?.fr).toBe(frame);
    expect(st.leading).toBe(false);
    h.say(ada, "ee resume");
    expect(until(h, () => !st.leading, 120)).toBe(true);
    if (st.queue.length) throw new Error(st.note);
    expect(st.site?.fr).toBe(frame);
    expect(st.boxes).toEqual([w.box.pid, st.home]);
    expect(boxOf(h, h.host.records.byPid.get(st.home)!).wood).toBe(20);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("a full outdoor box triggers construction and delivery to the new house", () => {
  const w = woods({ off: 12 });
  supply(w, "wood", true);
  expect(w.h.host.items.mint(w.box, id("stone"), 1500)).toBe(1500);
  const store = order(w, "ee gather 20 wood");
  expect(boxOf(w.h, store).wood).toBe(20);
  expect(boxOf(w.h, w.box)).toEqual({ stone: 1500 });
  const { items } = w.h.host;
  const fill = (dest: typeof store): void => {
    items.mint(dest, id("stone"), 1500);
    expect(items.mint(dest, id("wood"), 80)).toBe(80);
  };
  fill(store);
  items.mint(w.me, id("piece_storage_box"), 1);
  const second = order(w, "ee gather 20 wood");
  expect(boxOf(w.h, second).wood).toBe(20);
  expect(second.pid).not.toBe(store.pid);
  fill(second);
  items.mint(w.me, id("piece_storage_box"), 1);
  items.mint(w.me, id("piece_foundation_wood"), 2);
  items.mint(w.me, id("piece_wall_wood"), 4);
  items.mint(w.me, id("piece_door_wood"), 2);
  items.mint(w.me, id("piece_ceiling_wood"), 2);
  const third = order(w, "ee gather 20 wood");
  expect(boxOf(w.h, third).wood).toBe(20);
  expect(w.st.boxes).toEqual([w.box.pid, store.pid, second.pid, third.pid]);
  w.h.host.shutdown();
});

test("a survivor settling beside an old box can walk in from the grove", () => {
  const w = woods({ off: 12, items: { hatchet: 1, pick: 1 } });
  const { h, ada, st } = w;
  supply(w, "wood");
  h.say(ada, "ee home");
  expect(until(h, () => !st.leading, 12)).toBe(true);
  const store = order(w, "ee settle wood");
  h.say(ada, "ee gather 10 stone");
  expect(until(h, () => !st.leading, 60)).toBe(true);
  expect(boxOf(h, store).stone).toBe(10);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("stock counts both indoor boxes and builds only for the shortfall", () => {
  const w = woods({ off: 12 });
  const { h, ada, me, st, box } = w, { items } = h.host;
  supply(w, "wood");
  const first = order(w, "ee settle wood");
  items.mint(box, id("stone"), 1500);
  items.mint(first, id("wood"), 100);
  items.mint(first, id("stone"), 1400);
  items.mint(me, id("piece_storage_box"), 1);
  h.say(ada, "ee stock 120 wood");
  expect(until(h, () => !st.leading, 150)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(st.home).not.toBe(first.pid);
  expect(boxOf(h, h.host.records.byPid.get(st.home)!).wood).toBe(20);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a starter grows into a gated metal base with a vault and outpost", () => raiseCompound(false));
test("a stone outpost keeps its road when the house grows into a metal compound", () => raiseCompound(true));

function raiseCompound(earlyYard: boolean) {
  // A rock and a tree block the road. A closer tree stands beside the road.
  const map = wood([
    { kind: "core:tree", x: 160.5, z: 143 }, { kind: "core:rock", x: 157, z: 145 }, { kind: "core:tree", x: 165, z: 148 },
  ]);
  const { h, ada, at, me } = camp({
    host: { startingCreatures: 0 }, god: true, rules: { HarvestAmountMultiplier: .25, SirEEStorageReach: 0 },
    ...earlyYard && { place: { map, at: () => WOOD_SPAWN }, items: { hatchet: 1, pick: 1 } },
  });
  const { items, records, led } = h.host, { structs } = h.world;
  const c = h.client(ada)!, home = new Homestead(h.host);
  let site: HomeSite = { progressive: true, tier: "wood", starter: true, x: at.x, z: at.z, boxes: [] };
  const walk = (step: { x: number; y: number; z: number; reach: number }) => {
    expect(led.take(c)).toBe("");
    expect(led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true })).toBe("");
    expect(until(h, () => !led.has(c), 60)).toBe(true);
    const p = pos(h, ada);
    if (Math.hypot(p.x - step.x, p.z - step.z) > step.reach + .5) throw new Error(`Stopped at ${p.x},${p.z} going to ${step.x},${step.z}`);
  };
  const stores: number[] = [];
  const fillShelves = (extend = false) => {
    for (let turns = 0; turns < 24 && home.hasShelf(c, site, extend); turns++) {
      const step = home.extra(c, site, "auto", extend)!;
      if (step.kind === "blocked") throw new Error(step.words);
      if (step.kind === "go") walk(step);
      if (step.kind === "need") {
        expect([id("piece_storage_large"), id("piece_foundation_thatch"), id("piece_foundation_wood")]).toContain(step.item);
        items.mint(me, step.item, 1);
      }
      if (step.kind === "box") {
        const box = records.byPid.get(step.pid)!;
        expect(box.kind).toBe(id("storage_large"));
        stores.push(box.pid);
        items.mint(box, id("fiber"), 37);
      }
      h.run(100);
    }
  };
  const finish = () => {
    const bill = home.bill(c, site);
    for (let i = 0; i < 650; i++) {
      const step = home.next(c, site);
      if (step.kind === "blocked") throw new Error(`${step.words} on piece ${site.parts?.length} of ${site.project ?? site.tier}`);
      if (step.kind === "gather" && "node" in step) {
        const { jobs } = h.host, kind = jobs.kind(step.material)!;
        const before = items.inv(me).total(id(step.material));
        expect(jobs.begin(c, kind, at.x, at.z, { bag: true, amount: step.amount, node: step.node })).toBe("");
        expect(until(h, () => !jobs.of(c), 40)).toBe(true);
        expect(me.own(EE).jobWhy).toBe("");
        expect(items.inv(me).total(id(step.material))).toBeGreaterThan(before);
        expect(h.world.nodeField!.standing(step.node >> 8, step.node & 255)).toBe(0);
      }
      if (step.kind === "need") {
        expect(items.mint(me, step.item, 1)).toBe(1);
        bill.set(step.item, (bill.get(step.item) ?? 0) - 1);
      }
      if (step.kind === "go") walk(step);
      h.run(100);
      if (step.kind === "box") {
        expect([...bill.values()].every(n => n === 0)).toBe(true);
        return;
      }
      site = JSON.parse(JSON.stringify(site));
    }
    throw new Error("The builder did not finish this stage");
  };
  finish();
  const first = site.boxes[0]!, frame = site.fr!;
  items.mint(records.byPid.get(first)!, id("fiber"), 37);
  stores.push(first);
  me.xp = h.host.progression.most(me);
  me.own(EE).engram = "auto";
  fillShelves(true);
  expect(stores).toHaveLength(4);
  const early = [...site.parts!];
  expect(early).toHaveLength(5);
  const yardParts = new Set<number>();
  for (const tier of ["wood", "stone", "metal"] as const) {
    site.tier = tier;
    finish();
    expect(home.status(c, site)).toEqual({ ready: true, missing: 0 });
    expect(site.finished).toBe(tier);
    expect(site.fr).toBe(frame);
    for (const pid of early) expect(records.byPid.get(pid)?.kind).toBe(id("foundation_" + tier));
    expect(site.boxes).toEqual(stores);
    const partitions = new Set(home.surplus(c, site));
    const shell = site.parts!.filter(pid => !yardParts.has(pid) && !partitions.has(pid)).map(pid => records.byPid.get(pid)!);
    const rows = shell.map(r => h.reg.ids[r.kind]!);
    const width = tier === "wood" ? 3 : tier === "stone" ? 5 : 6;
    expect(rows.filter(s => s === "core:foundation_" + tier)).toHaveLength(width * width);
    const flights = shell.filter(r => r.kind === id("stairs_" + tier));
    expect(flights).toHaveLength(tier === "wood" ? 0 : tier === "stone" ? 1 : 2);
    expect(rows.filter(s => s === "core:ceiling_" + tier)).toHaveLength(width === 3 ? 9 : 2 * width * width - flights.length);
    expect(rows.every(s => s.endsWith("_" + tier))).toBe(true);
    expect(shell.some(r => r.y > at.y + 3 && r.kind === id("doorframe_" + tier))).toBe(false);
    if (!earlyYard) {
      const falling = new Uint32Array(1);
      for (const pid of partitions) {
        const ref = records.byPid.get(pid)!.at;
        expect(h.host.build.support.wouldFall(ref, falling)).toBe(0);
        expect(structs.remove(ref)).toBe(true);
      }
      h.run(1000);
      expect(h.host.build.fallen).toBe(0);
      expect(home.status(c, site).ready).toBe(true);
      expect(home.surplus(c, site)).toEqual([]);
      site.parts = site.parts!.filter(pid => !partitions.has(pid));
    }
    for (const stairs of flights) {
      const visit = (dx: number, dz: number, rise: number) => {
        const y = stairs.y + rise;
        walk({ x: stairs.x + dx, y, z: stairs.z + dz, reach: .6 });
        expect(pos(h, ada).y).toBeCloseTo(y, 2);
      };
      visit(0, -3, -1.5);
      visit(0, 3, 1.5);
      if (stairs.x > at.x) visit(-6, 3, 1.5);
      else {
        visit(6, 0, 1.5);
        visit(12, 0, 1.5);
        visit(6, 0, 1.5);
      }
      visit(0, 3, 1.5);
      visit(0, -3, -1.5);
    }
    if (tier === "stone" && earlyYard) {
      site.project = "outpost";
      expect(home.status(c, { ...site, parts: [] }).blocked).toContain("starter floor");
      const floor = id("foundation_thatch");
      const enemy = structs.add(floor, at.x, at.y + h.reg.halfY[floor]!, at.z - 65, 0, me.team + 1, 1000);
      expect(home.status(c, site).blocked).toContain("Clear");
      expect(home.next(c, site).kind).toBe("blocked");
      expect(home.bill(c, site).size).toBe(0);
      expect(structs.remove(enemy)).toBe(true);
      expect(home.next(c, site)).toMatchObject({ kind: "gather", material: "wood", node: WOOD_CHUNK * 256 });
      const n = site.parts!.length;
      finish();
      expect(h.world.nodeField!.standing(WOOD_CHUNK, 1)).toBe(0);
      expect(h.world.nodeField!.standing(WOOD_CHUNK, 2)).toBe(id("tree"));
      expect(site.outpost).toBe(true);
      expect(site.finished).toBe("stone");
      expect(validSite(site)).toBe(true);
      for (const pid of site.parts!.slice(n)) yardParts.add(pid);
      delete site.project;
    }
    if (tier === "wood") {
      fillShelves(true);
      // Eight stand indoors. The ninth is outside, where the metal house and its yard still have to fit round it.
      expect(stores).toHaveLength(9);
      for (const name of ["forge", "smithy", "mortar", "fabricator"]) {
        items.mint(me, id("piece_" + name), 1);
        const kind = id(name);
        let result = home.station(c, site, kind);
        if (result.kind === "go") {
          walk(result);
          result = home.station(c, site, kind);
        }
        if (result.kind !== "wait") throw new Error(result.words);
        expect(structs.deck.at(h.host.build.last)?.fr).toBe(frame);
        expect(home.approach(c, site, h.host.fixtures.find(h.host.build.last)!)).toBeDefined();
        h.run(100);
      }
    }
  }
  expect(home.hasVaultSpace(c, site)).toBe(false);
  site.project = "vault";
  finish();
  const vault = records.byPid.get(site.vault!)!;
  expect(vault.kind).toBe(id("vault"));
  expect(site.boxes).toEqual([...stores, vault.pid]);
  expect(home.status(c, site).ready).toBe(true);
  expect(home.hasVaultSpace(c, { ...site, parts: [] })).toBe(false);
  expect(home.hasVaultSpace(c, { ...site, vault: first })).toBe(false);
  for (const i of [0, 1]) {
    expect(home.hasVaultSpace(c, site)).toBe(true);
    expect(home.extraVault(c, site)).toMatchObject({ kind: "need", item: id("piece_vault"), amount: 1 });
    expect(items.mint(me, id("piece_vault"), 1)).toBe(1);
    if (!i && earlyYard) {
      const st = me.own(EE);
      Object.assign(st, { site, home: vault.pid, boxes: site.boxes, homeX: vault.x, homeZ: vault.z });
      st.policy = { ...EE_DEFAULTS, hunt: false, food: "off", water: "off" };
      const pilot = h.host.ee.work!.pilot;
      expect(pilot.next(c, st)).not.toMatchObject({ auto: "extra-vault" });
      const filler = site.boxes.map(pid => {
        const box = records.byPid.get(pid)!, shelf = items.inv(box);
        const n = shelf.bag - shelf.used() - (pid === vault.pid ? 31 : 0);
        expect(items.mint(box, id("pick"), n)).toBe(n);
        return { box, n };
      });
      expect(pilot.next(c, st)).toMatchObject({ auto: "extra-vault" });
      for (const { box, n } of filler) expect(items.burnItem(box, id("pick"), n)).toBe(true);
    }
    for (let tries = 0; tries < 6; tries++) {
      const step = i ? home.extra(c, site, "auto", true, true) : home.extraVault(c, site);
      if (!step) throw new Error("Lost a vault location");
      if (step.kind === "blocked") throw new Error(step.words);
      if (step.kind === "go") walk(step);
      if (step.kind === "box") break;
      h.run(100);
    }
    expect(site.vault).toBe(vault.pid);
    expect(site.boxes).toHaveLength(stores.length + 2 + i);
    expect(records.byPid.get(site.boxes.at(-1)!)!.kind).toBe(id("vault"));
    h.run(100);
  }
  expect(home.hasVaultSpace(c, site)).toBe(false);
  expect(home.extraVault(c, site)).toBeUndefined();
  site.project = "compound";
  finish();
  expect(site.compound).toBe(true);
  expect(home.status(c, site).ready).toBe(true);
  expect(home.bill(c, site).size).toBe(0);
  expect(site.parts!.map(pid => records.byPid.get(pid)?.kind)).toContain(id("gate_metal"));
  site.project = "outpost";
  if (earlyYard) expect(home.bill(c, site).size).toBe(0);
  finish();
  expect(site.outpost).toBe(true);
  expect(site.fr).toBe(frame);
  expect(validSite(site)).toBe(true);
  expect(home.status(c, site).ready).toBe(true);
  expect(home.bill(c, site).size).toBe(0);
  const gate = (kind: string) => site.parts!.map(pid => records.byPid.get(pid)!).find(rec => rec.kind === id(kind))!;
  const road = gate("gateway_metal"), yard = gate("gateway_stone");
  const dx = yard.x - road.x, dz = yard.z - road.z;
  expect(Math.hypot(dx, dz)).toBeCloseTo(9);
  walk({ x: yard.x + dx * .5, z: yard.z + dz * .5, y: at.y, reach: 1.5 });
  for (const pid of site.boxes) {
    const box = records.byPid.get(pid)!;
    if (box.kind !== id("vault")) expect(boxOf(h, box)).toEqual({ fiber: 37 });
    walk({ x: box.x, y: box.y - h.reg.halfY[box.kind]!, z: box.z, reach: 1.5 });
    expect(led.take(c)).toBe("");
    led.face(c, box.x, box.y, box.z);
    led.use(c, box.at, box.kind);
    expect(until(h, () => c.open === box.pid, 1)).toBe(true);
    if (box.kind === id("vault")) {
      const { stores } = h.host.jobs, fiber = id("fiber");
      expect(items.mint(me, fiber, 1)).toBe(1);
      stores.move(c, box, items.inv(me).item.indexOf(fiber), fiber, 1);
      expect(items.inv(box).total(fiber)).toBe(1);
      stores.move(c, box, items.inv(box).item.indexOf(fiber), fiber, 1, true);
      expect(items.inv(box).total(fiber)).toBe(0);
    }
    h.host.containers.close(c);
  }
  for (const flight of site.parts!.map(pid => records.byPid.get(pid)!).filter(r => r.kind === id("stairs_metal"))) {
    for (const dz of [-3, 3, -3]) {
      const y = flight.y + dz / 2;
      walk({ x: flight.x, y, z: flight.z + dz, reach: .65 });
      expect(pos(h, ada).y).toBeCloseTo(y, 2);
    }
  }
  expect(home.next(c, { ...site, boxes: [vault.pid] })).toMatchObject({ kind: "box", pid: vault.pid });
  expect(gate("gate_stone")).toBeDefined();
  expect(gate("gate_metal")).toBeDefined();
  if (earlyYard) {
    const st = me.own(EE), pilot = h.host.ee.work!.pilot;
    st.site = site;
    st.boxes = site.boxes;
    st.policy = { ...EE_DEFAULTS, hunt: false, food: "off", water: "off", tools: false, mend: false, gather: false };
    me.xp = h.host.progression.most(me);
    const turret = h.reg.defs[id("piece_turret_auto")]!;
    if (turret.type !== "item" || !turret.craft) throw Error("Missing workshop recipe");
    for (const need of turret.craft.needs) {
      const item = h.reg.index.get(need.item)!;
      expect(items.mint(vault, item, need.count)).toBe(need.count);
    }
    st.policy.process = false;
    expect(pilot.next(c, st)).toBeUndefined();
    st.policy.process = true;
    expect(pilot.next(c, st)).toMatchObject({ mode: "stock", item: "core:piece_turret_auto", amount: 1 });
    // Of all that the home is to have the shotgun is nearest, beside the turret: it waits for the hide of one animal.
    const { next } = h.host.ee.work!.production.industry.plan(c, { x: st.homeX || site.x, z: st.homeZ || site.z }, true);
    expect([next?.item, ...next?.lacks ?? []]).toEqual([id("shotgun"), [id("hide"), 25]]);
  }
  expect(items.audit()).toEqual([]);
}

test("an older home keeps exterior doors and the floors it already has", () => {
  for (const tier of ["stone", "metal"] as const) {
    const { h, ada, at, me } = camp({ host: { startingCreatures: 0 } });
    const { fixtures, records, build } = h.host, { structs } = h.world;
    const home = new Homestead(h.host), c = h.client(ada)!;
    const old = baseLayout(tier).filter(p => p.form !== "thing");
    const pieces = old.map(({ form, side, level, cell: [x, z] }) => lattice(
      h.reg, form, tier === "stone" ? STONE : METAL, grid(-x + Number(side === "w"), -z + Number(side === "n")),
      4 * (level + Number(form === "ceiling")), side === "w" || side === "e" ? 3 : 0, Number(side === "w" || side === "s"),
    ));
    const { fr, refs } = raise(h, pieces, me.team, at.x, at.z + 8);
    // The blueprint tier also includes Tek pieces. This house used standard metal.
    if (tier === "metal") refs.forEach((ref, i) => build.swapKind(ref, id(old[i]!.form + "_metal")));
    const parts = refs.map(ref => fixtures.ensure(ref).pid);
    const site: HomeSite = { progressive: true, fr, tier, finished: tier, x: at.x, z: at.z, parts, boxes: [] };
    const extra = home.surplus(c, site);
    expect(extra.length).toBeGreaterThan(0);
    expect(home.surplus(c, { ...site, parts: parts.slice(1) })).toEqual([]);
    const bill = home.bill(c, site);
    expect([...bill.keys()]).toEqual([id("piece_storage_box"), id("piece_campfire")]);
    const falling = new Uint32Array(1);
    for (const pid of extra) {
      const rec = records.byPid.get(pid)!;
      expect(["wall", "door", "doorframe"]).toContain(pieceBook(h.reg).name[rec.kind]!);
      expect(build.support.wouldFall(rec.at, falling)).toBe(0);
      expect(structs.remove(rec.at)).toBe(true);
    }
    h.run(1000);
    expect(build.fallen).toBe(0);
    expect(home.bill(c, site)).toEqual(bill);
    expect(home.surplus(c, site)).toEqual([]);
    // A player replaces an interior door and frame on the same lattice.
    const i = parts.indexOf(extra[0]!);
    expect(old[i]!.form).toBe("door");
    const key = pieces[i]!, jamb = pieces[i - 1]!;
    const put = (name: string, p: typeof key) => fixtures.ensure(structs.place(id(name + "_" + tier), fr, p.k0, p.k1, me.team, 1000));
    const frame = put("doorframe", jamb), leaf = put("door", key);
    expect(home.surplus(c, site)).toEqual([]);
    expect(records.byPid.get(frame.pid)).toBe(frame);
    expect(records.byPid.get(leaf.pid)).toBe(leaf);
  }
});

test("Autopilot builds its workshop to finish a metal upgrade", () => {
  const { h, me, ada, at } = camp({
    place: { map: wood([{ kind: "core:bush", x: 182, z: 162 }]), at: () => WOOD_SPAWN },
    host: { startingCreatures: 0 }, items: { pick: 1, hatchet: 1 },
    rules: { PlayerCharacterWaterDrainMultiplier: 0, PlayerCharacterFoodDrainMultiplier: 0 },
  });
  const { items, records, fixtures, progression } = h.host;
  const st = me.own(EE), c = h.client(ada)!, builder = new Homestead(h.host);
  const site: HomeSite = { progressive: true, tier: "stone", x: at.x, z: at.z, boxes: [] };
  me.xp = progression.most(me);
  for (let n = 0; n < 450; n++) {
    const step = builder.next(c, site);
    if (step.kind === "blocked") throw new Error(step.words);
    if (step.kind === "need") items.mint(me, step.item, 1);
    if (step.kind === "go") {
      expect(h.host.led.take(c)).toBe("");
      expect(h.host.led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true })).toBe("");
      expect(until(h, () => !h.host.led.has(c), 45)).toBe(true);
    }
    if (step.kind === "box") break;
    h.run(100);
  }
  expect(site.finished).toBe("stone");
  const first = records.byPid.get(site.boxes[0]!)!;
  st.site = site;
  st.home = first.pid;
  st.homeX = first.x;
  st.homeZ = first.z;
  st.boxes = site.boxes;
  const frame = site.fr, kind = id("storage_large");
  const box = fixtures.ensure(h.world.structs.add(kind, at.x - 10, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 2000));
  st.boxes.push(box.pid);
  // Leave one foundation to craft. Its smithy needs the first five ingots, and he makes himself metal tools on the side.
  const bill = builder.bill(c, { ...site, tier: "metal" });
  for (const [item, count] of bill) {
    const have = item === id("piece_foundation_metal") ? count - 1 : count;
    expect(items.mint(box, item, have)).toBe(have);
  }
  const supplies = { hide: 150, ore: 130, chitin: 60, stone: 400, flint: 10, wood: 250, fiber: 100, thatch: 100 };
  for (const [name, n] of Object.entries(supplies)) expect(items.mint(box, id(name), n)).toBe(n);
  h.say(ada, "ee engram auto");
  h.say(ada, "ee auto build on");
  site.project = "outpost";
  h.say(ada, "ee auto");
  // His stations make what the house lacks: the forge its ingots, and while it burns he goes out to gather.
  const forge = () => [...records.byPid.values()].find(rec => h.reg.stationBase[rec.kind] === id("forge"));
  expect(until(h, () => !!forge()?.fire && items.inv(forge()!).total(id("ore")) > 0, 240)).toBe(true);
  const hits = h.host.harvest!.hits;
  expect(until(h, () => h.host.harvest!.hits > hits, 240)).toBe(true);
  // No rock is left on this map for the stone buildings he would put up beside it.
  const stopped = () => (st.failures ?? []).filter(f => f.key !== "project");
  expect(until(h, () => st.site?.finished === "metal" || stopped().length > 0, 2200)).toBe(true);
  expect(stopped()).toEqual([]);
  expect(items.inv(box).total(id("ore"))).toBe(0);
  expect(items.inv(box).total(id("chitin"))).toBe(0);
  expect(st.site).toMatchObject({ finished: "metal", depth: 6, fr: frame });
  for (const name of ["smithy", "forge", "mortar"]) {
    // The forge may still be burning, which is a kind of its own.
    const benches = [...records.byPid.values()].filter(rec => h.reg.stationBase[rec.kind] === id(name));
    expect([name, benches.length]).toEqual([name, 1]);
    expect(benches[0]!.team).toBe(me.team);
  }
  expect(st.active).toBe(true);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a survivor can walk up and down a raised porch without jumping", () => {
  const { h, ada, at, me } = camp({ god: true, host: { startingCreatures: 0 } });
  const { items, records, led } = h.host, c = h.client(ada)!, home = new Homestead(h.host);
  const site: HomeSite = { starter: true, progressive: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
  const curb = id("ceiling_wood"), slope = id("roof_thatch");
  h.world.structs.add(curb, at.x, at.y + .2 - h.reg.halfY[curb]!, at.z + 4, 0, 0, 1000);
  const built = () => site.parts?.some(pid => records.byPid.get(pid)?.kind === slope);
  for (let i = 0; i < 60 && !built(); i++) {
    const step = home.next(c, site);
    if (step.kind === "blocked") throw new Error(step.words);
    if (step.kind === "need") expect(items.mint(me, step.item, 1)).toBe(1);
    if (step.kind === "go") {
      expect(led.take(c)).toBe("");
      expect(led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true })).toBe("");
      expect(until(h, () => !led.has(c), 30)).toBe(true);
    }
    h.run(100);
  }
  expect(built()).toBe(true);
  const p = h.reg.move[id("survivor")]!, body = new Body();
  body.x = at.x - 9;
  body.z = at.z - 2;
  body.y = at.y;
  body.grounded = true;
  const walk = (yaw: number, reached: () => boolean) => {
    for (let i = 0; i < 70 && !reached(); i++) stepBody(h.world, body, 0, 127, yaw, 0, 0, p, TICK_DT);
    expect(reached()).toBe(true);
    expect(body.grounded).toBe(true);
  };
  walk(16384, () => body.x >= at.x - 3);
  expect(body.y - at.y).toBeGreaterThan(p.stepUp);
  walk(49152, () => body.x < at.x - 8);
  expect(body.y).toBeCloseTo(at.y);
  h.host.shutdown();
});
