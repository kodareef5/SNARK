// The led body (server/led.ts): the server walks a player's own survivor with a player's keys, or flies it in the flight
// suit (server/led-suit.ts), and says why it cannot. Every refusal, and each way a flight ends, is in led.slow.test.ts.

import { expect, test } from "bun:test";
import "../../client/core/led-late.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { SuitSounds } from "../../client/core/sound/suit.ts";
import { soundView } from "../../client/core/sound/view.ts";
import { LINES, SAY_BLOCKED, SAY_SETTING, lineOf } from "../../server/ee/lines.ts";
import { LED_GOING, LED_IDLE, Lead, STALL_TICKS } from "../../server/led.ts";
import { LedSuit, SUIT_REST, SuitTrip } from "../../server/led-suit.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { LedRoute, flownLeg } from "../../server/led-route.ts";
import { GATE_NEAR } from "../../shared/flight/course.ts";
import { SUIT_STEP_DEFAULT } from "../../shared/sim/suit-params.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { EE_END_ARRIVED, TEXT_LOCAL } from "../../shared/net/protocol.ts";
import { BTN_JUMP, BTN_PRIMARY, BTN_SPRINT, JET_BOOST, JET_CAPACITY, MF_LADEN, MF_LED, MODE_SWIM, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { KEYS } from "../../shared/sound/cues.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { harvestRange, nodesOf } from "../fixtures/gather.ts";
import { ground, shutIn, suitUp, suitedCamp, wall, walledIn } from "../fixtures/led-suit.ts";
import { across, floor, house, passage, upAndDown, upstairs, walk } from "../fixtures/led-ways.ts";
import { ballast, boxOf, homeBox } from "../fixtures/wood-run.ts";
import type { Harness } from "../fixtures/net.ts";
import { MIDDLE, camp, count, id, pilot, pond, pos, put, record, room, screen, survivor, tame, until, vehicle, yard } from "../kit/kit.ts";

const led = (h: Harness, s: ClientSession): boolean => h.host.led.has(h.client(s)!);
/** The last thing Sir. EE said to `s` (server/ee/ee.ts), and every way he may say `occasion` of `word`. */
const said = (s: ClientSession): string | undefined => s.log.filter((l) => l.channel === TEXT_LOCAL && l.text.startsWith("Sir. EE: ")).at(-1)?.text.slice(9);
const ways = (occasion: number, word = ""): string[] => LINES[occasion]!.map((_, at) => lineOf(occasion, at, word));

test("a survivor sent past a wall is walked round it, arrives and has its body back", () => {
  const place = yard();
  const { h, ada, at } = camp({ place, cheats: false });
  const e = h.ent(ada), ents = h.world.ents, to = { x: at.x, z: at.z + 14 };
  expect(h.say(ada, `ee go ${to.x} ${to.z}`)[0]).toBe(`Sir. EE is walking you to ${to.x}, ${to.z}; a movement key or Space takes over`);
  expect([led(h, ada), ents.mflags[e]! & MF_LED]).toEqual([true, MF_LED]);
  expect(h.say(ada, "ee")).toEqual(["Sir. EE is leading you: going"]);
  // The wall is 6 m wide across the straight way: the walk goes out past an end of it.
  let aside = 0;
  expect(until(h, () => ((aside = Math.max(aside, Math.abs(pos(h, ada).x - place.wall.x))), !led(h, ada)), 20)).toBe(true);
  expect(aside).toBeGreaterThan(3);
  expect(Math.hypot(pos(h, ada).x - to.x, pos(h, ada).z - to.z)).toBeLessThan(1.5);
  h.run(500);
  expect([ents.mflags[e]! & MF_LED, ada.ee!.bits >> 2]).toEqual([0, EE_END_ARRIVED]);
  // The player's client predicted nothing while led, so nothing was corrected, and it predicts its own body again.
  expect([ada.stats.corrections, ada.predicting, h.say(ada, "ee")]).toEqual([0, true, ["Sir. EE is not leading you"]]);
});

const stair = { kind: "core:zruin_flight_concrete", x: 128, y: 2, z: 48, yaw: 0 };
const landing = { kind: "core:zruin_landing_concrete", x: 129.5, y: 3.8, z: 51.5, yaw: 0 };

test("A stair refuge needs both a clear approach and a landing", () => {
  const options = (place: ReturnType<typeof ground>) => {
    const { h, ada } = camp({ place });
    try {
      return h.host.led.stairs(h.client(ada)!, 16);
    } finally {
      h.host.shutdown();
    }
  };
  expect(options(ground([stair, landing]))).toHaveLength(1);
  expect(options(ground([stair]))).toHaveLength(0);
  expect(options(ground([stair, landing, ...wall(128, 42, 6, 1)]))).toHaveLength(0);
});

test("A survivor climbs from the foot of a stair and can walk back down", () => {
  const { h, ada } = suitedCamp({ place: ground([{ ...stair, x: 124 }, { ...landing, x: 125.5 }]) });
  const c = h.client(ada)!, lead = h.host.led, results: boolean[] = [];
  try {
    expect(lead.take(c)).toBe("");
    lead.onTrip.on((_, ok) => results.push(ok));
    const top = lead.stairs(c, 16)[0]!;
    expect(lead.go(c, top.x, top.y, top.z, { run: true, urgent: true, fly: false })).toBe("");
    let flew = false;
    expect(until(h, () => ((flew ||= lead.flying(c)), !!results.length), 8)).toBe(true);
    expect(results).toEqual([true]);
    expect(pos(h, ada).y).toBeCloseTo(4, 1);
    expect(flew).toBe(false);
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, 128, 0, 40, { fly: false })).toBe("");
    expect(until(h, () => results.length === 2, 8)).toBe(true);
    expect(results).toEqual([true, true]);
    expect(pos(h, ada).y).toBeCloseTo(0, 1);
  } finally {
    h.host.shutdown();
  }
});

