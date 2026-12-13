// A device's panel on the client (client/core/ui/device-panel.ts): what each row draws, what each press sends, how a
// new or an empty panel lands, and the use key's words and hold-E menu for a device kind.

import { expect, test } from "bun:test";
import "../../client/core/device-panel-late.ts";
import "../../client/core/fields-late.ts";
import { useWord } from "../../client/core/prompts.ts";
import { ownKinds } from "../../client/core/readers.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { DevicePanel, KEY_DEVICE_ROWS } from "../../client/core/ui/device-panel.ts";
import { K_BUTTON, K_INPUT, UiFrame, baseKey, type UiNode } from "../../client/core/ui/nodes.ts";
import { LateScreen, type ScreenCtx } from "../../client/core/ui/screen.ts";
import { KEY_PIN_BUTTON, KEY_STRUCT_BUTTON, StructMenu, actionsOf } from "../../client/core/ui/structure.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import tekshield from "../../modules/tekshield.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { DEVICE_CLOSE, ROW_BUTTON, ROW_CHOICE, ROW_INPUT, ROW_LIST, ROW_NUMBER, ROW_SWITCH, ROW_TEXT, writePanel, type WirePanel } from "../../shared/net/panel.ts";
import { CMD_STRUCT, OWN_PANEL, RESULT_OK, RESULT_PIN } from "../../shared/net/protocol.ts";
import { STRUCT_DEVICE, STRUCT_LIGHT, STRUCT_LOCK, STRUCT_NAME, STRUCT_PIN, STRUCT_UNLOCK, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { deviceRegistry, setDown } from "../fixtures/device-kinds.ts";
import { flatWorld, wrap } from "../fixtures/world.ts";
import { camp, look, screen, send, shown, tap } from "../kit/kit.ts";

const reg = deviceRegistry();
const REF = 0x10005;

const PANEL: WirePanel = {
  device: 77, ref: REF, title: "Switch box",
  rows: [
    { type: ROW_TEXT, text: "Pressed 3 times" },
    { type: ROW_BUTTON, action: 1, label: "Press", arg: 9, off: false },
    { type: ROW_BUTTON, action: 2, label: "Spent", arg: 0, off: true },
    { type: ROW_SWITCH, action: 3, label: "Light", on: false },
    { type: ROW_CHOICE, action: 4, label: "Colour", options: ["red", "green", "blue"], at: 0 },
    { type: ROW_NUMBER, action: 5, label: "Volume", value: 10, min: 0, max: 10, step: 2 },
    { type: ROW_INPUT, action: 6, label: "Label", value: "box", most: 8 },
    { type: ROW_LIST, action: 7, label: "Pads", items: [{ arg: 40, text: "North", note: "12 m" }, { arg: 41, text: "South", note: "" }] },
  ],
};

interface Sent { action: number; arg: number; text: string; ref: number }

/** A session that keeps what each STRUCT_DEVICE it was asked to send said. */
function fakeSession(): { session: ClientSession; sent: Sent[]; ops: number[]; pins: number[] } {
  const sent: Sent[] = [], ops: number[] = [], pins: number[] = [];
  const session = {
    sessionState: 1, tribe: { team: 0, name: "" },
    command(op: number, args?: (w: BitWriter) => void): number {
      ops.push(op);
      const w = new BitWriter(256);
      args?.(w);
      const r = new BitReader(w.bytes().slice());
      const ref = r.u32(), what = r.u8();
      if (op === CMD_STRUCT && what === STRUCT_DEVICE) sent.push({ ref, action: r.u8(), arg: r.svarint(), text: r.string(256) });
      if (op === CMD_STRUCT && what === STRUCT_USE) pins.push(r.u16());
      return ops.length;
    },
  } as unknown as ClientSession;
  return { session, sent, ops, pins };
}

/** Hands `session` an OWN_PANEL as the server sends it: null for none open. */
function feed(session: ClientSession, p: WirePanel | null): void {
  const inner = new BitWriter(1024);
  if (p) writePanel(inner, p);
  const w = new BitWriter(1100);
  w.blob(p ? inner.bytes() : new Uint8Array(0));
  ownKinds.read(OWN_PANEL, session, new BitReader(w.bytes().slice()));
}

function opened(p: WirePanel = PANEL) {
  const { session, sent, ops } = fakeSession();
  const ctx = { session, inputDevice: 0, focus: 0 } as unknown as ScreenCtx;
  const panel = new DevicePanel();
  feed(session, p);
  expect(panel.absorb(ctx)).toBe(true);
  const f = new UiFrame();
  const draw = (): UiNode[] => {
    f.begin(16 / 9);
    panel.build(f, ctx);
    return f.nodes.slice(0, f.count);
  };
  return { session, sent, ops, ctx, panel, draw, f };
}

/** The row node whose text or label is `text`. */
const node = (nodes: UiNode[], text: string): UiNode => {
  const n = nodes.find((m) => m.key >= KEY_DEVICE_ROWS && (m.text === text || m.label === text));
  if (!n) throw new Error(`no node says ${text}: ${nodes.map((m) => m.text).join(" | ")}`);
  return n;
};

test("each row type draws its text, its control and its value", () => {
  const { draw, panel } = opened();
  const nodes = draw();
  expect(panel.isOpen()).toBe(true);
  expect(nodes.some((n) => n.text === "Switch box")).toBe(true);
  expect(node(nodes, "Pressed 3 times").interactive).toBe(false);
  expect(node(nodes, "Press").kind).toBe(K_BUTTON);
  expect([node(nodes, "Spent").interactive, node(nodes, "Spent").alpha]).toEqual([false, 0.5]);
  expect(node(nodes, "Light: off").text).toBe("Off");
  expect(node(nodes, "red").interactive).toBe(false);
  expect(node(nodes, "10").interactive).toBe(false);
  // At the top of its range a number's "more" is not offered.
  expect(node(nodes, "Volume: more").interactive).toBe(false);
  const field = nodes.find((n) => n.kind === K_INPUT)!;
  expect([field.text, field.label]).toEqual(["box", "Label"]);
  expect(node(nodes, "Pads").interactive).toBe(false);
  expect(node(nodes, "North · 12 m").interactive).toBe(true);
  expect(node(nodes, "South").interactive).toBe(true);
  for (const n of nodes) expect(baseKey(n.key) >= 44000 && baseKey(n.key) < 44400, `key ${n.key}`).toBe(true);
});

test("each press sends its row's action with what the row should become", () => {
  const { draw, panel, ctx, sent } = opened();
  const press = (text: string): void => void panel.pointer(0, node(draw(), text).key, 0, 0, 0, ctx);
  press("Press");
  press("Spent");
  press("Light: off");
  press("Colour: more");
  press("Colour: less");
  press("Volume: less");
  press("North · 12 m");
  press("South");
  expect(sent).toEqual([
    { ref: REF, action: 1, arg: 9, text: "" },
    { ref: REF, action: 3, arg: 1, text: "" },
    { ref: REF, action: 4, arg: 1, text: "" },
    { ref: REF, action: 4, arg: 2, text: "" },
    { ref: REF, action: 5, arg: 8, text: "" },
    { ref: REF, action: 7, arg: 40, text: "" },
    { ref: REF, action: 7, arg: 41, text: "" },
  ]);
});

test("a switch that is on sends 0, and a number stops at its ends", () => {
  const rows = PANEL.rows.map((r) => (r.type === ROW_SWITCH ? { ...r, on: true } : r.type === ROW_NUMBER ? { ...r, value: 1 } : r));
  const { draw, panel, ctx, sent } = opened({ ...PANEL, rows });
  const press = (text: string): void => void panel.pointer(0, node(draw(), text).key, 0, 0, 0, ctx);
  press("Light: on");
  press("Volume: less");
  press("Volume: more");
  expect(sent.map((s) => [s.action, s.arg])).toEqual([[3, 0], [5, 0], [5, 3]]);
});

test("shield radius reads in metres while a step sends decimetres", () => {
  const { draw, panel, ctx, sent } = opened({ ...PANEL, rows: [
    { type: ROW_NUMBER, action: 2, label: "Radius, dm", value: 75, min: 60, max: 375, step: 15 },
  ] });
  const nodes = draw();
  expect(node(nodes, "Radius (m)").interactive).toBe(false);
  expect(node(nodes, "7.5").interactive).toBe(false);
  panel.pointer(0, node(nodes, "Radius (m): more").key, 0, 0, 0, ctx);
  expect(sent.map(s => [s.action, s.arg])).toEqual([[2, 90]]);
});

test("the field takes typing up to its most and Enter sends it", () => {
  const { draw, panel, ctx, sent } = opened();
  const field = draw().find((n) => n.kind === K_INPUT)!;
  panel.pointer(0, field.key, 0, 0, 0, ctx);
  expect(panel.keyboard()).toBe(true);
  expect(panel.text(field.key, "a long label")).toBe(true);
  expect(draw().find((n) => n.kind === K_INPUT)!.text).toBe("a long l");
  // A key other than Enter or Escape is typing, which the field has.
  expect(panel.key("KeyQ", true, false, ctx)).toBe(false);
  expect(panel.key("Enter", true, false, ctx)).toBe(true);
  expect(sent).toEqual([{ ref: REF, action: 6, arg: 0, text: "a long l" }]);
  expect([panel.keyboard(), panel.isOpen()]).toEqual([false, true]);
});

test("an outside tap dismisses an edited device without submitting its draft", () => {
  const { draw, panel, ctx, sent } = opened();
  const field = draw().find(n => n.kind === K_INPUT)!;
  panel.pointer(0, field.key, 0, 0, 0, ctx);
  panel.text(field.key, "draft");
  expect(panel.typing()).toBe(true);
  panel.dismiss(ctx);
  expect([panel.isOpen(), panel.typing()]).toEqual([false, false]);
  expect(sent).toEqual([{ ref: REF, action: DEVICE_CLOSE, arg: 0, text: "" }]);
});

test("a newer panel of the same device replaces the rows and keeps the typing", () => {
  const { draw, panel, ctx, session } = opened();
  const field = draw().find((n) => n.kind === K_INPUT)!;
  panel.text(field.key, "half");
  feed(session, { ...PANEL, rows: [{ type: ROW_TEXT, text: "Pressed 4 times" }, ...PANEL.rows.slice(1)] });
  expect(panel.absorb(ctx)).toBe(false);
  const nodes = draw();
  expect(nodes.some((n) => n.text === "Pressed 4 times")).toBe(true);
  expect(nodes.some((n) => n.text === "Pressed 3 times")).toBe(false);
  expect(nodes.find((n) => n.kind === K_INPUT)!.text).toBe("half");
  // Another device's panel starts afresh.
  feed(session, { ...PANEL, device: 78 });
  panel.absorb(ctx);
  expect(draw().find((n) => n.kind === K_INPUT)!.text).toBe("box");
});

test("an empty panel closes it without a word to the server", () => {
  const { panel, ctx, session, ops } = opened();
  feed(session, null);
  panel.absorb(ctx);
  expect([panel.isOpen(), ops]).toEqual([false, []]);
});

test("Escape shuts the panel and tells the server", () => {
  const { panel, ctx, sent } = opened();
  expect(panel.key("Escape", true, false, ctx)).toBe(true);
  expect(panel.isOpen()).toBe(false);
  expect(sent).toEqual([{ ref: REF, action: DEVICE_CLOSE, arg: 0, text: "" }]);
});

test("the whole device scrolls and its last row keeps its server action", () => {
  const rows = Array.from({ length: 24 }, (_, i) => ({ type: ROW_BUTTON, action: i, label: `Button ${i}`, arg: i, off: false }) as const);
  const { draw, panel, ctx, f, sent } = opened({ ...PANEL, rows });
  const nodes = draw();
  const last = node(nodes,"Button 23");
  expect(f.panelPage!.bottom).toBeGreaterThan(f.height);
  expect(node(nodes,"Button 0").y).toBeLessThan(last.y);
  panel.pointer(0,last.key,0,0,0,ctx);
  expect(sent.at(-1)?.action).toBe(23);
});

test("a refused press says why on the panel", () => {
  const { draw, panel, ctx } = opened();
  panel.pointer(0, node(draw(), "Press").key, 0, 0, 0, ctx);
  panel.result(1, 9);
  expect(panel.notice).not.toBe("");
  panel.result(1, RESULT_OK);
});

test("the stand-in in SCREENS gives its place to the panel once the code has come", () => {
  const ui = new Ui();
  const { session } = fakeSession();
  const waiting = ui.screen("device");
  expect(waiting).toBeInstanceOf(LateScreen);
  feed(session, PANEL);
  waiting.absorb!({ session, screens: ui.screens } as unknown as ScreenCtx);
  const panel = ui.screen<DevicePanel>("device");
  expect(panel).toBeInstanceOf(DevicePanel);
  expect(panel.absorb({ session } as unknown as ScreenCtx)).toBe(true);
  expect(ui.screens.filter((s) => s.name === "device")).toEqual([panel]);
});

test("a device's tap word is its use word, and a box's is use", () => {
  expect(useWord(reg, reg.index.get("test:switch_box")!)).toBe("open");
  expect(useWord(reg, reg.index.get("test:beacon")!)).toBe("look");
  expect(useWord(reg, reg.index.get("core:storage_large")!)).toBe("use");
  expect(useWord(reg, reg.index.get("core:wall_wood")!)).toBe("");
});

test("a survivor can start the generator and adjust a shield through storage", () => {
  const { h, ada, at } = camp({ screen: true, items: { piece_tek_shield: 1, piece_tek_generator: 1, element: 3 }, host: { modules: [tekshield] } });
  try {
    const gen = setDown(h, ada, "core:piece_tek_generator", -3, 0);
    const ref = setDown(h, ada, "core:piece_tek_shield", 0, 3);
    const view = screen(h, ada), frame = view.app.ui.frame;
    const press = (text: string) => {
      const button = frame.nodes.slice(0, frame.count).find(n => n.interactive && n.text === text);
      expect(button, text).toBeDefined();
      view.app.pointer(0, button!.key, 0, 0, 0);
      view.app.pointer(1, button!.key, 0, 0, 0);
      h.run(300);
    };
    look(h, ada, { x: at.x - 3, y: at.y + 0.75, z: at.z });
    tap(h, view, "KeyE");
    h.run(300);
    expect(ada.station?.ref).toBe(gen);
    press("Load 1 Element");
    press("Turn on");
    expect(ada.station?.kind).toBe(h.reg.index.get("core:tek_generator_lit"));
    tap(h, view, "Escape");
    h.run(300);
    look(h, ada, { x: at.x, y: at.y + 0.75, z: at.z + 3 });
    tap(h, view, "KeyE");
    h.run(300);
    expect(ada.open?.deviceRef).toBe(ref);
    press("Load 1 Element");
    expect(ada.inventory!.total(h.reg.index.get("core:element")!)).toBe(1);
    press("Shield controls");
    const device = view.app.ui.screen<DevicePanel>("device");
    expect(ada.open).toBeNull();
    expect(device.panel?.ref).toBe(ref);
    const radius = () => device.panel!.rows.find(row => row.type === ROW_NUMBER)!;
    const before = radius();
    press("+");
    expect(radius().value).toBe(before.value + before.step);
  } finally {
    h.host.shutdown();
  }
});

test("a powered Tek shield opens storage on tap and controls on hold", () => {
  const { h, ada, at } = camp({ screen: true, rules: { ShieldPowerUpTimeInSeconds: 5 }, items: { piece_tek_shield: 1, piece_tek_generator: 1 }, host: { modules: [tekshield] } });
  try {
    const gen = setDown(h, ada, "core:piece_tek_generator", -3, 0);
    const ref = setDown(h, ada, "core:piece_tek_shield", 0, 3);
    const element = h.reg.index.get("core:element")!;
    h.host.items.mint(h.host.fixtures.ensure(ref), element, 1);
    h.host.items.mint(h.host.fixtures.ensure(gen), element, 1);
    expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(gen), w.u8(STRUCT_LIGHT)))).toBe(RESULT_OK);
    const view = screen(h, ada);
    look(h, ada, { x: at.x, y: at.y + 0.75, z: at.z + 3 });
    tap(h, view, "KeyE");
    h.run(300);
    expect(ada.open?.kind).toBe(h.reg.index.get("core:tek_shield_on"));
    tap(h, view, "Escape");
    h.run(300);
    expect(ada.open).toBeNull();
    view.app.key("KeyE", true);
    h.run(500);
    view.app.key("KeyE", false);
    expect(ada.open).toBeNull();
    expect(shown(view, KEY_STRUCT_BUTTON)).toBe("1  Shield");
    tap(h, view, "Digit1");
    h.run(300);
    const device = view.app.ui.screen<DevicePanel>("device");
    expect(device.panel?.ref).toBe(ref);
    expect(device.mount).toMatch(/^Charging · 0:\d\d remaining$/);
    const clock = device.mount;
    h.run(1200);
    expect(device.mount).not.toBe(clock);
    expect(device.mount).toMatch(/^Charging · 0:\d\d remaining$/);
    const radius = () => device.panel!.rows.find(row => row.type === ROW_NUMBER)!;
    const before = radius();
    expect(before.label).toContain("Radius");
    const frame = view.app.ui.frame;
    view.app.pointer(0, node(frame.nodes.slice(0, frame.count), "+").key, 0, 0, 0);
    h.run(300);
    expect(radius().value).toBe(before.value + before.step);
    h.run(2700);
    expect(device.mount).toBe("");
    expect(device.panel!.rows.find(row => row.type === ROW_TEXT)?.text).toContain("Standing");
  } finally {
    h.host.shutdown();
  }
});

