import { expect, test } from "bun:test";
import { BLUEPRINTS } from "../../grunt/blueprints.ts";
import { compile } from "../../grunt/layout.ts";
import type { Action, GameMessage, Observation, Outcome } from "../../grunt/protocol.ts";
import { GameEndpoint, LIMITS } from "../../tools/grunt/game.ts";
import { stands } from "../../tools/grunt/play.ts";
import { makeWorld, type Scene, seededField } from "../../tools/grunt/scenes.ts";
import { BUILDING } from "../../tools/grunt/structures.ts";

/** A client in the same process: raw protocol messages in, every message out kept in order. */
function open(scene: Scene) {
  const world = makeWorld(scene);
  const game = new GameEndpoint(world);
  const got: GameMessage[] = [];
  const conn = game.connect((m) => void got.push(m));
  let n = 0;
  const send = (m: object) => conn.receive(JSON.stringify({ grunt: 0, ...m }));
  const act = (...actions: Action[]) => {
    const command = `c${++n}`;
    send({ type: "act", command, basis: 0, actions });
    return command;
  };
  const step = (ticks = 1) => {
    for (let i = 0; i < ticks; i++) {
      world.step();
      game.afterStep();
      send({ type: "ping" });
    }
  };
  const outcomes = (command: string) => got.filter((m): m is Outcome => m.type === "outcome" && m.command === command);
  const observe = (channels: object) => {
    send({ type: "observe", id: `o${++n}`, channels });
    return got.at(-1) as Observation;
  };
  send({ type: "hello", id: "h", versions: [0], client: { name: "test", version: "0" }, auth: { method: "name", name: "Scout" } });
  return { world, game, got, send, act, step, outcomes, observe };
}

test("a seeded field repeats its harvest sites and runs ten minutes in seconds", () => {
  const field = seededField(7);
  expect(seededField(7)).toEqual(field);
  expect(seededField(8).things).not.toEqual(field.things);
  expect(new Set(field.things!.map((t) => t.name ?? t.type))).toEqual(new Set(["tree", "rock", "metal_rock", "bush"]));
  const world = makeWorld(seededField(7, { boxes: true, forge: true }));
  const things = [...world.things.values()];
  expect(things.filter((t) => t.type === "storage_box")).toHaveLength(2);
  expect(things.find((t) => t.type === "forge")).toMatchObject({ kind: "structure" });
  const start = performance.now();
  world.step(12_000);
  expect(world.t).toBe(600_000);
  expect(performance.now() - start).toBeLessThan(3000);
});

test("hello is welcomed with the game's capabilities and limits; another version is refused", () => {
  const { got } = open({});
  expect(got[0]).toMatchObject({ type: "welcome", re: "h", character: { name: "Scout", alive: true }, limits: LIMITS });
  const w = makeWorld({});
  const out: GameMessage[] = [];
  new GameEndpoint(w).connect((m) => void out.push(m)).receive({ grunt: 0, type: "hello", versions: [9], client: { name: "x", version: "0" }, auth: { method: "name" } });
  expect(out[0]).toMatchObject({ type: "refused", code: "version", retry: false });
});

test("a move walks the body north for as long as it is held, and is told how far it went", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0 } });
  const c = s.act({ control: "move", forward: 1, strafe: 0, duration_ms: 1000 });
  expect(s.got.at(-1)).toMatchObject({ type: "ack", command: c, actions: [{ index: 0, accepted: true }] });
  s.step(25);
  const [o] = s.outcomes(c);
  expect(o).toMatchObject({ status: "completed" });
  expect(o!.detail!.moved_m as number).toBeCloseTo(3.5, 1);
  expect(s.world.me.z).toBeCloseTo(-3.5, 1);
  expect(s.act({ control: "move", forward: 1, strafe: 0, duration_ms: 5000 })).toBeTruthy();
  expect(s.got.at(-1)).toMatchObject({ type: "ack", actions: [{ accepted: false, code: "too_long" }] });
});

test("a tree is chopped only while it is faced and within reach, and is gone when used up", () => {
  const s = open({ me: { x: 0, z: 0, yaw: Math.PI / 2, items: { stone_hatchet: 1 }, hold: "stone_hatchet" }, things: [{ type: "tree", x: 0, z: -2 }] });
  // Facing east, the tree to the north is not in focus: swinging gets nothing.
  expect(s.observe({ focus: {} }).channels.focus).toEqual({ target: null });
  const miss = s.act({ control: "use", hand: "primary", hold_ms: 1200 });
  s.step(30);
  expect(s.outcomes(miss)[0]!.detail).toEqual({ swings: 2 });
  // Turned to face it, the swings give wood until the tree is gone (150 wood, 12 a swing with the hatchet).
  const turn = s.act({ control: "look", yaw: 0 });
  s.step(10);
  expect(s.outcomes(turn)[0]).toMatchObject({ status: "completed" });
  const tree = s.observe({ focus: {} }).channels.focus!.target!;
  expect(tree).toStartWith("n:");
  for (let i = 0; i < 12 && s.world.things.has(tree); i++) {
    s.act({ control: "use", hand: "primary", hold_ms: 2000 });
    s.step(42);
  }
  expect(s.world.things.has(tree)).toBe(false);
  expect(s.world.count("wood")).toBe(150);
  expect(s.world.count("thatch")).toBe(52);
});

