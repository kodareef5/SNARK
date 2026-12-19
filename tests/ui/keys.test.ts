import { expect, test } from "bun:test";
// The editor's code at once, as a page has it once it has come (client/core/editor-load.ts).
import "../../client/core/editor.ts";
import { App } from "../../client/core/app.ts";
import { PAD_BUILD, PAD_HOLDS, PAD_KEYS, PAD_TAPS } from "../../client/core/gamepad.ts";
import { ANY_KEY, pressKey, type KeyRow } from "../../client/core/key-row.ts";
import { escapeBuild } from "../../client/core/editor-keys.ts";
import { KEY_ROWS } from "../../client/core/keys.ts";
import { touchKey } from "../../client/core/touch.ts";
import type { TravelScreen } from "../../client/core/ui/travel.ts";
import type { MapScreen } from "../../client/core/ui/screens.ts";
import type { MenuScreen } from "../../client/core/ui/menu-screen.ts";
import "../../client/core/ui/screen-rail.ts";
import { keyBinding } from "../../client/core/ui/controls-guide.ts";
import { TAB_ENGRAMS, TAB_MAKE, TAB_STATS, type CharacterScreen } from "../../client/core/ui/character.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_MOD, BTN_PRIMARY, BTN_PRONE, BTN_RELOAD, BTN_SECONDARY } from "../../shared/sim/character.ts";
import type { OpticFacet } from "../../shared/content/defs.ts";
import { corePackBytes } from "../fixtures/pack.ts";
import { Harness } from "../fixtures/net.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { SPORT_OVERARM } from "../../shared/sim/sport-profile.ts";
import { ACT_DRAW, ACT_HOLD, ACT_NONE, ACT_SWING } from "../../shared/sim/weapon.ts";
import { askHeavy } from "../../client/core/heavy-load.ts";
import { wieldWords } from "../../client/core/hud/sword.ts";
import { textWidth } from "../../client/core/ui/nodes.ts";
import { S_PROMPT } from "../../client/core/ui/style.ts";
import type { WieldFacet } from "../../shared/content/creature-combat.ts";
import { F_HELD } from "../../shared/sim/entities.ts";
import { lifted } from "../fixtures/greatsword.ts";
import { SWORD_SPAN, SWORD_TITLE } from "../fixtures/sword-hud.ts";
import { REX_SLICES, movesRegistry } from "../fixtures/sword-moves.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { camp, screen, tap, until } from "../kit/kit.ts";

const pack = parsePack(corePackBytes());

/** A living survivor in play, `press`: the name of the row that answers a key going down, "" for none, and `run` for frames. */
function playing(): { app: App; press: (code: string) => string; run: (ms: number) => void } {
  const h = new Harness();
  const app = new App(h.join("keys", { latencyMs: 20 }, { manual: true }), h.reg, pack);
  h.run(500, (now) => app.frame(now, 1280, 720));
  expect(app.ui.wantsPointerLock).toBe(true);
  let answered = "";
  const spied: KeyRow[] = KEY_ROWS.map((row) => ({
    ...row,
    press(c, code, down, repeat, source) {
      const answer = row.press(c, code, down, repeat, source);
      if (answer !== undefined) answered = row.name;
      return answer;
    },
  }));
  const press = (code: string): string => {
    answered = "";
    pressKey(spied, app, code, true, false, 0);
    const by = answered;
    pressKey(spied, app, code, false, false, 0);
    return by;
  };
  return { app, press, run: (ms) => h.run(ms, (now) => app.frame(now, 1280, 720)) };
}

const at = (name: string): number => KEY_ROWS.findIndex((row) => row.name === name);

test("every row has a name of its own", () => {
  const names = KEY_ROWS.map((row) => row.name);
  expect(new Set(names).size).toBe(names.length);
});

