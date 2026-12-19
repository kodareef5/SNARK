// Sir. EE’s field menu sends the same orders as chat.

import { expect, test } from "bun:test";
import { CORE_CONTENT } from "../../content/core.ts";
import { HudModel } from "../../client/core/hud.ts";
import type { EeTold } from "../../client/core/led-load.ts";
import type { PinView } from "../../client/core/pins.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { EE_ROW_MANUAL, EE_ROW_GATHER, EE_ROW_GO, EE_ROW_STOP, EE_ROW_STORE, EE_ROW_BUILD, EE_ROW_MAKE, EE_SAID_TICKS, KEY_EE_BACK, KEY_EE_CLOSE, KEY_EE_PLACE, KEY_EE_ROW, KEY_EE_SAYS, KEY_EE_SCREEN, KEY_EE_TITLE, type EeScreen } from "../../client/core/ui/ee-screen.ts";
import { KEY_FIELD_LEAF, type FieldDock } from "../../client/core/ui/field-dock.ts";
import { FIELD_EE, installFieldIcons } from "../../client/core/ui/field-icons.ts";
import { canvasHeight, type UiNode } from "../../client/core/ui/nodes.ts";
import { buildPins, pressPins } from "../../client/core/ui/pins-panel.ts";
import "../../client/core/ui/play-screens.ts";
import type { MapScreen } from "../../client/core/ui/screens.ts";
import { playScreens } from "../../client/core/ui/screens-load.ts";
import * as touchLayer from "../../client/core/ui/touch.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { EE_DEFAULTS, EE_JOB_NONE, EE_JOB_WOOD, EE_OP_ORDER, EE_OP_CALL, EE_OP_DISMISS, EE_OP_STOP, readEeNews, readPolicy, writeEeNews, writePolicy, type EeJob, type EeNews } from "../../shared/net/ee.ts";
import * as P from "../../shared/net/protocol.ts";
import { emptyAirSupport } from "../../shared/sim/air-support.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";

const reg = compileContent(CORE_CONTENT).registry!;

/** An order as the server reads it (server/ee/orders.ts). */
interface Order { op: number; request?: string }

function readOrder(r: BitReader): Order {
  const op = r.bits(4);
  const order = op === EE_OP_ORDER ? { op, request: r.string(128) } : { op };
  expect(r.overflow).toBe(false);
  return order;
}

const pin = (id: number, x: number, z: number, label: string, kind = 0): PinView => ({ id, kind, shared: true, mine: true, author: "", x, z, radius: 3, priority: 0, pull: 0, at: 0, expires: 0, label });

/** A survivor at (100, 100), the interface, and the orders its screen sends. */
function player(size: { width: number; height: number } | null = null, touch = false) {
  const ui = new Ui(), hud = new HudModel(), sent: Order[] = [], heard: string[] = [];
  const session = {
    state: "active", sessionState: P.SESSION_ALIVE, name: "Ada", log: [] as { channel: number; text: string }[], logVersion: 0, markers: [], tamed: [], pins: [] as PinView[],
    own: { x: 100, y: 0, z: 100, mflags: 0 }, airSupport: emptyAirSupport(), ownKind: reg.index.get("core:survivor")!, serverTick: 1000, tickClock: 1000, play: { on: false, armed: false },
    progress: { engrams: [] as number[], level: 50, engramPoints: 120 }, inventory: null,
    tribe: { team: 0, name: "", rank: 0 }, ee: null as EeTold | null,
    command: (kind: number, body: (w: BitWriter) => void) => {
      expect(kind).toBe(P.CMD_EE);
      const w = new BitWriter(64);
      body(w);
      sent.push(readOrder(new BitReader(w.buf.slice(0, w.byteLength))));
      return sent.length;
    },
  };
  ui.registry = reg;
  ui.inputDevice = touch ? 2 : 0;
  ui.hear = (cue) => heard.push(cue);
  for (let i = 0; i < HOTBAR_SLOTS; i++) hud.hotbar.push({ label: "", tint: -1, number: "" });
  let aspect = 16 / 9;
  if (size) {
    ui.canvasHeight = canvasHeight(size.width, size.height);
    ui.frame.unit = size.height / ui.canvasHeight;
    aspect = size.width / size.height;
  }
  const s = session as unknown as ClientSession;
  const draw = () => ui.build(aspect, hud, s);
  draw();
  const ee = () => ui.screen<EeScreen>("ee");
  const nodes = () => ui.frame.nodes.slice(0, ui.frame.count).filter((n) => n.owner === ui.screens.indexOf(ee()));
  const node = (k: number): UiNode | undefined => nodes().find((n) => n.key === k);
  const key = (code: string) => { ui.key(code, true, false, s); ui.key(code, false, false, s); draw(); };
  const click = (k: number) => { ui.pointer(0, k, 0, 0, 0, s, touch ? 1 : 0); draw(); };
  /** What OWN_EE tells: out 1, leading 2, how the last lead ended in the next two bits. */
  const tell = (bits: number, doing = "", why = "", job: EeJob | null = null, home: { x: number; z: number } | null = null, work?: EeNews["work"], pilot?: EeNews["pilot"]) => {
    const w = new BitWriter(256);
    writeEeNews(w, job, home, work, pilot);
    session.ee = { bits, doing, why, at: session.tickClock, kind: job?.kind ?? EE_JOB_NONE, more: w.buf.slice(0, w.byteLength) };
    draw();
  };
  /** The server's notice, then its answer to the last order. */
  const answer = (code: number, words = "") => {
    if (words !== "") { session.log.push({ channel: P.TEXT_NOTICE, text: words }); session.logVersion++; }
    ui.results(sent.length, code);
    draw();
  };
  const says = () => [node(KEY_EE_SAYS)!.text, node(KEY_EE_SAYS + 1)!.text];
  /** The head's two lines as one. */
  const said = () => says().join(" ").trim();
  const rows = (from = KEY_EE_ROW) => nodes().filter((n) => n.key >= from && n.key < from + 20).map((n) => n.label);
  const open = () => { key("Comma"); key("Digit2"); };
  const choose = (...keys: number[]) => { for (const n of keys) key("Digit" + n); };
  return { ui, choose, session, sent, heard, draw, ee, nodes, node, key, click, tell, answer, says, said, rows, open };
}