test("crafting takes the recipe's materials and time, and is refused without them", () => {
  const s = open({ me: { items: { wood: 100, thatch: 25, fiber: 20 } } });
  const c = s.act({ control: "craft", item: "piece_foundation_wood", count: 1 });
  s.step(60);
  expect(s.outcomes(c)).toEqual([]);
  s.step(50);
  expect(s.outcomes(c)[0]).toMatchObject({ status: "completed", detail: { made: "piece_foundation_wood" } });
  expect(s.world.count("piece_foundation_wood")).toBe(1);
  expect(s.world.count("wood")).toBe(20);
  const inv = s.observe({ inventory: {} }).channels.inventory!;
  expect(inv.craftable.find((r) => r.item === "piece_foundation_wood")!.can).toBe(0);
  s.act({ control: "craft", item: "piece_foundation_wood", count: 1 });
  expect(s.got.at(-1)).toMatchObject({ type: "ack", actions: [{ accepted: false, code: "missing_items" }] });
});

test("a forge and smithy go on a floor and the smithy serves its owner within 6 m", () => {
  const s = open({
    me: { z: 2, items: { piece_foundation_wood: 1, stone: 175, flint: 5, hide: 95, wood: 51, fiber: 40, ingot: 6 } },
    things: [{ type: "smithy", x: 8, z: 0, disposition: "neutral" }],
  });
  for (const item of ["piece_forge", "piece_smithy"]) {
    const made = s.act({ control: "craft", item, count: 1 });
    s.step(100);
    expect(s.outcomes(made)[0]).toMatchObject({ status: "completed" });
  }
  const build = s.act({ control: "plan", op: "build", plan: { anchor: { at: [0, 0] }, pieces: [
    { form: "foundation", item: "piece_foundation_wood", cell: [0, 0], level: 0 },
    { form: "thing", item: "piece_forge", cell: [0, 0], level: 0, spot: "s" },
    { form: "thing", item: "piece_smithy", cell: [0, 0], level: 0, spot: "n" },
  ] } });
  s.step(40);
  expect(s.outcomes(build)[0]).toMatchObject({ detail: { placed: 3 } });
  const own = s.observe({ entities: {} }).channels.entities!.items.filter((t) => t.disposition === "own");
  for (const type of ["forge", "smithy"]) {
    expect(own.find((t) => t.type === type)).toMatchObject({ kind: "structure", affords: expect.arrayContaining(["open"]) });
  }
  const opened = s.act({ control: "interact", verb: "open", target: own.find((t) => t.type === "forge")!.id });
  expect(s.outcomes(opened)[0]).toMatchObject({ status: "completed" });
  const smithy = own.find((t) => t.type === "smithy")!;
  const check = s.act({ control: "plan", op: "check", plan: { anchor: { base: smithy.base! }, pieces: [
    { form: "thing", item: "piece_forge", cell: [0, 0], level: 0, spot: "n" },
  ] } });
  expect(s.outcomes(check)[0]).toMatchObject({ detail: { verdicts: [{ status: "occupied", by: smithy.id }] } });
  const pick = () => s.observe({ inventory: {} }).channels.inventory!.craftable.find((r) => r.item === "pick_metal")!;
  s.world.me.z = smithy.pos[2];
  s.world.me.x = smithy.pos[0] + 6.1;
  expect(pick()).toMatchObject({ at: "smithy", can: 1 });
  expect(s.outcomes(s.act({ control: "craft", item: "pick_metal", count: 1 }))[0]).toMatchObject({ status: "failed", code: "no_station" });
  s.world.me.x = smithy.pos[0] + 6;
  expect(pick()).toMatchObject({ at: "smithy", can: 1 });
  expect(pick().fired).toBeFalsy();
  const made = s.act({ control: "craft", item: "pick_metal", count: 1 });
  s.step(100);
  expect(s.outcomes(made)[0]).toMatchObject({ status: "completed" });
  expect(s.observe({ inventory: {} }).channels.inventory!.open).toMatchObject({ id: smithy.id, slots: [{ item: "pick_metal", count: 1 }] });
  expect(s.world.count("pick_metal")).toBe(0);
  s.act({ control: "items", op: "transfer", from: "open", to: "self", items: ["pick_metal"] });
  expect(s.world.count("pick_metal")).toBe(1);
});

