// The touch layer in a whole HUD: where its zones, cluster, bar and chat box stand at every phone and tablet window,
// either way up, and what two thumbs do with them. The windows and situations are built from the interface's models
// (kit `direct`); whole clients on the harness play through real input, pass the same checks, and show that what the
// models build is, node for node, what the app builds.

import { expect, test } from "bun:test";
import { KEY_TRICKS } from "../../client/core/hud/skate.ts";
import { BOARD_ON } from "../../shared/sim/skate-state.ts";
import { BOARD_ID } from "../../content/vehicles/skateboard.ts";
import { App } from "../../client/core/app.ts";
import { VehicleTelemetry } from "../../client/core/hud/vehicle.ts";
import { KEY_TOUCH_BUTTON, KEY_ZONE_LOOK, KEY_ZONE_MOVE, T_AIM, T_ATTACK, T_BAG, T_CHARACTER, T_CHAT, T_COUNT, T_CANCEL, T_DOWN, T_FOLLOW, T_FOLLOW_ONE, T_HOLD, T_JUMP, T_LOWER, T_MAP, T_MELEE, T_MIC, T_MORE, T_ORBIT, T_PACK, T_PULSE, T_RAISE, T_RELOAD, T_ROLL, T_ROTATE, T_SHIFT, T_SIC, T_SNAP, T_STANCE, T_STAY, T_STAY_ONE, T_USE, T_VIEW, T_VISOR, type TouchTarget } from "../../client/core/touch.ts";
import { KEY_CHAT_OPEN, KEY_CHAT_INPUT, KEY_CHAT_PANEL, KEY_CHAT_ROW, KEY_CHAT_SEND, KEY_CHAT_TAG } from "../../client/core/ui/chat.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { C_INPUT, InputBuffer, TEXT_GLOBAL, TEXT_MOTD, readInputs } from "../../shared/net/protocol.ts";
import { KEY_CONSOLE_INPUT } from "../../client/core/ui/console.ts";
import { KEY_HOTBAR, KEY_MINIMAP, KEY_PROMPT, KEY_VITAL } from "../../client/core/ui/hud.ts";
import { KEY_INV_ACTION, KEY_INV_HALF, KEY_INV_INFO, KEY_INV_SLOT, KEY_INV_USE, type InventoryScreen } from "../../client/core/ui/inventory.ts";
import { V_FOOD, V_HEALTH } from "../../shared/sim/vitals.ts";
import { KEY_MENU, KEY_UNMUTE } from "../../client/core/ui/menu.ts";
import { KEY_MAP_ATLAS, KEY_MAP_IMAGE, KEY_MAP_SURFACE, KEY_MAP_TOOLS } from "../../client/core/ui/screens.ts";
import { K_HOLD, MIN_WIDTH, SCALE_FLOOR, baseKey, textWidth, type UiFrame } from "../../client/core/ui/nodes.ts";
import type { Ui } from "../../client/core/ui/ui.ts";
import { BTN_JUMP, BTN_MELEE, BTN_PRIMARY, BTN_SPRINT, MODE_SWIM } from "../../shared/sim/character.ts";
import { Harness, asShipped } from "../fixtures/net.ts";
import { corePack } from "../fixtures/pack.ts";
import { PHONES, camp, creature, direct, id, nodes, pond, ride, screen, stood, tame, tap, until, vehicle, type Direct, type Phone, type Stood } from "../kit/kit.ts";
import type { MenuScreen } from "../../client/core/ui/menu-screen.ts";
import { askHeavy } from "../../client/core/heavy-load.ts";
import { KEY_SWORD, SWORD_KEYS } from "../../client/core/hud/action.ts";
import { ACT_DRAW, ACT_HOLD, ACT_NONE, ACT_RELOAD } from "../../shared/sim/weapon.ts";
import { HEIGHT_HIGH, POWER_HEIGHT_SHIFT } from "../../shared/sim/wield.ts";
import { lifted } from "../fixtures/greatsword.ts";
import { swordRider } from "../fixtures/sword-hud.ts";
import { movesRegistry } from "../fixtures/sword-moves.ts";
// The touch layer's layout, which a page fetches when a finger is first used; here it is at hand.
import * as layout from "../../client/core/ui/touch.ts";
// Sir. EE's screen and his chip come in late files too.
import "../../client/core/ui/play-screens.ts";
import "../../client/core/led-late.ts";
import { KEY_RAIL_CLOSE } from "../../client/core/ui/screen-rail.ts";
import { KEY_EE_SAYS } from "../../client/core/ui/ee-screen.ts";

const pack = corePack();

/** A phone's client: the last thing used was a finger. */
function phone(h: Harness, name: string): App {
  const app = new App(h.join(name, { latencyMs: 20 }, { manual: true }), h.reg, pack);
  app.ui.inputDevice = 2;
  app.ui.layer = layout;
  return app;
}

function tapLabel(app: App, label: string, step: (ms: number) => void): void {
  const f = app.ui.frame;
  const control = f.nodes.slice(0, f.count).find(n => n.interactive && n.label === label);
  if (!control) throw new Error("Missing touch control " + label);
  const x = control.x + control.w / 2, y = control.y + control.h / 2;
  app.pointer(0, control.key, x, y, 0, 3);
  app.pointer(1, control.key, x, y, 0, 3);
  step(50);
}

function openFieldKit(app: App, run: (ms: number) => void): void {
  // The rim is pulled in, its hub goes back to the families, and the kit stands beside the moves.
  const f = app.ui.frame, rim = f.nodes.slice(0, f.count).find(n => n.interactive && n.label === "Jump");
  if (!rim) throw new Error("Missing the action rim");
  const x = rim.x + rim.w / 2, y = rim.y + rim.h / 2;
  app.pointer(0, rim.key, x, y, 0, 3);
  app.pointer(1, rim.key, x - 60, y, 0, 3);
  run(400);
  for (const label of ["Actions", "Field kit", "Play controls"]) { tapLabel(app, label, run); run(400); }
}

/** A phone's interface at a window, from models. `like` is a client whose level line it shows too. */
function touched([, w, h, insets]: Phone, muted: boolean, as?: Stood, like?: App): Direct {
  const d = direct(w, h, insets, { finger: true, as: as ?? (like ? stood(like) : undefined) });
  d.ui.settings.muted = muted;
  if (like) Object.assign(d.hud.levelBar, like.hud.levelBar);
  return d;
}

/** A frame's nodes and where they stand, whatever their words. */
const boxes = (f: UiFrame): string[] => f.nodes.slice(0, f.count).map((n) => [n.key, n.kind, n.x, n.y, n.w, n.h, n.interactive].join(" "));

