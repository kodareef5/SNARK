// Every state in which the server will not lead a survivor's body (server/led.ts): refused when asked, and where the
// state can come to a body already led, the lead ended with the reason. One of them is in led.test.ts. Then every way a
// trip in the flight suit is walked instead, or its flight ends early (server/led-suit.ts): one of those is there too.

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import type { Client } from "../../server/game.ts";
import { STALL_END, STALL_LEG } from "../../server/led.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { EE_END_ARRIVED, TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { JET_CAPACITY, MODE_SWIM } from "../../shared/sim/character.ts";
import { V_TORPOR } from "../../shared/sim/vitals.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { ground, shutIn, suitedCamp, wall, walledIn, walls } from "../fixtures/led-suit.ts";
import { across, floor, slope, upAndDown, walk, yard as gapYard } from "../fixtures/led-ways.ts";
import { PIECE, pad, padCamp, stand } from "../fixtures/teleport.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, id, pond, pos, put, record, ride, survivor, tame, until, vehicle, type Place } from "../kit/kit.ts";

interface Refusal {
  name: string;
  why: string;
  /** Puts ada in the state. */
  into(h: Harness, ada: ClientSession, c: Client): void;
  /** The state can come while the body is led: a lead under way ends with it. Not one a player enters with a key of their own. */
  led: boolean;
  /** No notice reaches it. */
  silent?: boolean;
}

const ROOTED = "you carry too much to move, or are held fast";

const REFUSALS: readonly Refusal[] = [
  { name: "dead", why: "you have no living body", led: true, into: (h, ada) => void h.say(ada, "suicide") },
  { name: "knocked down", why: "you are knocked down", led: true, into: (h, _ada, c) => void expect(h.host.falls.knock(c.ent, 0, 1, 2, 0, 0, 0)).toBe(true) },
  { name: "unconscious", why: "you are unconscious", led: true, into: (h, ada) => (h.host.survival.add(record(h, ada), V_TORPOR, 1e6), h.run(200)) },
  { name: "stunned", why: ROOTED, led: true, into: (h, ada) => void h.say(ada, "buff stunned 30") },
  { name: "carrying too much", why: ROOTED, led: true, into: (h, ada) => void h.say(ada, "give core:stone 5000") },
  {
    name: "with its eye away", why: "your eye is away from your body", led: true,
    into: (h, _ada, c) => void h.server.eyes.claim(c, { name: "a test's eye", keepBody: true, chunk: () => c.chunk, eye: () => ({ x: c.body.x, y: c.body.y + 30, z: c.body.z, yaw: 0, pitch: 0 }), input: () => true }),
  },
  {
    name: "away as its tame", why: "you are away as your tame", led: true,
    // Its tame is made by the server's own hands: a led body cannot look at one to tame it.
    into: (h, ada, c) => {
      const e = h.host.spawnCreature("core:raptor", pos(h, ada).x + 4, pos(h, ada).z, 1);
      expect(h.host.taming.give(h.host.records.byPid.get(h.world.ents.pid[e]!)!, record(h, ada), 0.9, "forced")).toBe(true);
      expect(h.server.take(c, e, true)).toBe(true);
    },
  },
  { name: "riding", why: "you are riding or driving", led: false, into: (h, ada) => ride(h, ada, tame(h, ada, "raptor", { saddled: true }).e) },
  { name: "driving", why: "you are riding or driving", led: false, into: (h, ada) => void vehicle(h, ada, "compact", { drive: true }) },
  {
    name: "a passenger", why: "you are seated", led: false,
    into: (h, ada) => {
      const car = vehicle(h, ada, "compact").e;
      expect(h.host.urban.seatNpc(h.host.spawnCreature("core:civilian", pos(h, car).x + 1.5, pos(h, car).z, 1), car, "driver")).toBe(0);
      const door = [0, 0, 0];
      h.host.urban.door(car, h.reg.vehicle[id("compact")]!.seats.find((seat) => !seat.driver)!, h.reg.move[id("survivor")]!.radius, door);
      put(h, ada, { x: door[0]!, z: door[2]! });
      ride(h, ada, car);
    },
  },
  { name: "offline", why: "the connection closed", led: true, silent: true, into: (h) => (h.ends[0]!.close(), h.run(100)) },
];