test("a smithy uses its stock first and takes only the shortfall for a batch", () => {
  const s = open({
    me: { items: { ingot: 5, wood: 7, hide: 14 } },
    things: [{ type: "smithy", x: 0, z: -2, items: { ingot: 3, wood: 1, hide: 8 } }],
  });
  const inventory = () => s.observe({ inventory: {} }).channels.inventory!;
  const craft = (count: number) => s.act({ control: "craft", item: "pick_metal", count });
  const bag = () => ["ingot", "wood", "hide"].map((item) => s.world.count(item));
  expect(inventory().craftable.find((r) => r.item === "pick_metal")!.can).toBe(1);
  craft(3);
  expect(s.got.at(-1)).toMatchObject({ actions: [{ accepted: false, code: "missing_items" }] });
  expect(bag()).toEqual([5, 7, 14]);
  const made = craft(2);
  expect(bag()).toEqual([5, 6, 2]);
  s.step(200);
  expect(s.outcomes(made)[0]?.status).toBe("completed");
  expect(inventory().open!.slots.map((slot) => [slot.item, slot.count])).toEqual([["ingot", 1], ["pick_metal", 1], ["pick_metal", 1]]);
  expect(bag()).toEqual([5, 6, 2]);
});

test("a forge burns fuel and smelts ore while the survivor is away", () => {
  const s = open({ me: { items: { wood: 1, thatch: 1, ore: 8 } }, things: [{ type: "forge", x: 0, z: -2 }] });
  const forge = () => s.observe({ entities: {} }).channels.entities!.items[0]!;
  const id = forge().id;
  const interact = (verb: string) => s.outcomes(s.act({ control: "interact", verb, target: id }))[0];
  const inventory = () => s.observe({ inventory: {} }).channels.inventory!;
  expect(forge()).toMatchObject({ tags: ["out"], affords: expect.arrayContaining(["open", "light"]) });
  expect(inventory().craftable.find((r) => r.item === "ingot")).toEqual({ item: "ingot", needs: { ore: 2 }, seconds: 20, at: "forge", fired: true, can: 0 });
  s.act({ control: "craft", item: "ingot", count: 1 });
  expect(inventory().crafting).toEqual([]);
  expect(interact("light")).toMatchObject({ status: "failed", code: "missing_items", detail: { reason: expect.stringMatching(/wood|thatch|fuel/i) } });
  interact("open");
  expect(inventory().open).toMatchObject({ id, capacity: 24 });
  s.act({ control: "items", op: "transfer", from: "self", to: "open" });
  interact("light");
  expect(forge()).toMatchObject({ tags: ["lit"], affords: expect.arrayContaining(["put_out"]) });
  s.world.step(100);
  interact("put_out");
  s.world.step(400);
  expect(inventory().open!.slots.find((slot) => slot.item === "ore")?.count).toBe(8);
  interact("light");
  s.world.me.x = 100;
  const stock = () => Object.fromEntries(s.world.things.get(id)!.slots!.map((slot) => [slot.item, slot.count]));
  s.world.step(299);
  expect(stock()).toEqual({ wood: 1, thatch: 1, ore: 8 });
  s.world.step(1);
  expect(stock()).toEqual({ wood: 1, thatch: 1, ore: 6, ingot: 1 });
  s.world.step(200);
  expect((stock().wood ?? 0) + (stock().thatch ?? 0)).toBe(1);
  s.world.step(600);
  expect(stock()).toEqual({ ore: 2, ingot: 3 });
  s.world.me.x = 0;
  expect(forge()).toMatchObject({ tags: ["out"], affords: expect.arrayContaining(["open", "light"]) });
});

test("the build helper checks a plan whole, then places it from the bag at its pace, never aimed", () => {
  const s = open({ me: { x: 0, z: 9, yaw: 0, items: { piece_foundation_wood: 4, piece_wall_wood: 8, piece_door_wood: 1, piece_ceiling_wood: 3 } }, things: [{ type: "tree", x: 3, z: 3 }] });
  const tree = [...s.world.things.values()].find((t) => t.type === "tree")!.id;
  const kit = BUILDING.tiers.wood!;
  const pieces = compile(BLUEPRINTS.hut_2x2!).pieces.map((p) => ({ ...p, item: kit[p.form]! }));
  const plan = { anchor: { at: [0, 0] as [number, number] }, pieces };
  const check = (pl: typeof plan) => {
    const c = s.act({ control: "plan", op: "check", plan: pl });
    s.step(1);
    return s.outcomes(c)[0]!.detail as { verdicts: { status: string; by?: string }[]; need: Record<string, number>; have: Record<string, number> };
  };
  // The tree stands on cell 1, 1: the fourth foundation.
  const first = check(plan);
  expect(first.verdicts[3]).toEqual({ status: "blocked", by: tree });
  // Its two outer walls stand on nothing else: they cannot stand either.
  expect(first.verdicts.map((v) => v.status).filter((v) => v !== "ok")).toEqual(["blocked", "no_support", "no_support"]);
  expect(first.need).toEqual({ piece_foundation_wood: 4, piece_wall_wood: 8, piece_door_wood: 1, piece_ceiling_wood: 4 });
  // A ceiling with nothing under it, a door with no frame: neither stands.
  expect(check({ ...plan, pieces: [pieces.find((p) => p.form === "ceiling")!, pieces.find((p) => p.form === "door")!] }).verdicts.map((v) => v.status)).toEqual(["no_support", "no_support"]);
  s.world.things.delete(tree);
  const c = s.act({ control: "plan", op: "build", plan });
  s.step(20);
  const early = [...s.world.things.values()].filter((t) => t.piece).length;
  expect(early).toBeGreaterThanOrEqual(2);
  expect(early).toBeLessThanOrEqual(3);
  s.step(400);
  // One ceiling short: it stops there, saying so, with the rest standing.
  expect(s.outcomes(c)[0]).toMatchObject({ status: "failed", code: "missing_items", detail: { at: 16, placed: 16, reason: "missing_items", item: "piece_ceiling_wood" } });
  const base = (s.outcomes(c)[0]!.detail as { base: string }).base;
  s.world.give("piece_ceiling_wood", 1);
  const again = s.act({ control: "plan", op: "build", plan: { anchor: { base }, pieces }, from: 16 });
  s.step(20);
  expect(s.outcomes(again)[0]).toMatchObject({ status: "completed", detail: { placed: 1 } });
  expect(check({ anchor: { base } as never, pieces }).verdicts.every((v) => v.status === "built")).toBe(true);
  expect(stands(s.world, "hut_2x2")).toBe(true);
  // The walls are walls: the character cannot walk through the back of the hut.
  s.world.me.x = 1.5;
  s.world.me.z = -4;
  const walk = s.act({ control: "move", forward: -1, strafe: 0, duration_ms: 2000 });
  s.step(45);
  expect(s.outcomes(walk)[0]).toMatchObject({ status: "completed" });
  expect(s.world.me.z).toBeLessThan(-1.9);
});