test("A tired traveler walks to recover before sprinting again unless in danger", () => {
  const { h, ada, at } = camp({ place: ground([]) });
  const c = h.client(ada)!, e = c.ent, { ents } = h.world, lead = h.host.led;
  const cap = ents.staminaMax[e]! * STAMINA_UNITS;
  const pace = (fraction: number) => {
    ents.stamina[e] = Math.round(cap * fraction);
    h.run(70);
    expect(c.led!.moveZ).toBeGreaterThan(0);
    return (c.led!.buttons & BTN_SPRINT) !== 0;
  };
  try {
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, at.x, NaN, at.z + 60, { run: true })).toBe("");
    h.run(500);
    expect(pace(.15)).toBe(false);
    expect(pace(.65)).toBe(false);
    expect(pace(.85)).toBe(true);
    expect(lead.go(c, at.x, NaN, at.z + 60, { run: true, urgent: true })).toBe("");
    h.run(500);
    expect(pace(.15)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("Sir. EE turns and walks a heavy load to storage in Meridian greaves", () => {
  const rules = { SirEEStorageReach: 0, SuitHaulSeconds: 1, SuitRechargeSeconds: .5 };
  const { h, ada, me, at } = suitedCamp({ place: ground([]), rules });
  try {
    const { box } = homeBox(h, ada, { x: at.x + 8, z: at.z - 3 });
    put(h, ada, at);
    ballast(h, ada, 206 - me.carryWeight![0]);
    expect(me.carryWeight![0]).toBeCloseTo(206, 0);
    expect(me.carryWeight![1]).toBe(150);
    const c = h.client(ada)!, e = c.ent, { ents } = h.world;
    expect(ents.mflags[e]! & MF_LADEN).toBeTruthy();
    expect(ents.jetSpent[e]).toBe(0);
    h.say(ada, "ee auto build off");
    h.say(ada, "ee auto");
    let jumped = false, spent = 0, rested = false, resumed = false;
    const delivered = () => {
      const keys = c.led;
      if (keys && (keys.buttons & BTN_JUMP)) jumped = true;
      if (keys && !keys.moveZ && ents.jetSpent[e]! < spent) rested = true;
      if (rested && keys?.moveZ && (keys.buttons & BTN_SPRINT)) resumed = true;
      spent = Math.max(spent, ents.jetSpent[e]!);
      return !!boxOf(h, box).stone;
    };
    const stored = until(h, delivered, 8);
    expect([stored, resumed, jumped]).toEqual([true, true, false]);
    expect(spent).toBeGreaterThan(.9 * JET_CAPACITY);
    expect(Math.hypot(pos(h, ada).x - box.x, pos(h, ada).z - box.z)).toBeLessThan(3);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A loaded swimmer comes up for air with an empty greaves reserve", () => {
  const { h, ada, me, at } = suitedCamp({ place: ground([]) });
  const { ents, hf } = h.world, sea = hf.seaLevel, lead = h.host.led, c = h.client(ada)!, e = c.ent;
  try {
    ballast(h, ada, 206 - me.carryWeight![0]);
    expect(ents.mflags[e]! & MF_LADEN).toBeTruthy();
    hf.seaLevel = at.y + 5;
    h.run(100);
    expect(ents.mode[e]).toBe(MODE_SWIM);
    ents.jetSpent[e] = JET_CAPACITY;
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, at.x, NaN, at.z + 16, { run: true, fly: false })).toBe("");
    h.run(1400);
    expect(ents.y[e]!).toBeGreaterThan(at.y + 1);
    expect(ents.z[e]!).toBeGreaterThan(at.z + 1);
    expect(ents.jetSpent[e]).toBe(JET_CAPACITY);
  } finally {
    hf.seaLevel = sea;
    h.host.shutdown();
  }
});

/** Ada in the suit and afloat, 8 m of water under her, with a stamina of 100. */
function afloat() {
  const made = suitedCamp({ place: ground([]) }), { h, ada, at } = made, c = h.client(ada)!, e = c.ent, sea = h.world.hf.seaLevel;
  h.world.hf.seaLevel = at.y + 8;
  h.run(2500);
  expect(h.world.ents.mode[e]).toBe(MODE_SWIM);
  expect(h.host.led.take(c)).toBe("");
  return { ...made, c, e, cap: h.world.ents.staminaMax[e]! * STAMINA_UNITS, end: () => { h.world.hf.seaLevel = sea; h.host.shutdown(); } };
}

test("A sprinting dive holds depth and stops on target", () => {
  const { h, at, c, e, cap, end } = afloat(), { ents } = h.world, lead = h.host.led;
  try {
    const swim = (metres: number) => {
      const from = { x: ents.x[e]!, z: ents.z[e]! }, mark = { x: at.x, y: at.y + 1, z: from.z + metres };
      let sprinted = 0, fastest = 0, least = 1, past = 0, ticks = 0;
      const gap = () => Math.hypot(mark.x - ents.x[e]!, mark.y - ents.y[e]!, mark.z - ents.z[e]!);
      const spent = ents.jetSpent[e]!;
      while (gap() > 1 && ticks++ < 900) {
        expect(lead.swimTo(c, mark.x, mark.y, mark.z)).toBe(true);
        h.run(1000 / 30);
        if (Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) > 4.5) sprinted++;
        fastest = Math.max(fastest, Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!));
        least = Math.min(least, ents.stamina[e]! / cap);
        past = Math.max(past, ents.z[e]! - mark.z);
      }
      return { arrived: gap() <= 1, sprinted, fastest, least, past, ticks, fuel: ents.jetSpent[e]! - spent };
    };
    const long = swim(60);
    expect([long.arrived, long.fastest > 5.5, long.past < 1, long.least > 0.48, long.fuel]).toEqual([true, true, true, true, 0]);
    // A hop too short to be worth it is swum as before.
    ents.stamina[e] = cap;
    expect(swim(4)).toMatchObject({ arrived: true, sprinted: 0 });
    // Out of wind he swims on at his own pace, and sprints again once he has it back.
    ents.stamina[e] = Math.round(cap * 0.3);
    h.run(100);
    const tired = swim(8);
    expect([tired.arrived, tired.sprinted]).toEqual([true, 0]);
  } finally {
    end();
  }
});

test("A long swim on a trip is sprinted, and a walked trip's is not", () => {
  const speed = (run: boolean): number => {
    const { h, at, c, e, end } = afloat(), { ents } = h.world;
    try {
      let fastest = 0;
      expect(h.host.led.go(c, at.x, NaN, at.z + 60, { run, fly: false })).toBe("");
      h.run(4000, () => void (fastest = Math.max(fastest, Math.hypot(ents.vx[e]!, ents.vz[e]!))));
      return fastest;
    } finally {
      end();
    }
  };
  expect(speed(true)).toBeGreaterThan(5.5);
  expect(speed(false)).toBeLessThan(4.5);
});

test("A loaded traveler gives the greaves time to recharge past half", () => {
  const { h, ada, at } = suitedCamp({ place: ground([]) });
  const c = h.client(ada)!, e = c.ent, { ents } = h.world, lead = h.host.led;
  const move = (spent: number) => {
    ents.jetSpent[e] = Math.round(JET_CAPACITY * spent);
    h.run(70);
    return c.led!.moveZ;
  };
  try {
    h.say(ada, "give core:stone 5000");
    h.run(200);
    expect(ents.mflags[e]! & MF_LADEN).toBeTruthy();
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, at.x, NaN, at.z + 60, { run: true })).toBe("");
    h.run(500);
    expect(move(1)).toBe(0);
    expect(move(.35)).toBe(0);
    expect(move(.15)).toBeGreaterThan(0);
  } finally {
    h.host.shutdown();
  }
});

test("a trip with no way to its end is refused before it sets out, and the player is told", () => {
  const { h, ada, at } = camp({ place: room(), cheats: false });
  expect(h.say(ada, `ee go ${at.x} ${at.z + 20}`)).toEqual(["Sir. EE cannot lead you: he found no way there"]);
  expect(led(h, ada)).toBe(false);
  h.run(1000);
  expect(Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z)).toBeLessThan(0.1);
});

test("He gets onto a floor half a metre up with no slope, and off it again", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const { up, down, high, low } = upAndDown(h, ada, me.team, { x: at.x, z: at.z + 8 }, 0.5);
    expect([up.refused, up.arrived, down.refused, down.arrived]).toEqual(["", true, "", true]);
    expect([Math.abs(high - 0.5) < 0.05, Math.abs(low) < 0.05]).toEqual([true, true]);
    // 3.5 m to walk each way.
    expect(Math.max(up.seconds, down.seconds)).toBeLessThan(2);
  } finally {
    h.host.shutdown();
  }
});

test("A trip the stall ladder ends gives the body back with no led flag left on it", () => {
  const { h, ada, at } = camp({ cheats: false });
  try {
    const c = h.client(ada)!, e = h.ent(ada);
    expect(h.say(ada, `ee go ${at.x} ${at.z + 20}`)[0]).toStartWith("Sir. EE is walking you");
    shutIn(h, at.x, at.z);
    // The ladder ends the trip from the walker's own step, which writes the body's flags back after it.
    expect(until(h, () => !led(h, ada), 4)).toBe(true);
    expect(h.host.led.fault(c)?.code).toBe("unreachable");
    h.run(100);
    expect(h.world.ents.mflags[e]! & MF_LED).toBe(0);
  } finally {
    h.host.shutdown();
  }
});

test("A wall put up across his way is gone round a second after he meets it", () => {
  const { h, ada, at } = camp({ cheats: false, host: { wild: false } });
  try {
    // 12 m of wall 8 m on, set down a third of a second after he sets off.
    const went = walk(h, ada, { x: at.x, z: at.z + 20 }, { fly: false, after: [10, () => across(h, at.x, at.z + 8, 12)] });
    expect([went.refused, went.arrived]).toEqual(["", true]);
    expect(went.stopped).toBeGreaterThan(0);
    expect(went.moved - went.stopped).toBeLessThan(1.5);
    // 20 m straight is 4.4 s at a walk; the wall's end is 6 m aside.
    expect(went.seconds).toBeLessThan(10);
  } finally {
    h.host.shutdown();
  }
});

