import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SESSION_ALIVE, SESSION_CREATING, SESSION_DEAD } from "../../shared/net/protocol.ts";
import { protectPlay, TouchBack } from "../../client/core/touch-guard.ts";
// The editor's code at once, as a page has it once it has come (client/core/editor-load.ts).
import "../../client/core/editor.ts";
import { Builder } from "../../client/core/build.ts";
import { GROUP_WALLS, buildCatalog } from "../../client/core/build-catalog.ts";
import { KEY_HOTBAR } from "../../client/core/hud/hotbar.ts";
import { KEY_STRIP, KEY_STRIP_GROUP, KEY_STRIP_MAKE, KEY_STRIP_TILE, MAKE_ONE } from "../../client/core/ui/strip.ts";
import type { StripBase } from "../../client/core/ui/strip-base.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { CMD_CRAFT } from "../../shared/net/protocol.ts";
import { Inventory } from "../../shared/sim/items.ts";
import { direct } from "../kit/screen.ts";
import { HudModel } from "../../client/core/hud.ts";
import { KEY_UNMUTE } from "../../client/core/ui/menu.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { KEY_TOUCH_BUTTON, KEY_ZONE_LOOK, KEY_ZONE_MOVE, LONG_MS, LOOK_GAIN, STICK_DEAD, STICK_REACH, T_AIM, T_ATTACK, T_BAG, T_COUNT, T_JUMP, T_LOWER, T_PULSE, T_RAISE, T_ROLL, T_STANCE, T_USE, TouchPlay, type TouchTarget } from "../../client/core/touch.ts";
import { CANVAS_HEIGHT, MIN_HEIGHT, MIN_WIDTH, SCALE_FLOOR, UiFrame, canvasHeight } from "../../client/core/ui/nodes.ts";
import { usePrompt } from "../../client/core/ui/touch.ts";
import { BODY, ICON, ICON_COLUMNS, ICON_Y, I_PRONE, PART, PILL_BODY, PILL_CAP, PILL_H, PILL_W, PILL_Y, P_RING, P_ROUND, P_SQUARE_LIT, TOUCH_HEIGHT, TOUCH_WIDTH, touchPixels } from "../../client/core/ui/touch-art.ts";

test("Touch play gets one Back step until the next tap, even after reload", () => {
  let added = 0;
  const h = { state: null as string | null, pushState(value: string, _: string, url: string) {
    expect(url).toBe("#field");
    this.state = value;
    added++;
  } };
  const step = new TouchBack(h.state);
  step.enter(h, "#travel=arrival");
  expect(added).toBe(0);
  step.enter(h, "");
  step.enter(h, "#field");
  const reload = new TouchBack(h.state);
  reload.enter(h, "#field");
  expect(added).toBe(1);
  const field = h.state;
  h.state = null;
  expect(reload.moved(null)).toBe(true);
  expect(reload.moved(null)).toBe(false);
  expect(reload.moved(field)).toBe(false);
  expect(reload.moved(null)).toBe(true);
  reload.enter(h, "");
  expect(added).toBe(2);
  expect(reload.moved("another page")).toBe(false);
});

test("A short single touch arms Back even after a long hold or two thumbs", () => {
  const step = new TouchBack(null);
  step.begin(100, 1);
  expect(step.released(1400)).toBe(false);
  step.begin(1500, 1);
  step.begin(1520, 2);
  expect(step.released(1550)).toBe(false);
  expect(step.released(1570)).toBe(false);
  step.begin(1600, 1);
  expect(step.released(1680)).toBe(true);
  expect(step.released(1681)).toBe(false);
});

test("Only live touch play asks before leaving, even across a restart", () => {
  const session = { state: "active" as const, sessionState: SESSION_ALIVE, leaving: false, travelled: null };
  expect(protectPlay(session, true)).toBe(true);
  expect(protectPlay(session, false)).toBe(false);
  expect(protectPlay({ ...session, state: "closed" }, true)).toBe(false);
  expect(protectPlay({ ...session, sessionState: SESSION_CREATING }, true)).toBe(false);
  expect(protectPlay({ ...session, sessionState: SESSION_DEAD }, true)).toBe(false);
  expect(protectPlay({ ...session, leaving: true }, true)).toBe(false);
  expect(protectPlay({ ...session, travelled: { world: 2, ticket: new Uint8Array() } }, true)).toBe(false);
});

