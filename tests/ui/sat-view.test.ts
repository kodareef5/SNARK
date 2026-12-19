// The view from the sky (client/core/sky-view.ts, ui/sky-screen.ts, ui/sky-marks.ts): the camera straight down, the wheel
// and the drag, picking the ground, pins placed, dragged and refused, and the marks it draws held to their cap.

import { expect, test } from "bun:test";
import "../../client/core/sky-late.ts";
import { CMD_PIN, RESULT_NOT_YOURS } from "../../shared/net/protocol.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { SENTRY_INK } from "../../client/core/hud/marks.ts";
import { DOWN, satEye } from "../../client/core/render/sat-eye.ts";
import { SKY_LEAST, SKY_PAN, SkyView, pickSky, placeSky, skyMost, skyOf, surfaceAt } from "../../client/core/sky-view.ts";
import { uplinkOf } from "../../client/core/uplink.ts";
import { KEY_SKY_BUTTON, KEY_SKY_MENU, KEY_SKY_SURFACE, PICKED_INK, SKY_MARKS_MOST, SkyModel, buildSky, fillSky } from "../../client/core/ui/sky-marks.ts";
import { KEY_SKY_LABEL, KEY_SKY_TRACKER, type SkyScreen } from "../../client/core/ui/sky-screen.ts";
import { TRACKER_AT } from "../../client/core/ui/tracker.ts";
import { foundOf } from "../../client/core/found.ts";
import { id } from "../kit/kit.ts";
import { UiFrame } from "../../client/core/ui/nodes.ts";
import { mapHeightfield, parseMap, writeMap } from "../../shared/world/mapfile.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { flatMap } from "../fixtures/map.ts";
import { camp, screen, survivor, tap } from "../kit/kit.ts";
import { pinAt } from "../../client/core/pins.ts";
import type { Place } from "../kit/places.ts";

/** Rolling hills 2,048 m on a side, the survivor in the middle. */
const CHUNKS = 32, SIDE = (CHUNKS * CHUNK_SIZE) / TERRAIN_CELL + 1;
const hill = (x: number, z: number): number => 15 * Math.sin(x / 97) * Math.cos(z / 131) + 8 * Math.sin((x + z) / 53);
const HILLS = writeMap(flatMap(CHUNKS, { heights: Uint16Array.from({ length: SIDE * SIDE }, (_, k) => Math.round((hill((k % SIDE) * TERRAIN_CELL, Math.floor(k / SIDE) * TERRAIN_CELL) + 32) * 256)) }));
const MIDDLE = (CHUNKS * CHUNK_SIZE) / 2;
const hills: Place = { map: HILLS, at: () => ({ x: MIDDLE, z: MIDDLE }) };

/** A survivor on the hills in the Meridian set with signal, her visor up and on SAT, so the view is open over her: Ada,
 * who founded the tribe, or with `member` Bea, who joined it. */
function opened(member = false) {
  const made = camp({ screen: !member, place: hills, tribe: "Reds" }), h = made.h;
  const ada = member ? survivor(h, "bea", { screen: true, tribe: "Reds" }) : made.ada, founder = made.ada;
  const view = screen(h, ada), app = view.app;
  app.ui.settings.thirdPerson = false;
  h.say(ada, "armor meridian");
  h.run(300);
  // No dish here: the server never tells this session of its signal, so the signal given stays.
  uplinkOf(ada).signal = true;
  app.visor.held = true;
  h.run(500);
  const fovBefore = app.cam.fovY, pitchBefore = app.cam.pitch;
  expect(app.scene!.eye).toBe(false);
  app.visor.row = 3;
  h.run(500);
  const v = skyOf(ada), sky = app.ui.screen<SkyScreen>("sky");
  expect(v.open).toBe(true);
  const W = (): number => app.ui.frame.width, H = (): number => app.ui.frame.height;
  /** Down, along and up again on the picture, in shares of it. */
  const drag = (u0: number, v0: number, u1: number, v1: number, button = 0): void => {
    app.ui.pointer(0, KEY_SKY_SURFACE, u0 * W(), v0 * H(), button, ada);
    for (let k = 1; k <= 4; k++) app.ui.pointer(2, KEY_SKY_SURFACE, (u0 + ((u1 - u0) * k) / 4) * W(), (v0 + ((v1 - v0) * k) / 4) * H(), -1, ada);
    app.ui.pointer(1, KEY_SKY_SURFACE, u1 * W(), v1 * H(), button, ada);
    h.run(100);
  };
  const body = (): { x: number; z: number } => {
    const e = h.ent(ada);
    return { x: h.world.ents.x[e]!, z: h.world.ents.z[e]! };
  };
  return { h, ada, founder, view, app, v, sky, W, H, drag, body, fovBefore, pitchBefore };
}