test("a quiet client is let go of, and a repeated command is answered, never run again", () => {
  const s = open({});
  const c = s.act({ control: "move", forward: 1, strafe: 0, duration_ms: 2000 });
  s.world.step(35); // 1.75 s with no word: past the 1.5 s leash, before the 2 s move would end
  s.game.afterStep();
  expect(s.outcomes(c)[0]).toMatchObject({ status: "interrupted", by: "disconnected" });
  const z = s.world.me.z;
  s.send({ type: "act", command: c, basis: 0, actions: [{ control: "move", forward: 1, strafe: 0, duration_ms: 1000 }] });
  expect(s.got.at(-1)).toMatchObject({ type: "ack", duplicate: true });
  s.step(10);
  expect(s.world.me.z).toBe(z);
});

// --- Assists: the hands done for the client, no better than a good player's ------------------------------------

const until = (s: ReturnType<typeof open>, c: string, ticks: number) => {
  for (let i = 0; i < ticks && !s.outcomes(c).length; i++) s.step(1);
  return s.outcomes(c)[0];
};

test("an attack assist closes in on a raptor and kills it with the hatchet at the hatchet's own pace, as one action", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0, items: { stone_hatchet: 1 }, hold: "stone_hatchet" }, things: [{ type: "raptor", x: 0, z: -10 }] });
  const raptor = [...s.world.things.values()].find((t) => t.type === "raptor")!.id;
  s.send({ type: "subscribe", id: "sub", channels: {}, events: ["struck"] });
  const t0 = s.world.t;
  const c = s.act({ control: "assist", kind: "attack", target: raptor });
  const o = until(s, c, 600)!;
  expect(o).toMatchObject({ status: "completed", detail: { result: "killed", hits: 6, damage: 60 } });
  // Never faster than a swing every 600 ms.
  expect(s.world.t - t0).toBeGreaterThanOrEqual(5 * 600);
  expect(s.world.things.has(raptor)).toBe(false);
  expect(s.world.me.alive).toBe(true);
  expect(s.got.filter((m) => m.type === "event" && m.kind === "struck").length).toBe(6);
});

test("an assist never strikes what it is not after: a tree in the way stops it, and the tree is untouched", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0, items: { stone_pick: 1 }, hold: "stone_pick" }, things: [{ type: "tree", x: 0, z: -1.4 }, { type: "rock", x: 0, z: -3.3 }] });
  const [tree, rock] = ["tree", "rock"].map((k) => [...s.world.things.values()].find((t) => t.type === k)!);
  const c = s.act({ control: "assist", kind: "harvest", target: rock!.id });
  expect(until(s, c, 200)).toMatchObject({ status: "failed", code: "blocked", detail: { result: "obstructed", by: tree!.id } });
  expect(tree!.left).toBe(150);
  expect(rock!.left).toBe(80);
});

test("a harvest assist takes a tree in one action, or stops at a count", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0, items: { stone_hatchet: 1 }, hold: "stone_hatchet" }, things: [{ type: "tree", x: 0, z: -2 }, { type: "tree", x: 4, z: -2 }] });
  const [a, b] = [...s.world.things.values()].filter((t) => t.type === "tree").map((t) => t.id);
  const some = s.act({ control: "assist", kind: "harvest", target: a!, until: { count: 30 } });
  expect(until(s, some, 200)).toMatchObject({ status: "completed", detail: { result: "count", gained: { wood: 36, thatch: 12 } } });
  const more = s.act({ control: "assist", kind: "harvest", target: a!, until: { item: "thatch", count: 10 } });
  expect(until(s, more, 200)).toMatchObject({ detail: { result: "count", gained: { wood: 36, thatch: 12 } } });
  const all = s.act({ control: "assist", kind: "harvest", target: b! });
  expect(until(s, all, 400)).toMatchObject({ status: "completed", detail: { result: "gone", swings: 13, gained: { wood: 150, thatch: 52 } } });
});

