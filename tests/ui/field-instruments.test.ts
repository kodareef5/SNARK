import type { ClientSession } from "../../client/core/session.ts";
import { buildPins, PinChoice } from "../../client/core/ui/pins-panel.ts";
import { expect, test } from "bun:test";
import { App } from "../../client/core/app.ts";
import { HudModel } from "../../client/core/hud.ts";
import { tintChartRelief } from "../../client/core/chart-streets.ts";
import { ReliefTiles } from "../../client/core/tactical.ts";
import { UiFrame, canvasHeight } from "../../client/core/ui/nodes.ts";
import { KEY_COMPASS } from "../../client/core/ui/compass.ts";
import { KEY_FIELD_TELEMETRY } from "../../client/core/hud/readout.ts";
import { touchPlan } from "../../client/core/ui/touch.ts";
import { KEY_STATUS_CLOSE, KEY_STATUS_STRIP } from "../../client/core/ui/touch-vitals.ts";
import { direct } from "../kit/screen.ts";
import { buildHud, KEY_VITAL } from "../../client/core/ui/hud.ts";
import { buildProvingHeightfield } from "../../shared/world/proving.ts";
import { StreetSectors, heldSide } from "../../shared/world/streets.ts";
import { ChatState } from "../../client/core/ui/chat.ts";
import { KEY_MINIMAP } from "../../client/core/ui/hud.ts";
import { KEY_MAP_CLOSE, KEY_MAP_IMAGE, KEY_MAP_MARK_TOOL, KEY_MAP_SAVE, KEY_MAP_SURFACE, KEY_MAP_TOOLS } from "../../client/core/ui/screens.ts";
import { mapU } from "../../shared/world/coords.ts";
import { TEXT_GLOBAL, TEXT_LOCAL } from "../../shared/net/protocol.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { corePackBytes } from "../fixtures/pack.ts";
import { Harness } from "../fixtures/net.ts";

test("A corner chart owns its gestures and sends a pin only once it is confirmed", () => {
  const game = new Harness({}, 1, 60, { dev: true });
  const app = new App(game.join("Chart", {}, { manual: true }), game.reg, parsePack(corePackBytes()));
  const step = (ms = 64) => game.run(ms, now => app.frame(now, 1440, 810));
  step(600);
  const frame = app.ui.frame;
  const click = (key: number) => {
    const box = frame.find(key)!;
    expect(box.interactive).toBe(true);
    app.pointer(0, key, box.x + box.w / 2, box.y + box.h / 2, 0, 1);
    app.pointer(1, key, box.x + box.w / 2, box.y + box.h / 2, 0, 1);
    step();
  };
  const compact = frame.find(KEY_MINIMAP)!;
  const right = compact.x + compact.w, initialWidth = compact.w;
  click(KEY_MAP_TOOLS);
  const chart = frame.find(KEY_MAP_IMAGE)!;
  expect(chart.x + chart.w).toBe(right);
  expect(chart.w).toBeGreaterThan(initialWidth);
  expect(app.ui.wantsPointerLock).toBe(false);
  expect(app.ui.captureKeyboard).toBe(false);
  const start = app.session.own.z;
  app.key("KeyW", true);
  step(420);
  app.key("KeyW", false);
  expect(app.session.own.z).toBeGreaterThan(start);
  click(KEY_MAP_SURFACE);
  step(200);
  expect(app.session.pins).toEqual([]);
  click(KEY_MAP_TOOLS);
  click(KEY_MAP_MARK_TOOL);
  expect(frame.find(KEY_MAP_SAVE)?.interactive).toBe(false);
  const hit = frame.find(KEY_MAP_SURFACE)!;
  const x = hit.x + hit.w / 2, y = hit.y + hit.h / 2;
  app.pointer(0, KEY_MAP_SURFACE, x, y, 0, 11);
  app.pointer(3, KEY_MAP_SURFACE, x, y, 0, 11);
  app.pointer(1, KEY_MAP_SURFACE, x, y, 0, 11);
  step();
  expect(frame.find(KEY_MAP_SAVE)?.interactive).toBe(false);
  click(KEY_MAP_SURFACE);
  step(200);
  expect(app.session.pins).toEqual([]);
  click(KEY_MAP_SAVE);
  step(300);
  expect(app.session.pins.length).toBe(1);
  expect(mapU(app.session.world!.hf, app.session.pins[0]!.x)).toBeCloseTo(.5, 1);
  click(KEY_MAP_CLOSE);
  expect(frame.find(KEY_MAP_SURFACE)).toBeNull();
  expect(app.ui.wantsPointerLock).toBe(true);
  app.key("KeyM", true);
  step();
  expect(app.hud.markers.some((k) => k.kind === "pin")).toBe(true);
});

