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
async function trip(args: Record<string, unknown>, o: { hover?: number; wall?: boolean; roof?: number; covered?: boolean } = {}) {
  const p = play();
  const g = flatGround(p.h, 30, 65);
  const x = g.x + 15, z = g.z + 55;
  await p.typed("enablecheats");
  await p.typed(`tp ${x} ${g.z + 5}`);
  await p.typed("armor meridian");
  if (o.wall) for (let dx = -6; dx <= 6; dx += 3) p.h.world.structs.add(p.id("wall"), x + dx, g.y + 1.5, g.z + 30, 0, 0, 10000);
  if (o.roof) roof(p, x, g.y, z, o.roof);
  // A shelter over the start, 3 m up, walled behind and at the sides and open toward the goal.
  if (o.covered) {
    const w = p.h.world, slab = w.reg.index.get("core:ceiling_stone")!, wall = w.reg.index.get("core:wall_stone")!, sz = g.z + 5;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) w.structs.add(slab, x + 3 * i, g.y + 3 - w.reg.halfY[slab]!, sz + 3 * j, 0, 0, 10000);
      w.structs.add(wall, x + 3 * i, g.y + 1.5, sz - 4.5, 0, 0, 10000);
      for (const side of [-1, 1]) w.structs.add(wall, x + side * 4.5, g.y + 1.5, sz + 3 * i, 16384, 0, 10000);
    }
  }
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
  let top = 0, spent = 0, aloft = 0, stood = 0, ran = NaN, hung = 0, trained = 0, afoot = 0;
  // The fastest it was falling in its last frame off the ground, of every time it came down.
  let touch = 0, falling = 0, reserve = p.s.own.jetSpent;
  for (let i = 0; i < 3000 && p.agent.controller.busy; i++) {
    p.run(1);
    const pilot = p.agent.controller.progress().pilot;
    if (pilot === "trained") trained++;
    else if (pilot === "on foot") afoot++;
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
  expect(p.s.own.y - g.y).toBeCloseTo(o.roof ?? 0, 0);
  expect(touch).toBeLessThan(SOFT_LANDING);
  // Over the goal it sets down: under half a second hanging still in the air there.
  expect(hung).toBeLessThan(30);
  expect(p.s.vitals.at(V_HEALTH, p.s.serverTick)).toBeGreaterThanOrEqual(health);
  return { top, spent, aloft, stood, ran, trained, afoot };
}

/** A stone roof `height` m up over (x, z), 9 m square on its walls. */
function roof(p: ReturnType<typeof play>, x: number, y: number, z: number, height: number): void {
  const w = p.h.world, slab = w.reg.index.get("core:ceiling_stone")!, wall = w.reg.index.get("core:wall_stone")!;
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) w.structs.add(slab, x + 3 * i, y + height - w.reg.halfY[slab]!, z + 3 * j, 0, 0, 10000);
    for (const side of [-1, 1]) for (let h = 1.5; h < height; h += 3) {
      w.structs.add(wall, x + 3 * i, y + h, z + side * 4.5, 0, 0, 10000);
      w.structs.add(wall, x + side * 4.5, y + h, z + 3 * i, 16384, 0, 10000);
    }
  }
}

test("suit travel is refused without the chestpiece", async () => {
  const p = play();
  const g = flatGround(p.h, 30, 65);
  expect(await p.call("go_to", { x: g.x + 15, z: g.z + 55, suit: true })).toMatchObject({ state: "refused" });
});

test("told it may run, the hand pilot runs over open ground: as fast as a hover, no reserve spent", async () => {
  // The greaves' stride is as fast as a hover and spends nothing, so left to choose the pilot keeps to the ground here.
  const t = await trip({ fly: false });
  expect([t.aloft, t.spent, t.trained]).toEqual([0, 0, 0]);
  expect(t.top).toBeLessThan(0.1);
});

test("the trained flyer takes the suit off at once, flies across and lands at the goal", async () => {
  const t = await trip({});
  expect(t.trained).toBeGreaterThan(30);
  expect(t.ran).toBeLessThan(2);
  expect(t.top).toBeGreaterThan(3);
  // No hop: two seconds of hovering at the least.
  expect(t.spent).toBeGreaterThan(60 * SUIT.hoverCost);
});

test("on too low a reserve, the trained flyer goes on as the suit fills, then takes off", async () => {
  const t = await trip({}, { hover: 30 });
  expect(t.trained).toBeGreaterThan(30);
  expect(t.ran).toBeGreaterThan(10);
  expect(t.stood).toBeLessThan(10);
  expect(t.top).toBeGreaterThan(1.5);
});

test("told it may run, a wall across the way still makes the hand pilot fly", async () => {
  const t = await trip({ fly: false }, { wall: true });
  expect(t.ran).toBeGreaterThan(5);
  expect(t.top).toBeGreaterThan(1.5);
  expect(t.spent).toBeGreaterThan(0);
});

test("sent to a place with no height, the trained flyer lands the suit on the roof there", async () => {
  const t = await trip({}, { roof: 4.5 });
  expect(t.trained).toBeGreaterThan(30);
  expect(t.top).toBeGreaterThan(4.5);
});

test("a new destination in the air carries the same flight on, never touching down between", async () => {
  const p = play();
  const g = flatGround(p.h, 30, 65);
  await p.typed("enablecheats");
  await p.typed(`tp ${g.x + 15} ${g.z + 5}`);
  await p.typed("armor meridian");
  p.run(300);
  // Each go_to answers at once, still running; the second replaces the first in the air.
  expect(await p.call("go_to", { x: g.x + 15, z: g.z + 60, suit: true, within: WITHIN, wait_s: 0 })).toMatchObject({ state: "running", pilot: "trained" });
  for (let i = 0; i < 600 && (p.s.own.grounded || p.s.own.y - g.y < 3); i++) p.run(1);
  expect(p.s.own.grounded).toBe(false);
  const x = g.x + 25, z = g.z + 40;
  expect(await p.call("go_to", { x, z, suit: true, within: WITHIN, wait_s: 0 })).toMatchObject({ state: "running", pilot: "trained" });
  let touched = false, trained = 0;
  for (let i = 0; i < 3000 && p.agent.controller.busy && Math.hypot(p.s.own.x - x, p.s.own.z - z) > 8; i++) {
    p.run(1);
    touched ||= p.s.own.grounded;
    if (p.agent.controller.progress().pilot === "trained") trained++;
  }
  expect([touched, trained > 30]).toEqual([false, true]);
  for (let i = 0; i < 900 && p.agent.controller.busy; i++) p.run(1);
  expect([p.s.own.grounded, Math.hypot(p.s.own.x - x, p.s.own.z - z) < WITHIN + 0.5]).toEqual([true, true]);
});

test("set off under a roof, the suit walks out to open sky first, then the trained flyer flies it", async () => {
  const t = await trip({}, { covered: true });
  expect(t.afoot).toBeGreaterThan(10);
  // It left the ground only once out from under the 9 m shelter.
  expect(t.ran).toBeGreaterThan(4.5);
  expect(t.trained).toBeGreaterThan(30);
});
