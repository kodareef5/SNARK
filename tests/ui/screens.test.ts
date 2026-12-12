import { expect, test } from "bun:test";
import { HudModel } from "../../client/core/hud.ts";
import type { ClientSession } from "../../client/core/session.ts";
import type { CharacterScreen } from "../../client/core/ui/character.ts";
import type { EeScreen } from "../../client/core/ui/ee-screen.ts";
import { KEY_EMOTE_BUTTON, type EmoteMenu } from "../../client/core/ui/emotes.ts";
import type { Screen, ScreenCtx, ScreenPart } from "../../client/core/ui/screen.ts";
import { S_BUTTON } from "../../client/core/ui/style.ts";
import type { ChoosingScreen } from "../../client/core/ui/choosing.ts";
import type { CreatorScreen } from "../../client/core/ui/creator.ts";
import type { StructMenu } from "../../client/core/ui/structure.ts";
import type { NamePrompt } from "../../client/core/ui/tame.ts";
import { AIR_RADIO_KEY, type AirRadio } from "../../client/core/ui/air-support.ts";
import { DASH_CODE } from "../../client/core/dash-load.ts";
import type { TameWheel } from "../../client/core/ui/tame-wheel.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { flatWorld } from "../fixtures/world.ts";
import { CHOOSE_DIED, RESULT_DENIED, SESSION_ALIVE, SESSION_CREATING, SESSION_DEAD } from "../../shared/net/protocol.ts";
import { KEY_TRAVEL_BUTTON, type TravelScreen } from "../../client/core/ui/travel.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { cueKey } from "../../shared/sound/cues.ts";
import { SESSION_SCREENS } from "../../client/core/ui/screen-rows.ts";
import { K_BUTTON, K_INPUT, K_SLIDER, baseKey, type UiNode } from "../../client/core/ui/nodes.ts";
import { KEY_SETTINGS_PARTS, KEY_SETTINGS_TAB, SETTING_GROUPS, type SettingsTab } from "../../client/core/ui/settings.ts";
import { INPUT_SETTINGS } from "../../client/core/ui/settings-input.ts";
import { Chart } from "../../client/core/tactical.ts";
import { KEY_MAP_IMAGE, KEY_MAP_SURFACE, KEY_MAP_TOOLS, type MapScreen } from "../../client/core/ui/screens.ts";
import { buildProvingHeightfield } from "../../shared/world/proving.ts";
import { corePack } from "../fixtures/pack.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { emptyAirSupport } from "../../shared/sim/air-support.ts";
import { GEAR_SLOTS, HOTBAR_SLOTS, Inventory } from "../../shared/sim/items.ts";
import { UNIT_CLOCK } from "../../shared/sim/clock.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import type { InventoryScreen } from "../../client/core/ui/inventory.ts";
import type { MenuScreen } from "../../client/core/ui/menu-screen.ts";
import type { HammerPanel } from "../../client/core/ui/hammer.ts";
import { KEY_STATUS_STRIP, type TouchVitals } from "../../client/core/ui/touch-vitals.ts";
import type { FieldDock } from "../../client/core/ui/field-dock.ts";
import { Hammer } from "../../client/core/hammer.ts";
import { Builder } from "../../client/core/build.ts";
import type { StripBase } from "../../client/core/ui/strip-base.ts";
import type { TalkPanel } from "../../client/core/ui/talk.ts";
import "../../client/core/device-panel-late.ts";
import "../../client/core/editor.ts";
import "../../client/core/sky-late.ts";
import "../../client/core/terminal-late.ts";
import type { TerminalScreen } from "../../client/core/ui/terminal.ts";
import { EMOTE_NUMBER } from "../../shared/anim/emotes.ts";
import { closeSky, openSky } from "../../client/core/sky-view.ts";
import type { SkyScreen } from "../../client/core/ui/sky-screen.ts";
import type { DevicePanel } from "../../client/core/ui/device-panel.ts";
import { ownKinds } from "../../client/core/readers.ts";
import { playScreens } from "../../client/core/ui/screens-load.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { ROW_BUTTON, ROW_TEXT, writePanel } from "../../shared/net/panel.ts";
import { OWN_PANEL } from "../../shared/net/protocol.ts";
import { KEY_RAIL_CLOSE, KEY_RAIL_TAB } from "../../client/core/ui/screen-rail.ts";
import { RAIL_BAND } from "../../client/core/ui/rail-band.ts";

const reg = compileContent(CORE_CONTENT).registry!;
const hf = buildProvingHeightfield();
const palette = corePack().palette;

/** Enough of a session for the interface to build, which records the commands sent. */
function fakeSession(): { session: ClientSession; sent: number[] } {
  const sent: number[] = [];
  const session = {
    state: "active", airSupport: emptyAirSupport(), inventory: new Inventory(40 + GEAR_SLOTS, 40), held: 0, tamed: [],
    serverTick: 1000, logVersion: 0, log: [], globalChat: true, tribe: { name: "", team: 0 }, world: { hf }, markers: [], tactical: null, mapLocation: true, own: { x: 100, y: 0, z: 100 }, ownKind: reg.index.get("core:survivor")!,
    progress: { level: 1, xp: 0, statPoints: 0, engramPoints: 0, jobs: [], engrams: [], version: 1 }, play: { on: false, armed: false },
    command: (op: number) => (sent.push(op), 1), emote: () => (sent.push(-1), 1), airCommand: () => (sent.push(-2), 1),
  } as unknown as ClientSession;
  return { session, sent };
}

