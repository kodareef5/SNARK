import { expect, test } from "bun:test";
import { TICK_DT } from "../../shared/coords.ts";
import { BTN_SPRINT, Body, JET_CAPACITY, JET_GREAVES, LADEN_PACE, MF_LADEN, MF_NO_JUMP, MF_NO_SPRINT, MF_ROOTED, stepBody } from "../../shared/sim/character.ts";
import { SUIT_STEP_DEFAULT } from "../../shared/sim/suit-params.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { HudModel, updateHud } from "../../client/core/hud.ts";
import { KEY_OVERWEIGHT } from "../../client/core/hud/vitals.ts";
import { buildHud, KEY_VITAL } from "../../client/core/ui/hud.ts";
import { kilograms } from "../../client/core/ui/item-words.ts";
import { UiFrame } from "../../client/core/ui/nodes.ts";
import { Harness } from "../fixtures/net.ts";
import { flatWorld } from "../fixtures/world.ts";

/** The weight's touch area among the vitals: the seventh, after health, stamina, food, water, oxygen and torpor. */
const WEIGHT_HIT = KEY_VITAL + 6 * 2 + 1;

test("laden in greaves, Sprint walks at the laden pace on the reserve; spent, it stands until it rests", () => {
  const w = flatWorld();
  const p = w.reg.move[w.kind("core:survivor")]!, suit = p.suit ?? SUIT_STEP_DEFAULT;
  const b = new Body();
  [b.x, b.z, b.y, b.grounded] = [64, 20, w.hf.heightAt(64, 20), true];
  b.mflags = MF_LADEN | MF_NO_SPRINT | MF_NO_JUMP;
  b.jetGear = JET_GREAVES;
  const go = (ticks: number, moveZ: number, buttons: number): void => {
    for (let i = 0; i < ticks; i++) stepBody(w, b, 0, moveZ, 0, 0, buttons, p, TICK_DT);
  };
  go(30, 127, 0);
  expect([b.z, b.jetSpent]).toEqual([20, 0]);
  go(60, 127, BTN_SPRINT);
  expect(b.vz).toBeCloseTo(p.walkSpeed * (b.speedQ / 1000) * LADEN_PACE, 3);
  expect(b.jetSpent).toBe(60 * suit.haulCost);
  // Spent, pushing on neither moves it nor refills the reserve.
  b.jetSpent = JET_CAPACITY;
  go(60, 127, BTN_SPRINT);
  expect([b.vz, b.jetSpent]).toEqual([0, JET_CAPACITY]);
  go(1, 0, 0);
  expect(b.jetSpent).toBe(JET_CAPACITY - suit.rechargePart);
});

test("greaves carry half as much again and walk an overload; worn out, the survivor is rooted", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  const s = h.join("hauler", { latencyMs: 50 });
  h.run(500);
  h.say(s, "enablecheats");
  h.say(s, "armor meridian");
  h.say(s, "tp 245 255");
  h.run(400);
  const e = h.ent(s), ents = h.world.ents, reg = h.world.reg, input = h.pilots[0]!;
  const rec = h.host.records.byPid.get(ents.pid[e]!)!, inv = h.host.items.inv(rec);
  const hud = new HudModel(), frame = new UiFrame(), remote = new RemoteSample();
  const draw = (): void => {
    updateHud(hud, s, remote, 60);
    frame.begin(16 / 9);
    buildHud(frame, hud);
  };
  const most = rec.carryWeight![1];
  draw();
  expect(frame.find(WEIGHT_HIT)!.label).toBe(`Weight ${kilograms(s.carryWeight![0])} of ${kilograms(most)} kg`);
  expect(frame.find(KEY_OVERWEIGHT)).toBeNull();

  h.say(s, `give stone ${Math.ceil(most / reg.weight[reg.index.get("core:stone")!]!) + 10}`);
  h.run(300);
  expect([ents.mflags[e]! & (MF_LADEN | MF_ROOTED), s.own.mflags & (MF_LADEN | MF_ROOTED)]).toEqual([MF_LADEN, MF_LADEN]);
  draw();
  expect(frame.find(KEY_OVERWEIGHT)!.text).toBe("Overweight: hold Shift to walk on suit power");
  const z = s.own.z;
  input.moveZ = 1;
  h.run(1000);
  expect(s.own.z).toBeCloseTo(z, 3);
  input.buttons = BTN_SPRINT;
  h.run(1500);
  const walk = reg.move[rec.kind]!.walkSpeed * (s.own.speedQ / 1000);
  expect(Math.hypot(s.own.vx, s.own.vz)).toBeCloseTo(walk * LADEN_PACE, 2);
  expect(ents.jetSpent[e]).toBeGreaterThan(0);
  input.buttons = 0;
  input.moveZ = 0;

  // Worn out, the greaves neither carry the extra half nor walk it.
  h.host.items.wear(rec, inv.armor + 3, 999);
  h.run(300);
  expect(rec.carryWeight![1] * 1.5).toBeCloseTo(most, 3);
  expect(ents.mflags[e]! & (MF_LADEN | MF_ROOTED)).toBe(MF_ROOTED);
  draw();
  expect(frame.find(KEY_OVERWEIGHT)!.text).toBe("Overweight: drop something to move");
});
