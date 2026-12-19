import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { pond } from "../kit/places.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { breachCourse } from "../../tools/shark/course.ts";
import { PICK_ENTITY, Rasterizer } from "../../tools/snap/raster.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import type { Solved } from "../../shared/anim/skeleton.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { Scene } from "../../client/core/render/scene.ts";
import { BTN_ROLL, BTN_SECONDARY, MODE_SWIM } from "../../shared/sim/character.ts";
import { expect, test } from "bun:test";
import { App } from "../../client/core/app.ts";
import { CameraBody } from "../../client/core/camera-body.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { ART } from "../../tools/art/source.ts";
import { corePack, frozenPack } from "../fixtures/pack.ts";
import { Harness } from "../fixtures/net.ts";
import { rideScene } from "../../tools/snap/ride.ts";

test("the whole client prepares the driven pose before camera placement and releases it on dismount", () => {
  const { registry: reg, errors } = compileContent(CORE_CONTENT.map(d => d.id === "core:raptor" ? { ...d, camera: { height: 1.1, distance: 4, avoidBody: true } } : d));
  if (!reg) throw new Error(errors.join("\n"));
  // The source distribution includes the frozen, rigged raptor used by the saddle tests.
  const pack = ART ? corePack() : frozenPack();
  const h = new Harness({}, 1, 60, { dev: true, clips: pack.clips, rigs: pack.header.rigs }, reg);
  try {
    const app = new App(h.join("camera rider", {}, { manual: true }), reg, pack);
    const run = (ms: number): void => h.run(ms, now => { app.frame(now, 960, 540); });
    run(500); rideScene(app, run, h, "raptor", "ground", false, false);
    const s = app.session, e = s.driving, scene = app.scene!, rig = scene.characters.creature(s.bodyKind)!.rig, query = new CameraBody();
    expect(e).toBeGreaterThanOrEqual(0);
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) for (const pitch of [.65, .9, 1.3]) {
      app.controls.yaw = yaw; app.controls.pitch = pitch; run(100);
      const own = scene.own!, drawn = scene.characters.drawnPose(e, s.bodyKind, own.tick);
      expect(drawn).not.toBeNull();
      query.set(rig, drawn!, e, own.generation!, own.kind, 0, own.x, own.y, own.z, own.yaw);
      const cam = app.cam, half = cam.near * Math.tan(cam.fovY / 2), padding = Math.hypot(cam.near, half, half * cam.aspect);
      expect(query.cast(cam.x, cam.y, cam.z, 0, 1, 0, .001, padding)).toBe(.001);
      expect(app.controls.yaw).toBe(yaw); expect(app.controls.pitch).toBe(pitch);
    }
    h.host.riding.dismount(h.client(s)!); run(600);
    expect(s.driving).toBe(-1); expect(scene.own!.kind).toBe(s.ownKind);
    expect([app.cam.x, app.cam.y, app.cam.z].every(Number.isFinite)).toBe(true);
  } finally { h.host.shutdown(); }
});

artTest("the natural riding view frames the shark at exit and clean re-entry", () => {
  const pack = corePack(), caught: string[] = [];
  breachCourse({ depth: 8, angle: 60 }, h => {
    const session = h.join("chase", {}, { manual: true }), app = new App(session, h.reg, pack);
    app.steer = true; app.ui.settings.steady = false; app.ui.settings.thirdPerson = true;
    const w = 320, height = 180, raster = new Rasterizer(w, height, pack, h.world.hf);
    let held = 0, due = -1, shot = "", id = -1;
    return { session, input(yaw, pitch, buttons) {
      app.controls.yaw = yaw; app.controls.pitch = pitch;
      if ((buttons ^ held) & BTN_ROLL) app.key("KeyC", !!(buttons & BTN_ROLL));
      if ((buttons ^ held) & BTN_SECONDARY) app.mouseButton(2, !!(buttons & BTN_SECONDARY));
      held = buttons;
    }, capture(name, mount) {
      if (name !== "exit" && name !== "clean-entry") return;
      due = h.world.tick + 1; shot = name; id = mount;
    }, run(ms) {
      h.run(ms, now => {
        const p = app.frame(now, w, height);
        if (!p) return;
        if (due >= 0 && h.world.tick >= due) {
          due = -1; caught.push(shot);
          raster.render(p);
          let low = height, high = -1, n = 0;
          for (let i = 0; i < w * height; i++) if (raster.pickKind[i] === PICK_ENTITY && raster.pickId[i] === id) {
            const y = Math.floor(i / w);
            low = Math.min(low, y); high = Math.max(high, y); n++;
          }
          if (shot === "exit") {
            expect(app.hud.crossY).toBeGreaterThan(0); expect(app.hud.crossY).toBeLessThan(.45);
          }
          expect(n, shot).toBeGreaterThan(35);
          expect(low, shot).toBeGreaterThan(2); expect(high, shot).toBeLessThan(height - 3);
        } else if (p.uploads.length || p.drops.length) {
          const n = p.drawCount, tiles = p.tileCount;
          p.drawCount = p.tileCount = 0; raster.render(p); p.drawCount = n; p.tileCount = tiles;
        }
      });
    } };
  });
  expect(caught).toEqual(["exit", "clean-entry"]);
});