/** What the layer asked for, in order. */
function target(): TouchTarget & { log: string[]; x: number; z: number; dx: number; dy: number } {
  const t = { log: [] as string[], x: 0, z: 0, dx: 0, dy: 0,
    key: (code: string, down: boolean) => void t.log.push(`${code}${down ? "+" : "-"}`),
    mouse: (button: number, down: boolean) => void t.log.push(`m${button}${down ? "+" : "-"}`),
    move: (x: number, z: number) => { t.x = x; t.z = z; },
    look: (dx: number, dy: number) => { t.dx += dx; t.dy += dy; } };
  return t;
}
const ALL = 2 ** T_COUNT - 1;

test("the canvas follows the window: 720 units high, shorter for a short window, taller for a narrow one, and never wider than its screen", () => {
  const f = new UiFrame();
  // [window in CSS pixels] gives [canvas in units]: one scale both ways, so the canvas is the window's own shape.
  const cases: [number, number, number, number][] = [
    [1280, 720, 1280, 720], [1920, 1080, 1280, 720], [1024, 768, 960, 720], [768, 1024, 540, 720],
    // A phone on its side: the floor keeps a unit at 0.8 px, where it was drawn at 0.54.
    [844, 390, 1056, 488], [667, 375, 834, 469], [568, 320, 710, 400],
    // A phone upright is narrower than 9 to 16: 405 units across, and as tall as that makes it.
    [390, 844, 405, 876], [360, 800, 405, 900], [375, 667, 405, 720], [320, 568, 405, 719],
  ];
  for (const [w, h, cw, ch] of cases) {
    const units = canvasHeight(w, h);
    f.begin(w / h, units);
    expect([f.width, f.height], `${w} by ${h}`).toEqual([cw, ch]);
    // Drawn at one scale, the canvas is no wider than the window, to a pixel.
    expect(f.width * (h / f.height), `${w} by ${h}`).toBeLessThanOrEqual(w + 1);
    expect(h / f.height, `${w} by ${h}`).toBeGreaterThanOrEqual(Math.min(SCALE_FLOOR, w / MIN_WIDTH) - 0.01);
  }
  expect([canvasHeight(400, 200), canvasHeight(0, 0)]).toEqual([MIN_HEIGHT, MIN_HEIGHT]);
  // A frame begun as before is as before.
  f.begin(16 / 9);
  expect([f.width, f.height]).toEqual([1280, CANVAS_HEIGHT]);
  f.begin(0.3);
  expect(f.width).toBe(MIN_WIDTH);
  // Slices are cut on whole pixels.
  f.unit = 0.8;
  expect(f.snap(10.3) * 0.8).toBeCloseTo(8, 9);
});

test("the floating pad follows the thumb beyond its rim and rests on release", () => {
  const t = target(), p = new TouchPlay();
  p.floatingPad = true;
  expect(p.pointer(0, KEY_ZONE_MOVE, 200, 400, 7, 0, t, 1)).toBe(true);
  expect([p.stick, p.stickX, p.stickY, t.x, t.z]).toEqual([true, 200, 400, 0, 0]);
  p.pointer(2, KEY_ZONE_MOVE, 200 + STICK_DEAD - 1, 400, 7, 0, t, 1);
  expect([t.x, t.z]).toEqual([0, 0]);
  // Up the screen is forward. Half way out is half speed, less the still middle.
  p.pointer(2, KEY_ZONE_MOVE, 200, 400 - 20, 7, 0, t, 1);
  expect(t.x).toBeCloseTo(0, 9);
  expect(t.z).toBeCloseTo((20 - STICK_DEAD) / (STICK_REACH - STICK_DEAD), 9);
  expect(t.log).toEqual([]);
  p.pointer(2, KEY_ZONE_MOVE, 200 + STICK_REACH, 400, 7, 0, t, 1);
  expect([t.x, t.z, p.knobX]).toEqual([1, 0, STICK_REACH]);
  expect(t.log).toEqual(["ShiftLeft+"]);
  // Past the rim the middle follows the thumb, so turning back answers at once.
  p.pointer(2, KEY_ZONE_MOVE, 200 + STICK_REACH + 50, 400, 7, 0, t, 1);
  expect([p.stickX, p.knobX, t.x]).toEqual([250, STICK_REACH, 1]);
  p.pointer(2, KEY_ZONE_MOVE, 250, 400, 7, 0, t, 1);
  expect([t.x, t.log.at(-1)]).toEqual([0, "ShiftLeft-"]);
  // Another finger in the zone is not the stick's, and its lift does not let go.
  p.pointer(0, KEY_ZONE_MOVE, 20, 20, 9, 0, t, 1);
  p.pointer(2, KEY_ZONE_MOVE, 20, 300, 9, 0, t, 1);
  p.pointer(1, KEY_ZONE_MOVE, 20, 300, 9, 0, t, 1);
  expect([p.stick, p.stickX]).toEqual([true, 250]);
  p.pointer(2, KEY_ZONE_MOVE, 250, 370, 7, 0, t, 1);
  p.pointer(1, KEY_ZONE_MOVE, 250, 370, 7, 0, t, 1);
  expect([p.stick, t.x, t.z, p.knobY]).toEqual([false, 0, 0, 0]);
});

