// Cast's people at work in the real server: a group follows whoever holds an item and turns when it changes hands, a
// carry hands an item over bag to bag, a lumberjack fells a real tree and sells the wood, a miner needs a pick, and a
// hunter brings down game and butchers it, never a tame and never across a survivor; a hunt gone wrong is trouble.

import { expect, test } from "bun:test";
import type { CastBodies } from "../../server/cast/stage.ts";
import type { Scene, Step } from "../../shared/cast/catalogue.ts";
import type { Story } from "../../shared/cast/state.ts";
import { writeMap, type NodeList } from "../../shared/world/mapfile.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { coreAnim } from "../fixtures/pack.ts";
import { nodesOf, takeInHand } from "../fixtures/gather.ts";
import { flatMap } from "../fixtures/map.ts";
import * as kit from "../kit/kit.ts";

const CHUNKS = 8, MIDDLE = { x: 256, z: 256 };

/** Two trees, a rock and a metal-bearing rock in the chunk north-east of the middle; nothing else. */
function map(): Uint8Array<ArrayBuffer> {
  const first = new Uint32Array(CHUNKS * CHUNKS + 1);
  for (let k = 37; k < first.length; k++) first[k] = 4;
  const m = (v: number) => Math.round(v * 1024);
  const nodes: NodeList = {
    kinds: ["core:tree", "core:rock", "core:metal_rock"], first,
    kind: Uint8Array.from([0, 0, 1, 2]), x: Uint16Array.from([m(20), m(32), m(10), m(44)]), z: Uint16Array.from([m(14), m(34), m(44), m(8)]), yaw: new Uint16Array(4),
  };
  return writeMap(flatMap(CHUNKS, { nodes: [nodes] }));
}

function setup(cast: object = {}) {
  const { h, ada } = kit.camp({ place: { map: map(), at: () => MIDDLE }, host: { cast: { hostility: 1, model: "", activity: 0, prey: false, ...cast }, wakeRadius: 1 }, god: true, items: { "core:berry": 40 } });
  h.run(1000);
  const ch = h.host.cast, items = h.host.items, records = h.host.records, reg = h.reg;
  const bodies = (ch.stage as unknown as { bodies: CastBodies }).bodies;
  const play = (sc: Scene, at: { x: number; z: number }): Story => {
    ch.cast.scenes.set(sc.id, sc);
    const s = ch.cast.play(sc.id, at, { now: true })!;
    h.run(200);
    return s;
  };
  const pidOf = (s: Story, role: string, k = 0) => s.parts.filter((p) => p.role === role)[k]!.pid!;
  const has = (pid: number, item: string) => items.inv(records.byPid.get(pid)!).total(reg.index.get(item)!);
  const inHand = (pid: number) => {
    const rec = records.byPid.get(pid)!, inv = items.inv(rec);
    return rec.held >= 0 ? reg.ids[inv.item[inv.hotbar + rec.held]!] : null;
  };
  const at = (pid: number) => bodies.at(pid)!;
  const apart = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
  return { h, ada, ch, items, records, reg, bodies, play, pidOf, has, inHand, at, apart };
}

function scene(id: string, roles: [string, string, number][], script: Record<string, Step[]>, needs: Scene["needs"]): Scene {
  return {
    id, name: id, about: "", roles: roles.map(([role, a, n]) => ({ role, archetypes: [a], count: [n, n] })), place: { tags: ["park"] }, script,
    tags: ["calm"], needs: ["walk", ...needs], weight: 0, cooldown: 0, most: 900,
  };
}
const STAY: Step[] = [{ do: "wait", s: [600, 600] }, { do: "leave" }];

