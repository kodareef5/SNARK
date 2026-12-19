import { expect, test } from "bun:test";
import { sawHud } from "../../client/core/hud/saw.ts";
import { KEY_SAW } from "../../client/core/hud/action.ts";
import { KEY_NODE_HEALTH } from "../../client/core/hud/crosshair.ts";
import { KEY_SENTRY, SENTRY_INK, SENTRY_KEYS } from "../../client/core/hud/marks.ts";
import { CELL, IMAGE_ARROW, arrowCell } from "../../client/core/ui/arrow.ts";
import { fillHotbar, KEY_HOTBAR_RAIL } from "../../client/core/hud/hotbar.ts";
import { GEAR_SLOTS, Inventory } from "../../shared/sim/items.ts";
import { HarvestHud } from "../../client/core/hud/harvest.ts";
import { KEY_CHAT_OPEN, KEY_CHAT_ROW } from "../../client/core/ui/chat.ts";
import { StrikeRing } from "../../client/core/strike-ring.ts";
import { UiFrame } from "../../client/core/ui/nodes.ts";
import { EVENT_GAINED, EVENT_GATHER_NOTICE, GATHER_FULL, GATHER_BROKE, GATHER_EMPTY, TEXT_GLOBAL } from "../../shared/net/protocol.ts";
import { BOARD_ON } from "../../shared/sim/skate-state.ts";
import { BOARD_ID } from "../../content/vehicles/skateboard.ts";
import { KEY_SKATE, KEY_TRICKS } from "../../client/core/hud/skate.ts";
import { FAM_FLIP, FAM_OLLIE } from "../../shared/sim/skate-tricks.ts";
import { camp, direct, screen, until, vehicle } from "../kit/kit.ts";
import "../../client/core/led-late.ts";
import { EE_CARD_MS, EE_CHIP, EE_FADE_MS, EE_HINT_MS, KEY_EE_ACTION, KEY_EE_CARD, KEY_EE_FACT, KEY_EE_WHY, EE_RED_MS, KEY_EE_STOP, KEY_EE_FRAME, borderShown, eeNews } from "../../client/core/hud/ee-late.ts";
import type { HudFill } from "../../client/core/hud/widget.ts";
import { KEY_EE, type EeTold } from "../../client/core/led-load.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { makeHandle } from "../../shared/ids.ts";
import { EVENT_SENTRY, SENSED_SURVIVOR, SENSED_WILD, SENTRY_WILD, S_EVENT } from "../../shared/net/protocol.ts";
import { writeSentryScan } from "../../shared/sim/sentry.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { EE_DEFAULTS, EE_JOB_WOOD, EE_OP_STOP, writeEeNews } from "../../shared/net/ee.ts";
import { CMD_EE, EE_END_ARRIVED, EE_END_STOPPED, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { pressHud } from "../../client/core/ui/hud.ts";
import { MF_LED } from "../../shared/sim/character.ts";
import { App } from "../../client/core/app.ts";
import { HudModel } from "../../client/core/hud.ts";
import { HUD_WIDGETS } from "../../client/core/hud/widgets.ts";
import { DASH_CODE, KEY_VEHICLE } from "../../client/core/dash-load.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REX_SWORD } from "../../content/creatures/rex-sword.ts";
import { BTN_PRIMARY, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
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

test("scans show through a wall and each sentry's dots fade on their own", () => {
  const h = new Harness();
  const session = h.join("watch", {}, { manual: true }), app = new App(session, h.reg, pack);
  h.run(500, now => app.frame(now, 405, 720));
  const { x, y, z } = app.cam;
  session.world!.structs.add(h.reg.index.get("core:wall")!, x, y, z + 5, 0, 0, 1);
  const target = { x, y: y - 1.8, z: z + 20, kind: SENSED_SURVIVOR, species: 0, level: 3, name: "Ada" };
  const scan = { sentry: makeHandle(42, 1), radius: 30, mode: SENTRY_WILD, tells: false, targets: [target] };
  const now = Math.ceil(h.now);
  const draw = (ms: number) => {
    app.frame(now + ms, 405, 720);
    const f = app.ui.frame;
    return f.nodes.slice(0, f.count).filter(n => n.key >= KEY_SENTRY && n.key < KEY_SENTRY + 4 * SENTRY_KEYS);
  };
  session.scans.push(scan);
  const first = draw(0);
  expect(first.some(n => n.tint === SENTRY_INK && n.round)).toBe(true);
  expect(first.some(n => n.text || n.image)).toBe(false);
  const start = first.find(n => n.tint === SENTRY_INK)!.x;
  session.scans.push({ ...scan, targets: [{ ...target, x: x - 2 }] });
  session.scans.push({ ...scan, sentry: makeHandle(43, 1), tells: true, targets: [
    { ...target, x: x + 3 },
    { ...target, x: x - 3, kind: SENSED_WILD, species: h.reg.index.get("core:dodo")!, name: "" },
  ] });
  const next = draw(500);
  expect(next.filter(n => n.tint === SENTRY_INK)).toHaveLength(3);
  expect(next.filter(n => n.text).map(n => n.text)).toEqual(["Ada", "Dodo 3"]);
  const dot = () => app.ui.frame.find(KEY_SENTRY + 1)!;
  expect(dot().x).toBeCloseTo(start, 2);
  draw(675);
  const between = dot().x;
  draw(1000);
  expect(between).toBeGreaterThan(start);
  expect(between).toBeLessThan(dot().x);
  session.scans.push({ ...scan, targets: [{ ...target, kind: SENSED_WILD }] });
  const changed = draw(1100).filter(n => n.tint === SENTRY_INK);
  expect(changed.at(-1)!.x).toBeCloseTo(start, 2);
  const fading = draw(1750).filter(n => n.tint === SENTRY_INK);
  expect(fading.map(n => n.alpha)).toEqual([.5, .5, 1]);
  expect(draw(2000).filter(n => n.tint === SENTRY_INK)).toHaveLength(1);
  expect(draw(2600)).toBeEmpty();
  // A frame that arrives late skips an expired scan.
  const w = new BitWriter(128);
  w.u8(S_EVENT);
  w.u8(EVENT_SENTRY);
  writeSentryScan(w, scan);
  h.ends[0]!.onMessage!(0, w.bytes());
  expect(session.scans).toHaveLength(1);
  expect(draw(4200)).toBeEmpty();
});

test("a phone points to the side and behind without losing the sentry labels", () => {
  const h = new Harness();
  const session = h.join("watch", {}, { manual: true }), app = new App(session, h.reg, pack);
  h.run(500, now => app.frame(now, 405, 720));
  const { x, y, z } = app.cam;
  const target = { x, y: y - 2.2, z: z - 10, kind: SENSED_SURVIVOR, species: 0, level: 2, name: "Behind" };
  session.scans.push({ sentry: makeHandle(42, 1), radius: 30, mode: SENTRY_WILD, tells: true,
    targets: [target, { ...target, x: x - 20, z: z + 5, name: "A very long name beside the edge" },
      { ...target, x: x - 21, z: z + 6, name: "Bo" }] });
  app.frame(h.now, 405, 720);
  const f = app.ui.frame;
  const marks = f.nodes.slice(0, f.count).filter(n => n.key >= KEY_SENTRY && n.key < KEY_SENTRY + 3 * SENTRY_KEYS);
  const arrows = marks.filter(n => n.image === IMAGE_ARROW);
  expect(arrows.map(n => n.sy / CELL * 8 + n.sx / CELL)).toEqual([arrowCell(180), arrowCell(90), arrowCell(90)]);
  expect(arrows[0]!.y).toBeGreaterThan(.8 * f.height);
  expect(arrows[1]!.x).toBeGreaterThan(.9 * f.width);
  const labels = marks.filter(n => n.text);
  expect(labels).toHaveLength(3);
  expect(labels[2]!.y).toBeGreaterThanOrEqual(labels[1]!.y + labels[1]!.h);
  expect(marks.every(n => n.x >= 0 && n.x + n.w <= f.width && n.y >= 0 && n.y + n.h <= f.height)).toBe(true);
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

test("the sword's panel marks the rules' ticks on a desktop and a phone", () => {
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

/** An interface whose survivor Sir. EE may lead: `fill` frames the chip and border at `ms`, with what was last played with. */
function ledView(width: number, height: number, finger = false) {
  const view = direct(width, height, [0, 0, 0, 0], { finger, bare: true });
  const s = view.session as unknown as { sessionState: number; own: { mflags: number }; ee: EeTold | null; tickClock: number };
  s.sessionState = SESSION_ALIVE;
  let now = 1000;
  const fill = (ms: number, device = finger ? 2 : 0): void => {
    for (const end = now + ms; now < end; ) {
      now += Math.min(16, end - now);
      EE_CHIP.fill(view.hud as never, { session: view.session, nowMs: now, frame: { device } } as unknown as HudFill);
    }
  };
  const lead = (on: boolean): void => void (s.own.mflags = on ? s.own.mflags | MF_LED : s.own.mflags & ~MF_LED);
  const border = () => view.build().nodes.slice(0, view.build().count).filter((n) => n.key >= KEY_EE_FRAME && n.key < KEY_EE_STOP).map((n) => ({ ...n }));
  return { view, s, fill, lead, border };
}

test("Sir. EE shows the action, the exit and briefly why he stopped", () => {
  const { view, s, fill, lead } = ledView(1440, 900);
  fill(100);
  expect(view.hud.ee).toBe("");
  // A body led with no word of him, as before his own page is told: the chip has no middle.
  lead(true);
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE in control · WASD or Space to take over");
  s.ee = { bits: 3, doing: "To Camp", why: "", at: 1 };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE in control · To Camp · WASD or Space to take over");
  fill(16, 1);
  expect(view.hud.ee).toBe("Sir. EE in control · To Camp · Move or jump to take over");
  // The chip is on its glass, top centre, on the canvas.
  const f = view.build(), chip = f.find(KEY_EE)!;
  expect(f.find(KEY_EE + 1)?.label).toBe(view.hud.ee);
  // One line of what he is doing. The border round the screen says who has control.
  expect(f.find(KEY_EE + 1)?.text).toBe("To Camp");
  expect(chip.h).toBeLessThanOrEqual(32);
  expect(Math.abs(chip.x + chip.w / 2 - f.width / 2)).toBeLessThan(1);
  expect(chip.y > 0 && chip.y < f.height / 4).toBe(true);
  // The player took the body back: nothing is said of it.
  lead(false);
  s.ee = { bits: 1, doing: "", why: "", at: 2 };
  fill(16);
  expect(view.hud.ee).toBe("");
  // He stopped for a reason of his own, or arrived: that is said for ten seconds.
  s.ee = { bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "he found no way there", at: 3 };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE stopped · he found no way there");
  s.ee = { bits: 1 | (EE_END_ARRIVED << 2), doing: "", why: "", at: 4 };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE has arrived");
  s.tickClock = 4 + 9.5 * TICK_RATE;
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE has arrived");
  s.tickClock = 4 + 10.5 * TICK_RATE;
  fill(16);
  expect(view.hud.ee).toBe("");
});

test("Sir. EE shows the current job and how much he stored", () => {
  const { view, s, fill, lead } = ledView(1440, 900);
  /** OWN_EE's bytes after his words, of a job that runs, or of one over for `why`. */
  const more = (trips: number, stored: number, why = "", ago = 0): Uint8Array => {
    const w = new BitWriter(64);
    writeEeNews(w, { kind: EE_JOB_WOOD, runs: why === "", trips, stored, ago, why }, null);
    return w.bytes().slice();
  };
  lead(true);
  s.ee = { bits: 3, doing: "Chopping wood · trip 3", why: "", at: 1, kind: EE_JOB_WOOD, more: more(2, 469) };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE in control · Chopping wood · trip 3 · 469 stored · WASD or Space to take over");
  expect(eeNews(s.ee)).toEqual({ job: { kind: EE_JOB_WOOD, runs: true, trips: 2, stored: 469, ago: 0, why: "" }, home: null });
  s.ee = { bits: 3, doing: "Carrying 212 wood home", why: "", at: 2, kind: EE_JOB_WOOD, more: more(2, 469) };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE in control · Carrying 212 wood home · 469 stored · WASD or Space to take over");
  // He stopped it himself: why, and what it did.
  lead(false);
  s.ee = { bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "the box is full", at: 3, kind: EE_JOB_WOOD, more: more(6, 2140, "the box is full") };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE stopped · the box is full · 6 trips, 2,140 stored");
  s.ee = { bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "no wood tool is left", at: 4, kind: EE_JOB_WOOD, more: more(1, 5, "no wood tool is left") };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE stopped · no wood tool is left · 1 trip, 5 stored");
  // A trip that stops later says nothing of a job long over; and a word of him from before he had jobs has none.
  s.ee = { bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "he found no way there", at: 5, kind: EE_JOB_WOOD, more: more(6, 2140, "the box is full", 600) };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE stopped · he found no way there");
  expect([eeNews(s.ee).job?.ago, eeNews({ bits: 1, doing: "", why: "", at: 6 }), eeNews(null)]).toEqual([600, { job: null, home: null }, { job: null, home: null }]);
});

test("only the Stop end of the touch strip takes control from Sir. EE", () => {
  const { view, s, fill, lead } = ledView(390, 844, true);
  const sent: number[][] = [];
  (view.session as unknown as { command(op: number, body?: (w: BitWriter) => void): number }).command = (op, body) => {
    const w = new BitWriter(8);
    body?.(w);
    sent.push([op, new BitReader(w.buf.slice(0, w.byteLength)).bits(4)]);
    return 1;
  };
  lead(true);
  s.ee = { bits: 3, doing: "Chopping wood · trip 3", why: "", at: 1 };
  view.hud.prompt = "Hold Attack to gather from palm";
  fill(16);
  // The keys do nothing while he leads, so nothing is said of them.
  expect([view.hud.prompt, view.hud.ee]).toEqual(["", "Sir. EE in control · Chopping wood · trip 3 · Stop"]);
  const f = view.build(), stop = f.find(KEY_EE_STOP)!, words = f.find(KEY_EE + 1)!;
  expect([stop.interactive, stop.label]).toEqual([true, "Stop Sir. EE"]);
  expect(Math.min(stop.w, stop.h) * f.unit).toBeGreaterThanOrEqual(44 - 1e-6);
  expect(stop.x).toBeGreaterThanOrEqual(words.x + words.w);
  expect(stop.y <= words.y && stop.y + stop.h >= words.y + words.h && stop.y >= 0).toBe(true);
  expect(pressHud(view.hud, KEY_EE_STOP, view.ui.settings)).toBe(true);
  expect(sent).toEqual([[CMD_EE, EE_OP_STOP]]);
  // The body is the player's again: no button, a late press on it sends nothing, and the prompt is back.
  lead(false);
  s.ee = { bits: 1, doing: "", why: "", at: 2 };
  view.hud.prompt = "E  open Storage Box";
  fill(16);
  expect([view.build().find(KEY_EE_STOP), view.hud.prompt, pressHud(view.hud, KEY_EE_STOP, view.ui.settings), sent.length]).toEqual([null, "E  open Storage Box", false, 1]);
  const desk = ledView(1440, 900);
  desk.lead(true);
  desk.fill(16);
  expect(desk.view.build().find(KEY_EE_STOP)?.interactive).toBe(true);
});

test("The exit always fits beside a long destination, even on a small phone", () => {
  for (const [w, h, touch] of [[320, 568, true], [390, 844, true], [844, 390, true], [480, 640, false], [1440, 900, false]] as const) {
    const { view, s, fill, lead } = ledView(w, h, touch);
    lead(true);
    s.ee = { bits: 3, doing: "To North gate of the harbour wall by the beach", why: "", at: 1 };
    fill(16);
    view.ui.chat.print(TEXT_GLOBAL, "On our way to camp", 0);
    const f = view.build(), stop = f.find(KEY_EE_STOP)!, words = f.find(KEY_EE + 1)!, hint = f.find(KEY_EE_ACTION), chip = f.find(KEY_EE)!;
    if (touch) expect(f.find(KEY_CHAT_ROW)!.y).toBeGreaterThanOrEqual(stop.y + stop.h);
    // A thumb has the button. Keys are named under the line, for the start of a lead only.
    if (touch) expect(hint).toBeNull();
    else {
      expect(hint!.text).toContain("Space");
      expect(hint!.y).toBeGreaterThanOrEqual(chip.y + chip.h);
    }
    expect(words.text).toStartWith("To North gate");
    expect(words.x + words.w).toBeLessThanOrEqual(stop.x);
    expect(stop.x >= 0 && stop.x + stop.w <= f.width).toBe(true);
    expect([chip.h, chip.w <= 340]).toEqual([32, true]);
    fill(EE_HINT_MS);
    expect(view.build().find(KEY_EE_ACTION)).toBeNull();
  }
});

test("The line keeps its width as the metres run down, and shows a count as a ring", () => {
  const { view, s, fill, lead } = ledView(1440, 900);
  lead(true);
  const show = (doing: string, progress = "") => {
    const w = new BitWriter(512);
    writeEeNews(w, null, null, undefined, { active: true, policy: EE_DEFAULTS, stage: "", guide: {
      view: "map", project: doing.split(" · ")[0]!, seconds: 0, progress, next: "", reason: "", history: [], projects: [] } });
    s.ee = { bits: 3, doing, why: "", at: 1, more: w.buf.slice(0, w.byteLength) };
    fill(16);
    const f = view.build();
    return { w: f.find(KEY_EE)!.w, fact: f.find(KEY_EE_FACT)?.text, done: (f.images[f.find(KEY_EE)!.image] as unknown as { done: number }).done, why: f.find(KEY_EE_WHY) };
  };
  const far = show("Gathering pearls · 1204 m");
  expect([far.fact, far.done]).toEqual(["1.2 km", -1]);
  // Nothing to add to the line: no press that opens an empty card.
  expect(far.why).toBeNull();
  expect(show("Gathering pearls · 98 m").w).toBe(far.w);
  fill(3200);
  expect(view.build().find(KEY_EE)!.w).toBeLessThan(far.w);
  expect(show("Gathering pearls", "10 / 40").done).toBe(.25);
  expect(show("8931, 9218 · 337 m").fact).toBe("337 m");
  expect(view.build().find(KEY_EE + 1)?.text).toBe("To 8931, 9218");
});

test("Sir. EE moves the lights without repainting the grid or covering the aim", () => {
  for (const [width, height, finger] of [[1440, 900, false], [844, 390, true], [390, 844, true]] as const) {
    const { view, fill, lead, border } = ledView(width, height, finger), where = `${width} by ${height}`;
    fill(100);
    expect(border(), where).toEqual([]);
    lead(true);
    fill(EE_FADE_MS / 2);
    const half = borderShown(view.hud).level;
    expect(half, where).toBeGreaterThan(0.3);
    expect(half, where).toBeLessThan(0.7);
    fill(EE_FADE_MS);
    expect(borderShown(view.hud), where).toEqual({ level: 1, red: false });
    const nodes = border(), f = view.build(), W = f.width, H = f.height, [grid, ...lights] = nodes;
    const paintings = nodes.map(n => f.images[n.image]);
    expect(paintings.every(p => !!p?.paint), where).toBe(true);
    expect([grid!.x, grid!.y, grid!.w, grid!.h]).toEqual([0, 0, W, H]);
    expect(lights.length).toBeLessThanOrEqual(finger ? 6 : 15);
    const depth = Math.min(W, H) * .2;
    const edges = new Set<string>();
    for (const n of lights) {
      expect(n.interactive).toBe(false);
      if (n.x + n.w <= depth) edges.add("left");
      else if (n.y + n.h <= depth) edges.add("top");
      else if (n.x >= W - depth) edges.add("right");
      else if (n.y >= H - depth) edges.add("bottom");
      else throw new Error(where + " light overlaps the centre");
    }
    expect(edges.size, where).toBe(4);
    fill(1000);
    const next = border();
    for (let i = 0; i < next.length; i++) {
      expect(f.images[next[i]!.image]).toBe(paintings[i]);
      if (i) expect(next[i]!.x !== nodes[i]!.x || next[i]!.y !== nodes[i]!.y).toBe(true);
    }
    lead(false);
    fill(EE_FADE_MS + 20);
    expect(border(), where).toEqual([]);
  }
});

test("The frame turns red for trouble and clears on arrival", () => {
  const { view, s, fill, lead, border } = ledView(1440, 900);
  lead(true);
  s.ee = { bits: 3, doing: "To Camp", why: "", at: 1 };
  fill(600);
  const grid = () => view.ui.frame.images[border()[0]!.image];
  const calm = grid();
  s.ee = { bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "he found no way there", at: 2 };
  fill(16);
  lead(false);
  fill(EE_RED_MS / 2);
  expect(borderShown(view.hud)).toEqual({ level: 1, red: true });
  expect(grid()).not.toBe(calm);
  fill(EE_RED_MS / 2 + 40);
  expect(border()).toEqual([]);
  // Arriving is no trouble: the border goes as it does at a take-back.
  lead(true);
  s.ee = { bits: 3, doing: "To Camp", why: "", at: 3 };
  fill(600);
  s.ee = { bits: 1 | (EE_END_ARRIVED << 2), doing: "", why: "", at: 4 };
  lead(false);
  fill(EE_FADE_MS / 2);
  expect(borderShown(view.hud).red).toBe(false);
  fill(EE_FADE_MS);
  expect(border()).toEqual([]);
});

test("An alarm during a retreat never reports a stop or hides the exit", () => {
  const { view, s, fill, lead } = ledView(390, 844, true);
  lead(true);
  s.ee = { bits: 3 | (EE_END_STOPPED << 2), doing: "Taking you home", why: "", at: 1 };
  fill(400);
  expect(borderShown(view.hud)).toEqual({ level: 1, red: true });
  expect(view.build().find(KEY_EE_STOP)?.interactive).toBe(true);
  fill(EE_RED_MS);
  expect(borderShown(view.hud)).toEqual({ level: 1, red: false });
  lead(false);
  fill(16);
  expect(view.hud.ee).toBe("");
});

test("The owner's project opens a reason independently of Stop on desktop and a narrow phone", () => {
  for (const phone of [false, true]) {
    const { view, s, fill, lead } = ledView(phone ? 390 : 1440, phone ? 810 : 900, phone);
    const w = new BitWriter(512);
    writeEeNews(w, null, null, undefined, { active: true, policy: EE_DEFAULTS, stage: "Stone", guide: {
      view: "map", project: "Workshop", seconds: 14, progress: "Need 3 stone", next: "Roof", reason: "Finish the workshop",
      history: ["Scouted the coast", "Unloaded", "Smelted ingots"], projects: [],
      plan: { now: "Packing", waiting: "3 stone", minutes: 2, recent: [], details: [] },
    } });
    s.ee = { bits: 3, doing: "Walking", why: "", at: 1, more: w.buf.slice(0, w.byteLength) };
    lead(true);
    fill(20);
    const f = view.build(), why = f.find(KEY_EE_WHY)!, stop = f.find(KEY_EE_STOP)!;
    // Closed, it says what he does and nothing of the rest.
    const words = () => f.nodes.slice(0, f.count).filter((n) => n.key > KEY_EE_CARD && n.key <= KEY_EE_CARD + 16).map((n) => n.text);
    expect([f.find(KEY_EE + 1)?.text, words()]).toEqual(["Walking", []]);
    expect(why.x + why.w).toBeLessThanOrEqual(stop.x + .5);
    expect(why.interactive && stop.interactive).toBeTrue();
    if (phone) {
      view.hud.mapSeen = view.hud.frames;
      Object.assign(view.hud.mapBox, { x: 188, y: 12, size: 191 });
      expect(view.build().find(KEY_EE_STOP)!.y).toBeGreaterThan(203);
    }
    expect(EE_CHIP.press(why.key, view.hud as never, {} as never)).toBeTrue();
    view.build();
    expect(words()).toEqual(["For", "Workshop", "Now", "Packing · ~2 min", "Next", "Roof", "Waiting", "3 stone",
      "Why", "Finish the workshop", "Earlier", "Scouted the coast", "Unloaded", "Smelted ingots"]);
    const card = f.find(KEY_EE_CARD)!;
    expect(card.x >= 0 && card.x + card.w <= f.width).toBeTrue();
    // It closes by itself, as a hand that plays has no time to.
    fill(EE_CARD_MS + 16);
    view.build();
    expect(words()).toEqual([]);
  }
});

test("the saw reports available cuts, motor state and controls", () => {
  const d = direct(1280, 720), s = d.session, reg = s.registry;
  const inv = s.inventory = new Inventory(1 + GEAR_SLOTS, 1);
  s.held = 0;
  s.own.held = reg.index.get("core:tek_chainsaw")!;
  inv.set(inv.hotbar, s.own.held, 1, 0, 2000, 0);
  inv.set(0, reg.index.get("core:element")!, 2, 0, 0, 0);
  inv.setGear(inv.hotbar, reg.index.get("core:element_shard")!, 38, 0);
  s.own.act = ACT_RELOAD;
  sawHud.fill(d.hud, s);
  expect(d.build().find(KEY_SAW + 3)?.text).toBe("238 CUTS");
  expect(d.build().find(KEY_SAW + 2)?.text).toBe("TEK SAW   /   IDLE");
  s.own.act = ACT_SWING;
  sawHud.fill(d.hud, s);
  const f = d.build();
  expect(f.find(KEY_SAW + 2)?.text).toBe("TEK SAW   /   CUTTING");
  expect(f.nodes.slice(0, f.count).some(n => n.text === "R  Motor      Hold LMB  Cut")).toBe(true);
});