test("A body in a passage too narrow for the search is walked out of it, and is refused if walled in", () => {
  const { h, ada, at } = camp();
  try {
    const c = h.client(ada)!, x = Math.round(at.x), south = Math.round(at.z) + 4, to = { x: x + 8, z: south - 8 };
    // Its middle line runs between two columns of the search's cells, whose middles are in its walls.
    passage(h, x, south, 6, 1);
    // He stands 5 m in. The cells within the search's 3 m of him are behind the walls.
    put(h, ada, { x, z: south + 5 });
    h.run(100);
    const went = walk(h, ada, to, { fly: false, reach: 1 });
    expect([went.refused, went.arrived, went.stopped]).toEqual(["", true, -1]);
    expect(Math.hypot(pos(h, ada).x - to.x, pos(h, ada).z - to.z)).toBeLessThan(1.5);
    // 5 m out and 12 m on, at 4.5 m a second.
    expect(went.seconds).toBeLessThan(6);
    passage(h, x, south, 6, 1, true);
    put(h, ada, { x, z: south + 5 });
    h.run(100);
    const shut = walk(h, ada, to, { fly: false, reach: 1 });
    expect([shut.refused, shut.fault]).toEqual(["he found no way there", { code: "unreachable", x: to.x, z: to.z }]);
    expect(h.host.led.reachable(c, to.x, NaN, to.z, 1)).toBe(false);
  } finally {
    h.host.shutdown();
  }
});

test("From a high floor he finds a drop even behind a wall across his way", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    // A floor 3 m up is over the 2.5 m the search walks: his local search picks the edge.
    const mid = { x: at.x, z: at.z + 10 }, e = h.ent(ada), ents = h.world.ents, ground = h.world.hf.heightAt(mid.x, mid.z);
    const to = { x: mid.x, z: mid.z - 14 };
    floor(h, me.team, mid.x, mid.z, 4, 3);
    ents.setPosition(e, mid.x, ground + 3, mid.z + 5);
    h.run(300);
    expect(Math.abs(ents.y[e]! - ground - 3)).toBeLessThan(0.05);
    const went = walk(h, ada, to, { fly: false, reach: 1 });
    expect([went.refused, went.arrived, went.fault]).toEqual(["", true, null]);
    expect(Math.abs(ents.y[e]! - ground)).toBeLessThan(0.05);
    // 18 m at 4.5 m a second, and the drop.
    expect(went.seconds).toBeLessThan(7);
    // The same destination behind a new wall needs a different edge.
    ents.setPosition(e, mid.x, ground + 3, mid.z + 5);
    for (const o of [-4.5, -1.5, 1.5, 4.5]) h.world.structs.add(id("wall"), mid.x + o, ground + 4.5, mid.z + 2, 0, 0, 1000);
    h.run(300);
    const held = walk(h, ada, to, { fly: false, reach: 1, limit: 20 });
    expect([held.refused, held.arrived, held.fault]).toEqual(["", true, null]);
    expect([Math.abs(ents.y[e]! - ground) < 0.05, held.seconds < 12, ents.mflags[e]! & MF_LED]).toEqual([true, true, 0]);
  } finally {
    h.host.shutdown();
  }
});

test("From the upper floor of a house he walks to its stairs, down them, and on to a place outside", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const house = upstairs(h, me.team, { x: at.x, z: at.z + 10 }), e = h.ent(ada), ents = h.world.ents;
    ents.setPosition(e, house.on.x, house.top, house.on.z);
    h.run(300);
    expect(Math.abs(ents.y[e]! - house.top)).toBeLessThan(0.05);
    // East of him is the upper floor's wall, and the place 17 m beyond it. The stairs' head is 8 m behind him.
    const went = walk(h, ada, { x: house.on.x + 17, z: house.on.z }, { fly: false, reach: 1, limit: 30 });
    expect([went.refused, went.arrived, went.why, went.fault]).toEqual(["", true, "", null]);
    expect(Math.abs(ents.y[e]! - h.world.hf.heightAt(house.on.x + 17, house.on.z))).toBeLessThan(0.05);
    // 9 m on the floor, 5 m of stairs and 21 m on the ground, at 4.5 m a second.
    expect(went.seconds).toBeLessThan(12);
  } finally {
    h.host.shutdown();
  }
});

test("On a box at the foot of his stairs he steps off and goes round them, and does not climb them", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const house = upstairs(h, me.team, { x: at.x, z: at.z + 10 }), e = h.ent(ada), ents = h.world.ents;
    // The search does not know a body on a box: his way begins as the straight line north, which is up the flight.
    const box = id("storage_box"), low = h.world.hf.heightAt(house.foot.x, house.foot.z) + 2 * h.reg.halfY[id("foundation_wood")]!;
    h.world.structs.add(box, house.foot.x, low + h.reg.halfY[box]!, house.foot.z - 0.2, 0, me.team, 1000);
    ents.setPosition(e, house.foot.x, low + 2 * h.reg.halfY[box]! + 0.05, house.foot.z);
    h.run(300);
    const from = ents.y[e]!;
    expect(from - low).toBeGreaterThan(0.5);
    let high = from;
    const went = walk(h, ada, { x: house.foot.x, z: house.foot.z + 14 }, { fly: false, reach: 1, limit: 30, each: () => void (high = Math.max(high, ents.y[e]!)) });
    expect([went.refused, went.arrived, went.why, went.fault]).toEqual(["", true, "", null]);
    // He once walked up to the upper floor, 3 m over the lower, and was stopped there.
    expect(high - from).toBeLessThan(0.5);
    // 3 m round the flight and 14 m on, at 4.5 m a second.
    expect(went.seconds).toBeLessThan(6);
  } finally {
    h.host.shutdown();
  }
});

test("Beside a floor too high to step onto, his way begins on the ground he stands on and goes round it", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    // The floor's west edge is 0.2 m from the middle of the cell he stands in, and he is 0.45 m from it.
    const edge = Math.floor(at.x - 20) + 0.7, mid = { x: edge + 3, z: at.z }, e = h.ent(ada), ents = h.world.ents;
    floor(h, me.team, mid.x, mid.z, 2, 1.4);
    ents.setPosition(e, edge - 0.45, h.world.hf.heightAt(edge - 0.45, mid.z), mid.z + 0.2);
    h.run(300);
    const went = walk(h, ada, { x: mid.x + 9, z: mid.z + 0.2 }, { fly: false, reach: 1, limit: 30 });
    expect([went.refused, went.arrived, went.why, went.fault, went.stopped]).toEqual(["", true, "", null, -1]);
    // 3.5 m to the floor's corner, 6 m along it and 7 m on, at 4.5 m a second.
    expect(went.seconds).toBeLessThan(6);
  } finally {
    h.host.shutdown();
  }
});

test("A place given on a wall's line under a roof, or under his feet on a lifted floor, is on his storey", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const e = h.ent(ada), ents = h.world.ents, c = h.client(ada)!, lead = h.host.led;
    const ground = h.world.hf.heightAt(at.x, at.z + 12), wall = id("wall"), roof = id("ceiling_wood");
    // A wall 6 m long with a roof behind it. The place is on the wall's line, given 0.2 m over the ground.
    for (const o of [-1.5, 1.5]) {
      h.world.structs.add(wall, at.x + o, ground + 1.5, at.z + 12, 0, me.team, 1000);
      h.world.structs.add(roof, at.x + o, ground + 3 - h.reg.halfY[roof]!, at.z + 13.5, 0, me.team, 1000);
    }
    const went = walk(h, ada, { x: at.x, y: ground + 0.2, z: at.z + 12 }, { fly: false, reach: 7 });
    expect([went.refused, went.arrived, went.fault]).toEqual(["", true, null]);
    expect(Math.abs(ents.y[e]! - ground)).toBeLessThan(0.05);
    // On a floor 1.7 m up with a wall on its edge, a place on that wall's line given at the ground's height.
    const mid = { x: at.x - 20, z: at.z }, low = h.world.hf.heightAt(mid.x, mid.z);
    floor(h, me.team, mid.x, mid.z, 2, 1.7);
    for (const o of [-1.5, 1.5]) h.world.structs.add(wall, mid.x + o, low + 1.7 + 1.5, mid.z + 3, 0, me.team, 1000);
    ents.setPosition(e, mid.x, low + 1.7, mid.z);
    h.run(300);
    expect(lead.take(c)).toBe("");
    const there = walk(h, ada, { x: mid.x, y: low, z: mid.z + 3 }, { fly: false, reach: 7 });
    expect([there.refused, there.arrived, there.why]).toEqual(["", true, ""]);
  } finally {
    h.host.shutdown();
  }
});