test("a group follows whoever holds the item, in a loose cluster, and turns when it changes hands", () => {
  const t = setup();
  const s = t.play(scene("test:umbrella", [["guide", "cast:guide", 1], ["deputy", "cast:worker", 1], ["group", "cast:tourist", 4]], {
    guide: [{ do: "hold", item: "core:torch" }, { do: "goto", to: "slot" }, { do: "wait", s: [14, 14] }, { do: "carry", item: "core:torch", to: { role: "deputy" }, hand: "deputy" }, ...STAY],
    deputy: [{ do: "wait", s: [18, 18] }, { do: "follow", whom: "player", keep: 2, until: [600, 600] }, ...STAY],
    group: [{ do: "follow", whom: "holder", item: "core:torch", until: [600, 600] }, ...STAY],
  }, ["follow", "carry"]), { x: MIDDLE.x + 12, z: MIDDLE.z + 4 });
  const guide = t.pidOf(s, "guide"), deputy = t.pidOf(s, "deputy"), group = [0, 1, 2, 3].map((k) => t.pidOf(s, "group", k));
  t.h.run(10_000);
  expect(t.inHand(guide)).toBe("core:torch");
  for (const g of group) expect(t.apart(t.at(g), t.at(guide))).toBeLessThan(7);
  // A cluster, not a file: nobody on top of another, and not all on one line from the leader.
  const near = group.map((g) => t.at(g));
  for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) expect(t.apart(near[i]!, near[j]!)).toBeGreaterThan(0.5);
  const bearings = near.map((p) => Math.atan2(p.x - t.at(guide).x, p.z - t.at(guide).z));
  expect(Math.max(...bearings) - Math.min(...bearings)).toBeGreaterThan(0.3);

  t.h.run(10_000);
  expect([t.inHand(guide), t.inHand(deputy), t.has(guide, "core:torch")]).toEqual([null, "core:torch", 0]);
  expect(t.items.audit()).toEqual([]);
  // The new holder walks off after the player; the group goes with it and leaves the guide behind.
  kit.put(t.h, t.ada, { x: MIDDLE.x - 25, z: MIDDLE.z - 20 });
  t.h.run(20_000);
  expect(t.apart(t.at(deputy), kit.pos(t.h, t.ada))).toBeLessThan(5);
  for (const g of group) {
    expect(t.apart(t.at(g), t.at(deputy))).toBeLessThan(7);
    expect(t.apart(t.at(g), t.at(guide))).toBeGreaterThan(15);
  }
});

test("a group follows a player who raises the item, and no one who keeps it in a bag", () => {
  const t = setup();
  const s = t.play(scene("test:raise", [["group", "cast:tourist", 3]], { group: [{ do: "follow", whom: "holder", item: "core:torch", until: [600, 600] }, ...STAY] }, ["follow"]), { x: MIDDLE.x + 10, z: MIDDLE.z });
  const group = [0, 1, 2].map((k) => t.pidOf(s, "group", k));
  t.h.say(t.ada, "give core:torch 1");
  kit.put(t.h, t.ada, { x: MIDDLE.x - 15, z: MIDDLE.z });
  t.h.run(4000);
  // Carried in the bag, it leads nobody.
  for (const g of group) expect(t.apart(t.at(g), kit.pos(t.h, t.ada))).toBeGreaterThan(12);
  kit.put(t.h, t.ada, { x: MIDDLE.x - 5, z: MIDDLE.z });
  takeInHand(t.h, t.ada, t.reg.index.get("core:torch")!);
  t.h.run(3000);
  kit.put(t.h, t.ada, { x: MIDDLE.x - 25, z: MIDDLE.z + 10 });
  t.h.run(15_000);
  for (const g of group) expect(t.apart(t.at(g), kit.pos(t.h, t.ada))).toBeLessThan(7);
});

test("a carry hands an item over bag to bag, to a person or to the player, and the ledger balances", () => {
  const t = setup();
  const torch = t.reg.index.get("core:torch")!, before = t.items.total(torch);
  const s = t.play(scene("test:carry", [["giver", "cast:guide", 1], ["taker", "cast:worker", 1]], {
    giver: [{ do: "carry", item: "core:torch", to: { role: "taker" }, hand: "taker" }, ...STAY],
    taker: [{ do: "goto", to: "slot" }, ...STAY],
  }, ["carry"]), { x: MIDDLE.x + 10, z: MIDDLE.z });
  const giver = t.pidOf(s, "giver"), taker = t.pidOf(s, "taker");
  t.h.run(15_000);
  expect([t.has(giver, "core:torch"), t.has(taker, "core:torch"), t.inHand(taker)]).toEqual([0, 1, "core:torch"]);
  expect(t.items.total(torch)).toBe(before + 1);
  expect(t.items.audit()).toEqual([]);

  const s2 = t.play(scene("test:hand", [["giver", "cast:guide", 1]], { giver: [{ do: "carry", item: "core:torch", to: "player", hand: "player" }, ...STAY] }, ["carry"]), { x: MIDDLE.x + 8, z: MIDDLE.z + 6 });
  const g2 = t.pidOf(s2, "giver");
  t.h.run(15_000);
  expect([t.has(g2, "core:torch"), kit.count(t.h, t.ada, "core:torch")]).toEqual([0, 1]);
  expect(t.items.audit()).toEqual([]);
});