test("the camera is placed by satEye while open, the scene's eye on, and closing restores it", () => {
  const { h, view, app, v, body, fovBefore, pitchBefore } = opened();
  const e = satEye(v.ground, app.cam.aspect);
  expect(app.scene!.eye).toBe(true);
  expect([app.cam.pitch, app.cam.yaw]).toEqual([DOWN, 0]);
  expect(app.cam.fovY).toBeCloseTo(e.fovY, 6);
  expect(app.cam.zoom).toBeCloseTo(e.zoom, 6);
  expect(app.cam.y).toBeCloseTo(surfaceAt(app.session.world!.hf, v.x, v.z) + e.height, 3);
  expect(Math.hypot(app.cam.x - body().x, app.cam.z - body().z)).toBeLessThan(1);
  // The wearer walks while it is open, and the view goes with her.
  const from = body();
  app.key("KeyW", true);
  h.run(1500);
  app.key("KeyW", false);
  h.run(500);
  expect(Math.hypot(body().x - from.x, body().z - from.z)).toBeGreaterThan(3);
  expect(Math.hypot(app.cam.x - body().x, app.cam.z - body().z)).toBeLessThan(1);
  // The visor let go, the view stands.
  app.visor.held = false;
  h.run(500);
  expect([v.open, app.scene!.eye]).toEqual([true, true]);
  app.visor.held = true;
  tap(h, view, "Escape");
  h.run(300);
  expect([v.open, app.scene!.eye, app.visor.id]).toEqual([false, false, "plain"]);
  expect(app.cam.fovY).toBeCloseTo(fovBefore, 4);
  expect(app.cam.pitch).toBeCloseTo(pitchBefore, 1);
});

test("the view closes when the signal goes, and the visor is plain again", () => {
  const { h, ada, app, v } = opened();
  uplinkOf(ada).signal = false;
  h.run(300);
  expect([v.open, v.why, app.scene!.eye, app.visor.id]).toEqual([false, "no signal", false, "plain"]);
  // SAT is not in the cycle without signal, so it cannot open again.
  app.visor.row = 3;
  h.run(300);
  expect([v.open, app.visor.id]).toEqual([false, "plain"]);
});

test("the wheel keeps the place under the pointer once the view is free, and F clamps", () => {
  const { h, app, v, drag, W, H } = opened();
  const hf = app.session.world!.hf;
  // Widened past the server's square, dragged off the wearer, the place under the pointer holds as the wheel turns.
  app.ui.wheel(1500);
  h.run(1500);
  expect(v.ground).toBeGreaterThan(800);
  drag(0.5, 0.5, 0.6, 0.45);
  expect(v.follow).toBe(false);
  app.ui.pointer(2, KEY_SKY_SURFACE, 0.3 * W(), 0.7 * H(), -1, app.session);
  const at = [0, 0, 0], seen = [0, 0, 0];
  pickSky(app.cam, hf, 0.3, 0.7, at);
  for (const dy of [-300, -200, 500]) {
    expect(app.ui.wheel(dy)).toBe(true);
    h.run(1500);
    app.cam.project(at[0]!, at[1]!, at[2]!, seen);
    expect(Math.abs(seen[0]! - 0.3)).toBeLessThan(0.003);
    expect(Math.abs(seen[1]! - 0.7)).toBeLessThan(0.003);
  }
  app.ui.wheel(100000);
  h.run(2000);
  expect(v.ground).toBeCloseTo(skyMost(hf, app.cam.aspect), 3);
  app.ui.wheel(-100000);
  h.run(2000);
  expect(v.ground).toBeCloseTo(SKY_LEAST, 3);
});

test("a drag pans at wide F, not at close F on the helmet, and H goes back to the wearer", () => {
  const { h, view, v, drag, body } = opened();
  drag(0.5, 0.5, 0.7, 0.5);
  expect(v.follow).toBe(true);
  expect(Math.hypot(v.x - body().x, v.z - body().z)).toBeLessThan(1);
  view.app.ui.wheel(1500);
  h.run(1500);
  const x = v.x, z = v.z, per = v.ground / view.app.ui.frame.height, across = 0.2 * view.app.ui.frame.width;
  drag(0.5, 0.5, 0.7, 0.5);
  expect(v.follow).toBe(false);
  // Dragged right, the ground goes with the pointer: the middle goes west, +x.
  expect(v.x - x).toBeCloseTo(across * per, 0);
  expect(v.z).toBeCloseTo(z, 3);
  tap(h, view, "KeyH");
  h.run(1500);
  expect(v.follow).toBe(true);
  expect(Math.hypot(v.x - body().x, v.z - body().z)).toBeLessThan(1);
});

