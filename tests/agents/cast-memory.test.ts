import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { Cast } from "../../server/cast/engine.ts";
import { KeptSurvivors, saw } from "../../server/cast/memory.ts";
import { CastStage, type StagePlayer } from "../../server/cast/stage.ts";
import { JOINED, WATCHED, type Scene } from "../../shared/cast/catalogue.ts";
import { DEFAULT_SETTINGS } from "../../shared/cast/state.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { BLOCK, CastCity } from "../fixtures/castworld.ts";
import { camp, count, restart, survivor } from "../kit/kit.ts";

const HOME = { x: 3 * BLOCK + 64, z: 3 * BLOCK + 64 };

function scene(id: string, o: Partial<Scene> = {}): Scene {
  return {
    id, name: id, about: "", place: { tags: ["plaza"] }, tags: ["social"], needs: ["walk", "emote", "speech"], weight: 0, cooldown: 100, most: 300,
    roles: [{ role: "a", archetypes: ["cast:pedestrian"], count: [1, 1] }], script: { a: [{ do: "wait", s: [2, 2] }, { do: "leave" }] }, ...o,
  };
}

function setup(scenes: Scene[], settings = {}) {
  const city = new CastCity();
  const cast = new Cast(city, { ...CAST_CATALOGUE, scenes: [...CAST_CATALOGUE.scenes, ...scenes] }, 3, ["walk", "emote", "speech", "queue"], { ...DEFAULT_SETTINGS, ...settings });
  const survivors = new KeptSurvivors();
  cast.survivors = survivors;
  const bodies = new FakeBodies(city);
  const stage = new CastStage(cast, bodies, 9);
  cast.stage = stage;
  const players: StagePlayer[] = [{ name: "Ana", x: HOME.x + 12, z: HOME.z }];
  city.people = players;
  const run = (s: number) => city.run(s, () => {
    cast.step();
    stage.step(players);
    bodies.move();
  });
  return { city, cast, survivors, stage, players, run };
}

test("a scene comes back by how deeply the player took part: passed, watched, joined", () => {
  const often = scene("test:often"), sometimes = scene("test:sometimes", { repeat: "sometimes" }), once = scene("test:once", { repeat: "once" });
  const t = setup([often, sometimes, once]);
  const m = t.survivors.memory("Ana"), rate = t.city.rate;
  const after = (sc: Scene, depth: number, s: number) => {
    saw(m, sc.id, 0);
    m.seen[sc.id]!.depth = depth;
    return t.cast.fits(sc, "Ana", Math.round(s * rate));
  };
  // Passed by: its cooldown, whatever it is.
  for (const sc of [often, sometimes, once]) expect([sc.id, after(sc, 0, 99), after(sc, 0, 101)]).toEqual([sc.id, false, true]);
  // Watched: three times as long, but for an often scene.
  expect([after(often, WATCHED, 101), after(sometimes, WATCHED, 299), after(sometimes, WATCHED, 301)]).toEqual([true, false, true]);
  // Joined: ten times for sometimes, never again for once.
  expect([after(sometimes, JOINED, 999), after(sometimes, JOINED, 1001), after(once, JOINED, 1e7)]).toEqual([false, true, false]);
  // Taking part is what the stage records: a word to one of its people.
  const s = t.cast.play("test:once", HOME, { now: true })!;
  expect(t.survivors.memory("Ana").seen["test:once"]!.depth).toBe(0);
  t.stage.signal(s, "watched", "Ana");
  expect(m.seen["test:once"]!.depth).toBe(WATCHED);
  t.stage.signal(s, "talked", "Ana");
  expect(m.seen["test:once"]!.depth).toBe(JOINED);
});

