import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { Cast } from "../../server/cast/engine.ts";
import { knownOf } from "../../server/cast/library.ts";
import { KeptSurvivors } from "../../server/cast/memory.ts";
import { CastStage, type StagePlayer } from "../../server/cast/stage.ts";
import { CastTalk, TALK_IDLE_S } from "../../server/cast/talk.ts";
import { JOINED, validateCatalogue, type Beat, type Exchange, type Scene } from "../../shared/cast/catalogue.ts";
import { DEFAULT_SETTINGS, type Story } from "../../shared/cast/state.ts";
import { RESULT_FULL, RESULT_OK, RESULT_SHORT, RESULT_STALE } from "../../shared/net/protocol.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { BLOCK, CastCity } from "../fixtures/castworld.ts";
import { camp, count, pilot, pos, put, restart, send, survivor, until, use } from "../kit/kit.ts";
import { goodbye } from "../../client/core/talk.ts";
import { COMP_CAST } from "../../server/cast/host.ts";
import { CMD_TALK } from "../../shared/net/protocol.ts";

const HOME = { x: 3 * BLOCK + 64, z: 3 * BLOCK + 64 };
const WAIT = (s: number) => ({ do: "wait" as const, s: [s, s] as [number, number] });
const known = knownOf(compileContent(CORE_CONTENT).registry!);

/** One person of an archetype who waits a long while, in a plain scene: it offers its archetype's talk. */
function standing(id: string, archetype: string): Scene {
  return {
    id, name: id, about: "", place: { tags: ["plaza"] }, tags: ["social"], needs: ["walk", "emote", "speech"], weight: 0, cooldown: 60, most: 900,
    roles: [{ role: "a", archetypes: [archetype], count: [1, 1] }], script: { a: [WAIT(4), { do: "emote", emote: "wave" }, WAIT(600), { do: "leave" }] },
  };
}

const ASK: Exchange = {
  start: "q",
  lines: { q: ["Help me find my dog?"], sure: ["Thank you!"] },
  nodes: {
    q: { line: "q", options: [{ label: "Of course.", signal: "help", then: [{ do: "set", name: "helped", to: "yes" }], to: "sure" }, { label: "No." }] },
    sure: { line: "sure", options: [{ label: "Bye." }] },
  },
};

/** A situation whose first beat offers role a's talk: picking help moves it to a beat that gives jerky. */
function asking(): Scene {
  const beats: Record<string, Beat> = {
    one: { script: { a: [WAIT(300)], b: [WAIT(300)] }, talk: { a: "ask" }, on: { "picked:help": "two" } },
    two: { script: { a: [WAIT(300)], b: [WAIT(300)] }, then: [{ do: "give", item: "core:jerky", n: 1 }] },
  };
  return {
    id: "test:ask", name: "ask", about: "", place: { tags: ["plaza"] }, tags: ["social"], needs: ["walk", "emote", "speech"], weight: 0, cooldown: 60, most: 900,
    roles: [{ role: "a", archetypes: ["cast:pedestrian"], count: [1, 1] }, { role: "b", archetypes: ["cast:pedestrian"], count: [1, 1] }],
    start: "one", beats, exchanges: { ask: ASK },
  };
}

function setup(scenes: Scene[] = []) {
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
  /** Stands player `i` a metre from the body. */
  const beside = (pid: number, i = 0) => {
    const at = bodies.at(pid)!;
    players[i]!.x = at.x + 1;
    players[i]!.z = at.z;
  };
  return { city, cast, survivors, bodies, stage, talk, players, run, play, pidOf, beside };
}

test("use on a person opens its archetype's talk, and use again closes it", () => {
  const t = setup([standing("test:vendor", "cast:vendor")]);
  const pid = t.pidOf(t.play("test:vendor"));
  t.beside(pid);
  expect(t.talk.use(t.players[0]!, pid)).toBe("");
  const p = t.talk.panel("Ana")!;
  expect(p.name).toBe(t.stage.talkable(pid)!.c.name);
  expect(p.options.map((o) => o.label)).toEqual(CAST_CATALOGUE.exchanges!["cast:vendor_trade"]!.nodes.menu!.options.map((o) => o.label));
  expect(p.line.length).toBeGreaterThan(0);
  // The line is said out loud too, as its own.
  expect(t.bodies.said.at(-1)).toBe(`${p.name}: ${p.line}`);
  const v = t.talk.version("Ana");
  expect(t.talk.use(t.players[0]!, pid)).toBe("");
  expect([t.talk.panel("Ana"), t.talk.version("Ana") > v]).toEqual([null, true]);
  // A body none of Cast's is not taken.
  expect(t.talk.use(t.players[0]!, 9999)).toBeNull();
});

