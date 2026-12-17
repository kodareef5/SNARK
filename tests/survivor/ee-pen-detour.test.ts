import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { crowdedPen, restingPen } from "../../server/ee/mind/pen-detour.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { ground, suitedCamp } from "../fixtures/led-suit.ts";
import { camp, id, restart, survivor } from "../kit/kit.ts";

// Use the real movement, interrupts and wild AI. Give the queued job a simple destination
// just behind the pen so we can tell whether he actually goes back to that job.
function encounter(kind: "raptor" | "rex", suited = true, company = false, offset = 12, save = false, side = 0) {
  const { h, ada, me, at } = (suited ? suitedCamp : camp)({ save, place: ground([], 128), host: { startingCreatures: 0 } });
  const { x, z } = at, c = h.client(ada)!, st = me.own(EE);
  if (company) survivor(h, "guest", { at: { x: x + 60, z } });
  const px = x + side * 8, pz = z + (side ? 10 : 9), { ents, structs, hf } = h.world;
  let trike = -1;
  if (side) {
    const y = hf.heightAt(px, pz);
    trike = h.host.spawnCreature("core:trike", px, pz, 1, "wild");
    expect(trike).toBeGreaterThanOrEqual(0);
    for (const edge of [-4.5, 4.5]) for (const along of [-3, 0, 3]) {
      structs.add(id("wall"), px + edge, y + 1.5, pz + along, 16384, me.team, 1000);
      structs.add(id("wall"), px + along, y + 1.5, pz + edge, 0, me.team, 1000);
    }
  }
  h.say(ada, `ee go ${x + side * 2} ${side ? pz : z + 13}`);
  const job = st.queue[0]!;
  st.active = true;
  job.auto = "tame";
  st.site = { x: x + 100, z: z + 100, boxes: [], tier: "wood", pen: {
    pid: side ? ents.pid[trike]! : 991, species: "core:trike", tame: true,
    w: { key: "pen", x: px, z: pz, ox: 0, oy: 0, oz: 0, yaw: 0, fit: 0, fr: 20 },
  } };
  const wild = h.host.spawnCreature("core:" + kind, x, z + offset, 1, "wild");
  expect(wild).toBeGreaterThanOrEqual(0);
  const distance = (e: number) => Math.hypot(ents.x[e]! - px, ents.z[e]! - pz);
  return { h, ada, st, job, wild, trike, distance, e: c.ent, ents, pid: c.pid };
}

for (const side of [0, -1, 1]) for (const [kind, offset] of [["raptor", 12], ["rex", 12], ["raptor", 28], ["rex", 28]] as const)
test(`draw a wild ${kind} from ${offset} m, fly clear and return to the same errand (${side ? side < 0 ? "left pen" : "right pen" : "open"})`, () => {
  const { h, ada, st, job, wild, trike, e, ents, distance } = encounter(kind, true, false, offset, false, side);
  try {
    let fled = false, approached = false, followed = false, flew = false, back = false;
    for (let i = 0; i < 350; i++) {
      h.run(100);
      if (st.queue[0]?.auto === "flee") {
        expect(st.queue[1]).toBe(job);
        approached ||= ents.z[e]! > 136 && !flew;
        followed ||= h.host.creatures.mind.targetOf(wild) === e;
        flew ||= ents.y[e]! > 4;
        fled = true;
      } else if (fled) {
        expect(st.queue[0]).toBe(job);
        expect(st.site?.pen?.restUntil).toBeUndefined();
        if (distance(e) < (side ? 8 : 7)) {
          expect(distance(wild)).toBeGreaterThan(50);
          back = true;
          break;
        }
      }
    }
    if (offset > 18) expect(approached).toBe(true);
    expect({ followed, flew, back }).toEqual({ followed: true, flew: true, back: true });
    if (side) {
      // Stay beside the walls. A diagonal return used to pull the Raptor right back.
      h.say(ada, "ee stop");
      for (let i = 0; i < 120; i++) {
        h.run(100);
        expect(h.host.creatures.mind.targetOf(wild)).not.toBe(e);
        expect(Math.hypot(ents.x[wild]! - ents.x[e]!, ents.z[wild]! - ents.z[e]!)).toBeGreaterThan(25);
      }
      expect(distance(trike)).toBeLessThan(6);
      expect(h.host.items.audit()).toEqual([]);
    }
  } finally { h.host.shutdown(); }
});

test("an animal that stays at the pen ends the diversion and bars the return", () => {
  const { h, st, wild, job } = encounter("raptor");
  try {
    h.host.creatures.mind.stay(wild, h.world.tick + 60 * TICK_RATE);
    h.run(18000);
    expect(st.queue).not.toContain(job);
    expect(restingPen(st, "tame", h.world.tick)).toBe(true);
    expect(restingPen(st, "tame", h.world.tick + 30 * 60 * TICK_RATE)).toBe(false);
  } finally { h.host.shutdown(); }
});

