import { placeRow } from "../../client/core/ui/choosing.ts";
import { expect, test } from "bun:test";
import { emptyAirSupport } from "../../shared/sim/air-support.ts";
import { Controls, LOOK_SPEED } from "../../client/core/controls.ts";
import { HudModel } from "../../client/core/hud.ts";
import { levelTable } from "../../client/core/hud/level.ts";
import { Chart } from "../../client/core/tactical.ts";
import { KEY_CHAT_HISTORY, KEY_CHAT_INPUT, KEY_CHAT_PANEL, KEY_CHAT_ROW, KEY_CHAT_TAG } from "../../client/core/ui/chat.ts";
import { IMAGE_ARROW, arrowSheet } from "../../client/core/ui/arrow.ts";
import { ConsoleState, KEY_CONSOLE_INPUT, KEY_CONSOLE_PANEL, KEY_CONSOLE_ROW, MAX_LINE } from "../../client/core/ui/console.ts";
import { MOD_SHIFT, bindTextInput } from "../../client/core/ui/events.ts";
import { KEY_BANNER, KEY_CROSS, KEY_MARKER, KEY_SELF_ARROW, KEY_MINIMAP, KEY_READOUT, KEY_VITAL, KEY_VOICE } from "../../client/core/ui/hud.ts";
import { K_BAR, K_INPUT, K_PANEL, K_TEXT, canvasHeight, textWidth, wrap, type UiFrame, type UiNode } from "../../client/core/ui/nodes.ts";
import { TouchPlay } from "../../client/core/touch.ts";
import * as touchLayout from "../../client/core/ui/touch.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { KEY_INV_INFO, KEY_INV_PANEL, KEY_MENU as KEY_ITEM_MENU, KEY_OPEN_TITLE, boxCell, itemLabel, ownCell, type InventoryScreen } from "../../client/core/ui/inventory.ts";
import { KEY_MAP_IMAGE, KEY_MAP_TOOLS, KEY_MAP_ATLAS, KEY_MAP_LINE, KEY_MAP_PIN } from "../../client/core/ui/screens.ts";
import { KEY_CHOOSE_FILTER, KEY_CHOOSE_MAP, KEY_CHOOSE_RISE, KEY_CHOOSE_TITLE, type ChoosingScreen } from "../../client/core/ui/choosing.ts";
import { KEY_CHOOSE_PANEL, KEY_CHOOSE_PIN, KEY_CHOOSE_ROW } from "../../client/core/ui/choosing-base.ts";
// The tab rail is read now, not fetched part way through, so every test here lays out with it.
import "../../client/core/ui/screen-rail.ts";
import { KEY_CHAR_ENGRAM, KEY_CHAR_JOBS, KEY_CHAR_PAGE, KEY_CHAR_PANEL, KEY_CHAR_POINTS, KEY_CHAR_RECIPE, KEY_CHAR_STAT, KEY_CHAR_TITLE, engramOrder, type CharacterScreen } from "../../client/core/ui/character.ts";
import { KEY_PIN_BUTTON, KEY_PIN_CLEAR, KEY_PIN_DIGITS, KEY_PIN_PANEL, KEY_STRUCT_BACK, KEY_STRUCT_BUTTON, KEY_STRUCT_HEALTH, KEY_STRUCT_NAME_INPUT, KEY_STRUCT_PANEL, actionsOf, type StructMenu } from "../../client/core/ui/structure.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { NO_PIN, STRUCT_DEMOLISH, STRUCT_LOCK, STRUCT_NAME, STRUCT_PICKUP, STRUCT_PIN, STRUCT_TEK_SOLID, STRUCT_TRAVEL, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { KEY_OPEN_LEVEL, KEY_OPEN_MATE, KEY_OPEN_ORDER, KEY_OPEN_UNSADDLE, waitWords } from "../../client/core/ui/inventory.ts";
import { KEY_NAME_INPUT, KEY_NAME_PANEL, KEY_NAME_TITLE, type NamePrompt } from "../../client/core/ui/tame.ts";
import { CMD_FEED, CMD_NAME, CMD_ORDER, ORDER_FOLLOW, ORDER_LEVEL, ORDER_MATE, ORDER_STANCE, ORDER_STAY, ORDER_UNMATE, RESULT_DENIED, RESULT_OK, RESULT_PIN } from "../../shared/net/protocol.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { CHOOSE_ARRIVED, CHOOSE_DIED, CHOOSE_TRAVEL, CMD_CRAFT, CMD_LEARN, CMD_MOVE, CMD_RESPAWN, CMD_SPEND, CMD_STRUCT, CMD_USE, MARKER_DEATH, MAX_CHAT_CHARS, MAX_NAME_BYTES, SESSION_ALIVE, SESSION_DEAD, TEXT_ALLIANCE, TEXT_CONSOLE, TEXT_GLOBAL, TEXT_LOCAL, TEXT_NOTICE, TEXT_TRIBE } from "../../shared/net/protocol.ts";
import { STAT_NAMES } from "../../shared/sim/genome.ts";
import { flatWorld } from "../fixtures/world.ts";
import { corePack } from "../fixtures/pack.ts";
import { Inventory } from "../../shared/sim/items.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import type { Def } from "../../shared/content/defs.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { BTN_BRAKE, BTN_CROUCH, BTN_JUMP, BTN_MELEE, BTN_MOD, BTN_PRIMARY, BTN_PRONE, BTN_RELOAD, BTN_ROLL, BTN_SECONDARY, BTN_SPRINT, BTN_USE } from "../../shared/sim/character.ts";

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
    registry: reg,
    tickClock: 1000,
    serverTick: 1000,
    progress: { xp: 0, level: 1, statPoints: 0, engramPoints: 0, engrams: [] as number[], jobs: [], version: 1 },
    logVersion: 0,
    log: [] as { channel: number; text: string }[],
    state: "active",
    globalChat: true,
    tamed: [] as { handle: number; kind: number; level: number; te: number }[],
    subject: null,
    tribe: { team: 7, name: "", rank: 0, members: [], invite: "", inviteBy: "", version: 0 },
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

