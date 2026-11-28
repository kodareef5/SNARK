import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { VIEW_M } from "../../server/cast/density.ts";
import { Cast } from "../../server/cast/engine.ts";
import { memoryOf } from "../../server/cast/survivors.ts";
import { CastStage, type StagePlayer } from "../../server/cast/stage.ts";
import { standingWords } from "../../server/commands/cast.ts";
import type { Capability, Catalogue, Scene } from "../../shared/cast/catalogue.ts";
import { DEFAULT_SETTINGS, type CastSettings, type Story } from "../../shared/cast/state.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { BLOCK, CastCity } from "../fixtures/castworld.ts";

const HOME = { x: 3 * BLOCK + 64, z: 3 * BLOCK + 64 };
const CAN: Capability[] = ["walk", "emote", "speech", "queue"];
const FOLK = ["cast:pedestrian", "cast:worker", "cast:tourist"];

/** A scene of the tests' own: one role of these archetypes, which walks to the place, talks a while and goes. */
function chat(id: string, archetypes: string[]): Scene {
  return {
    id, name: id, about: "", roles: [{ role: "talker", archetypes, count: [1, 1] }], place: { tags: ["sidewalk", "corner", "plaza", "storefront"] },
    script: { talker: [{ do: "goto", to: "place" }, { do: "emote", emote: "talk", s: [20, 30] }, { do: "leave" }] },
    tags: ["calm"], needs: ["walk", "emote"], weight: 0, cooldown: 0, most: 300,
  };
}

/** The catalogue with every everyday person's routine kept to passing time and errands, never home. */
function noHome(cat: Catalogue): Catalogue {
  const keep = [{ hours: [0, 24] as [number, number], w: 2, scene: "cast:loiter" }, { hours: [0, 24] as [number, number], w: 1, scene: "cast:errand_walk" }];
  return { ...cat, archetypes: cat.archetypes.map((a) => (FOLK.includes(a.id) ? { ...a, routine: keep } : a)) };
}

/** Today's catalogue: nobody walks on, everybody leaves when its part ends. */
function noRoutines(cat: Catalogue): Catalogue {
  return { ...cat, archetypes: cat.archetypes.map(({ routine: _, ...a }) => a) };
}

function city(settings: Partial<CastSettings> = {}, cat: Catalogue = CAST_CATALOGUE, seed = 11) {
  const city = new CastCity();
  const cast = new Cast(city, { ...cat, scenes: [...cat.scenes, chat("test:chat", [...FOLK, "cast:beachgoer", "cast:jogger"]), chat("test:cops_only", ["cast:cop"])] }, seed, CAN, { ...DEFAULT_SETTINGS, hostility: 0, model: "", ...settings });
  const bodies = new FakeBodies(city);
  const stage = new CastStage(cast, bodies, 5);
  cast.stage = stage;
  const players: StagePlayer[] = [{ name: "Ana", ...HOME }];
  city.people = players;
  const run = (s: number, each?: () => void) => city.run(s, () => {
    cast.step();
    stage.step(players);
    bodies.move();
    each?.();
  });
  const every = (level: number) => {
    for (let i = 0; i < cast.spots.cols * cast.spots.rows; i++) cast.density.set.set(i, level);
  };
  const pidOf = (character: string) => stage.list().find((b) => b.character === character)?.pid;
  return { city, cast, bodies, stage, players, run, every, pidOf };
}

test("one body plays three stories in a row without leaving", () => {
  // A view that asks more than the server's bodies allow, so it is never over and its people walk on.
  const t = city({ maxBodies: 10 }, noHome(CAST_CATALOGUE));
  t.every(3);
  const first = t.cast.play("cast:errand_walk", { x: HOME.x + 20, z: HOME.z + 8 }, { now: true })!;
  const c = first.parts[0]!.character;
  t.run(1);
  const pid = t.pidOf(c)!;
  const seen = new Set<string>();
  let away = false;
  t.run(900, () => {
    if (t.city.t % t.city.rate !== 0 || seen.size >= 3) return;
    if (t.pidOf(c) !== pid) away = true;
    const s = t.stage.storyOf(pid);
    if (s) seen.add(s);
  });
  expect(away).toBe(false);
  expect(seen.size).toBeGreaterThanOrEqual(3);
  expect(t.stage.counts.walkedOn).toBeGreaterThanOrEqual(2);
});

