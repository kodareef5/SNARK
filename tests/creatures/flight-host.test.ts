// Bodies the server flies (server/flight.ts) in a real host: a suited civilian through gates by a player's keys, its
// boots taking a landing, others seen a reaction late, the admin's cheats, and nothing changed where nothing flies.
import { expect, spyOn, test } from "bun:test";
import { Flight } from "../../server/flight.ts";
import { SUIT_STALL_TICKS } from "../../server/led-suit.ts";
import { placeFree } from "../../server/place.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { GATE_CATCH, GATE_FLEE, GATE_LAND, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { CITY_PLAYER_INPUTS, CITY_PLAYER_LAYOUT, CityPlayer } from "../../shared/flight/suit-city-player.ts";
import { layoutHash, readNet } from "../../shared/learn/net.ts";
import { SuitCraft } from "../../shared/flight/suit.ts";
import { Body, JET_BOOTS, JET_CAPACITY, JET_COAST_ON, JET_FIST, JET_FULL_SUIT, MF_LED } from "../../shared/sim/character.ts";
import { ACT_SWING } from "../../shared/sim/weapon.ts";
import { F_ALIVE, F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { lab, stateHash } from "../../tools/decide/world.ts";
import { suitUp } from "../../tools/flight/lab.ts";
import { scene } from "../../tools/flight/scenes.ts";
import { miamiStreets } from "../../tools/decide/streets.ts";
import { TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
import { stagedCities } from "../../server/commands/flight.ts";
import { SCENES, hashes } from "../fixtures/decide-scenes.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { ground, hut, suitedCamp, wall, walls } from "../fixtures/led-suit.ts";
import { until } from "../kit/kit.ts";

test("a suited civilian flown by the server passes its gates in order, unhurt", () => {
  const l = lab(flatMap(4), 1);
  try {
    const e = suitUp(l, 100, 2, 100, true, 0, JET_FULL_SUIT, 0);
    const f = l.host.flight.fly(e)!;
    f.policy = "off";
    f.course.add(GATE_PASS, 104, 4, 118, 0, 1, 2, 2, 0);
    f.course.add(GATE_PASS, 96, 6, 134, 0, 1, 2, 2, 0);
    f.course.add(GATE_PASS, 104, 4, 150, 0, 1, 2, 2, 0);
    f.course.faceAlong(100, 100);
    for (let t = 0; t < 12 * TICK_RATE && !f.pilot.done; t++) l.tick();
    expect([f.pilot.done, f.pilot.counts.gates, f.pilot.counts.hits]).toEqual([true, 3, 0]);
    const r = l.host.flight.report();
    expect(r.flyers).toBe(1);
    expect(r.decisions).toBeGreaterThan(3);
    expect(r.crafts.suit).toEqual({ flyers: 1, steps: f.pilot.counts.steps, decisions: f.pilot.counts.decisions, probes: f.pilot.counts.probes });
    expect(r.steps).toBeGreaterThanOrEqual(f.pilot.counts.steps);
  } finally {
    l.host.shutdown();
  }
});

test("others see a flown suit coast as the step's own rule says", () => {
  const l = lab(flatMap(4), 1);
  try {
    const e = suitUp(l, 100, 6, 60, true, 0, JET_FULL_SUIT, 0);
    const f = l.host.flight.fly(e)!;
    f.course.add(GATE_PASS, 100, 7, 120, 0, 1, 3, 3, 0);
    f.course.add(GATE_PASS, 100, 5, 190, 0, 1, 3, 3, 0);
    f.course.faceAlong(100, 60);
    const ents = l.world.ents;
    let coasting = 0, wrong = 0;
    for (let t = 0; t < 10 * TICK_RATE && !f.pilot.done; t++) {
      l.tick();
      const rule = ents.jetCoast[e] === JET_COAST_ON && ents.jetThrust[e] === 0 && (ents.flags[e]! & F_GROUNDED) === 0;
      if (rule) coasting++;
      if ((ents.coast[e] === 1) !== rule) wrong++;
    }
    expect(coasting).toBeGreaterThan(0);
    expect(wrong).toBe(0);
  } finally {
    l.host.shutdown();
  }
});

/** A civilian dropped from `y` metres with `gear`, its jet spent, landing on flat ground: the share of its health lost. */
function drop(gear: number, y: number): number {
  const l = lab(flatMap(4), 2);
  try {
    const e = suitUp(l, 100, y, 100, true, 0, gear, JET_CAPACITY);
    const f = l.host.flight.fly(e)!;
    f.course.add(GATE_LAND, 100, 0, 100, 0, 1, 2, 2, 3);
    const rec = l.host.records.byPid.get(l.world.ents.pid[e]!)!;
    const before = rec.vitals!.at(V_HEALTH, l.world.tick);
    for (let t = 0; t < 4 * TICK_RATE; t++) l.tick();
    expect((l.world.ents.flags[e]! & F_GROUNDED) !== 0).toBe(true);
    return (before - rec.vitals!.at(V_HEALTH, l.world.tick)) / rec.vitals!.max[V_HEALTH]!;
  } finally {
    l.host.shutdown();
  }
}

test("boots take a hard landing unhurt, as a player's do, and a body without them is hurt", () => {
  expect(drop(JET_FULL_SUIT, 30)).toBe(0);
  expect(drop(JET_FULL_SUIT & ~JET_BOOTS, 30)).toBeGreaterThan(0);
});

test("another body comes into a flyer's sight only a reaction later", () => {
  const l = lab(flatMap(4), 3);
  try {
    const e = suitUp(l, 100, 3, 100, true, 0, JET_FULL_SUIT, 0);
    const f = l.host.flight.fly(e)!;
    f.policy = "off";
    f.course.add(GATE_PASS, 100, 4, 160, 0, 1, 2, 2, 0);
    const seen: number[] = [];
    const tick = f.pilot.tick.bind(f.pilot);
    f.pilot.tick = (w, t, crowd, budget) => {
      seen.push(crowd.n);
      return tick(w, t, crowd, budget);
    };
    l.tick();
    l.host.spawnCreature("core:dodo", 104, 108, 1);
    for (let t = 0; t < 10; t++) l.tick();
    const reaction = l.host.rules.num("FlightReactionTicks");
    expect(reaction).toBeGreaterThan(0);
    // The tick the dodo came is seen `reaction` ticks after it: the second tick of the run.
    expect(seen.slice(0, reaction + 1).every((n) => n === 0)).toBe(true);
    expect(seen[reaction + 1]).toBe(1);
  } finally {
    l.host.shutdown();
  }
});

test("a flown suit's punch at a body within reach swings and hurts it, by the punch's damage", () => {
  const l = lab(flatMap(4), 4);
  try {
    const e = suitUp(l, 100, 4, 100, true, 0, JET_FULL_SUIT, 0), o = suitUp(l, 100, 4, 106, true, 0, JET_FULL_SUIT, 0);
    const flight = l.host.flight, other = flight.fly(o)!, f = flight.fly(e)!;
    other.course.add(GATE_STOP, 100, 4 + 0.9 + l.world.hf.heightAt(100, 106), 106, 0, 1, 2, 2, 1.5);
    flight.follow(f, o, false, 1);
    const rec = l.host.records.byPid.get(l.world.ents.pid[o]!)!, before = rec.vitals!.at(V_HEALTH, l.world.tick);
    let punched = -1, swung = false;
    for (let t = 0; t < 3 * TICK_RATE && rec.vitals!.at(V_HEALTH, l.world.tick) === before; t++) {
      l.tick();
      if (punched < 0 && l.world.ents.jetThrust[e] === JET_FIST) punched = f.punch;
      swung ||= l.world.ents.act[e] === ACT_SWING;
    }
    expect(punched).toBeGreaterThanOrEqual(0);
    expect(swung).toBe(true);
    expect(rec.vitals!.at(V_HEALTH, l.world.tick)).toBeLessThan(before);
  } finally {
    l.host.shutdown();
  }
});

test("a world where nothing flies moves as it does with the flight row taken out", () => {
  const runs = [false, true].map((detached) => {
    const s = SCENES.woodWander!(1);
    try {
      if (detached) s.w.host.flight.step = () => {};
      s.ticks = 10 * TICK_RATE;
      return [...hashes(s), stateHash(s.w.world)];
    } finally {
      s.w.host.shutdown();
    }
  });
  expect(runs[0]).toEqual(runs[1]);
});

test("the flyer cheat puts a suited flyer by the admin and sends it through its gates", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  const admin = h.join("admin");
  h.run(500);
  h.say(admin, "enablecheats");
  h.host.setSetting("FlightSuitPolicy", "off");
  expect(h.say(admin, "flyer slalom 4").join(" ")).toContain("8 gates");
  h.run(8000);
  const r = h.host.flight.report();
  expect(r.flyers).toBe(1);
  expect(r.list[0]!.gates).toBe(8);
  expect(r.list[0]!.hits).toBe(0);
  expect(h.host.flight.get(r.list[0]!.e)!.pilot.counts.gates).toBeGreaterThanOrEqual(2);
  expect(h.say(admin, "flyer clear").join(" ")).toContain("took away 1 flyer");
  h.run(200);
  expect(h.host.flight.report().flyers).toBe(0);
});

/** An admin in a dev world with cheats on who says `line`: the reply, the flyer it made, and the bodies there were before. */
function staged(line: string, map?: Uint8Array<ArrayBuffer>): { h: Harness; admin: ReturnType<Harness["join"]>; said: string; e: number; before: Set<number>; t0: number } {
  const h = new Harness({}, 1, 60, { dev: true, map });
  const admin = h.join("admin");
  h.run(500);
  h.say(admin, "enablecheats");
  const ents = h.world.ents, before = new Set<number>();
  for (let e = 0; e < ents.cap; e++) if ((ents.flags[e]! & F_ALIVE) !== 0) before.add(e);
  const t0 = h.world.tick, said = h.say(admin, line).join(" ");
  return { h, admin, said, e: h.host.flight.report().list[0]?.e ?? -1, before, t0 };
}

/** The first body alive now that was not before, other than `e`; -1 for none. */
function newcomer(h: Harness, before: Set<number>, e: number): number {
  const ents = h.world.ents;
  for (let o = 0; o < ents.cap; o++) if ((ents.flags[o]! & F_ALIVE) !== 0 && !before.has(o) && o !== e) return o;
  return -1;
}

test("flyer spot brings a dinosaur 2 to 3 s on and swaps the course a reaction later", () => {
  const { h, admin, said, e, before, t0 } = staged("flyer spot quarry ground hand reel");
  expect(said).toContain("a dodo comes");
  const ents = h.world.ents, f = h.host.flight.get(e)!;
  expect(f.course.kind[0]).toBe(GATE_PASS);
  let o = -1, came = -1, swapped = -1;
  h.run(4000, () => {
    if (o < 0 && (o = newcomer(h, before, e)) >= 0) came = h.world.tick;
    if (swapped < 0 && f.target >= 0) swapped = h.world.tick;
  });
  expect(h.world.reg.defs[ents.kind[o]!]!.id).toBe("core:dodo");
  expect((came - t0) / TICK_RATE).toBeGreaterThanOrEqual(2);
  expect((came - t0) / TICK_RATE).toBeLessThanOrEqual(3.3);
  expect(swapped - came).toBe(Math.round(h.host.rules.num("FlightReactionTicks")));
  expect([f.target, f.course.kind[0]]).toEqual([o, GATE_CATCH]);
  const gen = ents.gen[o]!;
  expect(h.say(admin, "flyer clear").join(" ")).toContain("took away 1 flyer and 1 dinosaur");
  h.run(200);
  expect(ents.gen[o] === gen && (ents.flags[o]! & F_ALIVE) !== 0).toBe(false);
  expect(h.host.flight.report().flyers).toBe(0);
});

test("flyer spot flies by the city player or the hand pilot, leaving the setting", () => {
  const [hand, city] = ["hand", "city-player"].map((pilot) => {
    const { h, said, e, before } = staged(`flyer spot threat air ${pilot} falcon`);
    const ents = h.world.ents, f = h.host.flight.get(e)!;
    let keyed = 0;
    h.run(5000, () => void (keyed += f.pilot.directKeys ? 1 : 0));
    const o = newcomer(h, before, e);
    return {
      said: said.replace(/flown by [^;]*;/, ""),
      keyed,
      decisions: h.host.flight.report().cityPlayer?.decisions ?? 0,
      setting: h.host.rules.text("FlightSuitPolicy"),
      threat: o >= 0 ? h.world.reg.defs[ents.kind[o]!]!.id : "",
      flees: f.target === o && f.course.kind[0] === GATE_FLEE,
      at: [ents.x[e]!, ents.y[e]!, ents.z[e]!],
    };
  });
  // The same spot staged for both: its leg, its height and speed, its dinosaur, when it comes and the seed.
  expect(hand!.said).toBe(city!.said);
  expect([hand!.keyed, hand!.decisions]).toEqual([0, 0]);
  expect(city!.keyed).toBeGreaterThan(0);
  expect(city!.decisions).toBeGreaterThan(0);
  expect([hand!.setting, city!.setting]).toEqual(["city-player", "city-player"]);
  expect([hand!.threat, hand!.flees, city!.threat, city!.flees]).toEqual(["core:pteranodon", true, "core:pteranodon", true]);
  expect(hand!.at).not.toEqual(city!.at);
});

test("flyer city stages the lab's route of a seed and moves its landing past the middle", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(miamiStreets()) });
  const admin = h.join("admin");
  h.run(500);
  h.say(admin, "enablecheats");
  const s = scene("city", 5), ch = s.city!.change, r2 = (v: number) => Math.round(v * 100) / 100;
  expect(h.say(admin, "flyer city hand 5").join(" ")).toContain("seed 5");
  const e = stagedCities(h.host)[0]!.e, f = h.host.flight.get(e)!, ents = h.world.ents;
  // The lab's scene of the seed, gate for gate, from its start.
  expect(Array.from({ length: f.course.n }, (_, i) => [f.course.kind[i], r2(f.course.gx[i]!), r2(f.course.gy[i]!), r2(f.course.gz[i]!)])).toEqual(s.gates.map((g) => [g.kind, g.x, g.y, g.z]));
  // It has flown a tick or two by the time the reply comes back.
  expect(Math.hypot(ents.x[e]! - s.start.x, ents.z[e]! - s.start.z)).toBeLessThan(2);
  expect(f.policy).toBe("off");
  let changed = -1;
  h.run((s.city!.latest + 2) * 1000, () => {
    if (changed < 0 && stagedCities(h.host)[0]?.changed) changed = h.world.tick;
  });
  expect(changed).toBeGreaterThan(0);
  expect(ch.kind).toBe("move");
  if (ch.kind === "move") expect([f.course.n, f.course.kind[0], r2(f.course.gx[0]!), r2(f.course.gz[0]!)]).toEqual([1, GATE_LAND, r2(ch.x), r2(ch.z)]);
  expect(h.say(admin, "flyer clear").join(" ")).toContain("took away 1 flyer");
});