test("Dropped into water with a wall across his way, he is planned for once afloat and swims round it", () => {
  const { h, ada, me, at } = camp({ place: pond(), host: { wild: false } });
  try {
    const e = h.ent(ada), ents = h.world.ents, from = { x: at.x, z: at.z + 24 };
    // A wall stands in the water 6 m east, across the line to the place 12 m east. He starts 2.5 m over the water.
    h.world.structs.add(id("wall"), from.x + 6, 0, from.z, 16384, me.team, 1000);
    ents.setPosition(e, from.x, 2.5, from.z);
    const went = walk(h, ada, { x: from.x + 12, z: from.z }, { fly: false, reach: 1.5, limit: 18 });
    expect([went.refused, went.arrived, went.fault]).toEqual(["", true, null]);
  } finally {
    h.host.shutdown();
  }
});

test("He is shut in by walls or by stations round him, and not with a gap, or a suit under open sky", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const c = h.client(ada)!, lead = h.host.led, e = h.ent(ada), ents = h.world.ents, structs = h.world.structs, y = h.world.hf.heightAt(at.x, at.z);
    const put = (kind: string, dx: number, dz: number, yaw = 0): number => structs.add(id(kind), at.x + dx, y + h.reg.halfY[id(kind)]!, at.z + dz, yaw, me.team, 1000);
    expect(lead.shut(c)).toBe(false);
    // Against a wall, with a forge south of him and a large box east. The smithy north closes the last gap.
    put("wall", -0.62, 0, 16384);
    put("forge", 0.19, -1.05);
    put("storage_large", 1.44, 0.3);
    expect(lead.shut(c)).toBe(false);
    const smithy = put("smithy", 0.08, 1.3, 16384);
    expect(smithy).toBeGreaterThanOrEqual(0);
    expect(lead.shut(c)).toBe(true);
    structs.remove(smithy);
    expect(lead.shut(c)).toBe(false);
    // Walls 8 m apart round him, 20 m off: no place in them is 6 m from him. In the suit the sky over him is a way out.
    ents.setPosition(e, at.x + 20, y, at.z);
    for (const side of [-4, 4]) for (const w of [...wall(at.x + 20, at.z + side, 9, 1), ...wall(at.x + 20 + side, at.z, 9, 1, 16384)]) structs.add(id("wall"), w.x, y + w.y, w.z, w.yaw, 0, 1000);
    h.run(200);
    expect(lead.shut(c)).toBe(true);
    suitUp(h, ada);
    expect(lead.shut(c)).toBe(false);
  } finally {
    h.host.shutdown();
  }
});

test("A trip refused is refused again without a second search, until something is built near", () => {
  const { h, ada, at } = camp({ cheats: false });
  try {
    const c = h.client(ada)!, lead = h.host.led, ways = (lead as unknown as { ways: { cells: number } }).ways;
    const asked = (): [string, number] => {
      const before = ways.cells;
      expect(lead.take(c)).toBe("");
      return [lead.go(c, at.x, NaN, at.z + 20, { fly: false }), ways.cells - before];
    };
    shutIn(h, at.x, at.z);
    const first = asked(), again = asked();
    expect([first[0], first[1] > 0, again]).toEqual(["he found no way there", true, ["he found no way there", 0]]);
    expect(lead.fault(c)).toEqual({ code: "unreachable", x: at.x, z: at.z + 20 });
    // A wall put up 10 m off changes nothing for him, and the way is searched for again.
    h.world.structs.add(h.reg.index.get("core:wall")!, at.x + 10, h.world.hf.heightAt(at.x + 10, at.z) + 1.5, at.z, 0, 0, 1000);
    const after = asked();
    expect([after[0], after[1] > 0]).toEqual(["he found no way there", true]);
  } finally {
    h.host.shutdown();
  }
});

test("A new movement on the first led tick takes over immediately", () => {
  const { h, ada } = camp({ cheats: false });
  const c = h.client(ada)!, lead = h.host.led;
  const step = (forward: number): void => {
    c.inputs.set(h.world.tick + 1, 0, forward, 0, 0, 0);
    h.server.tick();
  };
  step(0);
  expect(lead.take(c)).toBe("");
  step(127);
  expect([lead.has(c), c.heldZ]).toEqual([false, 127]);
  expect(lead.take(c)).toBe("");
  step(127);
  expect(lead.has(c)).toBe(true);
  step(0);
  step(127);
  expect(lead.has(c)).toBe(false);
});

test("Stick drift neither cancels a lead nor blocks the next deliberate input", () => {
  const { h, ada } = camp({ cheats: false });
  const c = h.client(ada)!, lead = h.host.led;
  const step = (x: number, z: number, buttons = 0): void => {
    c.inputs.set(h.world.tick + 1, x, z, 0, 0, buttons);
    h.server.tick();
  };
  try {
    step(0, 0);
    expect(lead.take(c)).toBe("");
    step(2, -4);
    expect(lead.has(c)).toBe(true);
    step(32, 0);
    expect(lead.has(c)).toBe(false);
    step(1, 0);
    expect(lead.take(c)).toBe("");
    step(1, 0, BTN_JUMP);
    expect(lead.has(c)).toBe(false);
  } finally {
    h.host.shutdown();
  }
});

test("a led body told to face a tree and press attack swings, and the blow lands", () => {
  const { h, ada } = camp({ place: { map: harvestRange(), at: () => MIDDLE } });
  const tree = nodesOf(h, "core:tree", MIDDLE.x, MIDDLE.z)[0]!;
  put(h, ada, { x: tree.x, z: tree.z - 1.5 });
  const c = h.client(ada)!, lead = h.host.led;
  expect(lead.take(c)).toBe("");
  expect(lead.state(c)).toMatchObject({ state: LED_IDLE });
  lead.face(c, tree.x, tree.y + 1.2, tree.z);
  lead.press(c, BTN_PRIMARY, 3);
  h.run(1000);
  // Bare hands on a tree give thatch and some wood.
  expect(count(h, ada, "thatch") + count(h, ada, "wood")).toBeGreaterThan(0);
  // What it gathered changed its load, which works its flags out again: it is still led, and its page predicts nothing.
  expect([h.world.ents.mflags[h.ent(ada)]! & MF_LED, ada.predicting]).toEqual([MF_LED, false]);
  // Halted on a trip it stands where it is, still led.
  expect(lead.go(c, tree.x, NaN, tree.z - 20)).toBe("");
  h.run(1000);
  expect(lead.state(c)).toMatchObject({ state: LED_GOING });
  lead.halt(c);
  const stood = pos(h, ada);
  h.run(1000);
  expect([lead.state(c)!.state, lead.has(c), Math.hypot(pos(h, ada).x - stood.x, pos(h, ada).z - stood.z) < 0.5]).toEqual([LED_IDLE, true, true]);
});

test("a survivor who cannot move is refused in words; the setting off ends a lead", () => {
  const { h, ada, at } = camp();
  h.say(ada, "buff stunned 5");
  expect(h.say(ada, `ee go ${at.x} ${at.z + 10}`)).toEqual(["Sir. EE cannot lead you: you carry too much to move, or are held fast"]);
  expect(led(h, ada)).toBe(false);
  h.run(6000);
  expect(h.say(ada, `ee go ${at.x} ${at.z + 60}`)[0]).toStartWith("Sir. EE is walking you");
  h.run(1000);
  expect(h.say(ada, "setting SirEE false")[0]).toContain("SirEE");
  h.run(200);
  expect([led(h, ada), ways(SAY_SETTING).includes(said(ada)!)]).toEqual([false, true]);
  expect(h.say(ada, `ee go ${at.x} ${at.z + 60}`)).toEqual(["Sir. EE cannot lead you: Sir. EE is turned off on this server"]);
  expect(h.say(ada, "ee stop")).toEqual(["Sir. EE is not leading you"]);
});

