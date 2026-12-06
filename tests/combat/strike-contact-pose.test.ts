import { expect, test } from "bun:test";
import { caughtStrikeTick, hasContact, strikeBounce, strikeLunge, type StrikeContact } from "../../client/core/render/strike-contact.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { ACT_SWING, HOLD_TOOL, SWING_TICKS } from "../../shared/sim/weapon.ts";

test("wood bites, stone glances, flesh catches and a plant lets the tool through", () => {
  const start = 254, st = new AnimState();
  st.setAction(ACT_SWING, HOLD_TOOL, start);
  for (const [material, hold, release] of [["wood", 2, 2], ["stone", .75, 1.25], ["flesh", 1, 2], ["plant", 0, 0]] as const) {
    const hit: StrikeContact = { strikeAt: start + 5, strikeDistance: 1, strikeMaterial: material };
    let last = start;
    for (let tick = start; tick <= start + SWING_TICKS; tick += .25) {
      const at = hasContact(st, tick, hit) ? caughtStrikeTick(tick, hit) : tick;
      expect(at).toBeGreaterThanOrEqual(last);
      expect(at).toBeLessThanOrEqual(tick);
      if (tick >= hit.strikeAt && tick <= hit.strikeAt + hold) expect(at).toBe(hit.strikeAt);
      if (tick >= hit.strikeAt + hold + release) expect(at).toBe(tick);
      last = at;
    }
    const bounce = strikeBounce(hit.strikeAt + 1.75, hit) * 180 / Math.PI;
    expect(bounce).toBeCloseTo(material === "stone" ? 7 : 0);
  }
});

test("a refused contact or one from an earlier swing leaves the arms free", () => {
  const st = new AnimState();
  st.setAction(ACT_SWING, HOLD_TOOL, 273);
  for (const strikeAt of [263, 282, 278 - 256]) {
    expect(hasContact(st, 283, { strikeAt, strikeMaterial: "wood", strikeDistance: 1 })).toBe(false);
  }
  expect(hasContact(st, 278, { strikeAt: 278, strikeMaterial: null, strikeDistance: 1 })).toBe(false);
});

test("the eye lunges five centimetres at contact and returns by recovery", () => {
  const st = new AnimState();
  st.setAction(ACT_SWING, HOLD_TOOL, 254);
  expect(strikeLunge(st, 256)).toBe(0);
  expect(strikeLunge(st, 259)).toBeCloseTo(.05);
  expect(strikeLunge(st, 262.2)).toBeCloseTo(0);
});