const notices = (s: ClientSession): string[] => s.log.filter((l) => l.channel === TEXT_NOTICE).map((l) => l.text);

for (const r of REFUSALS) {
  test(`a survivor ${r.name} is refused in words${r.led ? ", and a lead under way ends" : ""}`, () => {
    for (const under of r.led ? [false, true] : [false]) {
      const { h, ada, at } = camp({ god: r.name !== "dead" && r.name !== "unconscious" });
      try {
        const c = h.client(ada)!, lead = h.host.led, go = `ee go ${at.x + 40} ${at.z + 40}`;
        if (under) {
          expect(h.say(ada, go)[0]).toStartWith("Sir. EE is walking you");
          h.run(500);
        }
        r.into(h, ada, c);
        h.run(300);
        expect([under, lead.has(c)]).toEqual([under, false]);
        if (under) {
          if (!r.silent) expect(notices(ada)).toContain(`Sir. EE hands you the controls: ${r.why}.`);
        } else if (r.silent) expect(lead.take(c)).toBe(r.why);
        else expect(h.say(ada, go)).toEqual([`Sir. EE cannot lead you: ${r.why}`]);
      } finally {
        h.host.shutdown();
      }
    }
  });
}

test("a led survivor walled in after it set off is told there is no way a second after it meets the wall", () => {
  const { h, ada, at } = camp({ cheats: false });
  try {
    const c = h.client(ada)!;
    expect(h.say(ada, `ee go ${at.x} ${at.z + 20}`)[0]).toStartWith("Sir. EE is walking you");
    shutIn(h, at.x, at.z);
    // The wall is 3 m off: under a second's walk, then a second stood against it.
    expect(until(h, () => !h.host.led.has(c), 4)).toBe(true);
    h.run(300);
    // He says why himself (server/ee/lines.ts), in one of his ways.
    expect(ada.log.at(-1)!.text.startsWith("Sir. EE: ") && ada.log.at(-1)!.text.includes("I found no way there")).toBe(true);
    expect(h.host.led.fault(c)).toEqual({ code: "unreachable", x: at.x, z: at.z + 20 });
    expect(Math.abs(pos(h, ada).z - at.z)).toBeLessThan(3);
  } finally {
    h.host.shutdown();
  }
});

