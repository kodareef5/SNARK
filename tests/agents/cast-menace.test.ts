// Players who harass, rob and kill Cast's people: wider answers in the moment (beg, bargain, surrender, play dead, call a
// friend, film, fight if able, run to an officer), a menace that rises and fades, rumours that spread by region, what
// follows later (server/cast/menace.ts and the consequences library), and the small bag a dead person leaves.

import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { Cast, POLICE } from "../../server/cast/engine.ts";
import { knownOf } from "../../server/cast/library.ts";
import { BOUNTY, HURT, KILL, REVENGE, WARY } from "../../server/cast/menace.ts";
import { KeptSurvivors, MENACE_HALF_S } from "../../server/cast/memory.ts";
import { CastStage, type StagePlayer } from "../../server/cast/stage.ts";
import { CastTalk } from "../../server/cast/talk.ts";
import { validateCatalogue, type Archetype, type ReactionTable, type Response, type Scene, type Step } from "../../shared/cast/catalogue.ts";
import { DEFAULT_SETTINGS, type Story } from "../../shared/cast/state.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { BLOCK, CastCity } from "../fixtures/castworld.ts";
import { camp, restart, survivor } from "../kit/kit.ts";

const HOME = { x: 3 * BLOCK + 64, z: 3 * BLOCK + 64 };
const WAIT = (s: number) => ({ do: "wait" as const, s: [s, s] as [number, number] });
const known = knownOf(compileContent(CORE_CONTENT).registry!);
const PEDESTRIAN = CAST_CATALOGUE.archetypes.find((a) => a.id === "cast:pedestrian")!;

/** A person who answers one stimulus one way, with a bag of five berries. */
function kind(id: string, on: ReactionTable["rows"][number]["on"], response: Response): { a: Archetype; t: ReactionTable } {
  return {
    a: { ...PEDESTRIAN, id, reactions: id, bag: [{ item: "core:berry", n: [5, 5] }] },
    t: { id, rows: [{ on, do: response, line: response === "bargain" ? "bargain" : undefined }] },
  };
}

/** People of the archetypes given, standing a long while in a plain scene. */
function standing(id: string, archetypes: string[], n: number, script: Step[] = [WAIT(600), { do: "leave" }]): Scene {
  return {
    id, name: id, about: "", place: { tags: ["plaza"] }, tags: ["social"], needs: ["walk", "emote", "speech"], weight: 0, cooldown: 60, most: 900,
    roles: [{ role: "a", archetypes, count: [n, n] }], script: { a: script },
  };
}

function setup(scenes: Scene[] = [], kinds: { a: Archetype; t: ReactionTable }[] = []) {
  const city = new CastCity();
  const cat = { ...CAST_CATALOGUE, archetypes: [...CAST_CATALOGUE.archetypes, ...kinds.map((k) => k.a)], reactions: [...CAST_CATALOGUE.reactions, ...kinds.map((k) => k.t)], scenes: [...CAST_CATALOGUE.scenes, ...scenes] };
  expect(validateCatalogue(cat, known)).toEqual([]);
  const cast = new Cast(city, cat, 11, ["walk", "emote", "speech", "queue", "weapon"], { ...DEFAULT_SETTINGS, enabled: false, maxPerPlayer: 80 });
  const survivors = new KeptSurvivors();
  cast.survivors = survivors;
  const bodies = new FakeBodies(city);
  bodies.survivors = survivors;
  const stage = new CastStage(cast, bodies, 5);
  cast.stage = stage;
  const talk = new CastTalk(cast, stage, 3);
  const players: StagePlayer[] = [{ name: "Ana", x: HOME.x + 12, z: HOME.z, yaw: 0 }];
  city.people = players;
  const run = (s: number) => city.run(s, () => {
    cast.step();
    stage.step(players);
    talk.step(players);
    bodies.move();
  });
  const play = (id: string, at = HOME): Story => {
    const s = cast.play(id, at, { now: true })!;
    run(1);
    return s;
  };
  const pidOf = (s: Story, k = 0) => s.parts[k]!.pid!;
  /** Puts player i `d` metres east of a body, looking at it. */
  const by = (pid: number, d = 1, i = 0) => {
    const at = bodies.at(pid)!;
    players[i] = { name: players[i]!.name, x: at.x + d, z: at.z, yaw: Math.atan2(-d, 0) };
  };
  /** Kills a body, struck last by a player. */
  const kill = (pid: number, who = "Ana") => {
    stage.attacked(pid, who, players, true, true);
    bodies.remove(pid);
    run(1);
  };
  return { city, cast, survivors, bodies, stage, talk, players, run, play, pidOf, by, kill };
}

