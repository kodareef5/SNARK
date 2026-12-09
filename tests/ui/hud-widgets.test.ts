import { expect, test } from "bun:test";
import { KEY_NODE_HEALTH } from "../../client/core/hud/crosshair.ts";
import { fillHotbar, KEY_HOTBAR_RAIL } from "../../client/core/hud/hotbar.ts";
import { GEAR_SLOTS, Inventory } from "../../shared/sim/items.ts";
import { HarvestHud } from "../../client/core/hud/harvest.ts";
import { KEY_CHAT_OPEN } from "../../client/core/ui/chat.ts";
import { StrikeRing } from "../../client/core/strike-ring.ts";
import { UiFrame } from "../../client/core/ui/nodes.ts";
import { EVENT_GAINED, EVENT_GATHER_NOTICE, GATHER_FULL, GATHER_BROKE, GATHER_EMPTY, TEXT_GLOBAL } from "../../shared/net/protocol.ts";
import { BOARD_ON } from "../../shared/sim/skate-state.ts";
import { BOARD_ID } from "../../content/vehicles/skateboard.ts";
import { KEY_SKATE, KEY_TRICKS } from "../../client/core/hud/skate.ts";
import { FAM_FLIP, FAM_OLLIE } from "../../shared/sim/skate-tricks.ts";
import { camp, direct, screen, until, vehicle } from "../kit/kit.ts";
import { App } from "../../client/core/app.ts";
import { HudModel } from "../../client/core/hud.ts";
import { HUD_WIDGETS } from "../../client/core/hud/widgets.ts";
import { DASH_CODE, KEY_VEHICLE } from "../../client/core/dash-load.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REX_SWORD } from "../../content/creatures/rex-sword.ts";
import { BTN_PRIMARY, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { ACT_SWING } from "../../shared/sim/weapon.ts";
import { CUT_JOINED, POWER_HEIGHT_SHIFT, POWER_STEP } from "../../shared/sim/wield.ts";
import { corePackBytes } from "../fixtures/pack.ts";
import { Harness } from "../fixtures/net.ts";
import { DESKTOP, PHONE, SPAN_KEYS, SWORD_JOIN, SWORD_PRESS, SWORD_SPAN, SWORD_TITLE, SWORD_WORD, swordRider } from "../fixtures/sword-hud.ts";
import { KEY_SWORD } from "../../client/core/hud/action.ts";
import { REX_MOVES } from "../fixtures/sword-moves.ts";

const pack = parsePack(corePackBytes());

test("every widget has a name of its own, and something to fill or draw", () => {
  const names = HUD_WIDGETS.map((w) => w.name);
  expect(new Set(names).size).toBe(names.length);
  for (const w of HUD_WIDGETS) expect(w.fill !== undefined || w.build !== undefined, w.name).toBe(true);
});

test("the model holds each widget's fields, and no two widgets share a name", () => {
  const model = new HudModel() as unknown as Record<string, unknown>;
  const owner = new Map<string, string>();
  for (const w of HUD_WIDGETS) {
    for (const [name, value] of Object.entries(w.make?.() ?? {})) {
      expect(owner.get(name), `${name} of ${w.name}`).toBeUndefined();
      owner.set(name, w.name);
      expect(name in model, name).toBe(true);
      expect(typeof model[name]).toBe(typeof value);
    }
  }
  expect(owner.size).toBeGreaterThan(0);
});

test("a frame refills the model's arrays and objects and makes none again", () => {
  const h = new Harness();
  const app = new App(h.join("widgets", { latencyMs: 20 }, { manual: true }), h.reg, pack);
  const run = (ms: number): void => h.run(ms, (now) => app.frame(now, 1280, 720));
  run(500);
  const hud = app.hud as unknown as Record<string, unknown>;
  const held = new Map<string, object>();
  for (const [name, value] of Object.entries(hud)) if (value !== null && typeof value === "object") held.set(name, value);
  expect(held.has("vitals") && held.has("markers") && held.has("readout") && held.has("hotbar")).toBe(true);
  const rows = (app.hud.vitals as object[]).slice();
  app.key("KeyW", true);
  run(500);
  for (const [name, value] of held) expect(hud[name], name).toBe(value);
  // The rows inside are the same too: a fill writes into them.
  expect((app.hud.vitals as object[]).every((row, i) => row === rows[i])).toBe(true);
});

test("a widget reads what an earlier one in the list filled", () => {
  const h = new Harness();
  const app = new App(h.join("order", { latencyMs: 20 }, { manual: true }), h.reg, pack);
  h.run(500, (now) => app.frame(now, 1280, 720));
  const at = (name: string): number => HUD_WIDGETS.findIndex((w) => w.name === name);
  // The readout's lines, the compass's dial and the crosshair's rule are made from what the state widget fills.
  for (const later of ["readout", "compass", "minimap", "crosshair", "words"]) expect(at("state"), later).toBeLessThan(at(later));
  expect(app.hud.readout[0]).toContain(app.hud.compass);
  expect(app.hud.dial.heading).toBeCloseTo(app.hud.heading, 3);
});

test("a rider sees the ollie and its landing, and can flip with the list open", () => {
  const { h, ada } = camp({ screen: true }), { app } = screen(h, ada);
  try {
    vehicle(h, ada, BOARD_ID, { drive: true });
    expect(until(h, () => ada.own.skate !== null && ada.own.skate.move !== BOARD_ON, 3)).toBe(true);
    h.run(150);
    const frame = app.ui.frame;
    expect(frame.find(KEY_SKATE + 8)?.text).toContain("Space");
    app.key("Space", true);
    h.run(220);
    app.key("Space", false);
    h.run(100);
    expect(frame.find(KEY_SKATE)?.text).toBe("Ollie");
    h.run(750);
    expect(frame.find(KEY_SKATE + 7)?.text).toBe("Clean");
    expect(app.ui.settings.skateLearned).toBe(1 << FAM_OLLIE);
    expect(frame.find(KEY_SKATE + 8)?.text).toContain("flip");
    app.key("KeyW", true);
    app.key("KeyH", true);
    h.run(400);
    expect(frame.find(KEY_TRICKS + 1)?.text).toBe("Tricks");
    expect(app.ui.wantsPointerLock).toBe(true);
    app.key("KeyR", true);
    app.key("KeyR", false);
    h.run(100);
    expect(ada.own.grounded).toBe(false);
    expect(app.hud.skateFeed.line).toBe("Kickflip");
    app.key("KeyH", false);
    h.run(700);
    expect(frame.find(KEY_TRICKS + 1)).toBeNull();
    expect(app.ui.settings.skateLearned).toBe((1 << FAM_OLLIE) | (1 << FAM_FLIP));
    expect(Math.hypot(ada.own.vx, ada.own.vz)).toBeGreaterThan(1);
  } finally { h.host.shutdown(); }
});

test("a driver's dash waits for the vehicles' code, then fills", () => {
  const code = DASH_CODE.code;
  DASH_CODE.code = null;
  let h: Harness | undefined;
  try {
    const c = camp({ screen: true }), ada = c.ada, { app } = screen(c.h, ada);
    h = c.h;
    const shown = (): boolean => app.ui.frame.find(KEY_VEHICLE) !== null;
    vehicle(h, ada, "compact", { drive: true });
    h.run(300);
    expect(ada.driving).toBeGreaterThanOrEqual(0);
    expect([app.hud.vehicle, app.vehicleTelemetry, shown()]).toEqual([null, null, false]);
    DASH_CODE.code = code;
    h.run(100);
    expect(app.hud.vehicle?.active).toBe(true);
    expect(shown()).toBe(true);
  } finally {
    DASH_CODE.code = code;
    h?.host.shutdown();
  }
});

test("gathered items share five reusable rows and expire after three seconds", () => {
  const hud = new HarvestHud(), f = new UiFrame(), h = new Harness();
  try {
    const items = ["fiber", "stone", "flint", "thatch", "berry", "wood"].map(id => h.reg.index.get("core:" + id)!);
    const pool = new Set(hud.rows);
    const gain = (i: number, amount: number, at: number): void => hud.event({ kind: EVENT_GAINED, item: items[i]!, amount }, h.reg, at);
    for (let i = 0; i < 5; i++) gain(i, 1, 10);
    gain(0, 3, 20);
    gain(5, 2, 30);
    expect(hud.rows[1]!.text).toBe("+4 Fiber");
    expect(hud.rows.some(row => row.item === items[1])).toBe(false);
    expect(new Set(hud.rows)).toEqual(pool);
    hud.now = 3000; hud.draw(f);
    expect(f.nodes[0]!.alpha).toBeGreaterThan(0);
    expect(f.nodes[0]!.alpha).toBeLessThan(1);
    f.begin(1); hud.now = 3030; hud.draw(f);
    expect(f.count).toBe(0);
    gain(0, 2, 3031);
    expect(hud.rows[0]!.text).toBe("+2 Fiber");
  } finally { h.host.shutdown(); }
});

test("two contacts survive one frame, and a refusal keeps the last health", () => {
  const ring = new StrikeRing(), hud = new HarvestHud(), f = new UiFrame();
  ring.push(2, 1, 0, 0, 0, 128, false, false);
  ring.push(3, 2, 0, 0, 0, 255, true, false);
  hud.strike(ring.shift()!, 0);
  hud.strike(ring.shift()!, 10);
  expect(ring.shift()).toBeNull();
  expect(hud.health).toBe(128);
  hud.now = 1999; hud.crosshair(f, 100, 100); hud.draw(f);
  expect(f.find(KEY_NODE_HEALTH)).toBeDefined();
  expect(f.nodes.slice(0, f.count).filter(n => n.text === "E to pick")).toHaveLength(1);
  f.begin(1); hud.now = 2010; hud.crosshair(f, 100, 100); hud.draw(f);
  expect(f.count).toBe(0);
});

test("each gather notice appears once and expires two seconds after its last event", () => {
  const hud = new HarvestHud(), f = new UiFrame(), h = new Harness();
  try {
    const item = h.reg.index.get("core:hatchet")!;
    for (const reason of [GATHER_FULL, GATHER_EMPTY, GATHER_BROKE, GATHER_FULL]) {
      hud.event({ kind: EVENT_GATHER_NOTICE, item, reason }, h.reg, 100);
    }
    hud.now = 200; hud.draw(f);
    expect(f.nodes.slice(0, f.count).map(n => n.text)).toEqual(["Inventory full", "Nothing left", "Your stone hatchet broke"]);
    f.begin(1); hud.now = 2100; hud.draw(f);
    expect(f.count).toBe(0);
  } finally { h.host.shutdown(); }
});

test("desktop and touch hotbars flash a tool below ten percent durability", () => {
  for (const finger of [false, true]) {
    const d = direct(1280, 720, [], { finger }), reg = d.session.registry;
    const pick = reg.index.get("core:pick")!, inv = new Inventory(1 + GEAR_SLOTS, 1);
    const key = KEY_HOTBAR_RAIL + 50;
    inv.set(inv.hotbar, pick, 1, 0, 5, 0);
    fillHotbar(d.hud, inv, 0, reg, pack.palette);
    const first = d.build().find(key)?.alpha;
    expect(first).toBeGreaterThan(0);
    d.hud.hotbarNow = 180;
    expect(d.build().find(key)!.alpha).toBeGreaterThan(first!);
    inv.set(inv.hotbar, pick, 1, 0, 6, 0);
    fillHotbar(d.hud, inv, 0, reg, pack.palette);
    expect(d.build().find(key)).toBeNull();
  }
});

test("the item feed clears the radio as chat rows appear", () => {
  const d = direct(800, 513), reg = d.session.registry;
  const hud = d.hud.combat.harvest = new HarvestHud();
  hud.event({ kind: EVENT_GAINED, item: reg.index.get("core:wood")!, amount: 3 }, reg, 0);
  for (const line of ["One", "Two", "Three"]) {
    d.ui.chat.print(TEXT_GLOBAL, line, 0);
    const f = d.build(), gain = f.nodes.slice(0, f.count).find(n => n.text === "+3 Wood")!;
    expect(gain.y + gain.h + 4).toBeLessThanOrEqual(f.find(KEY_CHAT_OPEN)!.y);
  }
});

test("a cut's bar marks the window a press chains in, and names a press in time, early and late", () => {
  const slice = REX_SWORD.sword_slice_1, [open, shut] = slice.press, ticks = slice.frames;
  // The primary pressed as the bar's end stands `at` ticks into the first cut: what the panel shows, and what the rules made of it.
  const press = (at: number) => {
    const r = swordRider();
    r.tick(BTN_PRIMARY);
    while (r.head() < at) r.tick();
    const before = r.draw(), shown = [before.find(SWORD_TITLE)?.text, before.find(SWORD_WORD), before.find(SWORD_PRESS), before.find(SWORD_SPAN + SPAN_KEYS)];
    r.tick(BTN_PRIMARY);
    const f = r.draw(), mark = r.span(f.find(SWORD_SPAN)!, ticks), fell = r.span(f.find(SWORD_PRESS)!, ticks), join = r.span(f.find(SWORD_JOIN)!, ticks)[0];
    const word = f.find(SWORD_WORD)!.text, ink = f.find(SWORD_WORD)!.style;
    while (r.b.act === ACT_SWING && (r.b.creaturePower & POWER_STEP) === 1) r.tick();
    // Whether the next cut began on the join tick, not as the clip ended.
    const joined = r.b.act === ACT_SWING && ((r.b.creaturePower >> POWER_HEIGHT_SHIFT) & 3) === CUT_JOINED;
    const next = r.draw();
    return { shown, mark, fell: (fell[0] + fell[1]) / 2, join, word, ink, joined, then: [next.find(SWORD_TITLE)?.text, next.find(SWORD_WORD)?.text] };
  };
  // One window is marked, a tick before the rules' own: a press is seen on the tick after the one drawn.
  const timed = press(open - 0.5);
  expect(timed.shown).toEqual(["Slice", null, null, null]);
  expect(timed.mark[0]).toBeCloseTo(open - 1, 0);
  expect(timed.mark[1]).toBeCloseTo(shut, 0);
  expect(timed.join).toBeCloseTo(slice.join, 0);
  // In time: its mark stands in the window, and the back cut starts on the join tick with the word kept.
  expect([timed.word, timed.joined, timed.then]).toEqual(["In time", true, ["Back cut", "In time"]]);
  expect(timed.fell).toBeGreaterThan(timed.mark[0]);
  expect(timed.fell).toBeLessThan(timed.mark[1]);
  // Early and late: the mark stands outside the window on its own side, in another ink, and no cut joins.
  const early = press(open - 2.5), late = press(shut + 0.5);
  expect([early.word, early.joined, late.word, late.joined]).toEqual(["Early", false, "Late", false]);
  expect(early.fell).toBeLessThan(early.mark[0]);
  expect(late.fell).toBeGreaterThan(late.mark[1]);
  expect([early.ink === late.ink, early.ink === timed.ink]).toEqual([true, false]);
  // The window's two ends: its last moment is in time, and the moment before it opens is not.
  expect([press(shut - 0.5).word, press(open - 1.5).word]).toEqual(["In time", "Early"]);
});

test("the sword's panel marks the rules' ticks on a desktop and a phone, in the sky over the rider", () => {
  const slice = REX_SWORD.sword_slice_1, sweep = REX_MOVES.sweep!, wound = sweep.wind.timing.frames + sweep.wound.timing.glints![0]!;
  for (const screen of [DESKTOP, PHONE]) {
    const r = swordRider();
    r.tick(BTN_PRIMARY);
    let f = r.draw(screen);
    // The window a press chains in, a tick early as a press is seen a tick late, and the join: to a pixel, a sixth of a tick.
    const [from, to] = r.span(f.find(SWORD_SPAN)!, slice.frames), join = r.span(f.find(SWORD_JOIN)!, slice.frames);
    const off = [from - (slice.press[0] - 1), to - slice.press[1], (join[0] + join[1]) / 2 - slice.join!].map((d) => Math.abs(d) < 1 / 6);
    expect(off).toEqual([true, true, true]);
    // The glass stands over the crosshair, clear of the top row, and inside the screen.
    const glass = f.find(KEY_SWORD)!;
    expect([glass.y + glass.h < f.height / 2 - 60, glass.y > 100, glass.x >= 0, glass.x + glass.w <= f.width]).toEqual([true, true, true, true]);
    // A wind-up's first glint is marked where it is.
    while (r.b.act !== 0) r.tick();
    r.tick(BTN_SECONDARY);
    f = r.draw(screen);
    expect(Math.abs(r.span(f.find(SWORD_SPAN)!, sweep.most)[0] - (wound - 1))).toBeLessThan(1 / 6);
  }
});
