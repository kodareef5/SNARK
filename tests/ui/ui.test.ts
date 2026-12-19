import { BAG, BOX_ALL, BOX_SEARCH, CARRIED, EMPTY, STORED } from "../../client/core/ui/inventory-pages.ts";
import { placeRow } from "../../client/core/ui/choosing.ts";
import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cueKey } from "../../shared/sound/cues.ts";
import { emptyAirSupport } from "../../shared/sim/air-support.ts";
import { Controls, LOOK_SPEED } from "../../client/core/controls.ts";
import { HudModel } from "../../client/core/hud.ts";
import { levelTable } from "../../client/core/hud/level.ts";
import { Chart } from "../../client/core/tactical.ts";
import { KEY_CHAT_HISTORY, KEY_CHAT_INPUT, KEY_CHAT_PANEL, KEY_CHAT_ROW, KEY_CHAT_TAG } from "../../client/core/ui/chat.ts";
import { IMAGE_ARROW, arrowSheet } from "../../client/core/ui/arrow.ts";
import { ConsoleState, KEY_CONSOLE_INPUT, KEY_CONSOLE_PANEL, KEY_CONSOLE_ROW, MAX_LINE } from "../../client/core/ui/console.ts";
import { bindTextInput } from "../../client/core/ui/events.ts";
import { KEY_BANNER, KEY_CROSS, KEY_MARKER, KEY_SELF_ARROW, KEY_MINIMAP, KEY_READOUT, KEY_VITAL, KEY_VOICE } from "../../client/core/ui/hud.ts";
import { K_BAR, K_INPUT, K_TEXT, canvasHeight, textWidth, wrap, type UiFrame, type UiNode } from "../../client/core/ui/nodes.ts";
import { TouchPlay } from "../../client/core/touch.ts";
import * as touchLayout from "../../client/core/ui/touch.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { KEY_WHEEL, KEY_WHEEL_BACKDROP, KEY_WHEEL_CELL, KEY_WHEEL_DISC, KEY_WHEEL_FOOT, KEY_WHEEL_HUB, KEY_WHEEL_NAME_INPUT, KEY_WHEEL_STATE, KEY_WHEEL_WORD, W_SENTRY, type TameWheel } from "../../client/core/ui/tame-wheel.ts";
import { WHEEL_CODE } from "../../client/core/tame-wheel-load.ts";
import { makeHandle } from "../../shared/ids.ts";
import { ANIM_ACTION_SHIFT } from "../../shared/anim/pose.ts";
import { SHELL_ACTION } from "../../shared/anim/shell.ts";
import { GEAR_WORN } from "../../shared/sim/entities.ts";
import { KEY_INV_PANEL, KEY_INV_SLOT, type InventoryScreen } from "../../client/core/ui/inventory.ts";
import { KEY_MAP_IMAGE, KEY_MAP_TOOLS, KEY_MAP_ATLAS, KEY_MAP_LINE, KEY_MAP_PIN } from "../../client/core/ui/screens.ts";
import { KEY_CHOOSE_FILTER, KEY_CHOOSE_MAP, KEY_CHOOSE_RISE, KEY_CHOOSE_TITLE, type ChoosingScreen } from "../../client/core/ui/choosing.ts";
import { KEY_CHOOSE_PANEL, KEY_CHOOSE_PIN, KEY_CHOOSE_ROW } from "../../client/core/ui/choosing-base.ts";
import { RAIL_BAND } from "../../client/core/ui/rail-band.ts";
// The tab rail is read now, not fetched part way through, so every test here lays out with it.
import "../../client/core/ui/screen-rail.ts";
import { KEY_CHAR_ENGRAM, KEY_CHAR_JOBS, KEY_CHAR_LEVEL, KEY_CHAR_PANEL, KEY_CHAR_POINTS, KEY_CHAR_RECIPE, KEY_CHAR_SEARCH, KEY_CHAR_SHOW, KEY_CHAR_TITLE, KEY_CHAR_XP, engramOrder, type CharacterScreen } from "../../client/core/ui/character.ts";
import { KEY_PIN_BUTTON, KEY_PIN_CLEAR, KEY_PIN_DIGITS, KEY_PIN_PANEL, KEY_STRUCT_BACK, KEY_STRUCT_BUTTON, KEY_STRUCT_HEALTH, KEY_STRUCT_NAME_INPUT, KEY_STRUCT_PANEL, actionsOf, type StructMenu } from "../../client/core/ui/structure.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { NO_PIN, STRUCT_DEMOLISH, STRUCT_LOCK, STRUCT_NAME, STRUCT_PICKUP, STRUCT_PIN, STRUCT_TEK_SOLID, STRUCT_TRAVEL, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { KEY_OPEN_MATE, KEY_OPEN_ORDER, KEY_OPEN_SENTRY, KEY_OPEN_UNSADDLE, KEY_OPEN_WANDER, waitWords } from "../../client/core/ui/inventory.ts";
import { SHEET_BAG, SHEET_CHAR, SHEET_NAME, SHEET_NAME_INPUT, SHEET_PLUS } from "../../client/core/ui/stat-sheet.ts";
import { KEY_NAME_INPUT, KEY_NAME_PANEL, KEY_NAME_TITLE, type NamePrompt } from "../../client/core/ui/tame.ts";
import { CMD_FEED, CMD_NAME, CMD_OPEN, CMD_ORDER, ORDER_EMERGE, ORDER_FOLLOW, ORDER_LEVEL, ORDER_MATE, ORDER_RETRACT, ORDER_STANCE, ORDER_STAY, ORDER_UNMATE, ORDER_UNSADDLE, ORDER_WANDER, ORDER_YOURS, RESULT_DENIED, RESULT_OK, RESULT_PIN } from "../../shared/net/protocol.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { CMD_SENTRY, SENTRY_OFF, SENTRY_TRIBES, SENTRY_WILD } from "../../shared/net/protocol.ts";
import { CHOOSE_ARRIVED, CHOOSE_DIED, CHOOSE_TRAVEL, CMD_CRAFT, CMD_LEARN, CMD_MOVE, MOVE_AUTO, CMD_RESPAWN, CMD_SPEND, CMD_STRUCT, CMD_USE, MARKER_DEATH, MAX_CHAT_CHARS, MAX_NAME_BYTES, SESSION_ALIVE, SESSION_DEAD, TEXT_ALLIANCE, TEXT_CONSOLE, TEXT_GLOBAL, TEXT_LOCAL, TEXT_NOTICE, TEXT_TRIBE } from "../../shared/net/protocol.ts";
import { STAT_NAMES } from "../../shared/sim/genome.ts";
import { flatWorld } from "../fixtures/world.ts";
import { corePack } from "../fixtures/pack.ts";
import { Inventory } from "../../shared/sim/items.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { WANT_CUDDLE } from "../../shared/sim/breeding.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { barebackRegistry } from "../fixtures/bareback.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import type { Def } from "../../shared/content/defs.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { BTN_BRAKE, BTN_CROUCH, BTN_JUMP, BTN_MELEE, BTN_MOD, BTN_PRIMARY, BTN_PRONE, BTN_RELOAD, BTN_ROLL, BTN_SECONDARY, BTN_SPRINT, BTN_USE, MF_LED } from "../../shared/sim/character.ts";

const ASPECTS: [string, number][] = [["4:3", 4 / 3], ["16:9", 16 / 9], ["21:9", 21 / 9], ["phone upright", 9 / 16]];

const chartWorld = flatWorld(8);

// The sheet of arrows is painted once here: every interface a test makes would paint its own, the same picture.
const arrows = arrowSheet();
function newUi(): Ui {
  const ui = new Ui();
  ui.frame.images[IMAGE_ARROW] = arrows;
  return ui;
}

/** A HUD with the widest numbers it can show, and the map's pictures for its markers to be put on. */
function fullHud(): HudModel {
  const m = new HudModel();
  m.chart = new Chart(chartWorld.hf, corePack().palette);
  // The lattice is 2,560 units a side (this was 100, the most a map read when it read 0 to 100 across).
  m.lat = 2560;
  m.lon = 2560;
  m.heading = 359;
  m.compass = "NW";
  m.x = 8191.9;
  m.y = -1023.9;
  m.z = 8191.9;
  m.speed = 60;
  m.fps = 144;
  m.pingMs = 1000;
  m.corrections = 99999;
  m.nearby = 512;
  m.formatReadout();
  m.clock = "23:59";
  m.status = "disconnected (reason -2)";
  m.voice = "voice: no microphone (refused, or none to be had)";
  for (let i = 0; i < 8; i++) m.talkers.push("W".repeat(24));
  m.banner = "SPECTATING";
  m.vitals[4]!.fraction = 0.5;
  m.markers.push({ kind: "self", u: 1, v: 1 });
  for (let i = 0; i < 300; i++) m.markers.push({ kind: i % 2 ? "player" : "creature", u: (i % 9) / 8, v: (i % 7) / 6 });
  return m;
}

const reg = coreRegistry();
const stone = reg.index.get("core:stone")!;
const berry = reg.index.get("core:berry")!;

/** Just enough of a session for the interface. It records what was sent and said. */
function fakeSession(inv: Inventory) {
  const sent: { op: number; bytes: Uint8Array }[] = [];
  const said: { channel: number; words: string }[] = [];
  const session = {
    airSupport: emptyAirSupport(),
    inventory: inv,
    serverTick: 1000,
    logVersion: 0,
    log: [] as { channel: number; text: string }[],
    state: "active",
    globalChat: true,
    tamed: [] as { handle: number; kind: number; level: number; te: number }[],
    subject: null,
    tribe: { team: 7, name: "", rank: 0, members: [], invite: "", inviteBy: "", version: 0 },
    // What the survivor's sheet beside the bag reads.
    name: "Ada", ownKind: reg.index.get("core:survivor")!, driving: -1, hasVitals: false, carryWeight: [40, 120],
    own: { stamina: 80000, staminaMax: 100 },
    progress: { xp: 0, level: 1, statPoints: 0, spent: [], melee: 1, speed: 1, crafting: 1, engramPoints: 0, engrams: [], jobs: [], version: 0 },
    chat(channel: number, words: string): number {
      said.push({ channel, words });
      return said.length;
    },
    command(op: number, args?: (w: BitWriter) => void): number {
      const w = new BitWriter(32);
      args?.(w);
      sent.push({ op, bytes: w.bytes().slice() });
      return sent.length;
    },
  } as unknown as ClientSession;
  return { session, sent, said };
}

function fullInventory(): Inventory {
  const inv = new Inventory(40);
  for (let s = 0; s < 40; s++) inv.set(s, s % 3 === 0 ? berry : stone, 100, 0, 0, s % 3 === 0 ? 99999 : 0);
  return inv;
}

/** The page node `i` scrolls with, or null: the main page, the column beside it, or the middle one of three. */
function pageOf(f: UiFrame, i: number) {
  return [f.panelPage, f.sidePage, f.midPage].find((p) => p && i >= p.start && i < p.end) ?? null;
}

function overlaps(f: UiFrame, a: number, b: number): boolean {
  const p = f.nodes[a]!;
  const q = f.nodes[b]!;
  return p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
}

test("every screen fits every window shape: nothing off the canvas, no clipped text, no stacked controls", () => {
  for (const [name, aspect] of ASPECTS) {
    for (const [consoleOpen, chatOpen] of [[false, false], [true, false], [false, true]] as const) {
      const ui = newUi();
      ui.registry = reg;
      ui.console.open = consoleOpen;
      ui.screen<InventoryScreen>("inventory").open = true;
      ui.screen<InventoryScreen>("inventory").hover = 3;
      for (let i = 0; i < 60; i++) ui.console.print(`line ${i} ` + "word ".repeat(i));
      ui.console.edit("x".repeat(200));
      for (let i = 0; i < 30; i++) ui.chat.print(TEXT_NOTICE + (i % 4), `ada: ${"W".repeat(i * 5)} and so on`, 1000);
      if (chatOpen) ui.chat.begin(TEXT_TRIBE, null);
      ui.chat.edit("y".repeat(300));
      ui.settings.diagnostics = true;
      const hud = fullHud();
      hud.prompt = "E  open ada's cache";
      hud.ammo = "stone arrow  1 / 1   (24 more)";
      hud.hotbar.push(...Array.from({ length: 10 }, (_, i) => ({ tint: 0x808080, label: "bow", number: String((i + 1) % 10) })));
      hud.combat.notice = "You killed a grazer, level 150";
      hud.combat.noticeAlpha = 1;
      ui.build(aspect, hud, fakeSession(fullInventory()).session);
      const f = ui.frame;
      expect(f.height).toBe(720);
      expect(f.width).toBe(Math.round(720 * aspect));
      const keys = new Set<number>();
      for (let i = 0; i < f.count; i++) {
        const n = f.nodes[i]!;
        const where = `${name} console=${consoleOpen} chat=${chatOpen} key=${n.key}`;
        expect(keys.has(n.key), where).toBe(false);
        keys.add(n.key);
        expect(n.x, where).toBeGreaterThanOrEqual(-0.01);
        expect(n.y, where).toBeGreaterThanOrEqual(-0.01);
        expect(n.x + n.w, where).toBeLessThanOrEqual(f.width + 0.01);
        expect(n.y + n.h, where).toBeLessThanOrEqual((pageOf(f, i)?.bottom ?? f.height) + 0.01);
        expect(n.w, where).toBeGreaterThan(0);
        expect(n.h, where).toBeGreaterThan(0);
        if (n.kind === K_TEXT) expect(textWidth(n.text, n.style), where).toBeLessThanOrEqual(n.w + 0.01);
        if (n.kind === K_BAR) expect(n.value >= 0 && n.value <= 1, where).toBe(true);
      }
      for (let a = 0; a < f.count; a++) {
        for (let b = a + 1; b < f.count; b++) {
          const p = f.nodes[a]!;
          const q = f.nodes[b]!;
          if (pageOf(f, a) !== pageOf(f, b)) continue;
          if (p.interactive && q.interactive) expect(overlaps(f, a, b), `${name}: controls ${p.key} and ${q.key}`).toBe(false);
          // Open screens may cover HUD text. Each screen still has to fit its own text.
          const layer = (n: UiNode) => n.owner >= 0 && !n.inPlay ? n.owner + 2 : Number(n.key >= KEY_CONSOLE_PANEL && n.key < KEY_INV_PANEL);
          if (p.kind === K_TEXT && q.kind === K_TEXT && layer(p) === layer(q)) {
            expect(overlaps(f, a, b), `${name}: text ${p.key} "${p.text}" and ${q.key} "${q.text}"`).toBe(false);
          }
        }
      }
      expect(f.find(KEY_READOUT)!.text).toContain("FPS");
      expect(f.find(KEY_MINIMAP)).not.toBeNull();
      // Under the inventory's tab rail the HUD stands below it.
      if (!consoleOpen && !chatOpen) expect(f.find(KEY_MINIMAP)!.y, name).toBeGreaterThanOrEqual(f.top + RAIL_BAND / f.unit);
      expect(f.find(KEY_VITAL + 9)!.value).toBe(0.5);
      expect(f.find(KEY_BANNER)!.text).toBe("SPECTATING");
      const said = f.find(KEY_VOICE)!;
      expect(textWidth(said.text, said.style), name).toBeLessThanOrEqual(said.w);
      expect(said.y, name).toBeGreaterThanOrEqual(f.find(KEY_READOUT)!.y + f.find(KEY_READOUT)!.h);
      expect(f.find(KEY_CONSOLE_INPUT) !== null).toBe(consoleOpen);
      // The latest chat rows show while the box is shut, and more while it is open.
      let rows = 0;
      for (let i = 0; i < f.count; i++) {
        const key = f.nodes[i]!.key;
        if (key >= KEY_CHAT_ROW && key < KEY_CHAT_ROW + 8 || key >= KEY_CHAT_HISTORY && key < KEY_CHAT_HISTORY + 10000) rows++;
      }
      if (chatOpen) expect(rows, name).toBeGreaterThan(8);
      else {
        expect(rows, name).toBeGreaterThanOrEqual(1);
        expect(rows, name).toBeLessThanOrEqual(6);
      }
      expect(f.find(KEY_CHAT_INPUT) !== null).toBe(chatOpen);
      expect(f.find(KEY_CHAT_PANEL) !== null).toBe(chatOpen);
      if (chatOpen) {
        expect(f.find(KEY_CHAT_INPUT)!.text).toBe("y".repeat(MAX_CHAT_CHARS));
        expect(f.find(KEY_CHAT_TAG)!.text).toBe("Tribe");
      }
      // All forty slots are drawn, each with its count. Under the console or the chat box the inventory screen is not drawn at all.
      expect(f.panelPage?.id === "bag").toBe(!consoleOpen && !chatOpen);
      if (!consoleOpen && !chatOpen) {
        expect(f.find(KEY_INV_SLOT + 39 * 3)!.interactive).toBe(true);
        expect(f.find(KEY_INV_SLOT + 39 * 3 + 2)!.text).toBe("×100");
        expect(f.find(KEY_INV_SLOT)!.label.toLowerCase()).toContain("berry");
      }
      // At most 256 markers are drawn, the first the model lists: the reader's own as its arrow, after the rest, so on top.
      const markers: number[] = [];
      for (let i = 0; i < f.count; i++) if (f.nodes[i]!.key >= KEY_MARKER && f.nodes[i]!.key < KEY_MARKER + 1000) markers.push(i);
      expect(markers.length).toBe(255);
      const own = f.find(KEY_SELF_ARROW)!;
      expect(f.nodes.indexOf(own)).toBeGreaterThan(markers[254]!);
      const map = f.find(KEY_MINIMAP)!;
      // The arrow stands where the marker would, kept inside the map at its far boundary.
      expect([own.x + own.w / 2, own.y + own.h / 2]).toEqual([map.x + map.w - 2, map.y + map.h - 2]);
    }
  }
});