test("FlightTurnRate holds the flyer's view to its rate, and FlightStepsPerTick its looks to their cap", () => {
  const l = lab(flatMap(4), 4);
  try {
    l.host.rules.assign("FlightTurnRate", "90", "console");
    l.host.rules.assign("FlightStepsPerTick", "48", "console");
    const e = suitUp(l, 100, 3, 100, true, 0, JET_FULL_SUIT, 0);
    const f = l.host.flight.fly(e)!;
    // A gate behind it: the view must come round.
    f.course.add(GATE_PASS, 100, 4, 70, 0, -1, 2, 2, 0);
    const most = Math.ceil(((90 / 360) * 65536) / TICK_RATE);
    let last = l.world.ents.yaw[e]!, turned = 0, over = 0;
    for (let t = 0; t < 3 * TICK_RATE; t++) {
      l.tick();
      const step = Math.abs((((l.world.ents.yaw[e]! - last + 32768) & 0xffff) - 32768));
      turned += step;
      if (step > most) over++;
      last = l.world.ents.yaw[e]!;
      // The first look of all has a tick to itself; after it, no tick passes the cap.
      if (t > 5) expect(l.host.flight.report().lastSteps).toBeLessThanOrEqual(48);
    }
    expect(over).toBe(0);
    expect(turned).toBeGreaterThan(most * 10);
  } finally {
    l.host.shutdown();
  }
});