test("The second field menu entry opens Sir. EE and leaves movement keys free", () => {
  const p = player();
  installFieldIcons(p.ui.frame, { icons: "field-icons.webp", ee: "field-ee.webp" });
  p.key("Comma");
  const dock = p.ui.screen<FieldDock>("dock"), f = p.ui.frame;
  expect(dock.page).toBe("emblem");
  expect([f.find(KEY_FIELD_LEAF)!.label.startsWith("Build"), f.find(KEY_FIELD_LEAF + 1)!.label, f.find(KEY_FIELD_LEAF + 1 + 600)!.text, f.find(KEY_FIELD_LEAF + 2)!.label]).toEqual([true, "Sir. EE · Autopilot", "2", "Inventory"]);
  expect([f.find(KEY_FIELD_LEAF + 2 + 300) !== null, f.find(KEY_FIELD_LEAF + 1 + 300)?.image, f.find(KEY_FIELD_LEAF + 1 + 400)!.text]).toEqual([true, FIELD_EE.image, "Sir. EE"]);
  p.key("Digit2");
  expect([dock.isOpen(), p.ee().isOpen(), p.node(KEY_EE_TITLE)!.text]).toEqual([false, true, "Sir. EE"]);
  expect(p.nodes().some(n => n.image === FIELD_EE.image)).toBe(true);
  // The body is still played behind it, and only the mouse is freed.
  expect([p.ui.playingField, p.ui.wantsPointerLock, p.ui.captureKeyboard]).toEqual([true, false, false]);
  expect(p.ui.frame.panelPage).toMatchObject({ id: "ee", nonmodal: true });
  p.key("Escape");
  expect(p.ee().isOpen()).toBe(false);
  // A press on the world shuts it too, and takes the press.
  p.open();
  expect([p.ui.fieldPress(0), p.ee().isOpen()]).toEqual([true, false]);
  expect(p.sent).toEqual([]);
});

test("The first page shows autopilot and keeps manual travel preferences", () => {
  const p = player();
  p.open();
  expect(p.rows().map(r => r.split(" · ")[0])).toEqual(["Start autopilot", "Survival…", "Gathering & supplies…", "Building…", "Travel…", "Manual orders…", "Options…"]);
  expect(p.says()).toEqual(["Set permissions or choose a manual order", "Press WASD or Space to take over"]);
  p.choose(7, 5);
  expect(p.sent).toEqual([{ op: EE_OP_CALL }]);
  p.answer(P.RESULT_OK);
  p.tell(1);
  p.open();
  expect(p.says()[0]).toEqual("At your service");
  p.key("ArrowUp");
  p.key("Enter");
  p.key("ArrowDown");
  p.key("ArrowDown");
  p.key("Enter");
  expect([p.ui.settings.eeWalk, p.rows(KEY_EE_PLACE)[2], p.sent.length]).toEqual([true, "Manual trips · Walk only", 1]);
  const next = player();
  next.ui.settings.restoreInterface(p.ui.settings.interfacePreferences());
  expect(next.ui.settings.eeWalk).toBe(true);
  p.choose(1);
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "home here" });
  p.answer(P.RESULT_OK);
  expect(p.ee().isOpen()).toBe(false);
  p.open();
  p.tell(3, "Chopping wood · trip 3", "", { kind: EE_JOB_WOOD, runs: true, trips: 2, stored: 469, ago: 0, why: "" }, { x: 130, z: 140 });
  expect(p.says()).toEqual(["Chopping wood · trip 3", "469 stored · Press WASD or Space to take over"]);
  expect(p.rows()[0]).toBe("Stop · Take control");
  expect(p.node(KEY_EE_ROW)!.panelClass).toContain("ee-stop");
  p.choose(1);
  expect([p.sent.at(-1), p.ee().isOpen()]).toEqual([{ op: EE_OP_STOP }, true]);
  p.answer(P.RESULT_OK);
  p.tell(1, "", "", null, null, { queue: ["Gather wood 40/100"], carrier: "", note: "Paused" });
  expect(p.rows()[7]).toBe("Resume · Gather wood 40/100");
  expect(p.rows()[8]).toContain("Queue (1)");
  expect(p.node(KEY_EE_ROW)!.panelClass).not.toContain("ee-stop");
  p.choose(8);
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "resume" });
  p.answer(P.RESULT_OK);
  p.open();
  p.choose(7, 5);
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_DISMISS });
  expect(p.ui.key("Digit9", true, false, p.session as unknown as ClientSession)).toBe(true);
  expect(p.ui.key("Space", true, false, p.session as unknown as ClientSession)).toBe(false);
});

test("The most recent trip or job supplies the status and tally", () => {
  const p = player();
  p.open();
  p.tell(3, "To Camp");
  expect(p.says()).toEqual(["Leading you to Camp", "Press WASD or Space to take over"]);
  p.tell(1 | (P.EE_END_STOPPED << 2), "", "he found no way there");
  p.session.tickClock += 40 * TICK_RATE;
  p.draw();
  expect(p.says()).toEqual(["Stopped 40 s ago · he found no way there", "You’re in control"]);
  // A job that is over says what it did; the seconds since are the server's and the page's own.
  p.tell(1, "", "", { kind: EE_JOB_WOOD, runs: false, trips: 6, stored: 2140, ago: 100, why: "the box is full" });
  p.session.tickClock += 80 * TICK_RATE;
  p.draw();
  expect(p.says()).toEqual(["Stopped 3 min ago · the box is full", "6 trips, 2,140 stored"]);
  // A trip that stopped since is the newer news.
  p.tell(1 | (P.EE_END_STOPPED << 2), "", "you are seated", { kind: EE_JOB_WOOD, runs: false, trips: 6, stored: 2140, ago: 900, why: "the box is full" });
  expect(p.says()[0]).toBe("Stopped 0 s ago · you are seated");
});

