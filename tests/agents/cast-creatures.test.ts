// Animals as roles: one comes in and goes unseen as its role's named pet, follows its owner and then whoever holds an
// item, guards a place against outsiders but not its own people, raises its story's signals as it is fed, struck and
// killed, goes for a survivor only in a hostile scene at the right hostility and never one spared, and is nobody's to
// tame, ride, carry, open or claim in the real server.

import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { Cast } from "../../server/cast/engine.ts";
import { castBeast } from "../../server/cast/mark.ts";
import { CastStage, type CastBodies, type StagePlayer } from "../../server/cast/stage.ts";
import { beastId, validateCatalogue, type Archetype, type Role, type Scene, type Step } from "../../shared/cast/catalogue.ts";
import type { Character, Story } from "../../shared/cast/state.ts";
import { DEFAULT_SETTINGS } from "../../shared/cast/state.ts";
import { CMD_OPEN, RESULT_NOT_YOURS } from "../../shared/net/protocol.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { dryRun, dryWorld } from "../../tools/cast/dry.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { BLOCK, CastCity } from "../fixtures/castworld.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { flatMap } from "../fixtures/map.ts";
import * as kit from "../kit/kit.ts";

/** Fake bodies that keep what each was spawned as, and every attack asked of them. */
class Bodies extends FakeBodies {
  readonly kinds = new Map<number, { species: string; level: number | undefined }>();
  readonly attacks: { pid: number; target: { pid: number } | { player: string } }[] = [];
  override spawn(c: unknown, a: Archetype, x: number, z: number, _yaw = 0, level?: number): number {
    const pid = super.spawn(c, a, x, z);
    this.kinds.set(pid, { species: a.species, level });
    return pid;
  }
  override attack(pid: number, target: { pid: number } | { player: string }): boolean {
    this.attacks.push({ pid, target });
    return false;
  }
}