test("a suit setting changed while a flyer is in the air reaches its pilot on its gate", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  const admin = h.join("admin");
  h.run(500);
  h.say(admin, "enablecheats");
  h.host.setSetting("FlightSuitPolicy", "off");
  h.say(admin, "flyer slalom 4");
  h.run(2500);
  const f = h.host.flight.get(h.host.flight.report().list[0]!.e)!;
  const craft = f.craft as SuitCraft, gate = f.pilot.gate;
  expect(craft.env.boost).toBeCloseTo(22, 1);
  expect((h.world.ents.flags[f.e]! & F_GROUNDED) === 0).toBe(true);
  expect(h.host.setSetting("SuitBoostSpeed", "28")).toBe("");
  h.run(100);
  expect(f.craft).not.toBe(craft);
  expect(f.pilot.craft).toBe(f.craft);
  expect((f.craft as SuitCraft).env.boost).toBeCloseTo(28, 1);
  expect(f.course.fast).toBeCloseTo(28, 1);
  expect(f.pilot.gate).toBeGreaterThanOrEqual(gate);
  h.run(6000);
  expect(f.pilot.counts.gates).toBeGreaterThan(gate);
  expect(f.pilot.counts.hits).toBe(0);
});

/** A city player whose keys are all its biases: full left, no buttons. */
function playerModel() {
  const n = CITY_PLAYER_INPUTS;
  return readNet({ layout: CITY_PLAYER_LAYOUT.name, hash: layoutHash(CITY_PLAYER_LAYOUT), sizes: [n, 8], weights: [Array(n * 8).fill(0)],
    biases: [[-1, 0, 0, 0, 1, 0, 0, 0]], mean: Array(n).fill(0), scale: Array(n).fill(1) }, CITY_PLAYER_LAYOUT);
}