test("a harassed crowd answers in at least four different ways", () => {
  const folk = ["cast:pedestrian", "cast:worker", "cast:tourist", "cast:jogger", "cast:beachgoer"];
  const t = setup([standing("test:crowd", folk, 40)]);
  const s = t.play("test:crowd");
  // A harmless shove for each of them, one after another.
  for (const part of s.parts) {
    if (part.pid === undefined || !t.bodies.alive(part.pid)) continue;
    t.by(part.pid);
    t.stage.attacked(part.pid, "Ana", t.players, false);
  }
  const kinds = Object.keys(t.stage.answers).filter((k) => k !== "say" && k !== "step_aside" && k !== "glance");
  expect(kinds.length).toBeGreaterThanOrEqual(4);
  // Harassing is a little menace, once a person.
  expect(t.stage.menace.of("Ana")).toBeGreaterThan(0);
});

test("one playing dead lies still while the player looks, and slips away once it leaves", () => {
  const possum = kind("test:possum", "attacked", "play_dead");
  const t = setup([standing("test:possum_scene", ["test:possum"], 1)], [possum]);
  const s = t.play("test:possum_scene");
  const pid = t.pidOf(s);
  t.by(pid, 4);
  t.stage.attacked(pid, "Ana", t.players, true);
  t.run(10);
  expect(t.stage.doing(pid)!.step).toBe("playing dead");
  expect(t.bodies.at_.get(pid)!.emote).toBe("play_dead");
  // The player walks off: it gets up and goes.
  t.players[0] = { name: "Ana", x: HOME.x + 60, z: HOME.z, yaw: 0 };
  t.run(5);
  expect(t.stage.doing(pid)!.step).not.toBe("playing dead");
  expect(t.bodies.at_.get(pid)!.emote).toBe("");
  expect(s.parts[0]!.step).toBe(1);
  expect(t.bodies.at_.get(pid)!.pace).toBeGreaterThan(0);
});

test("a bargain hands an item over through the bag, and the player is left alone", () => {
  const payer = kind("test:payer", "harassed", "bargain");
  const t = setup([standing("test:payer_scene", ["test:payer"], 1)], [payer]);
  const s = t.play("test:payer_scene");
  const pid = t.pidOf(s);
  t.by(pid, 2);
  t.stage.attacked(pid, "Ana", t.players, false);
  expect(t.survivors.count("Ana", "core:berry")).toBe(5);
  expect(t.bodies.bags.get(pid)!.get("core:berry")).toBe(0);
  expect(t.bodies.said.some((l) => l.includes("berry"))).toBe(true);
  expect(t.survivors.notices.some((n) => n.text.includes("to be left alone"))).toBe(true);
  t.run(5);
  // No police called, no fight: it walks off, and the city counts a robbery.
  expect([...t.cast.stories.values()].some((x) => x.scene === POLICE)).toBe(false);
  expect(t.stage.counts.calls).toBe(0);
  expect(t.stage.counts.robbed).toBe(1);
  expect(t.stage.doing(pid)!.step).toMatch(/^leav/);
  expect(t.stage.menace.of("Ana")).toBeGreaterThan(1);
});

test("a surrender drops what it holds and carries at its feet", () => {
  const meek = kind("test:meek", "attacked", "surrender");
  const t = setup([standing("test:meek_scene", ["test:meek"], 1)], [meek]);
  const s = t.play("test:meek_scene");
  const pid = t.pidOf(s);
  t.by(pid, 2);
  t.stage.attacked(pid, "Ana", t.players, true);
  expect(t.bodies.dropped).toEqual([{ pid, items: { "core:berry": 5 } }]);
  expect(t.stage.counts.robbed).toBe(1);
});