function setup(settings = {}) {
  const city = new CastCity();
  const cast = new Cast(city, CAST_CATALOGUE, 11, ["walk", "emote", "speech", "follow", "creature"], { ...DEFAULT_SETTINGS, enabled: false, ...settings });
  const bodies = new Bodies(city);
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

const HOME = { x: 3 * BLOCK + 64, z: 3 * BLOCK + 64 };
const PET: Role = { role: "pet", archetypes: [], creature: { species: ["core:raptor"], level: [4, 6], owner: "owner", name: "Doreen" }, count: [1, 1] };
const OWNER: Role = { role: "owner", archetypes: ["cast:pedestrian"], count: [1, 1] };
// A step is let go after two minutes, so a long stay is a few waits.
const STAY: Step[] = [{ do: "wait", s: [100, 100] }, { do: "wait", s: [100, 100] }, { do: "wait", s: [100, 100] }, { do: "leave" }];

function scene(id: string, script: Record<string, Step[]>, more: Partial<Scene> = {}): Scene {
  return { id, name: id, about: "", roles: [OWNER, PET], place: { tags: ["plaza"] }, script, tags: ["calm"], needs: ["walk", "follow", "creature"], weight: 0, cooldown: 0, most: 900, ...more };
}

/** Wakes one story of a scene at (x, z) for Ana, by hand. */
function play(t: ReturnType<typeof setup>, sc: Scene, x: number, z: number): Story {
  t.cast.scenes.set(sc.id, sc);
  const spot = t.cast.spots.add({ x, z, tags: sc.place.tags, cap: 20 });
  const s: Story = { id: `t${sc.id}`, scene: sc.id, spot, x, z, region: t.cast.spots.regionAt(x, z), phase: "planned", parts: [], choices: {}, slots: {}, for: ["Ana"], engaged: [], importance: 0, made: 0, since: 0, planned: 0, history: [] };
  t.cast.stories.set(s.id, s);
  t.cast.wake(s, t.city.t, t.players);
  return s;
}

const pidOf = (s: Story, role: string, k = 0) => s.parts.filter((p) => p.role === role)[k]!.pid!;

test("a creature role validates by species and verbs, not archetypes", () => {
  const known = { emotes: new Set(["wave"]), items: new Set(["core:torch"]), species: new Set(["core:raptor", "core:civilian"]) };
  const cat = { ...CAST_CATALOGUE, scenes: [scene("test:ok", { owner: STAY, pet: [{ do: "follow", whom: { role: "owner" } }, { do: "guard", r: 6 }, { do: "sound" }, { do: "leave" }] })] };
  expect(validateCatalogue(cat, known).filter((l) => l.includes("test:ok"))).toEqual([]);
  const bad = scene("test:bad", { owner: [{ do: "sound" }, { do: "leave" }], pet: [{ do: "say", line: "hello" }, { do: "leave" }] }, {
    roles: [OWNER, { ...PET, archetypes: ["cast:pedestrian"], creature: { species: ["core:unicorn"], owner: "pet" } }], needs: ["walk", "follow"],
  });
  const out = validateCatalogue({ ...CAST_CATALOGUE, scenes: [bad] }, known).filter((l) => l.includes("test:bad"));
  for (const words of ["needs creature", "names no archetypes", "core:unicorn is not in the content", "its owner pet", "an animal does not say", "only a creature role may sound"]) expect([words, out.some((l) => l.includes(words))]).toEqual([words, true]);
});

test("an animal of a creature role comes in and goes unseen, by its role's name, species and level", () => {
  const t = setup();
  t.players.push({ name: "Ana", x: HOME.x, z: HOME.z });
  const s = play(t, scene("test:walk", { owner: [{ do: "goto", to: "place" }, { do: "wait", s: [5, 5] }, { do: "leave" }], pet: [{ do: "follow", whom: { role: "owner" }, until: [20, 20] }, { do: "leave" }] }), HOME.x + 30, HOME.z);
  t.run(5);
  const pet = pidOf(s, "pet"), c = t.cast.people.byId.get(s.parts.find((p) => p.role === "pet")!.character) as Character;
  expect([c.name, c.archetype, t.bodies.kinds.get(pet)!.species]).toEqual(["Doreen", beastId("core:raptor"), "core:raptor"]);
  expect(t.bodies.kinds.get(pet)!.level).toBeGreaterThanOrEqual(4);
  expect(t.bodies.kinds.get(pet)!.level).toBeLessThanOrEqual(6);
  t.run(600);
  const mine = t.stage.log.filter((l) => l.pid === pet);
  expect(mine.map((l) => l.what)).toEqual(["in", "out"]);
  expect(t.stage.log.every((l) => !l.seen)).toBe(true);
});

test("an animal guards its place: an outsider takes fright, its own owner does not", () => {
  const t = setup();
  t.players.push({ name: "Ana", x: HOME.x - 120, z: HOME.z });
  const at = { x: HOME.x + 20, z: HOME.z };
  const s = play(t, scene("test:guard", { owner: [{ do: "goto", to: "place" }, ...STAY], pet: [{ do: "goto", to: "place" }, { do: "guard", r: 8, s: [300, 300] }, { do: "leave" }] }), at.x, at.z);
  t.run(150);
  const owner = pidOf(s, "owner"), pet = pidOf(s, "pet");
  const near = (pid: number) => Math.hypot(t.bodies.at(pid)!.x - at.x, t.bodies.at(pid)!.z - at.z);
  expect([near(pet) < 4, near(owner) < 4]).toEqual([true, true]);
  // Its owner stands within its reach, and nobody runs.
  t.run(20);
  expect([t.stage.answers.flee, t.stage.doing(owner)!.step]).toEqual([undefined, "wait"]);
  // People of another story come to stand about the same place: they run, and the guard stays at its post.
  const loiter = t.cast.play("cast:loiter", at, { now: true, count: 2 })!;
  t.run(20);
  const outsiders = loiter.parts.map((p) => p.pid).filter((p): p is number => p !== undefined);
  expect(outsiders.length).toBeGreaterThan(0);
  expect(t.stage.answers.flee).toBeGreaterThanOrEqual(outsiders.length);
  expect(outsiders.every((p) => /running from trouble|leave/.test(t.stage.doing(p)?.step ?? "leave"))).toBe(true);
  expect(t.stage.doing(pet)!.step).toBe("guarding the place");
});

test("feeding, striking and killing an animal raise fed, attacked and killed for its role", () => {
  const t = setup();
  t.players.push({ name: "Ana", x: HOME.x, z: HOME.z });
  const sc = scene("test:signals", {}, {
    start: "calm", script: undefined,
    beats: {
      calm: { script: { owner: STAY.slice(0, 1), pet: STAY.slice(0, 1) }, on: { "fed:pet": "fed" } },
      fed: { script: { owner: STAY.slice(0, 1), pet: STAY.slice(0, 1) }, on: { "attacked:pet": "hurt" } },
      hurt: { script: { owner: STAY.slice(0, 1), pet: STAY.slice(0, 1) }, on: { "killed:pet": "dead" } },
      dead: { script: { owner: [{ do: "leave" }] } },
    },
  });
  const s = play(t, sc, HOME.x + 20, HOME.z);
  t.run(30);
  const pet = pidOf(s, "pet");
  expect(t.stage.fed(pet, "Ana")).toBe(true);
  expect(t.stage.fed(pidOf(s, "owner"), "Ana")).toBe(false);
  expect(s.beat).toBe("fed");
  t.stage.attacked(pet, "Ana", t.players);
  expect(s.beat).toBe("hurt");
  const at = t.bodies.at(pet)!;
  t.stage.fallen(pet, "Ana", at.x, at.z);
  t.bodies.remove(pet);
  t.run(1);
  expect(s.beat).toBe("dead");
});

test("an animal goes for a survivor only in a hostile scene at hostility 2, never for one spared", () => {
  const bites = (hostile: boolean, hostility: number, spared: boolean) => {
    const t = setup({ hostility });
    t.players.push({ name: "Ana", x: HOME.x, z: HOME.z });
    const sc = scene(`test:bite_${hostile}_${hostility}_${spared}`, { owner: STAY, pet: [{ do: "wait", s: [8, 8] }, { do: "attack", target: "player" }, ...STAY] }, hostile ? { hostile: true, tags: ["hostile"] } : {});
    const s = play(t, sc, HOME.x + 15, HOME.z);
    if (spared) t.cast.rose("Ana", t.city.t);
    t.run(60);
    const pet = pidOf(s, "pet");
    return t.bodies.attacks.filter((a) => a.pid === pet && "player" in a.target).length > 0;
  };
  expect(bites(true, 2, false)).toBe(true);
  expect(bites(true, 1, false)).toBe(false);
  expect(bites(false, 2, false)).toBe(false);
  expect(bites(true, 2, true)).toBe(false);
});

test("struck in a scene that is not hostile, a pet runs to its owner rather than bite", () => {
  const t = setup({ hostility: 2 });
  t.players.push({ name: "Ana", x: HOME.x, z: HOME.z });
  // The owner walks to the place; the pet stays where it came in, well off.
  const s = play(t, scene("test:heel", { owner: [{ do: "goto", to: "place" }, ...STAY], pet: STAY }), HOME.x + 15, HOME.z);
  t.run(100);
  const pet = pidOf(s, "pet"), owner = pidOf(s, "owner");
  const apart = () => Math.hypot(t.bodies.at(owner)!.x - t.bodies.at(pet)!.x, t.bodies.at(owner)!.z - t.bodies.at(pet)!.z);
  const was = apart();
  t.stage.attacked(pet, "Ana", t.players);
  t.run(10);
  expect([t.bodies.attacks.filter((a) => a.pid === pet), t.stage.answers.fight]).toEqual([[], 1]);
  // It runs after its owner, who walks on to the place: it gains on it.
  expect(was - apart()).toBeGreaterThan(20);
  // Its owner struck: the pet would go for whoever did it, but may not here.
  t.stage.attacked(owner, "Ana", t.players);
  t.run(10);
  expect(t.bodies.attacks.filter((a) => a.pid === pet)).toEqual([]);
});

test("the reworked situations' dry runs walk every edge clean", () => {
  const w = dryWorld();
  for (const id of ["jurisdiction:border_pack", "roads:forkhorn_tow", "sky:hat_rack", "ranch:prize_show", "romance:jealous_raptor"]) {
    const sc = w.library.find((x) => x.id === id)!;
    expect(sc.roles.some((r) => r.creature)).toBe(true);
    expect([id, dryRun(sc, w.cat, w.known).faults]).toEqual([id, []]);
  }
});

// --- In the real server --------------------------------------------------------------------------------------------

const CHUNKS = 8, MIDDLE = { x: 256, z: 256 };

function server() {
  const { h, ada } = kit.camp({ place: { map: writeMap(flatMap(CHUNKS)), at: () => MIDDLE }, host: { cast: { hostility: 1, model: "", activity: 0, prey: false }, wakeRadius: 1 }, god: true, items: { "core:berry": 20 } });
  h.run(1000);
  const ch = h.host.cast, records = h.host.records, reg = h.reg;
  const bodies = (ch.stage as unknown as { bodies: CastBodies }).bodies;
  const play = (sc: Scene, at: { x: number; z: number }): Story => {
    ch.cast.scenes.set(sc.id, sc);
    const s = ch.cast.play(sc.id, at, { now: true })!;
    h.run(200);
    return s;
  };
  const apart = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
  return { h, ada, ch, records, reg, bodies, play, apart };
}

test("a pet follows its owner, then whoever holds the torch", () => {
  const t = server();
  const s = t.play(scene("test:torch", {
    owner: [{ do: "hold", item: "core:torch" }, { do: "goto", to: "slot" }, { do: "wait", s: [14, 14] }, { do: "carry", item: "core:torch", to: "player", hand: "player" }, ...STAY],
    pet: [{ do: "follow", whom: { role: "owner" }, until: [12, 12] }, { do: "follow", whom: "holder", item: "core:torch", until: [600, 600] }, ...STAY],
  }, { needs: ["walk", "follow", "carry", "creature"], props: { owner: { "core:torch": 1 } } }), { x: MIDDLE.x + 12, z: MIDDLE.z + 4 });
  const owner = pidOf(s, "owner"), pet = pidOf(s, "pet");
  expect(t.records.byPid.get(pet)!.kind).toBe(t.reg.index.get("core:raptor")!);
  t.h.run(10_000);
  expect(t.apart(t.bodies.at(pet)!, t.bodies.at(owner)!)).toBeLessThan(7);
  t.h.run(12_000);
  takeInHand(t.h, t.ada, t.reg.index.get("core:torch")!);
  kit.put(t.h, t.ada, { x: MIDDLE.x - 25, z: MIDDLE.z - 15 });
  t.h.run(15_000);
  expect(t.apart(t.bodies.at(pet)!, kit.pos(t.h, t.ada))).toBeLessThan(6);
  expect(t.apart(t.bodies.at(pet)!, t.bodies.at(owner)!)).toBeGreaterThan(15);
});

test("an animal of a story is nobody's to tame, ride, carry, open or claim, and food from the hand feeds it", () => {
  const t = server();
  const sc = scene("test:dodo", {}, {
    roles: [OWNER, { role: "pet", archetypes: [], creature: { species: ["core:dodo"], owner: "owner" }, count: [1, 1] }],
    start: "calm", script: undefined,
    beats: { calm: { script: { owner: STAY.slice(0, 1), pet: STAY.slice(0, 1) }, on: { "fed:pet": "fed" } }, fed: { script: {} } },
  });
  const s = t.play(sc, { x: MIDDLE.x + 3, z: MIDDLE.z });
  const pid = pidOf(s, "pet"), rec = t.records.byPid.get(pid)!, e = t.records.entOf.get(pid)!;
  const c = t.h.client(t.ada)!, me = kit.record(t.h, t.ada);
  expect([castBeast(rec), rec.kind, rec.team]).toEqual([true, t.reg.index.get("core:dodo")!, 0]);
  t.h.host.taming.out(rec, true);
  expect(rec.tame).toBeNull();
  expect(t.h.host.taming.give(rec, me, 1, "forced")).toBe(false);
  expect(rec.team).toBe(0);
  expect(t.h.host.riding.mount(c, e)).toBe(RESULT_NOT_YOURS);
  expect(t.h.host.carry.pickUp(c, e, true)).toBe(RESULT_NOT_YOURS);
  expect(t.h.host.breeding.unclaimed(rec)).toBe(false);
  expect(kit.send(t.h, t.ada, CMD_OPEN, (w) => w.u32(e))).toBe(RESULT_NOT_YOURS);
  // Knocked out it lies open to nobody: the use key on it opens nothing.
  rec.out = true;
  kit.put(t.h, t.ada, { x: kit.pos(t.h, e).x - 2.5, z: kit.pos(t.h, e).z });
  kit.use(t.h, t.ada, e);
  expect([c.open, t.h.host.carry.holding(c)]).toEqual([0, -1]);
  rec.out = false;
  expect(s.beat).toBe("calm");
  // Berries in hand: one goes to it, and its story hears it was fed.
  takeInHand(t.h, t.ada, t.reg.index.get("core:berry")!);
  kit.use(t.h, t.ada, e);
  expect([s.beat, kit.count(t.h, t.ada, "core:berry")]).toEqual(["fed", 19]);
  expect(t.h.host.items.audit()).toEqual([]);
});