test("a loiterer is taken into a new scene before anyone is minted", () => {
  const t = city({ maxBodies: 10, activity: 0 });
  const idle = t.cast.play("cast:loiter", { x: HOME.x + 20, z: HOME.z }, { count: 1, now: true })!;
  t.run(15);
  const c = idle.parts[0]!.character, pid = t.pidOf(c)!;
  expect(t.stage.doing(pid)!.story?.scene).toBe("cast:loiter");
  const people = t.cast.people.byId.size, entered = t.stage.counts.entered;
  const s = t.cast.play("test:chat", { x: HOME.x + 40, z: HOME.z + 10 })!;
  expect(s.phase).not.toBe("planned");
  expect(s.parts.map((p) => p.character)).toEqual([c]);
  expect(t.cast.people.byId.size).toBe(people);
  // The same body leaves its bench for it: nobody new comes into the world.
  expect(t.stage.storyOf(pid)).toBe(s.id);
  t.run(10);
  expect(t.stage.counts.entered).toBe(entered);
  expect(t.pidOf(c)).toBe(pid);
});

test("a body never takes a role that does not list its archetype", () => {
  const t = city({ maxBodies: 10, activity: 0 });
  const idle = t.cast.play("cast:loiter", { x: HOME.x + 20, z: HOME.z }, { count: 3, now: true })!;
  t.run(15);
  const idlers = new Set(idle.parts.map((p) => p.character));
  const s = t.cast.play("test:cops_only", { x: HOME.x + 30, z: HOME.z })!;
  expect(s.parts.some((p) => idlers.has(p.character))).toBe(false);
  // Over a busy half hour of walking on and being taken, every body's part is of a role that lists its kind.
  const busy = city({}, CAST_CATALOGUE, 23);
  busy.every(3);
  let checked = 0, wrong = 0;
  busy.run(1800, () => {
    if (busy.city.t % (5 * busy.city.rate) !== 0) return;
    for (const b of busy.stage.list()) {
      const d = busy.stage.doing(b.pid)!;
      if (!d.story || !d.role) continue;
      const role = busy.cast.scenes.get(d.story.scene)!.roles.find((r) => r.role === d.role)!;
      checked++;
      if (!role.archetypes.includes(d.c.archetype)) wrong++;
    }
  });
  expect(busy.stage.counts.walkedOn).toBeGreaterThan(20);
  expect(checked).toBeGreaterThan(500);
  expect(wrong).toBe(0);
});

test("over the head target a body leaves", () => {
  const t = city({ activity: 1 }, noHome(CAST_CATALOGUE));
  // A rare street asks some eight; a crowd of 30 stood there at once is far over it.
  t.every(1);
  t.cast.play("cast:street_crowd", { x: HOME.x + 30, z: HOME.z }, { count: 30, now: true });
  t.run(10);
  expect(t.cast.crowded(HOME.x + 30, HOME.z)).toBe(true);
  t.run(600);
  const v = t.cast.views.get("Ana")!;
  expect(t.stage.counts.home).toBeGreaterThanOrEqual(15);
  expect(t.stage.census(HOME.x, HOME.z, VIEW_M).heads).toBeLessThanOrEqual(Math.ceil(v.asked * 1.3) + 4);
  // In no survivor's view, a part's end is the body's way home.
  expect(t.cast.crowded(HOME.x + 1000, HOME.z + 1000)).toBeNull();
});

test("a featured person comes back to the same blocks", () => {
  const t = city({ maxBodies: 12, activity: 0 });
  const A = { x: HOME.x + 30, z: HOME.z }, B = { x: HOME.x + 900, z: HOME.z + 900 };
  const s = t.cast.play("cast:errand_walk", A, { now: true })!;
  t.run(3);
  const c = t.cast.people.byId.get(s.parts[0]!.character)!;
  t.cast.people.met(c, "Ana", 0.3, "waved", t.city.t);
  // It goes home; Ana walks off, and it is out of the world, kept where it left and its haunt.
  t.cast.finish(s, t.city.t, true);
  t.players[0]!.x = HOME.x - 600;
  t.run(240);
  expect(t.stage.has(c.id)).toBe(false);
  expect(c.away).toBeDefined();
  expect(c.haunts!.some((h) => Math.hypot(h.x - s.x, h.z - s.z) < 40)).toBe(true);
  // Its home far off, its haunt still brings it back: where it is off stage is the same each time it is read.
  c.home = t.cast.spots.regionAt(1950, 100);
  c.away!.t = -1e9;
  const hour = t.city.clock;
  expect(t.cast.people.whereAt(c, hour, t.city.t, t.city.rate)).toEqual(t.cast.people.whereAt(c, hour, t.city.t, t.city.rate));
  // Ana is back at its block: it is cast there again; at another block far off it never is.
  t.players[0]!.x = A.x - 40;
  let here = 0, there = 0;
  for (let k = 0; k < 8; k++) {
    const again = t.cast.play("cast:errand_walk", A)!;
    if (again.parts.some((p) => p.character === c.id)) here++;
    t.cast.finish(again, t.city.t, true);
    t.run(200);
  }
  t.players[0]!.x = B.x - 40;
  t.players[0]!.z = B.z;
  for (let k = 0; k < 8; k++) {
    const far = t.cast.play("cast:errand_walk", B)!;
    if (far.parts.some((p) => p.character === c.id)) there++;
    t.cast.finish(far, t.city.t, true);
    t.run(200);
  }
  expect(here).toBeGreaterThanOrEqual(2);
  expect(there).toBe(0);
});