test("menace rises on a kill and not on self-defence, and halves in three hours", () => {
  const sc: Scene = { ...standing("test:jumped", ["cast:pedestrian"], 1, [{ do: "attack", target: "player" }, WAIT(600), { do: "leave" }]) };
  const t = setup([standing("test:one", ["cast:pedestrian"], 1), sc]);
  const victim = t.play("test:one");
  t.by(t.pidOf(victim), 2);
  t.kill(t.pidOf(victim));
  const m = t.stage.menace.of("Ana");
  expect(m).toBeCloseTo(HURT + KILL, 1);
  // One who went for Bo first: Bo killing it is no menace.
  t.run(5);
  t.players[0] = { name: "Ana", x: HOME.x + 40, z: HOME.z };
  t.players.push({ name: "Bo", x: HOME.x + 10, z: HOME.z });
  const jumper = t.cast.play("test:jumped", HOME, { now: true })!;
  jumper.for.splice(0, jumper.for.length, "Bo");
  t.cast.player("Bo").rose = -Infinity;
  t.run(2);
  t.kill(t.pidOf(jumper), "Bo");
  expect(t.stage.menace.of("Bo")).toBe(0);
  t.city.t += MENACE_HALF_S * t.city.rate;
  expect(t.stage.menace.of("Ana")).toBeCloseTo(m / 2, 1);
});

test("a known menace pays more at a vendor's, is refused when feared, and an officer watches it", () => {
  const t = setup([standing("test:vendor", ["cast:vendor"], 1), standing("test:cop", ["cast:cop"], 1), standing("test:one", ["cast:pedestrian"], 1)]);
  const victim = t.play("test:one");
  t.by(t.pidOf(victim), 2);
  t.kill(t.pidOf(victim));
  expect(t.stage.menace.known("Ana", HOME.x, HOME.z)).toBeGreaterThanOrEqual(WARY);
  // The street calms first: those who saw it have run.
  t.run(5);
  const vendor = t.play("test:vendor");
  const vp = t.pidOf(vendor);
  t.survivors.give("Ana", "core:berry", 30);
  t.by(vp, 2);
  expect(t.talk.use(t.players[0]!, vp)).toBe("");
  expect(t.talk.panel("Ana")!.options[0]!.label).toBe("Cooked meat, please. (12 berries)");
  t.talk.pick("Ana", t.talk.panel("Ana")!.serial, 0);
  expect(t.survivors.count("Ana", "core:berry")).toBe(18);
  t.talk.close("Ana");
  // Feared: the vendor will not talk at all.
  t.stage.menace.add("Ana", 4, HOME.x, HOME.z);
  t.run(5);
  expect(t.talk.use(t.players[0]!, vp)).toContain("will not talk to you");
  // An officer near a known menace keeps an eye on it.
  const cop = t.play("test:cop", { x: HOME.x + 40, z: HOME.z });
  const cp = t.pidOf(cop);
  t.run(5);
  t.players[0] = { name: "Ana", x: t.bodies.at(cp)!.x + 6, z: t.bodies.at(cp)!.z, yaw: 0 };
  const watched = t.stage.answers.watch ?? 0;
  t.run(6);
  expect(t.stage.answers.watch ?? 0).toBeGreaterThan(watched);
  expect(t.bodies.at_.get(cp)!.emote).toBe("watching_you");
});

test("a rumour spreads to the next region over a quarter hour and fades over hours", () => {
  const t = setup([standing("test:one", ["cast:pedestrian"], 1)]);
  const victim = t.play("test:one");
  t.by(t.pidOf(victim), 2);
  t.kill(t.pidOf(victim));
  const here = t.stage.menace.known("Ana", HOME.x, HOME.z), east = { x: HOME.x + 256, z: HOME.z };
  expect(here).toBeGreaterThan(3);
  expect(t.stage.menace.known("Ana", east.x, east.z)).toBe(0);
  t.city.t += 15 * 60 * t.city.rate;
  t.stage.menace.spread(t.city.t);
  const there = t.stage.menace.known("Ana", east.x, east.z);
  expect(there).toBeGreaterThan(0.2 * here);
  expect(there).toBeLessThan(t.stage.menace.known("Ana", HOME.x, HOME.z));
  for (let h = 0; h < 8; h++) {
    t.city.t += 3600 * t.city.rate;
    t.stage.menace.spread(t.city.t);
  }
  expect(t.stage.menace.known("Ana", HOME.x, HOME.z)).toBe(0);
  expect(t.stage.menace.known("Ana", east.x, east.z)).toBe(0);
  expect([...t.cast.regions.byIndex.values()].some((r) => r.rumours)).toBe(false);
});

