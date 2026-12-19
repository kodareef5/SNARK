import { expect, test } from "bun:test";
import { EVENT_HIT } from "../../shared/net/protocol.ts";
import { Body, BTN_PRIMARY, BTN_RELOAD, BTN_SECONDARY, MODE_SWIM, MODE_WALK } from "../../shared/sim/character.ts";
import { ACT_NONE, ACT_RELOAD, ACT_SWING, actionOut, stepAction } from "../../shared/sim/weapon.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry(), item = reg.index.get("core:tek_chainsaw")!;
const saw = reg.weapon[item]!;

function hand() {
  const b = new Body();
  b.held = item;
  b.rounds = 1;
  b.mode = MODE_WALK;
  let previous = 0;
  function step(buttons: number, times = 1) {
    for (let i = 0; i < times; i++) {
      stepAction(b, buttons, buttons & ~previous, saw);
      previous = buttons;
    }
    return b.act;
  }
  return { b, step };
}

test("the saw starts, idles and cuts on a hold without firing a gun", () => {
  const { step } = hand();
  expect(step(BTN_RELOAD)).toBe(ACT_RELOAD);
  expect(step(BTN_RELOAD)).toBe(ACT_RELOAD);
  expect(step(0)).toBe(ACT_RELOAD);
  expect(step(BTN_RELOAD)).toBe(ACT_NONE);
  expect(step(BTN_PRIMARY)).toBe(ACT_SWING);
  step(BTN_PRIMARY, saw.strikeTick);
  expect(actionOut.strike).toBe(true);
  expect(step(BTN_PRIMARY, saw.swingTicks)).toBe(ACT_SWING);
  expect(actionOut.strike).toBe(true);
  expect(step(0, saw.swingTicks)).toBe(ACT_RELOAD);
  expect(actionOut.reloaded || actionOut.fire).toBe(false);
});

test("the motor stops under water and requires fuel to restart", () => {
  const { step, b } = hand();
  expect(step(BTN_RELOAD)).toBe(ACT_RELOAD);
  b.mode = MODE_SWIM;
  expect(step(BTN_PRIMARY)).toBe(ACT_NONE);
  b.mode = MODE_WALK;
  b.rounds = 0;
  expect(step(BTN_RELOAD)).toBe(ACT_NONE);
  expect(step(BTN_PRIMARY)).toBe(ACT_NONE);
});

test("only blade contact spends a charge and hits a nearby target", () => {
  const h = new Harness({}, 1, 30, { dev: true, map: writeMap(flatMap(4)), wild: false, log: () => {} });
  try {
    const s = h.join("ada");
    h.run(500);
    h.say(s, "enablecheats");
    h.say(s, "tp 128 128");
    const { items, records } = h.host;
    const rec = records.byPid.get(h.client(s)!.pid)!;
    items.mint(rec, item, 1);
    h.run(250);
    const slot = takeInHand(h, s, item), inv = items.inv(rec);
    const pilot = h.pilots[0]!;
    pilot.yaw = pilot.pitch = 0;
    h.host.spawnCreature("core:dummy", 128, 129.65, 1);
    h.run(600);
    const press = (button: number, ms: number) => {
      pilot.buttons = button;
      h.run(ms);
      pilot.buttons = 0;
      h.run(350);
    };
    press(BTN_PRIMARY, 100);
    expect(s.dry).toBe(1);
    const element = reg.index.get("core:element")!;
    items.mint(rec, element, 1);
    h.run(250);
    press(BTN_RELOAD, 100);
    expect(s.own.act).toBe(ACT_RELOAD);
    press(BTN_SECONDARY, 650);
    expect(s.own.act).toBe(ACT_RELOAD);
    expect(s.events.some(e => e.kind === EVENT_HIT)).toBe(false);
    expect(inv.total(element)).toBe(1);
    const durability = inv.dur[slot]!;
    press(BTN_PRIMARY, 100);
    expect(s.events.filter(e => e.kind === EVENT_HIT)).toHaveLength(1);
    expect(inv.loaded[slot]).toBe(99);
    expect(inv.dur[slot]).toBe(durability - 1);
    expect(s.own.act).toBe(ACT_RELOAD);
  } finally { h.host.shutdown(); }
});