artTest("a shallow hard pull leaves the water smoothly for the rider and watcher", () => {
  const pack = corePack(), sample = new RemoteSample(), st = new AnimState();
  const views = [[], []] as { wet: boolean; nose: number; tick: number }[][];
  breachCourse({ depth: 4, angle: 80, runupTicks: 30 }, h => {
    const session = h.join("rider", {}, { manual: true }), app = new App(session, h.reg, pack);
    const watcher = h.join("watcher", { latencyMs: 60, jitterMs: 5, tcp: true }), cam = new Camera();
    const kind = h.reg.index.get("core:great_white_shark")!;
    let scene: Scene | undefined, held = 0;
    const record = (view: number, solved: Solved, names: readonly string[], tick: number, wet: boolean) => {
      const pos = solved.pos, front = names.indexOf("skull") * 3, back = names.indexOf("caudal_upper") * 3;
      const nose = Math.atan2(pos[front + 1]! - pos[back + 1]!, Math.hypot(pos[front]! - pos[back]!, pos[front + 2]! - pos[back + 2]!)) * 180 / Math.PI;
      views[view]!.push({ wet, tick, nose });
    };
    return { session, input(yaw, pitch, buttons) {
      app.controls.yaw = yaw; app.controls.pitch = pitch;
      if ((buttons ^ held) & BTN_ROLL) app.key("KeyC", !!(buttons & BTN_ROLL));
      if ((buttons ^ held) & BTN_SECONDARY) app.mouseButton(2, !!(buttons & BTN_SECONDARY));
      held = buttons;
    }, run(ms) {
      h.run(ms, now => {
        app.frame(now, 320, 180);
        const own = app.scene?.own, mount = session.driving;
        if (!own || own.kind !== kind || mount < 0 || !watcher.world) return;
        const ch = app.scene!.characters, rig = ch.creature(kind)!.rig, solved = ch.drawnPose(mount, kind, own.tick);
        if (solved) record(0, solved, rig.names, own.tick, own.state.mode === MODE_SWIM);
        watcher.sampleRemote(sample);
        const i = sample.id.subarray(0, sample.count).indexOf(mount);
        if (i < 0) return;
        scene ??= new Scene(watcher.world, h.reg, pack);
        cam.x = sample.x[i]!; cam.y = sample.y[i]! + 1; cam.z = sample.z[i]! - 12; cam.aspect = 16 / 9;
        scene.now = now; scene.viewHeight = 180; scene.build(cam, sample); sample.pose(st, i);
        const remote = scene.characters.drawnPose(mount, kind, sample.tick);
        if (remote) record(1, remote, rig.names, sample.tick, st.mode === MODE_SWIM);
      });
    } };
  });
  for (const frames of views) {
    const exit = frames.findIndex((frame, i) => i > 0 && frames[i - 1]!.wet && !frame.wet);
    expect(exit).toBeGreaterThan(2);
    expect(frames[exit - 1]!.nose).toBeGreaterThan(35);
    const edge = frames.filter(f => Math.abs(f.tick - frames[exit]!.tick) <= 2);
    for (let i = 1; i < edge.length; i++) {
      expect(Math.abs(edge[i]!.nose - edge[i - 1]!.nose)).toBeLessThan(10);
    }
  }
});

artTest("the camera follows a diving Baryonyx below the surface without moving aim", () => {
  const pack = corePack(), h = new Harness({}, 1, 60, { dev: true, map: pond().map!, clips: pack.clips, rigs: pack.header.rigs });
  try {
    const s = h.join("diver", {}, { manual: true }), app = new App(s, h.reg, pack);
    app.steer = true;
    const run = (ms: number) => h.run(ms, now => { app.frame(now, 640, 360); });
    run(400);
    const e = h.host.spawnCreature("core:baryonyx", 128, 131, 30);
    const owner = h.host.records.byPid.get(h.client(s)!.pid!)!;
    const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
    rec.team = owner.team;
    rec.saddle = h.reg.index.get("core:saddle_baryonyx")!;
    h.host.refreshBody(rec);
    expect(h.host.riding.mount(h.client(s)!, e)).toBe(0);
    app.controls.yaw = 0;
    run(400);
    app.controls.pitch = -.75;
    app.key("KeyW", true);
    app.key("ShiftLeft", true);
    run(2550);
    expect(s.driving).toBe(e);
    expect(s.own.mode).toBe(MODE_SWIM);
    expect(s.own.y).toBeCloseTo(-4, 1);
    expect(app.cam.y).toBeLessThan(0);
    expect(app.controls.pitch).toBe(-.75);
  } finally { h.host.shutdown(); }
});

artTest("the whale camera follows a steep dive under water and clears the flukes", () => {
  const pack = corePack(), map = writeMap(flatMap(4, { seaLevel: 20 }));
  const h = new Harness({}, 1, 60, { dev: true, map, clips: pack.clips, rigs: pack.header.rigs });
  try {
    const s = h.join("diver", {}, { manual: true }), app = new App(s, h.reg, pack);
    app.steer = true;
    const run = (ms: number) => h.run(ms, now => { app.frame(now, 640, 360); });
    run(400);
    const e = h.host.spawnCreature("core:basilosaurus", 128, 128, 30, "admin", 17.2);
    const owner = h.host.records.byPid.get(h.client(s)!.pid!)!;
    const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
    rec.team = owner.team;
    rec.saddle = h.reg.index.get("core:saddle_basilosaurus")!;
    h.host.refreshBody(rec);
    h.world.ents.setPosition(h.ent(s), 125, 18.55, 128);
    expect(h.host.riding.mount(h.client(s)!, e)).toBe(0);
    app.controls.yaw = 0;
    run(1400);
    expect(app.cam.y).toBeGreaterThan(20);
    app.controls.pitch = -.68;
    app.key("KeyW", true);
    run(2400);
    expect(s.driving).toBe(e);
    expect(s.own.mode).toBe(MODE_SWIM);
    expect(s.own.y).toBeLessThan(12);
    expect(app.cam.y).toBeLessThan(19);
    expect(app.cam.y).toBeGreaterThan(s.own.y + 2);
    expect(app.controls.pitch).toBe(-.68);
  } finally { h.host.shutdown(); }
});