test("killing a featured person among friends brings a bounty and a relative later, kept through a restart", () => {
  const { h, ada, me } = camp({ save: true, host: { cast: { activity: 0 } } });
  const host = h.host.cast, ents = h.world.ents, e = h.ent(ada);
  const at = { x: ents.x[e]! + 8, z: ents.z[e]! };
  const s = host.cast.play("cast:cart_queue", at, { now: true, count: 3 })!;
  h.run(2000);
  const vendor = s.parts.find((p) => p.role === "vendor")!;
  const name = host.cast.people.byId.get(vendor.character)!.name;
  const rec = h.host.records.byPid.get(vendor.pid!)!;
  h.host.survival.hurt(rec, 100000, me.pid);
  h.run(2000);
  const m = host.survivors.memory("ada")!;
  const due = new Map(m.due.map((f) => [f.scene, f]));
  expect(due.has(REVENGE)).toBe(true);
  expect(due.has(BOUNTY)).toBe(true);
  expect(due.get(REVENGE)!.slots?.victim).toBe(name);
  expect(m.menace.v).toBeGreaterThanOrEqual(KILL * 2);
  h.run(61_000);
  const h2 = restart(h);
  const back = survivor(h2, "ada");
  const kept = h2.host.cast.survivors.memory("ada")!;
  expect(kept.due.map((f) => f.scene).sort()).toEqual([...due.keys()].sort());
  expect(kept.menace.v).toBeGreaterThan(0);
  // Brought forward to now, it plays near her, about the one she killed.
  const revenge = kept.due.find((f) => f.scene === REVENGE)!;
  revenge.at = h2.world.tick;
  const e2 = h2.ent(back);
  for (const [dx, dz] of [[100, 0], [-100, 0], [0, 100], [0, -100]] as const) h2.host.cast.cast.spots.add({ x: h2.world.ents.x[e2]! + dx, z: h2.world.ents.z[e2]! + dz, tags: ["sidewalk", "plaza"], cap: 8 });
  h2.run(12_000);
  const story = [...h2.host.cast.cast.stories.values()].find((x) => x.scene === REVENGE);
  expect(story?.lead).toBe("ada");
  expect(story?.slots.victim).toBe(name);
  expect(story?.phase).not.toBe("planned");
  h2.host.shutdown();
});

test("a dead officer leaves a small bag: no armour, its pistol, a few rounds; the ledger balances", () => {
  const { h, me, ada } = camp({ host: { cast: { activity: 0 } } });
  const host = h.host.cast, ents = h.world.ents, e = h.ent(ada), items = h.host.items, reg = h.world.reg;
  const s = host.cast.play("cast:cop_beat", { x: ents.x[e]! + 6, z: ents.z[e]! }, { now: true, count: 1 })!;
  h.run(2000);
  const pid = s.parts[0]!.pid!;
  const rec = h.host.records.byPid.get(pid)!;
  const name = rec.name;
  const held = () => items.held(rec);
  expect(held().get(reg.index.get("core:flak_shirt")!)).toBe(1);
  h.host.survival.hurt(rec, 100000, me.pid);
  h.run(2000);
  const cache = [...h.host.records.byPid.values()].find((r) => r.name === `${name}'s cache`)!;
  expect(cache).toBeDefined();
  const left = items.held(cache);
  const ids = [...left.keys()].map((k) => reg.ids[k]!);
  expect(ids.some((id) => id.startsWith("core:flak"))).toBe(false);
  expect(left.get(reg.index.get("core:pistol")!)).toBe(1);
  expect(left.get(reg.index.get("core:round_pistol")!) ?? 0).toBeLessThanOrEqual(4);
  expect(items.audit()).toEqual([]);
  // Her menace rose: she killed an officer who never went for her.
  expect(host.stage.menace.of("ada")).toBeGreaterThan(KILL * 2 - 0.1);
  expect(h.say(ada, "cast")[0]).toMatch(/; your menace 6\.0, known here 6\.0\.$/);
});