/** Where node `key` is on the screen: its centre, its shelf's scroll taken off. */
function centre(f: UiFrame, key: number): [number, number] {
  const n = f.find(key)!;
  return [n.x + n.w / 2 - (n.shelf > 0 ? f.shelves[n.shelf - 1]!.scrollLeft : 0), n.y + n.h / 2];
}

/** A click on node `key` where it is drawn: down and up. */
function click(ui: Ui, session: ClientSession, key: number, button = 0, mods = 0): void {
  ui.pointer(0, key, ...centre(ui.frame, key), button, session, 0, mods);
  ui.pointer(1, key, ...centre(ui.frame, key), button, session, 0, mods);
}

/** A drag from node `from` that lifts, moves over node `to` and lets go there. */
function drag(ui: Ui, session: ClientSession, from: number, to: number, mods = 0): void {
  const [x, y] = centre(ui.frame, from), [tx, ty] = centre(ui.frame, to);
  ui.pointer(0, from, x, y, 0, session, 0, mods);
  ui.pointer(4, from, x, y, 0, session, 0, mods);
  ui.pointer(2, from, tx, ty, 0, session, 0, mods);
  ui.pointer(1, from, tx, ty, 0, session, 0, mods);
}

/** The words a frame shows, one node a line. */
function words(f: UiFrame): string {
  return f.nodes.slice(0, f.count).map((n) => n.text).join("\n");
}

/** The server sends a new subject with each change, and the stage reads it again. */
function tell(session: ClientSession, change: object): void {
  Object.assign(session, { subject: { ...session.subject!, ...change } });
}

/** Where node `n` shows on the screen, left, top, right, bottom: a shelf's node moved by its scroll and cut to its window. */
function onScreen(f: UiFrame, n: UiNode): [number, number, number, number] {
  if (n.shelf === 0) return [n.x, n.y, n.x + n.w, n.y + n.h];
  const sh = f.shelves[n.shelf - 1]!, x = n.x - sh.scrollLeft;
  return [Math.max(x, sh.x), Math.max(n.y, sh.y), Math.min(x + n.w, sh.x + sh.w), Math.min(n.y + n.h, sh.y + sh.h)];
}

/** Whether node `a` or `b` is a panel that holds the other: a panel takes the presses its own controls miss. */
function holds(f: UiFrame, a: number, b: number): boolean {
  const inside = (p: UiNode, q: UiNode): boolean => {
    const [px0, py0, px1, py1] = onScreen(f, p), [qx0, qy0, qx1, qy1] = onScreen(f, q);
    return p.kind === K_PANEL && qx0 >= px0 && qy0 >= py0 && qx1 <= px1 && qy1 <= py1;
  };
  return inside(f.nodes[a]!, f.nodes[b]!) || inside(f.nodes[b]!, f.nodes[a]!);
}

function overlaps(f: UiFrame, a: number, b: number): boolean {
  const [px0, py0, px1, py1] = onScreen(f, f.nodes[a]!), [qx0, qy0, qx1, qy1] = onScreen(f, f.nodes[b]!);
  if (px0 >= px1 || py0 >= py1 || qx0 >= qx1 || qy0 >= qy1) return false;
  return px0 < qx1 && qx0 < px1 && py0 < qy1 && qy0 < py1;
}