test("a survivor is sent to a pin by its label and to where it looks, and stopped", () => {
  const { h, ada, me, at } = camp({ cheats: false });
  h.host.pins.place(me.team, me.pid, at.x + 30, at.z + 30, 0, true, "Camp");
  expect(h.say(ada, "ee go camp")[0]).toStartWith("Sir. EE is walking you to Camp;");
  h.run(1000);
  expect(pos(h, ada).x).toBeGreaterThan(at.x + 1);
  expect(h.say(ada, "ee stop")).toEqual(["Sir. EE has stopped"]);
  expect([led(h, ada), h.say(ada, "ee go nowhere")]).toEqual([false, ['you have no pin called "nowhere"']]);
  expect(h.say(ada, "ee cancel")).toEqual(["Queue cleared"]);
  // It looks north and down at the ground five metres off: led there, it stops a step short of the place.
  const from = pos(h, ada);
  Object.assign(pilot(h, ada), { yaw: 0, pitch: -0.3 });
  h.run(300);
  expect(h.say(ada, "ee go look")[0]).toStartWith("Sir. EE is walking you to where you look;");
  expect(until(h, () => !led(h, ada), 10)).toBe(true);
  expect(pos(h, ada).z - from.z).toBeGreaterThan(3);
  expect(pos(h, ada).z - from.z).toBeLessThan(6);
  Object.assign(pilot(h, ada), { pitch: 1.2 });
  h.run(300);
  expect(h.say(ada, "ee go look")).toEqual(["look at somewhere within 300 m"]);
});

const aloft = (h: Harness, s: ClientSession): boolean => (h.world.ents.flags[h.ent(s)]! & F_GROUNDED) === 0;

test("ee go flies a survivor in a working suit a long way; ee walk, a short way, a worn-out cuirass and a heavy load walk", () => {
  const { h, ada, at } = suitedCamp();
  try {
    const flight = h.host.flight, far = `${at.x} ${at.z + 80}`, rec = record(h, ada);
    expect(h.say(ada, `ee walk ${far}`)[0]).toBe(`Sir. EE is walking you to ${at.x}, ${at.z + 80}; a movement key or Space takes over`);
    h.run(1500);
    expect([flight.count, aloft(h, ada), pos(h, ada).z > at.z + 3]).toEqual([0, false, true]);
    // A way of 40 m or less is walked in the suit too.
    expect(h.say(ada, `ee go ${at.x} ${pos(h, ada).z + 30}`)[0]).toStartWith("Sir. EE is walking you to");
    // A cuirass worn out does not fly, and nothing is said of it.
    h.host.items.wear(rec, h.host.items.inv(rec).armor + 1, 999);
    h.run(200);
    expect(h.say(ada, `ee go ${far}`)[0]).toBe(`Sir. EE is walking you to ${at.x}, ${at.z + 80}; a movement key or Space takes over`);
    h.say(ada, "armor meridian");
    h.run(200);
    expect(h.say(ada, `ee go ${far}`)[0]).toBe(`Sir. EE is flying you to ${at.x}, ${at.z + 80}; a movement key or Space takes over`);
    h.run(1500);
    expect([flight.count, aloft(h, ada), h.say(ada, "ee")]).toEqual([1, true, ["Sir. EE is leading you: going"]]);
    // The flyer cheat takes away the flyers it finds near: not a player's own body.
    expect([h.say(ada, "flyer clear"), flight.count, led(h, ada)]).toEqual([["took away 0 flyers"], 1, true]);
    expect([h.say(ada, "ee stop"), flight.count]).toEqual([["Sir. EE has stopped"], 0]);
    // Carrying more than it can, the greaves walk it: the jet does not lift it. The way back south is over 40 m.
    h.run(3000);
    h.say(ada, "give core:stone 5000");
    h.run(200);
    expect([pos(h, ada).z > at.z, h.say(ada, `ee go ${at.x} ${at.z - 60}`)[0]]).toEqual([true, `Sir. EE is walking you to ${at.x}, ${at.z - 60}; a movement key or Space takes over`]);
  } finally {
    h.host.shutdown();
  }
});

test("a movement key takes a flown body back in the air, and the player flies on by their own keys", () => {
  const { h, ada, at } = suitedCamp();
  try {
    const e = h.ent(ada), ents = h.world.ents, flight = h.host.flight;
    h.say(ada, `ee go ${at.x} ${at.z + 100}`);
    expect(until(h, () => pos(h, ada).y > at.y + 5, 10)).toBe(true);
    const corrected = ada.stats.corrections + ada.stats.stateCorrections, y = pos(h, ada).y;
    // W and Space: the lead ends on that input's tick, and Space held is the suit's climb.
    Object.assign(pilot(h, ada), { yaw: 0, pitch: 0, moveZ: 1, buttons: BTN_JUMP });
    h.run(300);
    expect([led(h, ada), flight.count, ents.mflags[e]! & MF_LED]).toEqual([false, 0, 0]);
    h.run(1500);
    expect([aloft(h, ada), ents.jetThrust[e] !== 0, pos(h, ada).y > y + 2, ada.predicting]).toEqual([true, true, true, true]);
    expect(ada.stats.corrections + ada.stats.stateCorrections).toBe(corrected);
  } finally {
    h.host.shutdown();
  }
});

test("a cuirass that wears out in the air ends the flight, and the trip goes on from there on foot", () => {
  const { h, ada, at } = suitedCamp({ god: true });
  try {
    const flight = h.host.flight, rec = record(h, ada);
    h.say(ada, `ee go ${at.x} ${at.z + 80}`);
    expect(until(h, () => pos(h, ada).y > at.y + 5, 10)).toBe(true);
    h.host.items.wear(rec, h.host.items.inv(rec).armor + 1, 999);
    h.run(300);
    expect([led(h, ada), flight.count, h.say(ada, "ee")]).toEqual([true, 0, ["Sir. EE is leading you: going"]]);
    expect(until(h, () => !led(h, ada), 40)).toBe(true);
    h.run(300);
    expect([Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z - 80) < 1.5, ada.ee!.bits >> 2]).toEqual([true, EE_END_ARRIVED]);
  } finally {
    h.host.shutdown();
  }
});

test("a flight that gets no nearer goes to the hand pilot, then comes down and walks; blocked, the trip says why", () => {
  // The place is walled in 60 m high with no way in: higher than a reserve climbs.
  const { h, ada } = suitedCamp({ place: walledIn(160, 12, 20) });
  try {
    const e = h.ent(ada), flight = h.host.flight, began = h.world.tick;
    expect(h.say(ada, "ee go 128 160")[0]).toStartWith("Sir. EE is flying you to 128, 160;");
    const f = flight.get(e)!;
    let handed = -1, down = -1;
    const over = (): boolean => {
      if (handed < 0 && f.policy === "off") handed = h.world.tick - began;
      if (down < 0 && !flight.get(e)) down = h.world.tick - began;
      return !led(h, ada);
    };
    expect(until(h, over, 200)).toBe(true);
    h.run(300);
    // Twenty seconds of flying with nothing gained, rests apart, for each pilot; then twenty on foot.
    expect(handed).toBeGreaterThanOrEqual(STALL_TICKS);
    expect(down - handed).toBeGreaterThanOrEqual(STALL_TICKS);
    expect(ways(SAY_BLOCKED, "I found no way there, after the suit got no nearer in the air")).toContain(said(ada)!);
  } finally {
    h.host.shutdown();
  }
});

