// The client's keys and menu for the orders the creature rules built (server/taming.ts order): the attack whistles,
// the fourth stance and wandering, as a player gives them through the whole client.

import { expect, test } from "bun:test";
import type { App } from "../../client/core/app.ts";
import { KEY_OPEN_ORDER, KEY_OPEN_SHELL, KEY_OPEN_WANDER } from "../../client/core/ui/inventory.ts";
import { KEY_ZONE_LOOK, LONG_MS } from "../../client/core/touch.ts";
import { KEY_PROMPT } from "../../client/core/ui/hud.ts";
import { KEY_OVER_PANEL } from "../../client/core/ui/tame.ts";
import { KEY_WHEEL_CELL, type TameWheel } from "../../client/core/ui/tame-wheel.ts";
import * as touchLayout from "../../client/core/ui/touch.ts";
import type { EntityRecord } from "../../server/records.ts";
import { STANCE_AGGRESSIVE, STANCE_NEUTRAL, STANCE_PASSIVE, STANCE_YOURS } from "../../server/behavior.ts";
import { shellClosure } from "../../shared/anim/shell.ts";
import { CMD_ORDER, EVENT_WHISTLE, ORDER_ATTACK, ORDER_FOLLOW, ORDER_RETRACT, ORDER_EMERGE, ORDER_ALL, RESULT_BUSY, WHISTLE_RANGE } from "../../shared/net/protocol.ts";
import { stanceEye } from "../../shared/sim/character.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, clearing, put, screen, survivor } from "../kit/kit.ts";

/** Ada in the whole client on level ground with two dodos of hers and a wild one before her, all told to stand. */
function field() {
  const { h, ada, at, me } = camp({ place: clearing(), god: true, screen: true });
  const app = screen(h, ada).app;
  const run = (ms: number): void => h.run(ms);
  const put = (x: number, z: number): { e: number; rec: EntityRecord } => {
    const e = h.host.spawnCreature("core:dodo", x, z, 1);
    expect(e).toBeGreaterThanOrEqual(0);
    h.host.creatures.mind.stay(e, h.world.tick + 1e6);
    return { e, rec: h.host.records.byPid.get(h.world.ents.pid[e]!)! };
  };
  const mine = [put(at.x - 2, at.z + 1), put(at.x + 2, at.z + 1)];
  for (const m of mine) expect(h.host.taming.give(m.rec, me, 0.9, "forced")).toBe(true);
  const wild = put(at.x, at.z + 3);
  // Each new tame asks for a name. She gives none.
  run(400);
  for (let k = 0; k < 4 && app.ui.captureKeyboard; k++) tap(app, "Escape", run);
  expect(app.ui.captureKeyboard).toBe(false);
  return { h, app, run, mine, wild };
}

/** Points her view at the middle of entity `e`. */
function aim(h: Harness, app: App, e: number): void {
  const ents = h.world.ents;
  const s = app.session;
  const eye = s.own.y + stanceEye(h.reg.move[s.ownKind]!, s.own.stance);
  const [dx, dz] = [ents.x[e]! - s.own.x, ents.z[e]! - s.own.z];
  app.controls.yaw = Math.atan2(dx, dz);
  app.controls.pitch = Math.atan2(ents.y[e]! + h.reg.bodyHeight[ents.kind[e]!]! * 0.5 - eye, Math.hypot(dx, dz));
}

/** E held on entity `e` for half a second, then let go: whether the wheel was up while it was held. */
function hold(h: Harness, app: App, e: number, run: (ms: number) => void): boolean {
  aim(h, app, e);
  run(300);
  app.key("KeyE", true);
  run(500);
  const open = app.ui.screen("tame-wheel").isOpen();
  app.key("KeyE", false);
  run(100);
  return open;
}

/** The digit key of the wheel's cell that says `word`. */
function digitOf(app: App, word: string): string {
  const k = app.ui.screen<TameWheel>("tame-wheel").cells.findIndex((c) => c.word === word);
  expect(k, word).toBeGreaterThanOrEqual(0);
  return `Digit${k + 1}`;
}

