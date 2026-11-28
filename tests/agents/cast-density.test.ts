import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { MIXES } from "../../content/cast/mixes.ts";
import { castLine, castState } from "../../server/admin/cast.ts";
import { Governor, VIEW_M, dayShare, levelOf, parseHeads } from "../../server/cast/density.ts";
import { Cast } from "../../server/cast/engine.ts";
import { CastStage, type StagePlayer } from "../../server/cast/stage.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { Capability } from "../../shared/cast/catalogue.ts";
import { mixFor, validateMixes } from "../../shared/cast/mixes.ts";
import { DEFAULT_SETTINGS, type CastSettings, type Story } from "../../shared/cast/state.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { BLOCK, CastCity } from "../fixtures/castworld.ts";
import { camp, survivor } from "../kit/kit.ts";

const HOME = { x: 3 * BLOCK + 64, z: 3 * BLOCK + 64 };
const CAN: Capability[] = ["walk", "emote", "speech", "queue"];

function city(settings: Partial<CastSettings> = {}, seed = 11) {
  const city = new CastCity();
  const cast = new Cast(city, CAST_CATALOGUE, seed, CAN, { ...DEFAULT_SETTINGS, hostility: 0, model: "", ...settings });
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
  /** Every region of the city at one level. */
  const every = (level: number) => {
    for (let i = 0; i < cast.spots.cols * cast.spots.rows; i++) cast.density.set.set(i, level);
  };
  const here = () => stage.census(players[0]!.x, players[0]!.z, VIEW_M);
  return { city, cast, bodies, stage, players, run, every, here };
}

test("levels are named or numbered, the heads setting is five rising numbers, and a day's share runs between its points", () => {
  expect([levelOf("busy"), levelOf("Rare"), levelOf("0"), levelOf("loud"), levelOf("5")]).toEqual([4, 1, 0, null, null]);
  expect(parseHeads("0, 8,25,70,200")).toEqual([0, 8, 25, 70, 200]);
  expect(parseHeads("0,8,25,70")).toBeNull();
  expect(parseHeads("0,30,25,70,200")).toBeNull();
  expect(dayShare([[0, 0], [12, 1], [24, 0]], 6)).toBeCloseTo(0.5);
  expect(dayShare([[0, 0], [12, 1], [24, 0]], 25)).toBeCloseTo(1 / 12);
});

test("a region's own level follows what its spots hold and the hour: a beach busy by day, every street quiet before dawn", () => {
  const { cast } = city();
  const beach = cast.spots.regionAt(1930, 600), town = cast.spots.regionAt(HOME.x, HOME.z);
  expect(cast.density.auto(beach, 13)).toEqual({ level: 4, kind: "beach" });
  // Before dawn it is only its streets', and they are rare.
  expect(cast.density.auto(beach, 4).level).toBe(1);
  expect(cast.density.auto(town, 4).level).toBe(1);
  expect(cast.density.auto(town, 21).level).toBeGreaterThanOrEqual(3);
  expect(cast.density.level(beach, 13)).toMatchObject({ level: 4, auto: true });
});

test("a view's people come to what its level asks, up through the levels and down to none", () => {
  const t = city();
  for (const level of [1, 2, 3, 4]) {
    t.every(level);
    t.run(180);
    // Over the next 120 s: what the view asks (the pace leans a level by a fifth either way) and who is in it. Some of
    // those asked are always on their way in.
    let asked = 0, heads = 0, n = 0;
    t.run(120, () => {
      if (t.city.t % (10 * t.city.rate) !== 0) return;
      asked += t.cast.views.get("Ana")!.asked;
      heads += t.here().heads;
      n++;
    });
    asked /= n;
    heads /= n;
    expect(asked).toBeGreaterThanOrEqual(DEFAULT_SETTINGS.levelHeads[level]! * 0.8 - 0.5);
    expect(asked).toBeLessThanOrEqual(DEFAULT_SETTINGS.levelHeads[level]! * 1.2 + 0.5);
    expect({ level, heads: Math.round(heads), asked: Math.round(asked), enough: heads >= asked * 0.5, under: heads <= asked * 1.3 + 6 }).toMatchObject({ level, enough: true, under: true });
  }
  t.every(0);
  t.run(400);
  expect(t.cast.views.get("Ana")!.asked).toBe(0);
  expect(t.here().heads).toBeLessThanOrEqual(2);
});