for (const building of [false, true]) test(`the pursuit stays on foot ${building ? "only to the safe takeoff before a building" : "long enough to draw the animal clear"}`, () => {
  const { h, st, e, ents } = encounter("raptor");
  try {
    if (building) h.world.structs.add(id("wall"), 136, 1.5, 43, 0, ents.team[e]!, 1000);
    h.run(600);
    const leg = st.queue[0]!;
    expect(leg.auto).toBe("flee");
    expect(leg.fly).toBe(false);
    // He may have taken a few steps toward the pen before seeing the animal.
    expect(leg.z).toBeGreaterThanOrEqual(building ? 68 : 43);
    expect(leg.z).toBeLessThan(building ? 76 : 51);
  } finally { h.host.shutdown(); }
});

for (const suited of [false, true]) test(`no pen diversion ${suited ? "near another player" : "without a suit"}`, () => {
  const { h, st } = encounter("raptor", suited, suited);
  try {
    h.run(600);
    expect(st.queue[0]?.auto).toBe("flee");
    expect(st.site?.pen?.restUntil).toBeUndefined();
  } finally { h.host.shutdown(); }
});

test("a second animal left at the pen prevents a return even after the first follows", () => {
  const { h, st, job, wild, distance } = encounter("raptor");
  try {
    const other = h.host.spawnCreature("core:raptor", 138, 146, 1, "wild");
    h.host.creatures.mind.stay(other, h.world.tick + 60 * TICK_RATE);
    h.run(18000);
    expect(distance(wild)).toBeGreaterThan(45);
    expect(distance(other)).toBeLessThan(20);
    expect(st.queue).not.toContain(job);
    expect(restingPen(st, "tame", h.world.tick)).toBe(true);
  } finally { h.host.shutdown(); }
});

test("finishing another wall on return does not allow another diversion at the same pen", () => {
  const { h, ada, st, job, e, ents, distance } = encounter("raptor");
  try {
    h.run(800);
    expect(st.queue[0]?.auto).toBe("flee");
    for (let i = 0; i < 340 && (st.queue[0] !== job || distance(e) > 10); i++) h.run(100);
    expect(st.queue[0]).toBe(job);
    expect(st.site!.pen!.restUntil).toBeUndefined();
    for (let i = 0; i < 25 && st.queue[0] === job; i++) h.run(100);
    expect(distance(e)).toBeLessThan(7);
    // The collector writes a new record for the same plan when the next wall goes up.
    st.site!.pen = { ...st.site!.pen! };
    h.say(ada, "ee stop");
    h.run(3000);
    h.say(ada, "ee go 128 150");
    st.active = true;
    st.queue[0]!.auto = "tame";
    const other = h.host.spawnCreature("core:raptor", ents.x[e]!, ents.z[e]! + 12, 1, "wild");
    expect(other).toBeGreaterThanOrEqual(0);
    h.run(1000);
    expect(restingPen(st, "tame", h.world.tick)).toBe(true);
    expect(st.queue[0]?.label).not.toContain("Drawing");
  } finally { h.host.shutdown(); }
});

test("a restart during a diversion keeps the pen and its timeout, without resuming a blind chase", () => {
  const { h, st, pid } = encounter("raptor", true, false, 12, true);
  h.run(1000);
  expect(restingPen(st, "tame", h.world.tick)).toBe(true);
  const again = restart(h);
  try {
    const saved = again.host.records.byPid.get(pid)!.part(EE)!;
    expect(saved.site?.pen?.pid).toBe(991);
    expect(restingPen(saved, "tame", again.world.tick)).toBe(true);
    expect(saved.queue.some(a => a.auto === "flee")).toBe(false);
  } finally { again.host.shutdown(); }
});

test("only the same crowded pen backs off after another failed trip", () => {
  const { h, st } = encounter("raptor");
  try {
    const at = st.site!.pen!.w, now = h.world.tick, halfHour = 30 * 60 * TICK_RATE;
    expect(crowdedPen(st, "trap", now, at)).toBe(false);
    expect(crowdedPen(st, "tame", now, { x: at.x, z: at.z + 150 })).toBe(false);
    expect(crowdedPen(st, "tame", now, at)).toBe(true);
    expect(st.site!.pen!.restUntil).toBe(now + halfHour);
    expect(crowdedPen(st, "tame", now + halfHour, at)).toBe(true);
    expect(st.site!.pen!.restUntil).toBe(now + halfHour * 3);
    expect(restingPen(st, "works", now + halfHour)).toBe(false);
  } finally { h.host.shutdown(); }
});