/** Whether `key` is in one of the screen's bands, or is a part made from a key in one. */
function inBands(s: Screen, key: number): boolean {
  const base = baseKey(key);
  return s.bands.some((b) => base >= b.from && base < b.from + b.count);
}

/** Builds with the screen open, and returns the nodes it owns. */
function drawn(ui: Ui, s: Screen, session: ClientSession) {
  ui.registry = reg;
  const hud = new HudModel();
  hud.chart = new Chart(hf, palette);
  for (let i = 0; i < HOTBAR_SLOTS; i++) hud.hotbar.push({ label: "", tint: -1, number: "" });
  ui.build(16 / 9, hud, session);
  const at = ui.screens.indexOf(s);
  return ui.frame.nodes.slice(0, ui.frame.count).filter((n) => n.owner === at);
}

function openTravel(ui: Ui): TravelScreen {
  const travel = ui.screen<TravelScreen>("travel");
  travel.openAt(7);
  travel.list = { world: 1, servers: [{ world: 2, name: "B", map: "m", players: 0, max: 10, why: "" }] } as unknown as TravelScreen["list"];
  return travel;
}

test("An outside tap backs out of only the card that received it", () => {
  const ui = new Ui(), { session, sent } = fakeSession(), menu = ui.screen<MenuScreen>("menu");
  ui.key("KeyO", true, false, session);
  drawn(ui, menu, session);
  const settings = ui.frame.panelPage!.id;
  ui.dismissPanel("bag");
  expect(menu.options).toBe(true);
  ui.dismissPanel(settings);
  drawn(ui, menu, session);
  expect([menu.menu, menu.options, ui.frame.panelPage?.id]).toEqual([true, false, "menu"]);
  ui.dismissPanel(settings);
  expect(menu.menu).toBe(true);
  ui.dismissPanel("menu");
  drawn(ui, menu, session);
  expect([menu.menu, ui.frame.panelPage, sent]).toEqual([false, null, []]);
  ui.dismissPanel("menu");
  expect(menu.menu).toBe(false);
});

test("The game menu keeps keyboard focus when it covers the respawn chooser", () => {
  const ui = new Ui(), { session } = fakeSession(), menu = ui.screen<MenuScreen>("menu");
  Object.assign(session, { sessionState: SESSION_DEAD, choosing: CHOOSE_DIED, placesList: 1, respawnPoints: [] });
  drawn(ui, menu, session);
  ui.escaped();
  drawn(ui, menu, session);
  ui.key("Tab", true, false, session);
  expect(ui.frame.find(ui.menuFocus)?.owner).toBe(ui.screens.indexOf(menu));
  ui.dismissPanel("menu");
  drawn(ui, menu, session);
  ui.dismissPanel("respawn");
  expect(ui.opened("choosing")).toBe(true);
});

test("screens have names of their own and key bands that do not meet", () => {
  const ui = new Ui();
  const names = ui.screens.map((s) => s.name);
  expect(new Set(names).size).toBe(names.length);
  const bands = ui.screens.flatMap((s) => s.bands.map((b) => ({ ...b, name: s.name }))).sort((a, b) => a.from - b.from);
  for (let i = 1; i < bands.length; i++) expect(bands[i]!.from, `${bands[i]!.name} meets ${bands[i - 1]!.name}`).toBeGreaterThanOrEqual(bands[i - 1]!.from + bands[i - 1]!.count);
});

/**
 * How this test opens each listed screen, and closes it as the game would: by its own file, or by the session where the
 * session decides. A screen added to the list needs a line here.
 */