test("a shark rider can surge and release a pulse with separate fingers", () => {
  const t = target(), p = new TouchPlay();
  p.pointer(0, KEY_TOUCH_BUTTON + T_ROLL, 20, 30, 1, 0, t, 1);
  p.pointer(0, KEY_TOUCH_BUTTON + T_PULSE, 50, 30, 2, 10, t, 1);
  p.pointer(1, KEY_TOUCH_BUTTON + T_PULSE, 50, 30, 2, 90, t, 1);
  p.frame(120, 0, t);
  expect(t.log).toEqual(["KeyC+", "m2+", "m2-", "KeyC-"]);
});

test("the same thumb travel gives the same speed on every screen", () => {
  for (const unit of [0.8, 1, 1.5]) {
    const t = target(), p = new TouchPlay();
    p.floatingPad = true;
    p.pointer(0, KEY_ZONE_MOVE, 100, 150, 1, 0, t, unit);
    p.pointer(2, KEY_ZONE_MOVE, 100 + 20 / unit, 150, 1, 20, t, unit);
    expect(t.x).toBeCloseTo(0.5, 8);
    p.pointer(2, KEY_ZONE_MOVE, 100 + 60 / unit, 150, 1, 40, t, unit);
    expect(t.x).toBeCloseTo(1, 8);
    expect((p.stickX - 100) * unit).toBeCloseTo(25, 8);
  }
});

test("a drag on the right turns the view as a mouse does, in pixels; a finger on Attack fires and turns it too", () => {
  const t = target(), p = new TouchPlay();
  p.floatingPad = true;
  p.pointer(0, KEY_ZONE_LOOK, 600, 200, 3, 0, t, 0.8);
  expect([t.dx, t.dy]).toEqual([0, 0]);
  p.pointer(2, KEY_ZONE_LOOK, 650, 190, 3, 0, t, 0.8);
  const first = 1 - 9 / Math.hypot(40, -8);
  expect(t.dx).toBeCloseTo(40 * first * LOOK_GAIN, 9);
  expect(t.dy).toBeCloseTo(-8 * first * LOOK_GAIN, 9);
  // Both thumbs at once: the stick's finger and the view's do not disturb each other.
  p.pointer(0, KEY_ZONE_MOVE, 100, 300, 4, 0, t, 0.8);
  p.pointer(2, KEY_ZONE_MOVE, 100, 250, 4, 0, t, 0.8);
  p.pointer(2, KEY_ZONE_LOOK, 660, 190, 3, 0, t, 0.8);
  expect(t.z).toBeGreaterThan(0.5);
  expect(t.dx).toBeCloseTo((40 * first + 8) * LOOK_GAIN, 9);
  p.pointer(1, KEY_ZONE_LOOK, 660, 190, 3, 0, t, 0.8);
  p.pointer(2, KEY_ZONE_LOOK, 900, 190, 3, 0, t, 0.8);
  expect(t.dx).toBeCloseTo((40 * first + 8) * LOOK_GAIN, 9);
  // Attack holds the primary button, and the same thumb drags the aim.
  p.pointer(1, KEY_ZONE_MOVE, 100, 250, 4, 0, t, 0.8);
  t.log.length = 0; t.dx = t.dy = 0;
  p.pointer(0, KEY_TOUCH_BUTTON + T_ATTACK, 900, 400, 5, 0, t, 1);
  p.pointer(2, KEY_TOUCH_BUTTON + T_ATTACK, 890, 420, 5, 0, t, 1);
  expect([t.log, t.dx, t.dy]).toEqual([["m0+"], -10 * LOOK_GAIN, 20 * LOOK_GAIN]);
  p.pointer(1, KEY_TOUCH_BUTTON + T_ATTACK, 890, 420, 5, 0, t, 1);
  expect([t.log, p.held(T_ATTACK)]).toEqual([["m0+", "m0-"], false]);
});