test("the city player flies by default and gives the hand pilot a hover and a punch", () => {
  const l = lab(flatMap(4), 5);
  try {
    const e = suitUp(l, 100, 4, 100, true, 0, JET_FULL_SUIT, 0), o = suitUp(l, 100, 4, 140, true, 0, JET_FULL_SUIT, 0);
    const flight = l.host.flight, other = flight.fly(o)!, f = flight.fly(e)!;
    expect(l.host.rules.text("FlightSuitPolicy")).toBe("city-player");
    const gy = 4 + 0.9 + l.world.hf.heightAt(100, 140);
    other.course.add(GATE_STOP, 100, gy, 140, 0, 1, 2, 2, 1.5);
    flight.follow(f, o, false, 1);
    l.tick();
    expect([f.pilot.directKeys !== null, other.pilot.directKeys]).toEqual([true, null]);
    let near = -1;
    for (let t = 0; t < 6 * TICK_RATE && near < 0; t++) {
      l.tick();
      if (f.pilot.directKeys === null) near = Math.hypot(l.world.ents.x[e]! - 100, l.world.ents.z[e]! - 140);
    }
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(4);
    expect(Math.hypot(l.world.ents.x[o]! - 100, l.world.ents.y[o]! + 0.9 - gy, l.world.ents.z[o]! - 140)).toBeLessThan(1);
  } finally {
    l.host.shutdown();
  }
});

