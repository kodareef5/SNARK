// Playing as a tame through its soul ball, the client's half (client/core/play.ts): the OWN_PLAY reader, the throw's
// mode and its command, the prompts while armed and while playing, and the vitals while playing on keys, pad and touch.

import { expect, test } from "bun:test";
import { App } from "../../client/core/app.ts";
import { HudModel } from "../../client/core/hud.ts";
import { KEY_BODY_CHIP, KEY_MOUNT, KEY_VITAL, VITALS } from "../../client/core/hud/vitals.ts";
import { HudFill } from "../../client/core/hud/widget.ts";
import { pressKey, type KeyContext } from "../../client/core/key-row.ts";
import { KEY_ROWS } from "../../client/core/keys.ts";
import { PLAY_KEYS, playButton, playPrompt, recallReaches, throwPrompt, throwStyle } from "../../client/core/play.ts";
import { ownKinds } from "../../client/core/readers.ts";
import { ClientSession, RemoteSample } from "../../client/core/session.ts";
import { T_RELOAD, TouchPlay } from "../../client/core/touch.ts";
import { buildHud } from "../../client/core/ui/hud.ts";
import { UiFrame, canvasHeight } from "../../client/core/ui/nodes.ts";
import { touchControls, touchPlan } from "../../client/core/ui/touch.ts";
import { makeHandle } from "../../shared/ids.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { LoopbackNet } from "../../shared/net/loopback.ts";
import { CMD_PLAY, OWN_PLAY, PLAY_LOOSE, PLAY_PLAY, RESULT_DENIED, RESULT_OK } from "../../shared/net/protocol.ts";
import { Inventory, GEAR_SLOTS } from "../../shared/sim/items.ts";
import { V_HEALTH, V_COUNT } from "../../shared/sim/vitals.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { Harness, testKey } from "../fixtures/net.ts";
import { corePackBytes } from "../fixtures/pack.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const reg = coreRegistry();
const RAPTOR = reg.index.get("core:raptor")!, PTERANODON = reg.index.get("core:pteranodon")!;
const SURVIVOR = reg.index.get("core:survivor")!;
const FULL = reg.index.get("core:soul_ball_full")!, EMPTY = reg.index.get("core:soul_ball")!;
const BAG = 4;

/** A session not connected, whose commands are caught: each CMD_PLAY's mode byte, by sequence. */
function offline(): { s: ClientSession; sent: [op: number, mode: number, seq: number][] } {
  const s = new ClientSession(new LoopbackNet().connect(), { name: "ada", key: testKey("ada"), registry: reg, resolveMap: () => null });
  const sent: [number, number, number][] = [];
  let seq = 0;
  s.command = (op, args) => {
    const w = new BitWriter(16);
    args?.(w);
    sent.push([op, w.bytes()[0]!, ++seq]);
    return seq;
  };
  s.inventory = new Inventory(BAG + GEAR_SLOTS, BAG);
  return { s, sent };
}

/** Puts `item` in hotbar slot 0, in hand, holding `kind` named `name` as OWN_KEPT would say. */
/** Runs `body` with the pteranodon's species not playable: every species a ball can hold is. */
function unplayable(body: () => void): void {
  const def = reg.defs[PTERANODON] as { playable?: boolean };
  def.playable = false;
  try {
    body();
  } finally {
    def.playable = true;
  }
}

function inHand(s: ClientSession, item: number, kind = RAPTOR, name = "Ember"): void {
  const slot = s.inventory!.hotbar;
  s.inventory!.set(slot, item, 1, 0, 0, 0, 0);
  s.held = 0;
  s.kept[0].clear();
  if (item === FULL) s.kept[0].set(slot, { kind, level: 12, name });
}

function readPlay(s: ClientSession, write: (w: BitWriter) => void): void {
  const w = new BitWriter(32);
  write(w);
  ownKinds.read(OWN_PLAY, s, new BitReader(w.bytes().slice()));
}

test("OWN_PLAY reads on with three shares, and off as one bit", () => {
  const { s } = offline();
  expect(s.play.on).toBe(false);
  s.play.armed = true;
  readPlay(s, (w) => (w.bool(true), w.bits(750, 10), w.bits(500, 10), w.bits(1000, 10)));
  expect([s.play.on, s.play.health, s.play.food, s.play.torpor]).toEqual([true, 0.75, 0.5, 1]);
  expect(s.play.armed).toBe(false);
  // Cut short, it changes nothing.
  readPlay(s, (w) => (w.bool(true), w.bits(10, 10)));
  expect(s.play.health).toBe(0.75);
  readPlay(s, (w) => w.bool(false));
  expect(s.play.on).toBe(false);
});