/** The layer with a full hand fits the window: inside the screen's edges, finger-sized, nothing stacked. */
function layerFits(ui: Ui, [, w, h, insets]: Phone, where: string): void {
  const f = ui.frame;
  // Never drawn smaller than the floor, and never wider than the window: a phone upright is narrower than 9 to 16.
  expect(h / f.height, where).toBeGreaterThanOrEqual(Math.min(SCALE_FLOOR, w / MIN_WIDTH) - 0.01);
  expect(f.width * (h / f.height), where).toBeLessThanOrEqual(w + 1);
  const unit = h / f.height, [l, t, r, b] = insets.map((v) => v / unit) as [number, number, number, number];
  expect(f.find(KEY_TOUCH_BUTTON + T_USE), where).not.toBeNull();
  for (const which of [T_ATTACK, T_JUMP, T_STANCE, T_VISOR, T_BAG, T_CHARACTER, T_CHAT, T_MAP]) {
    expect(f.find(KEY_TOUCH_BUTTON + which), where).toBeNull();
  }
  expect(f.find(KEY_UNMUTE), where).toBeNull();
  // The zones lie under everything, and cover the canvas between them.
  const move = f.find(KEY_ZONE_MOVE)!, look = f.find(KEY_ZONE_LOOK)!;
  expect([f.nodes[0]!.key, f.nodes[1]!.key, move.x, move.w, look.x + look.w, move.h, look.h], where).toEqual([KEY_ZONE_MOVE, KEY_ZONE_LOOK, 0, look.x, f.width, f.height, f.height]);
  const controls = f.nodes.slice(0, f.count).filter((n) => n.interactive && n.key !== KEY_ZONE_MOVE && n.key !== KEY_ZONE_LOOK);
  for (const n of controls) {
    const at = `${where}: key ${n.key} "${n.label}"`;
    expect(n.x, at).toBeGreaterThanOrEqual(l - 0.01);
    expect(n.y, at).toBeGreaterThanOrEqual(t - 0.01);
    expect(n.x + n.w, at).toBeLessThanOrEqual(f.width - r + 0.01);
    expect(n.y + n.h, at).toBeLessThanOrEqual(f.height - b + 0.01);
    if (n.kind === K_HOLD && n.key >= KEY_TOUCH_BUTTON && n.key < KEY_TOUCH_BUTTON + T_COUNT) expect(Math.min(n.w, n.h), at).toBeGreaterThanOrEqual(44);
    if (n.text) expect(textWidth(n.text, n.style), at).toBeLessThanOrEqual(n.w + 0.01);
  }
  for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
    const p = controls[i]!, q = controls[j]!;
    expect(p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h, `${where}: ${p.key} "${p.label}" over ${q.key} "${q.label}"`).toBe(false);
  }
  // The prompt is offered without its key, the vitals stand clear of the thumbs, and the minimap and hotbar are there.
  expect(f.find(KEY_PROMPT), where).toBeNull();
  expect(f.find(KEY_TOUCH_BUTTON + T_USE)!.label, where).toBe("Ride a raptor with a long name");
  expect(f.find(KEY_VITAL + 1)!.y, where).toBeLessThan(f.height / 3);
  expect(f.find(KEY_MINIMAP) !== null && f.find(KEY_HOTBAR) !== null, where).toBe(true);
}

/** A situation's cluster fits the window: the buttons it has and lacks, inside the edges, a finger's gap apart. */
function clusterFits(ui: Ui, [, , h, insets]: Phone, has: readonly number[], lacks: readonly number[], where: string): void {
  const f = ui.frame, unit = h / f.height, [l, t, r, b] = insets.map((v) => v / unit) as [number, number, number, number];
  for (const k of has) expect(f.find(KEY_TOUCH_BUTTON + k), `${where}: button ${k}`).not.toBeNull();
  for (const k of lacks) expect(f.find(KEY_TOUCH_BUTTON + k), `${where}: button ${k}`).toBeNull();
  for (const k of has) expect(ui.touchShown & (1 << k), `${where}: bit ${k}`).not.toBe(0);
  const controls = f.nodes.slice(0, f.count).filter((n) => n.interactive && n.key !== KEY_ZONE_MOVE && n.key !== KEY_ZONE_LOOK);
  for (const n of controls) {
    const at = `${where}: key ${n.key} "${n.label}"`;
    expect(n.x >= l - 0.01 && n.y >= t - 0.01 && n.x + n.w <= f.width - r + 0.01 && n.y + n.h <= f.height - b + 0.01, at).toBe(true);
    if (n.kind === K_HOLD && n.key >= KEY_TOUCH_BUTTON && n.key < KEY_TOUCH_BUTTON + T_COUNT) expect(Math.min(n.w, n.h), at).toBeGreaterThanOrEqual(44);
    if (n.text) expect(textWidth(n.text, n.style), at).toBeLessThanOrEqual(n.w + 0.01);
  }
  for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
    const p = controls[i]!, q = controls[j]!;
    expect(p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h, `${where}: ${p.key} "${p.label}" over ${q.key} "${q.label}"`).toBe(false);
  }
  // Round buttons keep a finger's gap between them.
  const round = has.map((k) => f.find(KEY_TOUCH_BUTTON + k)!).map((n) => [n.x + n.w / 2, n.y + n.h / 2, n.w / 2] as const);
  if (has.includes(T_VISOR)) {
    const stick = ui.touchPlay!;
    for (const [x, y, radius] of round) {
      const distance = Math.hypot(x - stick.stickX, y - stick.stickY) - radius;
      expect(distance * unit, where).toBeGreaterThanOrEqual(stick.padRadius);
    }
  }
  for (let i = 0; i < round.length; i++) for (let j = i + 1; j < round.length; j++) expect(Math.hypot(round[i]![0] - round[j]![0], round[i]![1] - round[j]![1]) - round[i]![2] - round[j]![2], `${where}: buttons ${has[i]} and ${has[j]}`).toBeGreaterThanOrEqual(3.9);
}

/** The second page's buttons, and those of the first that give way to them. */
const SECOND_PAGE = [[T_ATTACK, T_MORE, T_MELEE, T_VIEW, T_ORBIT, T_FOLLOW, T_STAY, T_SIC], [T_JUMP, T_STANCE, T_AIM, T_RELOAD]] as const;

/** The shut log's lines. */
const chatLog = (f: UiFrame): string[] => f.nodes.slice(0, f.count).filter((n) => n.key >= KEY_CHAT_ROW && n.key < KEY_CHAT_ROW + 14).map((n) => n.text);

/** The open chat box stands at the top, a finger's size, inside the safe edges. */
function chatBoxFits(f: UiFrame, [name, , hh, insets]: Phone): void {
  const field = f.find(KEY_CHAT_INPUT)!, send = f.find(KEY_CHAT_SEND)!, tag = f.find(KEY_CHAT_TAG)!, unit = hh / f.height;
  expect(field.focus, name).toBe(true);
  // The field is in the top half of the screen with room to spare, a finger's height, inside the screen's edges, beside its buttons.
  expect((field.y + field.h) * unit, name).toBeLessThan(hh * 0.45);
  // A finger's height is 44 of the screen's pixels, whatever the frame's unit on that screen.
  expect(Math.min(field.h, send.h, tag.h) * unit, name).toBeGreaterThanOrEqual(44 - 1e-6);
  expect(tag.x >= insets[0]! / unit && send.x + send.w <= f.width - insets[2]! / unit, name).toBe(true);
  expect(tag.x + tag.w <= field.x && field.x + field.w <= send.x, name).toBe(true);
  expect(textWidth(send.text, send.style), name).toBeLessThanOrEqual(send.w);
  expect(f.panelPage?.id).toBe("chat");
  expect(f.nodes.slice(0, f.count).some(n => n.interactive && n.label === "Close radio")).toBe(false);
}

test("the touch layer fits every phone and tablet, either way up", () => {
  for (const window of PHONES) for (const muted of [true, false]) {
    const d = touched(window, muted);
    // What a full hand shows: a weapon loaded, something to use, ten slots.
    d.hud.prompt = "E  ride a raptor with a long name";
    d.hud.ammo = "stone arrow  1 / 1   (24 more)";
    d.hud.cone = 0.05;
    d.build();
    layerFits(d.ui, window, `${window[0]}${muted ? ", muted" : ""}`);
  }
});