test("a scene's if is tested per player: vars, what it carries, the hour, a chance", () => {
  const sc = scene("test:if", { if: { is: { met: "yes" }, not: { banned: "yes" }, min: { score: 2, luck: 1 }, has: { "core:berry": 3 }, hours: [22, 4] } });
  const t = setup([sc]);
  const m = t.survivors.memory("Ana");
  const fits = () => t.cast.fits(sc, "Ana", 0);
  m.vars = { met: "yes", score: 2 };
  m.luck = { by: 1, until: 100 };
  t.survivors.give("Ana", "core:berry", 3);
  t.city.clock = 23;
  expect(fits()).toBe(true);
  // Past midnight is inside a span that wraps; noon is not.
  t.city.clock = 2;
  expect(fits()).toBe(true);
  t.city.clock = 12;
  expect(fits()).toBe(false);
  t.city.clock = 23;
  m.vars.banned = "yes";
  expect(fits()).toBe(false);
  delete m.vars.banned;
  m.vars.score = 1;
  expect(fits()).toBe(false);
  m.vars.score = 2;
  t.survivors.take("Ana", "core:berry", 1);
  expect(fits()).toBe(false);
  t.survivors.give("Ana", "core:berry", 1);
  // Luck runs out.
  expect(t.cast.fits(sc, "Ana", 200)).toBe(false);
  const rare = scene("test:rare", { if: { chance: 0.25 } });
  const r = setup([rare]);
  let yes = 0;
  for (let k = 0; k < 400; k++) if (r.cast.fits(rare, "Ana", 0)) yes++;
  expect(yes).toBeGreaterThan(60);
  expect(yes).toBeLessThan(140);
});

test("a follow-up brings the same person back to the same player later", () => {
  const first = scene("test:first", {
    script: undefined, start: "meet",
    beats: { meet: { script: { a: [{ do: "wait", s: [2, 2] }] }, then: [{ do: "follow_up", scene: "test:again", after: [200, 200], same: "a" }] } },
  });
  const again = scene("test:again", { script: { a: [{ do: "goto", to: "player" }, { do: "wait", s: [5, 5] }, { do: "leave" }] } });
  // The director plans nothing of its own here; only what is due wakes.
  const t = setup([first, again], { size: 0, activity: 0 });
  const s = t.cast.play("test:first", HOME, { now: true })!;
  const who = s.parts[0]!.character;
  expect(t.survivors.memory("Ana").due).toEqual([{ scene: "test:again", at: Math.round(200 * t.city.rate), same: { a: who } }]);
  t.run(190);
  expect(s.phase).toBe("done");
  expect(t.stage.count).toBe(0);
  expect([...t.cast.stories.values()].some((x) => x.scene === "test:again")).toBe(false);
  t.run(20);
  const back = [...t.cast.stories.values()].find((x) => x.scene === "test:again");
  expect(back?.for).toContain("Ana");
  expect(back?.lead).toBe("Ana");
  expect(back?.parts[0]!.character).toBe(who);
  expect(t.survivors.memory("Ana").due).toEqual([]);
});

test("Cast's memory stays on a survivor's record through a restart; a new one is clean", () => {
  const { h, ada } = camp({ save: true });
  const host = h.host.cast;
  const sc = host.cast.scenes.get("tourists:follow_the_umbrella")!;
  expect(sc).toBeDefined();
  const ents = h.world.ents, e = h.ent(ada);
  const berries = count(h, ada, "core:berry");
  const s = host.cast.play(sc.id, { x: ents.x[e]! + 10, z: ents.z[e]! }, { now: true })!;
  expect(s.for).toContain("ada");
  expect(host.signal(s.id, "talked", "ada")).toBe(true);
  expect(s.beat).toBe("asked");
  expect(host.signal(s.id, "picked:lead", "ada")).toBe(true);
  expect(s.beat).toBe("follow");
  host.stage.forceRoll = "thanks";
  expect(host.signal(s.id, "done")).toBe(true);
  expect(s.beat).toBe("thanks");
  expect(count(h, ada, "core:berry")).toBe(berries + 5);
  const m = host.survivors.memory("ada")!;
  expect(m.vars).toEqual({ tours_rescued: 1 });
  expect(m.due.map((f) => [f.scene, Object.keys(f.same ?? {})])).toEqual([[sc.id, ["guide"]]]);
  expect(m.seen[sc.id]!.depth).toBe(JOINED);
  const due = m.due[0]!.at;
  h.run(60);
  const h2 = restart(h);
  survivor(h2, "ada");
  const kept = h2.host.cast.survivors.memory("ada")!;
  expect(kept.vars).toEqual({ tours_rescued: 1 });
  expect(kept.due.map((f) => f.scene)).toEqual([sc.id]);
  expect(kept.due[0]!.at).toBe(due);
  expect(kept.seen[sc.id]!.depth).toBe(JOINED);
  survivor(h2, "bo");
  const fresh = h2.host.cast.survivors.memory("bo")!;
  expect([fresh.vars, fresh.due, fresh.seen]).toEqual([{}, [], {}]);
  h2.host.shutdown();
});