test("a led flight is drawn and heard on its own page as a played one: thrust, coast, and a boost's lean", () => {
  const { h, ada } = suitedCamp({ place: ground(wall(128, 100, 30, 3)), screen: true });
  try {
    const bob = survivor(h, "bob", { at: { x: 150, z: 110 } });
    const own = screen(h, ada).app.director.own, e = h.ent(ada), remote = new RemoteSample(), seen = new AnimState();
    const sounds = new SuitSounds(), none = new RemoteSample(), heard = new Map<string, number>();
    h.say(ada, "ee go 128 200");
    let frames = 0, same = 0, boosts = 0, coasts = 0, leant = 0;
    h.run(12000, () => {
      if (!led(h, ada)) return;
      // Its own page's sounds, from the body the snapshots bring while nothing is predicted.
      const v = soundView(ada);
      sounds.update(none, 0, 0, 0, v.ownId, v.suit ?? null, ada.serverTick, 1, () => true, () => {}, (_id, key, _x, _y, _z, _level, on) => void (on && heard.set(KEYS[key]!.key, (heard.get(KEYS[key]!.key) ?? 0) + 1)));
      // Bob's page draws her from her pose word: her own page must draw the same of her.
      bob.sampleRemote(remote);
      const i = remote.id.subarray(0, remote.count).indexOf(e);
      if (i < 0) return;
      seen.unpack(remote.anim[i]!, remote.cue[i]!);
      const st = own.state;
      frames++;
      if (st.jet === seen.jet && (!st.jet || st.jetMode === seen.jetMode) && st.coast === seen.coast && st.grounded === seen.grounded) same++;
      if (st.coast) coasts++;
      if (st.jet && seen.jet && st.jetMode === JET_BOOST && seen.jetMode === JET_BOOST) {
        boosts++;
        // The look is not sent to its own page: it is read from how the boost's path turned, to a step of the pose's 31.
        if (Math.abs(st.pitch - seen.pitch) <= 1) leant++;
      }
    });
    expect(frames).toBeGreaterThan(300);
    expect(same).toBeGreaterThanOrEqual(frames - 4);
    expect(boosts).toBeGreaterThan(60);
    expect(coasts).toBeGreaterThan(60);
    expect(leant).toBeGreaterThanOrEqual(boosts * 0.85);
    expect([heard.get("suit/boost")! > 60, heard.get("suit/air")! > 60, heard.get("suit/thrust")! > 0]).toEqual([true, true, true]);
  } finally {
    h.host.shutdown();
  }
});

test("Running in the suit on a trip that may fly, he jumps a ledge without starting its boost", () => {
  const { h, ada, me, at } = suitedCamp();
  try {
    const e = h.ent(ada), ents = h.world.ents, mid = { x: at.x, z: at.z + 12 }, ground = h.world.hf.heightAt(mid.x, mid.z);
    floor(h, me.team, mid.x, mid.z, 2, 0.9);
    let spent = 0, high = 0;
    const went = walk(h, ada, { x: mid.x, y: ground + 0.9, z: mid.z }, { fly: true, run: true, reach: 1, each: () => {
      spent = Math.max(spent, ents.jetSpent[e]!);
      high = Math.max(high, ents.y[e]! - ground);
    } });
    expect([went.refused, went.arrived, went.flew]).toEqual(["", true, false]);
    // A jump rises 1.2 m. Sprint held in the air is the suit's boost, which carried him over his house.
    expect([spent, high < 2.2, Math.abs(ents.y[e]! - ground - 0.9) < 0.05]).toEqual([0, true, true]);
  } finally {
    h.host.shutdown();
  }
});

test("A flight to a place in his house comes down beside it; from its roof he flies down and walks in", () => {
  const { h, ada, me, at } = suitedCamp();
  try {
    const e = h.ent(ada), ents = h.world.ents, mid = { x: at.x, z: at.z + 70 }, built = house(h, me.team, mid.x, mid.z);
    // No height is given: the roof is what is uppermost there, and he could stand on it under open sky.
    const flown = walk(h, ada, mid, { fly: true, run: true, reach: 5, limit: 40 });
    expect([flown.refused, flown.arrived, flown.flew]).toEqual(["", true, true]);
    expect(ents.y[e]!).toBeLessThan(built.floor + 0.1);
    // Set on the roof, with the place on the floor under him.
    ents.setPosition(e, mid.x, built.roof, mid.z + 2);
    h.run(300);
    expect(Math.abs(ents.y[e]! - built.roof)).toBeLessThan(0.05);
    const down = walk(h, ada, { x: mid.x, y: built.floor, z: mid.z + 2 }, { fly: true, run: true, reach: 2, limit: 40 });
    expect([down.refused, down.arrived, down.why, down.flew]).toEqual(["", true, "", true]);
    expect(Math.abs(ents.y[e]! - built.floor)).toBeLessThan(0.05);
  } finally {
    h.host.shutdown();
  }
});

test("A suit skips a roof above its climb reserve and the floor under it", () => {
  const floor = { kind: "core:zruin_floor16_concrete", x: 136, y: 7.8, z: 116, yaw: 0 };
  const { h, ada } = suitedCamp({ place: ground([floor, { ...floor, y: 27.8 }]) });
  const c = h.client(ada)!, { led, flight } = h.host;
  try {
    expect(led.take(c)).toBe("");
    expect(led.go(c, 128, 0, 230, { fly: true })).toBe("");
    expect(flight.get(c.ent)!.course.gy[0]).toBeCloseTo(0, 1);
  } finally {
    h.host.shutdown();
  }
});

test("From a ledge in the side of a tower too tall to climb, a suit leaves by the open side and goes round", () => {
  // Three walls 60 m high about a floor 4 m up. The side away from the place is open over 9 m: no way off on foot.
  const ledge = { kind: "core:zruin_floor16_concrete", x: 128, y: 3.8, z: 90, yaw: 0 };
  const side = 16384, well = [...wall(128, 98, 18, 20), ...wall(120, 90, 18, 20, side), ...wall(136, 90, 18, 20, side), ...wall(128, 82, 18, 3)];
  const { h, ada } = suitedCamp({ place: ground([ledge, ...well], 90) });
  const c = h.client(ada)!, { led, flight } = h.host, ents = h.world.ents;
  try {
    ents.setPosition(c.ent, 128, 4.05, 95);
    h.run(300);
    expect(pos(h, ada).y).toBeCloseTo(4, 1);
    expect(led.take(c)).toBe("");
    expect(led.go(c, 128, 0, 200, { fly: true, run: true })).toBe("");
    let first = 0;
    const began = h.world.tick;
    const out = () => {
      if (!first && flight.get(c.ent) && pos(h, ada).z < 75) first = h.world.tick - began;
      return !led.has(c);
    };
    expect(until(h, out, 90)).toBe(true);
    // Out after one try at the wall and one rest, not after both pilots have had theirs.
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(2 * STALL_TICKS);
    expect(Math.hypot(pos(h, ada).x - 128, pos(h, ada).z - 200)).toBeLessThan(1.5);
  } finally {
    h.host.shutdown();
  }
});

test("A suit steps back from a rooftop sign and lifts over the parapet", () => {
  const roof = { kind: "core:zruin_floor16_concrete", x: 128, y: 3.8, z: 40, yaw: 0 };
  const parapet = wall(128, 41, 15, 1).map(w => ({ ...w, y: 5.5 }));
  const sign = wall(128, 40, 15, 1).map(w => ({ ...w, y: 8.5 }));
  const { h, ada } = suitedCamp({ place: ground([roof, ...parapet, ...sign]) });
  const c = h.client(ada)!, { led, flight } = h.host;
  try {
    h.world.ents.y[c.ent] = 4.05;
    h.run(250);
    expect(pos(h, ada).y).toBeCloseTo(4, 1);
    expect(led.take(c)).toBe("");
    expect(led.go(c, 128, 0, 138, { fly: true, run: true })).toBe("");
    expect(flight.get(c.ent)).toBeFalsy();
    expect(until(h, () => !!flight.get(c.ent), 2)).toBe(true);
    expect(pos(h, ada).z).toBeLessThan(39);
    expect(until(h, () => !led.has(c), 20)).toBe(true);
    expect(Math.hypot(pos(h, ada).x - 128, pos(h, ada).z - 138)).toBeLessThan(1.5);
  } finally {
    h.host.shutdown();
  }
});

test("A covered upper floor cannot launch a suit through its ceiling", () => {
  const floor = { kind: "core:zruin_floor16_concrete", x: 128, y: 3.8, z: 40, yaw: 0 };
  const { h, ada } = suitedCamp({ place: ground([floor, { ...floor, y: 7.8 }]) });
  const c = h.client(ada)!, { led, flight } = h.host;
  try {
    h.world.ents.y[c.ent] = 4.05;
    h.run(250);
    expect(pos(h, ada).y).toBeCloseTo(4, 1);
    expect(led.take(c)).toBe("");
    expect(led.go(c, 128, 0, 138, { fly: true })).toBe("");
    h.run(200);
    expect(flight.get(c.ent)).toBeFalsy();
  } finally {
    h.host.shutdown();
  }
});