test("two thumbs play: the stick walks and sprints, a drag turns, Attack strikes, Jump jumps, and the bar opens the screens", () => {
  const h = new Harness(), app = phone(h, "thumbs");
  const run = (ms: number) => h.run(ms, (now) => app.frame(now, 844, 390));
  run(600);
  const f = app.ui.frame, z = app.session.own.z;
  // Forward on the stick, to its rim: the body walks north and sprints.
  app.pointer(0, KEY_ZONE_MOVE, app.touch.stickX, app.touch.stickY, 0, 1);
  app.pointer(2, KEY_ZONE_MOVE, app.touch.stickX, app.touch.stickY - 70, 0, 1);
  expect([app.controls.moveZ, app.controls.moveX, app.controls.buttons & BTN_SPRINT]).toEqual([1, 0, BTN_SPRINT]);
  run(500);
  expect(app.session.own.z).toBeGreaterThan(z + 1);
  // The other thumb turns the view while the first still walks.
  const yaw = app.controls.yaw;
  app.pointer(0, KEY_ZONE_LOOK, 700, 200, 0, 2);
  app.pointer(2, KEY_ZONE_LOOK, 760, 180, 0, 2);
  expect(app.controls.yaw).toBeLessThan(yaw - 0.2);
  expect(app.controls.pitch).toBeGreaterThan(0);
  expect(app.controls.moveZ).toBe(1);
  app.pointer(1, KEY_ZONE_LOOK, 760, 180, 0, 2);
  app.pointer(1, KEY_ZONE_MOVE, app.touch.stickX, app.touch.stickY - 70, 0, 1);
  expect([app.controls.moveZ, app.controls.buttons]).toEqual([0, 0]);
  // The field kit opens the sustained controls beside the two contact zones.
  openFieldKit(app, run);
  // Nodes are reused by place in the list from frame to frame, so the keys are copied before frames are run.
  const attack = f.find(KEY_TOUCH_BUTTON + T_ATTACK)!, jump = f.find(KEY_TOUCH_BUTTON + T_JUMP)!;
  const [attackKey, jumpKey] = [attack.key, jump.key];
  app.pointer(0, attackKey, attack.x + 5, attack.y + 5, 0, 3);
  app.pointer(0, jumpKey, jump.x + 5, jump.y + 5, 0, 4);
  expect(app.controls.buttons).toBe(BTN_PRIMARY | BTN_JUMP);
  run(50);
  expect(app.touch.held(T_ATTACK)).toBe(true);
  app.pointer(1, attackKey, 0, 0, 0, 3);
  app.pointer(1, jumpKey, 0, 0, 0, 4);
  expect(app.controls.buttons).toBe(0);
  // The bag: its screen opens, and the zones and the cluster give way to it.
  tapLabel(app, "Field menus", run);
  tapLabel(app, "Inventory", run);
  run(50);
  expect([app.ui.screen<InventoryScreen>("inventory").open, f.find(KEY_ZONE_MOVE), f.find(KEY_TOUCH_BUTTON + T_ATTACK)]).toEqual([true, null, null]);
  for (const [key, id] of [["KeyI", "bag"], ["KeyP", "stats"]] as const) {
    for (const [name, w, hh] of PHONES) {
      if (!f.panelPage) app.key(key, true, false, 2);
      h.run(50, (now) => app.frame(now, w, hh));
      expect(f.panelPage?.id, name).toBe(id);
      // The rail uses a text button until its close icon is available.
      expect(f.nodes.slice(0, f.count).filter(n => n.interactive && n.text === "×").map(n => n.key), name).toEqual([KEY_RAIL_CLOSE]);
      app.ui.dismissPanel(id);
      app.key(key, false, false, 2);
      run(50);
      expect(f.panelPage, name).toBeNull();
    }
  }
  expect(f.find(KEY_ZONE_MOVE)).not.toBeNull();
  // The menu: everything held is let go, and the layer is gone until it is resumed.
  app.pointer(0, KEY_ZONE_MOVE, app.touch.stickX, app.touch.stickY, 0, 1);
  app.pointer(2, KEY_ZONE_MOVE, app.touch.stickX, app.touch.stickY - 70, 0, 1);
  tapLabel(app, "Field menus", run);
  tapLabel(app, "Menu", run);
  run(50);
  expect([app.ui.screen<MenuScreen>("menu").menu, app.controls.moveZ, app.touch.stick, f.find(KEY_ZONE_MOVE), f.find(KEY_MENU) !== null]).toEqual([true, 0, false, null, true]);
});

test("The server sees one primary input from a quick tap and none from cancel", () => {
  const h = new Harness(), app = phone(h, "field");
  const run = (ms: number) => h.run(ms, now => app.frame(now, 844, 390));
  run(650);
  const client = h.client(app.session)!;
  const actions = (after: number) => Array.from(client.stepped).filter(
    (bits, index) => client.steppedAt[index]! > after && (bits & BTN_PRIMARY) !== 0,
  ).length;
  let before = app.session.simTick;
  app.pointer(0, KEY_ZONE_LOOK, 640, 200, 0, 2);
  app.pointer(3, KEY_ZONE_LOOK, 640, 200, 0, 2);
  run(250);
  expect(actions(before)).toBe(0);
  before = app.session.simTick;
  app.pointer(0, KEY_ZONE_LOOK, 640, 200, 0, 2);
  app.pointer(1, KEY_ZONE_LOOK, 640, 200, 0, 2);
  expect(app.controls.buttons & BTN_PRIMARY).toBe(BTN_PRIMARY);
  run(250);
  expect(actions(before)).toBe(1);
  expect(app.controls.buttons & BTN_PRIMARY).toBe(0);
});

test("an 83 ms touch frame sends one tap, drops a canceled tap and sustains a hold", () => {
  const h = new Harness(), app = phone(h, "slow");
  const frame = (now: number) => app.frame(now, 844, 390);
  const run = (ms: number) => h.run(ms, frame);
  run(650);
  const sent = new InputBuffer(64), r = new BitReader();
  let after = app.session.simTick;
  const end = h.ends[0]!, send = end.send.bind(end);
  end.send = (channel, data) => {
    r.reset(data);
    if (r.bits(4) === C_INPUT) {
      r.u32();
      r.u8();
      readInputs(r, sent, after);
    }
    send(channel, data);
  };
  const tap = () => {
    app.pointer(0, KEY_ZONE_LOOK, 640, 200, 0, 2);
    app.pointer(1, KEY_ZONE_LOOK, 640, 200, 0, 2);
  };
  const slowFrame = () => {
    after = app.session.simTick;
    h.run(80);
    frame(h.now);
    const count = app.session.simTick - after;
    expect(count).toBeGreaterThanOrEqual(2);
    run(200);
    return Array.from({ length: count }, (_, i) => {
      const tick = after + i + 1;
      expect(sent.has(tick)).toBe(true);
      return (sent.buttons[tick & sent.mask]! & BTN_PRIMARY) !== 0;
    });
  };
  tap();
  const tapTicks = slowFrame();
  expect(tapTicks[0]).toBe(true);
  expect(tapTicks.slice(1)).not.toContain(true);

  tap();
  const before = app.session.simTick;
  frame(h.now);
  expect(app.session.simTick).toBe(before);
  app.blur();
  expect(slowFrame()).not.toContain(true);

  openFieldKit(app, run);
  app.pointer(0, KEY_TOUCH_BUTTON + T_ATTACK, 600, 200, 0, 3);
  expect(slowFrame()).not.toContain(false);
  app.pointer(1, KEY_TOUCH_BUTTON + T_ATTACK, 600, 200, 0, 3);
  expect(slowFrame()).not.toContain(true);

  app.mouseButton(0, true, 1);
  tap();
  expect(slowFrame()).not.toContain(false);
  expect(app.controls.buttons & BTN_PRIMARY).toBe(BTN_PRIMARY);
  app.mouseButton(0, false, 1);
  expect(slowFrame()).not.toContain(true);
});