test("aim follows a target a reaction behind, at the body's own turn rate: a sudden move fools it for a moment", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0 }, things: [{ type: "raptor", x: 0, z: -40 }] });
  const r = [...s.world.things.values()].find((t) => t.type === "raptor")!;
  const c = s.act({ control: "assist", kind: "aim", target: r.id, until: { seconds: 5 } });
  s.step(20);
  // It darts from north of the character to its east, in a tick.
  r.home = [40, 0];
  r.goal = [40, 0];
  r.x = 40;
  r.z = 0;
  s.step(2);
  expect(Math.abs(s.world.me.yaw)).toBeLessThan(0.05);
  s.step(20);
  expect(Math.abs(s.world.me.yaw - Math.PI / 2)).toBeLessThan(0.1);
  // An unseen target cannot be assisted at all.
  const hidden = open({ me: { x: 0, z: 0, yaw: 0 }, things: [{ type: "raptor", x: 0, z: -40 }], terrain: { bounds: [-60, -60, 60, 60], features: [{ type: "cliff", from: [-20, -20], to: [20, -20], width: 2 }] } });
  const h = [...hidden.world.things.values()].find((t) => t.type === "raptor")!.id;
  hidden.act({ control: "assist", kind: "aim", target: h });
  expect(hidden.got.at(-1)).toMatchObject({ type: "ack", actions: [{ accepted: false, code: "out_of_reach" }] });
  void c;
});

test("a bow attack keeps its range, leads and looses: the raptor it angers is shot down before it can bite much", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0, items: { bow: 1, arrow: 20 }, hold: "bow" }, things: [{ type: "raptor", x: 0, z: -30 }] });
  const raptor = [...s.world.things.values()].find((t) => t.type === "raptor")!.id;
  const c = s.act({ control: "assist", kind: "attack", target: raptor, range: [8, 35] });
  const o = until(s, c, 2400)!;
  expect(o).toMatchObject({ status: "completed", detail: { result: "killed", hits: 4, damage: 72 } });
  const shots = Number(o.detail!.shots);
  expect(shots).toBeGreaterThanOrEqual(4);
  expect(shots).toBeLessThanOrEqual(8);
  expect(s.world.count("arrow")).toBe(20 - shots);
  expect(s.world.me.health).toBeGreaterThan(70);
});

test("arrows fly and are stopped by what blocks them: a shot through a tree hits the tree", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0, items: { bow: 1, arrow: 3 }, hold: "bow" }, things: [{ type: "tree", x: 0, z: -5 }, { type: "raptor", x: 0, z: -15 }] });
  const raptor = [...s.world.things.values()].find((t) => t.type === "raptor")!;
  const c = s.act({ control: "use", hand: "primary", hold_ms: 1000 });
  until(s, c, 60);
  s.step(20);
  expect(raptor.left).toBe(60);
  expect(s.world.count("arrow")).toBe(2);
});

test("the client's own move takes over from an assist", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0, items: { stone_hatchet: 1 }, hold: "stone_hatchet" }, things: [{ type: "raptor", x: 0, z: -15 }] });
  const raptor = [...s.world.things.values()].find((t) => t.type === "raptor")!.id;
  const c = s.act({ control: "assist", kind: "attack", target: raptor });
  s.step(5);
  s.act({ control: "move", forward: -1, strafe: 0, duration_ms: 500 });
  s.step(1);
  expect(s.outcomes(c)[0]).toMatchObject({ status: "interrupted", by: "replaced" });
});

test("a tek suit flies on element: jump climbs, it goes fast aloft, burns a unit every two seconds, and comes down without", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0, items: { tek_suit: 1, element: 3 } } });
  const slot = s.world.me.slots.findIndex((x) => x.item === "tek_suit");
  s.act({ control: "items", op: "equip", slot });
  s.step(1);
  expect(s.observe({ self: {} }).channels.self!.status).toContain("tek_suit");
  s.act({ control: "jump", hold_ms: 2000 });
  s.step(40);
  expect(s.world.me.y).toBeGreaterThan(9);
  s.act({ control: "move", forward: 1, strafe: 0, duration_ms: 2000 });
  s.step(40);
  expect(s.world.me.z).toBeLessThan(-25);
  // Out of element after six seconds aloft: down it comes.
  s.step(140);
  expect(s.world.count("element")).toBe(0);
  expect(s.world.me.y).toBeLessThan(0.5);
});

// --- Inventories, mounts, following, repair, voice ---------------------------------------------------------------