test("Trip pages keep home and aim around pins in distance order", () => {
  const p = player();
  p.session.pins.push(pin(1, 100, 400, "Far grove", 3), pin(2, 110, 100, "Camp"), pin(3, 100, 160, "", 1), pin(4, 1300, 100, "Ridge", 4));
  p.tell(1, "", "", null, { x: 130, z: 140 });
  p.open();
  p.choose(6);
  expect(p.rows(KEY_EE_PLACE)[EE_ROW_GO]).toBe("Take me to… · 4 pins · Home · Where I look");
  p.key("Digit5");
  expect([p.ee().list, p.node(KEY_EE_TITLE)!.text]).toEqual([0, "Take me to…"]);
  expect(p.rows(KEY_EE_PLACE)).toEqual(["Home · 50 m", "Camp · Go · 10 m", "Danger pin · 60 m", "Far grove · Supply · 300 m", "Ridge · Meet · 1.2 km", "Where I look · Within 300 m"]);
  // Each row sends its place with the walk switch as it stands; the server's yes shuts the screen.
  p.key("Digit1");
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "go home" });
  p.answer(P.RESULT_DENIED);
  p.ui.settings.eeWalk = true;
  p.key("Digit4");
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "walk #1" });
  p.answer(P.RESULT_DENIED);
  p.key("ArrowUp");
  p.key("Enter");
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "walk #3" });
  p.answer(P.RESULT_DENIED);
  p.click(KEY_EE_PLACE + 5);
  expect([p.sent.at(-1), p.ee().isOpen()]).toEqual([{ op: EE_OP_ORDER, request: "walk look" }, true]);
  p.answer(P.RESULT_OK);
  expect(p.ee().isOpen()).toBe(false);
  // Escape in the list goes back to his rows, on the row that opened it; again, it shuts.
  p.open();
  p.choose(6, 5);
  p.key("Escape");
  expect([p.ee().isOpen(), p.ee().list, p.ee().row]).toEqual([true, 0, EE_ROW_GO]);
  // More pins than a page holds: the arrows and the buttons turn the page, and the fixed rows stay.
  for (let i = 0; i < 20; i++) p.session.pins.push(pin(10 + i, 100, 500 + i * 10, `Post ${i}`));
  p.key("Enter");
  const first = p.rows(KEY_EE_PLACE), per = first.length - 2;
  expect(per).toBeGreaterThan(1);
  expect(per).toBeLessThan(8);
  expect([first[0], first[1], first.at(-1), p.node(KEY_EE_BACK + 2)!.text]).toEqual(["Home · 50 m", "Camp · Go · 10 m", "Where I look · Within 300 m", `1 / ${Math.ceil(24 / per)}`]);
  p.key("ArrowRight");
  const second = p.rows(KEY_EE_PLACE);
  expect([p.ee().list, second[0], second.at(-1), second.includes("Camp · Go · 10 m")]).toEqual([1, "Home · 50 m", "Where I look · Within 300 m", false]);
  p.click(KEY_EE_BACK + 1);
  expect(p.ee().list).toBe(0);
  p.click(KEY_EE_BACK + 3);
  p.click(KEY_EE_BACK + 3);
  expect(p.ee().list).toBe(2);
  // The second pin of the third page, by its digit.
  p.key("Digit3");
  const nearest = [2, 3, 1, ...Array.from({ length: 20 }, (_, i) => 10 + i), 4];
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "walk #" + nearest[2 * per + 1]! });
  p.click(KEY_EE_BACK);
  p.click(KEY_EE_BACK);
  expect(p.ee().list).toBe(-1);
});

test("The menu stays open and explains a refusal in the server’s words", () => {
  const p = player();
  p.tell(1, "", "", null, { x: 130, z: 140 });
  p.open();
  p.choose(6, 4, 1);
  p.answer(P.RESULT_DENIED, "Sir. EE cannot lead you: you are seated");
  expect([p.ee().isOpen(), p.says()[0], p.node(KEY_EE_SAYS)!.panelClass, p.heard.includes("error")]).toEqual([true, "Sir. EE cannot lead you: you are seated", "panel-label station-short ee-info", true]);
  p.session.tickClock += EE_SAID_TICKS - 1;
  p.draw();
  expect(p.says()[0]).toBe("Sir. EE cannot lead you: you are seated");
  p.session.tickClock += 2;
  p.draw();
  expect(p.says()[0]).toBe("Use your tribe’s nearby storage.");
  // The answer may come before its words do: the head has them once they have come.
  p.choose(1);
  p.ui.results(p.sent.length, P.RESULT_DENIED);
  p.draw();
  expect(p.says()[0]).toBe("Sir. EE cannot do that now");
  p.session.log.push({ channel: P.TEXT_GLOBAL, text: "Bo: hello" }, { channel: P.TEXT_NOTICE, text: "that is no storage box" });
  p.session.logVersion += 2;
  p.draw();
  expect(p.says()[0]).toBe("that is no storage box");
  // A notice from before the order is not its answer, and another command's answer is not his.
  p.session.tickClock += EE_SAID_TICKS + 1;
  p.choose(1);
  p.ui.results(p.sent.length + 7, P.RESULT_DENIED);
  p.draw();
  expect(p.says()[0]).toBe("Waiting for Sir. EE…");
});

test("Sir. EE keeps focus while the menu loads", async () => {
  const code = playScreens.code!;
  try {
    playScreens.code = null;
    const p = player();
    p.open();
    expect([p.ee().isOpen(), p.node(KEY_EE_SCREEN + 1)!.text, p.ee() instanceof code.EeScreen]).toEqual([true, "Opening Sir. EE…", false]);
    // The stand-in holds the focus the screen will show.
    p.ee().row = EE_ROW_STORE;
    await Bun.sleep(0);
    p.draw();
    expect([p.ee() instanceof code.EeScreen, p.ee().isOpen(), p.node(KEY_EE_TITLE)!.text, p.node(KEY_EE_ROW + EE_ROW_STORE)!.panelClass]).toEqual([true, true, "Sir. EE", "panel-action panel-selected panel-menu-row"]);
    // Escape shuts the card too.
    playScreens.code = null;
    const q = player();
    q.open();
    q.key("Escape");
    expect(q.ee().isOpen()).toBe(false);
  } finally {
    playScreens.code = code;
  }
});

test("The touch wheel uses Sir. EE's portrait even without the other sheets", () => {
  const p = player({ width: 390, height: 844 }, true);
  p.ui.layer = touchLayer;
  const f = p.ui.frame;
  installFieldIcons(f, { ee: "field-ee.webp" });
  p.draw();
  expect(f.find(KEY_FIELD_LEAF + 1 + 300)?.image).toBe(FIELD_EE.image);
  expect(f.images[FIELD_EE.image]?.url).toBe("field-ee.webp");
});

test("Every row fits a thumb and keeps its note clear of its label", () => {
  for (const [width, height, touch] of [[1440, 900, false], [390, 844, true]] as const) {
    for (const listed of [false, true]) {
      const p = player({ width, height }, touch), where = `${width} by ${height}${listed ? ", places" : ""}`;
      for (let i = 0; i < 5; i++) p.session.pins.push(pin(1 + i, 100, 150 + i * 40, ["Camp", "North gate of the old harbour wall", "Grove", "", "Dock"][i]!, i));
      p.tell(3, "Carrying 1,240 wood home", "", { kind: EE_JOB_WOOD, runs: true, trips: 2, stored: 469, ago: 0, why: "" }, { x: 2130, z: 1140 }, { queue: ["Gather wood"], carrier: "", note: "" });
      p.ee().show();
      p.draw();
      if (listed) { p.click(KEY_EE_ROW + EE_ROW_MANUAL); p.click(KEY_EE_PLACE + EE_ROW_GO); }
      const f = p.ui.frame, from = listed ? KEY_EE_PLACE : KEY_EE_ROW;
      const buttons = p.nodes().filter((n) => n.key >= from && n.key < from + 20);
      expect(buttons.length, where).toBe(listed ? 7 : 8);
      for (const b of buttons) {
        expect(b.h * f.unit, where).toBeGreaterThanOrEqual(44);
        // A digit by keys, none by touch.
        expect(/^\d   /.test(b.text), `${where} ${b.text}`).toBe(!touch);
        const note = p.node(b.key + 20);
        if (note) expect(note.x >= b.x && note.x + note.w <= b.x + b.w && note.y >= b.y && note.y + note.h <= b.y + b.h, `${where} ${note.text}`).toBe(true);
      }
      for (const n of p.nodes()) expect(n.x >= f.left && n.x + n.w <= f.width - f.right + 0.01 && n.y >= 0, `${where} key ${n.key}`).toBe(true);
      // By touch nothing is lit as the keys' focus.
      expect(buttons.some((b) => b.panelClass!.includes("panel-selected")), where).toBe(!touch);
    }
  }
});