test("the layer follows the last thing used: a key or a pad's stick puts it away, and a finger brings it back", () => {
  const h = new Harness(), app = new App(h.join("hybrid", { latencyMs: 20 }, { manual: true }), h.reg, pack);
  app.ui.layer = layout;
  let last = 0;
  const run = (ms: number) => h.run(ms, (now) => void app.frame((last = now), 1280, 720));
  run(600);
  const f = app.ui.frame, shown = (): boolean => f.find(KEY_ZONE_MOVE) !== null;
  expect([app.ui.touch, shown(), f.find(KEY_TOUCH_BUTTON + T_VISOR)]).toEqual([false, false, null]);
  // A finger on anything the interface has.
  app.pointer(0, KEY_HOTBAR, 0, 0, 0, 1);
  run(50);
  expect([app.ui.touch, shown()]).toEqual([true, true]);
  app.key("KeyW", true); app.key("KeyW", false);
  run(50);
  expect([app.ui.touch, shown()]).toEqual([false, false]);
  app.pointer(0, KEY_HOTBAR, 0, 0, 0, 1);
  run(50);
  app.gamepads([{ connected: true, mapping: "standard", axes: [0, -1, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }], last + 16);
  run(50);
  expect([app.ui.inputDevice, shown()]).toEqual([1, false]);
  // A mouse pointer on a button is not a finger.
  app.pointer(0, KEY_HOTBAR, 0, 0, 0, 0);
  run(50);
  expect(shown()).toBe(false);
});

test("the bag by touch: a stack picked up is used with Use, and Half puts down half of it", () => {
  const h = new Harness({}, 1, 60, { dev: true }), app = phone(h, "bag");
  const run = (ms: number) => h.run(ms, (now) => app.frame(now, 844, 390));
  run(500);
  for (const line of ["enablecheats", "give stone 150", "give berry 5"]) {
    app.key("Backquote", true); app.textInput(KEY_CONSOLE_INPUT, line); app.key("Enter", true); app.key("Backquote", true);
    run(300);
  }
  const rec = h.host.records.byPid.get(h.client(app.session)!.pid)!, inv = h.host.items.inv(rec);
  h.host.survival.add(rec, V_FOOD, -30);
  // A finger, after the keys that typed the cheats: the bar's Bag opens the screen.
  const press = (key: number): void => { app.pointer(0, key, 0, 0, 0, 1); app.pointer(1, key, 0, 0, 0, 1); run(60); };
  press(KEY_HOTBAR);
  tapLabel(app, "Field menus", run);
  tapLabel(app, "Inventory", run);
  // The survivor pack has a stack chosen, with its Use, Split and Drop side by side and their words whole.
  const f = app.ui.frame, slot = (s: number): number => KEY_INV_SLOT + s * 3;
  const chosen = (): number => (app.ui.screen<InventoryScreen>("inventory") as unknown as { pack: { selected: number } }).pack.selected;
  expect([app.ui.screen<InventoryScreen>("inventory").open, f.find(KEY_INV_USE)?.text, f.find(KEY_INV_HALF)?.text, f.find(KEY_INV_ACTION)?.text]).toEqual([true, "Use", "Split", "Drop"]);
  const row = [KEY_INV_USE, KEY_INV_HALF, KEY_INV_ACTION].map((k) => f.find(k)!);
  for (let i = 1; i < row.length; i++) expect(row[i]!.x).toBeGreaterThanOrEqual(row[i - 1]!.x + row[i - 1]!.w);
  for (const b of row) expect(textWidth(b.text, b.style)).toBeLessThanOrEqual(b.w);
  // Eat a berry: choose the stack, then Use.
  const berries = app.session.inventory!.item.indexOf(h.reg.index.get("core:berry")!), food = h.host.survival.value(rec, V_FOOD);
  press(slot(berries));
  expect(chosen()).toBe(berries);
  press(KEY_INV_USE);
  run(300);
  expect(inv.count[berries]).toBe(4);
  expect(h.host.survival.value(rec, V_FOOD)).toBeGreaterThan(food + 1.4);
  // Split the hundred stones: half of them to the bag's first empty slot.
  const stones = app.session.inventory!.item.indexOf(h.reg.index.get("core:stone")!), empty = app.session.inventory!.item.indexOf(0);
  expect([inv.count[stones], empty >= 0 && empty < app.session.inventory!.bag]).toEqual([100, true]);
  press(slot(stones));
  expect(f.find(KEY_INV_INFO)!.text).toContain("100 in stack");
  press(KEY_INV_HALF);
  run(300);
  expect([inv.count[stones], inv.count[empty]]).toEqual([50, 50]);
});

test("each situation has its own cluster on the same arcs, at every window", () => {
  const helm = (boat: boolean, rotor: boolean, more: object = {}) => (d: Direct): void => { d.hud.vehicle = Object.assign(new VehicleTelemetry(), { active: true, rotor, boat }, more); };
  const SITUATIONS: [string, (d: Direct) => void, readonly number[], readonly number[]][] = [
    ["the second page", (d) => { d.ui.settings.playControls = d.ui.touchPlay!.more = true; }, ...SECOND_PAGE],
    ["a visor", (d) => {
      d.ui.settings.playControls = d.hud.visorReady = d.hud.visor = d.hud.zooming = true;
    }, [T_ATTACK, T_JUMP, T_STANCE, T_MORE, T_RAISE, T_LOWER, T_VISOR], [T_RELOAD, T_AIM]],
    ["a scope", (d) => {
      d.ui.settings.playControls = d.hud.scope = d.hud.zooming = true;
      d.hud.ammo = "1 / 5";
    }, [T_ATTACK, T_JUMP, T_STANCE, T_MORE, T_AIM, T_RAISE, T_LOWER, T_RELOAD], [T_VISOR]],
    ["building", (d) => { d.ui.building = true; }, [T_ATTACK, T_RELOAD, T_FOLLOW_ONE, T_SNAP, T_RAISE, T_LOWER, T_CANCEL], [T_JUMP, T_STANCE, T_MORE, T_ROTATE]],
    ["placing a vehicle", (d) => { d.ui.placing = true; }, [T_ATTACK, T_ROTATE, T_SNAP, T_CANCEL], [T_JUMP, T_STANCE, T_MORE, T_RAISE]],
    ["a flyer", (d) => { d.ui.flyer = true; }, [T_ATTACK, T_JUMP, T_ROLL, T_HOLD, T_MORE], [T_STANCE, T_AIM]],
    ["a car", helm(false, false, { lightMode: 0 }), [T_JUMP, T_VIEW, T_ORBIT, T_RELOAD], [T_ATTACK, T_STANCE, T_MORE]],
    ["a thruster car", helm(false, false, { thrusters: true }), [T_JUMP, T_VIEW, T_SHIFT, T_SNAP, T_RELOAD], [T_ATTACK, T_MORE]],
    ["a skateboard", helm(false, false, { board: true }), [T_JUMP, T_RELOAD, T_MELEE, T_SHIFT, T_HOLD, T_ROLL, T_SNAP, T_MORE], [T_ATTACK, T_STANCE]],
    ["a boat", helm(true, false), [T_JUMP, T_SHIFT, T_VIEW, T_RELOAD], [T_ATTACK, T_STANCE, T_MORE]],
    ["a jet", helm(false, false, { jet: true }), [T_JUMP, T_ROLL, T_DOWN, T_HOLD, T_SHIFT, T_VIEW], [T_STANCE, T_ORBIT, T_MORE]],
    ["a helicopter", helm(false, true), [T_JUMP, T_DOWN, T_SNAP, T_RELOAD, T_ROLL, T_HOLD, T_SHIFT, T_VIEW], [T_ATTACK, T_STANCE, T_MORE]],
  ];
  for (const [what, set, has, lacks] of SITUATIONS) for (const window of PHONES) {
    const d = touched(window, false);
    d.hud.prompt = "E  exit vehicle";
    set(d);
    d.build();
    clusterFits(d.ui, window, has, lacks, `${what}, ${window[0]}`);
  }
});

test("a touch visor cycles plain, night and heat without losing zoom", () => {
  const h = new Harness({}, 1, 60, { dev: true }), app = phone(h, "visor");
  const run = (ms: number) => h.run(ms, (now) => app.frame(now, 390, 844));
  const mode = () => app.ui.frame.find(KEY_TOUCH_BUTTON + T_VISOR);
  run(600);
  for (const cmd of ["enablecheats", "armor meridian"]) {
    app.session.text(cmd);
    run(300);
  }
  expect(mode()).toBeNull();
  expect(app.ui.frame.find(KEY_TOUCH_BUTTON + T_AIM)).toBeNull();
  app.touch.more = true;
  tapLabel(app, "Field menus", run);
  run(450);
  tapLabel(app, "Visor", run);
  run(450);
  const start = app.visor.zoom;
  expect(app.touch.more).toBe(false);
  expect(app.hud.visorLabel).toBe("PLAIN");
  tapLabel(app, "Zoom in", run);
  const zoom = app.visor.zoom;
  expect(zoom).toBeGreaterThan(start);
  app.pointer(0, mode()!.key, 0, 0, 0, 3);
  app.pointer(3, mode()!.key, 0, 0, 0, 3);
  expect(app.visor.id).toBe("plain");
  for (const view of ["NIGHT", "HEAT", "PLAIN"]) {
    tapLabel(app, "Mode", run);
    expect([app.hud.visor, app.hud.visorLabel, app.visor.zoom]).toEqual([true, view, zoom]);
  }
  tapLabel(app, "Zoom out", run);
  expect(app.visor.zoom).toBeCloseTo(start);
  tapLabel(app, "Field menus", run);
  run(450);
  tapLabel(app, "Visor", run);
  run(450);
  expect([app.visor.up, mode()]).toEqual([false, null]);
  tapLabel(app, "Field menus", run);
  run(450);
  tapLabel(app, "Visor", run);
  expect(app.visor.up).toBe(true);
  app.blur();
  run(100);
  expect(app.visor.up).toBe(false);
});

test("More turns the cluster's page and back, a way of going is held on by its button, and the stick's rim sprints only on foot", () => {
  const h = new Harness(), app = phone(h, "pages");
  const run = (ms: number) => h.run(ms, (now) => app.frame(now, 844, 390));
  const press = (which: number): void => { app.pointer(0, KEY_TOUCH_BUTTON + which, 0, 0, 0, 2); app.pointer(1, KEY_TOUCH_BUTTON + which, 0, 0, 0, 2); run(50); };
  run(600);
  openFieldKit(app, run);
  const f = app.ui.frame, has = (which: number): boolean => f.find(KEY_TOUCH_BUTTON + which) !== null;
  expect([has(T_JUMP), has(T_MELEE)]).toEqual([true, false]);
  press(T_MORE);
  expect([has(T_JUMP), has(T_MELEE), has(T_VIEW), f.find(KEY_TOUCH_BUTTON + T_MORE)!.label]).toEqual([false, true, true, "Back"]);
  // A blow by hand is held as long as the finger is.
  app.pointer(0, KEY_TOUCH_BUTTON + T_MELEE, 0, 0, 0, 2);
  expect(app.controls.buttons & BTN_MELEE).toBe(BTN_MELEE);
  app.pointer(1, KEY_TOUCH_BUTTON + T_MELEE, 0, 0, 0, 2);
  expect(app.controls.buttons).toBe(0);
  press(T_MORE);
  expect([has(T_JUMP), has(T_MELEE)]).toEqual([true, false]);
  // On foot the rim sprints.
  app.pointer(0, KEY_ZONE_MOVE, app.touch.stickX, app.touch.stickY, 0, 1);
  app.pointer(2, KEY_ZONE_MOVE, app.touch.stickX, app.touch.stickY - 70, 0, 1);
  expect(app.controls.buttons & BTN_SPRINT).toBe(BTN_SPRINT);
  app.pointer(1, KEY_ZONE_MOVE, app.touch.stickX, app.touch.stickY - 70, 0, 1);
  // At a helm it does not, and Precision holds Shift from one press to the next; leaving the helm lets it go.
  Object.assign(app.vehicleTelemetry!, { active: true, rotor: false, boat: true });
  Object.assign(app.hud, { vehicle: app.vehicleTelemetry });
  app.ui.build(844 / 390, app.hud, app.session);
  expect([has(T_SHIFT), app.touch.rim]).toEqual([true, false]);
  app.pointer(0, KEY_ZONE_MOVE, app.touch.stickX, app.touch.stickY, 0, 1);
  app.pointer(2, KEY_ZONE_MOVE, app.touch.stickX, app.touch.stickY - 70, 0, 1);
  expect([app.controls.moveZ, app.controls.buttons & BTN_SPRINT]).toEqual([1, 0]);
  app.pointer(1, KEY_ZONE_MOVE, app.touch.stickX, app.touch.stickY - 70, 0, 1);
  app.pointer(0, KEY_TOUCH_BUTTON + T_SHIFT, 0, 0, 0, 2);
  app.pointer(1, KEY_TOUCH_BUTTON + T_SHIFT, 0, 0, 0, 2);
  expect([app.touch.shifted, app.controls.buttons & BTN_SPRINT]).toEqual([true, BTN_SPRINT]);
  app.vehicleTelemetry!.stop();
  run(100);
  expect([app.touch.shifted, app.controls.buttons & BTN_SPRINT, has(T_SHIFT)]).toEqual([false, 0, false]);
});

test("chat by touch: the welcome is a shut line; the box opens at the top", () => {
  for (const window of PHONES) {
    const [name] = window, d = touched(window, true), f = d.ui.frame;
    d.ui.chat.print(TEXT_MOTD, "Welcome to SNARK. Type /help", 0, 600);
    d.build();
    expect([chatLog(f), f.find(KEY_CHAT_PANEL)], name).toEqual([["Welcome to SNARK. Type /help"], null]);
    expect([d.ui.typing, f.find(KEY_CHAT_SEND)], name).toEqual([false, null]);
    const radio = f.find(KEY_CHAT_OPEN)!;
    expect(radio.label).toBe("Open chat");
    d.ui.pointer(0, radio.key, radio.x + radio.w/2, radio.y + radio.h/2, 0, d.session, 1);
    d.build();
    expect([d.ui.chat.open, d.ui.typing], name).toEqual([true, true]);
    chatBoxFits(f, window);
    d.ui.input(KEY_CHAT_INPUT, "anyone near the docks?");
    d.ui.pointer(0, KEY_CHAT_SEND, 0, 0, 0, d.session);
    d.build();
    expect([d.ui.chat.open, d.ui.typing, f.find(KEY_CHAT_SEND)], name).toEqual([false, false, null]);
    // Closing the radio returns both thumbs to play.
    expect(f.find(KEY_ZONE_MOVE), name).not.toBeNull();
  }
});

test("a whole client's chat by touch: the welcome, the box, and Send says it", () => {
  const window = PHONES[3]!, [name, w, hh, insets] = window;
  const h = new Harness({}, 1, 60, { config: asShipped() }), app = phone(h, "talker");
  insets.forEach((v, i) => (app.insets[i] = v));
  const run = (ms: number) => h.run(ms, (now) => app.frame(now, w, hh));
  const press = (key: number): void => { app.pointer(0, key, 0, 0, 0, 1); app.pointer(1, key, 0, 0, 0, 1); run(60); };
  run(600);
  const f = app.ui.frame;
  expect([chatLog(f), f.find(KEY_CHAT_PANEL)], name).toEqual([["Welcome to SNARK. Type /help"], null]);
  expect([app.ui.typing, f.find(KEY_CHAT_SEND)], name).toEqual([false, null]);
  tapLabel(app, "Open chat", run);
  expect([app.ui.chat.open, app.ui.typing], name).toEqual([true, true]);
  chatBoxFits(f, window);
  app.textInput(KEY_CHAT_INPUT, "anyone near the docks?");
  press(KEY_CHAT_SEND);
  run(300);
  expect([app.ui.chat.open, app.ui.typing, f.find(KEY_CHAT_SEND)], name).toEqual([false, false, null]);
  expect(chatLog(f).join(" "), name).toContain("anyone near the docks?");
  expect(f.find(KEY_ZONE_MOVE), name).not.toBeNull();
});

test("the map by touch: a finger drags it, a tap looks there, and two fingers pinch its zoom a step at a time", () => {
  const h = new Harness(), app = phone(h, "mapper");
  const run = (ms: number) => h.run(ms, (now) => app.frame(now, 844, 390));
  run(600);
  tapLabel(app, "Expand corner map", run);
  run(100);
  const f = app.ui.frame, chart = app.hud.chart!;
  for (const key of [KEY_MAP_TOOLS, KEY_MAP_ATLAS]) {
    app.pointer(0, key, 0, 0, 0, 1);
    app.pointer(1, key, 0, 0, 0, 1);
    run(50);
  }
  const map = f.find(KEY_MAP_IMAGE)!;
  expect([app.ui.opened("map"), f.find(KEY_MAP_SURFACE)!.interactive]).toEqual([true, true]);
  const cx = map.x + map.w / 2, cy = map.y + map.h / 2;
  // Zoomed in, so there is somewhere to go. Two fingers part: one step in; they close: one step out, and back in.
  const zoom = chart.fullZoom;
  app.pointer(0, KEY_MAP_IMAGE, cx - 40, cy, 0, 1);
  app.pointer(0, KEY_MAP_IMAGE, cx + 40, cy, 0, 2);
  app.pointer(2, KEY_MAP_IMAGE, cx + 80, cy, 0, 2);
  expect(chart.fullZoom).toBe(zoom + 1);
  app.pointer(2, KEY_MAP_IMAGE, cx + 85, cy, 0, 2);
  expect(chart.fullZoom).toBe(zoom + 1);
  app.pointer(2, KEY_MAP_IMAGE, cx + 20, cy, 0, 2);
  expect(chart.fullZoom).toBe(zoom);
  app.pointer(2, KEY_MAP_IMAGE, cx + 60, cy, 0, 2);
  expect(chart.fullZoom).toBe(zoom + 1);
  // Letting go of a pinch looks nowhere new.
  const [u0, v0] = [chart.fullU, chart.fullV];
  app.pointer(1, KEY_MAP_IMAGE, cx + 60, cy, 0, 2);
  app.pointer(1, KEY_MAP_IMAGE, cx - 40, cy, 0, 1);
  expect([chart.fullU, chart.fullV]).toEqual([u0, v0]);
  run(50);
  // One finger drags the map under it: to the right and down shows what was to the left and above.
  const view = chart.full.view;
  app.pointer(0, KEY_MAP_IMAGE, cx, cy, 0, 1);
  app.pointer(2, KEY_MAP_IMAGE, cx + 50, cy + 30, 0, 1);
  expect(chart.fullU).toBeCloseTo(u0 - (50 / map.w) * view.du, 6);
  expect(chart.fullV).toBeCloseTo(v0 - (30 / map.h) * view.dv, 6);
  app.pointer(1, KEY_MAP_IMAGE, cx + 50, cy + 30, 0, 1);
  expect(chart.fullU).toBeCloseTo(u0 - (50 / map.w) * view.du, 6);
  // A tap looks where it landed.
  run(50);
  const now = chart.full.view, tapU = now.u0 + 0.25 * now.du;
  app.pointer(0, KEY_MAP_IMAGE, map.x + map.w * 0.25, cy, 0, 1);
  app.pointer(1, KEY_MAP_IMAGE, map.x + map.w * 0.25, cy, 0, 1);
  expect(chart.fullU).toBeCloseTo(tapU, 6);
  // A mouse still looks where it clicks, when it lets go without moving.
  app.pointer(0, KEY_MAP_IMAGE, cx, cy, 0, 0);
  app.pointer(1, KEY_MAP_IMAGE, cx, cy, 0, 0);
  expect(chart.fullU).toBeCloseTo(app.hud.pointedU, 9);
});

test("with voice the bar has Talk; one creature is whistled to; chat stands under", () => {
  for (const window of PHONES) {
    const [name, , hh, insets] = window, d = touched(window, false), f = d.ui.frame;
    d.build();
    expect(f.find(KEY_TOUCH_BUTTON + T_MIC), name).toBeNull();
    // With voice: a fifth button in the bar, clear of the vitals, the minimap and the rest.
    d.ui.canTalk = true;
    d.build();
    const mic = f.find(KEY_TOUCH_BUTTON + T_MIC)!, unit = hh / f.height;
    expect(mic !== null && mic.x + mic.w <= f.width - insets[2]! / unit, name).toBe(true);
    const controls = f.nodes.slice(0, f.count).filter((n) => n.interactive && n.key !== KEY_ZONE_MOVE && n.key !== KEY_ZONE_LOOK);
    for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
      const p = controls[i]!, q = controls[j]!;
      expect(p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h, `${name}: ${p.key} "${p.label}" over ${q.key} "${q.label}"`).toBe(false);
    }
    // Held, it holds the talk key; let go, it lets it go.
    const keys: string[] = [], target: TouchTarget = { key: (code, down) => void keys.push(`${code} ${down}`), mouse() {}, move() {}, look() {} };
    d.ui.touchPlay!.pointer(0, KEY_TOUCH_BUTTON + T_MIC, 0, 0, 1, 0, target, unit);
    d.ui.touchPlay!.pointer(1, KEY_TOUCH_BUTTON + T_MIC, 0, 0, 1, 0, target, unit);
    expect(keys, name).toEqual(["KeyB true", "KeyB false"]);
    // The second page's whistles are to every creature that hears, or to the one looked at.
    d.ui.settings.playControls = d.ui.touchPlay!.more = true;
    d.build();
    expect([f.find(KEY_TOUCH_BUTTON + T_FOLLOW) !== null, f.find(KEY_TOUCH_BUTTON + T_FOLLOW_ONE)], name).toEqual([true, null]);
    d.ui.creatureAhead = true;
    d.build();
    expect([f.find(KEY_TOUCH_BUTTON + T_FOLLOW), f.find(KEY_TOUCH_BUTTON + T_FOLLOW_ONE)!.label, f.find(KEY_TOUCH_BUTTON + T_STAY_ONE)!.label], name).toEqual([null, "Whistle: this one follow", "Whistle: this one stay"]);
    // The chat box, open, is the radio's own page: no touch control is drawn under it.
    d.ui.touchPlay!.more = false;
    d.ui.chat.begin(TEXT_GLOBAL, d.session);
    d.build();
    const box = f.find(KEY_CHAT_PANEL)!, vital = f.find(KEY_VITAL + 1)!, field = f.find(KEY_CHAT_INPUT)!;
    expect(f.nodes.slice(0, f.count).filter((n) => n.key >= KEY_TOUCH_BUTTON && n.key < KEY_TOUCH_BUTTON + 100).length, name).toBe(0);
    // Upright, under the vitals too; on its side the keyboard leaves no room for that, and the box may cover them.
    if (f.width < f.height && vital.y > f.top + 12 + 44) expect(box.y, name).toBeGreaterThanOrEqual(vital.y + vital.h - 6);
    expect((field.y + field.h) * unit, name).toBeLessThan(hh * 0.45);
  }
});

