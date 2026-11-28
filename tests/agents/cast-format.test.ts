// The situation format's smaller pieces: outcomes by the way a beat was reached, branches on what the player is, talk
// answers that roll, a story's own vars, the role hit, hours past midnight, props, and a leaver a glance once stood.

import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { Cast } from "../../server/cast/engine.ts";
import { knownOf } from "../../server/cast/library.ts";
import { KeptSurvivors } from "../../server/cast/memory.ts";
import { CastStage, type StagePlayer } from "../../server/cast/stage.ts";
import { CastTalk } from "../../server/cast/talk.ts";
import { validateCatalogue, type Beat, type Exchange, type Roll, type Scene } from "../../shared/cast/catalogue.ts";
import { hoursFaults, inHours } from "../../shared/cast/mixes.ts";
import { DEFAULT_SETTINGS, type Story } from "../../shared/cast/state.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { dryRun, dryWorld, edgesOf } from "../../tools/cast/dry.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { BLOCK, CastCity } from "../fixtures/castworld.ts";
import { camp } from "../kit/kit.ts";

const HOME = { x: 3 * BLOCK + 64, z: 3 * BLOCK + 64 };
const WAIT = (s: number) => ({ do: "wait" as const, s: [s, s] as [number, number] });
const NOTE = (text: string) => ({ do: "notice" as const, text });
const known = knownOf(compileContent(CORE_CONTENT).registry!);

/** A situation of a pedestrian `a` and another `b`, in the beats given. */
function situation(id: string, start: string, beats: Record<string, Beat>, more: Partial<Scene> = {}): Scene {
  return {
    id, name: id, about: "", place: { tags: ["plaza"] }, tags: ["social"], needs: ["walk", "emote", "speech"], weight: 0, cooldown: 60, most: 600,
    roles: [{ role: "a", archetypes: ["cast:pedestrian"], count: [1, 1] }, { role: "b", archetypes: ["cast:pedestrian"], count: [1, 1] }],
    start, beats, ...more,
  };
}

function setup(scenes: Scene[]) {
  const city = new CastCity();
  const cat = { ...CAST_CATALOGUE, scenes: [...CAST_CATALOGUE.scenes, ...scenes] };
  expect(validateCatalogue(cat, known)).toEqual([]);
  const cast = new Cast(city, cat, 11, ["walk", "emote", "speech", "queue"], { ...DEFAULT_SETTINGS, enabled: false });
  const survivors = new KeptSurvivors();
  cast.survivors = survivors;
  const bodies = new FakeBodies(city);
  const stage = new CastStage(cast, bodies, 5);
  cast.stage = stage;
  const talk = new CastTalk(cast, stage, 3);
  const players: StagePlayer[] = [{ name: "Ana", x: HOME.x + 12, z: HOME.z }];
  city.people = players;
  const run = (s: number) => city.run(s, () => {
    cast.step();
    stage.step(players);
    talk.step(players);
    bodies.move();
  });
  const play = (id: string): Story => {
    const s = cast.play(id, HOME, { now: true })!;
    run(1);
    return s;
  };
  const pidOf = (s: Story, role = "a") => s.parts.find((p) => p.role === role)!.pid!;
  const notes = () => survivors.notices.map((n) => n.text);
  return { city, cast, survivors, bodies, stage, talk, players, run, play, pidOf, notes };
}

const LONG = { a: [WAIT(300)], b: [WAIT(300)] };

test("signals that share a beat give their own outcomes, before the beat's", () => {
  const ways = situation("test:ways", "one", {
    one: { script: LONG, on: { attacked: { to: "hurt", then: [NOTE("struck")] }, harassed: { to: "hurt", then: [NOTE("pestered")] } } },
    hurt: { script: LONG, then: [NOTE("hurt")] },
  });
  // Each in a city of its own: a blow is trouble that sends the people near running.
  for (const [harm, first] of [[true, "struck"], [false, "pestered"]] as const) {
    const t = setup([ways]);
    const s = t.play("test:ways");
    t.stage.attacked(t.pidOf(s, "b"), "Ana", t.players, harm);
    expect([s.beat, t.notes()]).toEqual(["hurt", [first, "hurt"]]);
  }
});