test("flyer city-player sends player keys to the host and land hand takes them back", () => {
  const weights = spyOn(Flight.prototype, "cityModel").mockReturnValue(playerModel());
  const { h, admin, e, said } = staged("flyer city-player", writeMap(flatMap(4)));
  try {
    expect(said).toContain("city player");
    const f = h.host.flight.get(e)!;
    h.run(100);
    expect(f.player).toBeInstanceOf(CityPlayer);
    expect([f.moveX, f.pilot.counts.steps]).toEqual([-127, 0]);
    expect(f.player!.decisions).toBeGreaterThan(0);
    expect(h.say(admin, "flyer land hand").join(" ")).toContain("coming down");
    h.run(100);
    expect([f.pilot.directKeys, f.policy]).toEqual([null, "off"]);
    expect(h.say(admin, "flyer land city-player").join(" ")).toContain("city player");
    h.run(100);
    expect([f.moveX, f.policy]).toEqual([-127, "city-player"]);
    weights.mockReturnValue("wrong layout");
    expect(h.say(admin, "flyer land city-player").join(" ")).toContain("wrong layout");
    // Without its weights the hand pilot flies a city player's course.
    h.run(100);
    expect(f.pilot.directKeys).toBeNull();
  } finally {
    weights.mockRestore();
    h.host.shutdown();
  }
});

