// The flight suit on the page (planning/workstreams/suit-flight.md): what its own player sees, presses and is shown, through
// the client's App and a real server.

import { expect, test } from "bun:test";
import { App } from "../../client/core/app.ts";
import { KEY_JET_FUEL } from "../../client/core/hud/jet.ts";
import { KEY_TOUCH_BUTTON, KEY_ZONE_MOVE, T_JUMP, TouchPlay, type TouchTarget } from "../../client/core/touch.ts";
import { JET_BOOST, STANCE_STAND } from "../../shared/sim/character.ts";
import { SUIT_DEFAULT } from "../../shared/sim/suit-params.ts";
import { Harness } from "../fixtures/net.ts";
import { corePack } from "../fixtures/pack.ts";

function page() {
  const h = new Harness({}, 1, 60, { dev: true });
  const session = h.join("pilot", { latencyMs: 40 }, { manual: true });
  const app = new App(session, h.reg, corePack());
  const run = (ms: number) => h.run(ms, (now) => app.frame(now, 1280, 720));
  const hold = (code: string, down: boolean) => app.key(code, down);
  run(600);
  session.text("enablecheats");
  run(200);
  session.text("armor meridian");
  run(200);
  session.text("tp 245 255");
  run(500);
  app.controls.yaw = 0;
  app.controls.pitch = 0;
  return { h, app, session, run, hold, ents: h.world.ents, e: h.ent(session) };
}

/** Climbs, levels and lets Space go so Shift alone boosts to its speed. */
function boost(p: ReturnType<typeof page>): void {
  p.hold("Space", true);
  p.run(1000);
  p.hold("ShiftLeft", true);
  p.run(300);
  p.hold("Space", false);
  p.run(1300);
}

test("a boost stands the view back and widens it, and both ease out after", () => {
  const p = page();
  p.app.view.thirdPerson = true;
  p.run(200);
  const fov = p.app.cam.fovY;
  boost(p);
  expect(p.session.own.jetThrust).toBe(JET_BOOST);
  expect(p.app.view.boosting).toBeGreaterThan(0.95);
  expect(p.app.view.boostBack).toBe(SUIT_DEFAULT.viewBack);
  expect(p.app.cam.fovY - fov).toBeCloseTo((SUIT_DEFAULT.viewWiden * Math.PI) / 180, 2);
  // Its hot trail is drawn from the back and the boots.
  expect(p.app.scene!.characters.rideCards()!.thrusterPlumes.count).toBeGreaterThan(0);
  p.hold("ShiftLeft", false);
  p.run(200);
  expect(p.app.view.boosting).toBeGreaterThan(0.2);
  expect(p.app.scene!.characters.rideCards()!.thrusterPlumes.count).toBe(0);
  p.run(1200);
  expect(p.app.view.boosting).toBeLessThan(0.05);
});

test("the gauge says Gliding, and shows a punch's charge as it winds", () => {
  const p = page();
  const status = () => p.app.ui.frame.find(KEY_JET_FUEL + 3)?.text ?? "";
  boost(p);
  expect(status()).toBe("Boost");
  p.hold("ShiftLeft", false);
  p.run(300);
  expect(status()).toContain("Gliding");
  p.hold("Space", true);
  p.hold("KeyG", true);
  p.run(250);
  expect(status()).toMatch(/^Punch charge \d+%$/);
  const bar = p.app.ui.frame.find(KEY_JET_FUEL + 2)!.value;
  expect(bar).toBeGreaterThan(0.2);
  expect(bar).toBeLessThan(1);
  p.run(400);
  expect(status()).toBe("Punch charged · let go");
});

test("The suit shows manual controls only while the player has control", () => {
  const p = page();
  const status = () => p.app.ui.frame.find(KEY_JET_FUEL + 3)?.text;
  expect(status()).toContain("Space");
  p.session.text("ee walk 245 285");
  p.run(400);
  expect(status()).toBe("Ready");
  expect(p.app.ui.frame.find(KEY_JET_FUEL + 1)?.text).toContain("Jet fuel");
  p.hold("KeyW", true);
  p.run(400);
  expect(status()).toContain("Space");
});

test("C and X pressed in the air in the suit leave the body standing after it lands", () => {
  const p = page();
  p.hold("Space", true);
  p.run(700);
  p.hold("Space", false);
  for (const code of ["KeyC", "KeyX", "KeyC"]) { p.hold(code, true); p.run(60); p.hold(code, false); p.run(60); }
  p.run(4000);
  expect(p.session.own.grounded).toBe(true);
  expect(p.session.own.stance).toBe(STANCE_STAND);
  // The next Space is a jump, not a stand.
  p.hold("Space", true);
  p.run(300);
  expect(p.session.own.grounded).toBe(false);
});

test("a small correction at boost speed is eased in, not snapped", () => {
  const p = page();
  boost(p);
  const corrections = p.session.stats.corrections;
  // The server moves the body 4 m aside: more than the 3 m hidden at a walk, under a fifth of a second at 22 m/s.
  p.ents.x[p.e] = p.ents.x[p.e]! + 4;
  let hidden = 0;
  p.h.run(700, (now) => {
    p.app.frame(now, 1280, 720);
    hidden = Math.max(hidden, Math.hypot(p.session.smoothX, p.session.smoothY, p.session.smoothZ));
  });
  expect(p.session.stats.corrections).toBeGreaterThan(corrections);
  expect(hidden).toBeGreaterThan(3);
});

test("the stick's rim aloft in the suit sends Shift only while Jump is held", () => {
  const keys: string[] = [];
  const target: TouchTarget = { key: (code, down) => { keys.push(`${code}:${down}`); }, mouse: () => {}, move: () => {}, look: () => {} };
  const t = new TouchPlay();
  t.aloft = true;
  t.pointer(0, KEY_ZONE_MOVE, t.stickX, t.stickY, 1, 0, target, 1);
  t.pointer(2, KEY_ZONE_MOVE, t.stickX, t.stickY - 100, 1, 10, target, 1);
  expect(keys).toEqual([]);
  t.pointer(0, KEY_TOUCH_BUTTON + T_JUMP, 300, 300, 2, 20, target, 1);
  expect(keys).toEqual(["Space:true", "ShiftLeft:true"]);
  t.pointer(1, KEY_TOUCH_BUTTON + T_JUMP, 300, 300, 2, 30, target, 1);
  expect(keys.slice(2)).toEqual(["Space:false", "ShiftLeft:false"]);
  // On the ground the rim sprints, as it always has.
  t.aloft = false;
  t.frame(40, ~0, target);
  expect(keys.at(-1)).toBe("ShiftLeft:true");
});
