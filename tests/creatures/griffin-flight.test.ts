// The griffin in the air (planning/workstreams/griffin.md, "Flight and combat"): ARK's speeds and stamina, a take-off that
// leaves the ground inside its clip, a glide, a banked turn, a hover, a landing that plants on its touchdown tick, and
// the stoop. The rules are shared/sim/soar-late.ts, on the server and in the rider's client alike. Its longer flights,
// and the wild one's, are in griffin-flight.slow.test.ts.

import { expect } from "bun:test";
import "../../client/core/hud/soar.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { SOAR_CODE } from "../../client/core/soar-load.ts";
import { MOUNT_VIEW } from "../../client/core/view/place.ts";
import { SOAR_VIEW } from "../../client/core/view/soar-view.ts";
import { GRIFFIN_FLY, GRIFFIN_FLY_SPRINT } from "../../content/creatures/griffin.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { BTN_BRAKE, BTN_JUMP, BTN_SPRINT, MODE_FLYER, MODE_WALK } from "../../shared/sim/character.ts";
import { SOAR_FLAP, SOAR_GLIDE, SOAR_SINK } from "../../shared/sim/soar.ts";
import { ACT_COOL, ACT_EQUIP, ACT_HOLD, ACT_NONE } from "../../shared/sim/weapon.ts";
import { COMBAT, GRIFFIN, GRIFFIN_DEF, SOAR, TICK_MS, agrees, mounted } from "../fixtures/griffin-ridden.ts";
import { test } from "../fixtures/needs-art.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { pos } from "../kit/kit.ts";

const reg = coreRegistry();
const kind = GRIFFIN, def = GRIFFIN_DEF, soar = SOAR;

/** One griffin for the file's flights, made when the first is flown: every file pays for its own start. */
let shared: ReturnType<typeof mounted> | null = null;
const world = (): ReturnType<typeof mounted> => (shared ??= mounted());

/** The HUD's line for the griffin a session rides, as its late code fills it. */
function said(s: ClientSession): string {
  const m = { actionKind: 0, actionFraction: 0, ammo: "" } as Parameters<NonNullable<typeof SOAR_CODE.code>["fill"]>[0];
  SOAR_CODE.code!.fill(m, s, COMBAT);
  return m.ammo;
}

test("the prompt names each move by its key, and is one line while a bar shows", () => {
  const words = SOAR_CODE.code!.words, flat = (s: string): string => s.replace("\n", "   ");
  // A keyboard has a key for each mouse button: a trackpad has no right button to hold.
  expect(flat(words(COMBAT, false, "", 0, ACT_NONE))).toBe("LMB/G beak   RMB/Q talons   C pounce   Space take off   E get off");
  expect(flat(words(COMBAT, true, "", 0, ACT_NONE))).toBe("LMB/G rake   Shift + look down stoop   X brake   Space land   E get off");
  expect(flat(words(COMBAT, false, "", 1, ACT_NONE))).toBe("RT beak   LT talons   RS pounce   A take off   Y get off");
  expect(flat(words(COMBAT, true, "", 1, ACT_NONE))).toBe("RT rake   LS + look down stoop   LB + RS brake   A land   Y get off");
  // A finger's buttons say the moves.
  expect(words(COMBAT, true, "", 2, ACT_NONE)).toBe("E get off");
  // A take-off's bar and a stoop's are drawn where a second line would be.
  for (const act of [ACT_EQUIP, ACT_HOLD]) expect(words(COMBAT, true, "F inventory   ", 0, act)).toBe("LMB/G rake   Shift + look down stoop   X brake   Space land");
});

test("it flies on ARK's numbers, with no barrel roll", () => {
  const m = reg.move[kind]!, tamed = reg.tamedMove[kind]!;
  // 750 units a second and a sprint of 1,500, 0.325 stamina a second and 6 sprinting, and 10 s before any comes back.
  expect([m.flies, m.flySpeed, m.flySpeed * m.flySprintMul, tamed.flySprintMul, m.staminaFly, m.staminaFlySprint, m.regenWaitTicks]).toEqual([true, GRIFFIN_FLY, GRIFFIN_FLY_SPRINT, 2, 11, 200, 300]);
  expect([m.rollTicks, m.rollBurst, m.staminaRoll, def.fly!.roll]).toEqual([0, 0, 0, undefined]);
  // Its moves are its combat's too, and its path turns slower than it faces, so it banks.
  expect([COMBAT.soar === soar, soar.steer < def.fly!.turn, soar.stoop.top > GRIFFIN_FLY_SPRINT * 1.365]).toEqual([true, true, true]);
});