test("A suit lifts him straight out of a walled yard before moving forward", () => {
  // Miami, 2026-12-18: fallen beams 2-2.5 m high round him, the sky open. He walked for open ground, found no way out,
  // and tried again for half an hour. Here: walls 3 m high, 6 m square round him.
  const { h, ada } = suitedCamp({ place: walledIn(60, 6, 1) });
  const c = h.client(ada)!, { led, flight } = h.host, ents = h.world.ents;
  try {
    expect(led.take(c)).toBe("");
    expect(led.go(c, 128, 0, 200, { fly: true, run: true })).toBe("");
    const course = flight.get(c.ent)!.course;
    // The first way point is over where he stands, its middle a body's half over the walls' 3 m and a metre more.
    expect([course.kind[0], course.gx[0], course.gz[0], course.gy[0]! > 4.5]).toEqual([GATE_NEAR, ents.x[c.ent], ents.z[c.ent], true]);
    // Up, and out over the walls without touching them: by the time he is past them he is above them.
    let over = Infinity;
    const reached = () => {
      if (Math.abs(pos(h, ada).z - 60) > 3.5 && over === Infinity) over = pos(h, ada).y;
      return !led.has(c);
    };
    expect(until(h, reached, 60)).toBe(true);
    expect(over).toBeGreaterThan(3);
    expect(Math.hypot(pos(h, ada).x - 128, pos(h, ada).z - 200)).toBeLessThan(1.5);
  } finally {
    h.host.shutdown();
  }
});

test("An escape flies across a short blocked route with permission", () => {
  const { h, ada } = suitedCamp({ place: ground(wall(128, 51, 42, 1)) });
  const c = h.client(ada)!, lead = h.host.led;
  try {
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, 143, 0, 40, { run: true, urgent: true, fly: true })).toBe("");
    expect(lead.flying(c)).toBe(false);
    expect(lead.go(c, 128, 0, 66, { run: true, urgent: true, fly: false })).toBe("");
    expect(lead.flying(c)).toBe(false);
    expect(lead.go(c, 128, 0, 66, { run: true, urgent: true, fly: true })).toBe("");
    expect(lead.flying(c)).toBe(true);
    let high = 0;
    expect(until(h, () => ((high = Math.max(high, pos(h, ada).y)), !lead.has(c)), 16)).toBe(true);
    expect(high).toBeGreaterThan(3);
    expect(Math.hypot(pos(h, ada).x - 128, pos(h, ada).z - 66)).toBeLessThan(1.5);
  } finally {
    h.host.shutdown();
  }
});

test("An escape with no way out on foot is refused in the same call, for a fresh route", () => {
  const { h, ada } = suitedCamp({ place: walledIn(60, 6, 1) });
  const c = h.client(ada)!, lead = h.host.led;
  try {
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, 128, 0, 85, { run: true, urgent: true, fly: false })).toBe("he found no way there");
    expect(lead.fault(c)).toEqual({ code: "unreachable", x: 128, z: 85 });
    expect(lead.has(c)).toBe(true);
    h.run(1000);
    expect(Math.hypot(pos(h, ada).x - 128, pos(h, ada).z - 60)).toBeLessThan(0.1);
  } finally {
    h.host.shutdown();
  }
});

test("a manual detour keeps the final destination and gives control back", () => {
  const { h, ada, at } = camp({ cheats: false });
  const c = h.client(ada)!, lead = h.host.led;
  h.say(ada, `ee go ${at.x} ${at.z + 16}`);
  expect(lead.unstick(c)).toBe(true);
  let aside = 0;
  const reached = () => {
    aside = Math.max(aside, Math.abs(pos(h, ada).x - at.x));
    return !led(h, ada);
  };
  expect(until(h, reached, 16)).toBe(true);
  expect(aside).toBeGreaterThan(1);
  expect(Math.abs(pos(h, ada).z - at.z - 16)).toBeLessThan(1.6);
  expect(lead.unstick(c)).toBe(false);
});

test("A distant walk reports distance to the destination across a detour", () => {
  const { h, ada, at } = suitedCamp({ place: ground([]) });
  const c = h.client(ada)!, lead = h.host.led;
  try {
    expect(lead.take(c)).toBe("");
    expect(lead.go(c, at.x, NaN, at.z + 180, { fly: false })).toBe("");
    expect(lead.progress(c)).toBeCloseTo(180);
    expect(lead.flying(c)).toBe(false);
    const goal = h.host.courses.of(c.ent)!.points[0]!;
    expect(goal.z).toBeGreaterThan(at.z);
    expect(goal.z).toBeLessThan(at.z + 100);
    expect(lead.unstick(c)).toBe(true);
    expect(h.host.courses.of(c.ent)!.points.at(-1)).toEqual(goal);
    expect(lead.progress(c)).toBeCloseTo(180);
    lead.halt(c);
    expect(lead.progress(c)).toBeNull();
    expect(h.host.courses.has(c.ent)).toBe(false);
  } finally {
    h.host.shutdown();
  }
});

test("A survivor follows the turn of a wooden stair to a raised deck", () => {
  const place = ground([
    { kind: "core:stairs_wood", x: 134, y: 1.5, z: 40, yaw: 16384 },
    { kind: "core:ceiling", x: 137, y: 2.9, z: 40, yaw: 0 },
  ]);
  const { h, ada } = camp({ place });
  const c = h.client(ada)!, lead = h.host.led;
  try {
    expect(lead.take(c)).toBe("");
    expect(lead.stairs(c, 16)).toHaveLength(1);
    expect(lead.go(c, 137, 3, 40, { fly: false })).toBe("");
    expect(until(h, () => !lead.has(c), 8)).toBe(true);
    expect(pos(h, ada).y).toBeCloseTo(3, 1);
  } finally {
    h.host.shutdown();
  }
});

test("The player can take over a borrowed saddle without dismounting", () => {
  const { h, ada } = camp({ place: ground([]) });
  const { led, ee } = h.host, c = h.client(ada)!;
  try {
    const { e } = tame(h, ada, "raptor", { saddled: true });
    ee.call(c);
    ee.state(c)!.policy = { ...EE_DEFAULTS, ride: true };
    h.say(ada, "ee go 128 224");
    expect(led.transport(c)).toBe("riding");
    expect(until(h, () => ada.driving === e && pos(h, ada).z > 48, 3)).toBe(true);
    expect([led.riding(c), ada.predicting, ada.own.mflags & MF_LED]).toEqual([true, false, MF_LED]);
    expect(h.world.ents.mflags[e]! & MF_LED).toBe(0);
    pilot(h, ada).moveZ = 1;
    h.run(300);
    expect([led.has(c), c.drive, ada.predicting, ada.own.mflags & MF_LED]).toEqual([false, e, true, 0]);
  } finally {
    h.host.shutdown();
  }
});

test("Road trips require permission, a current tribe claim and fuel", () => {
  const { h, ada } = camp({ place: ground([]) });
  const { led, ee } = h.host, c = h.client(ada)!, { ents } = h.world;
  try {
    const { e, rec } = vehicle(h, ada, "compact", { yaw: 0 });
    const owner = rec.team, v = ents.vrow[e]!;
    ee.call(c);
    expect(led.take(c)).toBe("");
    const route = (z: number, fly?: boolean) => {
      expect(led.go(c, 128, 0, z, { run: true, fly })).toBe("");
      return led.transport(c);
    };
    expect(route(224)).toBe("walking");
    ee.state(c)!.policy = { ...EE_DEFAULTS, car: true };
    expect(route(74)).toBe("walking");
    expect(route(224, false)).toBe("walking");
    expect(route(224)).toBe("driving");
    ee.state(c)!.carrier = rec.pid;
    expect(route(224)).toBe("walking");
    ee.state(c)!.carrier = 0;
    rec.team = owner + 1;
    expect(route(224)).toBe("walking");
    rec.team = 0;
    expect(route(224)).toBe("walking");
    rec.team = owner;
    ents.fuel[v] = 0;
    expect(route(224)).toBe("walking");
  } finally {
    h.host.shutdown();
  }
});