test("a city player spawns on the caller's side of a wall and keeps its landing", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(flatMap(4)) });
  try {
    const admin = h.join("admin");
    h.run(500);
    h.say(admin, "enablecheats");
    const c = h.client(admin)!, p = c.body, a = c.heldYaw * 2 * Math.PI / 65536;
    const sideX = Math.cos(a), sideZ = -Math.sin(a), wall = h.reg.index.get("core:wall_stone")!;
    h.world.structs.add(wall, p.x + sideX, p.y + 1.5, p.z + sideZ, (c.heldYaw + 16384) & 65535, 0, 1000);
    const survivor = h.reg.move[h.reg.index.get("core:survivor")!]!;
    expect(placeFree(h.world, p.x + sideX, p.y + .05, p.z + sideZ, survivor.radius, survivor.height)).toBe(false);
    expect(placeFree(h.world, p.x + sideX * 2, p.y + .05, p.z + sideZ * 2, survivor.radius, survivor.height)).toBe(true);
    const origin = { x: p.x, y: p.y, z: p.z }, spawn = spyOn(h.host.creatures, "spawn");
    spyOn(h.host.flight, "cityModel").mockReturnValue(playerModel());
    const result = h.say(admin, "flyer city-player").join(" ");
    expect(result).toContain("city player is heading for the landing");
    const [kind, x, z, , , y] = spawn.mock.calls.find(call => call[4] === "admin")!;
    expect(kind).toBe(h.reg.index.get("core:survivor")!);
    expect(x).toBeCloseTo(origin.x - sideX * 2, 3);
    expect(z).toBeCloseTo(origin.z - sideZ * 2, 3);
    expect(y!).toBeCloseTo(origin.y + .05, 2);
    const f = h.host.flight.get(h.host.flight.report().list[0]!.e)!;
    expect(f.course.kind[0]).toBe(GATE_LAND);
    expect(f.course.gx[0]).toBeCloseTo(Math.min(h.world.hf.sizeX - .5, Math.max(.5, origin.x + Math.sin(a) * 96)), 2);
    expect(f.course.gz[0]).toBeCloseTo(Math.min(h.world.hf.sizeZ - .5, Math.max(.5, origin.z + Math.cos(a) * 96)), 2);
    spawn.mockClear().mockReturnValueOnce(-1);
    expect(h.say(admin, "flyer city-player").join(" ")).toContain("no room");
    expect(spawn.mock.calls.filter(call => call[4] === "admin")).toHaveLength(1);
  } finally {
    h.host.shutdown();
  }
});

/** Ada in the whole suit at (128, z) on flat ground with `statics`, and what a test of her led trip reads. */
function suited(statics: MapStatic[], z: number, rules: Record<string, string | number> = {}) {
  const { h, ada } = suitedCamp({ place: ground(statics, z), rules });
  const e = h.ent(ada), c = h.client(ada)!, ents = h.world.ents;
  const notices = (): string[] => ada.log.filter((l) => l.channel === TEXT_NOTICE).map((l) => l.text);
  return { h, ada, e, c, ents, led: h.host.led, flight: h.host.flight, notices, aloft: () => (ents.flags[e]! & F_GROUNDED) === 0 };
}