test("the HUD hides the crosshair and shows a banner only when the model says so", () => {
  const ui = newUi();
  const m = new HudModel();
  ui.build(16 / 9, m, null);
  expect(ui.frame.find(KEY_CROSS)).not.toBeNull();
  expect(ui.frame.find(KEY_BANNER)).toBeNull();
  m.crosshair = false;
  m.banner = "DEAD";
  ui.build(16 / 9, m, null);
  expect(ui.frame.find(KEY_CROSS)).toBeNull();
  expect(ui.frame.find(KEY_BANNER)!.text).toBe("DEAD");
});

test("the console edits a line, sends it once, and browses history without losing what was being typed", () => {
  const c = new ConsoleState();
  const sent: string[] = [];
  const send = (line: string) => sent.push(line);
  c.edit("  help  ");
  c.submit(send);
  c.submit(send); // an empty line sends nothing
  c.edit("who");
  c.submit(send);
  c.edit("who");
  c.submit(send); // the same line twice is one history entry
  expect(sent).toEqual(["help", "who", "who"]);
  expect(c.history).toEqual(["help", "who"]);
  expect(c.lines).toEqual(["> help", "> who", "> who"]);
  expect(c.input).toBe("");

  c.edit("half typed");
  c.recall(1); // nothing newer than the line being typed
  expect(c.input).toBe("half typed");
  c.recall(-1);
  expect(c.input).toBe("who");
  c.recall(-1);
  c.recall(-1); // stops at the oldest
  expect(c.input).toBe("help");
  c.recall(1);
  c.recall(1); // Past the newest is the draft again.
  expect(c.input).toBe("half typed");
  c.edit("z".repeat(500));
  expect(c.input.length).toBe(MAX_LINE);
  for (let i = 0; i < 80; i++) {
    c.edit("line " + i);
    c.submit(send);
  }
  expect(c.history.length).toBe(50);
  expect(c.history[49]).toBe("line 79");
});

test("the console keeps accepting edits and commands as output and HUD rows change without reopening", () => {
  for (const [, aspect] of ASPECTS) {
    const ui = newUi();
    const hud = new HudModel();
    const sent: string[] = [];
    ui.local = (line) => { sent.push(line); return "answer to " + line; };
    ui.key("Backquote", true, false, null);
    ui.build(aspect, hud, null);
    // The shell creates one field and listener, then keeps both while the console stays open.
    const field = { value: "" };
    const edit = bindTextInput(ui.frame.find(KEY_CONSOLE_INPUT)!, field, { text: (key, value) => ui.input(key, value) });
    const rebuild = () => {
      ui.build(aspect, hud, null);
      expect(ui.console.open).toBe(true);
      expect(ui.captureKeyboard).toBe(true);
      expect(ui.wantsPointerLock).toBe(false);
      expect(ui.frame.find(KEY_CONSOLE_INPUT)!.focus).toBe(true);
      return ui.frame.find(KEY_CONSOLE_INPUT)!.text;
    };
    const commands = ["help", "pos", "help", "who"];
    for (const command of commands) {
      field.value = "";
      for (const char of command) {
        field.value += char;
        edit();
        expect(rebuild()).toBe(field.value);
      }
      ui.key("Enter", true, false, null);
      expect(rebuild()).toBe("");
    }
    expect(sent).toEqual(commands);

    field.value = "draft";
    edit();
    expect(rebuild()).toBe("draft");
    // Incoming output wraps; changing HUD rows also moves the input's slot in the pooled frame.
    ui.console.print("server notice ".repeat(100));
    hud.banner = "SPECTATING";
    expect(rebuild()).toBe("draft");
    field.value += " continued";
    edit();
    expect(rebuild()).toBe("draft continued");
    ui.key("ArrowUp", true, false, null);
    expect(rebuild()).toBe("who");
    ui.key("ArrowDown", true, false, null);
    expect(rebuild()).toBe("draft continued");
  }
});

test("console keys: one press toggles once, the open console owns the keyboard, and paging stays in range", () => {
  const ui = newUi();
  ui.build(16 / 9, new HudModel(), null);
  expect(ui.wantsPointerLock).toBe(true);
  expect(ui.key("KeyW", true, false, null)).toBe(false);
  expect(ui.key("Backquote", true, false, null)).toBe(true);
  expect(ui.key("Backquote", true, true, null)).toBe(true); // A held key is still ours, but does not toggle again.
  expect(ui.console.open).toBe(true);
  expect(ui.captureKeyboard).toBe(true);
  expect(ui.wantsPointerLock).toBe(false);
  expect(ui.key("KeyW", true, false, null)).toBe(false); // typed into the field by the browser
  expect(ui.key("Tab", true, false, null)).toBe(true); // not allowed to move focus away
  expect(ui.console.open).toBe(true);

  for (let i = 0; i < 100; i++) ui.console.print("row " + i);
  ui.build(16 / 9, new HudModel(), null);
  expect(ui.frame.find(KEY_CONSOLE_ROW)?.text).toBe("row 99");
  expect(ui.frame.panelPage?.bottom).toBeGreaterThan(ui.frame.height);
  ui.key("PageUp",true,false,null);
  ui.build(16/9,new HudModel(),null);
  expect(ui.frame.panelPage?.scrollRequest).toBeGreaterThan(0);
  for (let i=0;i<50;i++) ui.key("PageDown",true,false,null);
  ui.build(16/9,new HudModel(),null);
  expect(ui.frame.panelPage?.scrollRequest).toBe(0);

  const field = ui.frame.find(KEY_CONSOLE_INPUT)!;
  expect(field.kind).toBe(K_INPUT);
  expect(field.focus).toBe(true);
  ui.input(KEY_CONSOLE_INPUT, "pos");
  ui.build(16 / 9, new HudModel(), null);
  expect(ui.frame.find(KEY_CONSOLE_INPUT)!.text).toBe("pos");
  expect(ui.key("Escape", true, false, null)).toBe(true);
  expect(ui.console.open).toBe(false);
  expect(ui.key("Tab", true, false, null)).toBe(true); // Tab opens it too
  expect(ui.console.open).toBe(true);
});

test("long lines wrap at spaces, and hard-break when a word is wider than the console", () => {
  const out: string[] = [];
  wrap("the quick brown fox jumps", 10, out);
  expect(out).toEqual(["the quick", "brown fox", "jumps"]);
  out.length = 0;
  wrap("abcdefghijklmnop qr", 5, out);
  expect(out).toEqual(["abcde", "fghij", "klmno", "p qr"]);
  out.length = 0;
  wrap("", 5, out);
  expect(out).toEqual([""]);
});

test("controls: keys and mouse become one input sample", () => {
  const c = new Controls();
  expect(c.key("KeyW", true)).toBe(true);
  expect(c.key("KeyD", true)).toBe(true);
  expect([c.moveX, c.moveZ]).toEqual([1, 1]);
  c.key("KeyA", true); // opposite keys cancel
  expect(c.moveX).toBe(0);
  c.key("Space", true);
  c.key("ShiftLeft", true);
  c.key("KeyE", true);
  c.mouseButton(0, true);
  c.mouseButton(1, true); // the middle button is not bound
  expect(c.buttons).toBe(BTN_JUMP | BTN_SPRINT | BTN_USE | BTN_PRIMARY);
  c.mouseButton(2, true); // the right button is the secondary action, held with the left
  c.key("KeyR", true);
  c.key("KeyG", true);
  c.key("KeyN", true);
  expect(c.buttons).toBe(BTN_JUMP | BTN_SPRINT | BTN_USE | BTN_PRIMARY | BTN_SECONDARY | BTN_RELOAD | BTN_MELEE | BTN_MOD);
  for (const code of ["KeyR", "KeyG", "KeyN"]) c.key(code, false);
  c.key("Space", false);
  c.mouseButton(0, false);
  expect(c.buttons).toBe(BTN_SPRINT | BTN_USE | BTN_SECONDARY);
  c.mouseButton(2, false);
  expect(c.key("KeyQ", true)).toBe(false);
  c.release();
  expect([c.moveX, c.moveZ, c.buttons]).toEqual([0, 0, 0]);

  // Stance keys toggle. One press goes down, the next stands up, and the other key switches stance.
  expect(c.key("KeyC", true)).toBe(true);
  c.key("KeyC", true); // the key repeating while held changes nothing
  c.key("KeyC", false);
  expect(c.buttons).toBe(BTN_CROUCH);
  c.key("KeyX", true);
  c.key("KeyX", false);
  expect(c.buttons).toBe(BTN_PRONE);
  c.key("KeyX", true);
  c.key("KeyX", false);
  expect(c.buttons).toBe(0);
  // Sprinting stands a crouched body up and sprints. Jumping stands a body up and does not also jump.
  c.key("KeyC", true);
  c.key("KeyC", false);
  c.key("ShiftLeft", true);
  expect(c.buttons).toBe(BTN_SPRINT);
  c.key("ShiftLeft", false);
  c.key("KeyX", true);
  c.key("KeyX", false);
  c.key("ShiftLeft", true); // a body lying down does not get up to sprint
  expect(c.buttons).toBe(BTN_PRONE | BTN_SPRINT);
  c.key("ShiftLeft", false);
  c.key("Space", true);
  expect(c.buttons).toBe(0);
  c.key("Space", false);
  c.key("Space", true);
  expect(c.buttons).toBe(BTN_JUMP);
  c.key("Space", false);
  // Losing focus lets go of keys but not of a stance.
  c.key("KeyC", true);
  c.release();
  expect(c.buttons).toBe(BTN_CROUCH);
  c.key("KeyC", true);
  expect(c.buttons).toBe(0);

  c.look(100, 0); // right turn lowers yaw
  expect(c.yaw).toBeCloseTo(-100 * LOOK_SPEED, 10);
  c.look(0, -100000); // looking up stops short of straight up
  expect(c.pitch).toBe(1.5);
  c.look(0, 100000);
  expect(c.pitch).toBe(-1.5);
});

test("controls driving a flyer: Space toggles its jump, held every tick, C rolls and X brakes while held, and on foot again they are stances", () => {
  const c = new Controls();
  // A stance chosen on foot is dropped, and a flyer found on the ground stays there.
  c.key("KeyC", true);
  c.key("KeyC", false);
  c.fly(true, false);
  expect([c.buttons, c.wing]).toEqual([0, false]);
  c.key("Space", true);
  c.key("Space", true); // repeating while held changes nothing
  expect([c.buttons, c.wing]).toEqual([BTN_JUMP, true]);
  c.key("Space", false);
  c.key("KeyC", true);
  c.key("KeyX", true);
  expect(c.buttons).toBe(BTN_JUMP | BTN_ROLL | BTN_BRAKE);
  c.key("KeyC", false);
  c.key("KeyX", false);
  expect(c.buttons).toBe(BTN_JUMP);
  // Losing focus keeps it up. Space again, or the flyer coming down, lets go of its jump.
  c.release();
  expect(c.buttons).toBe(BTN_JUMP);
  c.key("Space", true);
  c.key("Space", false);
  expect([c.buttons, c.wing]).toEqual([0, false]);
  c.key("Space", true);
  c.key("Space", false);
  c.land();
  expect([c.buttons, c.wing]).toEqual([0, false]);
  // Taken over in the air, it is kept up. Off it, C is a stance again and Space a jump.
  c.fly(true, true);
  expect(c.buttons).toBe(BTN_JUMP);
  c.fly(false, false);
  c.key("KeyC", true);
  c.key("KeyC", false);
  expect(c.buttons).toBe(BTN_CROUCH);
  c.key("KeyC", true);
  c.key("KeyC", false);
  c.key("Space", true);
  expect(c.buttons).toBe(BTN_JUMP);
});

test("the inventory screen turns clicks into commands and never changes anything by itself", () => {
  const inv = new Inventory(40);
  inv.set(0, stone, 80, 0, 0, 0);
  inv.set(5, berry, 9, 0, 0, 5000);
  const { session, sent } = fakeSession(inv);
  const ui = newUi();
  ui.registry = reg;
  const key = (slot: number) => CARRIED + slot * 4;
  const decode = (bytes: Uint8Array): number[] => {
    const r = new BitReader(bytes);
    return [r.bits(1), r.u8(), r.bits(1), r.u8(), r.u16(), r.u16()];
  };

  // A 4:3 window shows the box and the bag one at a time (bag-and-box.test.ts has them side by side).
  // While it is closed clicks do nothing. I opens it, which frees the mouse, and the keyboard still walks.
  ui.pointer(0, key(0), 0, 0, 0, session);
  expect(ui.key("KeyI", true, false, session)).toBe(true);
  expect(ui.screen<InventoryScreen>("inventory").open).toBe(true);
  expect(ui.wantsPointerLock).toBe(false);
  expect(ui.captureKeyboard).toBe(false);
  expect(ui.key("KeyW", true, false, session)).toBe(false);

  ui.build(4/3, fullHud(), session);
  Object.assign(session, { open: { name: "Box", inventory: new Inventory(8) } });
  ui.build(4/3,fullHud(),session);
  ui.pointer(0,BAG,0,0,0,session);
  ui.pointer(0,EMPTY,0,0,0,session);
  ui.build(4/3, fullHud(), session);

  // A click on a stack then on an empty slot sends one move of the whole stack, naming the item the client thinks it is moving.
  ui.pointer(0, key(0), 0, 0, 0, session);
  expect(ui.screen<InventoryScreen>("inventory").held).toBe(0);
  expect(sent.length).toBe(0);
  ui.pointer(0, key(7), 0, 0, 0, session);
  expect(sent.map((c) => c.op)).toEqual([CMD_MOVE]);
  expect(decode(sent[0]!.bytes)).toEqual([0, 0, 0, 7, 0, stone]);
  expect(ui.screen<InventoryScreen>("inventory").held).toBe(-1);
  expect(inv.count[0]).toBe(80); // the mirror waits for the server

  // Middle click picks up half. Putting a stack back on its own slot a while later cancels; an empty slot cannot be picked up.
  let now = 0;
  ui.screen<InventoryScreen>("inventory").clock = () => (now += 1000);
  ui.pointer(0, key(5), 0, 0, 1, session);
  ui.pointer(0, key(6), 0, 0, 0, session);
  expect(decode(sent[1]!.bytes)).toEqual([0, 5, 0, 6, 4, berry]);
  ui.pointer(0, key(0), 0, 0, 0, session);
  ui.pointer(0, key(0), 0, 0, 0, session);
  ui.pointer(0, key(20), 0, 0, 0, session);
  expect(sent.length).toBe(2);
  expect(ui.screen<InventoryScreen>("inventory").held).toBe(-1);
  // Two clicks at once send it across into the open box.
  ui.screen<InventoryScreen>("inventory").clock = () => (now += 100);
  ui.pointer(0, key(0), 0, 0, 0, session);
  ui.pointer(0, key(0), 0, 0, 0, session);
  const across = new BitReader(sent[2]!.bytes);
  expect([across.bits(1), across.varint(), across.bits(1), across.varint(), across.u16(), across.u16()]).toEqual([0, 0, 1, MOVE_AUTO, 0, stone]);
  sent.pop();

  // Right click uses the item, and does nothing on an empty slot.
  ui.pointer(0, key(5), 0, 0, 2, session);
  ui.pointer(0, key(21), 0, 0, 2, session);
  expect(sent.map((c) => c.op)).toEqual([CMD_MOVE, CMD_MOVE, CMD_USE]);
  const r = new BitReader(sent[2]!.bytes);
  expect([r.u8(), r.u16()]).toEqual([5, berry]);

  // A held stack the server takes away is let go. Hovering describes a stack.
  ui.pointer(0, key(5), 0, 0, 0, session);
  inv.set(5, 0, 0, 0, 0, 0);
  ui.build(4 / 3, new HudModel(), session);
  expect(ui.screen<InventoryScreen>("inventory").held).toBe(-1);
  ui.pointer(2, key(0), 0, 0, 0, session);
  ui.build(4 / 3, new HudModel(), session);
  expect(ui.frame.find(key(0))?.label).toBe("Stone");
  expect(ui.frame.find(key(0) + 3)?.text).toBe("×80");
  expect(ui.key("Escape", true, false, session)).toBe(true);
  expect(ui.screen<InventoryScreen>("inventory").open).toBe(false);
  expect(ui.wantsPointerLock).toBe(true);
});