/** A key pressed and let go. */
function tap(app: App, code: string, run: (ms: number) => void): void {
  app.key(code, true);
  run(60);
  app.key(code, false);
  run(300);
}

test("the period key sends every creature of hers that hears at the body she looks at, and the right bracket gives them her target for theirs", () => {
  const { h, app, run, mine, wild } = field();
  const mind = h.host.creatures.mind;
  aim(h, app, wild.e);
  run(300);
  expect(app.target).toBe(wild.e);
  tap(app, "Period", run);
  expect(mine.map((m) => mind.targetOf(m.e))).toEqual([wild.e, wild.e]);
  tap(app, "BracketRight", run);
  expect(mine.map((m) => [m.rec.stance, mind.stance[m.e]])).toEqual([[STANCE_YOURS, STANCE_YOURS], [STANCE_YOURS, STANCE_YOURS]]);
  // Looking at nothing, the period key names nothing.
  app.controls.pitch = 1.2;
  run(300);
  expect(app.target).toBe(-1);
});

test("a whistle to all is heard by her and told to a survivor near her, not one far off", () => {
  const { h, app, run, wild } = field();
  const s = app.session;
  const near = survivor(h, "bob"), far = survivor(h, "cy");
  put(h, near, { x: s.own.x + 6, z: s.own.z });
  put(h, far, { x: s.own.x + WHISTLE_RANGE + 20, z: s.own.z });
  run(300);
  const heard: string[] = [];
  app.ui.hear = (cue) => void heard.push(cue);
  near.events.length = far.events.length = 0;
  aim(h, app, wild.e);
  run(300);
  tap(app, "Period", run);
  tap(app, "KeyJ", run);
  expect(heard).toEqual(["whistle/attack", "whistle/all"]);
  const told = (to: typeof near): number[] => to.events.filter((e) => e.kind === EVENT_WHISTLE && e.id === s.ownHandle).map((e) => e.reason ?? -1);
  expect([told(near), told(far)]).toEqual([[ORDER_ATTACK, ORDER_FOLLOW], []]);
});

test("in her creature's menu the stance button comes round through attack your target, and the wander button sets it wandering until pressed again, when it stays", () => {
  const { h, app, run, mine } = field();
  const [blue] = mine as [{ e: number; rec: EntityRecord }];
  const s = app.session;
  aim(h, app, blue.e);
  run(300);
  tap(app, "KeyF", run);
  expect([s.open !== null, s.subject?.owned, s.subject?.id, s.subject?.stance, s.subject?.wandering]).toEqual([true, true, blue.e, STANCE_NEUTRAL, false]);
  const stances: number[] = [];
  for (let k = 0; k < 4; k++) {
    app.pointer(0, KEY_OPEN_ORDER + 1, 0, 0, 0);
    run(400);
    stances.push(blue.rec.stance);
  }
  expect(stances).toEqual([STANCE_AGGRESSIVE, STANCE_YOURS, STANCE_PASSIVE, STANCE_NEUTRAL]);
  app.pointer(0, KEY_OPEN_WANDER, 0, 0, 0);
  run(400);
  expect([blue.rec.wander, s.subject?.wandering, app.ui.frame.find(KEY_OPEN_WANDER)?.text.startsWith("Stop")]).toEqual([true, true, true]);
  app.pointer(0, KEY_OPEN_WANDER, 0, 0, 0);
  run(400);
  expect([blue.rec.wander, blue.rec.follow, s.subject?.wandering, app.ui.frame.find(KEY_OPEN_WANDER)?.text]).toEqual([false, 0, false, "Wander"]);
});