test("a whole client by touch builds what its models build", () => {
  const window = PHONES[0]!, [name, w, hh, insets] = window;
  const h = new Harness(), app = phone(h, "whole"), f = app.ui.frame;
  insets.forEach((v, i) => (app.insets[i] = v));
  app.ui.settings.muted = true;
  const run = (ms: number) => h.run(ms, (now) => app.frame(now, w, hh));
  run(600);
  // As it joined, it is the kit's new survivor: the same nodes in the same boxes.
  expect(boxes(touched(window, true, undefined, app).build())).toEqual(boxes(f));
  // A full hand, set on both models: the same frame, and it fits.
  const full = touched(window, true, stood(app), app);
  for (const hud of [app.hud, full.hud]) Object.assign(hud, { prompt: "E  ride a raptor with a long name", ammo: "stone arrow  1 / 1   (24 more)", cone: 0.05 });
  app.ui.build(w / hh, app.hud, app.session);
  layerFits(app.ui, window, name);
  expect(nodes(full.build())).toEqual(nodes(f));
  // The auxiliary controls and their second page use the same targets as the model.
  openFieldKit(app, run);
  app.pointer(0, KEY_TOUCH_BUTTON + T_MORE, 0, 0, 0, 1);
  app.pointer(1, KEY_TOUCH_BUTTON + T_MORE, 0, 0, 0, 1);
  run(50);
  clusterFits(app.ui, window, ...SECOND_PAGE, name);
  const turned = touched(window, true, stood(app), app);
  turned.ui.settings.playControls = turned.ui.touchPlay!.more = true;
  expect(nodes(turned.build())).toEqual(nodes(f));
  // Talk, held, talks.
  app.pointer(0, KEY_TOUCH_BUTTON + T_MIC, 0, 0, 0, 1);
  expect(app.talking).toBe(true);
  app.pointer(1, KEY_TOUCH_BUTTON + T_MIC, 0, 0, 0, 1);
  expect(app.talking).toBe(false);
});