test("every cue the interface hears by a literal name is in the catalogue", () => {
  const dir = join(import.meta.dir, "../../client/core/ui");
  let named = 0;
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    for (const m of readFileSync(join(dir, f), "utf8").matchAll(/\b(?:hear|heard|sound)\??\.?\("([a-z][a-z/_-]*)"\)/g)) {
      expect(() => cueKey(m[1]!), `${f}: ${m[1]}`).not.toThrow();
      named++;
    }
  }
  expect(named).toBeGreaterThan(20);
});

/** The bag of `inv` open beside an empty box, its slots laid out, and what the interface hears. */
function bagHeard(inv: Inventory) {
  const { session, sent } = fakeSession(inv);
  const ui = newUi();
  ui.registry = reg;
  ui.key("KeyI", true, false, session);
  ui.build(4 / 3, fullHud(), session);
  Object.assign(session, { open: { name: "Box", inventory: new Inventory(8) } });
  ui.build(4 / 3, fullHud(), session);
  ui.pointer(0, BAG, 0, 0, 0, session);
  ui.build(4 / 3, fullHud(), session);
  const heard: string[] = [];
  ui.hear = (cue) => heard.push(cue);
  return { ui, session, sent, heard };
}

test("a hover is heard where the mouse rests, not on each cell of a fast sweep", () => {
  const { ui, session, heard } = bagHeard(fullInventory());
  const key = (slot: number) => CARRIED + slot * 4;
  expect(ui.frame.find(key(0))?.interactive).toBe(true);
  let now = 1000;
  ui.clock = () => now;
  // Ten cells in 400 ms, 25 a second: the first is heard, the sweep after it is not.
  for (let i = 0; i < 10; i++, now += 40) ui.pointer(2, key(i), 0, 0, 0, session);
  expect(heard).toEqual(["hover"]);
  // Moving within a cell is not a new hover; a rest on each of three cells is.
  ui.pointer(2, key(9), 0, 0, 0, session);
  for (let i = 10; i < 13; i++) {
    now += 150;
    ui.pointer(2, key(i), 0, 0, 0, session);
  }
  expect(heard).toEqual(["hover", "hover", "hover", "hover"]);
  // A finger has no hover.
  now += 500;
  ui.pointer(2, key(20), 0, 0, 0, session, 1);
  expect(heard.length).toBe(4);
});

test("a stack picked up and put down is heard once each, with no click besides", () => {
  const inv = new Inventory(40);
  inv.set(0, stone, 80, 0, 0, 0);
  const { ui, session, sent, heard } = bagHeard(inv);
  const key = (slot: number) => CARRIED + slot * 4;
  const click = (k: number) => (ui.pointer(0, k, 0, 0, 0, session), ui.pointer(1, k, 0, 0, 0, session));
  click(key(0));
  expect(heard).toEqual(["slot/pick"]);
  click(key(7));
  expect([sent.map((c) => c.op), heard]).toEqual([[CMD_MOVE], ["slot/pick", "slot/drop"]]);
  // T over a stack sends it across: one drop.
  ui.pointer(2, key(0), 0, 0, 0, session);
  heard.length = 0;
  ui.key("KeyT", true, false, session);
  expect([sent.length, heard]).toEqual([2, ["slot/drop"]]);
});

test("a craft asked for is heard, one short of its inputs errs, and a finished job is heard", () => {
  // A registry of its own, so no craft asked by another test holds back stone.
  const reg = compileContent(CORE_CONTENT).registry!;
  const inv = new Inventory(40);
  for (const [slot, name] of ["core:stone", "core:wood", "core:thatch"].entries()) inv.set(slot, reg.index.get(name)!, 30, 0, 0, 0);
  const { session, sent } = fakeSession(inv);
  const progress = { xp: 0, level: 5, statPoints: 0, engramPoints: 40, engrams: [reg.index.get("core:engram-pick")!], jobs: [] as object[], version: 1 };
  Object.assign(session, { sessionState: SESSION_ALIVE, progress });
  const ui = newUi();
  ui.registry = reg;
  ui.key("KeyP", true, false, session);
  ui.key("KeyP", false, false, session);
  ui.screen<CharacterScreen>("character").selectTab(2);
  const build = () => ui.build(16 / 9, fullHud(), session);
  build();
  const pick = reg.index.get("core:pick")!;
  const made = reg.defs.flatMap((d, k) => (d?.type === "item" && d.craft && reg.craftAt[k] === 0 ? [k] : []));
  ui.pointer(2, KEY_CHAR_RECIPE + made.indexOf(pick) * 4, 0, 0, 0, session);
  const heard: string[] = [];
  ui.hear = (cue) => heard.push(cue);
  ui.key("KeyA", true, false, session);
  expect([sent.map((c) => c.op), heard]).toEqual([[CMD_CRAFT], ["craft/queue"]]);
  inv.set(2, 0, 0, 0, 0, 0);
  build();
  ui.key("KeyA", true, false, session);
  expect([sent.length, heard]).toEqual([1, ["craft/queue", "error"]]);
  // A job of three is heard done once, when its last unit is.
  heard.length = 0;
  for (const jobs of [[{ item: pick, left: 3, doneAt: 1100 }], [{ item: pick, left: 2, doneAt: 1200 }], [{ item: pick, left: 1, doneAt: 1300 }], [], []]) {
    progress.jobs = jobs;
    build();
  }
  expect(heard).toEqual(["craft/done"]);
});

test("a tribe's invite, joining and a new member are heard; its first word is not", () => {
  const { session } = fakeSession(new Inventory(40));
  const ui = newUi();
  ui.registry = reg;
  const heard: string[] = [];
  ui.hear = (cue) => heard.push(cue);
  const tribe = (t: object): void => {
    Object.assign(session, { tribe: { team: 0, name: "", rank: 0, members: [], invite: "", inviteBy: "", ...t } });
    ui.build(16 / 9, fullHud(), session);
  };
  tribe({ version: 1, team: 9, name: "Raptors", members: ["ada"] });
  tribe({ version: 2, team: 9, name: "Raptors", members: ["ada"] });
  expect(heard).toEqual([]);
  tribe({ version: 3, team: 9, name: "Raptors", members: ["ada", "bob"] });
  tribe({ version: 4, members: [], invite: "Dodos", inviteBy: "cy" });
  tribe({ version: 5, team: 4, name: "Dodos", members: ["cy", "ada"] });
  expect(heard).toEqual(["tribe", "tribe", "tribe"]);
});

test("a lock that wants its PIN, or takes one, is heard as the lock; a refusal errs", () => {
  const sentOf = (c: { op: number; bytes: Uint8Array }): number[] => {
    const r = new BitReader(c.bytes);
    return [c.op, r.u32(), r.u8()];
  };
  const world = flatWorld(2);
  const door = world.structs.add(reg.index.get("core:door_wood")!, 20, 1.5, 20, 0, 7, 6250);
  const { session, sent } = fakeSession(new Inventory(40));
  Object.assign(session, { sessionState: SESSION_ALIVE, world });
  const ui = newUi();
  ui.registry = reg;
  const menu = ui.screen<StructMenu>("structure");
  const heard: string[] = [];
  ui.hear = (cue) => heard.push(cue);
  ui.build(16 / 9, fullHud(), session);
  menu.answer(0, RESULT_PIN, 1000, session, door);
  expect([menu.pad, heard]).toEqual([STRUCT_USE, ["lock"]]);
  menu.close();
  // Locking it and giving it a PIN are each heard when the server says they are done.
  menu.begin(door);
  ui.build(16 / 9, fullHud(), session);
  ui.key("Digit4", true, false, session);
  expect(sentOf(sent.at(-1)!)).toEqual([CMD_STRUCT, door, STRUCT_LOCK]);
  menu.answer(sent.length, RESULT_OK, 2000);
  menu.begin(door);
  ui.key("Digit6", true, false, session);
  for (const code of ["Digit4", "Digit0", "Digit7", "Digit1"]) ui.key(code, true, false, session);
  ui.build(16 / 9, fullHud(), session);
  ui.pointer(0, KEY_PIN_BUTTON + 1, 0, 0, 0, session);
  expect(heard).toEqual(["lock", "lock", "click"]);
  menu.answer(sent.length, RESULT_OK, 3000);
  menu.answer(0, RESULT_DENIED, 4000);
  expect(heard).toEqual(["lock", "lock", "click", "lock", "error"]);
});

test("The map fits the screen and a pin names its destination before travel", () => {
  const world = flatWorld(8), hud = fullHud();
  const shapes: [string, number][] = [...ASPECTS, ["short landscape", 844 / 390]];
  for (const [name, aspect] of shapes) {
    for (const dead of [true, false]) {
      const { session, sent } = fakeSession(new Inventory(40));
      Object.assign(session, {
        sessionState: dead ? SESSION_DEAD : SESSION_ALIVE,
        choosing: CHOOSE_TRAVEL,
        placesList: 7,
        respawnPoints: [
          { kind: 0, name: "Plaza", x: 100, z: 100, readyAt: 0 },
          { kind: 1, name: "a place with a long name", x: 300, z: 200, readyAt: 2000 },
          { kind: 1, name: "Poolside", x: 400, z: 400, readyAt: 0 },
        ],
        markers: [1, 2, 3, 4, 5].map((i) => ({ kind: MARKER_DEATH, x: i * 100, y: 0, z: 511 - i * 90, tick: 100 * i })),
        world,
        own: { x: 256, y: 0, z: 256 },
        serverTick: 1000,
      });
      const ui = newUi();
      ui.registry = reg;
      if (name === "short landscape") {
        ui.canvasHeight = canvasHeight(844, 390);
        ui.frame.unit = 390 / ui.canvasHeight;
      }
      if (!dead) {
        expect(ui.key("KeyM", true, false, session)).toBe(true);
        ui.build(aspect, hud, session);
        ui.pointer(0, KEY_MAP_TOOLS, 0, 0, 0, session);
        ui.build(aspect, hud, session);
        ui.pointer(0, KEY_MAP_ATLAS, 0, 0, 0, session);
      }
      ui.build(aspect, hud, session);
      const f = ui.frame;
      for (let i = 0; i < f.count; i++) {
        const n = f.nodes[i]!;
        const where = `${name} dead=${dead} key=${n.key}`;
        expect(n.x, where).toBeGreaterThanOrEqual(-0.01);
        expect(n.y, where).toBeGreaterThanOrEqual(-0.01);
        expect(n.x + n.w, where).toBeLessThanOrEqual(f.width + 0.01);
        expect(n.y + n.h, where).toBeLessThanOrEqual((f.panelPage && i>=f.panelPage.start && i<f.panelPage.end ? f.panelPage.bottom : f.height) + 0.01);
        if (n.kind === K_TEXT && n.key >= KEY_CHOOSE_PANEL) expect(textWidth(n.text, n.style), where).toBeLessThanOrEqual(n.w + 0.01);
        for (let j = i + 1; j < f.count; j++) if (n.interactive && f.nodes[j]!.interactive) expect(overlaps(f, i, j), where).toBe(false);
      }
      expect(ui.wantsPointerLock).toBe(false);
      if (dead) {
        expect(f.find(KEY_CHOOSE_TITLE)!.text).toBe("Travel to");
        expect(f.find(KEY_CHOOSE_ROW + 1)!.text).toBe("a place with a long name · Ready in 0:34");
        expect(f.find(KEY_CHOOSE_ROW + 1)!.interactive).toBe(false);
        expect(f.find(KEY_CHOOSE_ROW + 2)!.text).toBe("Travel to Poolside");
        expect(f.find(KEY_MAP_IMAGE)).toBeNull();
        expect(f.find(KEY_CHOOSE_RISE)).toBeNull();
        ui.pointer(0, KEY_CHOOSE_ROW + 1, 0, 0, 0, session);
        const pin = f.find(KEY_CHOOSE_PIN + 2)!;
        const px = pin.x + pin.w / 2, py = pin.y + pin.h / 2;
        ui.pointer(0, KEY_CHOOSE_MAP, px, py, 0, session, 1);
        ui.build(aspect, hud, session);
        const action = f.find(KEY_CHOOSE_RISE)!;
        expect(action.text).toBe("Travel to Poolside");
        expect(action.y + action.h).toBeLessThanOrEqual(f.height - f.bottom);
        expect(action.y).toBeGreaterThan(f.find(KEY_CHOOSE_MAP)!.y + f.find(KEY_CHOOSE_MAP)!.h);
        expect(sent).toEqual([]);
        ui.key("Escape", true, false, session);
        ui.build(aspect, hud, session);
        expect(f.find(KEY_CHOOSE_RISE)).toBeNull();
        expect(ui.opened("menu")).toBe(false);
        ui.pointer(0, KEY_CHOOSE_MAP, px, py, 0, session);
        ui.build(aspect, hud, session);
        ui.pointer(0, KEY_CHOOSE_RISE, 0, 0, 0, session);
        ui.pointer(0, KEY_CHOOSE_ROW, 0, 0, 0, session);
        ui.build(aspect, hud, session);
        expect(f.find(KEY_CHOOSE_ROW + 2)!.text).toBe("Travelling to Poolside");
        expect(sent.map(c => [c.op, ...c.bytes])).toEqual([[CMD_RESPAWN, 2, 7]]);
        ui.results(1, RESULT_DENIED);
        ui.build(aspect, hud, session);
        expect(f.nodes.slice(0, f.count).some(n => n.text === "This place is unavailable.")).toBe(true);
        ui.pointer(0, KEY_CHOOSE_FILTER, 0, 0, 0, session);
        ui.input(KEY_CHOOSE_FILTER, "POOL");
        ui.build(aspect, hud, session);
        expect(f.find(KEY_CHOOSE_ROW)!.text).toBe("Travel to Poolside");
        expect(f.find(KEY_CHOOSE_ROW + 1)).toBeNull();
        expect(f.find(KEY_CHOOSE_RISE)).toBeNull();
        expect(ui.key("Enter", true, false, session)).toBe(true);
        expect(ui.screen<ChoosingScreen>("choosing").filter).toBe("POOL");
        ui.build(aspect, hud, session);
        expect(f.find(KEY_CHOOSE_ROW)!.focus).toBe(true);
        ui.key("Enter", true, false, session);
        expect(sent.map(c => [c.op, ...c.bytes])).toEqual([[CMD_RESPAWN, 2, 7], [CMD_RESPAWN, 2, 7]]);
      } else {
        // The map has the picture, a pin for each death and one for the survivor, and a line for each death.
        expect(f.find(KEY_CHOOSE_PANEL)).toBeNull();
        expect(f.find(KEY_MAP_IMAGE)!.w).toBe(f.find(KEY_MAP_IMAGE)!.h);
        expect(f.find(KEY_MAP_PIN + 4)).not.toBeNull();
        expect(f.find(KEY_MAP_PIN + 16)).not.toBeNull();
        expect(f.find(KEY_MAP_LINE + 4)!.text).toMatch(/^died  \d+\.\d lat  \d+\.\d lon  \d+ min ago$/);
        ui.pointer(0, KEY_CHOOSE_ROW, 0, 0, 0, session);
        expect(sent.length).toBe(0);
        expect(ui.key("Escape", true, false, session)).toBe(true);
        expect(ui.opened("map")).toBe(false);
      }
    }
  }
});