test("rows that want the same key stand in the order the keys were always tried in", () => {
  // Earlier, later, and a key both take.
  const pairs: [string, string, string][] = [
    ["debug", "interface", "F3"],
    ["place vehicle", "interface", "Escape"],
    ["place vehicle", "build", "KeyQ"],
    ["interface", "inspect zoom", "Minus"],
    ["interface", "typing", "KeyW"],
    ["interface", "hotbar", "Digit1"],
    ["inspect zoom", "typing", "Minus"],
    ["inspect zoom", "chart", "Equal"],
    ["typing", "sight zoom", "ArrowUp"],
    ["typing", "body", "KeyW"],
    ["sight zoom", "build", "ArrowUp"],
    ["sight zoom", "chart", "ArrowDown"],
    ["glass mark", "visor", "KeyN"],
    ["visor", "body", "KeyN"],
    ["build", "chart", "ArrowUp"],
    ["build cancel", "interface", "Escape"],
    ["build", "follow: one", "KeyT"],
    ["build", "arms full", "KeyX"],
    ["build", "door or throw", "KeyQ"],
    ["build", "body", "KeyR"],
    ["build", "hammer", "KeyG"],
    ["build", "body", "KeyG"],
    ["build", "body", "Backspace"],
    ["build", "chart", "ArrowLeft"],
    ["shift", "body", "ShiftLeft"],
    ["take", "terminal", "KeyE"],
    ["terminal", "use", "KeyE"],
    ["use", "body", "KeyE"],
    ["patrol lights", "orbit", "KeyK"],
    ["door or throw", "body", "KeyQ"],
    ["arms full", "body", "KeyX"],
  ];
  for (const [first, second, code] of pairs) {
    const a = KEY_ROWS[at(first)], b = KEY_ROWS[at(second)];
    expect(a, first).toBeDefined();
    expect(b, second).toBeDefined();
    for (const row of [a!, b!]) expect(row.keys === ANY_KEY || row.keys.includes(code), `${row.name} takes ${code}`).toBe(true);
    expect(at(first), `${first} before ${second}`).toBeLessThan(at(second));
  }
});

test("the body's buttons are the last row, so no row after it is shadowed", () => {
  expect(KEY_ROWS[KEY_ROWS.length - 1]!.name).toBe("body");
});

test("with a piece in hand E still takes, opens and uses, R turns the piece, and G, Backspace, Left and Right are the strip's", () => {
  const { app, press } = playing();
  expect([press("KeyG"), press("Backspace"), press("ArrowLeft"), press("ArrowRight")].includes("build")).toBe(false);
  app.builder!.active = true;
  expect([press("KeyG"), press("Backspace"), press("ArrowLeft"), press("ArrowRight"), press("ShiftLeft")]).toEqual(["build", "build", "build", "build", "body"]);
  app.eggAimed = 7;
  expect(press("KeyE")).toBe("take");
  app.eggAimed = -1;
  app.aimed = 5;
  expect(press("KeyE")).toBe("use");
  app.aimed = -1;
  expect(press("KeyE")).toBe("body");
  expect([press("KeyR"), press("KeyT"), press("KeyX")]).toEqual(["build", "build", "build"]);
});

test("at a wheel a piece in hand takes no key, so Q and R are the vehicle's", () => {
  const { app, press } = playing();
  app.builder!.active = true;
  app.session.driving = 5;
  expect([press("KeyQ"), press("KeyR"), press("KeyX")]).toEqual(["body", "body", "body"]);
});

test("Escape closes the build strip and wheel before opening the menu", () => {
  const { app, press } = playing(), b = app.builder!;
  b.active = b.wheelOpen = true;
  expect(press("Escape")).toBe("build cancel");
  expect([b.active, b.wheelOpen, app.ui.screen<MenuScreen>("menu").menu]).toEqual([false, false, false]);
  app.key("Escape", false);
  app.key("Escape", true);
  expect(app.ui.screen<MenuScreen>("menu").menu).toBe(true);
});

test("a browser mouse release abandons a dragged row before mouse-up", () => {
  const { app } = playing(), b = app.builder!;
  b.active = b.row.on = true;
  expect(escapeBuild(app)).toBe(true);
  expect(b.release(app.session, app.reg, 0)).toBe(0);
  expect(escapeBuild(app)).toBe(false);
  expect(app.ui.screen<MenuScreen>("menu").menu).toBe(false);
});