test("the right-click menu places a pin at the ground point picked", () => {
  const { h, ada, app, sky, W, H } = opened();
  const at = [0, 0, 0];
  pickSky(app.cam, app.session.world!.hf, 0.3, 0.4, at);
  app.ui.pointer(0, KEY_SKY_SURFACE, 0.3 * W(), 0.4 * H(), 2, ada);
  h.run(100);
  expect(sky.menu.open).toBe(true);
  app.ui.pointer(0, KEY_SKY_MENU + 2 + 2, 0, 0, 0, ada);
  sky.text(KEY_SKY_LABEL, "camp");
  app.ui.pointer(0, KEY_SKY_MENU + 9, 0, 0, 0, ada);
  h.run(500);
  expect(sky.menu.open).toBe(false);
  expect(ada.pins).toHaveLength(1);
  const p = ada.pins[0]!;
  expect([p.kind, p.label, p.mine]).toEqual([2, "camp", true]);
  expect(Math.hypot(p.x - at[0]!, p.z - at[2]!)).toBeLessThan(0.5);
});

test("a pin dragged sends exactly one PIN_EDIT, on release, to where it was dropped", () => {
  const { h, ada, app, sky, W, H } = opened();
  app.ui.pointer(0, KEY_SKY_SURFACE, 0.4 * W(), 0.5 * H(), 2, ada);
  app.ui.pointer(0, KEY_SKY_MENU + 9, 0, 0, 0, ada);
  h.run(500);
  expect(ada.pins).toHaveLength(1);
  // Only an edit can be sent by a drag; it is counted on the way out.
  const edits: number[] = [], command = ada.command.bind(ada);
  ada.command = (op, write) => {
    if (op === CMD_PIN) edits.push(op);
    return command(op, write);
  };
  const mark = sky.model.marks.slice(0, sky.model.count).find((m) => m.pin === ada.pins[0]!.id)!;
  const to = [0, 0, 0];
  pickSky(app.cam, app.session.world!.hf, 0.6, 0.3, to);
  app.ui.pointer(0, KEY_SKY_SURFACE, mark.x, mark.y, 0, ada);
  for (let k = 1; k <= 5; k++) app.ui.pointer(2, KEY_SKY_SURFACE, mark.x + (0.6 * W() - mark.x) * (k / 5), mark.y + (0.3 * H() - mark.y) * (k / 5), -1, ada);
  // While it is dragged a ghost follows the pointer and nothing is sent.
  expect([Math.round(sky.model.ghostX), Math.round(sky.model.ghostY), edits.length]).toEqual([Math.round(0.6 * W()), Math.round(0.3 * H()), 0]);
  app.ui.pointer(1, KEY_SKY_SURFACE, 0.6 * W(), 0.3 * H(), 0, ada);
  h.run(100);
  expect(edits).toHaveLength(1);
  h.run(500);
  expect(Math.hypot(ada.pins[0]!.x - to[0]!, ada.pins[0]!.z - to[2]!)).toBeLessThan(0.5);
  expect(sky.model.ghostX).toBe(-1);
});

test("a member's menu on the founder's pin cannot change it, and a refusal is worded", () => {
  const { h, ada, founder, app, sky, W, H, drag } = opened(true);
  expect(pinAt(founder, app.cam.x, app.cam.z, 1, true, "")).toBeGreaterThan(0);
  h.run(500);
  expect(ada.pins.map((p) => p.mine)).toEqual([false]);
  app.ui.pointer(0, KEY_SKY_SURFACE, 0.5 * W(), 0.5 * H(), 2, ada);
  h.run(100);
  expect([sky.menu.open, sky.menu.pin]).toEqual([true, ada.pins[0]!.id]);
  expect([app.ui.frame.find(KEY_SKY_MENU + 9), app.ui.frame.find(KEY_SKY_MENU + 10)]).toEqual([null, null]);
  // Nor is it dragged: the press only pans, which it may not do this close.
  tap(h, screen(h, ada), "Escape");
  const was = { ...ada.pins[0]! };
  drag(0.5, 0.5, 0.7, 0.6);
  h.run(300);
  expect([ada.pins[0]!.x, ada.pins[0]!.z]).toEqual([was.x, was.z]);
  // The server's refusal of a command the screen sent is put in words.
  (sky as unknown as { asked: number }).asked = 17;
  sky.result(17, RESULT_NOT_YOURS);
  expect(sky.note).toBe("That pin is not yours to change");
});