test("transfer all moves every matching stack between the character and the open box, as far as there is room", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0, items: { stone_hatchet: 1, wood: 250, stone: 120, berries: 10 } }, things: [{ type: "chest", x: 0, z: -1.8, items: { flint: 40 } }] });
  const box = [...s.world.things.values()].find((t) => t.type === "chest")!;
  s.act({ control: "interact", target: box.id, verb: "open" });
  s.step(1);
  // Resources in, the hatchet and food kept; 20 wood kept back.
  let c = s.act({ control: "items", op: "transfer", from: "self", to: "open", kinds: ["resource"], keep: { wood: 20 } });
  s.step(1);
  expect(s.outcomes(c)[0]).toMatchObject({ status: "completed", detail: { moved: { wood: 230, stone: 120 }, reason: null } });
  expect([s.world.count("wood"), s.world.count("stone"), s.world.count("stone_hatchet"), s.world.count("berries")]).toEqual([20, 0, 1, 10]);
  const inv = s.observe({ inventory: {} }).channels.inventory!;
  expect(inv.open).toMatchObject({ id: box.id, capacity: 30 });
  expect(inv.slots.find((x) => x.item === "berries")!.kind).toBe("food");
  // Out again, just the flint.
  c = s.act({ control: "items", op: "transfer", from: "open", to: "self", items: ["flint"] });
  s.step(1);
  expect(s.outcomes(c)[0]).toMatchObject({ detail: { moved: { flint: 40 } } });
  // Walk off, and the box closes.
  s.world.me.z = 10;
  s.step(1);
  expect(s.observe({ inventory: {} }).channels.inventory!.open).toBeNull();
});

test("a kill leaves a body to loot; taking from it stops at what the character can carry", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0, items: { stone_pick: 1, stone: 590 }, hold: "stone_pick" }, things: [{ type: "raptor", x: 0, z: -6 }] });
  const raptor = [...s.world.things.values()].find((t) => t.type === "raptor")!.id;
  until(s, s.act({ control: "assist", kind: "attack", target: raptor }), 600);
  const body = [...s.world.things.values()].find((t) => t.type === "corpse")!;
  expect(body.kind).toBe("container");
  s.world.me.x = body.x;
  s.world.me.z = body.z + 1.5;
  s.world.me.yaw = 0;
  s.act({ control: "interact", target: body.id, verb: "open" });
  s.step(1);
  const c = s.act({ control: "items", op: "transfer", from: "open", to: "self" });
  s.step(1);
  const d = s.outcomes(c)[0]!.detail as { moved: Record<string, number>; reason: string | null };
  expect(d.moved.meat).toBeGreaterThan(0);
  expect(s.world.count("meat") + s.world.count("hide")).toBeGreaterThan(0);
});

test("fighting from a tame raptor: its jaws do the work at its pace, and it takes the bites meant for its rider", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0 }, things: [{ type: "raptor", x: 1.5, z: 0, tame: true }, { type: "raptor", x: 0, z: -14 }] });
  const [mine, wild] = [...s.world.things.values()].filter((t) => t.type === "raptor").sort((a, b) => Number(!!b.tame) - Number(!!a.tame));
  s.world.me.yaw = Math.PI / 2;
  until(s, s.act({ control: "interact", target: mine!.id, verb: "mount" }), 5);
  expect(s.world.me.mount).toBe(mine!.id);
  const o = until(s, s.act({ control: "assist", kind: "attack", target: wild!.id, until: { mount_health_below: 0.2 } }), 600)!;
  expect(o).toMatchObject({ status: "completed", detail: { result: "killed", hits: 4, damage: 60 } });
  expect(s.world.me.health).toBe(100);
  expect(mine!.left).toBeLessThan(200);
  // A mount that cannot fight is refused.
  const p = open({ me: { x: 0, z: 0, yaw: Math.PI / 2 }, things: [{ type: "parasaur", x: 1.5, z: 0 }, { type: "raptor", x: 0, z: -14 }] });
  const para = [...p.world.things.values()].find((t) => t.type === "parasaur")!;
  until(p, p.act({ control: "interact", target: para.id, verb: "mount" }), 5);
  const w = [...p.world.things.values()].find((t) => t.type === "raptor")!.id;
  expect(until(p, p.act({ control: "assist", kind: "attack", target: w }), 20)).toMatchObject({ status: "failed", detail: { result: "unarmed_mount" } });
});

test("following keeps near a walking player, runs when left behind, and waiting it glances about and shifts its feet", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0 }, things: [{ type: "player", name: "Ana", x: 0, z: -5, path: [[0, -60], [40, -60]], speed: 3, at_s: 2 }, { type: "tree", x: 8, z: -8 }] });
  const ana = [...s.world.things.values()].find((t) => t.name === "Ana")!;
  const c = s.act({ control: "assist", kind: "follow", target: ana.id, range: [2.5, 6], until: { seconds: 60 } });
  let worst = 0;
  for (let i = 0; i < 1000; i++) {
    s.step(1);
    if (i > 100) worst = Math.max(worst, Math.hypot(ana.x - s.world.me.x, ana.z - s.world.me.z));
  }
  expect(worst).toBeLessThan(12);
  expect(Math.hypot(ana.x - 40, ana.z + 60)).toBeLessThan(1);
  // Standing about at the end: it has glanced about more than once.
  s.step(300);
  const d = s.outcomes(c)[0]?.detail ?? (s.world as unknown as { running: Map<string, { done: Record<string, unknown> }> }).running.get("hands")!.done;
  expect(Number(d.glances)).toBeGreaterThan(2);
  expect(Math.hypot(ana.x - s.world.me.x, ana.z - s.world.me.z)).toBeLessThan(7);
});