test("Gather can repeat at a pin and removed pins keep their digits", () => {
  const p = player();
  p.session.pins.push(pin(37, 100, 170, "Grove"), pin(41, 110, 100, "Dock"));
  p.tell(1, "", "", null, { x: 100, z: 103 });
  p.open();
  p.choose(6, 1, 2, 5);
  expect(p.node(KEY_EE_TITLE)?.text).toBe("Work site");
  expect(p.rows(KEY_EE_PLACE)).toEqual(["Home · Search from home", "Here · Where I stand", "Grove · 70 m", "Dock · 10 m"]);
  p.session.pins.pop();
  p.draw();
  expect(p.node(KEY_EE_PLACE + 3)?.interactive).toBe(false);
  p.choose(4, 3, 1, 1);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "gather wood at #37" }]);
  p.answer(P.RESULT_OK);
  expect(p.ee().isOpen()).toBe(false);
});

test("A late reply leaves a reopened menu on Stop while Sir. EE leads", () => {
  const p = player();
  p.open();
  p.choose(6, 5, 1);
  p.click(KEY_EE_CLOSE);
  expect(p.ee().isOpen()).toBe(false);
  p.tell(3, "To camp");
  p.open();
  p.answer(P.RESULT_OK);
  expect([p.ee().isOpen(), p.ee().row]).toEqual([true, EE_ROW_STOP]);
  p.key("Enter");
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_STOP });
});

test("An arrival takes precedence over the previous job", () => {
  const p = player();
  p.open();
  p.tell(1 | (P.EE_END_ARRIVED << 2), "", "", { kind: EE_JOB_WOOD, runs: false, trips: 2, stored: 345, ago: 60, why: "the box is full" });
  expect(p.says()).toEqual(["You’ve arrived", "You’re in control"]);
});

test("A later map pin respects walk mode and a refusal keeps the map open", () => {
  const p = player(), s = p.session as unknown as ClientSession;
  const map = p.ui.screen<MapScreen>("map"), f = p.ui.frame;
  for (let i = 1; i <= 9; i++) p.session.pins.push(pin(i, 100, 110 + i, `Camp ${i}`));
  map.show();
  map.mode = "mark";
  buildPins(f, s, map.pins, 10, 10, 400, "");
  const controls = f.nodes.slice(0, f.count);
  const take = controls.find((n) => n.label === "Sir. EE · Take me to Camp 1")!;
  expect(controls.filter((n) => n.key === take.key)).toHaveLength(1);
  expect(pressPins(take.key, s, map.pins, true)).toBe(true);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "walk #1" }]);
  p.answer(P.RESULT_DENIED);
  expect(map.isOpen()).toBe(true);
  expect(map.pins.note).toContain("Sir. EE");
});

test("Manual orders gather 100 wood and empty the pack on a phone", () => {
  const p = player({ width: 390, height: 844 }, true);
  p.session.pins.push(pin(6, 150, 100, "Creek"));
  p.ee().show();
  p.draw();
  p.click(KEY_EE_ROW + EE_ROW_MANUAL);
  p.click(KEY_EE_PLACE + EE_ROW_GATHER);
  p.click(KEY_EE_PLACE + 1);
  expect(p.rows(KEY_EE_PLACE).map(r => r.split(" · ")[0])).toEqual(["Until I stop him", "100", "500", "1,000", "Somewhere else…"]);
  p.click(KEY_EE_PLACE + 1);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "gather wood 100" }]);
  p.answer(P.RESULT_OK);
  expect(p.ee().isOpen()).toBe(false);
  p.ee().show();
  p.draw();
  p.click(KEY_EE_ROW + EE_ROW_MANUAL);
  p.click(KEY_EE_PLACE + EE_ROW_STORE);
  p.click(KEY_EE_PLACE);
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "store" });
});

test("Make shows the tool bill and orders two picks", () => {
  const p = player();
  p.open();
  p.click(KEY_EE_ROW + EE_ROW_MANUAL);
  p.click(KEY_EE_PLACE + EE_ROW_MAKE);
  p.choose(1);
  expect(p.node(KEY_EE_TITLE)?.text).toBe("Review order");
  expect(p.said()).toContain("Stone pick");
  expect(p.rows(KEY_EE_PLACE).some(r => /stone.*batch/i.test(r))).toBe(true);
  p.choose(2);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "make 2 core:pick" }]);
  p.answer(P.RESULT_OK);
  p.open();
  p.choose(6, 2, 2);
  expect(p.rows(KEY_EE_PLACE)[0]).toContain("Learn for 3 pts");
  expect(p.rows(KEY_EE_PLACE).some(r => r.includes("Stone hatchet · 3 pts"))).toBe(true);
  p.choose(1);
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "make 1 core:hatchet" });
});

test("Recipes and builds lead back to their jobs and show the house estimate", () => {
  const p = player();
  p.open();
  p.choose(6, 2, 3);
  expect(p.node(KEY_EE_TITLE)?.text).toBe("Recipes");
  p.key("Digit1");
  expect(p.rows(KEY_EE_PLACE).length).toBeGreaterThan(0);
  for (let i = 0; i < 3; i++) p.key("Escape");
  expect(p.ee().row).toBe(EE_ROW_MAKE);
  p.choose(3);
  expect(p.rows(KEY_EE_PLACE)[0]).toContain("2×2 wood home");
  expect(p.rows(KEY_EE_PLACE)[1]).toContain("2×2 stone home");
  p.choose(1);
  expect(p.said()).toContain("2×2 wood home");
  expect(p.rows(KEY_EE_PLACE)[0]).toContain("Learn for 30 pts");
  expect(p.rows(KEY_EE_PLACE).some(r => /Storage box · 6 pts/.test(r))).toBe(true);
  expect(p.sent).toHaveLength(0);
  p.key("Escape");
  p.key("Escape");
  expect(p.ee().row).toBe(EE_ROW_BUILD);
  p.choose(3, 1, 1);
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "build wood" });
});