test("an admin's level wins over a region's own and is kept through a restart", () => {
  const t = city();
  const r = t.cast.spots.regionAt(HOME.x, HOME.z), own = t.cast.density.level(r, 12);
  const mine = own.level === 4 ? 1 : 4;
  t.cast.density.set.set(r, mine);
  expect(t.cast.density.level(r, 12)).toMatchObject({ level: mine, auto: false });
  const again = new Cast(new CastCity(), CAST_CATALOGUE, 3, CAN, DEFAULT_SETTINGS);
  again.load(t.cast.save());
  expect(again.density.level(r, 12)).toMatchObject({ level: mine, auto: false });
  // A saved level the map has no region for is not taken.
  again.load(JSON.stringify({ ...JSON.parse(t.cast.save()), levels: [[9999, 4], [r, 7]] }));
  expect(again.density.set.get(9999)).toBeUndefined();
  expect(again.density.set.get(r)).toBe(mine);
});

test("no more than CastWalkersMost walk in a view at once, the rest stand, and everyone runs from a shot", () => {
  const t = city({ activity: 0, walkersMost: 20 });
  const base = t.cast.scenes.get("cast:beach_crowd")!;
  // Walkers going from spot to spot, over and over.
  t.cast.scenes.set("test:walkers", {
    ...base, id: "test:walkers", roles: [{ ...base.roles[0]!, count: [1, 200] }], choices: undefined, each: undefined, hours: undefined, cooldown: 0, most: 3600,
    script: { beachgoers: [{ do: "goto", to: { spot: "plaza" } }, { do: "wait", s: [1, 2] }, { do: "again", from: 0, times: [99, 99] }, { do: "leave" }] },
  });
  for (let dx = -40; dx <= 40; dx += 20) for (let dz = -40; dz <= 40; dz += 20) t.cast.spots.add({ x: HOME.x + dx, z: HOME.z + dz, tags: ["plaza"], cap: 50 });
  t.cast.play("test:walkers", { x: HOME.x + 10, z: HOME.z + 10 }, { count: 60, now: true });
  let most = 0, least = Infinity;
  t.run(60, () => {
    if (t.city.t % 30 !== 0 || t.city.t < 5 * 30) return;
    const n = t.here().movers;
    most = Math.max(most, n);
    least = Math.min(least, n);
  });
  expect(t.stage.count).toBe(60);
  expect(most).toBeLessThanOrEqual(22);
  expect(least).toBeGreaterThanOrEqual(10);
  t.stage.incident(HOME.x + 10, HOME.z + 10, "gunshot", null);
  let fled = 0;
  t.run(4, () => void (fled = Math.max(fled, t.here().movers)));
  expect(fled).toBeGreaterThan(30);
});