const opens: Record<string, (ui: Ui, session: ClientSession) => { s: Screen; shut(): void }> = {
  vitals: (ui) => { const s = ui.screen<TouchVitals>("vitals"); s.pointer(0, KEY_STATUS_STRIP, 0, 0, 0); return { s, shut: () => s.close() }; },
  travel: (ui) => { const s = openTravel(ui); return { s, shut: () => s.close() }; },
  // A point to spend, so the Stats tab has buttons: the tab rail, not the screen, draws the tabs.
  character: (ui, session) => { session.progress.statPoints = 1; const s = ui.screen<CharacterScreen>("character"); s.open = true; return { s, shut: () => s.close() }; },
  emotes: (ui) => { const s = ui.screen<EmoteMenu>("emotes"); s.open = true; return { s, shut: () => s.close() }; },
  ee: (ui, session) => { Object.assign(session, { pins: [], ee: null, tickClock: 0 }); const s = ui.screen<EeScreen>("ee"); s.show(); return { s, shut: () => s.close() }; },
  map: (ui) => { const s = ui.screen<MapScreen>("map"); s.open = true; return { s, shut: () => s.close() }; },
  structure: (ui, session) => {
    const world = flatWorld(2);
    const ref = world.structs.add(reg.index.get("core:storage_large")!, 20, 1, 20, 0, 7, 1);
    Object.assign(session, { sessionState: SESSION_ALIVE, world });
    const s = ui.screen<StructMenu>("structure");
    s.begin(ref);
    return { s, shut: () => s.close() };
  },
  creator: (ui, session) => {
    Object.assign(session, { sessionState: SESSION_CREATING, name: "Ada" });
    return { s: ui.screen<CreatorScreen>("creator"), shut: () => (session.sessionState = SESSION_ALIVE) };
  },
  air: (ui, session) => {
    Object.assign(session, { sessionState: SESSION_ALIVE, airSupport: { ...emptyAirSupport(), pod: 1, pods: [{ id: 1, ent: 0, hitched: false, open: 1, slots: 3, selected: 0, x: 0, y: 0, z: 0, yaw: 0 }] } });
    const s = ui.screen<AirRadio>("air");
    s.open = true;
    return { s, shut: () => s.close() };
  },
  hammer: (ui, session) => {
    Object.assign(session, { sessionState: SESSION_ALIVE });
    const s = ui.screen<HammerPanel>("hammer");
    s.hammer = Object.assign(new Hammer(), { active: true, panel: true });
    return { s, shut: () => s.close() };
  },
  strip: (ui, session) => {
    // Drawn over the hotbar while a piece is being built, as play goes on.
    const builder = new Builder(), wall = reg.index.get("core:piece_wall_wood")!;
    session.inventory!.set(0, wall, 5, 0, 0, 0);
    builder.choice.item = wall;
    builder.active = true;
    builder.strip.update(session, reg, true, null, 0);
    const s = ui.screen<StripBase>("strip");
    s.builder = builder;
    ui.building = true;
    return { s, shut: () => ((builder.active = false), (ui.building = false)) };
  },
  inventory: (ui, session) => {
    session.inventory!.set(0, reg.index.get("core:stone")!, 5, 0, 0, 0);
    const s = ui.screen<InventoryScreen>("inventory");
    s.open = true;
    return { s, shut: () => s.shut(session) };
  },
  dock: (ui) => {
    const s = ui.screen<FieldDock>("dock");
    s.page = "emblem";
    return { s, shut: () => s.close() };
  },
  menu: (ui) => {
    const s = ui.screen<MenuScreen>("menu");
    ui.escaped();
    return { s, shut: () => s.close() };
  },
  "tame-wheel": (ui, session) => {
    // A raptor of the tribe's: the stand-in gives its place to the wheel, which opens on it.
    const r = new RemoteSample();
    [r.count, r.id[0], r.kind[0], r.team[0], r.level[0], r.name[0]] = [1, 9, reg.index.get("core:raptor")!, 7, 30, "Rex"];
    Object.assign(session, { sessionState: SESSION_ALIVE, tribe: { name: "", team: 7 } });
    ui.screen("tame-wheel").absorb!({ session, screens: ui.screens } as unknown as ScreenCtx);
    const s = ui.screen<TameWheel>("tame-wheel");
    s.begin(9, r);
    return { s, shut: () => s.close() };
  },
  naming: (ui, session) => {
    Object.assign(session, { sessionState: SESSION_ALIVE, tamed: [{ handle: 7, kind: reg.index.get("core:parasaur")!, level: 3, te: 80 }] });
    return { s: ui.screen<NamePrompt>("naming"), shut: () => ui.screen<NamePrompt>("naming").close() };
  },
  talk: (ui, session) => {
    Object.assign(session, { sessionState: SESSION_ALIVE, talk: { serial: 3, speaker: 9, name: "Rosa", line: "What'll it be?", options: [{ label: "Jerky", short: false }, { label: "Bye.", short: false }] } });
    return { s: ui.screen<TalkPanel>("talk"), shut: () => (session.talk = null) };
  },
  device: (ui, session) => {
    const panel = new BitWriter(256), w = new BitWriter(300);
    writePanel(panel, { device: 5, ref: 9, title: "Box", rows: [{ type: ROW_TEXT, text: "Ready" }, { type: ROW_BUTTON, action: 1, label: "Press", arg: 0, off: false }] });
    w.blob(panel.bytes());
    ownKinds.read(OWN_PANEL, session, new BitReader(w.bytes().slice()));
    const ctx = { session, screens: ui.screens } as unknown as ScreenCtx;
    // The stand-in gives its place to the panel, which reads what was sent at its own absorb.
    ui.screen("device").absorb!(ctx);
    const s = ui.screen<DevicePanel>("device");
    s.absorb(ctx);
    return { s, shut: () => s.shut() };
  },
  sky: (ui, session) => {
    const ctx = { session, screens: ui.screens } as unknown as ScreenCtx;
    openSky(session);
    // As the device's panel: the stand-in gives its place to the view, which opens at its own absorb.
    ui.screen("sky").absorb!(ctx);
    const s = ui.screen<SkyScreen>("sky");
    s.absorb(ctx);
    return { s, shut: () => closeSky(session) };
  },
  terminal: (ui, session) => {
    // Sat at a workstation with its box open: the stand-in gives its place to the terminal, which opens as the frame is built.
    const kind = reg.index.get("core:workstation")!;
    Object.assign(session, { sessionState: SESSION_ALIVE, ownEmote: EMOTE_NUMBER.get("desk_idle")!, open: { name: "Desk", inventory: new Inventory(60, 60), takeOnly: false, kind }, station: { kind, ref: 9, out: 0, lanes: [], jobs: [] }, pins: [] });
    ui.screen("terminal").absorb!({ session, registry: reg, screens: ui.screens } as unknown as ScreenCtx);
    return { s: ui.screen<TerminalScreen>("terminal"), shut: () => (session.open = null) };
  },
  choosing: (ui, session) => {
    Object.assign(session, { sessionState: SESSION_DEAD, choosing: CHOOSE_DIED, placesList: 0, respawnPoints: [{ kind: 0, name: "Beach", x: 10, z: 10, readyAt: 0 }, { kind: 1, name: "Bed", x: 40, z: 30, readyAt: 0 }] });
    return { s: ui.screen<ChoosingScreen>("choosing"), shut: () => (session.sessionState = SESSION_ALIVE) };
  },
};

/** Screens drawn only with the HUD while the body is played, which leave it the pointer. */
const PLAY_ONLY = new Set(["talk", "strip"]);