test("A stranger standing in the only gap ends the trip six seconds on, stalled where he stands", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const c = h.client(ada)!, home = { x: at.x, z: at.z + 14 };
    gapYard(h, me.team, home, 1.2);
    // The search for a way does not see bodies, and a body of another tribe is not walked through.
    survivor(h, "bob", { at: { x: home.x + 0.5, z: home.z - 6 } });
    const went = walk(h, ada, home, { fly: false, reach: 1 });
    expect([went.refused, went.arrived, went.fault?.code]).toEqual(["", false, "stalled"]);
    expect(went.why).toStartWith("he was stopped at ");
    // He was stopped outside the gap, where the fault says.
    const p = pos(h, ada);
    expect(Math.hypot(went.fault!.x - p.x, went.fault!.z - p.z)).toBeLessThan(1.5);
    expect(p.z).toBeLessThan(home.z - 6);
    const stood = went.seconds - went.stopped;
    expect([stood > STALL_END / TICK_RATE - 0.5, stood < STALL_END / TICK_RATE + 0.5]).toEqual([true, true]);
    expect(h.host.led.reachable(c, home.x, NaN, home.z, 1)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("In the cuirass a 2 m wall put up across his way costs him under three seconds", () => {
  const { h, ada, at } = suitedCamp({});
  try {
    const to = { x: at.x, z: at.z + 20 }, o = { run: true, fly: true };
    const clear = walk(h, ada, to, o);
    put(h, ada, at);
    h.run(500);
    const went = walk(h, ada, to, { ...o, after: [10, () => across(h, at.x, at.z + 8, 12, 2)] });
    expect([clear.arrived, clear.flew, went.refused, went.arrived, went.flew]).toEqual([true, false, "", true, true]);
    expect(went.stopped).toBeGreaterThan(0);
    expect(went.seconds - clear.seconds).toBeLessThan(3);
  } finally {
    h.host.shutdown();
  }
});

test("He jumps onto a floor up to a metre over the ground with no slope, and walks off it", () => {
  for (const top of [0.75, 1]) {
    const { h, ada, me, at } = camp({ host: { wild: false } });
    try {
      const { up, down, high, low } = upAndDown(h, ada, me.team, { x: at.x, z: at.z + 8 }, top);
      expect([top, up.refused, up.arrived, down.refused, down.arrived]).toEqual([top, "", true, "", true]);
      expect([Math.abs(high - top) < 0.05, Math.abs(low) < 0.05]).toEqual([true, true]);
      // He jumps as he comes to the edge: 3.5 m and no second stood there.
      expect(Math.max(up.seconds, down.seconds)).toBeLessThan(2);
    } finally {
      h.host.shutdown();
    }
  }
});

test("Within reach on the flat beside a floor 2 m up, he walks on round to its slope and up", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const mid = { x: at.x, z: at.z + 12 }, e = h.ent(ada), ents = h.world.ents, top = h.world.hf.heightAt(mid.x, mid.z) + 2;
    floor(h, me.team, mid.x, mid.z, 2, 2);
    slope(h, me.team, mid.x, mid.z, 2, 2);
    // The way to the slope goes down the floor's east side, 2.3 m from the place and 2 m under it.
    ents.setPosition(e, mid.x + 4, top - 2, mid.z + 6);
    h.run(300);
    const went = walk(h, ada, { x: mid.x + 2, y: top, z: mid.z }, { fly: false, reach: 2.5 });
    expect([went.refused, went.arrived, went.why, went.fault]).toEqual(["", true, "", null]);
    expect(Math.abs(ents.y[e]! - top)).toBeLessThan(0.1);
    // 22 m of way at 4.5 m a second.
    expect(went.seconds).toBeLessThan(7);
  } finally {
    h.host.shutdown();
  }
});

test("Stops a long walk apart that bring him no nearer end the leg at twelve seconds stood in all", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const c = h.client(ada)!, e = h.ent(ada), ents = h.world.ents, home = { x: at.x, z: at.z + 20 };
    gapYard(h, me.team, home, 1.2);
    survivor(h, "bob", { at: { x: home.x + 0.5, z: home.z - 6 } });
    const lead = h.host.led as unknown as { byClient: Map<unknown, { stood: number; stoodLast: number }> };
    // Stood 50 ticks at the gap he is set 14 m back: over two seconds' walk, so the ladder counts each stop afresh.
    const STOP = 50;
    let backs = 0;
    const each = (): void => {
      const l = lead.byClient.get(c);
      if (!l || l.stood < STOP || l.stoodLast !== h.world.tick) return;
      backs++;
      ents.setPosition(e, at.x, ents.y[e]!, at.z);
    };
    const went = walk(h, ada, home, { fly: false, reach: 1, each, limit: 90 });
    expect([went.refused, went.arrived, went.fault?.code]).toEqual(["", false, "stalled"]);
    expect(backs).toBe(Math.floor(STALL_LEG / STOP));
  } finally {
    h.host.shutdown();
  }
});