test("A disabled suit stays on the ground even when the route permits flight", () => {
  const { h, ada } = suitedCamp({ place: ground([]) });
  const { led, ee, flight } = h.host, c = h.client(ada)!;
  try {
    ee.call(c);
    ee.state(c)!.policy = { ...EE_DEFAULTS, suit: false };
    h.say(ada, "ee go 128 224");
    h.run(1000);
    expect([led.transport(c), flight.count]).toEqual(["walking", 0]);
    expect(pos(h, ada).z).toBeGreaterThan(42);
  } finally {
    h.host.shutdown();
  }
});

test("An emergency detour keeps the saddle and turns away from the old goal", () => {
  const { h, ada } = camp({ place: ground([]) });
  const { led, ee } = h.host, c = h.client(ada)!;
  try {
    const { e } = tame(h, ada, "raptor", { saddled: true });
    put(h, ada, { x: 128, z: 26 });
    ee.call(c);
    ee.state(c)!.policy = { ...EE_DEFAULTS, ride: true };
    h.say(ada, "ee go 128 224");
    expect(until(h, () => c.drive === e && pos(h, ada).z > 50, 7)).toBe(true);
    led.halt(c);
    expect(led.go(c, 180, 0, 50, { run: true, urgent: true })).toBe("");
    h.run(2600);
    expect([led.riding(c), c.drive]).toEqual([true, e]);
    expect(pos(h, ada).x).toBeGreaterThan(136);
  } finally {
    h.host.shutdown();
  }
});

test("With the reserve spent he walks a short way on, and rests for a long one", () => {
  const { h, ada, at } = suitedCamp();
  try {
    const c = h.client(ada)!, e = c.ent, ents = h.world.ents, suits = new LedSuit(h.world, h.host.flight);
    h.run(200);
    ents.jetSpent[e] = JET_CAPACITY;
    const lead = (dz: number) => {
      const l = new Lead(c, e, ents.gen[e]!);
      Object.assign(l, { gx: at.x, gy: NaN, gz: at.z + dz, suit: new SuitTrip() });
      return l;
    };
    expect(suits.rest(lead(40))).toBe(false);
    const far = lead(2000);
    expect(suits.rest(far)).toBe(true);
    expect(far.suit!.part).toBe(SUIT_REST);
  } finally {
    h.host.shutdown();
  }
});

/** A long trip north in the suit from (128, y, z), begun with `left` of the reserve; `resting` is on his feet while it fills. */
function longFlight(place: ReturnType<typeof ground>, y: number, z: number, left: number, check: (o: { h: Harness; ada: ClientSession; resting: () => boolean }) => void): void {
  const { h, ada } = suitedCamp({ place });
  const c = h.client(ada)!, { led } = h.host, ents = h.world.ents;
  try {
    ents.setPosition(c.ent, 128, y + 0.05, z);
    h.run(300);
    expect(led.take(c)).toBe("");
    ents.jetSpent[c.ent] = JET_CAPACITY * (1 - left);
    expect(led.go(c, 128, NaN, 235, { fly: true, run: true })).toBe("");
    check({ h, ada, resting: () => c.led !== null && h.host.flight.count === 0 });
  } finally {
    h.host.shutdown();
  }
}

test("While the suit's reserve fills he runs on toward the next landing, and takes off with it full", () => {
  longFlight(ground([]), 0, 30, 0.2, ({ h, ada, resting }) => {
    expect(resting()).toBe(true);
    expect(until(h, () => !resting(), 8)).toBe(true);
    expect(pos(h, ada).z).toBeGreaterThan(45);
    expect(h.world.ents.jetSpent[h.ent(ada)]! / JET_CAPACITY).toBeLessThan(0.1);
    expect(until(h, () => !led(h, ada), 60)).toBe(true);
    expect(Math.hypot(pos(h, ada).x - 128, pos(h, ada).z - 235)).toBeLessThan(5);
  });
});

test("On a roof he runs to its edge while the reserve fills, and does not step off", () => {
  const roof = { kind: "core:zruin_floor16_concrete", x: 128, y: 3.8, z: 40, yaw: 0 };
  longFlight(ground([roof]), 4, 35, 0, ({ h, ada, resting }) => {
    let far = 0, low = Infinity;
    const landed = () => {
      if (!resting()) return true;
      far = Math.max(far, pos(h, ada).z);
      low = Math.min(low, pos(h, ada).y);
      return false;
    };
    expect(until(h, landed, 8)).toBe(true);
    // The roof ends at z 48.
    expect(far).toBeGreaterThan(43);
    expect(far).toBeLessThan(48);
    expect(low).toBeGreaterThan(3.9);
  });
});

test("He does not run under a roof while the reserve fills, where he could not take off", () => {
  const shed = [0, 16, 32].map(dz => ({ kind: "core:zruin_floor16_concrete", x: 128, y: 4, z: 62 + dz, yaw: 0 }));
  longFlight(ground(shed.flatMap(s => [s, { ...s, x: 112 }, { ...s, x: 144 }])), 0, 40, 0, ({ h, ada, resting }) => {
    expect(until(h, () => !resting(), 8)).toBe(true);
    expect(pos(h, ada).z).toBeLessThan(54);
    expect(h.host.flight.count).toBe(1);
  });
});

test("One flown leg is longer than a walked one and no longer than the reserve carries him", () => {
  const raw = SUIT_STEP_DEFAULT.raw;
  expect(flownLeg(raw)).toBeGreaterThan(120);
  expect(flownLeg({ ...raw, boostSeconds: raw.boostSeconds / 2 })).toBeLessThan(flownLeg(raw) * 0.6);
});

test("A flown leg ends on the bank, not in the middle of a river it could not land in", () => {
  const dry = ground([]), base = flatMap(4, { id: "test:suit-river", seaLevel: -0.5 });
  const size = Math.sqrt(base.heights.length), metres = 256 / (size - 1);
  for (let i = 0; i < base.heights.length; i++) {
    const z = Math.floor(i / size) * metres;
    if (z > 110 && z < 192) base.heights[i] = (32 - 8) * 256;
  }
  const { h, ada } = suitedCamp({ place: { ...dry, map: writeMap(base) } });
  const c = h.client(ada)!, e = c.ent, { ents, hf } = h.world;
  try {
    ents.setPosition(e, 128, hf.heightAt(128, 30) + 0.05, 30);
    const l = new Lead(c, e, ents.gen[e]!), route = new LedRoute();
    Object.assign(l, { gx: 128, gy: NaN, gz: 246 });
    expect(hf.waterAt(128, 150) - hf.heightAt(128, 150)).toBeGreaterThan(5);
    expect(route.plan(h.world, l, true)).toBe(true);
    expect(route.hop!.z).toBeGreaterThan(60);
    expect(hf.waterAt(route.hop!.x, route.hop!.z)).toBeLessThan(hf.heightAt(route.hop!.x, route.hop!.z) + 0.5);
  } finally {
    h.host.shutdown();
  }
});

test("A destination around a corner on the upper floor uses the whole staircase", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const house = upstairs(h, me.team, { x: at.x, z: at.z + 10 }), e = h.ent(ada), ents = h.world.ents;
    const went = walk(h, ada, { ...house.on, y: house.top }, { fly: false, reach: .6, limit: 30 });
    expect(went.arrived).toBe(true);
    expect(ents.y[e]!).toBeCloseTo(house.top, 1);
    expect(Math.hypot(ents.x[e]! - house.on.x, ents.z[e]! - house.on.z)).toBeLessThan(.75);
  } finally { h.host.shutdown(); }
});

test("A nearby explicit roof is a short flight in the suit and a launch point for the next trip", () => {
  const { h, ada, me, at } = suitedCamp();
  try {
    const mid = { x: at.x, z: at.z + 20 }, built = house(h, me.team, mid.x, mid.z);
    const up = walk(h, ada, { ...mid, y: built.roof }, { fly: true, run: true, reach: 2, limit: 35 });
    expect([up.refused, up.arrived, up.flew]).toEqual(["", true, true]);
    expect(h.world.ents.y[h.ent(ada)]!).toBeCloseTo(built.roof, 1);
    const away = walk(h, ada, { x: mid.x, z: mid.z + 70 }, { fly: true, run: true, reach: 2, limit: 45 });
    expect(away.arrived && away.flew).toBeTrue();
  } finally { h.host.shutdown(); }
});
