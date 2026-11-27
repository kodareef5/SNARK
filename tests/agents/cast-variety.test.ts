import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { EMOTES } from "../../shared/anim/emotes.ts";
import { Cast, timedLength } from "../../server/cast/engine.ts";
import { CastStage, type StagePlayer } from "../../server/cast/stage.ts";
import { validateCatalogue, type Catalogue, type Scene } from "../../shared/cast/catalogue.ts";
import { DEFAULT_SETTINGS } from "../../shared/cast/state.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { BEACH, CastCity } from "../fixtures/castworld.ts";

function setup(cat: Catalogue = CAST_CATALOGUE, settings = {}) {
  const city = new CastCity();
  const cast = new Cast(city, cat, 11, ["walk", "emote", "speech", "queue"], { ...DEFAULT_SETTINGS, enabled: false, maxBodies: 400, ...settings });
  const bodies = new FakeBodies(city);
  const stage = new CastStage(cast, bodies, 5);
  cast.stage = stage;
  stage.logging = true;
  const players: StagePlayer[] = [];
  city.people = players;
  const run = (s: number) => city.run(s, () => {
    cast.step();
    stage.step(players);
    bodies.move();
  });
  return { city, cast, bodies, stage, players, run };
}

const SAND = { x: BEACH + 50, z: 1000 };

test("a beach crowd's people each do their own thing, not all the same", () => {
  const t = setup();
  t.players.push({ name: "Ana", x: SAND.x - 30, z: SAND.z });
  const s = t.cast.play("cast:beach_crowd", SAND, { count: 40, now: true })!;
  expect(s.parts.length).toBe(40);
  const doing = new Set(s.parts.map((p) => p.choices?.doing));
  expect(doing.size).toBeGreaterThanOrEqual(4);
  t.run(60);
  const emotes = new Set([...t.bodies.at_.values()].map((b) => b.emote).filter((e) => e));
  expect(emotes.size).toBeGreaterThanOrEqual(4);
});

test("a choice an admin holds is the same for everyone in the crowd", () => {
  const t = setup();
  t.players.push({ name: "Ana", x: SAND.x - 30, z: SAND.z });
  const s = t.cast.play("cast:beach_crowd", SAND, { count: 25, now: true, choices: { doing: "dance" } })!;
  expect(s.choices.doing).toBe("dance");
  expect(s.parts.every((p) => p.choices?.doing === undefined)).toBe(true);
  t.run(5);
  for (const p of s.parts) expect(t.stage.doing(p.pid!)!.choices.doing).toBe("dance");
});

test("an admin's now puts people at the place at once, even in sight", () => {
  const t = setup();
  t.players.push({ name: "Ana", x: SAND.x - 30, z: SAND.z });
  t.cast.play("cast:beach_crowd", SAND, { count: 30, now: true });
  t.run(4);
  const ins = t.stage.log.filter((l) => l.what === "in");
  expect(ins.length).toBe(30);
  expect(ins.every((l) => Math.hypot(l.x - SAND.x, l.z - SAND.z) < 30)).toBe(true);
});

test("a crowd walks in from about the compass over a while, unseen", () => {
  const t = setup();
  t.players.push({ name: "Ana", x: SAND.x - 30, z: SAND.z });
  const s = t.cast.play("cast:beach_crowd", SAND, { count: 30 })!;
  t.run(80);
  const ins = t.stage.log.filter((l) => l.what === "in");
  expect(ins.length).toBe(30);
  expect(ins.every((l) => !l.seen)).toBe(true);
  // The widest arc with nobody coming from it leaves more than a quarter of the compass that people came from.
  const bearings = ins.map((l) => Math.atan2(l.x - s.x, l.z - s.z)).sort((a, b) => a - b);
  let gap = bearings[0]! + 2 * Math.PI - bearings.at(-1)!;
  for (let i = 1; i < bearings.length; i++) gap = Math.max(gap, bearings[i]! - bearings[i - 1]!);
  expect(2 * Math.PI - gap).toBeGreaterThan(Math.PI / 2);
  const ticks = ins.map((l) => l.t);
  expect((Math.max(...ticks) - Math.min(...ticks)) / t.city.rate).toBeGreaterThan(5);
});

/** A catalogue of the real one's people and `scenes` alone. */
const only = (scenes: Scene[]): Catalogue => ({ ...CAST_CATALOGUE, scenes });
const errand = CAST_CATALOGUE.scenes.find((s) => s.id === "cast:errand_walk")!;

test("every scene that fits gets played in time, a light one too, not only the heaviest few", () => {
  const scenes = Array.from({ length: 30 }, (_, i): Scene => ({ ...errand, id: `cast:errand_${i}`, weight: i === 0 ? 0.5 : 1 + (i % 5), cooldown: 0 }));
  const t = setup(only(scenes), { enabled: true, size: 3000 });
  t.run(1200);
  const played = new Set([...t.cast.stories.values()].map((s) => s.scene));
  expect(played.size).toBe(30);
});

test("again loops part of a script the times rolled, and the clock counts the loops", () => {
  const loop: Scene = {
    ...errand, id: "cast:wave_loop", choices: undefined,
    script: { walker: [{ do: "goto", to: "place" }, { do: "emote", emote: "wave", s: [1, 1] }, { do: "again", from: 1, times: [2, 2] }, { do: "leave" }] },
  };
  expect(validateCatalogue(only([loop]), known()).filter((f) => f.startsWith("scene"))).toEqual([]);
  expect(timedLength(loop)).toBe(60 + 1 + 2);
  const t = setup(only([loop]));
  // On the road between two blocks.
  t.players.push({ name: "Ana", x: 1028, z: 1000 });
  t.cast.play("cast:wave_loop", { x: 1028, z: 1010 }, { now: true });
  t.run(60);
  expect(t.bodies.emotes.filter((e) => e === "wave").length).toBe(3);
});

test("the validator names a bad each and a bad again in plain words", () => {
  const bad: Scene = {
    ...errand, id: "cast:bad",
    each: { errand: [{ option: "nap" }], mood: [{ option: "x" }] },
    script: { walker: [{ do: "goto", to: "place" }, { do: "sync", name: "s" }, { do: "again", from: 1, times: [1, 2] }, { do: "again", from: 9, times: [1, 1] }, { do: "leave" }] },
  };
  const faults = validateCatalogue(only([bad]), known()).join("\n");
  expect(faults).toContain("each errand: nap is not one of its options");
  expect(faults).toContain("each mood is not one of the scene's choices");
  expect(faults).toContain("a loop may not hold a sync");
  expect(faults).toContain("from wants a step before it");
});

function known() {
  return { emotes: new Set(EMOTES.map((e) => e.id)), items: new Set(["core:pistol", "core:round_pistol", "core:flak_chest", "core:flak_legs", "core:flak_helmet", "core:flak_gloves", "core:flak_boots"]), species: new Set(["core:civilian", "core:compact", "core:fastback", "core:taxi", "core:panel_van", "core:patrol_sedan", "core:patrol_jeep", "core:muscle_car", "core:berlinetta"]) };
}