test("each open screen frees the pointer, draws inside its bands and owns what it drew", () => {
  for (const name of new Ui().screens.map((s) => s.name)) {
    expect(opens[name], `a way to open ${name} in this test`).toBeDefined();
    const { session } = fakeSession();
    const ui = new Ui();
    const { s } = opens[name]!(ui, session);
    const nodes = drawn(ui, s, session);
    if (!PLAY_ONLY.has(name)) expect(ui.wantsPointerLock, name).toBe(false);
    expect(nodes.length, name).toBeGreaterThan(0);
    for (const n of nodes) expect(inBands(s, n.key), `${name} drew key ${n.key}`).toBe(true);
    // A node on a page that scrolls may stand below the window, down to the page's foot.
    const f = ui.frame, foot = (n: UiNode) => [f.panelPage, f.sidePage, f.midPage].find((p) => p && f.nodes.indexOf(n) >= p.start && f.nodes.indexOf(n) < p.end)?.bottom ?? f.height;
    for (const n of nodes) expect(n.x >= 0 && n.y >= 0 && n.x + n.w <= f.width && n.y + n.h <= Math.max(foot(n), f.panelPage?.bottom ?? 0) + .01, `${name} ${n.key} on the canvas`).toBe(true);
  }
});

test("a press on a screen's node goes to that screen", () => {
  const ui = new Ui(), { session, sent } = fakeSession();
  const travel = openTravel(ui);
  drawn(ui, travel, session);
  ui.pointer(0, KEY_TRAVEL_BUTTON, 0, 0, 0, session);
  expect(sent.length).toBe(1);
  expect(travel.note).toBe("leaving for B");
});

test("a press that comes after its screen closed, before the next frame, does nothing", () => {
  for (const name of new Ui().screens.map((s) => s.name)) {
    const ui = new Ui(), { session, sent } = fakeSession();
    const { s, shut } = opens[name]!(ui, session);
    const all = drawn(ui, s, session).filter((n) => n.interactive);
    expect(all.length, name).toBeGreaterThan(0);
    // What a screen draws with the HUD works while it is shut, as the hotbar's slots do.
    const keys = all.filter((n) => !n.inPlay).map((n) => n.key);
    shut();
    for (const key of keys) ui.pointer(0, key, 0, 0, 0, session);
    expect([s.isOpen(), sent], name).toEqual([false, []]);
  }
  // The travel list closed by Escape, as a player would.
  const ui = new Ui(), { session, sent } = fakeSession();
  const travel = openTravel(ui);
  drawn(ui, travel, session);
  ui.key("Escape", true, false, session);
  ui.pointer(0, KEY_TRAVEL_BUTTON, 0, 0, 0, session);
  expect([travel.open, sent]).toEqual([false, []]);
});

test("a screen's hotkey opens it and shuts the rest of its group, and Escape shuts it", () => {
  const ui = new Ui(), { session } = fakeSession();
  const travel = openTravel(ui), sheet = ui.screen<CharacterScreen>("character");
  const heard: string[] = [];
  ui.hear = (cue) => heard.push(cue);
  ui.key("KeyP", true, false, session);
  expect([travel.open, sheet.open]).toEqual([false, true]);
  ui.key("KeyM", true, false, session);
  expect([sheet.open, ui.opened("map")]).toEqual([false, true]);
  ui.key("KeyP", true, false, session);
  expect([sheet.open, ui.opened("map")]).toEqual([true, false]);
  ui.key("KeyP", true, false, session);
  expect(sheet.open).toBe(false);
  openTravel(ui);
  drawn(ui, travel, session);
  ui.key("Escape", true, false, session);
  expect([travel.open, ui.screen<MenuScreen>("menu").menu]).toEqual([false, false]);
  // From one page of the rail to another is a tab; the corner chart is not a page.
  expect(heard).toEqual(["screen/character/open", "tab", "screen/character/open", "screen/character/close", "screen/travel/close"]);
});

test("a screen of no group opens by its hotkey only from play, and the bag opens over it", () => {
  const ui = new Ui(), { session } = fakeSession();
  const emotes = ui.screen<EmoteMenu>("emotes");
  ui.key("KeyZ", true, false, session);
  expect(emotes.open).toBe(true);
  drawn(ui, emotes, session);
  ui.key("KeyI", true, false, session);
  expect([emotes.open, ui.screen<InventoryScreen>("inventory").open]).toEqual([false, true]);
  // Z does nothing for the emotes while the inventory has the pointer.
  ui.key("KeyZ", true, false, session);
  expect(emotes.open).toBe(false);
});

test("the server's answer reaches the screen that asked", () => {
  const ui = new Ui(), { session } = fakeSession();
  const emotes = ui.screen<EmoteMenu>("emotes");
  (session as unknown as { emote: () => number }).emote = () => 42;
  emotes.open = true;
  drawn(ui, emotes, session);
  ui.pointer(0, KEY_EMOTE_BUTTON, 0, 0, 0, session);
  expect(emotes.open).toBe(false);
  ui.results(42, RESULT_DENIED);
  expect(emotes.notice).toBe("Not now: stand still, hands free");
});