test("the governor scales every view down on a late share over budget, holds near it, and grows back slowly well under", () => {
  const g = new Governor();
  g.step(0.2, 0.09, 10, 1.5, 0.05);
  expect(g.factor).toBeCloseTo(0.9);
  expect(g.why).toBe("9% of a survivor's updates are late, over 5%");
  for (let i = 0; i < 30; i++) g.step(0.2, 0.09, 10, 1.5, 0.05);
  expect(g.factor).toBe(0.2);
  g.step(2, 0, 10, 1.5, 0.05);
  expect(g.why).toBe("Cast's tick 2.00 ms is over its 1.5 ms");
  g.step(1.2, 0.01, 10, 1.5, 0.05);
  expect([g.factor, g.why]).toEqual([0.2, "near its budgets: holding"]);
  g.step(0.1, 0.01, 10, 1.5, 0.05);
  g.step(0.1, 0.01, 10, 1.5, 0.05);
  expect(g.factor).toBe(0.2);
  g.step(0.1, 0.01, 10, 1.5, 0.05);
  expect(g.factor).toBeCloseTo(0.21);
  for (let i = 0; i < 60; i++) g.step(0.1, 0.01, 10, 1.5, 0.05);
  expect([g.factor, g.why]).toEqual([1, "nothing is over budget"]);
  // Its factor scales what every view asks.
  const t = city();
  t.every(3);
  const full = t.cast.asked(HOME.x, HOME.z);
  t.cast.governor.factor = 0.5;
  expect(t.cast.asked(HOME.x, HOME.z)).toBeCloseTo(full / 2);
});