test("a branch list takes the first that fits the lead; none fits and nothing moves", () => {
  const t = setup([situation("test:branch", "one", {
    one: {
      script: LONG,
      on: { talked: [{ if: { is: { met: "yes" } }, to: "friend" }, { if: { has: { "core:berry": 3 } }, to: "buyer", then: [NOTE("berries")] }, { if: { hours: [21, 4] }, to: "night" }] },
    },
    friend: { script: LONG },
    buyer: { script: LONG },
    night: { script: LONG },
  })]);
  const s = t.play("test:branch");
  expect(t.stage.signal(s, "talked", "Ana")).toBe(false);
  expect(s.beat).toBe("one");
  t.survivors.give("Ana", "core:berry", 3);
  t.stage.signal(s, "talked", "Ana");
  expect([s.beat, t.notes()]).toEqual(["buyer", ["berries"]]);
  t.survivors.memory("Ana").vars.met = "yes";
  const u = t.play("test:branch");
  t.stage.signal(u, "talked", "Ana");
  expect(u.beat).toBe("friend");
  // Past midnight, the hours wrap.
  delete t.survivors.memory("Ana").vars.met;
  t.survivors.take("Ana", "core:berry", 3);
  t.city.clock = 2;
  const v = t.play("test:branch");
  t.stage.signal(v, "talked", "Ana");
  expect(v.beat).toBe("night");
});

test("a roll leans on a var as it leans on luck, the player's or the story's", () => {
  const t = setup([]);
  const r: Roll = { roll: { win: 1, lose: 1 }, good: ["win"], bad: ["lose"], lean: { var: "rep", per: 1 } };
  const wins = (story: Story | null) => Array.from({ length: 400 }, () => t.stage.roll(r, "Ana", story)).filter((x) => x === "win").length;
  t.survivors.memory("Ana").vars.rep = 3;
  expect(wins(null)).toBeGreaterThan(270);
  t.survivors.memory("Ana").vars.rep = -3;
  expect(wins(null)).toBeLessThan(130);
  const story = { vars: { tries: 3 } } as unknown as Story;
  const byStory: Roll = { ...r, lean: { var: "story.tries", per: -1 } };
  expect(Array.from({ length: 400 }, () => t.stage.roll(byStory, "Ana", story)).filter((x) => x === "win").length).toBeLessThan(130);
});

const GAMBLE: Exchange = {
  start: "q",
  lines: { coin_ask: ["Double or nothing?"], coin_won: ["You win."], coin_lost: ["You lose."] },
  nodes: {
    q: {
      line: "coin_ask",
      options: [
        { label: "Flip a coin.", then: [NOTE("flipped")], roll: { won: 1, lost: 1 }, good: ["won"], bad: ["lost"] },
        { label: "Bet the lot.", then: [NOTE("bet")], roll: { jackpot: 1, bust: 1 }, good: ["jackpot"] },
      ],
    },
    won: { line: "coin_won", options: [{ label: "Bye." }] },
    lost: { line: "coin_lost", options: [{ label: "Bye." }] },
  },
};