test("a lumberjack fells a real tree into his bag, the tree is used up, and he sells the wood he cut", () => {
  const t = setup();
  const tree = nodesOf(t.h, "core:tree", MIDDLE.x, MIDDLE.z)[0]!;
  const harvest = t.h.host.harvest!;
  expect(harvest.field.standing(tree.chunk, tree.index)).toBe(t.reg.index.get("core:tree")!);
  const wood = t.reg.index.get("core:wood")!, minted = t.items.total(wood);
  const s = t.play(scene("test:fell", [["cutter", "cast:lumberjack", 1]], { cutter: [{ do: "harvest", material: "wood" }, ...STAY] }, ["harvest"]), { x: tree.x - 6, z: tree.z - 2 });
  const cutter = t.pidOf(s, "cutter");
  t.h.run(25_000);
  expect(t.inHand(cutter)).toBe("core:hatchet");
  expect(harvest.field.standing(tree.chunk, tree.index)).toBe(0);
  const cut = t.has(cutter, "core:wood");
  expect(cut).toBeGreaterThanOrEqual(12);
  expect(t.items.total(wood)).toBe(minted + cut);
  // Sold from his own bag: nothing is made, the wood and the berries change hands.
  const talk = t.ch.talk;
  kit.put(t.h, t.ada, { x: t.at(cutter).x - 2, z: t.at(cutter).z });
  expect(talk.use({ name: "ada", x: kit.pos(t.h, t.ada).x, z: kit.pos(t.h, t.ada).z }, cutter)).toBe("");
  const panel = talk.panel("ada")!;
  expect(panel.options[0]!.label).toContain("Ten wood");
  expect(talk.pick("ada", panel.serial, 0).code).toBe(0);
  expect([t.has(cutter, "core:wood"), kit.count(t.h, t.ada, "core:wood"), kit.count(t.h, t.ada, "core:berry"), t.has(cutter, "core:berry")]).toEqual([cut - 10, 10, 34, 6]);
  expect(t.items.total(wood)).toBe(minted + cut);
  expect(t.items.audit()).toEqual([]);
});

artTest("a worker plays the tool motion after coming to a stop at a node", () => {
  const t = setup();
  t.h.world.anim = coreAnim();
  const motions = new Set<string>();
  const play = t.bodies.emote.bind(t.bodies);
  t.bodies.emote = (pid, id) => {
    const began = play(pid, id);
    if (began) motions.add(id);
    return began;
  };
  for (const [kind, worker, material] of [
    ["core:tree", "cast:lumberjack", "wood"], ["core:metal_rock", "cast:miner", "metal"],
  ] as const) {
    const node = nodesOf(t.h, kind, MIDDLE.x, MIDDLE.z)[0]!;
    t.play(scene("test:" + material, [["worker", worker, 1]], {
      worker: [{ do: "harvest", material, n: 3 }, ...STAY],
    }, ["harvest"]), { x: node.x + 5, z: node.z });
    t.h.run(20000);
  }
  expect([...motions].sort()).toEqual(["work_chop", "work_mine"]);
});

test("a miner digs ore with a pick; one with no pick leaves the rock as it was", () => {
  const t = setup();
  const harvest = t.h.host.harvest!;
  const ore = nodesOf(t.h, "core:metal_rock", MIDDLE.x, MIDDLE.z)[0]!, hp = () => harvest.field.store.chunks[ore.chunk]!.hp[ore.index]!;
  const full = hp();
  const idle = t.play(scene("test:nopick", [["miner", "cast:lumberjack", 1]], { miner: [{ do: "mine", material: "metal" }, ...STAY] }, ["harvest"]), { x: ore.x - 5, z: ore.z });
  t.h.run(10_000);
  const lj = t.pidOf(idle, "miner");
  expect([hp(), t.has(lj, "core:ore"), t.has(lj, "core:stone")]).toEqual([full, 0, 0]);
  const s = t.play(scene("test:mine", [["miner", "cast:miner", 1]], { miner: [{ do: "mine", material: "metal", n: 6 }, ...STAY] }, ["harvest"]), { x: ore.x + 5, z: ore.z });
  const miner = t.pidOf(s, "miner");
  t.h.run(15_000);
  expect(t.inHand(miner)).toBe("core:pick");
  expect(hp()).toBeLessThan(full);
  expect(t.has(miner, "core:ore")).toBeGreaterThan(0);
  expect(t.items.audit()).toEqual([]);
});