test("a turtle's owner can reverse its shell order and ride once it emerges", () => {
  const { h, ada, at, me } = camp({ place: clearing(), god: true, screen: true });
  try {
    const { app } = screen(h, ada), run = (ms: number) => h.run(ms);
    const e = h.host.spawnCreature("core:carbonemys", at.x, at.z + 3, 1);
    const ents = h.world.ents, rec = h.host.records.byPid.get(ents.pid[e]!)!;
    expect(h.host.taming.give(rec, me, 1, "forced")).toBe(true);
    expect(rec.saddle).toBe(0);
    const closure = () => shellClosure(ents.anim[e]!, ents.cue[e]!, h.world.tick);
    run(400);
    if (app.ui.screen("naming").isOpen()) tap(app, "Escape", run);
    aim(h, app, e); run(300);
    tap(app, "KeyF", run);
    expect(app.session.subject?.shell).toBe(1);
    expect(app.ui.frame.find(KEY_OPEN_SHELL)?.text).toBe("Retract into shell");
    app.pointer(0, KEY_OPEN_SHELL, 0, 0, 0);
    run(1100);
    expect(rec.out).toBe(false);
    expect(closure()).toBeGreaterThan(.25);
    expect(closure()).toBeLessThan(.6);
    expect(app.ui.frame.find(KEY_OPEN_SHELL)?.text).toBe("Leave shell");
    rec.saddle = h.reg.index.get("core:saddle_carbonemys")!;
    h.host.refreshBody(rec);
    expect(h.host.riding.mount(h.client(ada)!, e)).toBe(RESULT_BUSY);
    const part = closure();
    app.pointer(0, KEY_OPEN_SHELL, 0, 0, 0); run(260);
    expect(closure()).toBeLessThan(part);
    expect(closure()).toBeGreaterThan(0);
    app.pointer(0, KEY_OPEN_SHELL, 0, 0, 0); run(9100);
    expect([closure(), rec.creatureMode, rec.out]).toEqual([1, 1, false]);
    const pos = [ents.x[e], ents.z[e], ents.yaw[e]];
    h.host.creatures.provoke(e, at.x, at.z, h.client(ada)!.ent);
    app.session.command(CMD_ORDER, w => { w.u32(ORDER_ALL); w.u8(ORDER_EMERGE); });
    run(800);
    expect([closure(), ents.x[e], ents.z[e], ents.yaw[e]]).toEqual([1, ...pos]);
    const stranger = h.join("other");
    stranger.command(CMD_ORDER, w => { w.u32(e); w.u8(ORDER_EMERGE); });
    run(300); expect(closure()).toBe(1);
    app.pointer(0, KEY_OPEN_SHELL, 0, 0, 0); run(3100);
    expect([closure(), app.session.subject?.shell]).toEqual([0, 1]);
    tap(app, "Escape", run); aim(h, app, e); run(200); tap(app, "KeyE", run);
    expect(app.session.driving).toBe(e);
    app.session.command(CMD_ORDER, w => { w.u32(e); w.u8(ORDER_RETRACT); });
    run(250);
    expect([app.session.driving, rec.creatureMode]).toEqual([e, 0]);
  } finally { h.host.shutdown(); }
});

test("a hold of E on her creature opens its wheel, where a digit orders it; a wild one gets none", () => {
  const { h, app, run, mine, wild } = field();
  const [blue] = mine as [{ e: number; rec: EntityRecord }];
  const wheel = app.ui.screen<TameWheel>("tame-wheel");
  aim(h, app, blue.e);
  run(300);
  expect([app.ui.frame.find(KEY_PROMPT)?.text, !!app.ui.frame.find(KEY_OVER_PANEL)]).toEqual([expect.stringContaining("hold E  options"), true]);
  expect(hold(h, app, blue.e, run)).toBe(true);
  expect([wheel.isOpen(), app.ui.captureKeyboard, wheel.cells.map((c) => c.word)]).toEqual([true, true, ["Inventory", "Follow", "Wander", "Stance", "Mating", "Rename"]]);
  // The wheel stands where the prompt was, and names the creature in place of its mark.
  expect([app.ui.frame.find(KEY_PROMPT), app.ui.frame.find(KEY_OVER_PANEL)]).toEqual([null, null]);
  tap(app, digitOf(app, "Follow"), run);
  expect([wheel.isOpen(), blue.rec.follow !== 0]).toEqual([false, true]);
  // Told it follows, the same cell now says Stay.
  expect(hold(h, app, blue.e, run)).toBe(true);
  tap(app, digitOf(app, "Stay"), run);
  expect(blue.rec.follow).toBe(0);
  expect(hold(h, app, blue.e, run)).toBe(true);
  tap(app, digitOf(app, "Stance"), run);
  tap(app, "Digit1", run);
  expect([wheel.isOpen(), blue.rec.stance]).toEqual([false, STANCE_PASSIVE]);
  // Inventory opens its box, as F does.
  expect(hold(h, app, blue.e, run)).toBe(true);
  tap(app, "Digit1", run);
  expect([app.session.open !== null, app.session.subject?.id]).toEqual([true, blue.e]);
  tap(app, "Escape", run);
  expect(hold(h, app, wild.e, run)).toBe(false);
});