test("the map takes a finger's drag through the list, with no click", () => {
  const ui = new Ui(), { session } = fakeSession();
  const map = ui.screen<MapScreen>("map");
  const heard: string[] = [];
  ui.hear = (cue) => heard.push(cue);
  ui.key("KeyM", true, false, session);
  heard.length = 0;
  const hud = new HudModel();
  hud.chart = new Chart(hf, palette);
  // Twice: the first build looks at the reader, as a freshly opened map does.
  ui.build(16 / 9, hud, session);
  ui.build(16 / 9, hud, session);
  const picture = ui.frame.find(KEY_MAP_IMAGE)!;
  expect(picture.owner).toBe(ui.screens.indexOf(map));
  const [cx, cy] = [picture.x + picture.w / 2, picture.y + picture.h / 2];
  ui.pointer(0, KEY_MAP_TOOLS, cx, cy, 0, session);
  ui.build(16 / 9, hud, session);
  const before = hud.chart.fullU;
  ui.pointer(0, KEY_MAP_IMAGE, cx, cy, 0, session, 1);
  ui.pointer(2, KEY_MAP_IMAGE, cx + 60, cy, 0, session, 1);
  ui.pointer(1, KEY_MAP_IMAGE, cx + 60, cy, 0, session, 1);
  expect(hud.chart.fullU).toBeLessThan(before);
  expect(heard).toEqual([]);
});

test("the map's key opens it while its code comes, Escape shuts it, and it stays shut once the code is in", async () => {
  const code = playScreens.code!, { session } = fakeSession(), hud = new HudModel();
  hud.chart = new Chart(hf, palette);
  try {
    playScreens.code = null;
    const ui = new Ui(), map = ui.screen<MapScreen>("map");
    ui.key("KeyM", true, false, session);
    ui.build(16 / 9, hud, session);
    expect([map.isOpen(), ui.frame.find(KEY_MAP_IMAGE)?.text, map instanceof code.MapScreen]).toEqual([true, "Opening the map…", false]);
    ui.key("KeyM", false, false, session);
    ui.key("Escape", true, false, session);
    await Bun.sleep(0);
    ui.build(16 / 9, hud, session);
    expect([map.isOpen(), map instanceof code.MapScreen]).toEqual([false, true]);
    ui.key("KeyM", true, false, session);
    ui.build(16 / 9, hud, session);
    expect(ui.frame.find(KEY_MAP_IMAGE)?.text).toBe("");
  } finally {
    playScreens.code = code;
  }
});

test("the air radio has no button or key until the vehicles' code comes, then both", () => {
  const code = DASH_CODE.code!, { session, sent } = fakeSession(), hud = new HudModel();
  Object.assign(session, { sessionState: SESSION_ALIVE, tickClock: 10, airSupport: { ...emptyAirSupport(), pod: 1, pods: [{ id: 1, ent: 0, hitched: false, open: 1, slots: 3, selected: 0, x: 0, y: 0, z: 0, yaw: 0 }] } });
  for (let i = 0; i < HOTBAR_SLOTS; i++) hud.hotbar.push({ label: "", tint: -1, number: "" });
  const texts = (ui: Ui): string[] => ui.frame.nodes.slice(0, ui.frame.count).map((n) => n.text);
  try {
    DASH_CODE.code = null;
    const ui = new Ui(), air = ui.screen<AirRadio>("air");
    ui.build(16 / 9, hud, session);
    // A rack is in reach, so the radio is there: its J is not taken yet and nothing of it is drawn.
    expect([air.available(session), air instanceof code.AirRadio, ui.frame.find(AIR_RADIO_KEY), ui.key("KeyJ", true, false, session), air.open]).toEqual([true, false, null, false, false]);
    DASH_CODE.code = code;
    ui.build(16 / 9, hud, session);
    expect([air instanceof code.AirRadio, ui.frame.find(AIR_RADIO_KEY)?.text]).toEqual([true, "J   Air support"]);
    // The late class defines no field, so the radio made before it holds all that one made after does.
    expect(Object.keys(air)).toEqual(Object.keys(new code.AirRadio()));
    expect([ui.key("KeyJ", true, false, session), air.open]).toEqual([true, true]);
    ui.build(16 / 9, hud, session);
    expect(texts(ui)).toEqual(expect.arrayContaining(["Air support", "Drone rack connected", "Launch bay 1"]));
    // Its orders go out, and a refusal is said, by the state the first frame's radio was made with.
    ui.pointer(0, ui.frame.nodes.slice(0, ui.frame.count).find((n) => n.text === "Launch bay 1")!.key, 0, 0, 0, session);
    expect([sent, air.open]).toEqual([[-2], false]);
    ui.results(1, RESULT_DENIED);
    ui.build(16 / 9, hud, session);
    expect([air.open, texts(ui).includes("The equipment cannot take that order now.")]).toEqual([true, true]);
  } finally {
    DASH_CODE.code = code;
  }
});