test("the hold-E menu of a device lists its use word, lock, unlock, PIN and name", () => {
  const kind = reg.index.get("test:switch_box")!;
  const actions = actionsOf(reg, kind);
  expect(actions[0]).toBe(STRUCT_DEVICE);
  for (const a of [STRUCT_LOCK, STRUCT_UNLOCK, STRUCT_PIN, STRUCT_NAME]) expect(actions).toContain(a);
  const flat = flatWorld(2), world = wrap(flat.dims, flat.hf, reg);
  const ref = world.structs.add(kind, 20, 1, 20, 0, 7, 800);
  const { session, sent, ops, pins } = fakeSession();
  Object.assign(session, { world });
  const menu = new StructMenu(), f = new UiFrame();
  menu.begin(ref);
  f.begin(16 / 9);
  menu.draw(f, session, reg);
  const labels = f.nodes.slice(0, f.count).filter((n) => n.kind === K_BUTTON).map((n) => n.text);
  expect(labels).toEqual(expect.arrayContaining(["1  Open", expect.stringContaining("Lock it"), expect.stringContaining("Unlock it"), expect.stringContaining("Give it a PIN"), expect.stringContaining("Name it")]));
  menu.choose(actions.indexOf(STRUCT_NAME), session);
  expect([menu.open, menu.pad]).toEqual([true, STRUCT_NAME]);
  menu.dismiss();
  expect([menu.open, menu.pad, ops]).toEqual([true, 0, []]);
  // The use word sends the def's first action; a PIN asked for opens the pad, whose digits go with STRUCT_USE.
  menu.click(KEY_STRUCT_BUTTON, session);
  expect(sent).toEqual([{ ref, action: 0, arg: 0, text: "" }]);
  menu.answer(ops.length, RESULT_PIN, 0, session, ref);
  expect([menu.open, menu.pad]).toEqual([true, STRUCT_USE]);
  for (const d of [1, 2, 3, 4]) menu.click(KEY_PIN_BUTTON + d, session);
  expect([ops, pins]).toEqual([[CMD_STRUCT, CMD_STRUCT], [1234]]);
  expect(menu.open).toBe(false);
});

test("a PIN asked for by a tap of the use key on a device opens the pad", () => {
  const { session } = fakeSession();
  const menu = new StructMenu();
  menu.answer(0, RESULT_PIN, 0, session, REF);
  expect([menu.open, menu.pad, menu.ref]).toEqual([true, STRUCT_USE, REF]);
});