test("in the air the rider's view stands further back, and reaches ahead by its mount's height", () => {
  // A mount got onto in the air has its flying view at once. The look is straight down.
  const view = { up: 0, boom: 4, forward: 0, turn: 0, down: 0, wield: 0 };
  const frame = { session: { own: { mode: MODE_FLYER, act: ACT_NONE }, bodyKind: kind, driving: 1 }, reg, dt: 16, lookPitch: -Math.PI / 2 };
  MOUNT_VIEW.fly!(null as never, frame as never, view);
  expect(view.boom).toBeCloseTo(4 * SOAR_VIEW.back, 5);
  expect(view.forward).toBeCloseTo(SOAR_VIEW.ahead * reg.bodyHeight[kind]!, 5);
});


test("ridden, it takes off, flies, glides, banks, hovers and lands uncorrected", () => {
  const { h, ada, e, ents, p, up, speed, acts, ways, run, ears } = world();
  const from = pos(h, e), settled = ada.stats.corrections, quick = ents.speedQ[e]! / 1000;
  // Space: its take-off begins at once, and its feet stay on the ground until the clip's tick for it.
  p.yaw = p.pitch = 0;
  p.buttons |= BTN_JUMP;
  let left = -1, high = 0, line = "";
  run(soar.takeOff.ticks * TICK_MS + 100, () => {
    if (ada.own.act === ACT_EQUIP) line = said(ada);
    if (ents.act[e] !== ACT_EQUIP) return;
    if (up() > 0.02 && left < 0) left = ents.actTicks[e]!;
    high = Math.max(high, up());
  });
  expect([acts.has(ACT_EQUIP), left > soar.takeOff.lifts - 3 && left < soar.takeOff.lifts + 8, ents.mode[e], ents.act[e], line]).toEqual([true, true, MODE_FLYER, ACT_NONE, "Taking off"]);
  // Its take-off is heard once, from its first tick, by its rider and by any who see it.
  expect([ears.rider.count("take_off"), ears.wild.heard]).toEqual([1, [["take_off", 0]]]);
  // It has gone where the clip's root went, forward and up.
  const went = soar.takeOff.travel;
  expect([Math.abs(pos(h, e).z - from.z - went.forward.at(-1)!) < 0.4, Math.abs(up() - went.up.at(-1)!) < 0.1]).toEqual([true, true]);
  // Forward along the look it flies at 750 units a second times its speed stat, and sprinting at 1,500.
  p.moveZ = 1;
  p.pitch = 0.3;
  run(2500);
  p.pitch = 0;
  run(1000);
  expect(speed()).toBeCloseTo(GRIFFIN_FLY * quick, 1);
  p.buttons |= BTN_SPRINT;
  run(1500);
  expect(speed()).toBeCloseTo(GRIFFIN_FLY_SPRINT * quick, 1);
  // The way let go, it coasts on spread wings: two seconds on it has lost 3 m/s and sunk, and still flies.
  p.buttons &= ~BTN_SPRINT;
  p.moveZ = 0;
  const fast = speed(), was = up();
  run(2000);
  expect([ents.creatureMode[e], Math.abs(fast - speed() - 2 * soar.glide.slow) < 0.3, was - up() > 1.5 && was - up() < 3.5, said(ada)]).toEqual([SOAR_GLIDE, true, true, "Gliding"]);
  // The glide has its wind, and no stoop's.
  expect([ears.rider.loops.has("glide"), ears.wild.loops.has("glide"), ears.rider.loops.has("stoop")]).toEqual([true, true, false]);
  // A turn: its path lags its facing, which its pose shows as a bank to that side.
  p.moveZ = 1;
  p.yaw = Math.PI / 2;
  const st = new AnimState();
  let bank = 0;
  run(1200, () => {
    st.unpack(ents.anim[e]!);
    bank = Math.max(bank, st.bank);
  });
  expect(bank).toBeGreaterThan(2);
  // The brake stops it where it is, and it hovers.
  p.moveZ = 0;
  p.buttons |= BTN_BRAKE;
  run(1500);
  expect([speed(), ents.mode[e], ents.creatureMode[e]]).toEqual([0, MODE_FLYER, SOAR_FLAP]);
  p.buttons &= ~BTN_BRAKE;
  // Space again: it sinks, alights from where its clip begins, and plants on the touchdown's tick.
  p.buttons &= ~BTN_JUMP;
  let began = -1, touched = -1;
  run(9000, () => {
    if (ents.act[e] === ACT_COOL && ents.mode[e] === MODE_FLYER && began < 0) began = up();
    if (ents.mode[e] === MODE_WALK && touched < 0) touched = ents.actTicks[e]!;
  });
  const above = soar.alight.travel.up[0]!;
  expect([ways.has(SOAR_SINK), began > 0.8 * above && began <= above, touched, ents.mode[e], ents.act[e], up() < 0.01]).toEqual([true, true, soar.alight.touch, MODE_WALK, ACT_NONE, true]);
  expect([agrees(h, ada, e), ada.stats.corrections - settled]).toEqual([true, 0]);
  // The flare before it alights is heard once, as its clip begins. A tame, it cried no hunter's cry.
  expect([ears.rider.count("alight"), ears.wild.heard.at(-1), ears.rider.count("hunt")]).toEqual([1, ["alight", 0], 0]);
  // On the ground the line says how long until its stamina comes back.
  expect(said(ada)).toMatch(/^Stamina returns in \d+ s$/);
});