test("Build offers a first box and a single order through metal", () => {
  const p = player();
  p.open();
  p.choose(6, 3, 4);
  expect(p.sent.at(-1)?.request).toBe("build box");
  p.answer(P.RESULT_OK);
  p.open();
  p.choose(6, 3, 5, 1);
  expect(p.sent.at(-1)?.request).toBe("build metal");
});

const pilot = { active: false, stage: "", policy: EE_DEFAULTS };
const base = { token: 12345678901, count: 32, x: 1160.1, z: 5768.9 };

test("Pack up waits for a fresh review and Enter defaults to Cancel", () => {
  const p = player();
  p.tell(1, "", "", null, null, undefined, { ...pilot, packup: base });
  p.open();
  p.choose(6, 3, 6);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "packup preview" }]);
  p.answer(P.RESULT_OK);
  expect(p.said()).toContain("Checking");
  p.choose(3);
  p.tell(1, "", "", null, null, undefined, { ...pilot, packup: { ...base, token: 12 } });
  expect(p.says()).toEqual(["32 pieces · X 1160 · Z 5769", "Pick up or demolish for partial materials."]);
  expect(p.rows(KEY_EE_PLACE)).toEqual(["Cancel · Keep this base", "Storage → pack · Stops if full", "Pack up now · Cannot undo"]);
  p.key("Enter");
  expect(p.node(KEY_EE_TITLE)?.text).toBe("Build");
  expect(p.sent).toHaveLength(1);
});

test("Clearing partitions cannot confirm a whole base preview", () => {
  for (const interior of [true, false]) {
    const p = player();
    p.open();
    p.choose(6, 3, 7);
    expect(p.sent.at(-1)?.request).toBe("interior preview");
    p.answer(P.RESULT_OK);
    p.tell(1, "", "", null, null, undefined, { ...pilot, packup: { ...base, interior } });
    if (interior) expect(p.rows(KEY_EE_PLACE)[1]).toContain("Keep storage");
    p.choose(3);
    expect(p.sent).toHaveLength(interior ? 2 : 1);
    if (interior) expect(p.sent.at(-1)?.request).toBe("interior confirm " + base.token);
  }
});

test("A phone sends one pack-up order for the reviewed base", () => {
  const p = player({ width: 360, height: 740 }, true);
  p.ee().show();
  p.draw();
  p.click(KEY_EE_ROW + EE_ROW_MANUAL);
  p.click(KEY_EE_PLACE + EE_ROW_BUILD);
  p.click(KEY_EE_PLACE + 5);
  p.tell(1, "", "", null, null, undefined, { ...pilot, packup: base });
  expect(p.rows(KEY_EE_PLACE)).toHaveLength(1);
  p.answer(P.RESULT_OK);
  expect(p.says()[1]).toContain("partial materials");
  const confirm = p.node(KEY_EE_PLACE + 2)!;
  expect(confirm.label).toContain("Cannot undo");
  expect(confirm.y + confirm.h).toBeLessThan(p.ui.frame.height);
  p.click(KEY_EE_PLACE + 2);
  p.click(KEY_EE_PLACE + 2);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "packup preview" }, { op: EE_OP_ORDER, request: "packup confirm " + base.token }]);
  p.answer(P.RESULT_OK);
  expect(p.ee().isOpen()).toBe(false);
});

test("A different base or an error withdraws confirmation", () => {
  const p = player();
  p.open();
  p.choose(6, 3, 6);
  p.answer(P.RESULT_OK);
  p.tell(1, "", "", null, null, undefined, { ...pilot, packup: base });
  p.tell(1, "", "", null, null, undefined, { ...pilot, packup: { ...base, token: 91, x: 200 } });
  expect(p.said()).toContain("expired");
  p.choose(3, 1, 6);
  p.answer(P.RESULT_OK);
  p.tell(1, "", "", null, null, undefined, { ...pilot, packup: { ...base, token: 92, count: 0, error: "Stand closer to a base." } });
  expect(p.said()).toContain("Stand closer");
  p.choose(3);
  expect(p.sent.map(r => r.request)).toEqual(["packup preview", "packup preview"]);
});

test("Refusing a pack-up order consumes the confirmation", () => {
  const p = player();
  p.open();
  p.choose(6, 3, 6);
  p.answer(P.RESULT_OK);
  p.tell(1, "", "", null, null, undefined, { ...pilot, packup: base });
  p.key("ArrowDown");
  p.key("Enter");
  p.answer(P.RESULT_DENIED, "The base changed.");
  expect(p.said()).toContain("The base changed");
  p.choose(3);
  expect(p.sent).toHaveLength(2);
  expect(p.rows(KEY_EE_PLACE)).toEqual(["Back · Return to Build"]);
});

test("Queued build orders never offer to pack up a base", () => {
  const p = player();
  p.tell(3, "Gathering", "", null, null, { queue: ["Gather all"], carrier: "", note: "" });
  p.open();
  p.choose(8, 1, 3);
  expect(p.node(KEY_EE_TITLE)?.text).toBe("Then · Build");
  expect(p.rows(KEY_EE_PLACE).some(r => r.includes("Pack up"))).toBe(false);
  p.choose(6);
  expect(p.sent).toHaveLength(0);
});

test("A truncated or invalid preview cannot supply a pack-up token", () => {
  const decode = (token: number, cut = 0) => {
    const w = new BitWriter(64);
    writeEeNews(w, null, null, undefined, { ...pilot, packup: { ...base, token } });
    return readEeNews(new BitReader(w.buf.slice(0, w.byteLength - cut)), EE_JOB_NONE);
  };
  expect(decode(0)).toBeNull();
  expect(decode(base.token, 1)).toBeNull();
  expect(decode(base.token)?.pilot?.packup?.token).toBe(base.token);
});

test("The phone lists obelisks by colour and offers two ways to travel", () => {
  const p = player({ width: 390, height: 844 }, true);
  Object.assign(p.session, { world: {
    tideEyes: ["blue", "green", "red"].map(color => ({ name: "Hidden name", x: 1900, z: 100, y: 0, color })),
    landmarks: [{ name: "port_tower", x: 100, z: 300 }],
  } });
  p.session.pins.push(pin(1, 112, 100, "Camp"));
  p.ee().show();
  p.draw();
  p.click(KEY_EE_ROW + EE_ROW_MANUAL);
  p.click(KEY_EE_PLACE + EE_ROW_GO);
  expect(p.rows(KEY_EE_PLACE).slice(0, 4)).toEqual(["Blue Obelisk · 1.8 km", "Green Obelisk · 1.8 km", "Red Obelisk · 1.8 km", "Port Tower · 200 m"]);
  p.click(KEY_EE_PLACE + 1);
  expect(p.node(KEY_EE_TITLE)?.text).toBe("Green Obelisk");
  expect(p.rows(KEY_EE_PLACE)).toEqual(["Automatic · Use allowed transport", "Walk · Stay on foot"]);
  p.click(KEY_EE_BACK);
  expect(p.node(KEY_EE_TITLE)?.text).toBe("Take me to…");
  p.click(KEY_EE_PLACE + 2);
  p.click(KEY_EE_PLACE + 1);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "walk @red" }]);
});