test("a faction's members treat a player by its standing, which moves with what the player does to them and survives a restart", () => {
  const t = city({ maxBodies: 12, activity: 0, hostility: 1 });
  const ana = t.players[0]!;
  const crew = t.cast.play("cast:crew_red", { x: HOME.x + 20, z: HOME.z }, { count: 2, now: true })!;
  t.run(5);
  const [a, b] = crew.parts.map((p) => p.pid!);
  const m = t.cast.survivors.memory("Ana")!;
  expect(m.standing["cast:southside"] ?? 0).toBe(0);
  // Ana hurts one of the crew: the crew think less of her, its rivals more, and the police less.
  t.stage.attacked(a!, "Ana", t.players);
  expect(m.standing["cast:southside"]).toBeLessThanOrEqual(-2);
  expect(m.standing["cast:bayfront"]).toBeGreaterThan(0);
  expect(m.standing["cast:police"]).toBeLessThan(0);
  expect(standingWords(m.standing["cast:southside"]!)).toContain("distrusted");
  // The other of the crew warns her off as she comes near.
  const warn = CAST_CATALOGUE.archetypes.find((x) => x.id === "cast:gang_red")!.lines.warn!;
  const said = t.bodies.said.length;
  const at = t.bodies.at(b!)!;
  ana.x = at.x + 2;
  ana.z = at.z;
  t.run(8);
  expect(t.bodies.said.slice(said).some((line) => warn.some((w) => line.endsWith(w)))).toBe(true);
  expect(t.stage.sideOf(b!, "Ana")).toMatchObject({ name: "the Southside crew" });
  // A word with a Bayfront member lifts her standing with them, once a person.
  const teal = t.cast.play("cast:crew_teal", { x: HOME.x - 20, z: HOME.z }, { count: 1, now: true })!;
  t.run(2);
  const was = m.standing["cast:bayfront"]!;
  t.stage.talkedTo(teal.parts[0]!.pid!, "Ana");
  t.stage.talkedTo(teal.parts[0]!.pid!, "Ana");
  expect(m.standing["cast:bayfront"]).toBeCloseTo(was + 0.25);
  // Saved on her record and read back after a restart.
  expect(memoryOf(JSON.parse(JSON.stringify(m))).standing).toEqual(m.standing);
});

test("rival crews who meet glare, and now and then their clash plays", () => {
  const t = city({ maxBodies: 20, activity: 0, hostility: 1 });
  t.cast.player("Ana").rose = -Infinity;
  t.cast.play("cast:crew_red", { x: HOME.x + 20, z: HOME.z }, { count: 2, now: true });
  t.cast.play("cast:crew_teal", { x: HOME.x + 26, z: HOME.z + 4 }, { count: 2, now: true });
  let clash: Story | undefined;
  t.run(240, () => {
    clash ??= [...t.cast.stories.values()].find((s) => s.scene === "cast:gang_standoff");
  });
  expect(t.stage.counts.glares + t.stage.counts.clashes).toBeGreaterThan(0);
  // A standoff of rivals is cast from those on the corners before anyone new.
  if (clash) expect(clash.history[0]).toBe("rivals met here");
});

test("entries per minute on a held busy street fall compared with today", () => {
  const entries = (cat: Catalogue) => {
    const t = city({}, cat, 31);
    t.every(4);
    t.run(300);
    const before = t.stage.counts.entered;
    let heads = 0, n = 0;
    t.run(600, () => {
      if (t.city.t % (10 * t.city.rate) !== 0) return;
      heads += t.stage.census(HOME.x, HOME.z, VIEW_M).heads;
      n++;
    });
    return { perMin: (t.stage.counts.entered - before) / 10, heads: heads / n };
  };
  const today = entries(noRoutines(CAST_CATALOGUE)), lives = entries(CAST_CATALOGUE);
  console.log(`a held busy street: ${today.perMin.toFixed(1)} entries a minute and ${today.heads.toFixed(0)} heads today, ${lives.perMin.toFixed(1)} and ${lives.heads.toFixed(0)} with lives`);
  expect(lives.perMin).toBeLessThan(today.perMin * 0.7);
  expect(lives.heads).toBeGreaterThan(today.heads * 0.8);
});