test("A walk past the search's 96 m is planned in two parts and arrives", () => {
  const { h, ada, at } = camp({ cheats: false, host: { wild: false } });
  try {
    const c = h.client(ada)!, lead = h.host.led as unknown as { byClient: Map<unknown, { wayShort: boolean }> };
    let short = false;
    const went = walk(h, ada, { x: at.x, z: at.z + 105 }, { fly: false, run: true, each: () => void (short ||= !!lead.byClient.get(c)?.wayShort) });
    expect([went.refused, went.arrived, short]).toEqual(["", true, true]);
    // 105 m at a run of 7.2 m a second.
    expect(went.seconds).toBeLessThan(17);
  } finally {
    h.host.shutdown();
  }
});

test("A wall put up on a floor a metre over the ground is gone round on that floor", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    // A floor 12 m square, and he on it. The wall leaves 4.5 m of floor at each end.
    const mid = { x: at.x, z: at.z + 14 }, top = h.world.hf.heightAt(mid.x, mid.z) + 1;
    floor(h, me.team, mid.x, mid.z, 4, 1);
    h.world.ents.setPosition(h.ent(ada), mid.x, top, mid.z - 4.5);
    h.run(300);
    const raise = (): void => void h.world.structs.add(id("wall"), mid.x, top + 1.5, mid.z, 0, 0, 1000);
    const went = walk(h, ada, { x: mid.x, y: top, z: mid.z + 4.5 }, { fly: false, reach: 1, after: [5, raise] });
    expect([went.refused, went.arrived]).toEqual(["", true]);
    expect(went.stopped).toBeGreaterThan(0);
    expect(went.moved - went.stopped).toBeLessThan(1.5);
    expect(Math.abs(h.world.ents.y[h.ent(ada)]! - top)).toBeLessThan(0.1);
  } finally {
    h.host.shutdown();
  }
});

interface SuitCase {
  name: string;
  place?: () => Place;
  /** Before the trip is asked for: then it is walked from the start. */
  before?(h: Harness, ada: ClientSession): void;
  /** Once the flight is 5 m up: then the flight ends there. */
  aloft?(h: Harness, ada: ClientSession, c: Client): void;
  /** The last notice, or HERE. */
  ends?: string;
}

/** For `ends`: the trip arrived, which his own page is told (OWN_EE). */
const HERE = "arrived";

const SUIT_CASES: readonly SuitCase[] = [
  { name: "carrying more than it can is walked on its greaves", before: (h, ada) => void h.say(ada, "give core:stone 5000") },
  { name: "to a place in water is walked and swum", place: pond },
  { name: "knocked down in the air ends the lead", aloft: (h, _ada, c) => void expect(h.host.falls.knock(c.ent, 0, 1, 2, 0, 0, 0)).toBe(true), ends: "Sir. EE hands you the controls: you are knocked down." },
  { name: "with its suit taken off in the air goes on foot", aloft: (h, ada) => void h.say(ada, "armor off"), ends: HERE },
  { name: "loaded past what it carries in the air goes on its greaves", aloft: (h, ada) => void h.say(ada, "give core:stone 5000"), ends: HERE },
  { name: "let go by the flight's row goes on foot", aloft: (h, _ada, c) => h.host.flight.stop(c.ent), ends: HERE },
];

for (const s of SUIT_CASES) {
  test(`a led trip in the suit ${s.name}`, () => {
    const { h, ada, at } = suitedCamp({ god: true, ...(s.place ? { place: s.place() } : {}) });
    try {
      const c = h.client(ada)!, flight = h.host.flight;
      s.before?.(h, ada);
      h.run(200);
      expect(h.say(ada, `ee go ${at.x} ${at.z + 60}`)[0]).toStartWith(`Sir. EE is ${s.aloft ? "flying" : "walking"} you to`);
      if (!s.aloft) {
        h.run(2000);
        expect([flight.count, h.host.led.has(c), pos(h, ada).z > at.z + 2]).toEqual([0, true, true]);
        return;
      }
      expect(until(h, () => pos(h, ada).y > at.y + 5, 10)).toBe(true);
      s.aloft(h, ada, c);
      h.run(300);
      expect(flight.count).toBe(0);
      expect(until(h, () => !h.host.led.has(c), 60)).toBe(true);
      h.run(300);
      if (s.ends === HERE) expect(ada.ee!.bits >> 2).toBe(EE_END_ARRIVED);
      else expect(notices(ada).at(-1)).toBe(s.ends!);
    } finally {
      h.host.shutdown();
    }
  });
}