test("A patrol visits selected pins in order and requires two current stops", () => {
  const p = player();
  p.session.pins.push(pin(11, 135, 100, "Home"), pin(13, 150, 110, "Beach"), pin(14, 101, 105, "Gate"));
  p.open();
  p.choose(6, 7, 1, 4, 1);
  expect(p.sent).toHaveLength(0);
  p.choose(2, 3, 2, 2);
  expect(p.rows(KEY_EE_PLACE).slice(1)).toEqual(["Home · Stop 3", "Beach · Stop 2", "Gate · Stop 1"]);
  p.session.pins[1]!.x++;
  p.choose(1);
  expect(p.sent).toHaveLength(0);
  p.choose(3, 1);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "patrol 14 11" }]);
});

test("Patrol keeps selections across phone pages and stops at twelve pins", () => {
  const p = player({ width: 390, height: 844 }, true);
  for (let i = 1; i <= 13; i++) p.session.pins.push(pin(i, i, 100, "Stop " + i));
  p.ee().show();
  p.draw();
  p.click(KEY_EE_ROW + EE_ROW_MANUAL);
  p.click(KEY_EE_PLACE + 6);
  p.click(KEY_EE_PLACE);
  for (let i = 0; i < 3; i++) {
    const n = p.rows(KEY_EE_PLACE).length;
    for (let j = 1; j < n; j++) p.click(KEY_EE_PLACE + j);
    if (!p.node(KEY_EE_BACK + 3)?.interactive) break;
    p.click(KEY_EE_BACK + 3);
  }
  expect(p.rows(KEY_EE_PLACE).at(-1)).toContain("Route full");
  p.click(KEY_EE_PLACE);
  expect(p.sent.at(-1)?.request).toBe("patrol 1 2 3 4 5 6 7 8 9 10 11 12");
});

test("Drop hunts offer flight and require room in home storage", () => {
  const p = player();
  p.open();
  p.choose(6, 7, 2);
  expect(p.said()).toContain("15 minutes");
  expect(p.rows(KEY_EE_PLACE)).toContain("Home storage · Needs free space");
  p.choose(2);
  expect(p.sent.at(-1)?.request).toBe("auto fly on");
  p.answer(P.RESULT_OK);
  p.tell(1, "", "", null, null, undefined, { ...pilot, policy: { ...EE_DEFAULTS, fly: true } });
  expect(p.rows(KEY_EE_PLACE)[1]).toContain("Prefer your flyer");
  p.choose(1);
  expect(p.sent.at(-1)?.request).toBe("hunt drops");
});

test("Checking cars for loot and collecting cars issue distinct manual orders", () => {
  const p = player();
  p.open();
  p.choose(6, 7, 3, 1);
  expect(p.sent.at(-1)?.request).toBe("check cars");
  p.answer(P.RESULT_OK);
  p.open();
  p.choose(6, 7, 4);
  expect(p.said()).toContain("tribe vehicles");
  p.choose(1);
  expect(p.sent.at(-1)?.request).toBe("collect cars");
  p.answer(P.RESULT_OK);
  p.tell(3, "", "", null, null, { queue: ["Gather"], note: "", carrier: "" });
  p.open();
  p.choose(8, 1);
  expect(p.rows(KEY_EE_PLACE).some(r => r.includes("Expeditions"))).toBe(false);
});

test("Car collection can change independently of driving", () => {
  const p = player();
  p.tell(1, "", "", null, null, undefined, pilot);
  p.open();
  p.choose(3);
  expect(p.rows(KEY_EE_PLACE)).toContain("Collect new cars · Off");
  p.choose(7);
  expect(p.sent.at(-1)?.request).toBe("auto collect on");
  p.answer(P.RESULT_OK);
  p.tell(1, "", "", null, null, undefined, { ...pilot, policy: { ...EE_DEFAULTS, collect: true } });
  expect(p.rows(KEY_EE_PLACE)).toContain("Collect new cars · On");
  p.key("Escape");
  p.choose(5);
  expect(p.rows(KEY_EE_PLACE)).toContain("Tribe cars · Off");
});

test("The drop switch reaches the menu and leaves saved pad counts in place", () => {
  const p = player();
  p.tell(1, "", "", null, null, undefined, pilot);
  p.open();
  p.choose(3, 6);
  expect(p.sent.at(-1)?.request).toBe("auto drops off");
  p.answer(P.RESULT_OK);
  p.tell(1, "", "", null, null, undefined, { ...pilot, policy: { ...EE_DEFAULTS, drops: false } });
  expect(p.rows(KEY_EE_PLACE)).toContain("Short drop hunts · Off");
  const w = new BitWriter(64);
  writePolicy(w, EE_DEFAULTS, true);
  w.varint(17);
  const r = new BitReader(w.buf.slice(0, w.byteLength));
  expect(readPolicy(r, true)).toEqual({ ...EE_DEFAULTS, drops: false });
  expect(r.varint()).toBe(17);
});

test("Queue appends a landmark while a direct order starts now", () => {
  const p = player();
  Object.assign(p.session, { world: { tideEyes: [{ name: "Site", x: 120, z: 100, y: 0, color: "green" }] } });
  p.tell(3, "Gathering", "", null, null, { queue: ["Gather all"], carrier: "", note: "" });
  p.open();
  p.choose(8, 1, 5, 1, 1);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "then go @green" }]);
  p.answer(P.RESULT_OK);
  p.open();
  p.choose(6, 5, 1, 1);
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "go @green" });
});

test("Gather everything can repeat here or count an order near home", () => {
  const p = player();
  p.session.pins.push(pin(6, 150, 100, "Creek"));
  p.tell(1, "", "", null, { x: 400, z: 100 });
  p.open();
  p.choose(6, 1, 1, 1);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "gather all" }]);
  p.answer(P.RESULT_OK);
  p.open();
  p.choose(6, 1, 1, 5);
  expect(p.rows(KEY_EE_PLACE).map(r => r.split(" · ")[0])).toEqual(["Home", "Here", "Creek"]);
  p.choose(1);
  expect(p.said()).toContain("128 m");
  p.choose(3);
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "gather all 500 home" });
});