test("a trade settles whole, and is refused plainly when short or when the bag is full", () => {
  const t = setup([standing("test:vendor", "cast:vendor")]);
  const pid = t.pidOf(t.play("test:vendor"));
  t.beside(pid);
  t.survivors.give("Ana", "core:berry", 5);
  t.talk.use(t.players[0]!, pid);
  let p = t.talk.panel("Ana")!;
  // Cooked meat costs 8 berries: shown, but dimmed.
  expect(p.options[0]!.short).toBe(true);
  expect(t.talk.pick("Ana", p.serial, 0)).toEqual({ code: RESULT_SHORT, why: "That takes 8 berries, and you have 5." });
  expect([t.survivors.count("Ana", "core:berry"), t.survivors.count("Ana", "core:meat_cooked")]).toEqual([5, 0]);
  // Three more berries and the panel sees it at its next look.
  t.survivors.give("Ana", "core:berry", 3);
  t.run(1);
  p = t.talk.panel("Ana")!;
  const first = p.serial;
  expect(p.options[0]!.short).toBe(false);
  t.survivors.full.add("Ana");
  expect(t.talk.pick("Ana", first, 0).code).toBe(RESULT_FULL);
  expect(t.survivors.count("Ana", "core:berry")).toBe(8);
  t.survivors.full.clear();
  expect(t.talk.pick("Ana", first, 0)).toEqual({ code: RESULT_OK, why: "" });
  expect([t.survivors.count("Ana", "core:berry"), t.survivors.count("Ana", "core:meat_cooked")]).toEqual([0, 2]);
  // On to "anything else?", a node of its own: the old panel's number no longer picks.
  const next = t.talk.panel("Ana")!;
  expect(next.serial).not.toBe(first);
  expect(t.talk.pick("Ana", first, 0).code).toBe(RESULT_STALE);
  expect(t.bodies.emotes).toContain("thumbs_up");
  // Selling raw meat goes the other way.
  t.survivors.give("Ana", "core:meat", 5);
  expect(t.talk.pick("Ana", next.serial, 2).code).toBe(RESULT_OK);
  expect([t.survivors.count("Ana", "core:meat"), t.survivors.count("Ana", "core:berry")]).toEqual([0, 10]);
});

test("the person stands while talked to and goes on with its step after", () => {
  const t = setup([standing("test:walker", "cast:pedestrian")]);
  const s = t.play("test:walker"), pid = t.pidOf(s);
  t.beside(pid);
  t.talk.use(t.players[0]!, pid);
  // Its first step waits 4 s; held, it is still on it after 20.
  t.run(20);
  expect(s.parts[0]!.step).toBe(0);
  t.talk.close("Ana");
  // Let go, it waits its 4 s again, after any glance at the player standing by.
  t.run(15);
  expect(s.parts[0]!.step).toBeGreaterThan(0);
});

test("walking away, a long silence or trouble ends the talk", () => {
  const t = setup([standing("test:walker", "cast:pedestrian")]);
  const pid = t.pidOf(t.play("test:walker"));
  t.beside(pid);
  t.talk.use(t.players[0]!, pid);
  t.run(1);
  expect(t.talk.panel("Ana")).not.toBeNull();
  t.players[0]!.x += 6;
  t.run(1);
  expect(t.talk.panel("Ana")).toBeNull();
  t.beside(pid);
  t.talk.use(t.players[0]!, pid);
  t.run(TALK_IDLE_S - 2);
  expect(t.talk.panel("Ana")).not.toBeNull();
  t.run(4);
  expect(t.talk.panel("Ana")).toBeNull();
  // A blow sends it running: no time to talk then.
  t.beside(pid);
  t.talk.use(t.players[0]!, pid);
  t.stage.attacked(pid, "Ana", t.players, true);
  t.run(1);
  expect(t.talk.panel("Ana")).toBeNull();
  expect(t.talk.use(t.players[0]!, pid)).toMatch(/has no time to talk/);
});

test("one talk a person: a second player is told it is busy", () => {
  const t = setup([standing("test:walker", "cast:pedestrian")]);
  const pid = t.pidOf(t.play("test:walker"));
  t.players.push({ name: "Bo", x: 0, z: 0 });
  t.beside(pid, 0);
  t.beside(pid, 1);
  expect(t.talk.use(t.players[0]!, pid)).toBe("");
  const name = t.stage.talkable(pid)!.c.name;
  expect(t.talk.use(t.players[1]!, pid)).toBe(`${name} is busy talking.`);
  expect(t.talk.panel("Bo")).toBeNull();
  t.talk.close("Ana");
  expect(t.talk.use(t.players[1]!, pid)).toBe("");
});