test("the helmet's SCAN opens the creature search: it asks, words the answer, and a find pressed widens the view over it", () => {
  const { h, ada, app, v, sky, body } = opened();
  const k = (n: number): number => KEY_SKY_TRACKER + n;
  const click = (key: number): void => {
    expect(app.ui.frame.find(key), `key ${key}`).not.toBeNull();
    app.ui.pointer(0, key, 0, 0, 0, ada);
    h.run(100);
  };
  expect(app.ui.frame.find(k(TRACKER_AT.go))).toBeNull();
  click(KEY_SKY_BUTTON + 5);
  expect(sky.finding).toBe(true);
  // A species by its name typed, then the search, which the server answers: this camp has no dish.
  click(k(TRACKER_AT.species));
  app.ui.input(k(TRACKER_AT.species), "dodo");
  h.run(100);
  click(k(TRACKER_AT.pick));
  expect(sky.tracker.species).toBe(id("dodo"));
  click(k(TRACKER_AT.go));
  h.run(400);
  expect(foundOf(ada).phase).toBe("refused");
  expect(app.ui.frame.find(k(TRACKER_AT.state))?.text).not.toBe("NO SCAN YET");
  // A find far off, pressed: the view leaves the wearer, wide enough to, over it.
  const at = body();
  foundOf(ada).creatures = [{ handle: 9, species: id("dodo"), level: 12, female: true, whose: 0, x: at.x + 700, z: at.z - 500 }];
  h.run(100);
  click(k(TRACKER_AT.row));
  h.run(300);
  expect([v.follow, v.ground > SKY_PAN, Math.hypot(v.x - (at.x + 700), v.z - (at.z - 500)) < 1]).toEqual([false, true, true]);
  expect(sky.model.marks.slice(0, sky.model.count).some((m) => m.kind === "found" && m.tint === PICKED_INK)).toBe(true);
});

test("projecting then picking finds the same ground within 0.5 m at F=200 and 2 m at F=4k", () => {
  const hf = mapHeightfield(parseMap(HILLS)), cam = new Camera(), v = new SkyView(), out = [0, 0, 0], back = [0, 0, 0];
  for (const [ground, most] of [[200, 0.5], [4000, 2]] as const) {
    [v.x, v.z, v.ground] = [MIDDLE + 37, MIDDLE - 51, ground];
    placeSky(cam, v, hf, 16 / 9);
    cam.update();
    let worst = 0;
    for (let k = 0; k < 200; k++) {
      const x = v.x + (((k * 37) % 100) / 100 - 0.5) * ground * 1.6, z = v.z + (((k * 61) % 100) / 100 - 0.5) * ground * 0.9;
      if (x < 0 || z < 0 || x > hf.sizeX || z > hf.sizeZ) continue;
      expect(cam.project(x, surfaceAt(hf, x, z), z, out)).toBe(true);
      pickSky(cam, hf, out[0]!, out[1]!, back);
      worst = Math.max(worst, Math.hypot(back[0]! - x, back[2]! - z));
    }
    expect(worst, `F=${ground}`).toBeLessThan(most);
  }
});

test("the sky view keeps the map's alarm pulse and red threat", () => {
  const { app, v, sky } = opened();
  const f = new UiFrame(), hud = app.hud;
  hud.markers.push({ kind: "alarm", u: .49, v: .5 }, { kind: "threat", u: .51, v: .5 });
  function widths(half: number) {
    hud.alarmHalf = half;
    f.begin(16 / 9);
    fillSky(sky.model, v, v.frame!, hud, f.width, f.height);
    buildSky(f, sky.model, f.width, f.height);
    return f.nodes.slice(0, f.count).filter(n => n.tint === SENTRY_INK).sort((a, b) => a.x - b.x).map(n => n.w);
  }
  const [alarm, threat] = widths(4), [pulse, steady] = widths(6);
  expect(alarm!).toBeGreaterThan(threat!);
  expect(pulse!).toBeGreaterThan(alarm!);
  expect(steady).toBe(threat!);
});

test("the marks are held to 256 nodes, a label counted, and build no more", () => {
  const m = new SkyModel(), f = new UiFrame();
  for (let i = 0; i < 400; i++) m.add("pin", i % 1000, 300, 0xffffff, i, i % 3 === 0 ? "camp" : "");
  expect(m.used).toBeLessThanOrEqual(SKY_MARKS_MOST);
  f.begin(16 / 9);
  buildSky(f, m, f.width, f.height);
  let marks = 0;
  for (let i = 0; i < f.count; i++) if (f.nodes[i]!.key >= KEY_SKY_SURFACE + 100 && f.nodes[i]!.key < KEY_SKY_SURFACE + 400) marks++;
  expect(marks).toBe(m.used);
});