test("Radio recalls each channel’s own messages and keeps its unfinished draft", () => {
  const radio = new ChatState();
  radio.begin(TEXT_GLOBAL, null);
  radio.edit("Meet at the bridge");
  radio.cycle(null);
  expect(radio.channel).toBe(TEXT_LOCAL);
  expect(radio.input).toBe("");
  radio.edit("Incoming");
  radio.submit(null);
  radio.begin(TEXT_GLOBAL, null);
  expect(radio.input).toBe("Meet at the bridge");
  radio.close();
  radio.begin(TEXT_LOCAL, null);
  radio.edit("East");
  radio.recall(-1);
  expect(radio.input).toBe("Incoming");
  radio.recall(1);
  expect(radio.input).toBe("East");
  radio.close();
  radio.begin(TEXT_GLOBAL, null);
  expect(radio.input).toBe("Meet at the bridge");
});

test("The field chart distinguishes open water from light and shaded land", () => {
  const relief = Uint32Array.of(0xff975b2a, 0xff356247, 0xff88bd96);
  tintChartRelief(relief);
  const [water, shade, light] = relief;
  expect((water! >>> 16 & 255) - (water! & 255)).toBeGreaterThan(50);
  expect((shade! >>> 16 & 255) - (shade! & 255)).toBeLessThan(50);
  expect(light! & 255).toBeGreaterThan(shade! & 255);
});

test("Map tiles repaint a street when its sector arrives or leaves", () => {
  const hf = buildProvingHeightfield();
  const tiles = new ReliefTiles(hf, new Uint8Array(256 * 4));
  tiles.tile(0, 0, 0);
  tiles.step();
  const tile = tiles.tile(0, 0, 0)!;
  const side = heldSide(4, 1.5, 2, 0);
  const north = hf.sizeZ * .5, middle = tile.size * (tile.size / 2) + tile.size / 2;
  const initial = tile.rgba[middle]!;
  hf.streets = new StreetSectors();
  hf.streets.put(0, { x0: 0, z0: 0, corners: [], stretches: [{
    type: 1, flags: 0, seed: 53, sides: [side, side],
    xz: Float64Array.of(hf.sizeX * .25, north, hf.sizeX * .75, north),
  }] }, 0, 0, 16, 16);
  tiles.step();
  expect(tile.rgba[middle]).not.toBe(initial);
  const drawn = tiles.version;
  tiles.step();
  expect(tiles.version).toBe(drawn);
  hf.streets.drop(0);
  tiles.step();
  expect(tile.rgba[middle]).toBe(initial);
});

test("Reserves distinguish low, depleted and recovering values at a glance", () => {
  const hud = new HudModel(), frame = new UiFrame();
  hud.vitals[0]!.fraction = .14;
  hud.vitals[3]!.fraction = 0;
  hud.vitals[2]!.fraction = .4;
  hud.vitals[2]!.recoveringUntil = 16;
  hud.vitalTick = 1;
  const draw = () => { frame.begin(16 / 9); buildHud(frame, hud); };
  draw();
  const states = () => frame.nodes.slice(0, frame.count).map(n => n.text);
  expect(states()).toContain("!");
  expect(states()).toContain("×");
  expect(states()).toContain("↗");
  expect(frame.find(KEY_VITAL + 1)?.label).toBe("Health 14%");
  hud.vitalTick = 17;
  draw();
  expect(states()).not.toContain("↗");
});

test("Touch keeps the compass centered and the radio tools below the vitals", () => {
  const hud = new HudModel();
  for (const [width, height, mapSize] of [[390, 844, 45], [844, 390, 48]] as const) {
    const f = new UiFrame(), units = canvasHeight(width, height);
    f.begin(width / height, units);
    f.unit = height / units;
    const plan = touchPlan(f, true);
    buildHud(f, hud, undefined, true, false, plan);
    const map = f.find(KEY_MINIMAP)!, compass = f.find(KEY_COMPASS + 98)!;
    const vital = f.find(KEY_VITAL + 1)!, diagnostics = f.find(KEY_FIELD_TELEMETRY)!;
    expect(map.w * f.unit).toBeCloseTo(mapSize);
    expect((compass.x + compass.w / 2) * f.unit).toBeCloseTo(width / 2, 0);
    expect((compass.y + compass.h - f.top) * f.unit).toBeLessThanOrEqual(18);
    expect(vital.y + vital.h).toBeLessThanOrEqual(diagnostics.y);
    expect(diagnostics.x).toBe(plan.toolsX + plan.toolSize);
    expect(diagnostics.w * f.unit).toBeCloseTo(44);
    expect(diagnostics.h * f.unit).toBeCloseTo(44);
    expect(Math.abs((plan.toolsY + plan.toolSize) - plan.under)).toBeLessThan(.01);
  }
});