test("a finger's cancel puts the piece away, and the keyboard's Escape still opens the menu", () => {
  const { app } = playing();
  app.builder!.active = true;
  expect(app.key("Escape", true, false, 2)).toBe(true);
  expect(app.ui.screen<MenuScreen>("menu").menu).toBe(false);
  app.key("Escape", false, false, 2);
  app.key("Escape", true);
  expect(app.ui.screen<MenuScreen>("menu").menu).toBe(true);
});

test("E takes what lies there, then opens a terminal, then uses, then is the body's", () => {
  const { app, press } = playing();
  app.eggAimed = 7;
  app.terminalAimed = 3;
  expect(press("KeyE")).toBe("take");
  expect(app.ui.screen<TravelScreen>("travel").open).toBe(false);
  app.eggAimed = -1;
  expect(press("KeyE")).toBe("terminal");
  expect(app.ui.screen<TravelScreen>("travel").open).toBe(true);
  app.ui.screen<TravelScreen>("travel").open = false;
  app.terminalAimed = -1;
  // Aimed at a built piece the use key is kept back; aimed at nothing the body has it.
  app.aimed = 5;
  expect(press("KeyE")).toBe("use");
  app.aimed = -1;
  expect(press("KeyE")).toBe("body");
});

test("N marks through a glass, then works a visor, then is the body's modifier", () => {
  const { app, press } = playing();
  const optic = { min: 2, max: 8 } as OpticFacet;
  app.visorOptic = optic;
  app.glass.up = true;
  expect(press("KeyN")).toBe("glass mark");
  expect(app.nPulse).toBe(0);
  app.glass.up = false;
  app.key("KeyN", true);
  expect(app.nDownAt).toBeGreaterThanOrEqual(0);
  expect(app.controls.buttons & BTN_MOD).toBe(0);
  app.key("KeyN", false);
  app.controls.jet(true, true);
  expect(press("KeyN")).toBe("jet lift fan");
  expect(app.controls.vtol).toBe(false);
  app.controls.jet(false, false);
  app.visorOptic = null;
  expect(press("KeyN")).toBe("body");
});

test("the arrows zoom a sight, then lift a piece being placed, then move the map", () => {
  const { app, press } = playing();
  app.builder!.active = true;
  app.visorOptic = { min: 2, max: 8 } as OpticFacet;
  app.visor.up = true;
  expect(app.zooming).toBe(true);
  expect(press("ArrowUp")).toBe("sight zoom");
  expect(app.builder!.lift).toBe(0);
  app.visor.up = false;
  expect(press("ArrowUp")).toBe("build");
  expect(app.builder!.lift).toBe(1);
  app.builder!.active = false;
  app.ui.screen<MapScreen>("map").open = true;
  expect(press("ArrowUp")).toBe("chart");
});

test("Q is the builder's while a piece is placed, and else throws and goes on", () => {
  const { app, press } = playing();
  app.builder!.active = true;
  expect(press("KeyQ")).toBe("build");
  app.builder!.active = false;
  // The throw's row lets the key go on, and the body, which has no use for Q on foot, says so.
  expect(press("KeyQ")).toBe("body");
  expect(app.key("KeyQ", true)).toBe(false);
});

test("K is the orbit camera on foot", () => {
  const { app, press } = playing();
  expect(press("KeyK")).toBe("orbit");
  expect(app.orbit.on).toBe(true);
});

test("X does not lay down a body whose arms are full", () => {
  const { app, press } = playing();
  app.holding = 5;
  expect(press("KeyX")).toBe("arms full");
  expect(app.controls.buttons & BTN_PRONE).toBe(0);
  app.holding = -1;
  app.key("KeyX", true);
  expect(app.controls.buttons & BTN_PRONE).toBe(BTN_PRONE);
});

test("a screen that has the keyboard gets every key, and the page types it", () => {
  const { app, press } = playing();
  app.key("Enter", true);
  app.key("Enter", false);
  expect(app.ui.captureKeyboard).toBe(true);
  expect(app.key("KeyW", true)).toBe(false);
  expect(app.controls.moveZ).toBe(0);
  expect(press("KeyK")).toBe("typing");
  expect(app.orbit.on).toBe(false);
});