test("a led trip with the suit's reserve spent is walked", () => {
  const { h, ada, at } = suitedCamp();
  try {
    const c = h.client(ada)!, lead = h.host.led;
    // The reserve fills on the ground, so it is spent and asked in the one tick.
    h.world.ents.jetSpent[c.ent] = JET_CAPACITY;
    expect([lead.take(c), lead.go(c, at.x, NaN, at.z + 60, { fly: true }), lead.flying(c)]).toEqual(["", "", false]);
    h.run(1000);
    expect([lead.go(c, at.x, NaN, at.z + 60, { fly: true }), lead.flying(c)]).toEqual(["", true]);
  } finally {
    h.host.shutdown();
  }
});

test("a short walk with no way uses the suit to cross a fence unless told to walk", () => {
  for (const verb of ["go", "walk"]) {
    const { h, ada } = suitedCamp({ place: walledIn(88, 12, 1) });
    const c = h.client(ada)!;
    try {
      h.say(ada, "ee " + verb + " 128 88");
      let flew = false;
      const over = () => {
        if (h.host.led.flying(c)) flew = true;
        return !h.host.led.has(c);
      };
      expect(until(h, over, 65)).toBe(true);
      expect(flew).toBe(verb === "go");
      if (flew) expect(Math.hypot(pos(h, ada).z - 88, pos(h, ada).x - 128)).toBeLessThan(1.6);
    } finally {
      h.host.shutdown();
    }
  }
});

test("A long walk changes course around a broad wall and arrives once", () => {
  const x = 512;
  const map = writeMap(flatMap(16, { statics: wall(x, 480, 210, 1) }));
  const { h, ada } = suitedCamp({ place: { map, at: () => ({ x, z: 64 }) } });
  const c = h.client(ada)!, lead = h.host.led;
  try {
    const results: boolean[] = [];
    lead.onTrip.on((_, ok) => results.push(ok));
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, x, NaN, 960, { run: true, fly: false })).toBe("");
    let aside = 0, flew = false;
    const over = () => {
      aside = Math.max(aside, Math.abs(pos(h, ada).x - x));
      flew ||= lead.flying(c);
      return !lead.has(c);
    };
    expect(until(h, over, 400)).toBe(true);
    expect(flew).toBe(false);
    expect(results).toEqual([true]);
    expect(aside).toBeGreaterThan(105);
    expect(Math.hypot(pos(h, ada).x - x, pos(h, ada).z - 960)).toBeLessThan(1.5);
  } finally {
    h.host.shutdown();
  }
});

test("The suit recharges and crosses a channel on a two kilometre trip", () => {
  const field = flatMap(34, { seaLevel: -1 });
  const side = Math.sqrt(field.heights.length);
  field.heights.fill(24 * 256, 500 * side, 552 * side);
  const x = 1088;
  const { h, ada } = suitedCamp({ place: { map: writeMap(field), at: () => ({ x, z: 64 }) } });
  const c = h.client(ada)!, lead = h.host.led, { ents } = h.world, e = c.ent;
  try {
    const results: boolean[] = [];
    lead.onTrip.on((_, ok) => results.push(ok));
    ents.jetSpent[e] = JET_CAPACITY;
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, x, NaN, 2112, { run: true, fly: true })).toBe("");
    let wet = false, up = false, launches = 0;
    const over = () => {
      wet ||= ents.mode[e] === MODE_SWIM;
      const flying = !(ents.flags[e]! & F_GROUNDED);
      if (flying && !up) launches++;
      up = flying;
      return !lead.has(c);
    };
    expect(until(h, over, 450)).toBe(true);
    expect(results).toEqual([true]);
    expect(wet).toBe(false);
    expect(launches).toBeGreaterThan(5);
    expect(Math.hypot(pos(h, ada).x - x, pos(h, ada).z - 2112)).toBeLessThan(1.5);
  } finally {
    h.host.shutdown();
  }
});