test("every respawn destination is reachable on one scrolling card", () => {
  for (const [name, aspect] of ASPECTS) {
    const { session, sent } = fakeSession(new Inventory(40));
    const places = Array.from({ length: 43 }, (_, i) => ({ kind: i < 3 ? 0 : 1, name: i < 3 ? `spawn ${i}` : `bed ${i}`, x: i, z: i, readyAt: i === 20 ? 6000 : 0 }));
    Object.assign(session, { sessionState: SESSION_DEAD, choosing: CHOOSE_DIED, placesList: 3, respawnPoints: places, markers: [], world: flatWorld(2), own: { x: 1, y: 0, z: 1 } });
    const ui = newUi();
    ui.registry = reg;
    const f = ui.frame;
    ui.build(aspect, fullHud(), session);
    expect(f.panelPage?.id, name).toBe("respawn");
    expect(f.panelPage!.bottom, name).toBeGreaterThan(f.height);
    for (const [i, place] of places.entries()) {
      const key = placeRow(i);
      expect(f.find(key)?.text).toContain(place.name);
      ui.pointer(0, key, 0, 0, 0, session);
      ui.results(sent.length, RESULT_DENIED);
    }
    expect(sent.map(c => [c.op, ...c.bytes])).toEqual(places.flatMap((_, i) => i === 20 ? [] : [[CMD_RESPAWN, i, 3]]));

  }
});

test("An arrival uses the displayed list and sends one request until the body arrives", () => {
  const { session, sent } = fakeSession(new Inventory(40));
  Object.assign(session, {
    sessionState: SESSION_DEAD, choosing: CHOOSE_ARRIVED, placesList: 7,
    respawnPoints: [{ kind: 0, name: "Pier", x: 1, z: 1, readyAt: 0 }], world: flatWorld(2),
  });
  const ui = newUi();
  ui.build(16 / 9, fullHud(), session);
  expect(ui.frame.find(KEY_CHOOSE_ROW)?.text).toBe("Arrive at Pier");
  session.placesList++;
  session.respawnPoints[0]!.name = "Park";
  ui.pointer(0, KEY_CHOOSE_ROW, 0, 0, 0, session);
  expect(sent).toEqual([]);
  ui.build(16 / 9, fullHud(), session);
  ui.pointer(0, KEY_CHOOSE_ROW, 0, 0, 2, session);
  expect(sent).toEqual([]);
  ui.pointer(0, KEY_CHOOSE_ROW, 0, 0, 0, session);
  ui.results(1, RESULT_OK);
  ui.pointer(0, KEY_CHOOSE_ROW, 0, 0, 0, session);
  expect(sent.map(c => [c.op, ...c.bytes])).toEqual([[CMD_RESPAWN, 0, 8]]);
  session.sessionState = SESSION_ALIVE;
  ui.build(16 / 9, fullHud(), session);
  expect(ui.opened("choosing")).toBe(false);
});

test("the character screen fits every window shape on every tab, and its buttons send what they say", () => {
  const engram = (name: string) => reg.index.get(name)!;
  const engrams = engramOrder(reg);
  // The making tab lists what is made in the hands, so a tile's place is a hand recipe's place among them.
  const recipes = reg.defs.flatMap((d, k) => (d?.type === "item" && d.craft && reg.craftAt[k] === 0 ? [k] : []));
  for (const [name, aspect] of ASPECTS) {
    const inv = new Inventory(40);
    ["core:stone", "core:wood", "core:thatch", "core:flint"].forEach((item, s) => inv.set(s, reg.index.get(item)!, 100, 0, 0, 0));
    const { session, sent } = fakeSession(inv);
    Object.assign(session, {
      sessionState: SESSION_ALIVE,
      ownKind: reg.index.get("core:survivor")!,
      // Level 20 with every engram learned but two, so the lists are as long as they get.
      progress: { xp: 99999, level: 20, statPoints: 19, engramPoints: 250, engrams: engrams.filter((e) => e !== engram("core:engram-waterskin") && e !== engram("core:engram-rifle")), jobs: [{ item: reg.index.get("core:hatchet")!, left: 3, doneAt: 5 }], version: 1 },
    });
    const ui = newUi();
    ui.registry = reg;
    expect(ui.key("KeyP", true, false, session)).toBe(true);
    expect(ui.wantsPointerLock).toBe(false);
    const f = ui.frame;
    const screen = ui.screen<CharacterScreen>("character");
    const fits = (where: string): void => {
      for (let i = 0; i < f.count; i++) {
        const n = f.nodes[i]!;
        const at = `${where} key=${n.key}`;
        expect(n.x, at).toBeGreaterThanOrEqual(-0.01);
        expect(n.y, at).toBeGreaterThanOrEqual(-0.01);
        expect(n.x + n.w, at).toBeLessThanOrEqual(f.width + 0.01);
        expect(n.y + n.h, at).toBeLessThanOrEqual((f.panelPage && i>=f.panelPage.start && i<f.panelPage.end ? f.panelPage.bottom : f.height) + 0.01);
        if (!n.panelClass?.includes("panel-ellipsis") && n.key >= KEY_CHAR_PANEL && n.kind === K_TEXT) expect(textWidth(n.text, n.style), at).toBeLessThanOrEqual(n.w + 0.01);
        for (let j = i + 1; j < f.count; j++) {
          const q = f.nodes[j]!;
          if (pageOf(f, i) !== pageOf(f, j)) continue;
          if (n.interactive && q.interactive) expect(overlaps(f, i, j), at).toBe(false);
          if (n.key >= KEY_CHAR_PANEL && q.key >= KEY_CHAR_PANEL && n.kind === K_TEXT && q.kind === K_TEXT) expect(overlaps(f, i, j), `${at} and ${q.key}`).toBe(false);
        }
      }
    };
    const seen = new Set<number>();
    for (let tab = 0; tab < 3; tab++) {
      screen.selectTab(tab);
      ui.build(aspect, fullHud(), session);
      fits(`${name} tab ${tab}`);
      for (let i = 0; i < f.count; i++) seen.add(f.nodes[i]!.key);
    }
    // Every engram has its tile on the one page, which scrolls.
    for (let n = 0; n < engrams.length; n++) expect(seen.has(KEY_CHAR_ENGRAM + n * 4)).toBe(true);

    screen.selectTab(0);
    ui.build(aspect, fullHud(), session);
    expect(f.find(KEY_CHAR_TITLE)!.text).toBe(`Level 20 · 99,999 / ${levelTable(reg)![20]!.toLocaleString("en-US")} xp`);
    expect(f.find(KEY_CHAR_POINTS)!.text).toBe("19 stat points  250 engram points");
    expect(f.find(KEY_CHAR_JOBS)!.text).toBe("making hatchet (3 to go)");
    // On the sheet a stat a point raises has a "+" while points wait, which says what a point adds. Torpidity has none.
    const speed = STAT_NAMES.indexOf("speed");
    expect([f.find(SHEET_CHAR + SHEET_PLUS + speed)!.text, f.find(SHEET_CHAR + SHEET_PLUS + speed)!.label]).toEqual(["+", "A point into speed: +1.5%"]);
    expect(f.find(SHEET_CHAR + SHEET_PLUS + STAT_NAMES.indexOf("torpidity"))).toBeNull();
    // The stats tab shows no engrams.
    expect(f.find(KEY_CHAR_ENGRAM)).toBeNull();
    ui.pointer(0, SHEET_CHAR + SHEET_PLUS + speed, 0, 0, 0, session);
    ui.pointer(0, KEY_CHAR_POINTS, 0, 0, 0, session); // a line, not a button

    // Engrams come lowest level first, under a heading per level. A learned tile is lit and has no corner, one within reach
    // shows its cost, and one too high shows the level it needs and is dark.
    screen.selectTab(1);
    ui.build(aspect, fullHud(), session);
    expect((reg.defs[engrams[0]!] as { level: number }).level).toBe(1);
    const tile = (n: number) => f.find(KEY_CHAR_ENGRAM + n * 4)!;
    const pickEngram = engrams.indexOf(engram("core:engram-pick"));
    expect(tile(pickEngram).label).toBe("Stone pick: Learned · made in the hands");
    expect(tile(pickEngram).panelClass).toContain("quality-1");
    expect(f.find(KEY_CHAR_ENGRAM + pickEngram * 4 + 3)).toBeNull();
    const skin = engrams.indexOf(engram("core:engram-waterskin"));
    expect(tile(skin).label.startsWith("Water skin: 6 points · made")).toBe(true);
    expect(f.find(KEY_CHAR_ENGRAM + skin * 4 + 3)!.text).toBe("6 pt");
    const rifle = engrams.indexOf(engram("core:engram-rifle"));
    expect([tile(rifle).label, f.find(KEY_CHAR_ENGRAM + rifle * 4 + 3)!.text, tile(rifle).alpha]).toEqual(["Long rifle: Needs level 35 · 18 points", "Lv 35", 0.45]);
    expect([f.find(KEY_CHAR_LEVEL + 1)!.text, f.find(KEY_CHAR_LEVEL + 35)!.text]).toEqual(["Level 1", "Level 35 · locked"]);
    // The head keeps the points in view, and the grid's page leaves it uncovered.
    expect(f.find(KEY_CHAR_POINTS)!.text).toBe("250 engram points");
    expect(pageOf(f, f.nodes.indexOf(f.find(KEY_CHAR_POINTS)!))).toBe(f.midPage);
    expect(f.panelPage!.head).toBeGreaterThan(0);
    // A press chooses a tile and the head shows it; a second press soon after learns it, if it can be learned.
    screen.engrams.clock = () => 5000;
    for (const n of [rifle, rifle, skin, skin]) {
      ui.build(aspect, fullHud(), session);
      ui.pointer(0, KEY_CHAR_ENGRAM + n * 4, 0, 0, 0, session);
    }
    ui.build(aspect, fullHud(), session);
    expect(f.find(KEY_CHAR_SHOW + 1)!.text).toBe("Water skin");
    expect(f.find(KEY_CHAR_SHOW + 3)!.text).toBe("Learn");

    // The making tab lists only what a learned engram unlocks, its inputs in its tile's words, and the queue in the head.
    screen.selectTab(2);
    ui.build(aspect, fullHud(), session);
    const pickRow = recipes.indexOf(reg.index.get("core:pick")!);
    expect(f.find(KEY_CHAR_RECIPE + pickRow * 4)!.label.startsWith("Pick: 1 stone, 1 wood, 10 thatch · 2 s a unit · ")).toBe(true);
    expect(f.find(KEY_CHAR_RECIPE + recipes.indexOf(reg.index.get("core:waterskin")!) * 4)).toBeNull();
    expect(f.find(KEY_CHAR_RECIPE + recipes.indexOf(reg.index.get("core:spear")!) * 4)).not.toBeNull();
    expect(f.find(KEY_CHAR_POINTS)!.text).toBe("Making hatchet · 3 to go");
    ui.pointer(0, KEY_CHAR_RECIPE + pickRow * 4, 0, 0, 0, session);
    ui.build(aspect, fullHud(), session);
    expect(f.find(KEY_CHAR_SHOW + 3)!.text).toBe("Craft 1");
    ui.pointer(0, KEY_CHAR_SHOW + 3, 0, 0, 0, session);

    expect(sent.map((c) => c.op)).toEqual([CMD_SPEND, CMD_LEARN, CMD_CRAFT]);
    expect(sent[0]!.bytes[0]).toBe(speed);
    expect(new BitReader(sent[1]!.bytes).u16()).toBe(engram("core:engram-waterskin"));
    const r = new BitReader(sent[2]!.bytes);
    expect([r.u16(), r.u8()]).toEqual([reg.index.get("core:pick")!, 1]);
    // Only one screen shows at a time, so the map key puts this one away.
    ui.key("KeyM", true, false, session);
    expect([screen.open, ui.opened("map")]).toEqual([false, true]);
  }
});

test("the engram grid answers to a search, the arrows, Enter and E; the recipe grid to A", () => {
  // A registry of its own, so no craft asked by another test holds back stone.
  const reg = compileContent(CORE_CONTENT).registry!;
  const inv = new Inventory(40);
  inv.set(0, reg.index.get("core:stone")!, 30, 0, 0, 0);
  inv.set(1, reg.index.get("core:wood")!, 30, 0, 0, 0);
  inv.set(2, reg.index.get("core:thatch")!, 30, 0, 0, 0);
  const { session, sent } = fakeSession(inv);
  const engrams = engramOrder(reg);
  const pick = reg.index.get("core:engram-pick")!;
  Object.assign(session, { sessionState: SESSION_ALIVE, progress: { xp: 0, level: 5, statPoints: 0, engramPoints: 40, engrams: [pick], jobs: [], version: 1 } });
  const ui = newUi();
  ui.registry = reg;
  ui.key("KeyP", true, false, session);
  ui.key("KeyP", false, false, session);
  const screen = ui.screen<CharacterScreen>("character");
  screen.selectTab(1);
  const f = ui.frame;
  const build = () => ui.build(16 / 9, fullHud(), session);
  const press = (code: string) => (ui.key(code, true, false, session), ui.key(code, false, false, session), build());
  build();
  const tiles = () => f.nodes.slice(0, f.count).filter((n) => n.key >= KEY_CHAR_ENGRAM && n.key < KEY_CHAR_RECIPE && (n.key - KEY_CHAR_ENGRAM) % 4 === 0);
  expect(tiles().length).toBe(engrams.length);
  // The first that can be learned is chosen to begin with. Right moves along, down to the row below, near the same place.
  const first = tiles().find((n) => n.alpha !== 0.45 && !n.panelClass!.includes("quality-1"))!;
  expect(screen.engrams.chosen).toBe(engrams[(first.key - KEY_CHAR_ENGRAM) / 4]);
  press("ArrowRight");
  const right = tiles()[tiles().indexOf(first) + 1]!;
  expect([ui.menuFocus, f.find(KEY_CHAR_SHOW + 1)!.text]).toEqual([right.key, right.label.split(":")[0]]);
  press("ArrowDown");
  const below = f.find(ui.menuFocus)!;
  expect(below.y).toBeGreaterThan(right.y);
  // Up from the top row reaches the search, which then has the keyboard; typing there narrows the grid.
  for (let i = 0; i < 40 && ui.menuFocus !== KEY_CHAR_SEARCH; i++) press("ArrowUp");
  expect([ui.menuFocus, screen.keyboard()]).toEqual([KEY_CHAR_SEARCH, true]);
  expect(ui.key("KeyH", true, false, session)).toBe(false);
  ui.input(KEY_CHAR_SEARCH, "hatchet");
  build();
  expect(tiles().length).toBeGreaterThan(0);
  expect(tiles().every((n) => n.label.toLowerCase().includes("hatchet"))).toBe(true);
  // The choice moves to a tile the search finds.
  expect(tiles().some((n) => engrams[(n.key - KEY_CHAR_ENGRAM) / 4] === screen.engrams.chosen)).toBe(true);
  // Down leaves the search for the chosen tile, and Enter learns it.
  press("ArrowDown");
  expect(screen.keyboard()).toBe(false);
  const hatchet = reg.index.get("core:engram-hatchet")!;
  for (let i = 0; i < 5 && screen.engrams.chosen !== hatchet; i++) press("ArrowRight");
  press("Enter");
  expect(sent.map((c) => [c.op, new BitReader(c.bytes).u16()])).toEqual([[CMD_LEARN, hatchet]]);
  session.progress.engrams.push(hatchet);
  session.progress.version++;
  build();
  expect(f.find(KEY_CHAR_SHOW + 2)?.text).toContain("Learned");
  expect(f.find(KEY_CHAR_SHOW + 3)).toBeNull();
  // E learns the tile under the mouse before the chosen one; nothing is sent for one out of reach.
  ui.input(KEY_CHAR_SEARCH, "");
  build();
  const rifle = f.find(KEY_CHAR_ENGRAM + engrams.indexOf(reg.index.get("core:engram-rifle")!) * 4)!;
  ui.pointer(2, rifle.key, 0, 0, 0, session);
  build();
  expect(f.find(KEY_CHAR_SHOW + 1)!.text).toBe("Long rifle");
  expect(f.find(KEY_CHAR_SHOW + 3)!.interactive).toBe(false);
  press("KeyE");
  expect(sent.length).toBe(1);
  // Nothing matched shows a line, not an empty page.
  ui.input(KEY_CHAR_SEARCH, "zzzz");
  build();
  expect([tiles().length, f.find(KEY_CHAR_XP + 3)!.text]).toEqual([0, "Nothing matches the search."]);
  ui.input(KEY_CHAR_SEARCH, "");

  // On Hand crafting a recipe short of its inputs is dark, the head lists have / need, and A makes all that can be made.
  screen.selectTab(2);
  build();
  const made = reg.defs.flatMap((d, k) => (d?.type === "item" && d.craft && reg.craftAt[k] === 0 ? [k] : []));
  const pickTile = f.find(KEY_CHAR_RECIPE + made.indexOf(reg.index.get("core:pick")!) * 4)!;
  expect([pickTile.alpha, f.find(pickTile.key + 3)!.text]).toEqual([1, "×3"]);
  ui.pointer(0, pickTile.key, 0, 0, 0, session);
  build();
  expect([1, 2, 3].map((i) => [f.find(KEY_CHAR_SHOW + 5 + (i - 1) * 3 + 1)!.text, f.find(KEY_CHAR_SHOW + 5 + (i - 1) * 3 + 2)!.text])).toEqual([["Stone", "30 / 1"], ["Wood", "30 / 1"], ["Thatch", "30 / 10"]]);
  expect(f.find(KEY_CHAR_SHOW + 4)!.text).toBe("Craft all ×3");
  // A with no tile under the mouse or focused is the body's, to walk with.
  expect(ui.key("KeyA", true, false, session)).toBe(false);
  ui.key("KeyA", false, false, session);
  ui.pointer(2, pickTile.key, 0, 0, 0, session);
  press("KeyA");
  const r = new BitReader(sent[1]!.bytes);
  expect([sent[1]!.op, r.u16(), r.u8()]).toEqual([CMD_CRAFT, reg.index.get("core:pick")!, 3]);
  expect(f.find(pickTile.key + 3)).toBeNull();
  ui.results(2, RESULT_DENIED);
  build();
  expect(f.find(pickTile.key + 3)?.text).toBe("×3");
  press("KeyA");
  ui.results(3, RESULT_OK);
  build();
  expect(f.find(pickTile.key + 3)).toBeNull();
  session.progress.jobs = [{ item: reg.index.get("core:pick")!, left: 3, doneAt: 1100 }];
  session.progress.version++;
  build();
  expect(f.find(pickTile.key + 3)?.text).toBe("×1");
  inv.set(2, 0, 0, 0, 0, 0);
  build();
  expect([pickTile.key, f.find(pickTile.key)!.alpha, f.find(pickTile.key + 3)]).toEqual([pickTile.key, 0.45, null]);
  expect(f.find(KEY_CHAR_SHOW + 5 + 2 * 3 + 2)!.panelClass).toContain("station-short");
  expect(f.find(pickTile.key)!.label).toContain("Gather from trees");
  press("KeyA");
  expect(sent.length).toBe(3);
});

