// What a page's first frame waits for is held to a byte budget (D636). Code that is only needed later is fetched later
// (D871, D873). This follows every value import from the page's entry and checks none of that code is reached. A late
// file may import what it needs of the first frame's modules: the build has it take that from page.js's exports
// (tools/page-script.ts, D1106), and the check's "script" step and the build's weighing hold the script to that shape.

import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { SERVER_CHECKED } from "../../tools/page-script.ts";
import { SESSION_ALIVE, SESSION_SPECTATING } from "../../shared/net/protocol.ts";
import { DRAW_TEXTURED } from "../../client/core/render/packet.ts";
import { WAIT_BODY, WAIT_BUILDINGS, WAIT_FINISH, WAIT_FIRSTS, WAIT_MAP, WAIT_SKIN, WAIT_TEXTURED, WAIT_WORLD, afterDraw, presentable, streetReady, waitingFor } from "../../client/core/after-draw.ts";
import type { GameApp } from "../../client/core/game-app.ts";

const CLIENT = join(import.meta.dir, "../../client");
const ROOT = join(CLIENT, "..");

/** Files a module imports for their values: `import type` and `import()` are left out, re-exports counted. */
function valueImports(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const out: string[] = [];
  for (const m of text.matchAll(/^(?:import|export)\s+(type\s+)?(?:[^;"']*?\sfrom\s+)?["']([^"']+)["']/gms)) {
    if (m[1] || !m[2]!.startsWith(".")) continue;
    const path = join(dirname(file), m[2]!);
    if (existsSync(path)) out.push(path);
  }
  return out;
}

/** Every file the page's script holds before its first frame. */
function firstFrameFiles(): Set<string> {
  const seen = new Set<string>();
  const next = [join(CLIENT, "shell/main.ts")];
  while (next.length) {
    const file = next.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    // The build puts a module whose checks find nothing in place of one the server runs on content (tools/page-script.ts).
    if (!SERVER_CHECKED.test(file)) next.push(...valueImports(file));
  }
  return seen;
}

/** The debug bar's files, which the app fetches once the bar is first on, the shell's part of it, and what they read. */
const DEBUG_FILES = [
  ...readdirSync(join(CLIENT, "core/debug")).filter((f) => f.endsWith(".ts")).map((f) => `client/core/debug/${f}`),
  "client/debug/debug-port.ts", "client/core/assets/look.ts", "client/core/assets/requests.ts", "client/core/assets/inspect.ts", "shared/report.ts",
];

/**
 * The world's sounds' code (D1107): every file of client/core/sound but what the shell's device and the asset port use
 * (ease.ts, packet.ts, split.ts), and the cues.
 */
const SOUND_FILES = ["client/core/sound-late.ts", "shared/sound/cues.ts", ...readdirSync(join(CLIENT, "core/sound")).filter((f) => f.endsWith(".ts") && !["ease.ts", "packet.ts", "split.ts"].includes(f)).map((f) => `client/core/sound/${f}`)];

/** The vehicles' code (client/core/vehicle-load.ts): the drive, the riders' poses and the dash. */
const VEHICLE_FILES = [
  "client/core/vehicle-late.ts",
  "client/core/vehicle-drive.ts",
  "client/core/vehicle-ride.ts",
  "client/core/vehicle-dash.ts",
  // The drive.
  "client/core/vehicle-prediction.ts",
  "client/core/vehicle-trees.ts",
  "shared/sim/vehicle-tree.ts",
  "shared/sim/street-impact.ts",
  "shared/world/vehicle-forms.ts",
  "shared/sim/family-steps.ts",
  "shared/sim/vehicle-body.ts",
  "shared/sim/vehicle-chassis.ts",
  "shared/sim/vehicle-state.ts",
  "shared/sim/vehicle-hitch.ts",
  "shared/sim/vehicle-drivetrain.ts",
  "shared/sim/vehicle-thrusters.ts",
  "shared/sim/vehicle-tyre-static.ts",
  "shared/sim/vehicle-hull.ts",
  "shared/sim/vehicle-hull-rest.ts",
  "shared/sim/vehicle-water.ts",
  "shared/sim/vehicle-contact.ts",
  "shared/sim/vehicle-manifold.ts",
  "shared/sim/skateboard.ts",
  "shared/sim/skate-tricks.ts",
  "shared/sim/skate-support.ts",
  "shared/sim/skate-stroke.ts",
  "shared/sim/boat.ts",
  "shared/sim/helicopter.ts",
  "shared/sim/helicopter-immersion.ts",
  "shared/sim/helicopter-water.ts",
  "shared/sim/rigid-attitude.ts",
  // The riders.
  "client/core/render/tire-contact.ts",
  "client/core/render/skid-marks.ts",
  "client/core/render/rotor-blur.ts",
  "client/core/render/patrol-lights.ts",
  "client/core/render/thruster-plumes.ts",
  "shared/anim/rider-soles.ts",
  "shared/anim/occupant.ts",
  "shared/anim/rider-controls.ts",
  "shared/anim/rider-grips.ts",
  "shared/anim/seat-fit.ts",
  "shared/anim/seat-move.ts",
  "shared/anim/seat-controls.ts",
  "shared/anim/mount.ts",
  "shared/anim/mount-controls.ts",
  "shared/anim/skate.ts",
  "shared/anim/skate-rig.ts",
  "shared/anim/skate-air.ts",
  "shared/anim/skate-board-on.ts",
  "shared/anim/skate-board-off.ts",
  "shared/anim/skate-grip.ts",
  "shared/anim/skate-ground.ts",
  // The dash.
  "client/core/hud/vehicle.ts",
  "client/core/hud/skate.ts",
  "client/core/hud/tracks.ts",
  "client/core/hud/air-feed.ts",
  "client/core/ui/air-radio.ts",
  "client/core/air-feed.ts",
  "client/core/air-camera.ts",
  "client/core/render/passes/air-support.ts",
  "client/core/vehicle-placement.ts",
  "client/core/seated-aim.ts",
  "client/core/vehicle-prompt.ts",
  "shared/sim/air-drone.ts",
  "shared/sim/boat-boarding.ts",
  "shared/world/air-support-art.ts",
  "content/vehicles/air-freight-art.ts",
];

test("code a page needs only after its first frame is not in the script the first frame waits for", () => {
  const files = [...firstFrameFiles()].map((f) => relative(ROOT, f));
  // The walk does reach the page's game.
  expect(files).toContain("client/core/render/scene.ts");
  const late = [
    "client/core/ui/touch.ts",
    "client/shell/shelf.ts",
    "client/core/ui/shelf-math.ts",
    "client/core/render/city-late.ts",
    "client/core/render/farcity.ts",
    "client/core/render/nearcity.ts",
    "client/core/render/farlandmarks.ts",
    "client/core/render/farshadow.ts",
    "client/core/render/cityblocks.ts",
    "client/core/render/orb-late.ts",
    "client/core/render/orb.ts",
    "client/core/render/passes/orb.ts",
    "client/core/video/player.ts",
    "client/core/video/faces.ts",
    "client/shell/screen-video.ts",
    "client/shell/screen-faces.ts",
    "client/core/ui/bag-panels.ts",
    "client/core/ui/inventory.ts",
    "client/core/ui/character.ts",
    "client/core/ui/station.ts",
    "shared/anim/authored.ts",
    "shared/anim/emote-clips.ts",
    "content/docks.ts",
    "content/vehicles/marine-fleet.ts",
    "client/core/selfcheck-tools.ts",
    "client/core/bench-run.ts",
    "client/core/selfcheck-report.ts",
    "client/core/selfcheck-surfaces.ts",
    "client/core/activity-selfcheck.ts",
    "client/core/assets/frames.ts",
    "client/core/assets/inspect.ts",
    "client/core/ui/storage.ts",
    "client/core/assets/keeping.ts",
    "client/core/light-capture.ts",
    "client/core/jet-late.ts",
    "shared/sim/families/jet.ts",
    "shared/sim/jet.ts",
    "shared/world/jet.ts",
    "client/core/render/jet-parts.ts",
    "client/core/hud/fighter.ts",
    "client/core/missile-trail.ts",
    "client/core/mounts-late.ts",
    "client/core/render/passes/mounts.ts",
    "client/core/heavy-late.ts",
    "client/core/render/passes/heavy.ts",
    "shared/sim/heavy.ts",
    "client/core/soul-late.ts",
    "client/core/soul-show.ts",
    "client/core/render/soul-stream.ts",
    "client/core/render/soul-pop.ts",
    "client/core/render/splash-late.ts",
    "client/core/render/fell-late.ts",
    "client/core/render/fell-face.ts",
    "client/core/render/planted-late.ts",
    "client/core/texgen/late.ts",
    "client/core/shot-strikes-late.ts",
    "client/core/led-late.ts",
    "client/core/hud/ee-late.ts",
    "client/core/ee-drones.ts",
    "client/core/ragdoll-late.ts",
    "client/core/ragdoll.ts",
    "client/core/view/fallen.ts",
    "shared/anim/ragdoll.ts",
    "shared/anim/corpse.ts",
    "shared/anim/human-fall.ts",
    "shared/sim/loose.ts",
    "client/core/ui/menu-pages.ts",
    "client/core/ui/settings.ts",
    "client/core/ui/settings-rows.ts",
    "client/core/ui/settings-input.ts",
    "client/core/ui/chat-help.ts",
    "client/core/ui/controls-help.ts",
    "client/core/ui/controls-guide.ts",
    "client/core/ui/keyboard.ts",
    "client/core/ui/controller.ts",
    "client/core/ui/creative.ts",
    "client/core/ui/sundial.ts",
    "client/core/ui/hammer.ts",
    "client/core/templates.ts",
    "shared/world/blueprint.ts",
    "client/core/build-view.ts",
    "client/core/ui/rise-screens.ts",
    "client/core/ui/creator.ts",
    "client/core/ui/choosing.ts",
    "client/core/ui/play-screens.ts",
    "client/core/ui/screens.ts",
    "client/core/ui/pins-panel.ts",
    "client/core/ui/structure.ts",
    "client/core/ui/tame-wheel.ts",
    "client/core/ui/touch-glass.ts",
    "client/core/ui/emotes.ts",
    "client/core/ui/ee-screen.ts",
    "client/core/ui/travel.ts",
    "client/core/ui/naming.ts",
    "client/core/effects-late.ts",
    "client/core/shots.ts",
    "client/core/tracer.ts",
    "client/core/plasma-flight.ts",
    "client/core/emitters.ts",
    "client/core/water-bodies.ts",
    "client/core/render/tek-impacts.ts",
    "client/core/render/blasts.ts",
    "client/core/render/splashes.ts",
    "client/core/render/damage-numbers.ts",
    "client/core/render/dust-columns.ts",
    "client/core/render/passes/supply-drops.ts",
    "client/core/render/supply.ts",
    "client/core/render/supply-beacon.ts",
    "client/core/render/passes/tide-eyes.ts",
    "client/core/render/passes/screens.ts",
    "client/core/render/screens.ts",
    "client/core/render/screen-shade.ts",
    "client/core/render/screen-level.ts",
    "client/core/break-effects.ts",
    "client/core/rubble.ts",
    "client/core/fragments.ts",
    "client/core/tree-fall.ts",
    "client/core/tree-cut-late.ts",
    "client/core/render/fragment-meshes.ts",
    "client/core/render/passes/rubble.ts",
    "client/core/render/bases-late.ts",
    "client/core/render/base-mesh.ts",
    "client/core/render/base-bake.ts",
    "client/core/render/base-occluders.ts",
    "client/core/render/base-draw.ts",
    "client/core/render/base-layout.ts",
    "client/core/render/base-states.ts",
    "client/core/render/base-upload.ts",
    "client/core/render/rooms.ts",
    "shared/world/lattice/rooms.ts",
    ...SOUND_FILES,
    ...DEBUG_FILES,
    ...VEHICLE_FILES,
  ];
  expect(SOUND_FILES).toContain("client/core/sound/sounds.ts");
  expect(DEBUG_FILES).toEqual(expect.arrayContaining(["client/core/debug/log.ts", "client/core/debug/shots.ts"]));
  for (const file of late) expect(files.includes(file), file).toBe(false);
  // The shell fetches them itself, and the app the Storage tab's page and the debug bar.
  const fetchedBy = (file: string): string[] => [...readFileSync(join(CLIENT, file), "utf8").matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]!);
  expect(fetchedBy("shell/main.ts")).toEqual(expect.arrayContaining(["../core/ui/touch.ts", "../core/render/city-late.ts", "../core/render/orb-late.ts", "../core/selfcheck-tools.ts", "../core/bench-run.ts", "../core/assets/frames.ts", "../debug/debug-port.ts", "../core/light-capture.ts", "../core/soul-late.ts"]));
  expect(fetchedBy("shell/main.ts")).toContain("./screen-video.ts");
  expect(fetchedBy("shell/main.ts")).toContain("./screen-faces.ts");
  expect(fetchedBy("core/game-app.ts")).toEqual(expect.arrayContaining(["./ui/storage.ts", "./debug/debug.ts", "./sound-late.ts"]));
  expect(fetchedBy("core/ui/bag-load.ts")).toContain("./bag-panels.ts");
  expect(fetchedBy("core/ui/screens-load.ts")).toEqual(["./menu-pages.ts", "./rise-screens.ts", "./play-screens.ts", "./screen-rail.ts"]);
  expect(fetchedBy("core/ui/chat.ts")).toEqual(["./chat-help.ts"]);
});

test("the browser requests city rendering after it draws the first world frame", () => {
  const shell = readFileSync(join(CLIENT, "shell/main.ts"), "utf8");
  const firstDraw = shell.indexOf("renderer.draw(packet)");
  expect(firstDraw).toBeGreaterThan(-1);
  expect(shell.indexOf('import("../core/render/city-late.ts")')).toBeGreaterThan(firstDraw);
});

test("the far map follows the city and interactive code", () => {
  const shell = readFileSync(join(CLIENT, "shell/main.ts"), "utf8");
  const release = shell.indexOf("release(now, loader.near");
  expect(release).toBeGreaterThan(shell.indexOf('import("../core/render/city-late.ts")'));
  expect(shell.indexOf("toldLate();")).toBeGreaterThan(shell.indexOf("app.askLate();"));
  expect(shell).toMatch(/loader\.follow\([^;]*lateAsked: late/);
});

test("nearby ground comes before extra art unless the stream stalls", () => {
  for (const arrives of [true, false]) {
    const order: string[] = [];
    const release = afterDraw(() => order.push("play"), () => order.push("art"), () => {}, () => false);
    release(8000, false, true, false);
    release(9000, false, true, false);
    expect(order).toEqual(["play"]);
    release(arrives ? 9001 : 10500, arrives, true, false);
    release(18000, true, true, false);
    expect(order).toEqual(["play", "art"]);
  }
});

test("muted sound waits for a finished street or a bounded fallback", () => {
  for (const arrives of [true, false]) {
    let calls = 0, ready = false;
    const release = afterDraw(() => {}, () => {}, () => calls++, () => ready);
    release(9000, false, true, false);
    release(12000, true, true, false);
    ready = true;
    release(13000, false, true, false);
    expect(calls).toBe(0);
    release(arrives ? 13001 : 21000, arrives, true, false);
    expect(calls).toBe(1);
    release(22000, true, false, false);
    expect(calls).toBe(1);
  }
});

test("saved sound, unmuting or a voice request bypasses the street wait", () => {
  for (const cue of ["saved", "unmute", "talk"]) {
    const order: string[] = [];
    const release = afterDraw(() => order.push("play"), () => {}, () => order.push("sound"), () => false);
    release(0, false, cue !== "saved", false);
    if (cue !== "saved") {
      expect(order).toEqual(["play"]);
      release(1, false, cue === "talk", cue === "talk");
    }
    expect(order).toEqual(["play", "sound"]);
  }
});

test("street readiness checks nearby buildings and outstanding material work", () => {
  const counts = Uint16Array.of(0, 1, 1, 0, 0, 0);
  const world = { dims: { chunksX: 3, chunksZ: 2 }, far: { complete: (c: number) => c === 1 } };
  const own = { x: 0, z: 0 }, residency = { flying: 0, waiting: 0, wanting: () => 0 };
  const scene = { finishNear: { through: false }, assets: { residency } };
  const app = { scene, session: { own, world } } as unknown as GameApp;
  expect(streetReady(app, counts)).toBe(false);
  scene.finishNear.through = true;
  residency.flying = 1;
  expect(streetReady(app, counts)).toBe(false);
  residency.flying = 0;
  expect(streetReady(app, counts)).toBe(true);
  own.x = 65;
  expect(streetReady(app, counts)).toBe(false);
});

test("the first view names each thing it still waits for", () => {
  const counts = Uint16Array.of(0, 1, 1, 0, 0, 0);
  const world = { dims: { chunksX: 3, chunksZ: 2 }, far: { complete: (c: number) => c === 1 } };
  const session = { own: { x: 65, z: 0, mflags: 0 }, world, sessionState: SESSION_ALIVE, predicting: false, airCamera: { id: 0 } };
  const packet = { lit: true, drawCount: 1, drawFlags: Uint32Array.of(0, DRAW_TEXTURED) };
  const scene = { packet, finishNear: { through: false }, assets: { residency: { bare: () => 5, bareWide: () => 3 } } };
  const mapLoader = { near: false };
  const app = { scene, session, mapLoader } as unknown as GameApp;
  // Everything missing is named at once, but the textured draw, which is looked for last.
  expect(waitingFor(app, counts, false)).toBe(WAIT_SKIN | WAIT_BODY | WAIT_MAP | WAIT_BUILDINGS | WAIT_FINISH | WAIT_FIRSTS);
  session.predicting = mapLoader.near = scene.finishNear.through = true;
  session.own.x = 0;
  // Two bare textures shown no wider than a first step are not waited for.
  scene.assets.residency.bareWide = () => 0;
  expect([waitingFor(app, counts, true), presentable(app, counts, true)]).toEqual([WAIT_TEXTURED, false]);
  packet.drawCount++;
  expect([waitingFor(app, counts, true), presentable(app, counts, true)]).toEqual([0, true]);
  expect(waitingFor({ session: { world: null } } as unknown as GameApp, counts, true)).toBe(WAIT_WORLD);
});

test("the first view waits for visible surfaces, nearby buildings, the body and HUD", () => {
  const counts = Uint16Array.of(0, 1, 1, 0, 0, 0);
  const world = { dims: { chunksX: 3, chunksZ: 2 }, far: { complete: (c: number) => c === 1 } };
  const session = { own: { x: 0, z: 0, mflags: 0 }, world, sessionState: SESSION_ALIVE, predicting: true, airCamera: { id: 0 } };
  const packet = { lit: true, drawCount: 1, drawFlags: Uint32Array.of(0, DRAW_TEXTURED) };
  let missing = 0;
  const residency = { bareWide: () => missing, flying: 2 };
  const scene = { packet, finishNear: { through: true }, assets: { residency } };
  const mapLoader = { near: true };
  const app = { scene, session, mapLoader } as unknown as GameApp;
  const ready = () => presentable(app, counts, true);
  expect(ready()).toBe(false);
  packet.drawCount++;
  expect(ready()).toBe(true);
  expect(streetReady(app, counts)).toBe(false);
  expect(presentable(app, counts, false)).toBe(false);
  session.own.x = 65;
  expect(ready()).toBe(false);
  session.own.x = 0;
  session.predicting = false;
  expect(ready()).toBe(false);
  session.predicting = true;
  mapLoader.near = false;
  expect(ready()).toBe(false);
  mapLoader.near = true;
  missing = 1;
  expect(ready()).toBe(false);
  missing = 0;
  scene.finishNear.through = false;
  expect(ready()).toBe(false);
  packet.drawCount--;
  packet.lit = false;
  expect(ready()).toBe(true);
  session.predicting = false;
  expect(ready()).toBe(false);
  session.sessionState = SESSION_SPECTATING;
  expect(ready()).toBe(true);
});

test("the shell releases each group once after drawing the first frame", () => {
  const shell = readFileSync(join(CLIENT, "shell/main.ts"), "utf8");
  const from = shell.indexOf("const askLate = (): void => {"), to = shell.indexOf("const release = afterDraw(askLate, askExtras", from);
  const late = shell.slice(from, to);
  const asking = (file: string): string => `import(${JSON.stringify(file)})`;
  const files = ["../core/render/splash-late.ts", "../core/soul-late.ts", "../core/render/planted-late.ts", "../core/texgen/late.ts", "../core/render/orb-late.ts", "./screen-video.ts", "../core/assets/frames.ts"];
  // Each is asked for in that one place alone, the app's own and the sounds' rows with them.
  expect(from).toBeGreaterThan(-1);
  for (const file of files) expect([late.includes(asking(file)), shell.split(asking(file)).length - 1], file).toEqual([true, 1]);
  expect([late.includes("app.askLate()"), late.includes("fetchSounds("), shell.split("fetchSounds(").length - 1]).toEqual([true, true, 1]);
  // Which runs once the first frame is drawn, and at no other time.
  expect(to).toBeGreaterThan(from);
  const calls = [...shell.matchAll(/\brelease\(now, loader\.near/g)].map((m) => m.index);
  expect([calls.length, calls[0]! > shell.indexOf("renderer.draw(packet)")]).toEqual([1, true]);
  const audio = late.slice(late.indexOf("const askAudio ="), late.indexOf("const askExtras ="));
  for (const call of ["app.askSounds()", "fetchSounds(", "new WorkerDecoder()", "assets/radio/stations.json", "assets/music/music.json"]) {
    expect([audio.includes(call), shell.split(call).length - 1], call).toEqual([true, 1]);
  }
  expect(shell).toContain('if (params.has("trip")) app.ui.settings.muted = params.get("muted") === "1"');
  expect(shell).toContain("voice.unlock(), sound?.unlock()");
  const app = readFileSync(join(CLIENT, "core/game-app.ts"), "utf8");
  const own = app.slice(app.indexOf("  askLate(): void {"), app.indexOf("  private waitsForVehicles("));
  expect(own).toContain("askVehicles()");
  expect(own).toContain("wantEffects()");
  expect(own.slice(0, own.indexOf("  askSounds(): void"))).not.toContain("this.askSounds()");
  for (const file of ["./sound-late.ts", "./ui/storage.ts"]) expect([own.includes(asking(file)), app.split(asking(file)).length - 1], file).toEqual([true, 1]);
});

test("the page's log is the first module the page runs, and takes only the levels", () => {
  const main = readFileSync(join(CLIENT, "shell/main.ts"), "utf8");
  expect(main.match(/^import\s+(?:[^;"']*?\sfrom\s+)?["']([^"']+)["']/m)?.[1]).toBe("./early-log.ts");
  expect([...firstFrameFiles()].map((f) => relative(ROOT, f))).toContain("client/shell/early-log.ts");
  expect(valueImports(join(CLIENT, "shell/early-log.ts")).map((f) => relative(ROOT, f))).toEqual(["shared/debug.ts"]);
});

test("the pictures' worker is built from client/debug under the name the port loads", () => {
  expect(readFileSync(join(ROOT, "tools/build-client.ts"), "utf8")).toContain('"client/debug/shot-worker.ts"');
  expect(existsSync(join(CLIENT, "debug/shot-worker.ts"))).toBe(true);
  expect(existsSync(join(CLIENT, "notes/shot-worker.ts"))).toBe(false);
  expect(readFileSync(join(CLIENT, "debug/debug-port.ts"), "utf8")).toContain('new Worker("shot-worker.js"');
});

test("the first frame holds the made textures' read; their engine comes later", () => {
  const files = [...firstFrameFiles()].map((f) => relative(ROOT, f));
  expect(files.filter((f) => f.startsWith("client/core/texgen/")).sort()).toEqual(["client/core/texgen/hash.ts", "client/core/texgen/layers.ts"]);
  expect(files.filter((f) => f.startsWith("content/texgen/"))).toEqual([]);
  expect(readFileSync(join(CLIENT, "shell/main.ts"), "utf8")).toContain('import("../core/texgen/late.ts")');
});

test("a reeling body is posed in the first frame; its curves come in a later file", () => {
  const files = [...firstFrameFiles()].map((f) => relative(ROOT, f));
  expect(files).toContain("shared/anim/reactions.ts");
  for (const file of ["shared/anim/reaction-late.ts", "shared/anim/reaction-curves.ts", "shared/anim/reaction-bake.ts"]) expect(files.includes(file), file).toBe(false);
  expect(readFileSync(join(CLIENT, "shell/main.ts"), "utf8")).toContain('import("../../shared/anim/reaction-late.ts")');
});

test("sword play's state is in the first frame; its step and poses come later, and its content's checks are the server's", () => {
  const files = [...firstFrameFiles()].map((f) => relative(ROOT, f));
  expect(files).toContain("shared/sim/wield.ts");
  expect(files.includes("shared/sim/wield-late.ts")).toBe(false);
  // Nor its poses: creaturePose reaches them through a slot they fill as they load.
  expect(files).toContain("shared/anim/creature.ts");
  expect(files.includes("shared/anim/wielded.ts")).toBe(false);
  // Nor what a client shows, fades and sounds of a blow: all of it comes with the sword's late file.
  for (const file of ["client/core/wield-late.ts", "client/core/wield-cuts.ts", "client/core/render/sword-arcs.ts", "client/core/render/wield-fade.ts", "client/core/render/hit-stop.ts", "client/core/sound/wield.ts"]) expect(files.includes(file), file).toBe(false);
  // Nor the panel, nor the rider's view and what a pad feels of the mount's moves: the director reaches the view by a slot.
  for (const file of ["client/core/hud/sword.ts", "client/core/view/wield-view.ts"]) expect(files.includes(file), file).toBe(false);
  expect(SERVER_CHECKED.test(join(ROOT, "shared/content/kinds/wield-faults.ts"))).toBe(true);
});

test("a flyer with moves keeps its state in the first frame; its code comes later", () => {
  const files = [...firstFrameFiles()].map((f) => relative(ROOT, f));
  for (const file of ["shared/sim/soar.ts", "client/core/soar-load.ts"]) expect(files, file).toContain(file);
  const late = ["shared/sim/soar-late.ts", "shared/anim/soared.ts", "client/core/soar-late.ts", "client/core/hud/soar.ts", "client/core/view/soar-view.ts", "client/core/sound/soar.ts", "client/core/render/wyvern.ts"];
  expect(late.filter((f) => files.includes(f))).toEqual([]);
  expect(files).not.toContain("client/core/wyvern-fx.ts");
  expect(files).not.toContain("client/core/render/wyvern-light.ts");
  expect(valueImports(join(CLIENT, "core/soar-late.ts")).map((f) => relative(ROOT, f)).sort()).toEqual([...late.filter((f) => f !== "client/core/soar-late.ts")].sort());
  expect(readFileSync(join(CLIENT, "core/soar-load.ts"), "utf8")).toContain('import("./soar-late.ts")');
  expect(SERVER_CHECKED.test(join(ROOT, "shared/content/kinds/soar-faults.ts"))).toBe(true);
});

test("the uplink's first frame is its stand-ins; its readers, view, terminal and strikes come later", () => {
  const files = [...firstFrameFiles()].map((f) => relative(ROOT, f));
  for (const file of ["client/core/uplink-load.ts", "client/core/sky-load.ts", "client/core/terminal-load.ts", "client/core/ion-load.ts", "client/core/hud/signal.ts"]) expect(files, file).toContain(file);
  const late = [
    "client/core/uplink.ts", "shared/net/uplink.ts", "shared/net/eye.ts", "client/core/render/sat-eye.ts", "client/core/pin-edit.ts",
    "client/core/sky-view.ts", "client/core/sky-late.ts", "client/core/ui/sky-screen.ts", "client/core/ui/sky-marks.ts",
    "client/core/terminal-late.ts", "client/core/ui/terminal.ts", "client/core/ui/terminal-fab.ts", "client/core/ui/terminal-sat.ts",
    "client/core/ui/terminal-strike.ts", "client/core/ui/tracker.ts", "client/core/ui/tek-kit.ts", "client/core/found.ts", "shared/net/found.ts",
    "client/core/ion.ts", "client/core/ion-part.ts", "client/core/ion-late.ts", "shared/net/ion.ts", "client/core/render/passes/ion.ts", "client/core/sound/ion.ts",
    "shared/anim/desk.ts",
  ];
  expect(late.filter((f) => files.includes(f))).toEqual([]);
});

test("the details' first frame is their effects' table and a stand-in; the particles and occasions come with the effects", () => {
  const files = [...firstFrameFiles()].map((f) => relative(ROOT, f));
  expect(files).toContain("client/core/details/details.ts");
  const late = ["client/core/details/details-late.ts", "client/core/details/pool.ts", "client/core/details/ground.ts", "client/core/occasions.ts", "shared/anim/moments.ts"];
  expect(late.filter((f) => files.includes(f))).toEqual([]);
  expect(valueImports(join(CLIENT, "core/effects-late.ts")).map((f) => relative(ROOT, f))).toContain("client/core/details/details-late.ts");
});

test("voice tokens connect while muted and a gesture opens one playback device", async () => {
  const bundle = await Bun.build({ entrypoints: [join(CLIENT, "voice/voice.ts")], target: "browser", format: "cjs" });
  const messages: string[] = [];
  let contexts = 0;
  class Worker {
    postMessage(m: { t: string }) { messages.push(m.t); }
  }
  class Output {
    port = { postMessage() {} };
    connect() {}
  }
  const port = () => ({});
  const api = runInNewContext((await bundle.outputs[0]!.text()) + "\nmodule.exports", {
    module: {}, Worker, AudioEncoder: class {}, AudioDecoder: class {}, AudioWorkletNode: Output,
    MessageChannel: class { port1 = port(); port2 = port(); },
  });
  const io = new api.VoiceIo("local", () => {
    contexts++;
    return { audioWorklet: { addModule: async () => {} } };
  });
  const token = { version: 1, token: new Uint8Array(), slot: 0 };
  io.sync(token);
  io.sync({ ...token, version: 2 });
  expect(messages).toEqual(["open", "open"]);
  expect(contexts).toBe(0);
  io.unlock();
  io.enable();
  io.unlock();
  await Bun.sleep(0);
  expect(contexts).toBe(1);
  expect(messages).toEqual(["open", "open", "playback"]);
});

test("Sir. EE's screen and orders load after the first frame", () => {
  const files = [...firstFrameFiles()].map((f) => relative(ROOT, f));
  for (const file of ["client/core/led-load.ts", "client/core/ui/ee-base.ts"]) expect(files, file).toContain(file);
  const late = ["client/core/ui/ee-screen.ts", "client/core/hud/ee-late.ts", "client/core/hud/ee-glass.ts", "client/core/led-late.ts", "client/core/ee-drones.ts", "shared/net/ee.ts"];
  expect(late.filter((f) => files.includes(f))).toEqual([]);
});