test("Map places keep their keys when sorted and omit obelisk site names", () => {
  const p = player();
  Object.assign(p.session, {
    world: { tideEyes: [{ name: "Hidden", color: "red", x: 100, y: 0, z: 112 }] },
    chartPlaces: [{ name: "Hidden", x: 99, z: 98 }, { name: "Docks", x: 250, z: 100 }, { name: "Park", x: 120, z: 100 }],
  });
  p.open();
  p.choose(6, 5);
  expect(p.rows(KEY_EE_PLACE)).toEqual(["Red Obelisk · 12 m", "Park · 20 m", "Docks · 150 m", "Where I look · Within 300 m"]);
  p.key("Digit2");
  p.key("Digit1");
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "go @map-2" }]);
});

test("Storage finds the assigned carrier, sort and a chosen box site", () => {
  const p = player();
  p.tell(1, "", "", null, null, { queue: [], carrier: "Trike", note: "", engram: "auto" });
  p.session.pins.push(pin(5, 108, 99, "Back hall"));
  p.open();
  p.choose(6, 4, 2);
  expect(p.sent.at(-1)?.request).toBe("store carrier");
  p.answer(P.RESULT_OK);
  p.open();
  p.choose(6, 4, 3);
  expect(p.sent.at(-1)?.request).toBe("sort");
  p.answer(P.RESULT_OK);
  p.open();
  p.choose(6, 4);
  expect(p.rows(KEY_EE_PLACE)[6]).toContain("Remove emptied chests");
  p.choose(7);
  expect(p.sent.at(-1)?.request).toBe("consolidate");
  p.answer(P.RESULT_OK);
  p.open();
  p.choose(6, 4, 5);
  expect(p.sent.at(-1)?.request).toBe("build box");
  p.answer(P.RESULT_OK);
  p.open();
  p.choose(6, 4, 6, 1);
  expect(p.said()).toContain("Back hall");
  p.choose(1);
  expect(p.sent.at(-1)?.request).toBe("add storage at #5");
});

test("A mind wipe explains the reset and keeps the safe choice in focus", () => {
  const p = player();
  p.open();
  p.choose(7, 4);
  expect(p.said()).toContain("autopilot recipes");
  expect(p.rows(KEY_EE_PLACE).map(r => r.split(" · ")[0])).toEqual(["Menu + autopilot", "Menu orders", "Automatic", "Never spend", "Mind wipe…"]);
  p.choose(5);
  expect(p.said()).toContain("24 hours");
  expect(p.said()).toContain("spent stats");
  p.key("Enter");
  expect(p.sent).toEqual([]);
  p.choose(5, 2);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "wipe confirm" }]);
});

test("Review asks before learning and never spends with the option off", () => {
  const p = player();
  p.open();
  p.choose(7, 4, 4);
  expect(p.sent.at(-1)?.request).toBe("engram never");
  p.answer(P.RESULT_OK);
  p.tell(1, "", "", null, null, { queue: [], carrier: "", note: "", engram: "never" });
  p.open();
  p.choose(6, 2, 2);
  expect(p.rows(KEY_EE_PLACE)[0]).not.toContain("Learn for");
  p.choose(2);
  expect(p.sent.at(-1)?.request).toBe("make 2 core:hatchet");
  p.answer(P.RESULT_OK);
  p.tell(1, "", "", null, null, { queue: ["Gather wood"], carrier: "", note: "", approval: "Stone hatchet · 3 points" });
  p.open();
  p.choose(8);
  expect(p.said()).toContain("Stone hatchet · 3 points");
  p.choose(1);
  expect(p.sent.at(-1)?.request).toBe("approve");
});

test("A second spending request cannot take the first one’s approval", () => {
  const p = player({ width: 390, height: 844 }, true);
  const work = { queue: ["Gather wood"], carrier: "", note: "" };
  p.tell(3, "Gathering", "", null, null, { ...work, approval: "Spend 30 points on Wooden foundation, Wooden wall, Wooden door, Wooden ceiling, Storage box?" });
  p.ee().show();
  p.draw();
  expect(p.rows()[0]).toContain("Stop");
  const at = p.rows().findIndex(text => text.startsWith("Review engrams"));
  p.click(KEY_EE_ROW + at);
  const cost = p.rows(KEY_EE_PLACE).slice(2).join(" ");
  expect(cost).toContain("Spend 30 points");
  expect(cost).toContain("Storage box");
  p.tell(3, "Gathering", "", null, null, { ...work, approval: "Spend 6 points on Metal pick?" });
  p.click(KEY_EE_PLACE);
  expect(p.sent).toHaveLength(0);
});

test("Autopilot reports its task and building stage and pauses in one tap", () => {
  const p = player({ width: 390, height: 844 }, true);
  p.ee().show();
  p.draw();
  p.click(KEY_EE_ROW);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "auto" }]);
  p.answer(P.RESULT_OK);
  expect(p.ee().isOpen()).toBe(false);
  p.tell(3, "Stocking stone", "", null, null, undefined, {
    active: true, stage: "Stone 5×5", policy: { ...EE_DEFAULTS, build: true },
  });
  p.ee().show();
  p.draw();
  expect(p.says()).toEqual(["Stocking stone", "Move or tap Stop to take over"]);
  expect(p.rows()[3]).toBe("Building… · Stone 5×5");
  expect(p.rows()[0]).toBe("Pause autopilot · Take control");
  p.click(KEY_EE_ROW);
  expect(p.sent.at(-1)).toEqual({ op: EE_OP_ORDER, request: "auto off" });
});

test("Start honors saved permissions and offers home plus storage separately", () => {
  const p = player();
  const saved = { active: false, stage: "", policy: { ...EE_DEFAULTS, build: false } };
  p.tell(1, "", "", null, null, undefined, saved);
  p.open();
  expect(p.rows().slice(0, 2)).toEqual(["Start autopilot · Building off", "Home + storage · Enable + start"]);
  p.choose(4);
  expect(p.rows(KEY_EE_PLACE)[0]).toBe("Build a home · Off");
  p.key("Escape");
  p.choose(1);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "auto" }]);
  p.answer(P.RESULT_DENIED);
  expect(p.node(KEY_EE_ROW + 9)?.text).toBe("0   Home + storage");
  p.choose(0, 0);
  expect(p.sent.slice(1)).toEqual([{ op: EE_OP_ORDER, request: "auto home" }]);
  p.answer(P.RESULT_OK);
  expect(p.ee().isOpen()).toBe(false);
});