test("with hundreds of engrams and things to make, each tile of the character screen still does what it says", () => {
  // 230 more things to make, each with its engram: past the hundredth engram and the two hundredth thing.
  const more: Def[] = [];
  for (let i = 0; i < 230; i++) {
    more.push({ type: "item", class: "resource", id: `core:thing${i}`, label: `thing ${i}`, stack: 10, craft: { needs: [{ item: "core:stone", count: 1 }], seconds: 1, xp: 1 } });
    more.push({ type: "engram", id: `core:engram-thing${i}`, label: `Thing ${i}`, level: 1, cost: 0, item: `core:thing${i}` });
  }
  const made = compileContent([...CORE_CONTENT, ...more]);
  expect(made.errors).toEqual([]);
  const big = made.registry!;
  const engrams = engramOrder(big);
  expect(engrams.length).toBeGreaterThan(230);
  const inv = new Inventory(40);
  inv.set(0, big.index.get("core:stone")!, 50, 0, 0, 0);
  const { session, sent } = fakeSession(inv);
  const progress = { xp: 0, level: 1, statPoints: 0, engramPoints: 0, engrams: [] as number[], jobs: [], version: 1 };
  Object.assign(session, { sessionState: SESSION_ALIVE, ownKind: big.index.get("core:survivor")!, progress });
  const ui = newUi();
  ui.registry = big;
  ui.key("KeyP", true, false, session);
  const screen = ui.screen<CharacterScreen>("character");
  screen.engrams.clock = screen.recipes.clock = () => 1000;
  const f = ui.frame;
  /** Presses twice the tile whose words start with `words`. */
  const press = (tab: number, words: string): void => {
    screen.selectTab(tab);
    ui.build(16 / 9, fullHud(), session);
    const keys = new Set<number>();
    for (let i = 0; i < f.count; i++) {
      expect(keys.has(f.nodes[i]!.key), `key ${f.nodes[i]!.key} twice`).toBe(false);
      keys.add(f.nodes[i]!.key);
    }
    const tile = f.nodes.slice(0, f.count).find((n) => n.key >= KEY_CHAR_ENGRAM && n.label.startsWith(words));
    if (!tile) throw new Error(`no tile says ${words}`);
    ui.pointer(0, tile.key, 0, 0, 0, session);
    ui.pointer(0, tile.key, 0, 0, 0, session);
  };
  for (const i of [3, 150, 229]) press(1, `Thing ${i}:`);
  progress.engrams = engrams;
  for (const i of [3, 150, 229]) press(2, `Thing ${i}:`);
  const asked = sent.map((c) => [c.op, big.ids[new BitReader(c.bytes).u16()]]);
  expect(asked).toEqual([
    [CMD_LEARN, "core:engram-thing3"],
    [CMD_LEARN, "core:engram-thing150"],
    [CMD_LEARN, "core:engram-thing229"],
    [CMD_CRAFT, "core:thing3"],
    [CMD_CRAFT, "core:thing150"],
    [CMD_CRAFT, "core:thing229"],
  ]);
});

test("the chat box cycles through available channels and sends a line on Enter", () => {
  const ui = newUi();
  const { session, said } = fakeSession(new Inventory(40));
  const hud = new HudModel();
  ui.build(16 / 9, hud, session);
  expect(ui.frame.find(KEY_CHAT_INPUT)).toBeNull();
  // Enter opens it on the global channel. The key that opened it does not also send an empty line, however long it is held.
  expect(ui.key("Enter", true, false, session)).toBe(true);
  expect(ui.key("Enter", true, true, session)).toBe(true);
  expect(ui.key("Enter", false, false, session)).toBe(true);
  expect([ui.chat.open, ui.chat.channel]).toEqual([true, TEXT_GLOBAL]);
  expect(ui.captureKeyboard).toBe(true);
  expect(ui.wantsPointerLock).toBe(false);
  ui.build(16 / 9, hud, session);
  const field = ui.frame.find(KEY_CHAT_INPUT)!;
  expect([field.kind, field.focus, field.interactive]).toEqual([K_INPUT, true, true]);
  expect(ui.frame.find(KEY_CHAT_TAG)!.text).toBe("Global");
  // Every other key is typing, the console's key included, and none of it reaches the body.
  for (const code of ["KeyW", "Backquote", "Slash", "Insert", "KeyI", "Digit1", "Space"]) expect(ui.key(code, true, false, session)).toBe(false);
  expect(ui.console.open).toBe(false);
  expect(ui.screen<InventoryScreen>("inventory").open).toBe(false);
  ui.input(KEY_CHAT_INPUT, "  hello there  ");
  ui.build(16 / 9, hud, session);
  expect(ui.frame.find(KEY_CHAT_INPUT)!.text).toBe("  hello there  ");
  expect(ui.key("Enter", true, false, session)).toBe(true);
  expect(said).toEqual([{ channel: TEXT_GLOBAL, words: "hello there" }]);
  expect([ui.chat.open, ui.chat.input]).toEqual([false, ""]);
  expect(ui.wantsPointerLock).toBe(true);

  // Insert opens the local channel and the slash key the tribe's. Tab cycles the channels this survivor can use.
  ui.key("Insert", true, false, session);
  expect(ui.chat.channel).toBe(TEXT_LOCAL);
  expect(ui.key("Tab", true, false, session)).toBe(true);
  expect(ui.chat.channel).toBe(TEXT_GLOBAL); // In no tribe, so that channel is skipped.
  ui.key("Tab", true, false, session);
  expect(ui.chat.channel).toBe(TEXT_LOCAL);
  (session.tribe as { name: string }).name = "Night Shift";
  ui.key("Tab", true, false, session);
  expect(ui.chat.channel).toBe(TEXT_TRIBE);
  ui.key("Tab", true, true, session); // A held key counts once.
  expect(ui.chat.channel).toBe(TEXT_TRIBE);
  // A click on the channel's name does what Tab does.
  ui.build(16 / 9, hud, session);
  ui.pointer(0, KEY_CHAT_TAG, 0, 0, 0, session);
  expect(ui.chat.channel).toBe(TEXT_ALLIANCE);
  ui.key("Tab", true, false, session);
  expect(ui.chat.channel).toBe(TEXT_GLOBAL);
  // Escape shuts it and sends nothing. An empty line sends nothing either.
  ui.input(KEY_CHAT_INPUT, "never mind");
  expect(ui.key("Escape", true, false, session)).toBe(true);
  expect([ui.chat.open, ui.chat.input]).toEqual([false, ""]);
  // The slash key opens the box with the slash typed, for a command; Tab reaches the tribe's channel.
  ui.key("Slash", true, false, session);
  expect([ui.chat.open, ui.chat.input]).toEqual([true, "/"]);
  ui.input(KEY_CHAT_INPUT, "   ");
  ui.key("Enter", true, false, session);
  expect(ui.chat.open).toBe(false);
  expect(said.length).toBe(1);
  ui.key("NumpadEnter", true, false, session);
  ui.input(KEY_CHAT_INPUT, "x".repeat(500));
  expect(ui.chat.input.length).toBe(MAX_CHAT_CHARS);
  ui.key("NumpadEnter", true, false, session);
  expect(said[1]).toEqual({ channel: TEXT_GLOBAL, words: "x".repeat(MAX_CHAT_CHARS) });

  // On a server with no global channel, Enter opens the local channel and Tab never lands on Global.
  (session as { globalChat: boolean }).globalChat = false;
  ui.key("Enter", true, false, session);
  expect(ui.chat.channel).toBe(TEXT_LOCAL);
  ui.key("Tab", true, false, session);
  expect(ui.chat.channel).toBe(TEXT_TRIBE);
  ui.key("Tab", true, false, session);
  expect(ui.chat.channel).toBe(TEXT_ALLIANCE);
  ui.key("Tab", true, false, session);
  expect(ui.chat.channel).toBe(TEXT_LOCAL);
  ui.key("Escape", true, false, session);
  // The console still opens over everything, and while it is open the chat keys are typing in it.
  ui.key("Backquote", true, false, session);
  expect(ui.key("Slash", true, false, session)).toBe(false);
  expect(ui.chat.open).toBe(false);
  expect(ui.key("Enter", true, false, session)).toBe(true);
  expect(ui.chat.open).toBe(false);
});

test("what is said goes to the chat box and what the console printed stays in the console; lines show for a while, then fade", () => {
  const ui = newUi();
  const { session } = fakeSession(new Inventory(40));
  const s = session as unknown as { log: { channel: number; text: string }[]; logVersion: number; serverTick: number };
  const tell = (channel: number, text: string): void => {
    s.log.push({ channel, text });
    s.logVersion++;
  };
  const hud = new HudModel();
  const rows = (): { text: string; alpha: number; style: number }[] => {
    const out = [];
    for (let i = 0; i < ui.frame.count; i++) {
      const n = ui.frame.nodes[i]!;
      if ((n.key >= KEY_CHAT_ROW && n.key < KEY_CHAT_ROW + 8) || (n.key >= KEY_CHAT_HISTORY && n.key < KEY_CHAT_HISTORY + 10000)) out.push({ text: n.text, alpha: n.alpha, style: n.style });
    }
    return out;
  };
  tell(TEXT_CONSOLE, "x 1.00  y 2.00  z 3.00  alive");
  tell(TEXT_NOTICE, "bob invites you to join Night Shift.");
  tell(TEXT_GLOBAL, "ada: hello");
  tell(TEXT_LOCAL, "bob: over here");
  tell(TEXT_TRIBE, "cy: the wall is up");
  ui.build(16 / 9, hud, session);
  expect(rows().map((r) => r.text)).toEqual(["ada: hello", "[Local] bob: over here", "[Tribe] cy: the wall is up"]);
  expect(new Set(rows().map((r) => r.style)).size).toBe(3);
  expect(rows().every((r) => r.alpha === 1)).toBe(true);
  expect(ui.console.lines).toEqual(["x 1.00  y 2.00  z 3.00  alive", "bob invites you to join Night Shift."]);
  ui.build(16 / 9, hud, session);
  expect(rows().length).toBe(3);
  s.serverTick = 1000 + 11 * 30;
  ui.build(16 / 9, hud, session);
  expect(rows()[0]!.alpha).toBeCloseTo(.825, 5);
  tell(TEXT_ALLIANCE, "di: anyone?");
  ui.build(16 / 9, hud, session);
  expect(rows()[2]!.text).toBe("[Alliance] di: anyone?");
  expect(rows().slice(0, 2).every(r => Math.abs(r.alpha - .825) < .001)).toBe(true);
  expect(rows()[2]!.alpha).toBe(1);
  s.serverTick = 1000 + 13 * 30;
  ui.build(16 / 9, hud, session);
  expect(rows().map((r) => r.alpha)).toEqual([.65, .65, 1]);
  ui.key("Enter", true, false, session);
  ui.build(16 / 9, hud, session);
  expect(rows().length).toBe(5);
  expect(rows().every((r) => r.alpha === 1)).toBe(true);
  for (let i = 0; i < 20; i++) tell(TEXT_GLOBAL, `ada: ${i} ` + "word ".repeat(30));
  ui.build(16 / 9, hud, session);
  expect(rows().length).toBeGreaterThan(25);
  expect(rows()[0]!.text.startsWith("ada: 19")).toBe(true);
  expect(rows().at(-1)!.text).toContain("Night Shift");
  expect(ui.frame.panelPage!.bottom).toBeGreaterThan(ui.frame.height);
  for (let i = 0; i < 300; i++) tell(TEXT_GLOBAL, `ada: ${i}`);
  ui.build(16 / 9, hud, session);
  expect(rows().map(r => r.text)).toEqual(Array.from({length: 100}, (_, i) => "ada: " + (299 - i)));
});

test("the list of what can be done to a piece fits every window shape, whatever the piece is made of, and its digits and presses send what they say", () => {
  const world = flatWorld(2);
  const refs = ["foundation_stone", "wall_metal", "windowframe_wood", "ceiling_thatch", "door_metal", "storage_large", "vault", "bed", "bunk_bed"].map((name, i) => world.structs.add(reg.index.get(`core:${name}`)!, 20 + i * 6, 1, 20, 0, 7, 1 + i * 400));
  for (const [name, aspect] of ASPECTS) {
    for (const ref of refs) {
      const { session, sent } = fakeSession(new Inventory(40));
      Object.assign(session, { sessionState: SESSION_ALIVE, world });
      const ui = newUi();
      ui.registry = reg;
      ui.screen<StructMenu>("structure").begin(ref);
      ui.build(aspect, fullHud(), session);
      const f = ui.frame;
      expect(ui.wantsPointerLock).toBe(false);
      expect(f.find(KEY_STRUCT_PANEL)).not.toBeNull();
      for (let i = 0; i < f.count; i++) {
        const n = f.nodes[i]!;
        if (n.key < KEY_STRUCT_PANEL || n.key > KEY_PIN_CLEAR) continue;
        const where = `${name} ref=${ref} key=${n.key} "${n.text}"`;
        expect(n.x, where).toBeGreaterThanOrEqual(-0.01);
        expect(n.x + n.w, where).toBeLessThanOrEqual(f.width + 0.01);
        expect(n.y + n.h, where).toBeLessThanOrEqual((f.panelPage && i>=f.panelPage.start && i<f.panelPage.end ? f.panelPage.bottom : f.height) + 0.01);
        // A line of text fits its row. A button's words fit the button with a little to spare each side.
        if (n.text !== "") expect(textWidth(n.text, n.style), where).toBeLessThanOrEqual(n.w - (n.kind === K_TEXT ? 0 : 8) + 0.01);
        for (let j = i + 1; j < f.count; j++) if (n.interactive && f.nodes[j]!.interactive) expect(overlaps(f, i, j), where).toBe(false);
      }
      // The third digit demolishes the piece and closes the list. With the list closed a digit is not the list's.
      expect(ui.key("Digit3", true, false, session)).toBe(true);
      expect(sent.map((c) => [c.op, new BitReader(c.bytes).u32(), c.bytes[4]])).toEqual([[CMD_STRUCT, ref, STRUCT_DEMOLISH]]);
      expect([ui.screen<StructMenu>("structure").open, ui.key("Digit3", true, false, session)]).toEqual([false, false]);
      // A press on the first line asks to pick the piece up.
      ui.screen<StructMenu>("structure").begin(ref);
      ui.pointer(0, KEY_STRUCT_BUTTON, 0, 0, 0, session);
      expect(sent[1]!.bytes[4]).toBe(STRUCT_PICKUP);
      // Another screen closes it. If the piece has gone, there is nothing to list.
      ui.screen<StructMenu>("structure").begin(ref);
      ui.key("KeyM", true, false, session);
      expect(ui.screen<StructMenu>("structure").open).toBe(false);
    }
  }
  const { session } = fakeSession(new Inventory(40));
  Object.assign(session, { sessionState: SESSION_ALIVE, world });
  const ui = newUi();
  ui.registry = reg;
  ui.screen<StructMenu>("structure").begin(refs[0]!);
  world.structs.remove(refs[0]!);
  ui.build(16 / 9, fullHud(), session);
  expect([ui.screen<StructMenu>("structure").open, ui.frame.find(KEY_STRUCT_PANEL)]).toEqual([false, null]);
});