test("the free wheel goes to the first open screen that takes it, and a right press reaches a screen with its button", () => {
  const ui = new Ui(), { session } = fakeSession();
  const map = ui.screen<MapScreen>("map");
  const hud = new HudModel();
  hud.chart = new Chart(hf, palette);
  // No screen open, and no debug bar: nothing takes it, so the page may scroll.
  expect(ui.wheel(-100, 0)).toBe(false);
  ui.key("KeyM", true, false, session);
  ui.build(16 / 9, hud, session);
  // The corner chart as it opens leaves the wheel; the whole map takes it.
  expect(ui.wheel(-100, 0)).toBe(false);
  map.mode = "atlas";
  ui.build(16 / 9, hud, session);
  expect(ui.wheel(-100, 0)).toBe(true);
  expect(hud.chart.fullZoom).toBe(1);
  // Another open screen before it in the list that takes the wheel has it first.
  const before = ui.screens.find((s) => ui.screens.indexOf(s) < ui.screens.indexOf(map) && s.layer === "over")!;
  const took: number[] = [];
  Object.assign(before, { isOpen: () => true, wheel: (dy: number, mode: number) => (took.push(dy, mode), true) });
  expect(ui.wheel(-3, 1)).toBe(true);
  expect([took, hud.chart.fullZoom]).toEqual([[-3, 1], 1]);
  Object.assign(before, { wheel: undefined });
  // A right press on the map's surface reaches the screen with its button.
  const pressed: number[] = [];
  const own = map.pointer.bind(map);
  map.pointer = (kind, key, x, y, button, c) => (pressed.push(kind, button), own(kind, key, x, y, button, c));
  ui.build(16 / 9, hud, session);
  const surface = ui.frame.find(KEY_MAP_SURFACE)!;
  ui.pointer(0, KEY_MAP_SURFACE, surface.x + 5, surface.y + 5, 2, session);
  ui.pointer(1, KEY_MAP_SURFACE, surface.x + 5, surface.y + 5, 2, session);
  expect(pressed).toEqual([0, 2, 1, 2]);
});

test("the radio's play button works while it is closed, J opens it, and Tab keeps to its own buttons", () => {
  const ui = new Ui(), { session } = fakeSession();
  const { s: air, shut } = opens.air!(ui, session);
  shut();
  // Closed, it draws its button with the HUD, and a press on that button opens it.
  drawn(ui, air, session);
  const radio = ui.frame.nodes.slice(0, ui.frame.count).find((n) => n.owner === ui.screens.indexOf(air) && n.interactive)!;
  expect(radio.inPlay).toBe(true);
  ui.pointer(0, radio.key, radio.x + 1, radio.y + 1, 0, session);
  expect(air.isOpen()).toBe(true);
  // Escape closes it, and J from play opens it again.
  ui.key("Escape", true, false, session);
  expect(air.isOpen()).toBe(false);
  ui.key("KeyJ", true, false, session);
  expect(air.isOpen()).toBe(true);
  // Tab walks the radio's buttons only, and the console stays shut.
  const nodes = drawn(ui, air, session);
  const own = new Set(nodes.filter((n) => n.interactive).map((n) => n.key));
  for (let i = 0; i < own.size + 2; i++) {
    ui.key("Tab", true, false, session);
    expect(own.has(ui.navigate(0))).toBe(true);
  }
  expect(ui.console.open).toBe(false);
});

test("every page of the menu draws inside the menu's bands", () => {
  const { session } = fakeSession();
  Object.assign(session, { creative: true, admin: true, clock: UNIT_CLOCK, dayOffset: 0 });
  const pages: [string, (m: MenuScreen) => void][] = [
    ["menu", () => {}],
    ...[0, 1, 2, 3, 4].map((tab): [string, (m: MenuScreen) => void] => [`settings ${tab}`, (m) => (m.options = true)]),
    ...[0, 1, 2].map((device): [string, (m: MenuScreen) => void] => [`controls ${device}`, (m) => ((m.help = true), (m.helpDevice = device))]),
    ["creative", (m) => (m.creative = true)],
  ];
  for (const [name, open] of pages) {
    const ui = new Ui();
    const menu = ui.screen<MenuScreen>("menu");
    ui.escaped();
    open(menu);
    if (name.startsWith("settings")) ui.settings.tab = Number(name.slice(9));
    const nodes = drawn(ui, menu, session);
    expect(nodes.length, name).toBeGreaterThan(0);
    for (const n of nodes) expect(inBands(menu, n.key), `${name} drew key ${n.key}`).toBe(true);
  }
});

test("two parts both drawing their own key 1 show as two tabs, and each click reaches the part that drew it", () => {
  const ui = new Ui(), { session } = fakeSession();
  const sheet = ui.screen<CharacterScreen>("character");
  const pressed: string[] = [];
  /** A part as another file would write it: one button at its own key 1, which says its name. */
  const part = (name: string): ScreenPart => ({
    name,
    label: name,
    build(f, at, k) {
      const b = f.add(k.key(1), K_BUTTON, at.x, at.y, at.w, 30, S_BUTTON);
      b.text = `${name} button`;
      b.interactive = true;
    },
    pointer(kind, local) {
      if (kind === 0) pressed.push(`${name} ${local}`);
      return true;
    },
  });
  sheet.parts.push(part("Brands"), part("Tribe"));
  sheet.open = true;
  let nodes = drawn(ui, sheet, session);
  const tabs = nodes.filter((n) => n.text === "Brands" || n.text === "Tribe");
  expect(tabs.map((n) => n.text)).toEqual(["Brands", "Tribe"]);
  for (const name of ["Brands", "Tribe"]) {
    ui.pointer(0, tabs.find((n) => n.text === name)!.key, 0, 0, 0, session);
    nodes = drawn(ui, sheet, session);
    const button = nodes.find((n) => n.text === `${name} button`)!;
    for (const n of nodes) expect(inBands(sheet, n.key), `key ${n.key}`).toBe(true);
    ui.pointer(0, button.key, 0, 0, 0, session);
  }
  expect(pressed).toEqual(["Brands 1", "Tribe 1"]);
});