test("a touch button or a pad button a row names presses that row's key", () => {
  for (const row of KEY_ROWS) {
    for (const [code, button] of Object.entries(row.touch ?? {})) expect(touchKey(button), `${row.name} touch ${button}`).toBe(code);
    for (const [code, button] of Object.entries(row.pad ?? {})) expect([PAD_KEYS[button], PAD_TAPS[button], PAD_HOLDS[button], PAD_BUILD[button]], `${row.name} pad ${button}`).toContain(code);
  }
});

test("the controls guide shows a row's words for its key", () => {
  const seen = new Set<string>();
  for (const row of KEY_ROWS) {
    for (const words of row.guide ?? []) {
      const tab = words.sheet ?? 0, id = `${tab}:${words.code}`;
      // Where two rows describe a key, the first has it.
      if (seen.has(id)) continue;
      seen.add(id);
      expect(keyBinding(words.code, tab), `${row.name} ${words.code}`).toEqual({ group: words.group, title: words.title, detail: words.detail ?? "" });
    }
  }
  expect(seen.size).toBeGreaterThan(0);
});

test("The Menus guide shows the field, diagnostics, action and tribe shortcuts", () => {
  expect(["F2", "F3", "F4", "Backslash"].map(code => keyBinding(code, 5)?.title))
    .toEqual(["Field menus", "Diagnostics", "Action menus", "Tribe"]);
});

test("The Menus guide explains both ways to set a Parasaur to watch", () => {
  const help = keyBinding("KeyF", 5)!.detail;
  for (const word of ["Parasaur", "Watch tribes", "inventory", "wheel", "hold E"]) expect(help).toContain(word);
});

test("Only the Menus guide shows Sir. EE’s controls on the number keys", () => {
  expect(["F2", "Comma"].map((code) => keyBinding(code, 5)!.detail.includes("2") && keyBinding(code, 5)!.detail.includes("Sir. EE"))).toEqual([true, true]);
  const rows = ["stop, resume or call", "gather", "make tools", "build a home", "store supplies", "travel home", "view the queue", "open Options"];
  rows.forEach((words, i) => {
    const row = keyBinding(`Digit${i + 1}`, 5)!;
    expect([row.group, row.title, row.detail.includes("Sir. EE with F2 then 2"), row.detail.includes(words)], words).toEqual([5, `Choice ${i + 1}`, true, true]);
  });
  expect(keyBinding("Digit9", 5)).toEqual({ group: 5, title: "Choice 9", detail: "Choose this number in the field menu." });
  expect([0, 1, 2, 3, 4, 6].map((tab) => keyBinding("Digit3", tab)?.title)).toEqual(Array(6).fill("Hotbar 3"));
});

test("Shift+I opens Craft and Shift+P Engrams, and a key whose tab is up closes it", () => {
  const { app } = playing();
  const survivor = app.ui.screen<CharacterScreen>("character");
  const tap = (code: string) => { app.key(code, true); app.key(code, false); };
  const shown = () => survivor.isOpen() ? survivor.tab : -1;
  app.key("ShiftLeft", true);
  tap("KeyI");
  expect([shown(), app.ui.opened("inventory")]).toEqual([TAB_MAKE, false]);
  tap("KeyP");
  expect(shown()).toBe(TAB_ENGRAMS);
  tap("KeyP");
  expect(shown()).toBe(-1);
  app.key("ShiftLeft", false);
  tap("KeyP");
  expect(shown()).toBe(TAB_STATS);
  // A Shift held as the window lost focus is let go.
  app.key("ShiftLeft", true); app.blur();
  tap("KeyI");
  expect([shown(), app.ui.opened("inventory")]).toEqual([-1, true]);
});

