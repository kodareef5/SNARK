// The suit in a fight (shared/flight/suit-fight.ts, suit.ts): a punch at a body chased wound only where it will land and
// let go as it would, the view aimed no faster than a fighter's, a dash only down a clear line already faced, and a look
// that would leave a fighter short of coming down priced. No host: a flat world and the game's step.
import { expect, test } from "bun:test";
import { TICK_DT, TICK_RATE } from "../../shared/coords.ts";
import { BodyKeys } from "../../shared/flight/body.ts";
import { Ref } from "../../shared/flight/craft.ts";
import { GATE_CATCH, GATE_FLEE, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { FIST, SUIT_MANOEUVRES, SuitCraft, SuitState } from "../../shared/flight/suit.ts";
import { FIST_TURN, lands, stranded, willLand } from "../../shared/flight/suit-fight.ts";
import { BTN_JUMP, BTN_MELEE, BTN_SPRINT, Body, JET_CAPACITY, JET_FIST, JET_FULL_SUIT, stepBody } from "../../shared/sim/character.ts";
import { flatWorld } from "../fixtures/world.ts";

const w = flatWorld(4), p = w.reg.move[w.kind("core:civilian")]!;

/** A suited body hovering `y` metres up at (128, 128), facing +z, full reserve, with a body chased at `ahead` metres. */
function fighter(y: number, ahead: number, craft: SuitCraft): SuitState {
  const s = new SuitState(), b = new Body();
  b.x = b.z = 128;
  b.y = y;
  b.jetGear = JET_FULL_SUIT;
  s.body.copy(b);
  for (let t = 0; t < 10; t++) stepBody(w, s.body, 0, 0, 0, 0, BTN_JUMP | BTN_SPRINT, p, TICK_DT);
  s.buttons = BTN_JUMP | BTN_SPRINT;
  const m = s.mark;
  m.kind = GATE_CATCH;
  m.x = 128;
  m.y = y + p.height * 0.5;
  m.z = 128 + ahead;
  m.vx = m.vy = m.vz = 0;
  craft.open(SUIT_MANOEUVRES[FIST]!, s, w);
  return s;
}

/** Flies `s` by the reflex holding still for `ticks`; the ticks melee is held before the lunge left, and the tick it left (-1 for none). */
function hold(craft: SuitCraft, s: SuitState, ticks: number): { held: number; left: number } {
  const keys = new BodyKeys(), ref = new Ref();
  let held = 0, left = -1;
  for (let t = 0; t < ticks; t++) {
    ref.clear();
    craft.reflex(s, ref, { turn: 0 }, keys);
    if ((keys.buttons & BTN_MELEE) !== 0 && left < 0) held++;
    craft.step(w, s, keys);
    if (left < 0 && s.body.jetThrust === JET_FIST) left = t;
  }
  return { held, left };
}

test("a punch at a body chased is wound within a wind's reach of it and let go as it would land", () => {
  const craft = new SuitCraft(p);
  craft.reach = 2.2;
  const near = fighter(20, 4.5, craft);
  expect(near.fistReady).toBe(true);
  expect(willLand(near.body, p.eyeHeight, near.mark, craft.env, craft.reach)).toBe(true);
  const thrown = hold(craft, near, 30);
  expect(thrown.left).toBeGreaterThanOrEqual(0);
  expect(thrown.held).toBeLessThan(craft.env.charge + 2);
  const far = fighter(20, 25, craft);
  expect(willLand(far.body, p.eyeHeight, far.mark, craft.env, craft.reach)).toBe(false);
  expect(hold(craft, far, 30)).toEqual({ held: 0, left: -1 });
});

test("a lunge that would pass its mark, or end in the ground under it, is not counted to land", () => {
  const craft = new SuitCraft(p), s = fighter(20, 0.5, craft);
  expect(lands(s.body, p.eyeHeight, s.mark, craft.env, craft.env.charge, 2.2)).toBe(false);
  const low = fighter(3, 4, craft);
  low.mark.y = p.height * 0.5;
  low.mark.floor = 0;
  low.body.y = 6;
  expect(lands(low.body, p.eyeHeight, low.mark, craft.env, craft.env.charge, 2.2)).toBe(false);
});

test("aiming a punch, the view turns no faster than a fighter's eye", () => {
  const craft = new SuitCraft(p);
  const s = fighter(20, -4, craft), keys = new BodyKeys(), ref = new Ref();
  const most = Math.round((FIST_TURN / 360) * 65536 * TICK_DT);
  let turned = 0;
  for (let t = 0; t < 10; t++) {
    ref.clear();
    const yaw = s.body.yaw;
    craft.reflex(s, ref, { turn: 0 }, keys);
    turned = Math.max(turned, Math.abs(((keys.yaw - yaw + 32768) & 0xffff) - 32768));
    craft.step(w, s, keys);
  }
  expect(turned).toBeGreaterThan(0);
  expect(turned).toBeLessThanOrEqual(most);
});

test("a dash is opened only down a clear line the view already faces, never at a stop or in a flight", () => {
  const craft = new SuitCraft(p), s = fighter(20, 40, craft), fist = SUIT_MANOEUVRES[FIST]!;
  s.mark.kind = GATE_PASS;
  expect(craft.open(fist, s, w)).toBe(true);
  for (const kind of [GATE_STOP, GATE_FLEE]) {
    s.mark.kind = kind;
    expect(craft.open(fist, s, w)).toBe(false);
  }
  s.mark.kind = GATE_PASS;
  s.mark.x = 168;
  s.mark.z = 128;
  expect(craft.open(fist, s, w)).toBe(false);
});

test("a fight's look that leaves a body short of coming down is priced, and one that keeps enough is not", () => {
  const craft = new SuitCraft(p), from = fighter(30, 10, craft), to = new SuitState();
  from.floor = 0;
  craft.copy(to, from);
  expect(stranded(from, to, craft.env)).toBe(0);
  to.body.jetSpent = JET_CAPACITY - craft.env.hoverCost * TICK_RATE * 0.2;
  expect(stranded(from, to, craft.env)).toBeGreaterThan(1);
});