test("a stoop gains speed past the sprint, ends on the look raised, and keeps it", () => {
  const { h, ada, e, ents, p, up, speed, run, ears } = world();
  const opened = ears.rider.count("stoop/open");
  const quick = ents.speedQ[e]! / 1000, sprint = GRIFFIN_FLY_SPRINT * quick, settled = ada.stats.corrections;
  p.buttons |= BTN_JUMP | BTN_SPRINT;
  p.moveZ = 1;
  p.pitch = 1.1;
  run(9000);
  expect(up()).toBeGreaterThan(60);
  // Not steep enough, it only flies down.
  p.pitch = -(soar.stoop.enter - 8) * (Math.PI / 180);
  run(1500);
  expect([ents.act[e], speed() <= sprint + 0.1]).toEqual([ACT_NONE, true]);
  // Steep, it stoops: faster every tick, to no more than the stoop's top.
  p.pitch = -1;
  run(600);
  const early = speed(), wind = ears.rider.loops.get("stoop")!;
  expect([ents.act[e], early > sprint, said(ada)]).toEqual([ACT_HOLD, true, `Stoop · ${Math.round(Math.hypot(ada.own.vx, ada.own.vy, ada.own.vz))} m/s`]);
  run(1200);
  expect([ents.act[e], speed() > early + 5, speed() <= soar.stoop.top + 0.01]).toEqual([ACT_HOLD, true, true]);
  // Its wind is louder and higher the faster it falls.
  expect([ears.rider.loops.get("stoop")![0] > wind[0], ears.rider.loops.get("stoop")![1] > wind[1]]).toEqual([true, true]);
  // The look raised: the pull-out, its path coming round at its own rate, and what it gained bleeding off slowly.
  const carried = speed(), low = up();
  p.pitch = 0;
  run(300);
  expect([ents.act[e], ents.creatureMode[e], ears.rider.count("stoop/open") - opened]).toEqual([ACT_COOL, SOAR_GLIDE, 1]);
  run(1700);
  expect([ents.act[e], Math.abs(ents.vy[e]!) < 0.5, speed() > sprint + 5, carried - speed() < 2 * soar.stoop.keep + 1.5, up() > 5 && up() < low]).toEqual([ACT_NONE, true, true, true, true]);
  // The sprint let go ends one too.
  p.buttons &= ~BTN_SPRINT;
  run(500);
  p.buttons |= BTN_SPRINT;
  p.pitch = 1.1;
  run(6000);
  p.pitch = -1;
  run(800);
  expect(ents.act[e]).toBe(ACT_HOLD);
  p.buttons &= ~BTN_SPRINT;
  run(200);
  expect(ents.act[e]).toBe(ACT_COOL);
  // Each stoop's end was heard. A wild one flying so fast cries as a hunter; a tame with its rider did not.
  expect([ears.rider.count("stoop/open") - opened, ears.wild.count("hunt") > 0, ears.rider.count("hunt")]).toEqual([2, true, 0]);
  expect(ada.stats.corrections - settled).toBe(0);
  h.host.shutdown();
  shared = null;
});