test("from the wheel her raptor is ridden and her turtle hides in its shell; a short press of E still rides", () => {
  const { h, ada, at, me } = camp({ place: clearing(), god: true, screen: true });
  try {
    const { app } = screen(h, ada), run = (ms: number) => h.run(ms);
    const ents = h.world.ents;
    const tame = (kind: string, x: number, z: number): { e: number; rec: EntityRecord } => {
      const e = h.host.spawnCreature(kind, x, z, 1), rec = h.host.records.byPid.get(ents.pid[e]!)!;
      expect(h.host.taming.give(rec, me, 1, "forced")).toBe(true);
      h.host.creatures.mind.stay(e, h.world.tick + 1e6);
      return { e, rec };
    };
    const raptor = tame("core:raptor", at.x - 2.5, at.z + 1.5), turtle = tame("core:carbonemys", at.x + 2.5, at.z + 2);
    raptor.rec.saddle = h.reg.index.get("core:saddle_raptor")!;
    h.host.refreshBody(raptor.rec);
    run(400);
    for (let k = 0; k < 4 && app.ui.captureKeyboard; k++) tap(app, "Escape", run);
    // Within reach, the shell is ordered with no inventory open.
    expect(hold(h, app, turtle.e, run)).toBe(true);
    tap(app, digitOf(app, "Retract"), run);
    run(1100);
    expect([app.session.open, shellClosure(ents.anim[turtle.e]!, ents.cue[turtle.e]!, h.world.tick) > .25]).toEqual([null, true]);
    expect(hold(h, app, raptor.e, run)).toBe(true);
    tap(app, digitOf(app, "Ride"), run);
    expect(app.session.driving).toBe(raptor.e);
    h.host.riding.dismount(h.client(ada)!);
    run(400);
    expect(app.session.driving).toBe(-1);
    aim(h, app, raptor.e);
    run(300);
    tap(app, "KeyE", run);
    expect([app.session.driving, app.ui.screen("tame-wheel").isOpen()]).toEqual([raptor.e, false]);
  } finally { h.host.shutdown(); }
});

test("a finger held on her creature opens its wheel, and a tap on a cell orders it", () => {
  const { h, app, run, mine } = field();
  const [blue] = mine as [{ e: number; rec: EntityRecord }];
  app.ui.layer = touchLayout;
  app.ui.inputDevice = 2;
  aim(h, app, blue.e);
  // The crosshair is off it: the finger finds it, not the look.
  app.controls.pitch += .25;
  run(300);
  const ents = h.world.ents, on = [0, 0, 0];
  expect(app.cam.project(ents.x[blue.e]!, ents.y[blue.e]! + h.reg.bodyHeight[ents.kind[blue.e]!]! * .5, ents.z[blue.e]!, on)).toBe(true);
  const fx = on[0]! * app.ui.frame.width, fy = on[1]! * app.ui.frame.height;
  app.pointer(0, KEY_ZONE_LOOK, fx, fy, 0, 1);
  run(LONG_MS + 100);
  app.pointer(1, KEY_ZONE_LOOK, fx, fy, 0, 1);
  run(300);
  const wheel = app.ui.screen<TameWheel>("tame-wheel");
  expect(wheel.isOpen()).toBe(true);
  const cell = app.ui.frame.find(KEY_WHEEL_CELL + wheel.cells.findIndex((c) => c.word === "Wander"))!;
  app.pointer(0, cell.key, cell.x + cell.w / 2, cell.y + cell.h / 2, 0, 1);
  app.pointer(1, cell.key, cell.x + cell.w / 2, cell.y + cell.h / 2, 0, 1);
  run(300);
  expect([wheel.isOpen(), blue.rec.wander]).toEqual([false, true]);
});