test("An enclosed walker tries another route and reports a single failure", () => {
  const { h, ada } = suitedCamp({ place: ground(walls(40, 6, 1)) });
  const c = h.client(ada)!, lead = h.host.led;
  try {
    const results: boolean[] = [];
    const goals = new Set<string>();
    lead.onTrip.on((_, ok) => results.push(ok));
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, 128, NaN, 225, { fly: false })).toBe("");
    const over = () => {
      const next = h.host.courses.of(c.ent)?.points.at(-1);
      if (next) goals.add([Math.round(next.x), Math.round(next.z)].join());
      return !lead.has(c);
    };
    expect(until(h, over, 180)).toBe(true);
    expect(results).toEqual([false]);
    expect(goals.size).toBeGreaterThan(1);
  } finally {
    h.host.shutdown();
  }
});

test("A walker stays clear of the steep banks of a lake", () => {
  const field = flatMap(8, { seaLevel: -1 });
  const side = Math.sqrt(field.heights.length);
  for (let z = 85; z < 170; z++) field.heights.fill(24 * 256, z * side + 76, z * side + 180);
  const { h, ada } = suitedCamp({ place: { map: writeMap(field), at: () => ({ x: 256, z: 48 }) } });
  const c = h.client(ada)!, lead = h.host.led, { ents } = h.world;
  try {
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, 256, NaN, 472, { run: true, fly: false })).toBe("");
    let wet = false, usedJet = false;
    const over = () => {
      wet ||= ents.mode[c.ent] === MODE_SWIM;
      usedJet ||= ents.jetSpent[c.ent] !== 0;
      return !lead.has(c);
    };
    expect(until(h, over, 140)).toBe(true);
    expect([wet, usedJet]).toEqual([false, false]);
    expect(Math.hypot(pos(h, ada).x - 256, pos(h, ada).z - 472)).toBeLessThan(1.5);
  } finally {
    h.host.shutdown();
  }
});

test("A long suit trip recharges on a nearby roof and ends on the ground", () => {
  // By the end of the first leg, which is up to 150 m (FLOWN_LEG) from where he sets off at z 40.
  const roof = { kind: "core:zruin_floor16_concrete", x: 136, y: 7.8, z: 176, yaw: 0 };
  const { h, ada } = suitedCamp({ place: ground([roof]) });
  const c = h.client(ada)!, { led, flight } = h.host, { ents } = h.world;
  try {
    const results: boolean[] = [];
    led.onTrip.on((_, ok) => results.push(ok));
    expect(led.take(c)).toBe("");
    expect(led.go(c, 128, 0, 230, { fly: true })).toBe("");
    const gate = flight.get(c.ent)!.course;
    expect(gate.gy[0]).toBeCloseTo(8, 1);
    let rested = false, spent = 0;
    const over = () => {
      if (ents.flags[c.ent]! & F_GROUNDED && Math.abs(ents.y[c.ent]! - 8) < 0.1) {
        rested ||= ents.jetSpent[c.ent]! < spent;
        spent = ents.jetSpent[c.ent]!;
      }
      return !led.has(c);
    };
    expect(until(h, over, 85)).toBe(true);
    expect(results).toEqual([true]);
    expect(rested).toBe(true);
    expect(pos(h, ada).y).toBeCloseTo(0, 1);
    expect(Math.hypot(pos(h, ada).x - 128, pos(h, ada).z - 230)).toBeLessThan(1.5);
  } finally {
    h.host.shutdown();
  }
});