test("A running pilot can build and stock in one tap on a short screen", () => {
  const p = player({ width: 844, height: 390 }, true);
  const work = { queue: ["Gather wood"], carrier: "", note: "" };
  const pilot = { active: true, stage: "", policy: { ...EE_DEFAULTS, build: false }, failures: ["No storage"] };
  p.tell(3, "No storage", "", null, null, work, pilot);
  p.ee().show();
  p.draw();
  expect(p.rows().slice(0, 2)).toEqual(["Pause autopilot · Take control", "Home + storage · Turn on"]);
  const action = p.node(KEY_EE_ROW + 9)!;
  expect(action.y + action.h).toBeLessThan(p.ui.frame.height);
  expect(action.h * p.ui.frame.unit).toBeGreaterThanOrEqual(44);
  p.click(KEY_EE_ROW + EE_ROW_MANUAL);
  expect(p.node(KEY_EE_BACK + 3)?.interactive).toBe(true);
  p.click(KEY_EE_BACK + 3);
  p.click(KEY_EE_BACK);
  p.click(KEY_EE_ROW + 9);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "auto home" }]);
  p.answer(P.RESULT_DENIED);
  expect(p.node(KEY_EE_ROW + 3)?.label).toBe("Building… · Off");
  p.tell(3, "Building", "", null, null, work, { ...pilot, policy: EE_DEFAULTS });
  expect(p.rows().some(r => r.startsWith("Home + storage"))).toBe(false);
});

test("Stock off never promises a delivery and Stop stays available on manual trips", () => {
  const p = player({ width: 360, height: 740 }, true);
  const pilot = { active: false, stage: "", policy: { ...EE_DEFAULTS, stock: false } };
  p.tell(1, "", "", null, null, undefined, pilot);
  p.ee().show();
  p.draw();
  expect(p.rows()[0]).toBe("Start autopilot · Stock off");
  expect(p.node(KEY_EE_ROW + 2)?.label).toContain("Stock off");
  expect(p.node(KEY_EE_ROW + 9)?.text).toBe("Home + storage");
  expect(p.node(KEY_EE_ROW + 29)?.text).toBe("Enable + start");
  p.tell(3, "To camp", "", null, null, undefined, pilot);
  expect(p.rows().some(r => r.startsWith("Home + storage"))).toBe(false);
  p.click(KEY_EE_ROW);
  expect(p.sent).toEqual([{ op: EE_OP_STOP }]);
});

test("A full menu keeps keyboard access to the queue and recent failures", () => {
  const p = player();
  const work = { queue: ["Gather wood"], carrier: "", note: "" };
  const policy = { ...EE_DEFAULTS, build: false, stock: false };
  p.tell(1, "", "", null, null, work, { active: false, stage: "", policy, failures: ["No storage"] });
  p.open();
  expect(p.rows()[0]).toBe("Start autopilot · Build + stock off");
  p.choose(9);
  expect(p.node(KEY_EE_TITLE)?.text).toBe("Queue");
  p.key("Escape");
  expect(p.node(KEY_EE_ROW + 10)?.text).toBe("Recent failures…");
  p.key("ArrowDown");
  p.key("Enter");
  expect(p.node(KEY_EE_TITLE)?.text).toBe("Recent failures");
  expect(p.sent).toHaveLength(0);
});

test("Travel shows current permissions and only the server can change them", () => {
  const p = player();
  p.open();
  p.choose(5);
  expect(p.rows(KEY_EE_PLACE)).toEqual(["Tek suit flight · On", "Tribe cars · Off", "Ground tames · Off", "Flying tames · Off", "Use trusted pads · On", "Teleporters… · Mark safe or avoid"]);
  p.choose(4, 4);
  expect(p.sent).toEqual([{ op: EE_OP_ORDER, request: "auto fly on" }]);
  p.answer(P.RESULT_DENIED);
  expect(p.rows(KEY_EE_PLACE)[3]).toBe("Flying tames · Off");
  p.choose(4);
  p.answer(P.RESULT_OK);
  p.tell(1, "", "", null, null, undefined, { active: false, stage: "", policy: { ...EE_DEFAULTS, fly: true } });
  expect(p.rows(KEY_EE_PLACE)[3]).toBe("Flying tames · On");
  p.choose(4);
  expect(p.sent.at(-1)?.request).toBe("auto fly off");
});

test("Survival, supplies and construction each change one setting", () => {
  const p = player();
  p.open();
  p.choose(2, 1, 2);
  expect(p.sent.at(-1)?.request).toBe("auto food critical");
  p.answer(P.RESULT_OK);
  p.choose(2, 3);
  expect(p.sent.at(-1)?.request).toBe("auto water off");
  p.answer(P.RESULT_OK);
  p.key("Escape");
  p.choose(3, 1);
  expect(p.sent.at(-1)?.request).toBe("auto gather off");
  p.answer(P.RESULT_OK);
  p.key("Escape");
  p.choose(4, 1);
  expect(p.sent.at(-1)?.request).toBe("auto build off");
});

test("Recent failures show complete reasons without sending orders", () => {
  const p = player({ width: 390, height: 844 }, true);
  const failures = ["Stocking stone stopped because every nearby storage box is full.", "No dry landing"];
  p.tell(3, "Checking supplies", "", null, null, undefined, {
    active: true, policy: { ...EE_DEFAULTS }, stage: "", failures,
  });
  p.ee().show();
  p.draw();
  p.click(KEY_EE_ROW + p.rows().findIndex(r => r.startsWith("Recent failures")));
  expect(p.node(KEY_EE_TITLE)?.text).toBe("Recent failures");
  expect(p.rows(KEY_EE_PLACE).join(" ")).toBe("1. " + failures[0] + " 2. " + failures[1]);
  p.click(KEY_EE_PLACE);
  expect(p.sent).toHaveLength(0);
});

test("the teleporter list marks a specific destination after discovery", () => {
  const p = player();
  p.open();
  p.choose(5, 6);
  expect(p.sent.at(-1)?.request).toBe("pads 1");
  p.answer(P.RESULT_OK);
  const pad = { pid: 1099511627779, tribe: false, ready: true, here: false, name: "Harbour" };
  p.tell(0, "", "", null, null, undefined, {
    active: false, stage: "", policy: { ...EE_DEFAULTS }, directory: { page: 0, pages: 1, rows: [{ ...pad, mark: "unknown" }] },
  });
  expect(p.rows(KEY_EE_PLACE)[0]).toBe("Harbour · Public · Unrated");
  p.choose(1, 1);
  expect(p.sent.at(-1)?.request).toBe("pad 1099511627779 safe");
  p.answer(P.RESULT_OK);
  p.tell(0, "", "", null, null, undefined, {
    active: false, stage: "", policy: { ...EE_DEFAULTS }, directory: { page: 0, pages: 1, rows: [{ ...pad, mark: "safe" }] },
  });
  expect(p.rows(KEY_EE_PLACE)[0]).toContain("Safe");
  p.choose(1, 2);
  expect(p.sent.at(-1)?.request).toBe("pad 1099511627779 avoid");
});