test("buttons: held keys, taps, aim on and off, a short press crouches and a long one lies prone", () => {
  const t = target(), p = new TouchPlay();
  p.pointer(0, KEY_TOUCH_BUTTON + T_JUMP, 0, 0, 1, 0, t, 1);
  p.pointer(0, KEY_TOUCH_BUTTON + T_JUMP, 0, 0, 2, 0, t, 1);
  p.pointer(1, KEY_TOUCH_BUTTON + T_JUMP, 0, 0, 2, 0, t, 1);
  expect([t.log, p.held(T_JUMP)]).toEqual([["Space+"], true]);
  p.pointer(1, KEY_TOUCH_BUTTON + T_JUMP, 0, 0, 1, 0, t, 1);
  // The use key is held as long as the finger is, which is what opens a structure's actions.
  p.pointer(0, KEY_TOUCH_BUTTON + T_USE, 0, 0, 1, 0, t, 1);
  p.pointer(1, KEY_TOUCH_BUTTON + T_USE, 0, 0, 1, 900, t, 1);
  p.pointer(0, KEY_TOUCH_BUTTON + T_BAG, 0, 0, 1, 0, t, 1);
  p.pointer(1, KEY_TOUCH_BUTTON + T_BAG, 0, 0, 1, 0, t, 1);
  expect(t.log).toEqual(["Space+", "Space-", "KeyE+", "KeyE-", "KeyI+", "KeyI-"]);
  t.log.length = 0;
  for (let k = 0; k < 2; k++) { p.pointer(0, KEY_TOUCH_BUTTON + T_AIM, 0, 0, 1, 0, t, 1); p.pointer(1, KEY_TOUCH_BUTTON + T_AIM, 0, 0, 1, 0, t, 1); }
  expect([t.log, p.aiming]).toEqual([["m2+", "m2-"], false]);
  t.log.length = 0;
  p.pointer(0, KEY_TOUCH_BUTTON + T_STANCE, 0, 0, 1, 1000, t, 1);
  p.frame(1000 + LONG_MS - 1, ALL, t);
  p.pointer(1, KEY_TOUCH_BUTTON + T_STANCE, 0, 0, 1, 1100, t, 1);
  expect(t.log).toEqual(["KeyC+", "KeyC-"]);
  p.pointer(0, KEY_TOUCH_BUTTON + T_STANCE, 0, 0, 1, 2000, t, 1);
  p.frame(2000 + LONG_MS, ALL, t);
  p.frame(2000 + LONG_MS + 16, ALL, t);
  p.pointer(1, KEY_TOUCH_BUTTON + T_STANCE, 0, 0, 1, 2600, t, 1);
  expect(t.log).toEqual(["KeyC+", "KeyC-", "KeyX+", "KeyX-"]);
  // Any other node's key is not the layer's.
  expect(p.pointer(0, 40, 0, 0, 1, 0, t, 1)).toBe(false);
});

test("a button that is no longer shown lets go, aim goes off with its button, and a blur forgets every finger", () => {
  const t = target(), p = new TouchPlay();
  p.floatingPad = true;
  p.pointer(0, KEY_TOUCH_BUTTON + T_ATTACK, 0, 0, 1, 0, t, 1);
  p.pointer(0, KEY_TOUCH_BUTTON + T_AIM, 0, 0, 2, 0, t, 1);
  p.pointer(1, KEY_TOUCH_BUTTON + T_AIM, 0, 0, 2, 0, t, 1);
  p.pointer(0, KEY_TOUCH_BUTTON + T_STANCE, 0, 0, 3, 0, t, 1);
  p.frame(16, ALL & ~(1 << T_ATTACK) & ~(1 << T_AIM) & ~(1 << T_STANCE), t);
  // The stance's short press does not fire for a button taken away.
  expect([t.log, p.held(T_ATTACK), p.aiming]).toEqual([["m0+", "m2+", "m0-", "m2-"], false, false]);
  p.pointer(0, KEY_ZONE_MOVE, 10, 10, 1, 0, t, 1);
  p.pointer(0, KEY_TOUCH_BUTTON + T_JUMP, 0, 0, 2, 0, t, 1);
  p.reset();
  expect([p.stick, p.held(T_JUMP), p.knobX]).toEqual([false, false, 0]);
  // The zone is free for the next finger.
  p.pointer(0, KEY_ZONE_MOVE, 50, 60, 4, 0, t, 1);
  expect([p.stick, p.stickX]).toEqual([true, 50]);
});

