import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { Cast } from "../../server/cast/engine.ts";
import { JOINED, startOf, stepsOf, type Beat, type Scene } from "../../shared/cast/catalogue.ts";
import { KeptSurvivors } from "../../server/cast/memory.ts";
import { CastStage, type StagePlayer } from "../../server/cast/stage.ts";
import { DEFAULT_SETTINGS, type Story } from "../../shared/cast/state.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { BLOCK, CastCity } from "../fixtures/castworld.ts";

const HOME = { x: 3 * BLOCK + 64, z: 3 * BLOCK + 64 };

/** A situation of two roles, a pedestrian and two more, in the beats given. */
function situation(id: string, start: string, beats: Record<string, Beat>): Scene {
  return {
    id, name: id, about: "", place: { tags: ["plaza"] }, tags: ["social"], needs: ["walk", "emote", "speech"], weight: 0, cooldown: 60, most: 600,
    roles: [{ role: "a", archetypes: ["cast:pedestrian"], count: [1, 1] }, { role: "b", archetypes: ["cast:pedestrian"], count: [2, 2] }],
    start, beats,
  };
}

const WAIT = (s: number) => ({ do: "wait" as const, s: [s, s] as [number, number] });

function setup(scenes: Scene[]) {
  const city = new CastCity();
  const cast = new Cast(city, { ...CAST_CATALOGUE, scenes: [...CAST_CATALOGUE.scenes, ...scenes] }, 11, ["walk", "emote", "speech", "queue"], { ...DEFAULT_SETTINGS, enabled: false });
  const survivors = new KeptSurvivors();
  cast.survivors = survivors;
  const bodies = new FakeBodies(city);
  const stage = new CastStage(cast, bodies, 5);
  cast.stage = stage;
  const players: StagePlayer[] = [{ name: "Ana", x: HOME.x + 12, z: HOME.z }];
  city.people = players;
  const run = (s: number) => city.run(s, () => {
    cast.step();
    stage.step(players);
    bodies.move();
  });
  const play = (id: string): Story => cast.play(id, HOME, { now: true })!;
  const pidOf = (s: Story, role: string) => s.parts.find((p) => p.role === role)!.pid!;
  return { city, cast, survivors, bodies, stage, players, run, play, pidOf };
}

test("a plain scene is one beat, read through the same accessor; no signal moves it", () => {
  const meet = CAST_CATALOGUE.scenes.find((s) => s.id === "cast:meet_friend")!;
  expect(stepsOf(meet, undefined, "a")).toBe(meet.script!.a!);
  expect(startOf(meet)).toBe("main");
  const t = setup([]);
  const s = t.play("cast:meet_friend");
  t.run(2);
  expect(t.stage.signal(s, "talked", "Ana")).toBe(false);
  expect(s.beat).toBeUndefined();
  // It still counts as taking part, for when the scene may come back.
  expect(t.survivors.memory("Ana").seen["cast:meet_friend"]!.depth).toBe(JOINED);
  t.run(200);
  expect(t.bodies.emotes).toContain("talk");
});

test("speaking near a situation's people moves it to the beat that listens for talk", () => {
  const t = setup([situation("test:talk", "one", {
    one: { script: { a: [WAIT(60)], b: [WAIT(60)] }, on: { talked: "two" } },
    two: { script: { a: [{ do: "emote", emote: "wave_big" }] } },
  })]);
  const s = t.play("test:talk");
  t.run(2);
  expect(s.beat).toBe("one");
  t.stage.hear("Ana", HOME.x + 12, HOME.z, "hello there");
  t.run(1);
  expect(s.beat).toBe("two");
  expect(s.lead).toBe("Ana");
  t.run(3);
  expect(t.bodies.emotes).toContain("wave_big");
  // Its one step done, and the others with nothing in it, the beat names nowhere for done: the scene ends.
  expect(s.phase).toBe("done");
});

test("a beat is done when every part is through it; one with a time limit ends at it", () => {
  const t = setup([situation("test:clock", "one", {
    one: { script: { a: [WAIT(1)], b: [WAIT(3)] }, on: { done: "two" } },
    two: { script: { a: [WAIT(100)] }, most: 5 },
  })]);
  const s = t.play("test:clock");
  t.run(2);
  expect(s.beat).toBe("one");
  t.run(3);
  expect(s.beat).toBe("two");
  t.run(6);
  expect(s.phase).toBe("done");
  expect(s.history.some((h) => h === "two to end")).toBe(true);
});

test("coming close again and again is harassment, and so is a blow that does no harm", () => {
  const beats = { one: { script: { a: [WAIT(100)], b: [WAIT(100)] }, on: { harassed: "upset" } }, upset: { script: { a: [WAIT(100)] } } };
  const t = setup([situation("test:harass", "one", beats)]);
  const s = t.play("test:harass");
  t.run(2);
  for (const part of s.parts) {
    const at = t.bodies.at(part.pid!)!;
    t.players[0] = { name: "Ana", x: at.x + 1, z: at.z };
    t.run(1);
  }
  expect(s.beat).toBe("upset");
  const u = t.play("test:harass");
  t.run(2);
  t.stage.attacked(t.pidOf(u, "b"), "Ana", t.players, false);
  expect(u.beat).toBe("upset");
});

