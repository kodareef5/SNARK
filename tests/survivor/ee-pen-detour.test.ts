import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { crowdedPen, restingPen } from "../../server/ee/mind/pen-detour.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { ground, suitedCamp } from "../fixtures/led-suit.ts";
import { camp, restart, survivor } from "../kit/kit.ts";

// Use the real movement, interrupts and wild AI. Give the queued job a simple destination
// just behind the pen so we can tell whether he actually goes back to that job.
function encounter(kind: "raptor" | "rex", suited = true, company = false, offset = 12, save = false) {
  const { h, ada, me, at } = (suited ? suitedCamp : camp)({ save, place: ground([], 128), host: { startingCreatures: 0 } });
  const { x, z } = at, c = h.client(ada)!, st = me.own(EE);
  if (company) survivor(h, "guest", { at: { x: x + 60, z } });
  h.say(ada, `ee go ${x} ${z + 13}`);
  const job = st.queue[0]!;
  st.active = true;
  job.auto = "tame";
  st.site = { x: x + 100, z: z + 100, boxes: [], tier: "wood", pen: {
    pid: 991, species: "core:trike", tame: true,
    w: { key: "pen", x, z: z + 9, ox: 0, oy: 0, oz: 0, yaw: 0, fit: 0, fr: 20 },
  } };
  const wild = h.host.spawnCreature("core:" + kind, x, z + offset, 1, "wild");
  expect(wild).toBeGreaterThanOrEqual(0);
  const { ents } = h.world;
  const distance = (e: number) => Math.hypot(ents.x[e]! - x, ents.z[e]! - z - 9);
  return { h, st, job, wild, distance, e: c.ent, ents, pid: c.pid };
}

for (const [kind, offset] of [["raptor", 12], ["rex", 12], ["raptor", 28], ["rex", 28]] as const)
test(`draw a wild ${kind} from ${offset} m, fly clear and return to the same errand`, () => {
  const { h, st, job, wild, e, ents, distance } = encounter(kind, true, false, offset);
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
        if (distance(e) < 7) {
          expect(distance(wild)).toBeGreaterThan(50);
          back = true;
          break;
        }
      }
    }
    if (offset > 18) expect(approached).toBe(true);
    expect({ followed, flew, back }).toEqual({ followed: true, flew: true, back: true });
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