test("a page that is never touched does not pay for the touch layout: nothing a mouse's page runs imports a value from it", () => {
  // The interface holds the layout as `Ui.layer`, fetched on a first touch. A value imported from it, or from its
  // art, by what every page loads would put it back in every page's script.
  const root = join(import.meta.dir, "../../client");
  for (const file of ["core/game-app.ts", "core/ui/game-ui.ts", "core/ui/bag-load.ts", "core/ui/hud.ts", "core/ui/menu.ts", "core/ui/chat.ts", "core/ui/inventory.ts", "core/ui/controls-help.ts", "core/touch.ts", "shell/ui.ts", "shell/input.ts"]) {
    const source = readFileSync(join(root, file), "utf8");
    for (const line of source.split("\n")) {
      const from = /^import\s[^"']*["']([^"']+)["']/.exec(line)?.[1];
      // Its own file and its art's, wherever the import is written from.
      const whose = from ? join(root, file, "..", from) : "";
      if (whose === join(root, "core/ui/touch.ts") || whose === join(root, "core/ui/touch-art.ts")) expect(/^import\s+type\s/.test(line), `${file}: ${line}`).toBe(true);
    }
  }
  // The shell fetches it when it is wanted, and not before.
  const shell = readFileSync(join(root, "shell/main.ts"), "utf8");
  expect(shell.includes('import("../core/ui/touch.ts")') && !/^import\s[^\n]*core\/ui\/touch\.ts/m.test(shell)).toBe(true);
  // Until it has come, a page whose last input was a finger draws the mouse's HUD and does not fail.
  const ui = new Ui(), hud = new HudModel();
  ui.inputDevice = 2;
  ui.build(844 / 390, hud, null);
  expect([ui.touch, ui.layer, ui.frame.find(KEY_ZONE_MOVE), ui.frame.find(KEY_UNMUTE) !== null]).toEqual([true, null, null, false]);
});

test("a prompt that names the use key is offered as a button without it", () => {
  expect([usePrompt("E  ride raptor"), usePrompt("E  exit vehicle"), usePrompt(""), usePrompt("Hold still"), usePrompt("F  open cargo")]).toEqual(["Ride raptor", "Exit vehicle", "", "", ""]);
});

test("the stand-in sheet has every part in its cell, a hollow ring, and room for every glyph", () => {
  const s = touchPixels(), alpha = (x: number, y: number): number => s.data[(y * TOUCH_WIDTH + x) * 4 + 3]!;
  expect([s.width, s.height, s.data.length]).toEqual([TOUCH_WIDTH, TOUCH_HEIGHT, TOUCH_WIDTH * TOUCH_HEIGHT * 4]);
  for (let part = 0; part <= P_SQUARE_LIT; part++) {
    const x = part * PART + PART / 2;
    // Its body is solid at its middle, but for the ring's; its rim is at BODY of the cell; its corner is clear.
    expect(alpha(x, PART / 2) > 0, `part ${part}`).toBe(part !== P_RING);
    expect(alpha(x + Math.floor((PART * BODY) / 2) - 1, PART / 2), `part ${part}`).toBeGreaterThan(100);
    expect(alpha(part * PART + 1, 1), `part ${part}`).toBe(0);
  }
  expect(alpha(P_ROUND * PART + PART / 2, PART / 2)).toBeLessThan(alpha(PART + PART / 2, PART / 2));
  for (const lit of [0, 1]) {
    expect(alpha(lit * PILL_W + PILL_W / 2, PILL_Y + PILL_H / 2)).toBeGreaterThan(0);
    expect(alpha(lit * PILL_W + (PILL_W - PILL_BODY) / 2 - 3, PILL_Y + PILL_H / 2)).toBe(0);
    // The straight middle begins inside each end's slice.
    expect(PILL_CAP).toBeGreaterThanOrEqual((PILL_W - PILL_BODY) / 2 + (PILL_H * BODY) / 2);
  }
  expect(ICON_Y + (Math.floor(I_PRONE / ICON_COLUMNS) + 1) * ICON).toBeLessThanOrEqual(TOUCH_HEIGHT);
  expect(ICON_COLUMNS * ICON).toBeLessThanOrEqual(TOUCH_WIDTH);
});