test("a talk answer may roll to a node, or to a beat after its own outcomes", () => {
  const t = setup([situation("test:gamble", "one", {
    one: { script: LONG, talk: { a: "gamble" } },
    jackpot: { script: LONG, then: [NOTE("jackpot")] },
    bust: { script: LONG, then: [NOTE("bust")] },
  }, { exchanges: { gamble: GAMBLE } })]);
  const s = t.play("test:gamble");
  const pid = t.pidOf(s);
  const at = t.bodies.at(pid)!;
  t.players[0] = { name: "Ana", x: at.x + 1, z: at.z };
  t.talk.use(t.players[0]!, pid);
  t.stage.forceRoll = "lost";
  t.talk.pick("Ana", t.talk.panel("Ana")!.serial, 0);
  expect(t.talk.panel("Ana")!.line).toBe("You lose.");
  t.talk.pick("Ana", t.talk.panel("Ana")!.serial, 0);
  t.talk.use(t.players[0]!, pid);
  t.stage.forceRoll = "jackpot";
  t.talk.pick("Ana", t.talk.panel("Ana")!.serial, 1);
  // The answer's outcome first, then the beat's; with no `to` the talk ends.
  expect([s.beat, t.talk.panel("Ana"), t.notes()]).toEqual(["jackpot", null, ["flipped", "bet", "jackpot"]]);
  // Luck leans it as a beat's roll: at luck 3 a good branch comes most times.
  t.survivors.memory("Ana").luck = { by: 3, until: t.city.t + 1e6 };
  const won = Array.from({ length: 200 }, () => t.stage.roll(GAMBLE.nodes.q!.options[0] as Roll, "Ana", s)).filter((x) => x === "won").length;
  expect(won).toBeGreaterThan(160);
});

test("a talk answer's outcomes come before the beat its signal moves to", () => {
  const ask: Exchange = { start: "q", lines: { q: ["Help?"] }, nodes: { q: { line: "q", options: [{ label: "Yes.", then: [NOTE("answer")], signal: "help" }] } } };
  const t = setup([situation("test:help", "one", {
    one: { script: LONG, talk: { a: "ask" }, on: { "picked:help": "two" } },
    two: { script: LONG, then: [NOTE("beat")] },
  }, { exchanges: { ask } })]);
  const s = t.play("test:help");
  const pid = t.pidOf(s), at = t.bodies.at(pid)!;
  t.players[0] = { name: "Ana", x: at.x + 1, z: at.z };
  t.talk.use(t.players[0]!, pid);
  t.talk.pick("Ana", t.talk.panel("Ana")!.serial, 0);
  expect([s.beat, t.notes()]).toEqual(["two", ["answer", "beat"]]);
});

test("a story's own vars live and die with it; the player's are untouched", () => {
  const t = setup([situation("test:once", "one", {
    one: { script: LONG, on: { talked: [{ if: { is: { "story.paid": "yes" } }, to: "again" }, { to: "pay" }] } },
    pay: { script: LONG, then: [{ do: "set", name: "paid", to: "yes", scope: "story" }, { do: "add", name: "times", by: 1, scope: "story" }, NOTE("paid")], on: { talked: "one" } },
    again: { script: LONG, then: [NOTE("already")] },
  })]);
  const s = t.play("test:once");
  t.stage.signal(s, "talked", "Ana");
  t.stage.signal(s, "talked", "Ana");
  t.stage.signal(s, "talked", "Ana");
  expect([s.beat, s.vars, t.notes()]).toEqual(["again", { paid: "yes", times: 1 }, ["paid", "already"]]);
  expect(t.survivors.memory("Ana").vars).toEqual({});
  // Another story of it starts with none.
  const u = t.play("test:once");
  t.stage.signal(u, "talked", "Ana");
  expect(u.beat).toBe("pay");
  const bad = situation("test:bad_scope", "one", { one: { script: { a: [{ do: "set", name: "x", to: 1, scope: "world" as "story" }] }, on: { talked: [{ if: { is: { "story.X": "1" } }, to: "one" }] } } });
  const faults = validateCatalogue({ ...CAST_CATALOGUE, scenes: [...CAST_CATALOGUE.scenes, bad] }, known);
  expect(faults.some((f) => f.includes("scope is story"))).toBe(true);
  expect(faults.some((f) => f.includes("story.X: a story's var"))).toBe(true);
});