test("the server's governor reads a survivor's late share, and cast says how far it holds back and why", () => {
  const { h } = camp();
  const ana = survivor(h, "Ana");
  h.say(ana, "cast on");
  const client = h.server.clients.find((c) => c?.name === "Ana")!;
  const period = 10 * TICK_RATE;
  // Just before the governor looks, her updates are reported half late.
  h.run(((period - (h.world.tick % period)) - 2) * (1000 / TICK_RATE));
  client.deferredShare = 0.5;
  h.run(4 * (1000 / TICK_RATE));
  expect(h.host.cast.cast.governor.factor).toBeCloseTo(0.9);
  expect(h.say(ana, "cast")[0]).toMatch(/the governor asks 90%: \d+% of a survivor's updates are late, over 5%\.$/);
});

test("ahead of a fast survivor, people are stood in place where nobody sees, and are there as it arrives", () => {
  const t = city();
  t.stage.logging = true;
  t.every(3);
  // Along the road at z 1028, east at 25 m/s.
  const ana = t.players[0]!;
  ana.x = 150;
  ana.z = 1028;
  const ahead = new Map<string, Story>(), alive = new Set<string>();
  t.run(50, () => {
    ana.x = Math.min(1850, ana.x + 25 / t.city.rate);
    for (const s of t.cast.stories.values()) if (s.asked?.ahead) ahead.set(s.id, s);
    for (const s of ahead.values()) {
      if (Math.hypot(ana.x - s.x, ana.z - s.z) > 60) continue;
      if (t.stage.census(s.x, s.z, 20).heads > 0) alive.add(s.id);
    }
  });
  expect(t.cast.counts.ahead).toBeGreaterThan(0);
  // Every body came in unseen; those of the stories ahead stood at their place, not walking in from far.
  const ins = t.stage.log.filter((l) => l.what === "in");
  expect(ins.filter((l) => l.seen)).toEqual([]);
  let stood = 0;
  for (const s of ahead.values()) for (const p of s.parts) {
    const at = ins.find((l) => l.pid === p.pid);
    if (at && Math.hypot(at.x - s.x, at.z - s.z) < 15) stood++;
  }
  expect(stood).toBeGreaterThan(0);
  // Passing them, she finds them there.
  expect(alive.size).toBeGreaterThan(0);
});

test("the filler plays a spot's mix: a beach party at night, its crowd dancing; a market at a cart by day", () => {
  expect(mixFor(MIXES, ["beach"], 12)!.id).toBe("cast:beach_day");
  expect(mixFor(MIXES, ["beach", "cart", "queue"], 21)!.id).toBe("cast:beach_party");
  expect(mixFor(MIXES, ["plaza", "storefront", "cart", "queue"], 12)!.id).toBe("cast:market");
  expect(mixFor(MIXES, ["corner", "sidewalk", "beat"], 23)!.id).toBe("cast:night_street");
  expect(mixFor(MIXES, ["corner", "sidewalk", "beat"], 4)!.id).toBe("cast:night_street");
  const t = city();
  t.city.clock = 21;
  t.players[0]!.x = 1930;
  t.players[0]!.z = 600;
  t.run(60);
  const party = new Set(MIXES.find((m) => m.id === "cast:beach_party")!.scenes.map((e) => e.scene));
  const mixed = [...t.cast.stories.values()].filter((s) => s.phase !== "planned" && s.history.includes("from the beach party mix"));
  expect(mixed.length).toBeGreaterThan(0);
  for (const s of mixed) expect(party.has(s.scene)).toBe(true);
  for (const s of mixed) if (s.scene === "cast:beach_crowd") expect(s.choices.vibe).toBe("party");
});

test("a mix that names a scene the catalogue lacks, or a choice its scene has not, is told in plain words", () => {
  const bad = { ...CAST_CATALOGUE, mixes: [{ id: "cast:odd", name: "Odd", about: "", for: ["beach" as const], scenes: [{ scene: "cast:nothing", w: 1 }, { scene: "cast:beach_crowd", w: 1, choices: { vibe: "rave" } }] }] };
  expect(validateMixes(bad)).toEqual(["mix cast:odd: cast:nothing is not a scene of the catalogue", "mix cast:odd: cast:beach_crowd: vibe=rave is not one of its choices"]);
  expect(validateMixes(CAST_CATALOGUE)).toEqual([]);
});

test("the admin page's console lines set a region's level and play a mix at a place, and cast.json shows the levels", () => {
  const { h } = camp();
  const ana = survivor(h, "Ana");
  h.say(ana, "cast on");
  const me = h.client(ana)!.body, x = Math.round(me.x), z = Math.round(me.z);
  const r = castLine(h.host, `cast region ${x} ${z} busy`);
  expect(r).toEqual({ why: "", said: expect.stringMatching(/^the region about \d+, \d+ is busy \(.+, set by an admin\): 200 people in a view there, before activity$/) });
  expect(castLine(h.host, "give me a pistol").why).toBe("only a cast line, on one line");
  expect(castLine(h.host, "cast on\ncast off").why).toBe("only a cast line, on one line");
  const played = castLine(h.host, `cast crowd beach_day 20 now at ${x + 20} ${z}`).said;
  expect(played).toMatch(/^Beach day: \d+ people there now in \d+ scenes? \(.+\)$/);
  h.run(2000);
  const state = JSON.parse(castState(h.host, Date.now()));
  const region = h.host.cast.cast.spots.regionAt(x, z);
  expect(state.density.levels.find((l: { i: number }) => l.i === region)).toMatchObject({ level: 4, auto: false });
  expect(state.survivors.find((v: { name: string }) => v.name === "Ana")).toMatchObject({ level: 4, auto: false, asked: expect.any(Number) });
  expect(state.density.governor).toMatchObject({ factor: 1, why: "nothing is over budget" });
  expect(state.mixes.map((m: { id: string }) => m.id)).toContain("cast:beach_day");
});

test("cast crowd plays a mix where you look, so many people in all, and cast mixes names them", () => {
  const { h } = camp();
  const ana = survivor(h, "Ana");
  h.say(ana, "cast on");
  expect(h.say(ana, "cast crowd nothing 10")[0]).toBe('no mix "nothing": cast mixes names them');
  expect(h.say(ana, "cast crowd beach_party 9000")[0]).toBe('"9000" is not a count from 1 to 400');
  const said = h.say(ana, "cast crowd beach_party 40 now")[0]!;
  expect(said).toMatch(/^Beach party: \d+ people there now in \d+ scenes? \(.+\)$/);
  expect(Number(said.match(/(\d+) people/)![1])).toBeGreaterThanOrEqual(30);
  expect(h.say(ana, "cast mixes").join("\n")).toContain("beach_party: Beach party, for beach");
});