test("structure actions and dialogs fit touch screens with safe areas", () => {
  const world = flatWorld(2);
  const kinds = ["phase_wall_open_tek", "workstation", "fabricator_lit", "bed"].map((name) => reg.index.get(`core:${name}`)!);
  const refs = kinds.map((kind, i) => world.structs.add(kind, 18 + i * 7, 1.5, 20, 0, 7, 1200));
  const hud = fullHud();
  for (const [width, height, left, top, right, bottom] of [[568, 320, 0, 0, 0, 0], [844, 390, 47, 0, 47, 21], [390, 844, 0, 47, 0, 34], [320, 568, 0, 20, 0, 0]] as const) {
    const { session, sent } = fakeSession(new Inventory(40));
    Object.assign(session, { sessionState: SESSION_ALIVE, world });
    const ui = newUi(), f = ui.frame;
    ui.registry = reg;
    ui.inputDevice = 2;
    ui.touchPlay = new TouchPlay();
    ui.layer = touchLayout;
    ui.canvasHeight = canvasHeight(width, height);
    const unit = height / ui.canvasHeight;
    Object.assign(f, { unit, left: left / unit, top: top / unit, right: right / unit, bottom: bottom / unit });
    const menu = ui.screen<StructMenu>("structure");
    const fits = (panelKey: number) => {
      ui.build(width / height, hud, session);
      const panel = f.find(panelKey)!;
      expect(panel.x).toBeGreaterThanOrEqual(f.left);
      expect(panel.y).toBeGreaterThanOrEqual(f.top);
      expect(panel.x + panel.w).toBeLessThanOrEqual(f.width - f.right);
      expect(panel.y + panel.h).toBeLessThanOrEqual(f.height - f.bottom);
      expect(!!f.find(KEY_STRUCT_BACK)?.interactive).toBe(panelKey === KEY_PIN_PANEL);
      expect(f.nodes.slice(0, f.count).some(n => n.interactive && n.text === "×")).toBe(false);
      for (const [i, n] of f.nodes.slice(0, f.count).entries()) {
        if (n.owner !== panel.owner || !n.interactive) continue;
        expect(n.w * unit).toBeGreaterThanOrEqual(44);
        expect(n.h * unit).toBeGreaterThanOrEqual(44);
        for (let j = 0; j < f.count; j++) if (i !== j && f.nodes[j]!.interactive) expect(overlaps(f, i, j)).toBe(false);
      }
    };
    menu.undoable = true;
    for (const [i, ref] of refs.entries()) {
      menu.begin(ref);
      fits(KEY_STRUCT_PANEL);
      const count = actionsOf(reg, kinds[i]!).length + 1;
      expect(f.find(KEY_STRUCT_BUTTON + count - 1)!.text).toBe(`${count}  Undo your last piece`);
    }
    menu.begin(refs[0]!);
    fits(KEY_STRUCT_PANEL);
    expect(f.find(KEY_STRUCT_HEALTH)!.text).toContain("Open");
    const phase = f.find(KEY_STRUCT_BUTTON)!;
    expect(phase.text).toBe("1  Set to solid wall");
    ui.pointer(0, phase.key, phase.x + 1, phase.y + 1, 0, session, 1);
    expect(sent[0]!.bytes[4]).toBe(STRUCT_TEK_SOLID);

    menu.begin(refs[1]!);
    fits(KEY_STRUCT_PANEL);
    expect(f.find(KEY_STRUCT_HEALTH)!.text).toContain("60 slots");
    // The workstation's chair is sat in first, so its PIN is the seventh.
    ui.key("Digit7", true, false, session);
    fits(KEY_PIN_PANEL);
    menu.begin(refs[3]!);
    fits(KEY_STRUCT_PANEL);
    // The bed's list: sit, lie down, name, travel. Naming opens the dialog.
    ui.key("Digit6", true, false, session);
    fits(KEY_PIN_PANEL);
    expect(f.find(KEY_STRUCT_NAME_INPUT)!.focus).toBe(true);
  }
});

/** A creature of `kind` alone in a sample: entity 9 of generation 3, named Rex, of team 7 (the fake session's tribe) or `team`. */
function tameSample(kind: string, team = 7): RemoteSample {
  const r = new RemoteSample();
  [r.count, r.id[0], r.gen[0], r.kind[0], r.team[0], r.level[0], r.name[0]] = [1, 9, 3, reg.index.get(kind)!, team, 30, "Rex"];
  return r;
}

/** The wheel asked for on creature 9 of `r`, as a hold asks for it, then built twice: the stand-in gives way, and it opens. */
function holdWheel(ui: Ui, session: ClientSession, r: RemoteSample, aspect = 16 / 9): TameWheel {
  [WHEEL_CODE.want, WHEEL_CODE.people] = [9, r];
  ui.build(aspect, fullHud(), session);
  ui.build(aspect, fullHud(), session);
  return ui.screen<TameWheel>("tame-wheel");
}

/** What was sent of `op`: CMD_ORDER as [creature, order], CMD_OPEN as [creature]. */
const sentOf = (sent: { op: number; bytes: Uint8Array }[], op: number): number[][] =>
  sent.filter((c) => c.op === op).map((c) => { const b = new BitReader(c.bytes); return op === CMD_ORDER ? [b.u32(), b.u8()] : [b.u32()]; });

test("the tame wheel fits every window shape, a digit each cell, its words in their cells and no box over another", () => {
  for (const [name, aspect] of ASPECTS) {
    const { session } = fakeSession(new Inventory(40));
    const ui = newUi(), f = ui.frame;
    ui.registry = reg;
    const wheel = holdWheel(ui, session, tameSample("core:raptor"), aspect);
    expect([wheel.open, ui.wantsPointerLock, ui.captureKeyboard]).toEqual([true, false, true]);
    expect(wheel.cells.map((c) => c.word)).toEqual(["Ride", "Inventory", "Follow", "Wander", "Stance", "Mating", "Rename"]);
    for (let i = 0; i < f.count; i++) {
      const n = f.nodes[i]!;
      if (n.key < KEY_WHEEL || n.key >= KEY_WHEEL + 200) continue;
      const where = `${name} key=${n.key} "${n.text}"`;
      expect(n.x >= -.01 && n.y >= -.01 && n.x + n.w <= f.width + .01 && n.y + n.h <= f.height + .01, where).toBe(true);
      if (n.text !== "") expect(textWidth(n.text, n.style), where).toBeLessThanOrEqual(n.w + .01);
    }
    const cells = wheel.cells.map((_, k) => f.nodes.indexOf(f.find(KEY_WHEEL_CELL + k)!));
    for (const a of cells) for (const b of cells) if (a < b) expect(overlaps(f, a, b), name).toBe(false);
    expect(f.find(KEY_WHEEL_CELL + 4)!.label).toBe("5  Stance: Neutral: it fights back");
  }
});

test("on the tame wheel a digit or a press sends what its cell says: inventory, follow or stay, wander, a stance, mating, a name, a ride", () => {
  const { session, sent } = fakeSession(new Inventory(40));
  const ui = newUi(), f = ui.frame, pressed: string[] = [];
  ui.registry = reg;
  ui.pressKey = (code) => pressed.push(code);
  const r = tameSample("core:raptor");
  let wheel = holdWheel(ui, session, r);
  // With no saddle on, Ride cannot be chosen. The second digit opens its inventory and shuts the wheel.
  ui.key("Digit1", true, false, session);
  expect([wheel.open, pressed, sent.length, wheel.cells[0]!.state]).toEqual([true, [], 0, "no saddle"]);
  ui.key("Digit2", true, false, session);
  expect([wheel.open, sentOf(sent, CMD_OPEN)]).toEqual([false, [[9]]]);
  const pick = (...codes: string[]): number[] => {
    wheel = holdWheel(ui, session, r);
    for (const code of codes) {
      ui.key(code, true, false, session);
      ui.build(16 / 9, fullHud(), session);
    }
    expect(wheel.open).toBe(false);
    return sentOf(sent, CMD_ORDER).at(-1)!;
  };
  expect(pick("Digit3")).toEqual([9, ORDER_FOLLOW]);
  expect(pick("Digit4")).toEqual([9, ORDER_WANDER]);
  // Stance opens the stances' ring; Escape there goes back to the wheel.
  wheel = holdWheel(ui, session, r);
  ui.key("Digit5", true, false, session);
  ui.build(16 / 9, fullHud(), session);
  expect([wheel.ring, wheel.cells.map((c) => c.word), wheel.cells[1]!.state]).toEqual([1, ["Passive", "Neutral", "Aggressive", "Your target"], "now"]);
  ui.key("Escape", true, false, session);
  ui.build(16 / 9, fullHud(), session);
  expect([wheel.open, wheel.ring, wheel.cells.length]).toEqual([true, 0, 7]);
  ui.key("Escape", true, false, session);
  expect(wheel.open).toBe(false);
  expect(pick("Digit5", "Digit3")).toEqual([9, ORDER_STANCE + 2]);
  expect(pick("Digit5", "Digit4")).toEqual([9, ORDER_YOURS]);
  expect(pick("Digit6")).toEqual([9, ORDER_MATE]);
  // Told it follows and may mate, the same cells stay it and forbid mating.
  Object.assign(session, { looked: { id: 9, orders: { stance: 2, following: true, wandering: false, mating: true } } });
  expect(pick("Digit3")).toEqual([9, ORDER_STAY]);
  expect(pick("Digit6")).toEqual([9, ORDER_UNMATE]);
  // A young one cannot mate yet.
  r.grown[0] = 99999;
  wheel = holdWheel(ui, session, r);
  ui.key("Digit6", true, false, session);
  expect([wheel.open, wheel.cells[5]!.state]).toEqual([true, "too young"]);
  r.grown[0] = 0;
  // Rename asks for the name; Enter sends it by the creature's handle.
  ui.key("Digit7", true, false, session);
  ui.build(16 / 9, fullHud(), session);
  expect([wheel.naming, f.find(KEY_WHEEL_NAME_INPUT)!.focus, f.find(KEY_WHEEL_NAME_INPUT)!.text]).toEqual([true, true, "Rex"]);
  ui.input(KEY_WHEEL_NAME_INPUT, "Blue");
  ui.key("Enter", true, false, session);
  const named = new BitReader(sent.at(-1)!.bytes);
  expect([sent.at(-1)!.op, named.u32(), named.string(MAX_NAME_BYTES), wheel.open]).toEqual([CMD_NAME, makeHandle(9, 3), "Blue", false]);
  // Saddled, Ride presses the use key, as a tap does, and sends nothing itself.
  r.gear[GEAR_WORN] = reg.index.get("core:saddle_raptor")!;
  const before = sent.length;
  wheel = holdWheel(ui, session, r);
  ui.key("Digit1", true, false, session);
  expect([wheel.open, pressed, sent.length]).toEqual([false, ["KeyE"], before]);
  // A press on a cell's box, or on the disc where a cell is, chooses it. The hub and a press off the wheel shut it.
  wheel = holdWheel(ui, session, r);
  ui.pointer(0, KEY_WHEEL_CELL + 3, 0, 0, 0, session);
  expect(sentOf(sent, CMD_ORDER).at(-1)).toEqual([9, ORDER_WANDER]);
  wheel = holdWheel(ui, session, r);
  const disc = f.find(KEY_WHEEL_DISC)!, at = (k: number): [number, number] => {
    const a = (k / 7) * Math.PI * 2 - Math.PI / 2;
    return [disc.x + disc.w / 2 + Math.cos(a) * disc.w * .39, disc.y + disc.h / 2 + Math.sin(a) * disc.h * .39];
  };
  ui.pointer(2, KEY_WHEEL_DISC, ...at(5), 0, session);
  ui.build(16 / 9, fullHud(), session);
  expect([wheel.lit, f.find(KEY_WHEEL_FOOT + 1)!.text]).toEqual([5, "Forbid mating"]);
  ui.pointer(0, KEY_WHEEL_DISC, ...at(1), 0, session);
  expect([wheel.open, sentOf(sent, CMD_OPEN).length]).toEqual([false, 2]);
  for (const key of [KEY_WHEEL_HUB, KEY_WHEEL_BACKDROP]) {
    wheel = holdWheel(ui, session, r);
    const was = sent.length;
    ui.pointer(0, key, 0, 0, 0, session);
    expect([wheel.open, sent.length]).toEqual([false, was]);
  }
});

test("the tame wheel lists the turtle's shell, and shuts on a creature that is not the tribe's", () => {
  const { session, sent } = fakeSession(new Inventory(40));
  const ui = newUi();
  ui.registry = reg;
  const turtle = tameSample("core:carbonemys");
  let wheel = holdWheel(ui, session, turtle);
  expect(wheel.cells.at(-1)!.word).toBe("Retract");
  ui.key(`Digit${wheel.cells.length}`, true, false, session);
  turtle.anim[0] = SHELL_ACTION << ANIM_ACTION_SHIFT;
  wheel = holdWheel(ui, session, turtle);
  expect(wheel.cells.at(-1)!.word).toBe("Emerge");
  ui.key(`Digit${wheel.cells.length}`, true, false, session);
  expect(sentOf(sent, CMD_ORDER)).toEqual([[9, ORDER_RETRACT], [9, ORDER_EMERGE]]);
  // Another tribe's or a wild one: the wheel does not stay, and nothing is drawn.
  for (const team of [8, 0]) {
    wheel = holdWheel(ui, session, tameSample("core:raptor", team));
    expect([wheel.open, ui.frame.find(KEY_WHEEL_DISC)]).toEqual([false, null]);
  }
});

const WATCH_ORDERS = [
  [1, "Watch tribes", SENTRY_TRIBES],
  [2, "Watch tribes and wild", SENTRY_WILD],
  [3, "Off", SENTRY_OFF],
] as const;

test("the wheel offers the next watch only when the tame can stand watch", () => {
  const { session, sent } = fakeSession(new Inventory(40));
  const ui = newUi(), sample = tameSample("core:parasaur");
  ui.registry = reg;
  const orders = { stance: 1, following: false, wandering: false, mating: false, watch: 0 };
  Object.assign(session, { looked: { id: 9, orders } });
  expect(holdWheel(ui, session, sample).actions).not.toContain(W_SENTRY);
  for (const [watch, word, mode] of WATCH_ORDERS) {
    orders.watch = watch;
    const wheel = holdWheel(ui, session, sample, 9 / 16), i = wheel.actions.indexOf(W_SENTRY);
    expect(wheel.cells[i]?.word).toBe(word);
    const first = ui.frame.find(KEY_WHEEL_WORD + i)!.text, second = ui.frame.find(KEY_WHEEL_STATE + i)?.text;
    expect([first, second].filter(Boolean).join(" ")).toContain(word);
    ui.key(`Digit${i + 1}`, true, false, session);
    expect(wheel.open).toBe(false);
    const { op, bytes } = sent.at(-1)!, r = new BitReader(bytes);
    expect([op, bytes.length, r.u32(), r.u16(), r.u8()]).toEqual([CMD_SENTRY, 7, 9, 3, mode]);
  }
});

