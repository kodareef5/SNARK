import { expect, test } from "bun:test";
import { SOFT_LANDING } from "../../shared/flight/suit.ts";
import { JET_CAPACITY } from "../../shared/sim/character.ts";
import { SUIT_STEP_DEFAULT as SUIT } from "../../shared/sim/suit-params.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { play } from "../fixtures/agent.ts";
import { flatGround } from "../fixtures/arena.ts";

/** Metres from the goal a trip may end at, as go_to is asked. */
const WITHIN = 3;

/**
 * A survivor in the whole suit sent 50 m over level ground by go_to with `args`, watched every frame. `hover` is the ticks
 * of hovering its reserve starts with (full if left out); `wall` builds one 3 m high across the way, half way there.
 * Every trip must end landed softly on the ground within reach of the goal, unhurt. Returns the metres up at its
 * highest, the reserve units spent, the frames off the ground, the frames stood still short of the goal, and the metres
 * it had come when it first left the ground (NaN if it never did).
 */
async function trip(args: Record<string, unknown>, o: { hover?: number; wall?: boolean } = {}) {
  const p = play();
  const g = flatGround(p.h, 30, 65);
  const x = g.x + 15, z = g.z + 55;
  await p.typed("enablecheats");
  await p.typed(`tp ${x} ${g.z + 5}`);
  await p.typed("armor meridian");
  if (o.wall) for (let dx = -6; dx <= 6; dx += 3) p.h.world.structs.add(p.id("wall"), x + dx, g.y + 1.5, g.z + 30, 0, 0, 10000);
  p.run(300);
  expect(p.agent.canPilotSuit()).toBe(true);
  if (o.hover !== undefined) {
    p.h.world.ents.jetSpent[p.h.ent(p.s)] = JET_CAPACITY - o.hover * SUIT.hoverCost;
    p.run(50);
  }
  const health = p.s.vitals.at(V_HEALTH, p.s.serverTick);
  const far = (): number => Math.hypot(p.s.own.x - x, p.s.own.z - z);
  const from = far();
  const going = p.call("go_to", { x, z, suit: true, within: WITHIN, wait_s: 50, ...args });
  let top = 0, spent = 0, aloft = 0, stood = 0, ran = NaN, hung = 0;
  // The fastest it was falling in its last frame off the ground, of every time it came down.
  let touch = 0, falling = 0, reserve = p.s.own.jetSpent;
  for (let i = 0; i < 3000 && p.agent.controller.busy; i++) {
    p.run(1);
    const b = p.s.own;
    top = Math.max(top, b.y - g.y);
    spent += Math.max(0, b.jetSpent - reserve);
    reserve = b.jetSpent;
    if (b.grounded) {
      touch = Math.max(touch, falling);
      falling = 0;
      if (Math.hypot(b.vx, b.vz) < 0.5 && far() > WITHIN) stood++;
    } else {
      aloft++;
      falling = -b.vy;
      if (Math.hypot(b.vx, b.vy, b.vz) < 0.5 && far() <= WITHIN) hung++;
      if (ran !== ran) ran = from - far();
    }
  }
  expect(await going).toMatchObject({ state: "done", landed: true });
  p.run(500);
  expect([p.s.own.grounded, far() < WITHIN + 0.5]).toEqual([true, true]);
  expect(touch).toBeLessThan(SOFT_LANDING);
  // Over the goal it sets down: under half a second hanging still in the air there.
  expect(hung).toBeLessThan(30);
  expect(p.s.vitals.at(V_HEALTH, p.s.serverTick)).toBeGreaterThanOrEqual(health);
  return { top, spent, aloft, stood, ran };
}

test("suit travel is refused without the chestpiece", async () => {
  const p = play();
  const g = flatGround(p.h, 30, 65);
  expect(await p.call("go_to", { x: g.x + 15, z: g.z + 55, suit: true })).toMatchObject({ state: "refused" });
});

test("over open ground the suit's pilot runs: as fast as a hover, no reserve spent", async () => {
  // The greaves' stride is as fast as a hover and spends nothing, so left to choose the pilot keeps to the ground here.
  const t = await trip({});
  expect([t.aloft, t.spent]).toEqual([0, 0]);
  expect(t.top).toBeLessThan(0.1);
});

test("told to fly, the suit takes off at once, flies across and lands at the goal", async () => {
  const t = await trip({ fly: true });
  expect(t.ran).toBeLessThan(2);
  expect(t.top).toBeGreaterThan(3);
  // No hop: two seconds of hovering at the least.
  expect(t.spent).toBeGreaterThan(60 * SUIT.hoverCost);
});

test("told to fly on too low a reserve, the suit runs on as it fills, then takes off", async () => {
  const t = await trip({ fly: true }, { hover: 30 });
  expect(t.ran).toBeGreaterThan(10);
  expect(t.stood).toBeLessThan(10);
  expect(t.top).toBeGreaterThan(1.5);
});

test("a wall across the way makes the suit's pilot fly without being asked", async () => {
  const t = await trip({}, { wall: true });
  expect(t.ran).toBeGreaterThan(5);
  expect(t.top).toBeGreaterThan(1.5);
  expect(t.spent).toBeGreaterThan(0);
});