test("repair mends a base's damaged pieces within reach for half their recipe in the share they lack", () => {
  const s = open({ me: { x: 0, z: 9, yaw: 0, items: { piece_foundation_wood: 4, piece_wall_wood: 8, piece_door_wood: 1, piece_ceiling_wood: 4 } } });
  const kit = BUILDING.tiers.wood!;
  const pieces = compile(BLUEPRINTS.hut_2x2!).pieces.map((p) => ({ ...p, item: kit[p.form]! }));
  const built = until(s, s.act({ control: "plan", op: "build", plan: { anchor: { at: [0, 0] }, pieces } }), 400)!;
  const base = (built.detail as { base: string }).base;
  s.world.damage(1.5, 1.5, 3, 5000);
  const damaged = s.got.filter((m) => m.type === "event" && m.kind === "damaged").length;
  void damaged;
  const poor = until(s, s.act({ control: "assist", kind: "repair", target: base }), 100)!;
  expect(poor).toMatchObject({ status: "failed", detail: { result: "materials" } });
  s.world.give("wood", 600);
  s.world.give("thatch", 200);
  s.world.give("fiber", 200);
  const ok = until(s, s.act({ control: "assist", kind: "repair", target: base }), 400)!;
  expect(ok).toMatchObject({ status: "completed", detail: { result: "whole" } });
  expect(Number(ok.detail!.repaired)).toBeGreaterThan(4);
  expect(s.world.count("wood")).toBeLessThan(600);
});

test("speech is heard within a voice's range, with who said it and where from; beyond it, not at all", () => {
  const s = open({ me: { x: 0, z: 0, yaw: 0 }, things: [{ type: "player", name: "Ana", x: 0, z: 20 }, { type: "player", name: "Bo", x: 0, z: 90 }] });
  const [ana, bo] = ["Ana", "Bo"].map((n) => [...s.world.things.values()].find((t) => t.name === n)!.id);
  expect(s.world.speak(ana!, "Scout, follow me")).toBe(true);
  expect(s.world.speak(bo!, "anyone there?")).toBe(false);
  const lines = s.observe({ chat: {} }).channels.chat!.lines;
  expect(lines).toEqual([expect.objectContaining({ channel: "voice", from: "Ana", from_id: ana, text: "Scout, follow me", voice: expect.objectContaining({ distance: 20, loudness: 0.5 }) })]);
});

test("nearby drops share a ground bag until the last stack is taken", () => {
  const s = open({ me: { items: { wood: 12, stone_pick: 1 }, hold: "stone_pick" } });
  const bags = () => s.observe({ entities: {} }).channels.entities!.items.filter((t) => t.type === "bag");
  s.act({ control: "items", op: "drop", slot: 0, count: 5 });
  const bag = bags()[0]!;
  expect(bag).toMatchObject({ kind: "container", pos: [0, 0, 0], affords: ["open"] });
  s.world.me.x = 2;
  s.act({ control: "items", op: "drop", slot: 0 });
  expect(bags()).toHaveLength(1);
  s.world.me.x = 2.1;
  s.act({ control: "items", op: "drop", slot: 0 });
  expect(bags()).toHaveLength(2);
  s.world.me.x = 0;
  s.act({ control: "interact", target: bag.id, verb: "open" });
  expect(s.observe({ inventory: {} }).channels.inventory!.open?.slots).toMatchObject([{ item: "wood", count: 12 }]);
  s.act({ control: "items", op: "move", slot: 0, count: 2, from: "open", to: "self" });
  expect(s.world.count("wood")).toBe(2);
  s.act({ control: "items", op: "transfer", from: "open", to: "self" });
  expect(s.world.count("wood")).toBe(12);
  expect(s.observe({ inventory: {} }).channels.inventory!.open).toBeNull();
  expect(bags().map((b) => b.id)).not.toContain(bag.id);
});