test("a species with seats is ridden bare from the wheel; a saddle species needs it", () => {
  const { session, sent } = fakeSession(new Inventory(40));
  const ui = newUi(), pressed: string[] = [];
  // The stand-in Raptor has seats and no saddle is made for it (tests/fixtures/bareback.ts).
  ui.registry = barebackRegistry();
  ui.pressKey = (code) => pressed.push(code);
  let wheel = holdWheel(ui, session, tameSample("core:raptor"));
  expect(wheel.cells[0]).toEqual({ word: "Ride", state: "", says: "Ride Rex", able: true });
  ui.key("Digit1", true, false, session);
  expect([wheel.open, pressed, sent.length]).toEqual([false, ["KeyE"], 0]);
  wheel = holdWheel(ui, session, tameSample("core:trike"));
  expect(wheel.cells[0]).toEqual({ word: "Ride", state: "no saddle", says: "It cannot be ridden: no saddle", able: false });
});

test("the tame wheel fits touch screens with safe areas: every cell a thumb wide, and a tap on one chooses it", () => {
  const hud = fullHud();
  for (const [width, height, left, top, right, bottom] of [[568, 320, 0, 0, 0, 0], [844, 390, 47, 0, 47, 21], [390, 844, 0, 47, 0, 34], [320, 568, 0, 20, 0, 0]] as const) {
    const { session, sent } = fakeSession(new Inventory(40));
    const ui = newUi(), f = ui.frame;
    ui.registry = reg;
    ui.inputDevice = 2;
    ui.touchPlay = new TouchPlay();
    ui.layer = touchLayout;
    ui.canvasHeight = canvasHeight(width, height);
    const unit = height / ui.canvasHeight;
    Object.assign(f, { unit, left: left / unit, top: top / unit, right: right / unit, bottom: bottom / unit });
    const where = `${width}x${height}`;
    const wheel = holdWheel(ui, session, tameSample("core:carbonemys"), width / height);
    ui.build(width / height, hud, session);
    for (let i = 0; i < f.count; i++) {
      const n = f.nodes[i]!;
      if (n.key < KEY_WHEEL || n.key >= KEY_WHEEL + 200) continue;
      expect(n.x >= f.left - .01 && n.y >= f.top - .01 && n.x + n.w <= f.width - f.right + .01 && n.y + n.h <= f.height - f.bottom + .01, `${where} ${n.key}`).toBe(true);
      if (n.interactive) expect(Math.min(n.w, n.h) * unit, `${where} ${n.key}`).toBeGreaterThanOrEqual(43.99);
    }
    const tapped = f.find(KEY_WHEEL_CELL + 2)!;
    ui.pointer(0, tapped.key, tapped.x + tapped.w / 2, tapped.y + tapped.h / 2, 0, session, 1);
    expect([wheel.open, sentOf(sent, CMD_ORDER)], where).toEqual([false, [[9, ORDER_FOLLOW]]]);
  }
});

test("what can be used can be locked and given a PIN from the list; the PIN panel takes four digits, fits every window, and remembers a PIN that worked", () => {
  const world = flatWorld(2);
  const door = world.structs.add(reg.index.get("core:door_wood")!, 20, 1.5, 20, 0, 7, 6250);
  const wall = world.structs.add(reg.index.get("core:wall_wood")!, 26, 1.5, 20, 0, 7, 10000);
  const sentOf = (c: { op: number; bytes: Uint8Array }): number[] => {
    const r = new BitReader(c.bytes);
    return c.bytes.length > 5 ? [c.op, r.u32(), r.u8(), r.u16()] : [c.op, r.u32(), r.u8()];
  };
  for (const [name, aspect] of ASPECTS) {
    const { session, sent } = fakeSession(new Inventory(40));
    Object.assign(session, { sessionState: SESSION_ALIVE, world });
    const ui = newUi();
    ui.registry = reg;
    const menu = ui.screen<StructMenu>("structure");
    const fits = (): void => {
      ui.build(aspect, fullHud(), session);
      const f = ui.frame;
      for (let i = 0; i < f.count; i++) {
        const n = f.nodes[i]!;
        if (n.key < KEY_STRUCT_PANEL || n.key > KEY_PIN_CLEAR) continue;
        const where = `${name} key=${n.key} "${n.text}"`;
        expect(n.x, where).toBeGreaterThanOrEqual(-0.01);
        expect(n.y, where).toBeGreaterThanOrEqual(-0.01);
        expect(n.x + n.w, where).toBeLessThanOrEqual(f.width + 0.01);
        expect(n.y + n.h, where).toBeLessThanOrEqual((f.panelPage && i>=f.panelPage.start && i<f.panelPage.end ? f.panelPage.bottom : f.height) + 0.01);
        if (n.text !== "") expect(textWidth(n.text, n.style), where).toBeLessThanOrEqual(n.w - (n.kind === K_TEXT ? 0 : 8) + 0.01);
        for (let j = i + 1; j < f.count; j++) if (n.interactive && f.nodes[j]!.interactive) expect(overlaps(f, i, j), where).toBe(false);
      }
    };
    // A wall has three actions and a door six. The fourth digit does nothing to a wall.
    menu.begin(wall);
    fits();
    expect([ui.frame.find(KEY_STRUCT_BUTTON + 2)?.text, ui.frame.find(KEY_STRUCT_BUTTON + 3)]).toEqual(["3  Take it down", null]);
    ui.key("Digit4", true, false, session);
    expect([sent.length, menu.open]).toEqual([0, true]);
    menu.begin(door);
    fits();
    expect([3, 4, 5].map((n) => ui.frame.find(KEY_STRUCT_BUTTON + n)!.text)).toEqual(["4  Lock it", "5  Unlock it", "6  Give it a PIN"]);
    ui.key("Digit4", true, false, session);
    expect([sentOf(sent[0]!), menu.open]).toEqual([[CMD_STRUCT, door, STRUCT_LOCK], false]);
    // The sixth asks for the digits first. They show as stars, Backspace takes one back, and the fourth sends them.
    menu.begin(door);
    ui.key("Digit6", true, false, session);
    expect([menu.open, menu.pad, sent.length, ui.wantsPointerLock]).toEqual([true, STRUCT_PIN, 1, false]);
    fits();
    expect(ui.frame.find(KEY_PIN_DIGITS)!.text).toBe("____");
    for (const code of ["Digit4", "Numpad0", "Digit9", "Backspace", "Digit7"]) expect(ui.key(code, true, false, session)).toBe(true);
    ui.build(aspect, fullHud(), session);
    expect(ui.frame.find(KEY_PIN_DIGITS)!.text).toBe("●●●_");
    ui.pointer(0, KEY_PIN_BUTTON + 1, 0, 0, 0, session);
    expect([sentOf(sent[1]!), menu.open, menu.pad]).toEqual([[CMD_STRUCT, door, STRUCT_PIN, 4071], false, 0]);
    // "No PIN" takes the PIN away.
    menu.begin(door);
    ui.key("Digit6", true, false, session);
    ui.build(aspect, fullHud(), session);
    ui.pointer(0, KEY_PIN_CLEAR, 0, 0, 0, session);
    expect(sentOf(sent[2]!)).toEqual([CMD_STRUCT, door, STRUCT_PIN, NO_PIN]);

    // When someone outside its tribe uses it, the server answers that it wants its PIN, and the panel asks.
    menu.answer(0, RESULT_PIN, 1000, session, door);
    expect([menu.open, menu.pad]).toEqual([true, STRUCT_USE]);
    fits();
    expect([ui.frame.find(KEY_PIN_PANEL) !== null, ui.frame.find(KEY_PIN_CLEAR)]).toEqual([true, null]);
    for (const code of ["Digit1", "Digit2", "Digit3", "Digit4"]) ui.key(code, true, false, session);
    expect(sentOf(sent[3]!)).toEqual([CMD_STRUCT, door, STRUCT_USE, 1234]);
    // A wrong PIN is reported and not remembered. The next press asks again.
    menu.answer(sent.length, RESULT_DENIED, 2000);
    expect(menu.notice).toBe("That is not its PIN");
    menu.answer(0, RESULT_PIN, 3000, session, door);
    expect(menu.pad).toBe(STRUCT_USE);
    for (const code of ["Digit4", "Digit0", "Digit7", "Digit1"]) ui.key(code, true, false, session);
    menu.answer(sent.length, RESULT_OK, 4000);
    // After a right PIN, that door is sent its PIN without asking.
    menu.answer(0, RESULT_PIN, 5000, session, door);
    expect([menu.open, sentOf(sent[sent.length - 1]!)]).toEqual([false, [CMD_STRUCT, door, STRUCT_USE, 4071]]);
    menu.ask(wall);
    const n = sent.length;
    expect(ui.key("Escape", true, false, session)).toBe(true);
    expect([menu.open, sent.length]).toEqual([false, n]);
  }
});

test("the full vault scrolls and its last slot moves the authoritative stack", () => {
  for (const [name, aspect] of ASPECTS) {
    const { session, sent } = fakeSession(fullInventory());
    const vault = new Inventory(350);
    vault.set(0, stone, 5, 0, 0, 0);
    vault.set(349, berry, 7, 0, 0, 0);
    Object.assign(session, { open: { name: "vault", inventory: vault }, sessionState: SESSION_ALIVE });
    const ui = newUi();
    ui.registry = reg;
    ui.build(aspect, fullHud(), session);
    const f = ui.frame;
    expect((f.sidePage ?? f.panelPage)?.id,name).toBe("storage");
    expect(f.find(STORED + 349*4 + 3)?.text).toBe("×7");
    ui.pointer(0,EMPTY,0,0,0,session);
    ui.build(aspect,fullHud(),session);
    expect(f.find(STORED+348*4)?.label).toBe("Empty");
    expect((f.sidePage ?? f.panelPage)!.bottom).toBeGreaterThan(f.height);
    ui.pointer(0,STORED+349*4,0,0,0,session);
    ui.pointer(0,BAG,0,0,0,session);
    ui.build(aspect,fullHud(),session);
    ui.pointer(0,CARRIED,0,0,0,session);
    const r = new BitReader(sent[0]!.bytes);
    expect([sent[0]!.op,r.bits(1),r.varint(),r.bits(1),r.varint(),r.u16(),r.u16()]).toEqual([CMD_MOVE,1,349,0,0,0,berry]);
    expect(vault.count[349]).toBe(7);
  }
});

/** The breeding fields of a creature whose species does not breed. */
const GROWN_ONE = { saddled: false, breeds: false, mating: false, female: false, stage: 3, maturity: 1, mate: 0, wait: 0 };
/** A tame's numbers as lane R's subject sends them: points wild, mutated and tamed, and its vitals now and at most. */
const NUMBERS = {
  xp: 0, nextXp: 0, levelCap: 0, wild: [4, 3, 2, 5, 0, 6, 1, 2, 0, 0, 0, 0], mutated: [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], tamed: [1, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0],
  healthNow: 410, healthMax: 512.5, staminaNow: 150, staminaMax: 300, oxygenNow: 150, oxygenMax: 150, foodNow: 900, foodMax: 1000,
  torporNow: 610, torporMax: 1000, load: 12, capacity: 160, melee: 1.25, speed: 1, imprint: 0, mutMat: 2, mutPat: 0, mother: "", father: "", saddle: 0, saddleQuality: 0,
};
const raptor = reg.index.get("core:raptor")!;

test("a creature looked into says how its taming goes; one just tamed is asked a name for, and Enter sends it", () => {
  const narcotic = reg.index.get("core:narcotic")!;
  const saddle = reg.index.get("core:saddle_pteranodon")!;
  for (const [name, aspect] of ASPECTS) {
    const { session, sent } = fakeSession(fullInventory());
    const inside = new Inventory(20);
    inside.set(2, narcotic, 3, 0, 0, 0);
    inside.set(3, stone, 1, 0, 0, 0);
    inside.set(4, saddle, 1, 0, 0, 0);
    Object.assign(session, { sessionState: SESSION_ALIVE, open: { name: "", inventory: inside, kind: raptor }, subject: { ...NUMBERS, taming: true, owned: false, level: 30, progress: 0.4, te: 0.946, torpor: 0.61, food: 0.9 } });
    const ui = newUi();
    ui.registry = reg;
    ui.build(aspect, fullHud(), session);
    const f = ui.frame;
    const words = () => f.nodes.slice(0, f.count).map(n => n.text);
    expect((f.sidePage ?? f.panelPage)?.id,name).toBe("tame");
    // Its sheet: taming and how well, and its torpor as the server counts it, which has no "+".
    expect(words()).toEqual(expect.arrayContaining(["Taming","40%","Effectiveness","95%","Torpidity","610.0 / 1,000.0"]));
    expect(f.find(SHEET_BAG + SHEET_PLUS + 8)).toBeNull();
    // A right click on a narcotic in it feeds it, and on a saddle puts it on (the server says whether it fits). On
    // anything else in it, nothing happens.
    ui.pointer(0, STORED + 2 * 4, 0, 0, 2, session);
    ui.pointer(0, STORED + 3 * 4, 0, 0, 2, session);
    ui.pointer(0, STORED + 4 * 4, 0, 0, 2, session);
    const r = new BitReader(sent[0]!.bytes);
    const r2 = new BitReader(sent[1]!.bytes);
    expect([sent.length, sent[0]!.op, r.varint(), r.u16(), sent[1]!.op, r2.varint(), r2.u16()]).toEqual([2, CMD_FEED, 2, narcotic, CMD_FEED, 4, saddle]);
    Object.assign(session, { subject: { ...NUMBERS, taming: false, owned: true, level: 42, progress: 0, te: 0.81, torpor: 0, food: 0.5, ...GROWN_ONE } });
    ui.build(aspect, fullHud(), session);
    expect(words()).toEqual(expect.arrayContaining(["Level 42","Raptor","Taming effectiveness","81%"]));

    // The naming panel opens over everything and takes the keyboard.
    ui.key("Escape", true, false, session);
    Object.assign(session, { open: null, subject: null });
    session.tamed.push({ handle: 0x1234, kind: reg.index.get("core:raptor")!, level: 42, te: 81 }, { handle: 0x99, kind: reg.index.get("core:parasaur")!, level: 3, te: 100 });
    ui.build(aspect, fullHud(), session);
    expect([ui.screen<NamePrompt>("naming").open, ui.captureKeyboard, ui.wantsPointerLock]).toEqual([true, true, false]);
    expect([f.find(KEY_NAME_TITLE)!.text, f.find(KEY_NAME_INPUT)!.focus]).toEqual(["Tamed: a raptor, level 42", true]);
    for (const key of [KEY_NAME_PANEL, KEY_NAME_TITLE, KEY_NAME_INPUT]) {
      const n = f.find(key)!;
      expect(n.x, name).toBeGreaterThanOrEqual(-0.01);
      expect(n.x + n.w, name).toBeLessThanOrEqual(f.width + 0.01);
      if (n.kind === K_TEXT) expect(textWidth(n.text, n.style), name).toBeLessThanOrEqual(n.w + 0.01);
    }
    // A letter key is typing. It does not reach the body or another screen.
    expect(ui.key("KeyI", true, false, session)).toBe(false);
    expect(ui.screen<InventoryScreen>("inventory").open).toBe(false);
    ui.input(KEY_NAME_INPUT, "Blue");
    expect(ui.key("Enter", true, false, session)).toBe(true);
    // Closing the inventory told the server the creature was shut, which was the third command sent.
    const named = new BitReader(sent[3]!.bytes);
    expect([sent[3]!.op, named.u32(), named.string(24)]).toEqual([CMD_NAME, 0x1234, "Blue"]);
    // The next tame is asked about in turn. Escape leaves it unnamed, and then there is nothing left to ask.
    ui.build(aspect, fullHud(), session);
    expect([ui.screen<NamePrompt>("naming").open, f.find(KEY_NAME_TITLE)!.text]).toEqual([true, "Tamed: a parasaur, level 3"]);
    ui.key("Escape", true, false, session);
    ui.build(aspect, fullHud(), session);
    expect([ui.screen<NamePrompt>("naming").open, sent.length, session.tamed.length, f.find(KEY_NAME_PANEL)]).toEqual([false, 4, 0, null]);
    // What Sir. EE tames while he leads he names himself: no panel takes the view or the keyboard, then or afterwards.
    const { own } = session, flags = own.mflags;
    own.mflags |= MF_LED;
    session.tamed.push({ handle: 0x55, kind: reg.index.get("core:parasaur")!, level: 9, te: 100 });
    ui.build(aspect, fullHud(), session);
    own.mflags = flags;
    ui.build(aspect, fullHud(), session);
    expect([ui.screen<NamePrompt>("naming").open, ui.captureKeyboard, session.tamed.length, f.find(KEY_NAME_PANEL)]).toEqual([false, false, 0, null]);
  }
});