test("a led survivor in the suit is flown 150 m over a wall, lands, walks the last metres and has its body back", () => {
  // The place is under a canopy 3 m square, where no suit comes down: it lands on the open ground before it.
  const { h, ada, e, c, ents, led, flight, notices, aloft } = suited([...wall(128, 100, 30, 3), { kind: "core:ceiling", x: 128, y: 3.1, z: 190, yaw: 0 }], 40);
  try {
    const before = ada.stats.corrections + ada.stats.stateCorrections;
    expect(h.say(ada, "ee go 128 190")).toEqual(["Sir. EE is flying you to 128, 190; a movement key or Space takes over"]);
    const f = flight.get(e)!;
    expect([f.led, f.course.n, f.course.kind[0], f.course.gy[0]]).toEqual([true, 1, GATE_LAND, 0]);
    expect(Math.hypot(f.course.gx[0]! - 128, f.course.gz[0]! - 184)).toBeLessThan(0.01);
    h.run(100);
    // It sees others a tick older than a body the creatures' step flies, as it is stepped a tick after its keys are chosen.
    expect(f.pilot.crowdAge).toBeCloseTo((h.host.rules.num("FlightReactionTicks") + 1) / TICK_RATE, 6);
    let over = 0, flown = 0, afoot = 0, landed = 0, going = true;
    led.onTrip.on(() => void (going = false));
    const there = (): boolean => {
      if (Math.abs(ents.z[e]! - 100) < 1) over = Math.max(over, ents.y[e]!);
      if (flight.get(e)) flown += aloft() ? 1 : 0;
      else if (going && afoot++ === 0) landed = Math.hypot(ents.x[e]! - 128, ents.z[e]! - 190);
      return !led.has(c);
    };
    expect(until(h, there, 40)).toBe(true);
    // Over the 9 m wall in the air, and down short of the place: the flight's row has let it go, and the rest is walked.
    expect(over).toBeGreaterThan(9);
    expect(flown).toBeGreaterThan(3 * TICK_RATE);
    expect(afoot).toBeGreaterThan(0);
    expect(landed).toBeGreaterThan(1.5);
    expect([flight.count, aloft()]).toEqual([0, false]);
    expect(Math.hypot(ents.x[e]! - 128, ents.z[e]! - 190)).toBeLessThan(1.5);
    h.run(500);
    expect([ents.mflags[e]! & MF_LED, notices().at(-1), ada.predicting]).toEqual([0, "Sir. EE: here we are.", true]);
    // Its page predicted nothing of the flight, so nothing was corrected.
    expect(ada.stats.corrections + ada.stats.stateCorrections).toBe(before);
  } finally {
    h.host.shutdown();
  }
});

test("a led flyer's body steps a tick after its keys are chosen, as its pilot's own look stepped it", () => {
  const { h, ada, e, c, ents, led, flight } = suited(wall(128, 100, 30, 3), 40);
  try {
    h.say(ada, "ee go 128 160");
    let flown = 0, changed = 0, apart = 0, at = -1;
    const seen = new Body(), looked = new Body(), now = new Body();
    const step = flight.step.bind(flight), before = led.beforeStep.bind(led), stepped = h.server.players.ledStepped!;
    flight.step = (tick) => {
      step(tick);
      const f = flight.get(e);
      if (!f || f.lastTick !== tick) return;
      // The body the pilot chose its keys for, and its own step of it with them.
      const s = f.craft.state();
      f.craft.copy(s, f.pilot.now);
      seen.copy(s.body);
      f.craft.step(h.world, s, { moveX: f.moveX, moveZ: f.moveZ, yaw: f.yaw, pitch: f.pitch, buttons: f.buttons | f.pressed });
      looked.copy(s.body);
      at = tick;
    };
    led.beforeStep = () => {
      ents.loadBody(e, now);
      before();
    };
    h.server.players.ledStepped = (who, dx, dz, moves) => {
      if (who === c && at === h.world.tick - 1 && flight.get(e)) {
        flown++;
        // Nothing stepped the body between the choice and this step, and the step is the one foreseen.
        if (!now.equals(seen)) changed++;
        if (!c.body.samePosition(looked) || c.body.jetSpent !== looked.jetSpent || c.body.jetThrust !== looked.jetThrust) apart++;
      }
      stepped(who, dx, dz, moves);
    };
    expect(until(h, () => !led.has(c), 40)).toBe(true);
    expect(flown).toBeGreaterThan(3 * TICK_RATE);
    expect([changed, apart]).toEqual([0, 0]);
  } finally {
    h.host.shutdown();
  }
});