test("every screen fits every window shape: nothing off the canvas, no clipped text, no stacked controls", () => {
  for (const [name, aspect] of ASPECTS) {
    for (const [consoleOpen, chatOpen] of [[false, false], [true, false], [false, true]] as const) {
      const ui = newUi();
      ui.registry = reg;
      ui.console.open = consoleOpen;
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
      const { session } = fakeSession(fullInventory());
      const f = ui.frame;
      const fits = (where: string): void => {
        expect(f.height).toBe(720);
        expect(f.width).toBe(Math.round(720 * aspect));
        const keys = new Set<number>();
        for (let i = 0; i < f.count; i++) {
          const n = f.nodes[i]!;
          const at = `${where} key=${n.key}`;
          expect(keys.has(n.key), at).toBe(false);
          keys.add(n.key);
          expect(n.x, at).toBeGreaterThanOrEqual(-0.01);
          expect(n.y, at).toBeGreaterThanOrEqual(-0.01);
          // A shelf's cells run on past its window, which clips them.
          if (n.shelf === 0) expect(n.x + n.w, at).toBeLessThanOrEqual(f.width + 0.01);
          expect(n.y + n.h, at).toBeLessThanOrEqual((f.panelPage && i>=f.panelPage.start && i<f.panelPage.end ? f.panelPage.bottom : f.height) + 0.01);
          expect(n.w, at).toBeGreaterThan(0);
          expect(n.h, at).toBeGreaterThan(0);
          if (n.kind === K_TEXT) expect(textWidth(n.text, n.style), at).toBeLessThanOrEqual(n.w + 0.01);
          if (n.kind === K_BAR) expect(n.value >= 0 && n.value <= 1, at).toBe(true);
        }
        for (let a = 0; a < f.count; a++) {
          for (let b = a + 1; b < f.count; b++) {
            const p = f.nodes[a]!;
            const q = f.nodes[b]!;
            if (f.panelPage && (a>=f.panelPage.start && a<f.panelPage.end)!==(b>=f.panelPage.start && b<f.panelPage.end)) continue;
            if (p.interactive && q.interactive && !holds(f, a, b)) expect(overlaps(f, a, b), `${where}: controls ${p.key} and ${q.key}`).toBe(false);
            // Open screens may cover HUD text. Each screen still has to fit its own text.
            const layer = (n: UiNode) => n.owner >= 0 && !n.inPlay ? n.owner + 2 : Number(n.key >= KEY_CONSOLE_PANEL && n.key < KEY_INV_PANEL);
            if (p.kind === K_TEXT && q.kind === K_TEXT && layer(p) === layer(q)) {
              expect(overlaps(f, a, b), `${where}: text ${p.key} "${p.text}" and ${q.key} "${q.text}"`).toBe(false);
            }
          }
        }
      };
      // The HUD under the console or the chat box, where the body is not played, with the inventory shut. The inventory
      // hides the HUD, so it is checked after.
      const where = `${name} console=${consoleOpen} chat=${chatOpen}`;
      if (consoleOpen || chatOpen) {
        ui.build(aspect, hud, session);
        fits(where);
        expect(f.find(KEY_READOUT)!.text).toContain("FPS");
        expect(f.find(KEY_MINIMAP)).not.toBeNull();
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

      const menu = ui.screen<InventoryScreen>("inventory");
      menu.open = true;
      menu.hover = 3;
      ui.build(aspect, hud, session);
      fits(`${where} bag`);
      // Under the console or the chat box the inventory screen is not drawn at all. Else the bag's shelf scrolls to its last slot.
      expect(f.find(ownCell(0)) !== null).toBe(!consoleOpen && !chatOpen);
      if (!consoleOpen && !chatOpen) {
        expect(f.find(ownCell(0))!.label.toLowerCase()).toContain("berry");
        expect(f.find(ownCell(0) + 2)!.text).toBe("100");
        expect(f.find(KEY_INV_INFO)!.text).toContain("×100");
        const shelf = f.shelves[f.find(ownCell(0))!.shelf - 1]!;
        shelf.scrollLeft = Math.max(0, shelf.contentW - shelf.w);
        ui.build(aspect, hud, session);
        fits(`${where} bag scrolled`);
        expect(f.find(ownCell(39))!.interactive).toBe(true);
        expect(f.find(ownCell(39) + 2)!.text).toBe("100");
      }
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

test("the inventory screen turns clicks and drags into commands and never changes the bag by itself", () => {
  const inv = new Inventory(40);
  inv.set(0, stone, 80, 0, 0, 0);
  inv.set(5, berry, 9, 0, 0, 5000);
  const { session, sent } = fakeSession(inv);
  const ui = newUi();
  ui.registry = reg;
  const menu = ui.screen<InventoryScreen>("inventory");
  const decode = (bytes: Uint8Array): number[] => {
    const r = new BitReader(bytes);
    return [r.bits(1), r.varint(), r.bits(1), r.varint(), r.u16(), r.u16()];
  };

  // While it is closed clicks do nothing. I opens it, which frees the mouse, and the keyboard still walks.
  ui.pointer(0, ownCell(0), 0, 0, 0, session);
  ui.pointer(1, ownCell(0), 0, 0, 0, session);
  expect(ui.key("KeyI", true, false, session)).toBe(true);
  expect(menu.open).toBe(true);
  expect(ui.wantsPointerLock).toBe(false);
  expect(ui.captureKeyboard).toBe(false);
  expect(ui.key("KeyW", true, false, session)).toBe(false);

  ui.build(16/9, fullHud(), session);
  Object.assign(session, { open: { name: "Box", inventory: new Inventory(8) } });
  ui.build(16/9, fullHud(), session);

  // A click chooses a stack and sends nothing. A drag onto an empty slot sends one move of the whole stack, naming the
  // item the client thinks it is moving.
  click(ui, session, ownCell(0));
  expect(menu.held).toBe(0);
  expect(sent.length).toBe(0);
  drag(ui, session, ownCell(0), ownCell(7));
  expect(sent.map((c) => c.op)).toEqual([CMD_MOVE]);
  expect(decode(sent[0]!.bytes)).toEqual([0, 0, 0, 7, 0, stone]);
  expect(inv.count[0]).toBe(80); // the mirror waits for the server
  ui.build(16 / 9, fullHud(), session);
  expect(menu.held).toBe(-1);

  // Shift drags half. A stack put back on its own slot moves nothing. An empty slot is neither chosen nor dragged.
  drag(ui, session, ownCell(5), ownCell(6), MOD_SHIFT);
  expect(decode(sent[1]!.bytes)).toEqual([0, 5, 0, 6, 4, berry]);
  ui.build(16 / 9, fullHud(), session);
  drag(ui, session, ownCell(7), ownCell(7));
  click(ui, session, ownCell(20));
  drag(ui, session, ownCell(20), ownCell(21));
  expect(sent.length).toBe(2);
  expect(menu.held).toBe(-1);

  // A right click opens a small menu whose first row uses the stack. On an empty slot it opens nothing.
  ui.build(16 / 9, fullHud(), session);
  click(ui, session, ownCell(5), 2);
  ui.build(16 / 9, fullHud(), session);
  expect(ui.frame.find(KEY_ITEM_MENU + 1)?.text).toBe("Eat");
  click(ui, session, KEY_ITEM_MENU + 1);
  click(ui, session, ownCell(21), 2);
  ui.build(16 / 9, fullHud(), session);
  expect(ui.frame.find(KEY_ITEM_MENU)).toBeNull();
  expect(sent.map((c) => c.op)).toEqual([CMD_MOVE, CMD_MOVE, CMD_USE]);
  const r = new BitReader(sent[2]!.bytes);
  expect([r.varint(), r.u16()]).toEqual([5, berry]);

  // A chosen stack the server takes away is let go. Hovering describes a stack, where the move in flight shows it.
  click(ui, session, ownCell(5));
  expect(menu.held).toBe(5);
  inv.set(5, 0, 0, 0, 0, 0);
  ui.build(16 / 9, new HudModel(), session);
  expect(menu.held).toBe(-1);
  ui.pointer(2, ownCell(7), ...centre(ui.frame, ownCell(7)), 0, session);
  ui.build(16 / 9, new HudModel(), session);
  expect(ui.frame.find(ownCell(7))?.label).toBe(itemLabel(reg, stone));
  expect(ui.frame.find(ownCell(7) + 2)?.text).toBe("80");
  expect(ui.frame.find(KEY_INV_INFO)?.text).toContain("×80");
  expect(ui.key("Escape", true, false, session)).toBe(true);
  expect(menu.open).toBe(false);
  expect(ui.wantsPointerLock).toBe(true);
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

test("the character screen fits every window shape on every tab and page, and its buttons send what they say", () => {
  const engram = (name: string) => reg.index.get(name)!;
  const engrams = engramOrder(reg);
  // The making tab lists what is made in the hands, so a row is a hand recipe's place among them.
  const recipes = reg.defs.flatMap((d, k) => (d?.type === "item" && d.craft && reg.craftAt[k] === 0 ? [k] : []));
  for (const [name, aspect] of ASPECTS) {
    const { session, sent } = fakeSession(new Inventory(40));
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
          if (f.panelPage && (i>=f.panelPage.start && i<f.panelPage.end)!==(j>=f.panelPage.start && j<f.panelPage.end)) continue;
          if (n.interactive && q.interactive) expect(overlaps(f, i, j), at).toBe(false);
          if (n.key >= KEY_CHAR_PANEL && q.key >= KEY_CHAR_PANEL && n.kind === K_TEXT && q.kind === K_TEXT) expect(overlaps(f, i, j), `${at} and ${q.key}`).toBe(false);
        }
      }
    };
    /** Pages through the tab shown until the row appears. Returns whether it was found, and leaves its page up. */
    const seek = (key: number): boolean => {
      for (ui.screen<CharacterScreen>("character").page = 0; ; ui.screen<CharacterScreen>("character").page++) {
        ui.build(aspect, fullHud(), session);
        if (f.find(key)) return true;
        if (ui.screen<CharacterScreen>("character").page >= ui.screen<CharacterScreen>("character").pages - 1) return false;
      }
    };
    const seen = new Set<number>();
    for (let tab = 0; tab < 3; tab++) {
      ui.screen<CharacterScreen>("character").selectTab(tab);
      expect(ui.screen<CharacterScreen>("character").page).toBe(0);
      ui.build(aspect, fullHud(), session);
      for (let page = 0; page < ui.screen<CharacterScreen>("character").pages; page++) {
        ui.build(aspect, fullHud(), session);
        fits(`${name} tab ${tab} page ${page}`);
        for (let i = 0; i < f.count; i++) if (f.nodes[i]!.key >= KEY_CHAR_STAT) seen.add(f.nodes[i]!.key);
        if (page + 1 < ui.screen<CharacterScreen>("character").pages) ui.pointer(0, KEY_CHAR_PAGE + 1, 0, 0, 0, session);
      }
      // The pager stops at the last page and at the first.
      ui.pointer(0, KEY_CHAR_PAGE + 1, 0, 0, 0, session);
      expect(ui.screen<CharacterScreen>("character").page).toBe(ui.screen<CharacterScreen>("character").pages - 1);
      for (let i = 0; i < 40; i++) ui.pointer(0, KEY_CHAR_PAGE, 0, 0, 0, session);
      expect(ui.screen<CharacterScreen>("character").page).toBe(0);
    }
    for (let n = 0; n < engrams.length; n++) expect(seen.has(KEY_CHAR_ENGRAM + n * 2)).toBe(true);
    expect(ui.screen<CharacterScreen>("character").pages).toBeGreaterThanOrEqual(1);

    ui.screen<CharacterScreen>("character").selectTab(0);
    ui.build(aspect, fullHud(), session);
    expect(f.find(KEY_CHAR_TITLE)!.text).toBe(`Level 20 · 99,999 / ${levelTable(reg)![20]!.toLocaleString("en-US")} xp`);
    expect(f.find(KEY_CHAR_POINTS)!.text).toBe("19 stat points  250 engram points");
    expect(f.find(KEY_CHAR_JOBS)!.text).toBe("making hatchet (3 to go)");
    // A stat the species has a curve for has a line and, with points to spend, a button. A stat with no curve has neither.
    const speed = STAT_NAMES.indexOf("speed");
    expect(f.find(KEY_CHAR_STAT + speed * 2)!.text).toBe("speed  +1.5% a point");
    expect(f.find(KEY_CHAR_STAT + speed * 2 + 1)!.text).toBe("+");
    expect(f.find(KEY_CHAR_STAT + STAT_NAMES.indexOf("torpidity") * 2)).toBeNull();
    // The stats tab shows no engrams.
    expect(f.find(KEY_CHAR_ENGRAM)).toBeNull();
    ui.pointer(0, KEY_CHAR_STAT + speed * 2 + 1, 0, 0, 0, session);
    ui.pointer(0, KEY_CHAR_STAT + speed * 2, 0, 0, 0, session); // the line, not the button

    // Engrams come lowest level first. A known one says so and offers nothing, one within reach can be learned, and one too high cannot.
    ui.screen<CharacterScreen>("character").selectTab(1);
    expect((reg.defs[engrams[0]!] as { level: number }).level).toBe(1);
    const pickEngram = engrams.indexOf(engram("core:engram-pick"));
    expect(seek(KEY_CHAR_ENGRAM + pickEngram * 2)).toBe(true);
    expect(f.find(KEY_CHAR_ENGRAM + pickEngram * 2)!.text).toBe("Stone pick: known");
    expect(f.find(KEY_CHAR_ENGRAM + pickEngram * 2 + 1)).toBeNull();
    const skin = engrams.indexOf(engram("core:engram-waterskin"));
    expect(seek(KEY_CHAR_ENGRAM + skin * 2)).toBe(true);
    expect(f.find(KEY_CHAR_ENGRAM + skin * 2 + 1)!.text).toBe("learn");
    ui.pointer(0, KEY_CHAR_ENGRAM + skin * 2 + 1, 0, 0, 0, session);
    const rifle = engrams.indexOf(engram("core:engram-rifle"));
    expect(seek(KEY_CHAR_ENGRAM + rifle * 2)).toBe(true);
    expect(f.find(KEY_CHAR_ENGRAM + rifle * 2)!.text).toBe("Long rifle: level 35, 18 points");
    expect(f.find(KEY_CHAR_ENGRAM + rifle * 2 + 1)).toBeNull();

    // The making tab lists only what a known engram unlocks.
    ui.screen<CharacterScreen>("character").selectTab(2);
    const pickRow = recipes.indexOf(reg.index.get("core:pick")!);
    expect(seek(KEY_CHAR_RECIPE + pickRow * 2)).toBe(true);
    expect(f.find(KEY_CHAR_RECIPE + pickRow * 2)!.text.startsWith("pick: 1 stone, 1 wood")).toBe(true);
    ui.pointer(0, KEY_CHAR_RECIPE + pickRow * 2 + 1, 0, 0, 0, session);
    expect(seek(KEY_CHAR_RECIPE + recipes.indexOf(reg.index.get("core:waterskin")!) * 2)).toBe(false);
    // And one far down the list (it was the flak shirt until S6 moved that to the smithy).
    expect(seek(KEY_CHAR_RECIPE + recipes.indexOf(reg.index.get("core:spear")!) * 2)).toBe(true);

    expect(sent.map((c) => c.op)).toEqual([CMD_SPEND, CMD_LEARN, CMD_CRAFT]);
    expect(sent[0]!.bytes[0]).toBe(speed);
    expect(new BitReader(sent[1]!.bytes).u16()).toBe(engram("core:engram-waterskin"));
    const r = new BitReader(sent[2]!.bytes);
    expect([r.u16(), r.u8()]).toEqual([reg.index.get("core:pick")!, 1]);
    // Only one screen shows at a time, so the map key puts this one away.
    ui.key("KeyM", true, false, session);
    expect([ui.screen<CharacterScreen>("character").open, ui.opened("map")]).toEqual([false, true]);
  }
});

test("with hundreds of engrams and things to make, each button of the character screen still does what its row says", () => {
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
  const { session, sent } = fakeSession(new Inventory(40));
  const progress = { xp: 0, level: 1, statPoints: 0, engramPoints: 0, engrams: [] as number[], jobs: [], version: 1 };
  Object.assign(session, { sessionState: SESSION_ALIVE, ownKind: big.index.get("core:survivor")!, progress });
  const ui = newUi();
  ui.registry = big;
  ui.key("KeyP", true, false, session);
  // A press reaches a screen through what it drew.
  ui.build(16 / 9, fullHud(), session);
  const f = ui.frame;
  /** Presses the button of the row whose line starts with `words`, paging to it. */
  const press = (tab: number, words: string): void => {
    ui.screen<CharacterScreen>("character").selectTab(tab);
    for (ui.screen<CharacterScreen>("character").page = 0; ; ui.screen<CharacterScreen>("character").page++) {
      ui.build(16 / 9, fullHud(), session);
      const keys = new Set<number>();
      for (let i = 0; i < f.count; i++) {
        expect(keys.has(f.nodes[i]!.key), `key ${f.nodes[i]!.key} twice`).toBe(false);
        keys.add(f.nodes[i]!.key);
      }
      for (let i = 0; i < f.count; i++) {
        if (!f.nodes[i]!.text.startsWith(words)) continue;
        // A row is its line, then its button.
        return ui.pointer(0, f.nodes[i]!.key + 1, 0, 0, 0, session);
      }
      if (ui.screen<CharacterScreen>("character").page >= ui.screen<CharacterScreen>("character").pages - 1) throw new Error(`no row says ${words}`);
    }
  };
  for (const i of [3, 150, 229]) press(1, `Thing ${i}:`);
  progress.engrams = engrams;
  for (const i of [3, 150, 229]) press(2, `thing ${i}:`);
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
    expect(f.find(KEY_OPEN_TITLE)?.text, name).toBe("Vault");
    // The vault's shelf is wider than its window, and scrolled to its end shows its last slot after an empty one.
    const shelf = f.shelves[f.find(boxCell(0))!.shelf - 1]!;
    expect(shelf.contentW, name).toBeGreaterThan(shelf.w);
    expect(f.find(boxCell(349)), name).toBeNull();
    shelf.scrollLeft = shelf.contentW - shelf.w;
    ui.build(aspect, fullHud(), session);
    expect(f.find(boxCell(349) + 2)?.text, name).toBe("7");
    expect(f.find(boxCell(348))?.label, name).toBe("Empty slot");
    drag(ui, session, boxCell(349), ownCell(1));
    const r = new BitReader(sent[0]!.bytes);
    expect([sent[0]!.op, r.bits(1), r.varint(), r.bits(1), r.varint(), r.u16(), r.u16()], name).toEqual([CMD_MOVE, 1, 349, 0, 1, 0, berry]);
    expect(vault.count[349]).toBe(7);
  }
});

/** The breeding fields of a creature whose species does not breed. */
const GROWN_ONE = { saddled: false, breeds: false, mating: false, female: false, stage: 3, maturity: 1, mate: 0, wait: 0 };

test("a creature looked into says how its taming goes; one just tamed is asked a name for, and Enter sends it", () => {
  const narcotic = reg.index.get("core:narcotic")!;
  const saddle = reg.index.get("core:saddle_pteranodon")!;
  for (const [name, aspect] of ASPECTS) {
    const { session, sent } = fakeSession(fullInventory());
    const inside = new Inventory(20);
    inside.set(2, narcotic, 3, 0, 0, 0);
    inside.set(3, stone, 1, 0, 0, 0);
    inside.set(4, saddle, 1, 0, 0, 0);
    Object.assign(session, { sessionState: SESSION_ALIVE, open: { name: "", inventory: inside }, subject: { taming: true, owned: false, level: 30, progress: 0.4, te: 0.946, torpor: 0.61, food: 0.9 } });
    const ui = newUi();
    ui.registry = reg;
    ui.build(aspect, fullHud(), session);
    const f = ui.frame;
    expect(words(f), name).toContain("Taming 40% · effectiveness 95% · torpor 61% · food 90%");
    // A right click on a stack in it opens a small menu and sends nothing. Its first row feeds a narcotic, puts a saddle
    // on (the server says whether it fits), and takes anything else.
    const first = (slot: number): string => {
      click(ui, session, boxCell(slot), 2);
      ui.build(aspect, fullHud(), session);
      return f.find(KEY_ITEM_MENU + 1)!.text;
    };
    expect(first(2), name).toBe("Feed");
    click(ui, session, KEY_ITEM_MENU + 1);
    expect(first(3), name).toBe("Take");
    expect(first(4), name).toBe("Saddle");
    click(ui, session, KEY_ITEM_MENU + 1);
    const r = new BitReader(sent[0]!.bytes);
    const r2 = new BitReader(sent[1]!.bytes);
    expect([sent.length, sent[0]!.op, r.varint(), r.u16(), sent[1]!.op, r2.varint(), r2.u16()]).toEqual([2, CMD_FEED, 2, narcotic, CMD_FEED, 4, saddle]);
    Object.assign(session, { subject: { taming: false, owned: true, level: 42, progress: 0, te: 0.81, torpor: 0, food: 0.5, ...GROWN_ONE } });
    ui.build(aspect, fullHud(), session);
    expect(words(f), name).toContain("Level 42 · torpor 0% · food 50%");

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

test("a creature of one's own, looked into, is told to follow or stay, to change its stance, and where to put its levels, by buttons that fit every window", () => {
  for (const [name, aspect] of ASPECTS) {
    const { session, sent } = fakeSession(fullInventory());
    const subject = { taming: false, owned: true, level: 12, progress: 0, te: 0.8, torpor: 0, food: 0.7, id: 77, points: 2, stance: 1, following: false, ...GROWN_ONE };
    Object.assign(session, { sessionState: SESSION_ALIVE, open: { name: "Blue", inventory: new Inventory(20) }, subject });
    const ui = newUi();
    ui.registry = reg;
    ui.build(aspect, fullHud(), session);
    const f = ui.frame;
    expect([f.find(KEY_OPEN_ORDER)!.text, f.find(KEY_OPEN_ORDER + 1)!.text, f.find(KEY_OPEN_LEVEL + 6) !== null], name).toEqual(["Follow", "Neutral", true]);
    for (let i = 0; i < f.count; i++) {
      const n = f.nodes[i]!;
      if (n.key < KEY_OPEN_ORDER || n.key >= KEY_OPEN_LEVEL + 7) continue;
      expect(n.x, `${name} ${n.key}`).toBeGreaterThanOrEqual(-0.01);
      expect(n.x + n.w, `${name} ${n.key}`).toBeLessThanOrEqual(f.width + 0.01);
      expect(textWidth(n.text, n.style), `${name} ${n.key} "${n.text}"`).toBeLessThanOrEqual(n.w + 0.01);
      for (let j = i + 1; j < f.count; j++) if (n.interactive && f.nodes[j]!.interactive) expect(overlaps(f, i, j), `${name} ${n.key} ${f.nodes[j]!.key}`).toBe(false);
    }
    // Follow, the next stance, and a level into melee, the sixth stat a level can go in.
    ui.pointer(0, KEY_OPEN_ORDER, 0, 0, 0, session);
    ui.pointer(0, KEY_OPEN_ORDER + 1, 0, 0, 0, session);
    ui.pointer(0, KEY_OPEN_LEVEL + 5, 0, 0, 0, session);
    expect(sent.map((c) => [c.op, new BitReader(c.bytes).u32(), c.bytes[4]])).toEqual([[CMD_ORDER, 77, ORDER_FOLLOW], [CMD_ORDER, 77, ORDER_STANCE + 2], [CMD_ORDER, 77, ORDER_LEVEL + 6]]);
    // While it follows, the button offers the other order. With no levels to spend there are no level buttons.
    tell(session, { following: true, points: 0, stance: 2 });
    ui.build(aspect, fullHud(), session);
    expect([f.find(KEY_OPEN_ORDER)!.text, f.find(KEY_OPEN_ORDER + 1)!.text, f.find(KEY_OPEN_LEVEL)]).toEqual(["Stay", "Aggressive", null]);
    ui.pointer(0, KEY_OPEN_ORDER, 0, 0, 0, session);
    expect(sent[3]!.bytes[4]).toBe(ORDER_STAY);
    // A wild creature being tamed has none of these.
    tell(session, { owned: false, taming: true });
    ui.build(aspect, fullHud(), session);
    expect(f.find(KEY_OPEN_ORDER)).toBeNull();
  }
});

test("one that breeds says its sex and how its mating goes, and has a button for whether it may; a young one says how grown it is and has none; one taken as young is asked a name for", () => {
  expect([waitWords(45), waitWords(12 * 60 + 5), waitWords(5 * 3600 + 12 * 60 + 59)]).toEqual(["45s", "12m", "5h 12m"]);
  for (const [name, aspect] of ASPECTS) {
    const { session, sent } = fakeSession(fullInventory());
    const subject = { taming: false, owned: true, level: 12, progress: 0, te: 0.8, torpor: 0, food: 0.7, id: 77, points: 0, stance: 1, following: false, saddled: true, breeds: true, mating: false, female: true, stage: 3, maturity: 1, mate: 0, wait: 0 };
    Object.assign(session, { sessionState: SESSION_ALIVE, open: { name: "Blue", inventory: new Inventory(20) }, subject });
    const ui = newUi();
    ui.registry = reg;
    ui.build(aspect, fullHud(), session);
    const f = ui.frame;
    expect(words(f), name).toContain("Level 12 · female · torpor 0% · food 70%");
    // Saddled and able to mate, it has a button for each.
    expect([f.find(KEY_OPEN_MATE)!.text, f.find(KEY_OPEN_UNSADDLE) !== null], name).toEqual(["Mating off", true]);
    for (let i = 0; i < f.count; i++) {
      const n = f.nodes[i]!;
      if (!n.interactive) continue;
      if (n.shelf === 0) expect(n.x + n.w, `${name} ${n.key}`).toBeLessThanOrEqual(f.width + 0.01);
      if (n.key === KEY_OPEN_MATE || n.key === KEY_OPEN_UNSADDLE || n.key === KEY_OPEN_ORDER || n.key === KEY_OPEN_ORDER + 1) expect(textWidth(n.text, n.style), `${name} ${n.key} "${n.text}"`).toBeLessThanOrEqual(n.w + 0.01);
      for (let j = i + 1; j < f.count; j++) if (f.nodes[j]!.interactive && !holds(f, i, j)) expect(overlaps(f, i, j), `${name} ${n.key} ${f.nodes[j]!.key}`).toBe(false);
    }
    // A press sends ORDER_MATE. Once the subject says it is mating the button says so, and a second press sends ORDER_UNMATE.
    ui.pointer(0, KEY_OPEN_MATE, 0, 0, 0, session);
    tell(session, { mating: true, mate: 0.43 });
    ui.build(aspect, fullHud(), session);
    expect(f.find(KEY_OPEN_MATE)!.text,name).toBe("Mating on");
    expect(words(f), name).toContain("Mating 43%");
    ui.pointer(0, KEY_OPEN_MATE, 0, 0, 0, session);
    expect(sent.map((c) => [c.op, new BitReader(c.bytes).u32(), c.bytes[4]])).toEqual([[CMD_ORDER, 77, ORDER_MATE], [CMD_ORDER, 77, ORDER_UNMATE]]);
    // After an egg she rests, and the line says for how long.
    tell(session, { mate: 0, wait: 5 * 3600 + 12 * 60 });
    ui.build(aspect, fullHud(), session);
    expect(words(f), name).toContain("Rests 5h 12m");
    tell(session, { saddled: false, mating: false, female: false, stage: 1, maturity: 0.34, wait: 0 });
    ui.build(aspect, fullHud(), session);
    expect(words(f), name).toContain("juvenile 34%");
    expect([f.find(KEY_OPEN_MATE),f.find(KEY_OPEN_ORDER)!.text]).toEqual([null,"Follow"]);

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