test("a blow raises the role's signal before the plain one; a kill by the cast raises player_killed", () => {
  const roles = situation("test:roles", "one", {
    one: { script: LONG, on: { "attacked:a": "a_hit", attacked: "any_hit", "harassed:b": "b_pestered", player_killed: "gloat" } },
    a_hit: { script: LONG },
    any_hit: { script: LONG },
    b_pestered: { script: LONG },
    gloat: { script: LONG },
  });
  const hit = (role: string, harm: boolean) => {
    const t = setup([roles]);
    const s = t.play("test:roles");
    t.stage.attacked(t.pidOf(s, role), "Ana", t.players, harm);
    return s.beat;
  };
  expect([hit("b", true), hit("a", true), hit("b", false), hit("a", false)]).toEqual(["any_hit", "a_hit", "b_pestered", "one"]);
  const t = setup([roles]);
  const w = t.play("test:roles");
  t.stage.killedPlayer(t.pidOf(w, "a"), "Ana");
  expect([w.beat, w.lead]).toEqual(["gloat", "Ana"]);
  const bad = situation("test:bad_role", "one", { one: { script: LONG, on: { "attacked:nobody": "one" } } });
  expect(validateCatalogue({ ...CAST_CATALOGUE, scenes: [...CAST_CATALOGUE.scenes, bad] }, known)).toContain("scene test:bad_role: beat one: on attacked:nobody: role nobody is not in the scene");
});

test("hours wrap past midnight in scenes and mixes, and the old split ranges still hold", () => {
  for (const [h, yes] of [[23, true], [2, true], [4, false], [12, false], [21, true]] as const) {
    expect([h, inHours([21, 4], h)]).toEqual([h, yes]);
    expect([h, inHours([[21, 24], [0, 4]], h)]).toEqual([h, yes]);
  }
  expect(inHours([9, 17], 12)).toBe(true);
  expect(hoursFaults([21, 4])).toEqual([]);
  expect(hoursFaults([[21, 24], [0, 4]])).toEqual([]);
  expect(hoursFaults([5, 5]).length).toBe(1);
  expect(hoursFaults([5, 25]).length).toBe(1);
  const night = situation("test:night", "one", { one: { script: LONG } }, { hours: [21, 4] });
  const mixes = [...(CAST_CATALOGUE.mixes ?? []), { id: "test:late", name: "Late", about: "", for: ["plaza" as const], hours: [22, 3] as [number, number], scenes: [{ scene: "test:night", w: 1 }] }];
  expect(validateCatalogue({ ...CAST_CATALOGUE, scenes: [...CAST_CATALOGUE.scenes, night], mixes }, known)).toEqual([]);
});

test("a scene's props are made for its role's people as they come in", () => {
  const t = setup([situation("test:medic", "one", { one: { script: { a: [{ do: "hold", item: "core:torch" }, WAIT(300)], b: [WAIT(300)] } } }, { props: { a: { "core:torch": 1, "core:jerky": 2 } } })]);
  const s = t.play("test:medic");
  t.run(2);
  const a = t.pidOf(s, "a"), b = t.pidOf(s, "b");
  expect([t.bodies.bags.get(a)!.get("core:torch"), t.bodies.held.get(a), t.stage.propsOf(a)]).toEqual([1, "core:torch", { "core:torch": 1, "core:jerky": 2 }]);
  expect([t.bodies.bags.get(b)!.get("core:torch") ?? 0, t.stage.propsOf(b)]).toEqual([0, null]);
  const bad = situation("test:bad_props", "one", { one: { script: LONG } }, { props: { c: { "core:torch": 1 }, a: { "core:unicorn": 1, "core:torch": 0 } } });
  const faults = validateCatalogue({ ...CAST_CATALOGUE, scenes: [...CAST_CATALOGUE.scenes, bad] }, known);
  expect(faults).toContain("scene test:bad_props: props: role c is not in the scene");
  expect(faults).toContain("scene test:bad_props: props: a gets core:unicorn, a whole number of an item");
  expect(faults).toContain("scene test:bad_props: props: a gets core:torch, a whole number of an item");
});