test("R with a playable full ball sends Play then Loose, and a refusal flips back", () => {
  const { s, sent } = offline();
  inHand(s, FULL);
  const c = { ui: { playingField: true }, session: s } as unknown as KeyContext;
  const press = (): boolean => {
    const used = pressKey(PLAY_KEYS, c, "KeyR", true, false, 0);
    pressKey(PLAY_KEYS, c, "KeyR", false, false, 0);
    return used;
  };
  expect(press()).toBe(true);
  expect(s.play.armed).toBe(true);
  expect(sent).toEqual([[CMD_PLAY, PLAY_PLAY, 1]]);
  s.play.result(1, RESULT_OK);
  expect(s.play.armed).toBe(true);
  press();
  expect(s.play.armed).toBe(false);
  expect(sent[1]).toEqual([CMD_PLAY, PLAY_LOOSE, 2]);
  press();
  // An answer to an older command is not this one's.
  s.play.result(2, RESULT_DENIED);
  expect(s.play.armed).toBe(true);
  s.play.result(3, RESULT_DENIED);
  expect(s.play.armed).toBe(false);
});

test("R is the body's with a ball of a species nobody may play, or an empty one", () => {
  const { s, sent } = offline();
  const c = { ui: { playingField: true }, session: s } as unknown as KeyContext;
  unplayable(() => {
    inHand(s, FULL, PTERANODON);
    expect(pressKey(PLAY_KEYS, c, "KeyR", true, false, 0)).toBe(false);
  });
  inHand(s, EMPTY);
  expect(pressKey(PLAY_KEYS, c, "KeyR", true, false, 0)).toBe(false);
  s.kept[0].clear();
  inHand(s, FULL);
  s.kept[0].clear();
  expect(pressKey(PLAY_KEYS, c, "KeyR", true, false, 0)).toBe(false);
  expect(sent).toEqual([]);
  const at = (name: string): number => KEY_ROWS.findIndex((row) => row.name === name);
  expect(at("play throw")).toBeGreaterThan(at("build"));
  expect(at("play throw")).toBeLessThan(at("body"));
  expect(PLAY_KEYS[0]!.touch?.KeyR).toBe(T_RELOAD);
});

test("the armed prompt names the tame, and the hint says the throw", () => {
  const { s } = offline();
  inHand(s, FULL);
  const kept = s.kept[0].get(s.inventory!.hotbar);
  expect(throwPrompt(reg, s, kept)).toBe("click  loose Ember");
  expect(throwStyle(s)).toBe("Loose");
  s.play.armed = true;
  expect(throwPrompt(reg, s, kept)).toBe("click  play as Ember");
  expect(throwStyle(s)).toBe("Play");
  expect(playButton(s, new RemoteSample())).toBe("Change throw · Play");
  unplayable(() => {
    inHand(s, FULL, PTERANODON, "");
    expect(throwPrompt(reg, s, s.kept[0].get(s.inventory!.hotbar))).toBe("click  loose the pteranodon");
    expect(throwStyle(s)).toBe("");
  });
});

/** Ada plays her raptor at (x, z + `ahead`) on flat ground; her body stands at (x, z) with an empty ball in hand. */
function playing(ahead: number) {
  const { s } = offline();
  const world = flatWorld();
  const x = 40, z = 40;
  inHand(s, EMPTY);
  s.ownHandle = makeHandle(7, 3);
  s.driving = 9;
  s.own.kind = RAPTOR;
  s.own.x = x; s.own.y = 0; s.own.z = z + ahead;
  s.play.on = true;
  const r = new RemoteSample();
  const row = (i: number, id: number, gen: number, kind: number, rz: number, name: string): void => {
    r.id[i] = id; r.gen[i] = gen; r.kind[i] = kind; r.x[i] = x; r.y[i] = 0; r.z[i] = rz; r.name[i] = name;
  };
  row(0, 7, 3, SURVIVOR, z, "Ada");
  row(1, 9, 1, RAPTOR, z + ahead, "Ember");
  r.count = 2;
  return { s, r, world, x, z };
}