test("a driver's cluster in a whole client is the one its models build", () => {
  const window = PHONES[7]!, [name, w, hh, insets] = window;
  const { h, ada } = camp({ screen: true }), view = screen(h, ada), app = view.app;
  app.ui.inputDevice = 2;
  app.ui.layer = layout;
  app.ui.settings.muted = false;
  insets.forEach((v, i) => (app.insets[i] = v));
  vehicle(h, ada, "compact", { drive: true });
  [view.width, view.height] = [w, hh];
  h.run(600);
  // A compact has no lights to switch, so its cluster has no button for them.
  clusterFits(app.ui, window, [T_JUMP, T_VIEW, T_RELOAD], [T_ATTACK, T_STANCE, T_MORE, T_ORBIT], name);
  expect(app.ui.frame.find(KEY_TOUCH_BUTTON + T_RELOAD)!.text).toBe("Station");
  const d = touched(window, false, stood(app), app);
  [d.hud.vehicle, d.hud.prompt] = [app.hud.vehicle, app.hud.prompt];
  expect(nodes(d.build())).toEqual(nodes(app.ui.frame));
});

test("a parked board offers separate ride and pickup targets on each phone", () => {
  for (const window of PHONES) {
    const d = touched(window, false);
    d.hud.prompt = "E  ride skateboard   F  pick up";
    d.build();
    clusterFits(d.ui, window, [T_PACK], [], window[0]);
    expect(d.ui.frame.find(KEY_TOUCH_BUTTON + T_USE)?.label).toBe("Ride skateboard");
  }
});