test("talking counts as talk: the person is featured and remembers, the story joined", () => {
  const t = setup([standing("test:walker", "cast:pedestrian")]);
  const s = t.play("test:walker"), pid = t.pidOf(s);
  const c = t.stage.talkable(pid)!.c;
  expect(c.tier).toBe("extra");
  t.beside(pid);
  t.talk.use(t.players[0]!, pid);
  expect(c.tier).toBe("featured");
  expect(c.relations["Ana"]!.notes.at(-1)).toBe("Ana spoke to me");
  expect(s.engaged).toContain("Ana");
  expect(t.survivors.memory("Ana").seen["test:walker"]!.depth).toBe(JOINED);
});

test("a picked answer runs its outcomes and its signal moves the beat", () => {
  const t = setup([asking()]);
  const s = t.play("test:ask"), pid = t.pidOf(s, "a");
  t.beside(pid);
  t.talk.use(t.players[0]!, pid);
  const p = t.talk.panel("Ana")!;
  expect(p.options.map((o) => o.label)).toEqual(["Of course.", "No."]);
  expect(p.line).toBe("Help me find my dog?");
  expect(t.talk.pick("Ana", p.serial, 0).code).toBe(RESULT_OK);
  expect(t.survivors.memory("Ana").vars.helped).toBe("yes");
  expect(s.beat).toBe("two");
  expect(t.survivors.count("Ana", "core:jerky")).toBe(1);
  expect(s.lead).toBe("Ana");
  // On to its next node; its answer has no `to`, so the talk ends.
  const q = t.talk.panel("Ana")!;
  expect(q.line).toBe("Thank you!");
  t.talk.pick("Ana", q.serial, 0);
  expect(t.talk.panel("Ana")).toBeNull();
  // Role b's beat offers no talk of its own: it offers its archetype's.
  const b = t.pidOf(s, "b");
  t.beside(b);
  t.talk.use(t.players[0]!, b);
  expect(t.talk.panel("Ana")!.options[0]!.label).toBe("Where's somewhere worth seeing?");
});

test("directions pin the nearest landmark; with nothing near, the player is told so", () => {
  const t = setup([standing("test:walker", "cast:pedestrian")]);
  t.city.extraPlaces.push({ name: "Old Pier", kind: "landmark", x: HOME.x + 80, z: HOME.z });
  const pid = t.pidOf(t.play("test:walker"));
  t.beside(pid);
  t.talk.use(t.players[0]!, pid);
  const p = t.talk.panel("Ana")!;
  expect(t.talk.pick("Ana", p.serial, 0).code).toBe(RESULT_OK);
  expect(t.survivors.pins).toEqual([{ name: "Ana", x: HOME.x + 80, z: HOME.z, label: "Old Pier" }]);
  expect(t.bodies.emotes).toContain("point");
  // This city tells of no creatures: asking after one is answered with a notice. "Seen anything" shows by chance.
  t.talk.close("Ana");
  for (let k = 0; k < 20 && !t.talk.panel("Ana")?.options.some((o) => o.label === "Seen anything wild about?"); k++) {
    t.talk.close("Ana");
    t.talk.use(t.players[0]!, pid);
  }
  const q = t.talk.panel("Ana")!;
  t.talk.pick("Ana", q.serial, q.options.findIndex((o) => o.label === "Seen anything wild about?"));
  expect(t.survivors.notices.at(-1)).toEqual({ name: "Ana", text: "Nothing like that around here, it seems." });
});

test("the validator holds exchanges to items, nodes, signals and four answers", () => {
  const bad = asking();
  const ask = bad.exchanges!.ask!;
  ask.nodes.q!.options.push({ label: "Pay", cost: { "core:unicorn": 1 } }, { label: "Go", to: "nowhere" }, { label: "Shout", signal: "shout" });
  bad.beats!.one!.talk = { a: "ask", c: "ask" };
  const lines = validateCatalogue({ ...CAST_CATALOGUE, scenes: [...CAST_CATALOGUE.scenes, bad] }, known);
  expect(lines).toContain("scene test:ask: exchange ask: node q: has 1 to 4 options");
  expect(lines).toContain("scene test:ask: exchange ask: node q: option 3: costs core:unicorn, which is no item");
  expect(lines).toContain("scene test:ask: exchange ask: node q: option 4: to nowhere is not one of its nodes");
  expect(lines).toContain("scene test:ask: exchange ask: node q: option 5: no beat listens for picked:shout");
  expect(lines).toContain("scene test:ask: beat one: talk: role c is not in the scene");
  const cat = { ...CAST_CATALOGUE, archetypes: CAST_CATALOGUE.archetypes.map((a) => (a.id === "cast:jogger" ? { ...a, talk: "cast:nobody" } : a)) };
  expect(validateCatalogue(cat, known)).toContain("archetype cast:jogger: talk cast:nobody is not one of the catalogue's exchanges");
});

// In the server: the use key, the panel on the client, the answer over the wire, the ledger.