test("a part's old button pressed after its tab was left, before the next frame, does nothing; its fields and sliders reach it", () => {
  const ui = new Ui(), { session } = fakeSession();
  const sheet = ui.screen<CharacterScreen>("character");
  const heard: string[] = [];
  /** A part with a button at its key 1, a slider at its key 2 and a field at its key 3, each telling what reached it. */
  const part = (name: string): ScreenPart => ({
    name,
    label: name,
    build(f, at, k) {
      const b = f.add(k.key(1), K_BUTTON, at.x, at.y, 80, 30, S_BUTTON);
      b.text = `${name} button`;
      b.interactive = true;
      f.add(k.key(2), K_SLIDER, at.x, at.y + 40, 120, 30, S_BUTTON).interactive = true;
      f.add(k.key(3), K_INPUT, at.x, at.y + 80, 120, 30, S_BUTTON).interactive = true;
    },
    pointer(kind, local) {
      if (kind === 0) heard.push(`${name} pressed ${local}`);
      return true;
    },
    value(local, value) {
      heard.push(`${name} slid ${local} to ${value}`);
      return true;
    },
    text(local, value) {
      heard.push(`${name} typed ${local}: ${value}`);
      return true;
    },
  });
  sheet.parts.push(part("A"), part("B"));
  sheet.open = true;
  let nodes = drawn(ui, sheet, session);
  const tab = (name: string) => nodes.find((n) => n.text === name)!.key;
  ui.pointer(0, tab("A"), 0, 0, 0, session);
  nodes = drawn(ui, sheet, session);
  const button = nodes.find((n) => n.text === "A button")!.key;
  const slide = nodes.find((n) => n.kind === K_SLIDER)!.key, field = nodes.find((n) => n.kind === K_INPUT)!.key;
  ui.pointer(0, button, 0, 0, 0, session);
  ui.input(slide, ".5");
  ui.input(field, "Rex");
  // To B, and A's controls pressed and edited before the frame shows B.
  ui.pointer(0, tab("B"), 0, 0, 0, session);
  ui.pointer(0, button, 0, 0, 0, session);
  ui.input(slide, ".9");
  ui.input(field, "late");
  expect(heard).toEqual(["A pressed 1", "A slid 2 to 0.5", "A typed 3: Rex"]);
});

test("the settings page's Input tab is a part: its slider moves by pointer, value and arrows, and an edit after leaving it is dropped", () => {
  const ui = new Ui(), hud = new HudModel(), menu = ui.screen<MenuScreen>("menu");
  menu.menu = menu.options = true;
  ui.settings.tab = SETTING_GROUPS.findIndex((t) => t.part === INPUT_SETTINGS);
  ui.build(16 / 9, hud, null);
  const slider = ui.frame.nodes.slice(0, ui.frame.count).find((n) => n.kind === K_SLIDER && n.label === "Mouse sensitivity")!;
  expect(slider.key).toBeGreaterThanOrEqual(KEY_SETTINGS_PARTS);
  ui.pointer(0, slider.key, slider.x + slider.w / 2, slider.y, 0, null);
  ui.input(slider.key, ".5");
  expect(ui.settings.sensitivity).toBe(1.6);
  ui.key("ArrowRight", true, false, null);
  expect(ui.settings.sensitivity).toBe(1.7);
  // Mid-edit, the Display tab is chosen; what comes for the Input tab's slider before the frame is drawn again is dropped.
  ui.pointer(0, KEY_SETTINGS_TAB, 0, 0, 0, null);
  ui.input(slider.key, ".9");
  ui.key("ArrowRight", true, false, null);
  expect([ui.settings.tab, ui.settings.sensitivity]).toEqual([0, 1.7]);
});

test("the Input tab shows raw mouse as a switch, and a press turns it on", () => {
  const ui = new Ui(), hud = new HudModel(), menu = ui.screen<MenuScreen>("menu");
  menu.menu = menu.options = true;
  ui.settings.tab = SETTING_GROUPS.findIndex((t) => t.part === INPUT_SETTINGS);
  ui.build(16 / 9, hud, null);
  const button = ui.frame.nodes.slice(0, ui.frame.count).find((n) => n.label === "Change Raw mouse: off")!;
  ui.pointer(0, button.key, button.x, button.y, 0, null);
  expect(ui.settings.rawMouse).toBe(true);
});

test("a field on a settings tab of another file types: the menu lets its keys through and the edit reaches the part", () => {
  const ui = new Ui(), hud = new HudModel(), menu = ui.screen<MenuScreen>("menu");
  const heard: string[] = [];
  const part: ScreenPart = {
    name: "names",
    label: "Names",
    build(f, at, k) {
      f.add(k.key(1), K_INPUT, at.x, at.y, 200, 30, S_BUTTON).interactive = true;
    },
    text(local, value) {
      heard.push(`${local}: ${value}`);
      return true;
    },
  };
  const groups = SETTING_GROUPS as SettingsTab[];
  groups.push({ name: "Names", rows: [], part });
  try {
    menu.menu = menu.options = true;
    ui.settings.tab = groups.length - 1;
    ui.build(16 / 9, hud, null);
    const field = ui.frame.nodes.slice(0, ui.frame.count).find((n) => n.kind === K_INPUT)!;
    ui.pointer(0, field.key, field.x, field.y, 0, null);
    ui.build(16 / 9, hud, null);
    expect(["KeyR", "Space", "ArrowLeft", "Backspace"].map((code) => ui.key(code, true, false, null))).toEqual([false, false, false, false]);
    ui.input(field.key, "r");
    expect(heard).toEqual(["1: r"]);
    // Escape still leaves the page.
    expect(ui.key("Escape", true, false, null)).toBe(true);
    expect(menu.options).toBe(false);
  } finally {
    groups.pop();
  }
});