test("the board's touch captions open the trick families while the rider plays", () => {
  const { h, ada } = camp({ screen: true }), view = screen(h, ada), { app } = view;
  try {
    app.ui.layer = layout;
    app.ui.inputDevice = 2;
    [, view.width, view.height] = PHONES[0]!;
    vehicle(h, ada, BOARD_ID, { drive: true });
    expect(until(h, () => ada.own.skate !== null && ada.own.skate.move !== BOARD_ON, 3)).toBe(true);
    h.run(150);
    const f = app.ui.frame;
    expect(f.find(KEY_TOUCH_BUTTON + T_JUMP)?.text).toBe("Ollie");
    expect(f.find(KEY_TOUCH_BUTTON + T_RELOAD)?.text).toBe("Flip");
    tapLabel(app, "Tricks", ms => h.run(ms));
    expect(f.find(KEY_TRICKS + 1)?.text).toBe("Ollies");
    tapLabel(app, "Next trick family", ms => h.run(ms));
    expect(f.find(KEY_TRICKS + 1)?.text).toBe("Flips");
    expect(f.find(KEY_TRICKS + 3)?.text).toContain("Kickflip");
    tapLabel(app, "Flip", ms => h.run(ms));
    expect(ada.own.grounded).toBe(false);
    tapLabel(app, "Close", ms => h.run(ms));
    expect(f.find(KEY_TRICKS + 1)).toBeNull();
    expect(app.hud.skateFeed.line).toBe("Kickflip");
  } finally { h.host.shutdown(); }
});

test("a wielder's cluster names the moves its wield has, at every window, clear of its bar", () => {
  // A rider in its first cut, so the bar is up too.
  const rider = swordRider();
  rider.tick(BTN_PRIMARY);
  const sword = rider.hud.sword!, EVERY = [[T_ATTACK, T_PULSE, T_RELOAD, T_ROLL, T_MORE], [T_JUMP, T_STANCE, T_AIM], ["Slice", "Sweep", "Toss", "Guard"]] as const;
  // Every move at each window. Then a string alone at one: its second attack is its old one, and it has no toss or guard.
  const fewer: typeof sword = { ...sword, touch: ["Slice", "Spin", "", ""] };
  const ALONE = [PHONES[3]!, fewer, [T_ATTACK, T_PULSE, T_MORE], [T_RELOAD, T_ROLL, T_JUMP, T_STANCE], ["Slice", "Spin"]] as const;
  for (const [window, shown, has, lacks, says] of [...PHONES.map((w) => [w, sword, ...EVERY] as const), ALONE]) {
    const d = touched(window, false), where = `${says.join(", ")}: ${window[0]}`;
    d.hud.sword = shown;
    d.hud.prompt = "E drop the greatsword";
    const f = d.build();
    clusterFits(d.ui, window, has, lacks, where);
    expect([T_ATTACK, T_PULSE, T_RELOAD, T_ROLL].map((k) => f.find(KEY_TOUCH_BUTTON + k)?.text).filter((text) => text !== undefined), where).toEqual([...says]);
    expect(f.find(KEY_TOUCH_BUTTON + T_USE)?.label, where).toBe("Drop the greatsword");
    // The panel is inside the screen, and no button stands on it.
    const all = f.nodes.slice(0, f.count), panel = all.filter((n) => baseKey(n.key) >= KEY_SWORD && baseKey(n.key) < KEY_SWORD + SWORD_KEYS);
    const x0 = Math.min(...panel.map((n) => n.x)), x1 = Math.max(...panel.map((n) => n.x + n.w)), y0 = Math.min(...panel.map((n) => n.y)), y1 = Math.max(...panel.map((n) => n.y + n.h));
    expect([f.find(KEY_SWORD) !== null && f.find(KEY_SWORD + 3) !== null, x0 >= f.left, x1 <= f.width - f.right, y0 >= f.top, y1 <= f.height - f.bottom], where).toEqual([true, true, true, true, true]);
    for (const n of all) {
      if (!n.interactive || n.key === KEY_ZONE_MOVE || n.key === KEY_ZONE_LOOK) continue;
      expect(n.x < x1 && x0 < n.x + n.w && n.y < y1 && y0 < n.y + n.h, `${where}: "${n.label}" on the bar`).toBe(false);
    }
  }
});