/** A camp with Cast on and nothing of its own playing, and a vendor standing two metres in front of ada. */
function vendorCamp(save = false) {
  const c = camp({ save, items: { "core:berry": 10 }, host: { cast: { activity: 0, hostility: 0 } } });
  const host = c.h.host.cast;
  host.cast.library([...host.situations, standing("test:vendor", "cast:vendor")]);
  const me = pos(c.h, c.ada), yaw = pilot(c.h, c.ada).yaw;
  const s = host.cast.play("test:vendor", { x: me.x + Math.sin(yaw) * 2, z: me.z + Math.cos(yaw) * 2 }, { now: true })!;
  expect(until(c.h, () => s.parts[0]!.pid !== undefined && c.h.host.records.entOf.has(s.parts[0]!.pid), 5)).toBe(true);
  return { ...c, host, s, e: c.h.host.records.entOf.get(s.parts[0]!.pid!)! };
}

test("the use key on a person shows the panel; an answer pays through the ledger; walking off ends it", () => {
  const { h, ada, host, e } = vendorCamp();
  use(h, ada, e);
  expect(until(h, () => ada.talk !== null, 2)).toBe(true);
  const t = ada.talk!;
  expect(t.name).toBe(h.host.records.byPid.get(h.world.ents.pid[e]!)!.name);
  expect(t.speaker).toBe(h.world.ents.handleOf(e));
  expect(t.options.map((o) => [o.label, o.short])).toEqual([
    ["Cooked meat, please. (8 berries)", false], ["Jerky for the road. (2 hide)", true], ["Buy my raw meat? (5 meat for 10 berries)", true], ["Just looking.", false],
  ]);
  // What lacks is refused with words, and nothing changes hands.
  expect(send(h, ada, CMD_TALK, (w) => (w.varint(t.serial), w.u8(1)))).toBe(RESULT_SHORT);
  expect(send(h, ada, CMD_TALK, (w) => (w.varint(t.serial), w.u8(0)))).toBe(RESULT_OK);
  expect([count(h, ada, "core:berry"), count(h, ada, "core:meat_cooked")]).toEqual([2, 2]);
  expect(until(h, () => ada.talk !== null && ada.talk.serial !== t.serial, 2)).toBe(true);
  expect(ada.talk!.options[0]!.short).toBe(true);
  // Goodbye by Escape's command, then again by the use key.
  goodbye(ada, ada.talk!.serial);
  expect(until(h, () => ada.talk === null, 2)).toBe(true);
  use(h, ada, e);
  expect(until(h, () => ada.talk !== null, 2)).toBe(true);
  use(h, ada, e);
  expect(until(h, () => ada.talk === null, 2)).toBe(true);
  // Opened once more, and walked away from.
  use(h, ada, e);
  expect(until(h, () => ada.talk !== null, 2)).toBe(true);
  const me = pos(h, ada);
  put(h, ada, { x: me.x - 12, z: me.z });
  expect(until(h, () => ada.talk === null, 3)).toBe(true);
  expect(host.talk.open).toBe(0);
});

test("a talk survives nothing across a restart", () => {
  const { h, ada, host, e } = vendorCamp(true);
  use(h, ada, e);
  expect(until(h, () => ada.talk !== null, 2)).toBe(true);
  expect(host.talk.open).toBe(1);
  h.run(61_000);
  const next = restart(h);
  const back = survivor(next, "ada");
  next.run(2000);
  expect([next.host.cast.talk.open, back.talk]).toEqual([0, null]);
  // Its people were swept: no body of a run before is left to talk to.
  expect([...next.host.records.byPid.values()].filter((r) => r.extra.has(COMP_CAST) && next.host.cast.stage.talkable(r.pid))).toEqual([]);
  next.host.shutdown();
});

test("an officer gives a clear approach or tells the player none is known", () => {
  const t = setup([standing("test:officer", "cast:cop")]);
  const pid = t.pidOf(t.play("test:officer"));
  t.beside(pid);
  const p = t.players[0]!;
  t.city.extraPlaces = [
    { kind: "landmark", name: "Pier", x: p.x + 50, z: p.z },
    { kind: "landmark", name: "Market", x: p.x, z: p.z + 70 },
  ];
  const ask = () => {
    t.talk.close("Ana");
    t.talk.use(p, pid);
    const talk = t.talk.panel("Ana")!;
    t.talk.pick("Ana", talk.serial, talk.options.findIndex(o => o.label.includes("safe")));
    return t.talk.panel("Ana")!.line;
  };
  t.cast.world.exposure = (a, b = a, party) => party?.includes("Ana") && a.x < p.x + 25 && b.x > p.x + 25 ? 1 : 0;
  expect(ask()).toContain("Market");
  expect(t.survivors.pins.map(pin => pin.label)).toEqual(["Market"]);
  t.cast.world.exposure = () => 1;
  expect(ask()).toContain("clear way");
  expect(t.survivors.pins).toHaveLength(1);
});