test("E goes back to the body; R recalls only within reach and in clear sight", () => {
  const near = playing(4);
  expect(recallReaches(near.s, near.r, near.world)).toBe(true);
  near.s.play.reach = true;
  expect(playPrompt(near.s, near.r, "E  get off", 0)).toBe("E  back to your body   R  return Ember to its ball");
  expect(playPrompt(near.s, near.r, "LMB attack      E get off", 1)).toBe("LMB attack      E back to your body   X  return Ember to its ball");
  expect(playButton(near.s, near.r)).toBe("Return Ember to its ball");
  near.s.play.reach = false;
  expect(playPrompt(near.s, near.r, "E  get off", 0)).toBe("E  back to your body");
  expect(playButton(near.s, near.r)).toBe("");
  // Not playing, the mount's words stand.
  near.s.play.on = false;
  expect(playPrompt(near.s, near.r, "E  get off", 0)).toBe("E  get off");
  expect(recallReaches(near.s, near.r, near.world)).toBe(false);

  expect(recallReaches(playing(9).s, playing(9).r, playing(9).world)).toBe(false);
  const walled = playing(4);
  walled.world.structs.add(walled.world.kind("core:wall"), walled.x, 1.5, walled.z + 2, 0, 0, 1);
  expect(recallReaches(walled.s, walled.r, walled.world)).toBe(false);
  // The body out of view, or a full ball in its hand, is no recall.
  const gone = playing(4);
  gone.r.count = 1;
  gone.r.id[0] = 9;
  expect(recallReaches(gone.s, gone.r, gone.world)).toBe(false);
  const full = playing(4);
  inHand(full.s, FULL);
  expect(recallReaches(full.s, full.r, full.world)).toBe(false);
});

/** The vitals of `s` filled and drawn, by keys and pad (`touch` false) or by touch, in a window of `shape`. */
function vitals(s: ClientSession, hud: HudModel, touch: boolean, shape?: [number, number]): UiFrame {
  const fill = new HudFill();
  fill.session = s;
  fill.remote = new RemoteSample();
  VITALS.fill!(hud, fill);
  const f = new UiFrame(), [width, height] = shape ?? (touch ? [844, 390] : [1280, 720]), units = canvasHeight(width, height);
  f.begin(width / height, units);
  f.unit = height / units;
  buildHud(f, hud, undefined, !touch, false, touch ? touchPlan(f, false) : null);
  return f;
}

test("while playing the bars are the tame's and the body's health is a chip", () => {
  for (const touch of [false, true]) {
    const { s } = playing(4);
    s.hasVitals = true;
    s.vitals.tick = 0;
    for (let i = 0; i < V_COUNT; i++) [s.vitals.value[i], s.vitals.max[i]] = [100, 100];
    s.vitals.value[V_HEALTH] = 90;
    s.renderClock = 100;
    s.play.health = 0.4;
    s.play.food = 0.6;
    s.play.torpor = 0.25;
    const hud = new HudModel();
    let f = vitals(s, hud, touch);
    expect(f.find(KEY_VITAL + 1)!.label).toBe("Health 40%");
    expect(f.find(KEY_VITAL + 5)!.label).toBe("Food 60%");
    expect(f.find(KEY_VITAL + 11)!.label).toBe("Torpor 25%");
    // Water and oxygen are the survivor's, and stand down.
    expect(f.find(KEY_VITAL + 7)).toBeNull();
    expect(f.find(KEY_VITAL + 9)).toBeNull();
    expect(f.find(KEY_BODY_CHIP)!.label).toBe("Your body: health 90%");
    expect(f.find(KEY_BODY_CHIP)!.x).toBeGreaterThan(f.find(KEY_VITAL + 11)!.x);
    // A wound to the body raises the alert for a few seconds.
    s.vitals.value[V_HEALTH] = 70;
    f = vitals(s, hud, touch);
    expect(f.find(KEY_BODY_CHIP)!.label).toBe("Your body: health 70%, hurt");
    expect(f.find(KEY_BODY_CHIP + 4)?.text).toBe("!");
    s.renderClock = 300;
    f = vitals(s, hud, touch);
    expect(f.find(KEY_BODY_CHIP)!.label).toBe("Your body: health 70%");
    // Back in the body, the bars are its own and the chip goes.
    s.play.on = false;
    f = vitals(s, hud, touch);
    expect(f.find(KEY_VITAL + 1)!.label).toBe("Health 70%");
    expect(f.find(KEY_VITAL + 7)).not.toBeNull();
    expect(f.find(KEY_BODY_CHIP)).toBeNull();
  }
});