test("a box keeps its owner when its permission to open changes", () => {
  const s = open({ things: [
    { type: "chest", x: 0, z: -2, disposition: "neutral", refusing: true, refusal_changes: [{ at_s: 1, refusing: false }] },
    { type: "vault", x: 2, z: 0 },
  ] });
  const items = s.observe({ entities: {} }).channels.entities!.items;
  expect(items.find((t) => t.type === "vault")!.disposition).toBe("own");
  const chest = items.find((t) => t.type === "chest")!;
  expect(chest.disposition).toBe("neutral");
  const openBox = () => s.act({ control: "interact", target: chest.id, verb: "open" });
  openBox();
  expect(s.got.at(-1)).toMatchObject({ actions: [{ accepted: false, code: "not_permitted" }] });
  s.step(20);
  expect(s.outcomes(openBox())[0]?.status).toBe("completed");
  s.world.things.get(chest.id)!.refusing = true;
  s.step();
  expect(s.observe({ inventory: {} }).channels.inventory!.open).toBeNull();
  openBox();
  expect(s.got.at(-1)).toMatchObject({ actions: [{ accepted: false, code: "not_permitted" }] });
});

test("a pick reports each rock's name and everything it yields", () => {
  const mine = (name?: string, ore?: number, control: "use" | "interact" | "assist" = "use") => {
    const s = open({ me: { items: { stone_pick: 1 }, hold: "stone_pick" }, things: [{ type: "rock", name, ore, x: 0, z: -2 }] });
    const rock = s.observe({ entities: {} }).channels.entities!.items[0]!;
    expect(rock).toMatchObject({ type: "rock", name: name ?? "rock" });
    const actions: Record<typeof control, Action> = {
      use: { control: "use", hand: "primary", hold_ms: 100 },
      assist: { control: "assist", kind: "harvest", target: rock.id, until: { count: 1 } },
      interact: { control: "interact", target: rock.id, verb: "harvest", hold_ms: 100 },
    };
    return until(s, s.act(actions[control]), 5)?.detail?.gained;
  };
  expect(mine()).toEqual({ stone: 8, flint: 3 });
  expect(mine("rock", 1, "assist")).toEqual({ stone: 8, flint: 3, ore: 1 });
  expect(mine("metal_rock", undefined, "interact")).toEqual({ ore: 8, stone: 3 });
  expect(mine("rubble")).toEqual({ stone: 8 });
});

test("gathering earns a stat point that raises a vital's maximum once", () => {
  expect(makeWorld().selfChannel().level).toBeUndefined();
  const s = open({ leveling: true, me: { items: { stone_hatchet: 1 }, hold: "stone_hatchet" }, things: [{ type: "tree", x: 0, z: -2 }] });
  expect(s.got[0]).toMatchObject({ capabilities: { controls: expect.arrayContaining(["level_up"]), level_stats: expect.arrayContaining(["weight"]) } });
  const self = () => s.observe({ self: {} }).channels.self!;
  expect(self()).toMatchObject({ level: 1, xp: 0, stat_points: 0 });
  const tree = s.observe({ entities: {} }).channels.entities!.items[0]!;
  until(s, s.act({ control: "assist", kind: "harvest", target: tree.id, until: { count: 30 } }), 50);
  expect(self()).toMatchObject({ level: 2, xp: 48, stat_points: 1 });
  const spend = () => s.outcomes(s.act({ control: "level_up", stat: "weight" }))[0]!;
  const before = self().vitals.weight![1];
  expect(spend().status).toBe("completed");
  expect(self().vitals.weight![1]).toBe(before + 10);
  expect(self().stat_points).toBe(0);
  expect(spend().status).toBe("failed");
  expect(s.observe({ inventory: {} }).channels.inventory!.weight![1]).toBe(before + 10);
});

test("a survivor at the weight limit can walk again after dropping one item", () => {
  const s = open({ me: { items: { stone: 600 } } });
  const walk = () => {
    s.act({ control: "move", forward: 1, strafe: 0, sprint: true, duration_ms: 500 });
    s.step(10);
  };
  expect(s.world.selfChannel().status).toContain("overloaded");
  walk();
  expect(s.world.me.z).toBe(0);
  s.act({ control: "items", op: "drop", slot: 0, count: 1 });
  expect(s.world.selfChannel().status).not.toContain("overloaded");
  walk();
  expect(s.world.me.z).toBeLessThan(0);
});

test("scene rates drain food and water and a survivor can drink in shallow water", () => {
  const dry = open({});
  dry.world.step(1200);
  expect(dry.world.selfChannel().vitals).toMatchObject({ food: [100, 100], water: [100, 100] });
  const s = open({ drain_per_minute: { food: 12, water: 36 }, terrain: { bounds: [-5, -5, 5, 5], features: [{ type: "water", depth: "shallow", rect: [1, 1, 4, 4] }] } });
  expect(s.got[0]).toMatchObject({ capabilities: { verbs: expect.arrayContaining(["drink"]) } });
  const drink = () => s.act({ control: "interact", target: s.world.me.id, verb: "drink" });
  drink();
  expect(s.got.at(-1)).toMatchObject({ actions: [{ accepted: false, code: "not_permitted" }] });
  s.world.step(1200);
  expect(s.world.me.food).toBeCloseTo(88);
  expect(s.world.me.water).toBeCloseTo(64);
  s.world.me.x = s.world.me.z = 2;
  expect(s.world.selfChannel().on).toBe("water");
  expect(s.outcomes(drink())[0]?.status).toBe("completed");
  expect(s.world.me.water).toBeCloseTo(89);
});