test("the guide names P's screen Survivor and gives the Shift keys and the action digits", () => {
  expect([keyBinding("KeyI", 2), keyBinding("KeyP", 2)].map((b) => `${b?.title}: ${b?.detail}`))
    .toEqual(["Inventory: Shift+I opens Craft.", "Survivor: Stats and level. Shift+P opens Engrams."]);
  expect(keyBinding("Semicolon", 5)?.detail).toContain("; then 2 the field kit");
  expect([keyBinding("BracketLeft", 5)?.title, keyBinding("BracketRight", 5)?.title]).toEqual(["Previous tab", "Next tab"]);
});

test("a mouse tap and a pad grip press survive between simulation ticks", () => {
  const h = new Harness({}, 1, 60, { clips: pack.clips, rigs: pack.header.rigs });
  const reg = h.reg, item = reg.index.get("core:basketball")!;
  try {
    const session = h.join("receiver", {}, { manual: true }), app = new App(session, reg, pack);
    const run = (ms: number) => h.run(ms, now => { app.frame(now,800,450); });
    run(500);
    const c = h.client(session)!, rec = h.host.records.byPid.get(c.pid)!;
    h.host.items.mint(rec,item,1);
    run(200);
    takeInHand(h,session,item);
    run(800);
    const inv = h.host.items.inv(rec);
    expect(session.own.held).toBe(item);
    app.key("KeyR",true,false,1);
    app.key("KeyR",false,false,1);
    run(180);
    expect(session.own.sportGrip).toBe(SPORT_OVERARM+1);
    app.mouseButton(0,true);
    run(130);
    expect(session.own.act).toBe(ACT_DRAW);
    app.blur();
    run(400);
    expect([inv.total(item),session.own.act]).toEqual([1,ACT_NONE]);
    app.mouseButton(0,true);
    app.mouseButton(0,false);
    run(650);
    expect(inv.total(item)).toBe(0);
    expect([...h.host.records.byPid.values()].filter(r => r.kind === reg.sportProp[item]).length).toBe(1);
  } finally { h.host.shutdown(); }
});

test("with the tab rail up a tab's key goes to its tab, from Settings too, and the lit tab's key shuts it", () => {
  const { app, run } = playing();
  const survivor = app.ui.screen<CharacterScreen>("character"), menu = app.ui.screen<MenuScreen>("menu");
  const tap = (code: string, shift = false) => {
    if (shift) app.key("ShiftLeft", true);
    app.key(code, true); app.key(code, false);
    if (shift) app.key("ShiftLeft", false);
    run(40);
  };
  tap("KeyI");
  tap("KeyP", true);
  expect([survivor.isOpen(), survivor.tab]).toEqual([true, TAB_ENGRAMS]);
  tap("KeyO");
  expect(menu.options).toBe(true);
  // The settings page holds every key; the rail has its tabs' keys first.
  tap("KeyI", true);
  expect([menu.isOpen(), survivor.isOpen(), survivor.tab]).toEqual([false, true, TAB_MAKE]);
  tap("KeyO");
  tap("KeyO");
  expect(menu.isOpen()).toBe(false);
  expect(app.ui.wantsPointerLock).toBe(true);
});

test("stepping through the tabs keeps the survivor walking", () => {
  const { app, run } = playing();
  app.key("KeyW", true);
  app.key("KeyI", true); app.key("KeyI", false);
  run(40);
  const walking = app.controls.moveZ;
  expect(walking).not.toBe(0);
  for (const code of ["BracketRight", "BracketRight", "BracketLeft"]) {
    app.key(code, true); app.key(code, false);
    run(40);
  }
  expect([app.ui.screen<CharacterScreen>("character").tab, app.controls.moveZ]).toEqual([TAB_MAKE, walking]);
});

