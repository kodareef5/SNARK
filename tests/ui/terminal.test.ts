// The desk's terminal in the whole client (client/core/ui/terminal.ts and its apps): it comes up as the survivor sits at a
// workstation and goes as she stands; Fabricate filters, searches and queues at the desk; Satellite keeps the far eye in
// the server's limits; Tracker searches, centres and spots; Strike aims on the view, arms, confirms and counts down. And
// the interface with the terminal and a full view holds its node budget.

import { expect, test } from "bun:test";
import { foundOf } from "../../client/core/found.ts";
import { HudModel } from "../../client/core/hud.ts";
import type { ClientSession } from "../../client/core/session.ts";
import "../../client/core/terminal-late.ts";
import { skyOf } from "../../client/core/sky-view.ts";
import { eyeOf, uplinkOf } from "../../client/core/uplink.ts";
import { KEY_SKY_SURFACE, SKY_MARKS_MOST } from "../../client/core/ui/sky-marks.ts";
import type { SkyScreen } from "../../client/core/ui/sky-screen.ts";
import { FAB_AT } from "../../client/core/ui/terminal-fab.ts";
import { EYE_REFUSALS, JUMP_TICKS } from "../../client/core/ui/terminal-sat.ts";
import { STRIKE_AT } from "../../client/core/ui/terminal-strike.ts";
import { KEY_TERMINAL_APP, KEY_TERMINAL_APP_STATE, KEY_TERMINAL_FAB, KEY_TERMINAL_STAND, KEY_TERMINAL_STRIKE, KEY_TERMINAL_TRACKER, type TerminalScreen } from "../../client/core/ui/terminal.ts";
import { TRACKER_AT } from "../../client/core/ui/tracker.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { OPERATOR } from "../../server/acts.ts";
import { EMOTE_NUMBER } from "../../shared/anim/emotes.ts";
import type { EngramDef } from "../../shared/content/defs.ts";
import { EYE_LIVE } from "../../shared/net/eye.ts";
import { RESULT_FULL, RESULT_OK, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { UPLINK_LINKED } from "../../shared/net/uplink.ts";
import { STRUCT_USE } from "../../shared/world/upkeep.ts";
import { GEAR_SLOTS, Inventory } from "../../shared/sim/items.ts";
import { emptyAirSupport } from "../../shared/sim/air-support.ts";
import { EXIT, IDLE, MOUSE, TYPE, deskArt, press } from "../fixtures/desk-seat.ts";
import { test as artTest } from "../fixtures/needs-art.ts";
import { eyeCamp, stand, type EyeCamp } from "../fixtures/sky-eye.ts";
import { creature, id, record, screen, until } from "../kit/kit.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();

/** The Reds' camp with ada sat for real at her desk, her terminal up. */
function seatedCamp(rules: Record<string, string | number | boolean> = {}) {
  const c = eyeCamp({ screen: true, host: deskArt, rules });
  c.realSeats();
  const { h, ada } = c, app = screen(h, ada).app;
  const t = h.world.structs.chunks[c.desk >>> 16]!, i = c.desk & 65535;
  stand(h, h.ent(ada), t.x[i]! + 2, t.z[i]!);
  h.run(200);
  // The fixture's press takes the session's answers for itself: the app has them back after.
  const answers = ada.onResult;
  expect(press(h, ada, c.desk, STRUCT_USE)).toBe(RESULT_OK);
  ada.onResult = answers;
  const term = (): TerminalScreen => app.ui.screen<TerminalScreen>("terminal");
  expect(until(h, () => term().isOpen?.() === true, 15)).toBe(true);
  const click = (key: number): void => {
    expect(app.ui.frame.find(key), `key ${key} on the screen`).not.toBeNull();
    app.ui.pointer(0, key, 0, 0, 0, ada);
    app.ui.pointer(1, key, 0, 0, 0, ada);
    h.run(100);
  };
  return { ...c, app, term, click, sky: () => app.ui.screen<SkyScreen>("sky") };
}

const emote = (c: EyeCamp): number => c.h.host.emotes.playingOf(c.h.ent(c.ada));

artTest("sitting at the desk brings the terminal up; Fabricate filters and queues as she types; Escape stands her up", () => {
  const c = seatedCamp();
  const { h, ada, app, term, click } = c;
  expect(until(h, () => emote(c) === IDLE, 10)).toBe(true);
  expect([term().app, app.ui.wantsPointerLock, app.ui.frame.find(KEY_TERMINAL_APP + 3)?.text]).toEqual(["fab", false, "4  STRIKE"]);
  // A mortar's recipe she knows, its materials in the desk.
  const smithy = reg.stationBase[id("smithy")]!, mortar = reg.stationBase[id("mortar")]!;
  const item = reg.defs.findIndex((_, k) => reg.craftAt[k] === mortar && (reg.recipeOf[k]?.length ?? 0) > 0);
  const engram = reg.defs.findIndex((d) => d?.type === "engram" && (d as EngramDef).item === reg.ids[item]);
  const me = record(h, ada);
  me.engrams.push(engram);
  me.progVersion++;
  const box = h.host.fixtures.find(c.desk)!, costs = reg.recipeOf[item]!;
  for (let k = 0; k < costs.length; k += 2) h.host.items.mint(box, costs[k]!, costs[k + 1]! * 3);
  h.run(300);
  const fab = term().fab;
  // By where a recipe comes from: all, the desk's own, then the smithy's.
  click(KEY_TERMINAL_FAB + FAB_AT.origin + 2);
  expect(fab.origin).toBe(smithy);
  expect(fab.rows(ada, reg).length).toBeGreaterThan(0);
  expect(fab.rows(ada, reg).every((r) => reg.craftAt[r.item] === smithy)).toBe(true);
  // By name, typed in its field: her hands are on the keys.
  click(KEY_TERMINAL_FAB + FAB_AT.origin);
  click(KEY_TERMINAL_FAB + FAB_AT.search);
  expect(app.ui.captureKeyboard).toBe(true);
  app.ui.input(KEY_TERMINAL_FAB + FAB_AT.search, "rifle");
  expect(fab.rows(ada, reg).map((r) => reg.ids[r.item]).every((n) => n!.includes("rifle"))).toBe(true);
  app.ui.input(KEY_TERMINAL_FAB + FAB_AT.search, "");
  // What can be made now: the mortar's recipe alone, three times over.
  click(KEY_TERMINAL_FAB + FAB_AT.now);
  expect(fab.rows(ada, reg).map((r) => [r.item, r.can])).toEqual([[item, 3]]);
  click(KEY_TERMINAL_FAB + FAB_AT.tile);
  click(KEY_TERMINAL_FAB + FAB_AT.batch);
  click(KEY_TERMINAL_FAB + FAB_AT.queue);
  h.run(300);
  expect(ada.station?.jobs.map((j) => j.item)).toEqual([item]);
  expect(emote(c)).toBe(TYPE);
  // Escape stands her up: the box shuts, and the terminal with it.
  app.key("Escape", true);
  app.key("Escape", false);
  h.run(300);
  expect([term().isOpen(), emote(c) === EXIT || emote(c) === 0]).toEqual([false, true]);
  expect(until(h, () => ada.open === null, 5)).toBe(true);
  expect(until(h, () => h.host.rest.deskOf(c.me) === -1, 8)).toBe(true);
  h.host.shutdown();
});

artTest("Satellite opens the far eye, follows where the server holds it and never jumps faster than it allows", () => {
  const c = seatedCamp();
  const { h, ada, app, term, click } = c;
  app.ui.pointer(0, KEY_TERMINAL_APP + 1, 0, 0, 0, ada);
  const v = skyOf(ada);
  // The eye comes: acquiring, with grain over the picture, then live where it was asked.
  let acquiring = false;
  expect(until(h, () => ((acquiring ||= term().eye!.state().acquiring && v.noise > 0), eyeOf(ada).state === EYE_LIVE), 10)).toBe(true);
  expect([term().app, v.open, v.link === term().eye, acquiring]).toEqual(["sat", true, true, true]);
  expect(term().eye!.state()).toEqual({ words: "LIVE", acquiring: false });
  h.run(1500);
  expect(v.noise).toBeLessThan(0.05);
  // Dragged far again and again within two seconds: one jump, pans between, and no refusal.
  const rated = h.host.skyEye.stats.rated, jumps = h.host.skyEye.stats.jumps;
  const to = [[600, 600], [700, 300], [300, 800], [800, 800]] as const;
  let mouse = false;
  for (const [x, z] of to) {
    [v.x, v.z, v.follow] = [x, z, false];
    for (let t = 0; t < 250; t += 50) {
      h.run(50);
      mouse ||= emote(c) === MOUSE;
    }
  }
  // Her hand is on the mouse as the eye is moved, and the server refused none of it.
  expect([mouse, h.host.skyEye.stats.rated]).toEqual([true, rated]);
  expect(h.host.skyEye.stats.jumps - jumps).toBeLessThanOrEqual(1);
  expect(until(h, () => Math.hypot(eyeOf(ada).x - 800, eyeOf(ada).z - 800) < 1, (JUMP_TICKS / 30) * 3)).toBe(true);
  // Following again, the view goes back over where the server holds the eye.
  v.follow = true;
  h.run(800);
  expect(Math.hypot(v.x - eyeOf(ada).x, v.z - eyeOf(ada).z)).toBeLessThan(1);
  // Back to Fabricate the view shuts and the eye with it; a refusal comes as words.
  click(KEY_TERMINAL_APP);
  h.run(300);
  expect([v.open, eyeOf(ada).state]).toEqual([false, 0]);
  c.setting("UplinkEyesMost", 0);
  click(KEY_TERMINAL_APP + 1);
  h.run(600);
  expect(term().eye!.refusal).toBe(EYE_REFUSALS[RESULT_FULL]!);
  h.host.shutdown();
});

artTest("Tracker searches round the view, waits, lists finds, centres on one, spots it, and lists the tribe's tames", () => {
  const c = seatedCamp({ UplinkSearchCooldown: 5 });
  const { h, ada, term, click, sky, app } = c;
  const raptors = [creature(h, "raptor", { x: 520, z: 500 }, 30), creature(h, "raptor", { x: 560, z: 470 }, 12)];
  click(KEY_TERMINAL_APP + 2);
  const v = skyOf(ada);
  [v.x, v.z, v.follow] = [530, 490, false];
  h.run(2500);
  const tr = term().tracker, k = (n: number): number => KEY_TERMINAL_TRACKER + n;
  click(k(TRACKER_AT.species));
  app.ui.input(k(TRACKER_AT.species), "rapt");
  h.run(100);
  click(k(TRACKER_AT.pick));
  expect(tr.species).toBe(id("raptor"));
  click(k(TRACKER_AT.go));
  expect(until(h, () => foundOf(ada).tick > 0, 10)).toBe(true);
  expect(foundOf(ada).creatures.length).toBe(raptors.length);
  // The finds are marks on the view; the first pressed centres the view on it and picks it.
  h.run(200);
  expect(sky().model.marks.slice(0, sky().model.count).filter((m) => m.kind === "found").length).toBe(raptors.length);
  click(k(TRACKER_AT.row));
  const first = foundOf(ada).creatures[0]!;
  expect([tr.picked, Math.hypot(v.x - first.x, v.z - first.z) < 1]).toEqual([first.handle, true]);
  click(k(TRACKER_AT.spot));
  h.run(300);
  expect(tr.note).toBe("SPOTTED FOR THE TRIBE");
  // While the dish waits its key says so; the tames' tab lists the tribe's.
  expect(app.ui.frame.find(k(TRACKER_AT.go))?.interactive).toBe(false);
  click(k(TRACKER_AT.tab + 1));
  expect(until(h, () => foundOf(ada).tamesTick > 0, 5)).toBe(true);
  h.host.shutdown();
});

artTest("Strike is offline while the cannon is off; on, it aims on the view, arms, confirms and counts the warning down", () => {
  const c = seatedCamp({ UplinkIonCannonWarning: 4 });
  const { h, ada, term, click, sky, app } = c;
  h.host.items.mint(h.host.devices.byId.get(h.host.fixtures.find(c.dish)!.pid)!.rec, id("ion_charge"), 1);
  click(KEY_TERMINAL_APP + 3);
  h.run(1500);
  const st = term().strike, k = (n: number): number => KEY_TERMINAL_STRIKE + n;
  expect([uplinkOf(ada).ion, app.ui.frame.find(KEY_TERMINAL_APP_STATE + 3)?.text]).toEqual([false, "OFFLINE"]);
  expect(app.ui.frame.find(k(STRIKE_AT.arm))).toBeNull();
  // The cannon on and the tribe allowed it: the dish shows its charge, and a click on the view aims.
  c.setting("UplinkIonCannonEnabled", true);
  expect(h.host.changePermissions(OPERATOR, { op: "grant", group: "Default", permission: "Uplink.ion" })).toBe("");
  expect(until(h, () => uplinkOf(ada).ion, 5)).toBe(true);
  expect(uplinkOf(ada).dishes.filter((d) => d.state === UPLINK_LINKED).map((d) => [d.charges, d.ready])).toEqual([[1, 0]]);
  h.run(300);
  const W = app.ui.frame.width, H = app.ui.frame.height;
  app.ui.pointer(0, KEY_SKY_SURFACE, W * 0.4, H * 0.5, 0, ada);
  app.ui.pointer(1, KEY_SKY_SURFACE, W * 0.4, H * 0.5, 0, ada);
  h.run(100);
  expect(st.target).not.toBeNull();
  expect(sky().model.aimX).toBeGreaterThan(0);
  // Two steps: arm, then confirm.
  click(k(STRIKE_AT.arm));
  expect(sky().model.aim?.armed).toBe(true);
  click(k(STRIKE_AT.fire));
  h.run(400);
  expect(st.note).toBe("STRIKE CALLED");
  expect(until(h, () => uplinkOf(ada).dishes.some((d) => d.charges === 0 && d.ready > ada.serverTick), 3)).toBe(true);
  expect(app.ui.frame.find(k(STRIKE_AT.count))?.text).toMatch(/^IMPACT IN [1-4] S$/);
  expect(until(h, () => app.ui.frame.find(k(STRIKE_AT.count))?.text === "IMPACT", 8)).toBe(true);
  h.host.shutdown();
});

test("the interface with the terminal over a full view holds at most 500 nodes", () => {
  const ui = new Ui(), hud = new HudModel();
  ui.registry = reg;
  const kind = id("workstation"), session = {
    state: "active", sessionState: SESSION_ALIVE, inventory: new Inventory(40 + GEAR_SLOTS, 40), serverTick: 1000, tickClock: 1000, ownEmote: EMOTE_NUMBER.get("desk_idle")!,
    open: { name: "Desk", inventory: new Inventory(60, 60), takeOnly: false, kind }, station: { kind, ref: 9, out: 0, lanes: [], jobs: [] },
    progress: { level: 1, xp: 0, engrams: [], version: 1 }, pins: [], tribe: { name: "", team: 0, rank: 0, members: [] }, markers: [], log: [],
    command: () => 1, tamed: [], held: 0, airSupport: emptyAirSupport(), logVersion: 0, globalChat: true, tactical: null, mapLocation: true, own: { x: 100, y: 0, z: 100 }, ownKind: id("survivor"),
  } as unknown as ClientSession;
  // Finds that fill the tracker's list, and the view open with every mark it draws.
  foundOf(session).creatures = Array.from({ length: 32 }, (_, n) => ({ handle: n, species: id("raptor"), level: n, female: n % 2 === 0, whose: 0, x: n * 10, z: n * 7 }));
  foundOf(session).tick = 900;
  // The stand-in gives its place at the first build, and the terminal comes up at the next.
  ui.build(16 / 9, hud, session);
  ui.build(16 / 9, hud, session);
  const term = ui.screen<TerminalScreen>("terminal");
  expect(term.isOpen()).toBe(true);
  term.app = "track";
  const sky = ui.screen<SkyScreen>("sky"), v = (sky.view = skyOf(session));
  Object.assign(v, { open: true, link: { send() {}, held: () => null } });
  const m = sky.model;
  const fill = (): void => {
    for (let i = 0; i < 400; i++) m.add(i % 2 ? "pin" : "creature", (i * 7) % 1200, (i * 13) % 700, 0xffffff, i, i % 2 ? "rally" : "");
    for (let i = 0; i < 8; i++) m.ring(200 + i * 100, 300, 80, i % 2 === 0);
  };
  // The view's own fill needs a frame; here its marks are put by hand after each build's fill would have cleared them.
  sky.build = ((build) => (f, c) => (fill(), build.call(sky, f, c)))(sky.build) as typeof sky.build;
  for (let i = 0; i < 3; i++) ui.build(16 / 9, hud, session);
  expect(m.used).toBe(SKY_MARKS_MOST);
  expect(ui.frame.find(KEY_TERMINAL_STAND)).not.toBeNull();
  expect(ui.frame.find(KEY_TERMINAL_TRACKER + TRACKER_AT.row)).not.toBeNull();
  expect(ui.frame.count).toBeGreaterThan(SKY_MARKS_MOST + 40);
  expect(ui.frame.count).toBeLessThanOrEqual(500);
});
