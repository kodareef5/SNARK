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
import "../../client/core/led-late.ts";
import { EE_CHIP, EE_FADE_MS, EE_LIGHTS, EE_LIGHTS_TOUCH, EE_RED_MS, KEY_EE_WASH, borderShown, eeNews } from "../../client/core/hud/ee-late.ts";
import type { HudFill } from "../../client/core/hud/widget.ts";
import { KEY_EE, type EeTold } from "../../client/core/led-load.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BitWriter } from "../../shared/net/codec.ts";
import { EE_JOB_WOOD, writeEeNews } from "../../shared/net/ee.ts";
import { EE_END_ARRIVED, EE_END_STOPPED, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { MF_LED } from "../../shared/sim/character.ts";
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
  const border = () => view.build().nodes.slice(0, view.build().count).filter((n) => n.key >= KEY_EE_WASH && n.key < KEY_EE + 24).map((n) => ({ ...n }));
  return { view, s, fill, lead, border };
}

test("Sir. EE's chip says what he is doing and how to take over, by keys or not, and for ten seconds why he stopped", () => {
  const { view, s, fill, lead } = ledView(1440, 900);
  fill(100);
  expect(view.hud.ee).toBe("");
  // A body led with no word of him, as before his own page is told: the chip has no middle.
  lead(true);
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE is leading · W A S D or Space takes over");
  s.ee = { bits: 3, doing: "To Camp", why: "", at: 1 };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE is leading · To Camp · W A S D or Space takes over");
  fill(16, 1);
  expect(view.hud.ee).toBe("Sir. EE is leading · To Camp · move or jump takes over");
  // The chip is on its glass, top centre, on the canvas.
  const f = view.build(), words = f.find(KEY_EE + 1)!;
  expect([words.text, Math.abs(words.x + words.w / 2 - f.width / 2) < 1, words.y > 0 && words.y < f.height / 4]).toEqual([view.hud.ee, true, true]);
  // The player took the body back: nothing is said of it.
  lead(false);
  s.ee = { bits: 1, doing: "", why: "", at: 2 };
  fill(16);
  expect(view.hud.ee).toBe("");
  // He stopped for a reason of his own, or arrived: that is said for ten seconds.
  s.ee = { bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "he found no way there", at: 3 };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE stopped: he found no way there");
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

test("Sir. EE's chip says the step of a job, and of one that stopped why and what it did", () => {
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
  expect(view.hud.ee).toBe("Sir. EE is leading · Chopping wood · trip 3 · W A S D or Space takes over");
  expect(eeNews(s.ee)).toEqual({ job: { kind: EE_JOB_WOOD, runs: true, trips: 2, stored: 469, ago: 0, why: "" }, home: null });
  s.ee = { bits: 3, doing: "Carrying 212 wood home", why: "", at: 2, kind: EE_JOB_WOOD, more: more(2, 469) };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE is leading · Carrying 212 wood home · W A S D or Space takes over");
  // He stopped it himself: why, and what it did.
  lead(false);
  s.ee = { bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "the box is full", at: 3, kind: EE_JOB_WOOD, more: more(6, 2140, "the box is full") };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE stopped: the box is full · 6 trips, 2,140 stored");
  s.ee = { bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "no wood tool is left", at: 4, kind: EE_JOB_WOOD, more: more(1, 5, "no wood tool is left") };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE stopped: no wood tool is left · 1 trip, 5 stored");
  // A trip that stops later says nothing of a job long over; and a word of him from before he had jobs has none.
  s.ee = { bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "he found no way there", at: 5, kind: EE_JOB_WOOD, more: more(6, 2140, "the box is full", 600) };
  fill(16);
  expect(view.hud.ee).toBe("Sir. EE stopped: he found no way there");
  expect([eeNews(s.ee).job?.ago, eeNews({ bits: 1, doing: "", why: "", at: 6 }), eeNews(null)]).toEqual([600, { job: null, home: null }, { job: null, home: null }]);
});

test("the border comes in 300 ms as he takes the body, lies on the view's edges and leaves its middle clear, and moves", () => {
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
    const nodes = border(), f = view.build(), W = f.width, H = f.height, [wash, ...lights] = nodes;
    expect(lights.length, where).toBe(finger ? EE_LIGHTS_TOUCH : EE_LIGHTS);
    expect(nodes.length, where).toBeLessThanOrEqual(16);
    // The wash is the whole view, at two to three parts in a hundred.
    expect([wash!.x, wash!.y, wash!.w, wash!.h], where).toEqual([0, 0, W, H]);
    expect(wash!.alpha, where).toBeGreaterThanOrEqual(0.02);
    expect(wash!.alpha, where).toBeLessThanOrEqual(0.03);
    for (const n of lights) {
      // Each light's middle is on an edge of the view, and it reaches no further in than a fifth of the shorter side.
      const cx = n.x + n.w / 2, cy = n.y + n.h / 2, onSide = Math.abs(cx) < 0.01 || Math.abs(cx - W) < 0.01, onEnd = Math.abs(cy) < 0.01 || Math.abs(cy - H) < 0.01;
      expect(onSide || onEnd, `${where} key ${n.key}`).toBe(true);
      const reach = onSide && onEnd ? Math.max(n.w, n.h) / 2 : onSide ? n.w / 2 : n.h / 2;
      expect(reach, `${where} key ${n.key}`).toBeLessThanOrEqual(0.2 * Math.min(W, H) + 0.01);
      expect(n.alpha > 0 && n.alpha < 1 && n.tint >= 0, `${where} key ${n.key}`).toBe(true);
    }
    // Every edge has a light on it.
    const on = (edge: (cx: number, cy: number) => boolean): boolean => lights.some((n) => edge(n.x + n.w / 2, n.y + n.h / 2));
    expect([on((_x, y) => y < 0.01), on((x) => x > W - 0.01), on((_x, y) => y > H - 0.01), on((x) => x < 0.01)], where).toEqual([true, true, true, true]);
    // A second on, they have moved, and breathed.
    fill(1000);
    const later = border().slice(1);
    expect(later.filter((n, k) => Math.hypot(n.x - lights[k]!.x, n.y - lights[k]!.y) > 0.5).length, where).toBe(lights.length);
    expect(later.some((n, k) => Math.abs(n.alpha - lights[k]!.alpha) > 0.005), where).toBe(true);
    // Handed back by the player's own key, it goes in 300 ms.
    lead(false);
    fill(EE_FADE_MS + 20);
    expect(border(), where).toEqual([]);
  }
});

test("the border turns red for a second when he stops for trouble, then goes", () => {
  const { view, s, fill, lead, border } = ledView(1440, 900);
  lead(true);
  s.ee = { bits: 3, doing: "To Camp", why: "", at: 1 };
  fill(600);
  const calm = new Set(border().map((n) => n.tint));
  expect(calm.size).toBeGreaterThan(2);
  // The word that he stopped comes a frame before the body's flag: the red second starts at the hand-back.
  s.ee = { bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "he found no way there", at: 2 };
  fill(16);
  lead(false);
  fill(EE_RED_MS / 2);
  const red = new Set(border().map((n) => n.tint));
  expect([red.size, borderShown(view.hud)]).toEqual([1, { level: 1, red: true }]);
  expect(calm.has([...red][0]!)).toBe(false);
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