test("every screen a key opens among the bag's has its open and close sounds", () => {
  // Screens a session adds as it starts (the tribe's) and the rest.
  const keyed = [...new Ui().screens, ...SESSION_SCREENS.map((make) => make())].filter((s) => s.hotkey && s.group === "bag");
  expect(keyed.map((s) => s.name)).toContain("tribe");
  // The bag's screens play screen/<sound or name>/open as they open; a cue that is not listed throws there.
  for (const s of keyed) for (const end of ["open", "close"]) expect(() => cueKey(`screen/${s.sound ?? s.name}/${end}`)).not.toThrow();
});

/** The tab rail as the last build drew it: its tabs' names, and the one lit. */
function railShown(ui: Ui): { tabs: string[]; lit: string } {
  const tabs: string[] = [];
  let lit = "";
  for (let n = ui.frame.find(KEY_RAIL_TAB); n; n = ui.frame.find(KEY_RAIL_TAB + tabs.length)) {
    tabs.push(n.label);
    if (n.panelClass?.includes("instrument-chosen")) lit = n.label;
  }
  return { tabs, lit };
}

test("the corner chart frees the mouse while the atlas also stops play", () => {
  const ui = new Ui(), { session } = fakeSession();
  const state = () => [ui.playingField, ui.wantsPointerLock];
  expect(state()).toEqual([true, true]);
  ui.key("KeyM", true, false, session);
  expect(state()).toEqual([true, false]);
  const map = ui.screen<MapScreen>("map");
  map.selectTab(1);
  expect(state()).toEqual([false, false]);
  map.close();
  expect(state()).toEqual([true, true]);
  ui.key("Enter", true, false, session);
  expect([ui.typing, ...state()]).toEqual([true, false, false]);
});

test("the tab rail lists the bag's seven ways in, in rank order, and lights the screen shown", () => {
  const ui = new Ui(), { session } = fakeSession();
  ui.key("KeyI", true, false, session);
  drawn(ui, ui.screen("inventory"), session);
  expect(railShown(ui)).toEqual({ tabs: ["Inventory", "Craft", "Survivor", "Engrams", "Tribe", "Map", "Settings"], lit: "Inventory" });
  // From a tab, M is the whole map's tab. From play it is the corner chart, which keeps the world in play and has no rail.
  ui.key("KeyM", true, false, session);
  drawn(ui, ui.screen("map"), session);
  expect([railShown(ui).lit, ui.screen<MapScreen>("map").mode]).toEqual(["Map", "atlas"]);
  ui.key("KeyM", true, false, session);
  ui.key("KeyM", true, false, session);
  drawn(ui, ui.screen("map"), session);
  expect([railShown(ui).tabs, ui.screen<MapScreen>("map").mode]).toEqual([[], "peek"]);
  // Nor has the menu, but for its settings page.
  ui.escaped();
  drawn(ui, ui.screen("menu"), session);
  expect(railShown(ui).tabs).toEqual([]);
});

test("I then ] six times visits all seven tabs and wraps, [ steps back, and Escape shuts the screen", () => {
  const ui = new Ui(), { session } = fakeSession();
  const heard: string[] = [];
  ui.hear = (cue) => heard.push(cue);
  const tap = (code: string) => { ui.key(code, true, false, session); ui.key(code, false, false, session); drawn(ui, ui.screen("inventory"), session); };
  const lit: string[] = [];
  tap("KeyI");
  for (let i = 0; i < 7; i++) {
    lit.push(railShown(ui).lit);
    tap("BracketRight");
  }
  lit.push(railShown(ui).lit);
  expect(lit).toEqual(["Inventory", "Craft", "Survivor", "Engrams", "Tribe", "Map", "Settings", "Inventory"]);
  expect(heard).toEqual(["screen/inventory/open", ...Array<string>(7).fill("tab")]);
  tap("BracketLeft");
  tap("BracketLeft");
  expect([railShown(ui).lit, ui.screen<MapScreen>("map").mode]).toEqual(["Map", "atlas"]);
  // A click switches, and each screen lays out under the rail's band.
  for (const name of ["Craft", "Tribe", "Map", "Settings"]) {
    ui.pointer(0, KEY_RAIL_TAB + railShown(ui).tabs.indexOf(name), 0, 0, 0, session);
    const at = ui.screens.findIndex((s) => s.isOpen());
    drawn(ui, ui.screens[at]!, session);
    const own = ui.frame.nodes.slice(0, ui.frame.count).filter((n) => n.owner === at);
    expect(railShown(ui).lit).toBe(name);
    expect(Math.min(...own.map((n) => n.y)), name).toBeGreaterThanOrEqual(RAIL_BAND);
  }
  // Escape goes back from the settings page to the menu, as it did, and the menu has no rail.
  tap("Escape");
  expect([ui.screen<MenuScreen>("menu").isOpen(), railShown(ui).tabs]).toEqual([true, []]);
  tap("BracketLeft");
  expect(ui.screen<MenuScreen>("menu").options).toBe(false);
  // From any other tab Escape shuts it.
  tap("Escape");
  tap("KeyP");
  tap("Escape");
  expect([ui.opened("character"), railShown(ui).tabs]).toEqual([false, []]);
});
test("a press on the lit tab does nothing, and the close button shuts the screen", () => {
  const ui = new Ui(), { session } = fakeSession();
  ui.key("KeyP", true, false, session);
  drawn(ui, ui.screen("character"), session);
  ui.pointer(0, KEY_RAIL_TAB + 2, 0, 0, 0, session);
  expect(ui.opened("character")).toBe(true);
  ui.pointer(0, KEY_RAIL_CLOSE, 0, 0, 0, session);
  expect(ui.opened("character")).toBe(false);
});