for (const mode of ["car", "ride"] as const) {
  test(`A tribe ${mode} completes a long leg and the survivor walks the last metres`, () => {
    const { h, ada } = camp({ place: ground([]) });
    const { led, ee } = h.host, c = h.client(ada)!;
    try {
      const { e, rec } = mode === "car" ? vehicle(h, ada, "compact", { yaw: 0 }) : tame(h, ada, "raptor", { saddled: true });
      const team = rec.team;
      ee.call(c);
      ee.state(c)!.policy = { ...EE_DEFAULTS, [mode]: true };
      h.say(ada, "ee go 128 224");
      expect(until(h, () => ada.driving === e, 5)).toBe(true);
      expect([led.riding(c), ada.predicting]).toEqual([true, false]);
      expect(until(h, () => !led.has(c), 48)).toBe(true);
      expect([c.drive, rec.team, led.riding(c)]).toEqual([-1, team, false]);
      expect(h.world.ents.z[e]!).toBeGreaterThan(210);
      expect(Math.hypot(pos(h, ada).x - 128, pos(h, ada).z - 224)).toBeLessThan(1.5);
    } finally {
      h.host.shutdown();
    }
  });
}

test("A car changing tribes during entry stays with its owner even in PvP", () => {
  const { h, ada } = camp({ place: ground([]), rules: { serverPVE: false } });
  const { urban, led, ee } = h.host, c = h.client(ada)!;
  try {
    const { e, rec } = vehicle(h, ada, "compact", { yaw: 0 });
    const team = rec.team + 1;
    ee.call(c);
    ee.state(c)!.policy = { ...EE_DEFAULTS, car: true };
    h.say(ada, "ee go 128 224");
    expect(until(h, () => !!urban.occupancy.pending(c.pid), 3)).toBe(true);
    rec.team = team;
    h.world.ents.setTeam(e, team);
    h.run(2700);
    expect([rec.team, c.drive, led.transport(c), led.has(c)]).toEqual([team, -1, "walking", true]);
  } finally {
    h.host.shutdown();
  }
});

test("An engine failure stops the car and the survivor continues on foot", () => {
  const { h, ada } = camp({ place: ground([]) });
  const { led, ee } = h.host, c = h.client(ada)!, { ents } = h.world;
  try {
    const { e } = vehicle(h, ada, "compact", { yaw: 0 });
    ee.call(c);
    ee.state(c)!.policy = { ...EE_DEFAULTS, car: true };
    h.say(ada, "ee go 128 224");
    expect(until(h, () => c.drive === e && ents.z[e]! > 65, 9)).toBe(true);
    ents.fuel[ents.vrow[e]!] = 0;
    expect(until(h, () => !led.riding(c), 10)).toBe(true);
    expect([led.has(c), c.drive, led.transport(c)]).toEqual([true, -1, "walking"]);
    const here = ents.z[e]!;
    h.run(3000);
    expect(pos(h, ada).z).toBeGreaterThan(here + 5);
    expect(ada.log.some(l => l.channel === TEXT_NOTICE && l.text.includes("Sir. EE left"))).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("After a short walk fails, a slower pad detour can clear the wall", () => {
  const { h, ada } = padCamp({
    place: ground(wall(88, 128, 255, 2, 16384)), tribe: "Reds", items: { [PIECE]: 2 }, rules: { BubbleDuration: 16 },
  });
  try {
    const from = pad(h, ada, { x: 64, z: 128 }), to = pad(h, ada, { x: 192, z: 128 });
    stand(h, ada, to);
    h.say(ada, "ee pad safe");
    stand(h, ada, from);
    h.say(ada, "ee pad safe");
    expect(h.say(ada, "ee go 108 128")[0]).toContain("walking");
    expect(until(h, () => !!h.host.teleports.moved, 70)).toBe(true);
    expect(until(h, () => !h.host.led.has(h.client(ada)!), 35)).toBe(true);
    expect(h.host.teleports.moved).toBe(1);
    expect(pos(h, ada).x).toBeCloseTo(108, -1);
  } finally {
    h.host.shutdown();
  }
});