test("riding, a bar after the vitals names the mount and its level and shows its health, stamina, food and weight", () => {
  for (const touch of [false, true]) {
    const { s } = playing(4);
    s.play.on = false;
    s.own.stamina = 30000;
    s.own.staminaMax = 120;
    s.mount = { name: "Ember", level: 40, xp: 0.5, health: 0.8, food: 0.15, weight: 0.9 };
    const hud = new HudModel();
    let f = vitals(s, hud, touch);
    const bar = (i: number) => f.find(KEY_MOUNT + 5 + i * 4)!;
    expect([0, 1, 2, 3].map((i) => bar(i).label), `touch ${touch}`).toEqual(["Ember: health 80%", "Ember: stamina 25%", "Ember: food 15%", "Ember: weight 90%"]);
    if (!touch) expect([f.find(KEY_MOUNT + 1)!.text, f.find(KEY_MOUNT + 2)!.text]).toEqual(["Ember", "Level 40"]);
    // It stands after the row and inside the window.
    expect(bar(0).x).toBeGreaterThan(f.find(KEY_VITAL + 3)!.x);
    expect(bar(3).x + bar(3).w).toBeLessThanOrEqual(f.width - f.right);
    // On desktop it stops short of the compass in the middle.
    if (!touch) expect(bar(3).x + bar(3).w).toBeLessThan(f.width / 2 - 103);
    // A narrow window by keys has no room beside the row: the bar stands under it.
    if (!touch) {
      f = vitals(s, hud, false, [390, 844]);
      expect([bar(0).y > f.find(KEY_VITAL + 1)!.y + 20, bar(3).x + bar(3).w <= f.width - f.right]).toEqual([true, true]);
    }
    // On foot, or playing the tame as its body, there is none.
    s.mount = null;
    f = vitals(s, hud, touch);
    expect(f.find(KEY_MOUNT + 5)).toBeNull();
    s.mount = { name: "Ember", level: 40, xp: 0, health: 1, food: 1, weight: 0 };
    s.play.on = true;
    f = vitals(s, hud, touch);
    expect(f.find(KEY_MOUNT + 5)).toBeNull();
  }
});

test("a finger's R button says the throw and the recall", () => {
  const hud = new HudModel(), f = new UiFrame(), units = canvasHeight(844, 390);
  f.begin(844 / 390, units);
  f.unit = 390 / units;
  const labels = (): string[] => f.nodes.slice(0, f.count).map((n) => n.label ?? "");
  hud.playButton = "Change throw · Play";
  touchControls(f, new TouchPlay(), hud, "foot", 0, f.height, 0);
  expect(labels()).toContain("Change throw · Play");
  f.begin(844 / 390, units);
  hud.playButton = "";
  touchControls(f, new TouchPlay(), hud, "foot", 0, f.height, 0);
  expect(labels()).not.toContain("Change throw · Play");
});

test("in the game, R arms a raptor's ball and taking another item lets it go", () => {
  const pack = parsePack(corePackBytes());
  const h = new Harness({}, 1, 60, { dev: true } as ConstructorParameters<typeof Harness>[3]);
  const s = h.join("ada", { latencyMs: 20 }, { manual: true });
  const app = new App(s, h.reg, pack);
  const run = (ms: number): void => h.run(ms, (now) => app.frame(now, 640, 360));
  run(600);
  s.text("enablecheats");
  run(200);
  s.text("give soul_ball_full 1");
  run(300);
  const me = h.host.records.byPid.get(h.client(s)!.pid)!;
  const inv = h.host.items.inv(me);
  h.host.items.move(me, inv.item.indexOf(FULL), me, inv.hotbar, 0);
  run(200);
  app.key("Digit1", true);
  app.key("Digit1", false);
  run(300);
  const slot = s.inventory!.hotbar;
  expect(s.inventory!.item[slot]).toBe(FULL);
  s.kept[0].set(slot, { kind: RAPTOR, level: 12, name: "Ember" });
  run(100);
  expect(app.hud.prompt).toContain("click  loose Ember");
  expect(app.hud.ammo).toBe("Loose · R change throw");
  app.key("KeyR", true);
  app.key("KeyR", false);
  run(300);
  expect(s.play.armed).toBe(true);
  expect(app.hud.prompt).toContain("click  play as Ember");
  expect(app.hud.ammo).toBe("Play · R change throw");
  app.ui.inputDevice = 1;
  run(100);
  expect(app.hud.ammo).toBe("Play · X / □ change throw");
  app.ui.inputDevice = 0;
  app.key("Digit2", true);
  app.key("Digit2", false);
  run(300);
  expect(s.play.armed).toBe(false);
  expect(app.hud.ammo).toBe("");
});