test("A phone's instruments leave the notch and the corner chart clear", () => {
  const hud = new HudModel(), f = new UiFrame();
  f.begin(844 / 390, canvasHeight(844, 390));
  f.unit = 390 / f.height;
  f.left = 54 / f.unit;
  f.right = f.left;
  f.top = 18 / f.unit;
  hud.vitals[4]!.fraction = .5;
  hud.vitals[5]!.fraction = .5;
  const plan = touchPlan(f, false, true);
  buildHud(f, hud, undefined, true, false, plan);
  expect(f.find(KEY_VITAL + 1)!.x).toBeGreaterThanOrEqual(f.left);
  expect(f.find(KEY_MINIMAP)!.y).toBeGreaterThanOrEqual(f.top);
  expect(plan.mapX + plan.map).toBeLessThanOrEqual(f.width - f.right);
  const caret = f.find(KEY_COMPASS + 98)!;
  expect(caret.x).toBeGreaterThan(f.find(KEY_VITAL + 11)!.x);
  expect(caret.x + caret.w).toBeLessThan(plan.mapX);
});

test("One touch opens live vitals and level progress and one closes the sheet", () => {
  const d = direct(390, 844, [0, 0, 0, 0], { finger: true });
  d.hud.vitals[0]!.fraction = .15;
  d.hud.buffs.push({label: "Cold", tint: 0xaccfea, seconds: 12});
  Object.assign(d.hud.levelBar, { shown: true, level: 3, xp: 1525, points: 1 });
  const f = d.build();
  const tap = (key: number) => {
    const hit = f.find(key)!;
    expect(hit.interactive).toBe(true);
    d.ui.pointer(0, key, hit.x + hit.w / 2, hit.y + hit.h / 2, 0, d.session, 7);
    d.build();
  };
  expect(f.find(KEY_VITAL + 1)!.interactive).toBe(false);
  tap(KEY_STATUS_STRIP);
  const words = () => f.nodes.slice(0, f.count).map(n => n.text);
  expect(words()).toContain("Health");
  expect(words()).toContain("15%");
  expect(words()).toContain("Cold · 12s");
  expect(f.panelPage?.nonmodal).toBe(true);
  expect(words()).toContain("Low");
  expect(words()).toContain("Level 3 · 1,525 XP · 1 point to spend");
  d.hud.vitals[0]!.fraction = .64;
  d.build();
  expect(words()).toContain("64%");
  tap(KEY_STATUS_CLOSE);
  expect(f.find(KEY_STATUS_CLOSE)).toBeNull();
  tap(KEY_STATUS_STRIP);
  expect(d.ui.fieldPress(9)).toBe(true);
  d.build();
  expect(f.find(KEY_STATUS_CLOSE)).toBeNull();
  tap(KEY_STATUS_STRIP);
  d.ui.inputDevice = 0;
  d.build();
  expect(f.find(KEY_STATUS_CLOSE)).toBeNull();
  expect(f.find(KEY_STATUS_STRIP)?.label).toBe("Inspect vitals");
});


test("The pin register keeps every saved destination in one scrollable card", () => {
  const frame = new UiFrame(), choice = new PinChoice();
  frame.begin(16 / 9);
  const pins = Array.from({length: 30}, (_, i) => ({ id: i + 1, kind: 0, mine: true, shared: true, author: "Reef", label: "Pier " + i, at: 10 }));
  const session = { pins, serverTick: 12, tribe: {rank: 0} } as unknown as ClientSession;
  const height = buildPins(frame, session, choice, 10, 15, 350, "");
  expect(height).toBeGreaterThan(frame.height);
  expect(choice.rows).toEqual(pins.map(p => p.id).reverse());
  const words = frame.nodes.slice(0, frame.count).map(n => n.text);
  expect(words.some(line => line.includes("Pier 29"))).toBe(true);
  expect(words.some(line => line.includes("Pier 0"))).toBe(true);
});