test("a led survivor under a roof walks out to open sky before it flies", () => {
  const { h, ada, e, c, ents, led, flight, aloft } = suited(hut(128, 40, "s"), 40);
  try {
    expect(h.say(ada, "ee go 128 150")[0]).toStartWith("Sir. EE is flying you to 128, 150;");
    // Not in the air yet: the walker has it, and the flight's row has nothing.
    expect([led.flying(c), flight.count]).toEqual([true, 0]);
    let from = -1, roofed = 0;
    const there = (): boolean => {
      const out = Math.max(Math.abs(ents.x[e]! - 128), Math.abs(ents.z[e]! - 40));
      if (from < 0 && flight.get(e)) from = out;
      if (aloft() && out < 3) roofed++;
      return !led.has(c);
    };
    expect(until(h, there, 60)).toBe(true);
    // It took off 3 m clear of the hut's walls, and was never off the ground under the roof.
    expect(from).toBeGreaterThan(6);
    expect(roofed).toBe(0);
    expect(Math.hypot(ents.x[e]! - 128, ents.z[e]! - 150)).toBeLessThan(1.5);
  } finally {
    h.host.shutdown();
  }
});

test("a led flight to a place under a roof lands on open ground beside it and walks in", () => {
  // The hut opens to the east, and the flight comes from the south.
  const { h, ada, e, c, ents, led, flight, notices, aloft } = suited(hut(128, 160, "e"), 40);
  try {
    expect(h.say(ada, "ee go 128 160")[0]).toStartWith("Sir. EE is flying you to 128, 160;");
    const f = flight.get(e)!;
    // One landing gate on the ground south of the hut, clear of its roof: not on the roof over the place.
    expect([f.course.n, f.course.kind[0], f.course.gy[0]]).toEqual([1, GATE_LAND, 0]);
    expect(f.course.gz[0]!).toBeLessThan(160 - 6);
    let onRoof = 0, landed = -1;
    const there = (): boolean => {
      if (!aloft() && ents.y[e]! > 2) onRoof++;
      if (landed < 0 && !flight.get(e)) landed = Math.max(Math.abs(ents.x[e]! - 128), Math.abs(ents.z[e]! - 160));
      return !led.has(c);
    };
    expect(until(h, there, 60)).toBe(true);
    expect(onRoof).toBe(0);
    expect(landed).toBeGreaterThan(3);
    h.run(300);
    // Walked in through the open side, to the place on the floor.
    expect([Math.hypot(ents.x[e]! - 128, ents.z[e]! - 160) < 1.5, ents.y[e]! < 0.5, notices().at(-1)]).toEqual([true, true, "Sir. EE: here we are."]);
  } finally {
    h.host.shutdown();
  }
});

test("a led flight that stands to fill its reserve for longer than a stall is not taken for stalled", () => {
  // A yard walled 12 m high with no way out on foot, a reserve all but spent, and 30 s to fill it. The hand pilot fills it whole.
  const { h, ada, e, c, ents, led, flight, notices } = suited(walls(60, 24, 4), 60, { SuitRechargeSeconds: 30, FlightSuitPolicy: "off" });
  try {
    ents.jetSpent[e] = JET_CAPACITY - 1000;
    expect(h.say(ada, "ee go 128 190")[0]).toStartWith("Sir. EE is flying you to 128, 190;");
    const f = flight.get(e)!, began = h.world.tick;
    let out = -1, handed = 0;
    const there = (): boolean => {
      if (out < 0 && ents.z[e]! > 73) out = h.world.tick - began;
      // The trip hands a stalled flight to the hand pilot by this.
      if (flight.get(e) === f && f.policy !== "") handed++;
      return !led.has(c);
    };
    expect(until(h, there, 120)).toBe(true);
    expect(out).toBeGreaterThan(SUIT_STALL_TICKS);
    expect(handed).toBe(0);
    h.run(300);
    expect([Math.hypot(ents.x[e]! - 128, ents.z[e]! - 190) < 1.5, notices().at(-1)]).toEqual([true, "Sir. EE: here we are."]);
  } finally {
    h.host.shutdown();
  }
});