test("a wielder's keys: Space cuts, Q is its second attack, R tosses and C held guards, until the sword is dropped", async () => {
  const { h, ada } = camp({ screen: true, registry: movesRegistry() }), view = screen(h, ada), app = view.app, c = app.controls, ents = h.world.ents;
  try {
    await askHeavy();
    const { rex, sword } = lifted(h, ada);
    // The box that asks a new tame's name has the keyboard until it is answered.
    tap(h, view, "Escape");
    expect([until(h, () => c.onWield, 2), app.ui.wantsPointerLock]).toEqual([true, true]);
    // Each key is its button while it is down, and none is a toggle.
    const held = (code: string): number => {
      app.key(code, true);
      const buttons = c.buttons;
      app.key(code, false);
      return buttons;
    };
    expect([held("Space"), held("KeyQ"), held("KeyR"), held("KeyC"), c.buttons]).toEqual([BTN_PRIMARY, BTN_SECONDARY, BTN_RELOAD, BTN_CROUCH, 0]);
    // The prompt names every move by the device last played with. A finger's buttons say them, so it is told of the drop alone.
    const said = [0, 1, 2].map((device) => {
      app.ui.inputDevice = device;
      h.run(50);
      return app.hud.prompt;
    });
    expect(said).toEqual([
      "LMB slice   hold RMB sweep   R toss   hold C guard\nE drop the greatsword",
      "RT slice   hold LT sweep   X toss   hold LB guard\nY drop the greatsword",
      "E drop the greatsword",
    ]);
    // C held is the guard, on the server too, and it comes down when the key is let go.
    app.key("KeyC", true);
    expect(until(h, () => ents.act[rex.e] === ACT_HOLD, 2)).toBe(true);
    expect(app.ui.frame.find(SWORD_TITLE)?.text).toBe("Guard");
    app.key("KeyC", false);
    expect(until(h, () => ents.act[rex.e] === ACT_NONE && ada.own.act === ACT_NONE, 3)).toBe(true);
    // Space cuts, and the panel under the crosshair shows the cut with its window.
    app.key("Space", true);
    expect(until(h, () => ents.act[rex.e] === ACT_SWING, 2)).toBe(true);
    app.key("Space", false);
    h.run(50);
    expect([app.ui.frame.find(SWORD_TITLE)?.text, app.ui.frame.find(SWORD_SPAN) !== null]).toEqual(["Slice", true]);
    expect(until(h, () => ents.act[rex.e] === ACT_NONE && ada.own.act === ACT_NONE, 3)).toBe(true);
    // E drops the sword, and the keys are a mount's again: Space jumps, Q is nothing, and C is a stance kept.
    tap(h, view, "KeyE");
    expect(until(h, () => (ents.flags[sword]! & F_HELD) === 0 && !c.onWield, 2)).toBe(true);
    expect([held("Space"), held("KeyQ"), held("KeyC"), c.buttons, app.ui.frame.find(SWORD_TITLE)]).toEqual([BTN_JUMP, 0, BTN_CROUCH, BTN_CROUCH, null]);
  } finally { h.host.shutdown(); }
});

test("the prompt lists only the moves a wielder has, and names its old second attack", () => {
  // A wield with a string and no more keeps its own second attack, and one with no moves has two plain attacks. The
  // game's Rex has every move.
  const rex = coreRegistry().index.get("core:rex")!, slices = movesRegistry(REX_SLICES).wield[rex]!, plain = movesRegistry(null).wield[rex]!, all = coreRegistry().wield[rex]!;
  expect([slices.actions.wield!.string.length, slices.actions.wield!.sweep, plain.actions.wield, !!all.actions.wield!.sweep]).toEqual([3, undefined, undefined, true]);
  const parts = (wield: WieldFacet, pulse: boolean, device: number): string[] => {
    const words = wieldWords(wield, "greatsword", pulse, device);
    // No line is wider than the prompt's.
    for (const line of words.split("\n")) expect(textWidth(line, S_PROMPT), line).toBeLessThanOrEqual(300);
    return words.split(/\n| {3}/);
  };
  expect(parts(slices, false, 0)).toEqual(["LMB slice", "RMB spin", "E drop the greatsword"]);
  expect(parts(plain, false, 0)).toEqual(["LMB slice", "RMB spin", "E drop the greatsword"]);
  expect(parts(plain, true, 1)).toEqual(["RT slice", "LT spin", "RB plasma pulse", "Y drop the greatsword"]);
  expect(parts(all, true, 0)).toEqual(["LMB slice", "hold RMB sweep", "R toss", "hold C guard", "G plasma pulse", "E drop the greatsword"]);
  expect(parts(all, true, 2)).toEqual(["E drop the greatsword"]);
});