test("a player's blow raises attacked, and a killing blow died and killed for the role", () => {
  const t = setup([situation("test:hurt", "one", {
    one: { script: { a: [WAIT(100)], b: [WAIT(100)] }, on: { attacked: "hurt" } },
    hurt: { script: { b: [WAIT(100)] }, on: { "killed:a": "mourn" } },
    mourn: { script: { b: [WAIT(100)] } },
  })]);
  const s = t.play("test:hurt");
  t.run(2);
  const a = t.pidOf(s, "a");
  t.stage.attacked(a, "Ana", t.players);
  expect(s.beat).toBe("hurt");
  t.stage.attacked(a, "Ana", t.players, true, true);
  t.bodies.remove(a);
  t.run(1);
  expect(s.beat).toBe("mourn");
  expect(s.history).toContain("hurt to mourn");
  expect(s.lead).toBe("Ana");
  expect(t.cast.people.byId.get(s.parts.find((p) => p.role === "a")!.character)!.dead).toBe(true);
});

test("left: the story's players came close and then all went off", () => {
  const t = setup([situation("test:left", "one", {
    one: { script: { a: [WAIT(100)], b: [WAIT(100)] }, on: { left: "alone" } },
    alone: { script: { a: [WAIT(100)] } },
  })]);
  const s = t.play("test:left");
  t.run(3);
  expect(s.beat).toBe("one");
  t.players[0] = { name: "Ana", x: HOME.x + 120, z: HOME.z };
  t.run(2);
  expect(s.beat).toBe("alone");
});

test("an answer picked elsewhere moves a situation, as the talk panel will", () => {
  const t = setup([situation("test:pick", "one", {
    one: { script: { a: [WAIT(100)], b: [WAIT(100)] }, on: { "picked:help": "helped" } },
    helped: { script: { a: [WAIT(100)] } },
  })]);
  const s = t.play("test:pick");
  expect(t.stage.signal(s.id, "picked:refuse", "Ana")).toBe(false);
  expect(t.stage.signal(s.id, "picked:help", "Ana")).toBe(true);
  expect(s.beat).toBe("helped");
  expect(s.lead).toBe("Ana");
});

test("a roll leans to the good for a lucky player and to the bad for an unlucky one", () => {
  const t = setup([situation("test:roll", "one", {
    one: { script: { a: [WAIT(100)], b: [WAIT(100)] }, on: { talked: { roll: { win: 1, lose: 1 }, good: ["win"], bad: ["lose"] } } },
    win: { script: {} },
    lose: { script: {} },
  })]);
  const wins = (name: string, luck: number) => {
    t.survivors.memory(name).luck = { by: luck, until: luck ? 1e9 : 0 };
    let n = 0;
    for (let k = 0; k < 100; k++) {
      const s = t.play("test:roll");
      t.stage.signal(s, "talked", name);
      if (s.beat === "win") n++;
      expect(s.beat === "win" || s.beat === "lose").toBe(true);
      t.cast.finish(s, t.city.t);
    }
    return n;
  };
  const lucky = wins("Lucky", 3), plain = wins("Plain", 0), unlucky = wins("Unlucky", -3);
  expect(lucky).toBeGreaterThan(75);
  expect(unlucky).toBeLessThan(25);
  expect(plain).toBeGreaterThan(30);
  expect(plain).toBeLessThan(70);
});

test("outcomes give, take, set, add, pin, tell and bring luck; an unpaid take is lacks", () => {
  const t = setup([situation("test:outcomes", "one", {
    one: {
      script: {
        a: [
          { do: "give", item: "core:berry", n: 2 },
          { do: "take", item: "core:stone" },
          { do: "set", name: "mood", to: "kind" },
          { do: "add", name: "count", by: 2 },
          { do: "add", name: "count", by: 1 },
          { do: "luck", by: 2, s: 60 },
          { do: "pin", label: "Over here" },
          { do: "notice", text: "Someone waves you over." },
          { do: "take", item: "core:pistol" },
          WAIT(100),
        ],
      },
      on: { "lacks:core:pistol": "broke" },
    },
    broke: { script: { a: [WAIT(100)] }, then: [{ do: "notice", text: "You have no pistol." }] },
  })]);
  t.survivors.give("Ana", "core:stone", 3);
  const s = t.play("test:outcomes");
  t.run(5);
  expect(s.beat).toBe("broke");
  const m = t.survivors.memory("Ana");
  expect(t.survivors.count("Ana", "core:berry")).toBe(2);
  expect(t.survivors.count("Ana", "core:stone")).toBe(2);
  expect(m.vars).toEqual({ mood: "kind", count: 3 });
  expect(m.luck.by).toBe(2);
  expect(m.luck.until).toBeGreaterThan(t.city.t + 50 * t.city.rate);
  expect(t.survivors.pins.map((p) => p.label)).toEqual(["Over here"]);
  expect(t.survivors.notices.map((n) => n.text)).toEqual(["Someone waves you over.", "You have no pistol."]);
});