test("a killed person's props burn with its clothes; its own things are halved as before", () => {
  const { h, me, ada } = camp({ host: { cast: { activity: 0 } } });
  const host = h.host.cast, ents = h.world.ents, e = h.ent(ada), items = h.host.items, reg = h.world.reg;
  const medic: Scene = {
    id: "test:kit", name: "Kit", about: "", place: { tags: ["plaza"] }, tags: ["calm"], needs: ["walk", "emote"], weight: 0, cooldown: 60, most: 600,
    roles: [{ role: "medic", archetypes: ["cast:pedestrian"], count: [1, 1] }], script: { medic: [WAIT(300), { do: "leave" }] },
    props: { medic: { "core:pistol": 1, "core:torch": 1 } },
  };
  host.cast.library([...host.situations, medic]);
  const s = host.cast.play("test:kit", { x: ents.x[e]! + 6, z: ents.z[e]! }, { now: true })!;
  h.run(2000);
  const rec = h.host.records.byPid.get(s.parts[0]!.pid!)!;
  const name = rec.name;
  const has = (id: string) => items.held(rec).get(reg.index.get(id)!) ?? 0;
  expect([has("core:pistol"), has("core:torch")]).toEqual([1, 1]);
  h.host.survival.hurt(rec, 100000, me.pid);
  h.run(2000);
  const cache = [...h.host.records.byPid.values()].find((r) => r.name === `${name}'s cache`);
  const left = cache ? items.held(cache) : new Map<number, number>();
  expect([left.get(reg.index.get("core:pistol")!) ?? 0, left.get(reg.index.get("core:torch")!) ?? 0]).toEqual([0, 0]);
  expect(items.audit()).toEqual([]);
});

test("one who walked to the player and was stood by a reaction on its way out still goes", () => {
  const t = setup([situation("test:visit", "one", {
    one: { script: { a: [{ do: "goto", to: "player" }, { do: "emote", emote: "wave" }, { do: "leave" }], b: [{ do: "leave" }] } },
  })]);
  const s = t.play("test:visit");
  const pid = t.pidOf(s);
  const away = () => {
    const at = t.bodies.at(pid);
    return at ? Math.hypot(at.x - t.players[0]!.x, at.z - t.players[0]!.z) : Infinity;
  };
  for (let i = 0; i < 60 && !(s.phase === "leaving" && away() > 4); i++) t.run(1);
  expect(s.phase).toBe("leaving");
  // A glance, a wave back, a word: each stands it a moment where it is.
  t.stage.holdFor(pid, t.players[0]!.x, t.players[0]!.z, 1);
  t.run(5);
  const then = away();
  t.run(5);
  expect(away()).toBeGreaterThan(then + 5);
  t.run(200);
  expect([s.phase, t.stage.count]).toEqual(["done", 0]);
});

test("the dry run walks branches and talk rolls, and a run held to its scene's most is a fault", () => {
  const w = dryWorld();
  const sc = situation("test:dry", "one", {
    one: { script: { a: [WAIT(5)], b: [WAIT(5)] }, talk: { a: "gamble" }, on: { talked: [{ if: { is: { met: "yes" } }, to: "friend" }, { to: "stranger" }], done: "stranger" } },
    friend: { script: { a: [WAIT(3)] } },
    stranger: { script: { a: [WAIT(3)] }, on: { "attacked:a": { to: "end", then: [NOTE("ow")] } } },
    jackpot: { script: { a: [WAIT(3)] } },
    bust: { script: { a: [WAIT(3)] } },
  }, { exchanges: { gamble: GAMBLE }, most: 120 });
  const edges = edgesOf(sc);
  expect(edges.filter((e) => e.from === "one" && e.signal === "talked").map((e) => [e.to, e.rolled])).toEqual([["friend", true], ["stranger", true]]);
  expect(edges.filter((e) => e.signal.startsWith("answer ")).map((e) => e.to)).toEqual(["jackpot", "bust"]);
  const r = dryRun(sc, w.cat, w.known);
  expect(r.faults).toEqual([]);
  expect(r.unreached).toEqual([]);
  const held = situation("test:held", "one", { one: { script: { a: [WAIT(2)] }, on: { talked: "two" } }, two: { script: { a: [WAIT(500)] } } }, { most: 40 });
  expect(dryRun(held, w.cat, w.known).faults).toEqual(["one on talked to two: ran to its most of 40 s in two; nothing in its beats ended it"]);
});