test("Aim stays with the glass when a helmet has its own wheel button", async () => {
  const { touchControls } = await import("../../client/core/ui/touch.ts");
  const p = new TouchPlay(), f = new UiFrame(), m = new HudModel();
  p.tools = true;
  const shown = (): Map<number, string> => {
    f.begin(16 / 9);
    touchControls(f, p, m, "foot", 0, f.height, 0);
    const out = new Map<number, string>();
    for (const n of f.nodes.slice(0, f.count)) if (n.key >= KEY_TOUCH_BUTTON && n.key < KEY_TOUCH_BUTTON + T_COUNT) out.set(n.key - KEY_TOUCH_BUTTON, n.label || n.text);
    return out;
  };
  expect(shown().has(T_AIM)).toBe(false);
  m.visorReady = true;
  expect(shown().has(T_AIM)).toBe(false);
  m.glassHeld = true;
  expect(shown().get(T_AIM)).toBe("Aim");
  const t = target();
  for (let k = 0; k < 2; k++) { p.pointer(0, KEY_TOUCH_BUTTON + T_AIM, 0, 0, 1, 0, t, 1); p.pointer(1, KEY_TOUCH_BUTTON + T_AIM, 0, 0, 1, 0, t, 1); }
  expect(t.log).toEqual(["m2+", "m2-"]);
  m.zooming = true;
  const z = shown();
  expect([z.get(T_RAISE), z.get(T_LOWER)]).toEqual(["Zoom in", "Zoom out"]);
});

test("a ball puts throw and grip change on the default touch controls", async () => {
  const { touchControls } = await import("../../client/core/ui/touch.ts");
  const { T_RELOAD } = await import("../../client/core/touch.ts");
  const m = new HudModel(), f = new UiFrame();
  m.sportStyle = "Chest pass";
  f.begin(16 / 9);
  touchControls(f, new TouchPlay(), m, "foot", 0, f.height, 0);
  const label = (button: number) => f.nodes.slice(0, f.count).find(n => n.key === KEY_TOUCH_BUTTON + button)?.label;
  expect(label(T_ATTACK)).toContain("Hold to throw");
  expect(label(T_RELOAD)).toContain("Chest pass");
});