test("a finger holds the guard, and holds, drags and lets go a sweep at the height it dragged to", async () => {
  const { h, ada } = camp({ screen: true, registry: movesRegistry() }), view = screen(h, ada), { app } = view, ents = h.world.ents;
  try {
    await askHeavy();
    app.ui.layer = layout;
    [, view.width, view.height] = PHONES[3]!;
    const { rex } = lifted(h, ada);
    // The box that asks the new tame's name is answered, and the finger is the last thing used.
    tap(h, view, "Escape");
    app.ui.inputDevice = 2;
    h.run(200);
    const f = app.ui.frame, finger = (kind: number, which: number, id: number, up = 0): void => {
      const n = f.find(KEY_TOUCH_BUTTON + which)!;
      app.pointer(kind, n.key, n.x + n.w / 2, n.y + n.h / 2 - up, 0, id);
    };
    expect([T_ATTACK, T_PULSE, T_RELOAD, T_ROLL].map((k) => f.find(KEY_TOUCH_BUTTON + k)?.text)).toEqual(["Slice", "Sweep", "Toss", "Guard"]);
    // The guard is up while its button is held.
    finger(0, T_ROLL, 1);
    expect(until(h, () => ents.act[rex.e] === ACT_HOLD, 2)).toBe(true);
    finger(1, T_ROLL, 1);
    expect(until(h, () => ents.act[rex.e] === ACT_NONE && ada.own.act === ACT_NONE, 3)).toBe(true);
    // The second attack held winds up. Its finger dragged up looks up, which is the high sweep, and lifted lets it go.
    const level = app.controls.pitch;
    finger(0, T_PULSE, 2);
    expect(until(h, () => ents.act[rex.e] === ACT_DRAW, 2)).toBe(true);
    finger(2, T_PULSE, 2, 60);
    expect(app.controls.pitch).toBeGreaterThan(level);
    expect(until(h, () => ((ents.creaturePower[rex.e]! >> POWER_HEIGHT_SHIFT) & 3) === HEIGHT_HIGH, 2)).toBe(true);
    h.run(500);
    expect(ents.act[rex.e]).toBe(ACT_DRAW);
    finger(1, T_PULSE, 2, 60);
    expect(until(h, () => ents.act[rex.e] === ACT_RELOAD, 2)).toBe(true);
    expect((ents.creaturePower[rex.e]! >> POWER_HEIGHT_SHIFT) & 3).toBe(HEIGHT_HIGH);
  } finally { h.host.shutdown(); }
});

test("A thumb starts Sir. EE from the wheel and stops him from the HUD", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  try {
    const app = phone(h, "thumb"), run = (ms: number): void => h.run(ms, (now) => app.frame(now, 390, 844));
    run(500);
    const c = h.client(app.session)!, host = h.host;
    const open = () => {
      tapLabel(app, "Field menus", run);
      run(600);
      tapLabel(app, "Sir. EE", run);
      run(300);
      expect(app.ui.opened("ee")).toBe(true);
    };
    open();
    tapLabel(app, "Options… · Home · Carrier · Engrams", run);
    tapLabel(app, "Call him · Companion only", run);
    run(200);
    expect([app.ui.opened("ee"), host.ee.state(c)?.out, host.led.has(c)]).toEqual([false, true, false]);
    // Looking at the sky, there is nowhere to take the body: the server says so, the head shows it and the screen stays.
    app.controls.pitch = 1.2;
    run(200);
    open();
    tapLabel(app, "Manual orders… · Jobs · Destinations", run);
    tapLabel(app, "Take me to… · Where I look", run);
    tapLabel(app, "Where I look · Within 300 m", run);
    run(200);
    expect([app.ui.opened("ee"), host.led.has(c), app.ui.frame.find(KEY_EE_SAYS)?.text]).toEqual([true, false, "look at somewhere within 300 m"]);
    // Looking at the ground he takes the body there, and the screen shuts so the player sees him go.
    app.controls.pitch = -0.3;
    run(200);
    tapLabel(app, "Where I look · Within 300 m", run);
    run(200);
    expect([app.ui.opened("ee"), host.led.has(c)]).toEqual([false, true]);
    // His chip is the thumb's way to stop him.
    tapLabel(app, "Stop Sir. EE", run);
    run(200);
    expect(host.led.has(c)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("the Daeodon rider can start healing with a tap", () => {
  const { h, ada } = camp({ screen: true }), view = screen(h, ada), { app } = view;
  try {
    app.ui.layer = layout;
    [, view.width, view.height] = PHONES[3]!;
    const { e, rec } = tame(h, ada, "daeodon", { saddled: true });
    ride(h, ada, e);
    tap(h, view, "Escape");
    h.host.survival.add(rec, V_HEALTH, -200);
    const food = h.host.survival.value(rec, V_FOOD);
    app.ui.inputDevice = 2;
    h.run(200);
    const heal = app.ui.frame.find(KEY_TOUCH_BUTTON + T_PULSE)!;
    expect(heal.text).toBe("Heal");
    for (const kind of [0, 1] as const) app.pointer(kind, heal.key, heal.x + heal.w / 2, heal.y + heal.h / 2, 0, 2);
    h.run(400);
    expect(h.host.survival.value(rec, V_FOOD)).toBeLessThan(food - 100);
  } finally { h.host.shutdown(); }
});

test("a rider can tap both roars and use courage again without toggling stance", () => {
  const { h, ada, me, at } = camp({ screen: true, rules: { YutyrannusRoarCooldown: 1.5, YutyrannusCourageSeconds: 1 } });
  const view = screen(h, ada), { app } = view;
  try {
    app.ui.layer = layout;
    [, view.width, view.height] = PHONES[3]!;
    const { e } = tame(h, ada, "yutyrannus", { saddled: true });
    ride(h, ada, e);
    tap(h, view, "Escape");
    const ally = creature(h, "trike", { x: at.x - 9, z: at.z });
    h.host.taming.give(ally.rec, me, 1);
    const wild = creature(h, "dodo", { x: at.x + 9, z: at.z });
    tap(h, view, "Escape");
    app.ui.inputDevice = 2;
    h.run(200);
    for (const [button, name] of [[T_ROLL, "Courage"], [T_PULSE, "Fear"], [T_ROLL, "Courage"]] as const) {
      const key = app.ui.frame.find(KEY_TOUCH_BUTTON + button)!;
      expect(key.text).toBe(name);
      for (const kind of [0, 1] as const) app.pointer(kind, key.key, key.x + key.w / 2, key.y + key.h / 2, 0, 2);
      h.run(400);
      if (button === T_ROLL) expect(h.host.buffs.has(ally.rec, id("courage"))).toBe(true);
      else expect(h.host.buffs.has(wild.rec, id("fear"))).toBe(true);
      h.run(1300);
      expect(h.host.buffs.has(ally.rec, id("courage"))).toBe(false);
    }
  } finally { h.host.shutdown(); }
});

test("the tailspin button appears in water and accepts a short tap", () => {
  const { h, ada } = camp({ screen: true, place: pond() });
  const view = screen(h, ada), { app } = view;
  try {
    app.ui.layer = layout;
    [, view.width, view.height] = PHONES[3]!;
    const { e } = tame(h, ada, "baryonyx", { saddled: true });
    ride(h, ada, e);
    tap(h, view, "Escape");
    app.ui.inputDevice = 2;
    h.run(200);
    expect(app.ui.frame.find(KEY_TOUCH_BUTTON + T_PULSE)).toBeNull();
    app.controls.yaw = app.controls.pitch = 0;
    app.key("KeyW", true);
    expect(until(h, () => ada.own.mode === MODE_SWIM, 7)).toBe(true);
    app.key("KeyW", false);
    app.ui.inputDevice = 2;
    h.run(300);
    const key = app.ui.frame.find(KEY_TOUCH_BUTTON + T_PULSE)!;
    expect(key.text).toBe("Spin");
    for (const kind of [0, 1] as const) app.pointer(kind, key.key, key.x + key.w / 2, key.y + key.h / 2, 0, 2);
    h.run(400);
    expect(h.world.ents.creatureCooldown[e]).toBeGreaterThan(0);
  } finally { h.host.shutdown(); }
});