test("a hunter brings down wild game and butchers it, and never goes for a tame", () => {
  const t = setup();
  const me = kit.pos(t.h, t.ada);
  const tame = kit.tame(t.h, t.ada, "core:dodo", { at: { x: me.x + 6, z: me.z + 3 } });
  const wild = kit.creature(t.h, "core:dodo", { x: me.x + 34, z: me.z + 2 });
  const chosen: number[] = [];
  const near = t.bodies.wild!.near.bind(t.bodies.wild);
  t.bodies.wild!.near = (...a) => {
    const pid = near(...a);
    chosen.push(pid);
    return pid;
  };
  const s = t.play(scene("test:hunt", [["hunter", "cast:hunter", 1]], {
    hunter: [{ do: "hold", item: "core:rifle" }, { do: "hunt", kinds: ["core:dodo"], r: 60 }, { do: "hold", item: "core:hatchet" }, { do: "butcher" }, ...STAY],
  }, ["weapon", "hunt"]), { x: me.x + 10, z: me.z });
  const hunter = t.pidOf(s, "hunter");
  t.h.run(40_000);
  expect(chosen.length).toBeGreaterThan(0);
  expect(chosen.includes(tame.rec.pid)).toBe(false);
  expect(t.bodies.wild!.where(tame.rec.pid)).not.toBeNull();
  expect(t.bodies.wild!.where(wild.rec.pid)).toBeNull();
  expect(t.has(hunter, "core:meat") + t.has(hunter, "core:hide")).toBeGreaterThan(0);
  expect(t.items.audit()).toEqual([]);
});

test("a hunter holds fire while a survivor stands in the line, and fires once she is clear", () => {
  const t = setup();
  const me = kit.pos(t.h, t.ada);
  let shots = 0;
  const fire = t.ch.shots!;
  t.ch.shots = (...a) => (shots++, fire(...a));
  const s = t.play(scene("test:line", [["hunter", "cast:hunter", 1]], { hunter: [{ do: "wait", s: [3, 3] }, { do: "hold", item: "core:rifle" }, { do: "hunt", kinds: ["core:dodo"], r: 60 }, ...STAY] }, ["weapon", "hunt"]), { x: me.x + 30, z: me.z });
  const hunter = t.at(t.pidOf(s, "hunter"));
  kit.creature(t.h, "core:dodo", { x: hunter.x + 14, z: hunter.z });
  kit.put(t.h, t.ada, { x: hunter.x + 7, z: hunter.z });
  t.h.run(10_000);
  expect(shots).toBe(0);
  kit.put(t.h, t.ada, { x: hunter.x + 7, z: hunter.z + 12 });
  t.h.run(10_000);
  expect(shots).toBeGreaterThan(0);
});

test("game that turns on its hunter is trouble to everyone near: a beast incident", () => {
  const t = setup();
  const me = kit.pos(t.h, t.ada);
  const incidents: { kind: string; from: number }[] = [];
  const incident = t.ch.stage.incident.bind(t.ch.stage);
  t.ch.stage.incident = (...a) => (incidents.push({ kind: a[2], from: a[6] ?? -1 }), incident(...a));
  const trike = kit.creature(t.h, "core:trike", { x: me.x + 45, z: me.z + 10 });
  t.play(scene("test:wrong", [["hunter", "cast:hunter", 1]], { hunter: [{ do: "hold", item: "core:rifle" }, { do: "hunt", kinds: ["core:trike"], r: 60 }, ...STAY] }, ["weapon", "hunt"]), { x: me.x + 20, z: me.z });
  t.h.run(40_000);
  expect(incidents.some((i) => i.kind === "beast" && i.from === trike.rec.pid)).toBe(true);
});