test("the build strip's row by touch: 44 px targets, clear of the stick, the cluster and the belt, dimmed under a lifted belt", () => {
  const sizes: [number, number, number[]][] = [[390, 844, [0, 47, 0, 34]], [844, 390, [47, 0, 47, 21]], [375, 667, [0, 20, 0, 0]], [1024, 768, [0, 24, 0, 20]]];
  for (const [width, height, insets] of sizes) {
    const where = `${width} by ${height}`, d = direct(width, height, insets, { finger: true, bare: true }), reg = d.ui.registry!;
    const builder = new Builder(), session = d.session, inv = new Inventory(50, 40), cat = buildCatalog(reg);
    // Twelve walls and a foundation carried, the wooden wall learned and chosen, and what makes it.
    cat.entries.slice(cat.groupStart[GROUP_WALLS], cat.groupStart[GROUP_WALLS]! + 12).forEach((e, i) => inv.set(i, e.item, 2, 0, 0, 0));
    inv.set(12, reg.index.get("core:piece_foundation_wood")!, 1, 0, 0, 0);
    const wall = reg.index.get("core:piece_wall_wood")!;
    for (const [i, name] of ["wood", "thatch", "fiber"].entries()) inv.set(20 + i, reg.index.get(`core:${name}`)!, 200, 0, 0, 0);
    session.inventory = inv;
    session.progress.engrams.push(reg.index.get("core:engram-piece_wall_wood")!);
    session.progress.version++;
    Object.assign(builder, { active: true });
    builder.choice.item = wall;
    builder.strip.update(session, reg, true, null, 0);
    d.ui.screen<StripBase>("strip").builder = builder;
    d.ui.building = true;
    const f = d.build(), u = f.unit, all = (): typeof f.nodes => f.nodes.slice(0, f.count);
    const ours = all().filter((n) => n.key >= KEY_STRIP && n.key < KEY_STRIP + 500), rail = ours.find((n) => n.key === KEY_STRIP)!;
    expect(rail, where).toBeDefined();
    // Every target is 44 px or more each way; tiles are 46 px on a 50 px pitch.
    for (const n of ours) if (n.interactive) expect([n.key, n.w * u >= 44 - 1e-6, n.h * u >= 44 - 1e-6], where).toEqual([n.key, true, true]);
    const tiles = ours.filter((n) => n.key >= KEY_STRIP_TILE && (n.key - KEY_STRIP_TILE) % 8 === 0);
    expect(tiles.length, where).toBeGreaterThanOrEqual(4);
    expect([Math.round(tiles[0]!.w * u), Math.round((tiles[1]!.x - tiles[0]!.x) * u)], where).toEqual([46, 50]);
    // The fixed stick's ring stands clear, upright above the row and on its side left of it; the cluster stands above it.
    const t = d.ui.touchPlay!, r = t.padRadius / u;
    if (height > width) expect(t.stickY + r + 4 / u, where).toBeLessThanOrEqual(rail.y + 1e-6);
    else expect(t.stickX + r, where).toBeLessThanOrEqual(rail.x);
    const cluster = all().filter((n) => n.key >= KEY_TOUCH_BUTTON && n.key < KEY_TOUCH_BUTTON + T_COUNT && n.interactive);
    expect(cluster.length, where).toBeGreaterThan(3);
    for (const n of cluster) expect([n.key, n.y + n.h <= rail.y + 1e-6], where).toEqual([n.key, true]);
    // The belt's slots stand under it, and nothing else that is pressed meets it but the zones under the HUD.
    for (let i = 0; i < 10; i++) {
      const slot = f.find(KEY_HOTBAR + i * 3);
      if (slot) expect(slot.y, where).toBeGreaterThanOrEqual(rail.y + rail.h);
    }
    const meets = all().filter((n) => n.interactive && n.key !== KEY_ZONE_MOVE && n.key !== KEY_ZONE_LOOK && !ours.includes(n) &&
      n.x < rail.x + rail.w && rail.x < n.x + n.w && n.y < rail.y + rail.h && rail.y < n.y + n.h);
    expect(meets.map((n) => n.key), where).toEqual([]);
    // The chosen tile tapped again turns the row into make buttons; Make 1 sends one craft.
    const sent: number[][] = [];
    session.command = ((op: number, write?: (w: BitWriter) => void) => {
      const args = [op];
      write?.({ u8: (v: number) => args.push(v), u16: (v: number) => args.push(v) } as unknown as BitWriter);
      sent.push(args);
      return sent.length;
    }) as typeof session.command;
    const tap = (key: number): void => {
      const n = f.find(key)!;
      d.ui.pointer(0, key, n.x + 1, n.y + 1, 0, session, 7);
      d.ui.pointer(1, key, n.x + 1, n.y + 1, 0, session, 7);
      builder.strip.update(session, reg, true, null, 0);
      d.build();
    };
    const drawn = d.ui.screen<StripBase>("strip").drawn!;
    tap(tiles.find((n) => drawn.slotItem[(n.key - KEY_STRIP_TILE) / 8] === wall)!.key);
    const make = all().filter((n) => n.key >= KEY_STRIP_MAKE && n.key < KEY_STRIP_MAKE + 5);
    expect(make.map((n) => n.text), where).toEqual(["‹ Back", "Make 1", "Make 5", "All", "Stop"]);
    for (const n of make) expect([n.w * u >= 44, n.h * u >= 44], where).toEqual([true, true]);
    tap(KEY_STRIP_MAKE + MAKE_ONE);
    expect(sent, where).toEqual([[CMD_CRAFT, wall, 1]]);
    // A tap on the group button goes to the next group; under a lifted belt the row is dim and takes nothing.
    tap(KEY_STRIP_MAKE);
    const group = builder.strip.group;
    tap(KEY_STRIP_GROUP);
    expect(builder.strip.group, where).not.toBe(group);
    d.hud.dockBelt = { phase: 0, lift: 1, focus: null, preview: -1, dim: false } as unknown as typeof d.hud.dockBelt;
    d.build();
    expect(all().filter((n) => n.key >= KEY_STRIP && n.key < KEY_STRIP + 500 && n.interactive).length, where).toBe(0);
  }
});