test("a tame's name is cut to the 24 bytes the server takes, whatever the script, with no letter cut in two", () => {
  const { session, sent } = fakeSession(new Inventory(40));
  const ui = newUi();
  ui.registry = reg;
  const cases = [
    ["a name of thirty letters, no less", "a name of thirty letters"],
    // Thirteen letters of two bytes each: twelve fit.
    ["Абвгдежзийклм", "Абвгдежзийкл"],
    // Twenty-three bytes, then one that takes four.
    ["Rex the twenty-third..\u{1F996}", "Rex the twenty-third.."],
    ["恐竜恐竜恐竜恐竜恐竜", "恐竜恐竜恐竜恐竜"],
  ] as const;
  for (const [typed, kept] of cases) {
    session.tamed.push({ handle: 7, kind: reg.index.get("core:raptor")!, level: 1, te: 50 });
    ui.build(16 / 9, fullHud(), session);
    ui.input(KEY_NAME_INPUT, typed);
    expect(ui.screen<NamePrompt>("naming").typed).toBe(kept);
    ui.key("Enter", true, false, session);
    // The server reads the name with this limit, and refuses the command if it is longer.
    const r = new BitReader(sent[sent.length - 1]!.bytes);
    expect([sent[sent.length - 1]!.op, r.u32(), r.string(MAX_NAME_BYTES), r.overflow]).toEqual([CMD_NAME, 7, kept, false]);
  }
});

test("one's own tame's sheet orders it, spends its levels with a +, and renames it; its buttons fit every window", () => {
  for (const [name, aspect] of ASPECTS) {
    const { session, sent } = fakeSession(fullInventory());
    const subject = { ...NUMBERS, taming: false, owned: true, level: 12, progress: 0, te: 0.8, torpor: 0, food: 0.7, id: 77, points: 2, stance: 1, following: false, wandering: false, ...GROWN_ONE };
    // The view holds the tame, by its index and generation, so a rename can name it.
    const sampleRemote = (out: { id: Int32Array; gen: Uint16Array; count: number }) => ((out.id[0] = 77), (out.gen[0] = 3), (out.count = 1));
    Object.assign(session, { sessionState: SESSION_ALIVE, open: { name: "Blue", inventory: new Inventory(20), kind: raptor }, subject, sampleRemote });
    const ui = newUi();
    ui.registry = reg;
    ui.build(aspect, fullHud(), session);
    const f = ui.frame;
    expect([f.find(KEY_OPEN_ORDER)!.text, f.find(KEY_OPEN_ORDER + 1)!.text, f.find(KEY_OPEN_WANDER)!.text, f.find(SHEET_BAG + SHEET_PLUS + 6) !== null], name).toEqual(["Follow", "Neutral", "Wander", true]);
    // Its rows: health as now / most, its points wild + mutated + tamed, and melee as a percent.
    const said = f.nodes.slice(0, f.count).map((n) => n.text);
    expect(said, name).toEqual(expect.arrayContaining(["Health", "410.0 / 512.5", "4 + 2m + 1", "125.0%", "2 levels to spend", "12 / 160 kg · 0 / 20 slots"]));
    for (let i = 0; i < f.count; i++) {
      const n = f.nodes[i]!;
      if (!n.interactive) continue;
      expect(n.x, `${name} ${n.key}`).toBeGreaterThanOrEqual(-0.01);
      expect(n.x + n.w, `${name} ${n.key}`).toBeLessThanOrEqual(f.width + 0.01);
      if (n.text) expect(textWidth(n.text, n.style), `${name} ${n.key} "${n.text}"`).toBeLessThanOrEqual(n.w + 0.01);
      for (let j = i + 1; j < f.count; j++) if (f.nodes[j]!.interactive && pageOf(f, i) === pageOf(f, j)) expect(overlaps(f, i, j), `${name} ${n.key} ${f.nodes[j]!.key}`).toBe(false);
    }
    // Follow, the next stance, and a level into melee.
    ui.pointer(0, KEY_OPEN_ORDER, 0, 0, 0, session);
    ui.pointer(0, KEY_OPEN_ORDER + 1, 0, 0, 0, session);
    ui.pointer(0, SHEET_BAG + SHEET_PLUS + 6, 0, 0, 0, session);
    expect(sent.map((c) => [c.op, new BitReader(c.bytes).u32(), c.bytes[4]])).toEqual([[CMD_ORDER, 77, ORDER_FOLLOW], [CMD_ORDER, 77, ORDER_STANCE + 2], [CMD_ORDER, 77, ORDER_LEVEL + 6]]);
    // While it follows, the button offers the other order. With no levels to spend there is no "+".
    Object.assign(subject, { following: true, points: 0, stance: 2 });
    ui.build(aspect, fullHud(), session);
    expect([f.find(KEY_OPEN_ORDER)!.text, f.find(KEY_OPEN_ORDER + 1)!.text, f.find(SHEET_BAG + SHEET_PLUS + 6)]).toEqual(["Stay", "Aggressive", null]);
    ui.pointer(0, KEY_OPEN_ORDER, 0, 0, 0, session);
    expect(sent[3]!.bytes[4]).toBe(ORDER_STAY);
    // A press on its name gives a field with the name in it; Enter sends the new one, by the tame's handle.
    ui.pointer(0, SHEET_BAG + SHEET_NAME, 0, 0, 0, session);
    ui.build(aspect, fullHud(), session);
    expect([f.find(SHEET_BAG + SHEET_NAME_INPUT)?.text, ui.captureKeyboard], name).toEqual(["Blue", true]);
    ui.input(SHEET_BAG + SHEET_NAME_INPUT, "Rexy");
    expect(ui.key("Enter", true, false, session)).toBe(true);
    const named = new BitReader(sent[4]!.bytes);
    expect([sent[4]!.op, named.u32(), named.string(MAX_NAME_BYTES)]).toEqual([CMD_NAME, (3 << 20) | 77, "Rexy"]);
    ui.build(aspect, fullHud(), session);
    expect(f.find(SHEET_BAG + SHEET_NAME_INPUT)).toBeNull();
    // A wild creature being tamed has none of these.
    Object.assign(subject, { owned: false, taming: true });
    ui.build(aspect, fullHud(), session);
    expect([f.find(KEY_OPEN_ORDER), f.find(SHEET_BAG + SHEET_NAME)]).toEqual([null, null]);
  }
});

test("the tame's sheet sets its watch only while the body is in view", () => {
  const { session, sent } = fakeSession(fullInventory()), ui = newUi();
  ui.registry = reg;
  const subject = { ...NUMBERS, ...GROWN_ONE, owned: true, id: 77, level: 12, points: 0, stance: 1, breeds: true, watch: 0 };
  const open = { name: "Blue", inventory: new Inventory(20), kind: reg.index.get("core:tek_parasaur")! };
  let count = 2;
  const sampleRemote = (out: RemoteSample) => {
    out.count = count;
    out.id.set([15, 77]);
    out.gen.set([2, 513]);
  };
  Object.assign(session, { sessionState: SESSION_ALIVE, open, subject, sampleRemote });
  ui.build(9 / 16, fullHud(), session);
  expect(ui.frame.find(KEY_OPEN_SENTRY)).toBeNull();
  for (const [watch, word, mode] of WATCH_ORDERS) {
    subject.watch = watch;
    ui.build(9 / 16, fullHud(), session);
    expect(ui.frame.find(KEY_OPEN_SENTRY)?.text).toBe(word);
    ui.pointer(0, KEY_OPEN_SENTRY, 0, 0, 0, session);
    const { op, bytes } = sent.at(-1)!, r = new BitReader(bytes);
    expect([op, bytes.length, r.u32(), r.u16(), r.u8()]).toEqual([CMD_SENTRY, 7, 77, 513, mode]);
  }
  count = 1;
  const before = sent.length;
  ui.pointer(0, KEY_OPEN_SENTRY, 0, 0, 0, session);
  expect(sent.length).toBe(before);
});

test("a tame's search finds its stacks by name, and Transfer all takes only what it found into the bag", () => {
  const { session, sent } = fakeSession(new Inventory(40));
  const inside = new Inventory(20);
  inside.set(0, berry, 5, 0, 0, 0);
  inside.set(1, stone, 7, 0, 0, 0);
  inside.set(3, berry, 2, 0, 0, 0);
  Object.assign(session, { sessionState: SESSION_ALIVE, open: { name: "Blue", inventory: inside, kind: raptor }, subject: { ...NUMBERS, taming: false, owned: true, level: 3, progress: 0, te: 1, torpor: 0, food: 1, id: 9, points: 0, stance: 1, following: false, wandering: false, ...GROWN_ONE } });
  const ui = newUi();
  ui.registry = reg;
  ui.build(16 / 9, fullHud(), session);
  const f = ui.frame;
  ui.pointer(0, BOX_SEARCH, 0, 0, 0, session);
  expect(ui.captureKeyboard).toBe(true);
  ui.input(BOX_SEARCH, "berr");
  ui.build(16 / 9, fullHud(), session);
  expect([f.find(STORED + 0 * 4) !== null, f.find(STORED + 1 * 4), f.find(STORED + 3 * 4) !== null]).toEqual([true, null, true]);
  ui.pointer(0, BOX_ALL, 0, 0, 0, session);
  const moved = sent.filter((c) => c.op === CMD_MOVE).map((c) => new BitReader(c.bytes)).map((r) => [r.bits(1), r.varint()]);
  expect(moved).toEqual([[1, 0], [1, 3]]);
});

test("one that breeds says its sex and how its mating goes, and has a button for whether it may; a young one says how grown it is and has none; one taken as young is asked a name for", () => {
  expect([waitWords(45), waitWords(12 * 60 + 5), waitWords(5 * 3600 + 12 * 60 + 59)]).toEqual(["45s", "12m", "5h 12m"]);
  for (const [name, aspect] of ASPECTS) {
    const { session, sent } = fakeSession(fullInventory());
    const subject = { ...NUMBERS, taming: false, owned: true, level: 12, progress: 0, te: 0.8, torpor: 0, food: 0.7, id: 77, points: 0, stance: 1, following: false, wandering: false, saddled: true, breeds: true, mating: false, female: true, stage: 3, maturity: 1, mate: 0, wait: 0 };
    Object.assign(session, { sessionState: SESSION_ALIVE, open: { name: "Blue", inventory: new Inventory(20), kind: raptor }, subject });
    const ui = newUi();
    ui.registry = reg;
    ui.build(aspect, fullHud(), session);
    const f = ui.frame;
    const said = () => f.nodes.slice(0,f.count).map(n=>n.text);
    expect((f.sidePage ?? f.panelPage)?.id,name).toBe("tame");
    expect(said()).toEqual(expect.arrayContaining(["Female"]));
    // Saddled and able to mate: its saddle has a slot by its figure, and mating a button among its orders.
    expect([f.find(KEY_OPEN_MATE)!.text, f.find(KEY_OPEN_UNSADDLE)?.label], name).toEqual(["Enable mating", "Saddle: take off"]);
    for (let i = 0; i < f.count; i++) {
      const n = f.nodes[i]!;
      if (!n.interactive) continue;
      expect(n.x + n.w, `${name} ${n.key}`).toBeLessThanOrEqual(f.width + 0.01);
      if (n.key === KEY_OPEN_MATE || n.key === KEY_OPEN_ORDER || n.key === KEY_OPEN_ORDER + 1) expect(textWidth(n.text, n.style), `${name} ${n.key} "${n.text}"`).toBeLessThanOrEqual(n.w + 0.01);
      for (let j = i + 1; j < f.count; j++) if (f.nodes[j]!.interactive && pageOf(f, i) === pageOf(f, j)) expect(overlaps(f, i, j), `${name} ${n.key} ${f.nodes[j]!.key}`).toBe(false);
    }
    // A press sends ORDER_MATE. Once the subject says it is mating the button says so, and a second press sends ORDER_UNMATE.
    ui.pointer(0, KEY_OPEN_MATE, 0, 0, 0, session);
    Object.assign(subject, { mating: true, mate: 0.43 });
    ui.build(aspect, fullHud(), session);
    expect(f.find(KEY_OPEN_MATE)!.text,name).toBe("Disable mating");
    expect(said()).toContain("43%");
    ui.pointer(0, KEY_OPEN_MATE, 0, 0, 0, session);
    // A click on the saddle's slot takes it off. The press alone may start a drag.
    ui.pointer(0, KEY_OPEN_UNSADDLE, 0, 0, 0, session);
    ui.pointer(1, KEY_OPEN_UNSADDLE, 0, 0, 0, session);
    expect(sent.map((c) => [c.op, new BitReader(c.bytes).u32(), c.bytes[4]])).toEqual([[CMD_ORDER, 77, ORDER_MATE], [CMD_ORDER, 77, ORDER_UNMATE], [CMD_ORDER, 77, ORDER_UNSADDLE]]);
    // After an egg she rests, and the line says for how long.
    Object.assign(subject, { mate: 0, wait: 5 * 3600 + 12 * 60 });
    ui.build(aspect, fullHud(), session);
    expect(said(), name).toContain("Ready in 5h 12m");
    Object.assign(subject, { saddled: false, mating: false, female: false, stage: 1, maturity: 0.34, wait: 0 });
    ui.build(aspect, fullHud(), session);
    expect(said(),name).toContain("Juvenile · 34%");
    expect([f.find(KEY_OPEN_MATE),f.find(KEY_OPEN_ORDER)!.text]).toEqual([null,"Follow"]);
    // Its care: whom it is imprinted on, and what it wants and when, in the overhead's words.
    Object.assign(subject, { imprint: 0.45, imprinter: "Ada", want: WANT_CUDDLE, wantItem: 0, careAt: 1000 + 3 * 3600 * TICK_RATE, late: false, walked: 0 });
    ui.build(aspect, fullHud(), session);
    expect(said(), name).toEqual(expect.arrayContaining(["45% on Ada", "Care", "Wants care in 3:00:00 (a cuddle)"]));

    ui.key("Escape", true, false, session);
    Object.assign(session, { open: null, subject: null });
    session.tamed.push({ handle: 0x77, kind: reg.index.get("core:parasaur")!, level: 9, te: 255 });
    ui.build(aspect, fullHud(), session);
    const title = f.find(KEY_NAME_TITLE)!;
    expect([ui.screen<NamePrompt>("naming").open, title.text], name).toEqual([true, "Yours: a young parasaur, level 9"]);
    expect(textWidth(title.text, title.style), name).toBeLessThanOrEqual(title.w + 0.01);
  }
});

test("a bed's list sits, lies, names and travels: the name is typed in a field with the keyboard, Enter sends it", () => {
  const world = flatWorld(2);
  const bed = world.structs.add(reg.index.get("core:bed")!, 20, 0.6, 20, 0, 7, 1000);
  for (const [name, aspect] of ASPECTS) {
    const { session, sent } = fakeSession(new Inventory(40));
    Object.assign(session, { sessionState: SESSION_ALIVE, world });
    const ui = newUi();
    ui.registry = reg;
    ui.screen<StructMenu>("structure").begin(bed);
    ui.build(aspect, fullHud(), session);
    expect([3, 4, 5, 6].map((n) => ui.frame.find(KEY_STRUCT_BUTTON + n)!.text), name).toEqual(["4  Sit on edge", "5  Lie down", "6  Name it", "7  Travel from it"]);
    ui.key("Digit6", true, false, session);
    expect([ui.screen<StructMenu>("structure").naming, ui.captureKeyboard, ui.key("KeyW", true, false, session)]).toEqual([true, true, false]);
    ui.build(aspect, fullHud(), session);
    const field = ui.frame.find(KEY_STRUCT_NAME_INPUT)!;
    expect([field.focus, field.x + field.w <= ui.frame.width + 0.01]).toEqual([true, true]);
    ui.input(KEY_STRUCT_NAME_INPUT, "Home by the sea, with a long name");
    expect(ui.key("Enter", true, false, session)).toBe(true);
    const r = new BitReader(sent[0]!.bytes);
    expect([sent[0]!.op, r.u32(), r.u8(), r.string(MAX_NAME_BYTES)]).toEqual([CMD_STRUCT, bed, STRUCT_NAME, "Home by the sea, with a"]);
    expect([ui.screen<StructMenu>("structure").open, ui.captureKeyboard]).toEqual([false, false]);
    ui.screen<StructMenu>("structure").begin(bed);
    ui.key("Digit7", true, false, session);
    expect([sent[1]!.op, new BitReader(sent[1]!.bytes).u32(), sent[1]!.bytes[4]]).toEqual([CMD_STRUCT, bed, STRUCT_TRAVEL]);
  }
});
