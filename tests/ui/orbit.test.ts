import { expect, test } from "bun:test";
import { ORBIT_FAR, ORBIT_NEAR, ORBIT_NOTCH, Orbit, rig, type OrbitRig } from "../../client/core/orbit.ts";
import { CHASE_DOWN, CHASE_UP, EASE_MS, ORBIT_BACK, Viewpoint } from "../../client/core/viewpoint.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { HIT_NONE, castWorld } from "../../shared/world/ray.ts";
import { flatWorld } from "../fixtures/world.ts";
import "../../client/core/led-late.ts";
import { BEHIND_PITCH, STILL_MS, TAKE_CLEAR } from "../../client/core/led-late.ts";
import { dronesOf } from "../../client/core/ee-drones.ts";
import { LOOK_SPEED } from "../../client/core/controls.ts";
import { KEY_ZONE_LOOK } from "../../client/core/touch.ts";
import * as touch from "../../client/core/ui/touch.ts";
import { handleIndex } from "../../shared/ids.ts";
import { BTN_PRIMARY, MF_LED } from "../../shared/sim/character.ts";
import { camp, screen, resize, tap as press } from "../kit/kit.ts";

const at = (yaw: number, pitch: number, back = 0, side = 0, rise = 0): OrbitRig => ({ yaw, pitch, back, side, rise });
const same = (a: OrbitRig, b: OrbitRig): void => {
  for (const k of ["yaw", "pitch", "back", "side", "rise"] as const) expect(a[k]).toBeCloseTo(b[k], 12);
};

test("the orbit's camera sits on its bearing at its distance from the pivot and looks at it", () => {
  const vp = new Viewpoint(), cam = new Camera(), out = [0, 0, 0];
  for (const [yaw, pitch, back] of [[0, 0, 3.4], [1.2, -.6, 5], [-2.5, .9, 1.5], [7, CHASE_DOWN, 10]] as const) {
    vp.placeRig(cam, null, 10, 2, 10, at(yaw, pitch, back));
    expect(cam.x).toBeCloseTo(10 - Math.sin(yaw) * Math.cos(pitch) * back, 9);
    expect(cam.y).toBeCloseTo(2 - Math.sin(pitch) * back, 9);
    expect(cam.z).toBeCloseTo(10 - Math.cos(yaw) * Math.cos(pitch) * back, 9);
    expect([cam.yaw, cam.pitch, cam.roll]).toEqual([yaw, pitch, 0]);
    cam.update();
    expect(cam.project(10, 2, 10, out)).toBe(true);
    // The view's matrix is single precision.
    expect(out[0]!).toBeCloseTo(.5, 5);
    expect(out[1]!).toBeCloseTo(.5, 5);
    expect(out[2]!).toBeCloseTo(back, 4);
  }
  // The player's own view through the same rig is exactly the place it always had.
  const a = new Camera(), b = new Camera(), w = flatWorld();
  vp.thirdPerson = true;
  vp.place(a, w, 64, 1.62, 64, .4, -.3);
  vp.placeRig(b, w, 64, 1.62, 64, vp.own(rig(), .4, -.3));
  expect([b.x, b.y, b.z, b.yaw, b.pitch]).toEqual([a.x, a.y, a.z, a.yaw, a.pitch]);
});

test("the orbit keeps its pitch to the chase camera's limits and its distance to its shares, and looks one to one", () => {
  const o = new Orbit(), view = at(.3, -.2);
  expect(o.place(view, ORBIT_BACK, 16)).toBeNull();
  // Off, it takes neither look nor wheel.
  o.look(1, 1);
  expect(o.wheel(1)).toBe(false);
  expect([o.yaw, o.pitch, o.zoom]).toEqual([0, 0, 1]);
  o.set(true);
  const first = o.place(view, ORBIT_BACK, 16)!;
  // Its first frame is the view it came from; it then swings round to face the body as it pulls back.
  same(first, view);
  expect(o.yaw).toBeCloseTo(.3 + Math.PI, 12);
  // Looking during the swing is one to one: a twin that is not looked with differs by the look alone.
  const twin = new Orbit();
  twin.set(true);
  twin.place(view, ORBIT_BACK, 16);
  o.look(.25, 0);
  expect(o.place(view, ORBIT_BACK, 16)!.yaw - twin.place(view, ORBIT_BACK, 16)!.yaw).toBeCloseTo(.25, 12);
  o.look(0, 10);
  expect(o.pitch).toBe(CHASE_UP);
  o.look(0, -10);
  expect(o.pitch).toBe(CHASE_DOWN);
  for (let i = 0; i < 40; i++) o.place(view, ORBIT_BACK, 16);
  expect(o.shown.back).toBeCloseTo(ORBIT_BACK, 9);
  // A notch is a fixed share; a flung wheel moves at most three notches an event; the shares bound it either way.
  expect(o.wheel(1)).toBe(true);
  expect(o.zoom).toBeCloseTo(ORBIT_NOTCH, 12);
  o.wheel(-1);
  o.wheel(100);
  expect(o.zoom).toBeCloseTo(ORBIT_NOTCH ** 3, 12);
  for (let i = 0; i < 20; i++) o.wheel(100);
  expect(o.zoom).toBe(ORBIT_FAR);
  for (let i = 0; i < 20; i++) o.wheel(-100);
  expect(o.zoom).toBe(ORBIT_NEAR);
  expect(o.wheel(NaN)).toBe(false);
  // The shown distance follows the wheel within a few frames, no frame taking a fifth of the way.
  let last = o.place(view, ORBIT_BACK, 16)!.back;
  const way = last - ORBIT_BACK * ORBIT_NEAR;
  for (let i = 0; i < 30; i++) {
    const back = o.place(view, ORBIT_BACK, 16)!.back;
    expect(Math.abs(back - last)).toBeLessThan(way / 5);
    last = back;
  }
  expect(last).toBeCloseTo(ORBIT_BACK * ORBIT_NEAR, 2);
});

test("the orbit starts and ends without a jump, ends on the view the player has, and a press mid-ease turns it round smoothly", () => {
  const o = new Orbit(), third = at(1, .1, 3.4, .55, .25);
  o.set(true);
  const step = (view: OrbitRig): OrbitRig => ({ ...o.place(view, ORBIT_BACK, 16)! });
  let prev = step(third);
  same(prev, third);
  const jump = (a: OrbitRig, b: OrbitRig): number => Math.max(Math.abs(Math.atan2(Math.sin(a.yaw - b.yaw), Math.cos(a.yaw - b.yaw))), Math.abs(a.pitch - b.pitch), Math.abs(a.back - b.back), Math.abs(a.side - b.side), Math.abs(a.rise - b.rise));
  // Half a turn round within the ease, at most a quarter radian a frame at 60 frames a second.
  for (let i = 0; i < 30; i++) {
    const now = step(third);
    expect(jump(now, prev)).toBeLessThan(.25);
    prev = now;
  }
  // Settled: facing the body, centred on it, at third person's distance.
  expect(prev.yaw).toBeCloseTo(1 + Math.PI, 9);
  expect(prev.side).toBeCloseTo(0, 9);
  expect(prev.rise).toBeCloseTo(0, 9);
  expect(prev.back).toBeCloseTo(3.4, 9);
  // Swung a little further round and down, then let go: the camera swings back the short way, nearly half a turn,
  // and lands on the view.
  o.look(-.2, -.4);
  prev = step(third);
  o.set(false);
  let frames = 0;
  while (o.inUse) {
    const shown = o.place(third, ORBIT_BACK, 16);
    if (!shown) break;
    expect(jump(shown, prev)).toBeLessThan(.25);
    prev = { ...shown };
    frames++;
  }
  expect(frames).toBe(Math.ceil(EASE_MS / 16) + 1);
  expect(prev).toEqual(third);
  expect(o.place(third, ORBIT_BACK, 16)).toBeNull();
  // Pressed again halfway back, the orbit starts from where the camera is, not from the view.
  o.set(true);
  step(third);
  o.look(2, 0);
  for (let i = 0; i < 40; i++) step(third);
  o.set(false);
  for (let i = 0; i < 10; i++) prev = step(third);
  o.set(true);
  const again = step(third);
  expect(jump(again, prev)).toBeLessThan(1e-9);
  expect(o.yaw).toBeCloseTo(prev.yaw + Math.PI, 12);
  // Cut by a forced view, the orbit is done at once.
  o.cut();
  expect([o.on, o.inUse, o.place(third, ORBIT_BACK, 16)]).toEqual([false, false, null]);
  // A change of what it goes round cuts it; following the same subject does not.
  o.set(true);
  expect(o.follow(5)).toBe(true);
  o.set(true);
  expect(o.follow(5)).toBe(false);
  expect(o.on).toBe(true);
});

test("the orbit is pulled in by a wall and by the ground as third person is, and never crosses them while easing", () => {
  const w = flatWorld(), vp = new Viewpoint(), cam = new Camera();
  vp.placeRig(cam, w, 64, 1.62, 64, at(0, 0, 3.4));
  expect(Math.hypot(cam.x - 64, cam.y - 1.62, cam.z - 64)).toBeCloseTo(3.4, 9);
  // A wall a metre behind: the camera behind the body is drawn in short of it, and in front it is not.
  w.structs.add(w.kind("core:wall"), 64, 1.5, 62.9, 0, 0, 1);
  vp.placeRig(cam, w, 64, 1.62, 64, at(0, 0, 3.4));
  expect(Math.hypot(cam.x - 64, cam.y - 1.62, cam.z - 64)).toBeLessThan(.9);
  expect(cam.z).toBeGreaterThan(63);
  vp.placeRig(cam, w, 64, 1.62, 64, at(Math.PI, 0, 3.4));
  expect(Math.hypot(cam.x - 64, cam.y - 1.62, cam.z - 64)).toBeCloseTo(3.4, 9);
  // Far out on the wheel and looking up from under the body, the ground stops it above itself.
  vp.placeRig(cam, w, 64, 1.62, 70, at(0, CHASE_UP, 3.4 * ORBIT_FAR));
  expect(cam.y).toBeGreaterThan(.2);
  expect(cam.y).toBeLessThan(1.62);
  // Orbiting out of first person and round the wall's end, nothing solid is ever between the eye and the camera.
  const o = new Orbit(), eye = at(0, -.1);
  vp.thirdPerson = false;
  vp.place(cam, w, 64, 1.62, 64, 0, -.1, 16);
  o.set(true);
  let behind = 0;
  for (let t = 0; t < 1500; t += 16) {
    vp.placeRig(cam, w, 64, 1.62, 64, o.place(eye, ORBIT_BACK, 16)!, 16);
    const dx = cam.x - 64, dy = cam.y - 1.62, dz = cam.z - 64, d = Math.hypot(dx, dy, dz);
    if (d > 1e-6) expect(castWorld(w, 64, 1.62, 64, dx / d, dy / d, dz / d, d)).toBe(HIT_NONE);
    if (cam.z < 62.9) behind++;
    o.look(.03, 0);
  }
  expect(behind).toBeGreaterThan(0);
});

test("a cut orbit turns the camera back with the position ease between views, and nothing else does", () => {
  const vp = new Viewpoint(), cam = new Camera();
  // On foot, orbiting to face the body; then a seat is taken and the chase view looks the other way.
  vp.placeRig(cam, null, 10, 1.62, 10, at(2.8, -.3, 3.4), 16);
  vp.turn();
  vp.placeVehicle(cam, null, 10, 2.5, 10, 0, 0, 0, 0, 16, false, { vx: 0, vy: 0, vz: 0, id: 7, boom: 5 });
  expect(Math.abs(cam.yaw - 2.8)).toBeLessThan(.05);
  let last = cam.yaw;
  for (let t = 16; t < EASE_MS + 32; t += 16) {
    vp.placeVehicle(cam, null, 10, 2.5, 10, 0, 0, 0, 0, 16, false, { vx: 0, vy: 0, vz: 0, id: 7, boom: 5 });
    expect(Math.abs(cam.yaw - last)).toBeLessThan(.3);
    last = cam.yaw;
  }
  expect(cam.yaw).toBe(0);
  // Getting off without an orbit cut keeps today's ease: the position eases, the bearing is the look's at once.
  vp.place(cam, null, 12, 1.62, 10, 1, 0, 16);
  expect(cam.yaw).toBe(1);
});

test("a start told to begin clear of the eye is that far back on its first frame, and one from further back is as it was", () => {
  // From the eye: the camera would ease out through the head. Begun 1.2 m back, its first frame is there, and it eases on.
  const o = new Orbit();
  o.set(true, 0, 1.2);
  const first = { ...o.place(at(0.3, -0.1), ORBIT_BACK, 16)! };
  same(first, at(0.3, -0.1, 1.2));
  expect(o.place(at(0.3, -0.1), ORBIT_BACK, 16)!.back).toBeGreaterThan(1.2);
  for (let k = 0; k < 40; k++) o.place(at(0.3, -0.1), ORBIT_BACK, 16);
  expect(o.shown.back).toBeCloseTo(ORBIT_BACK, 9);
  // From over the shoulder, further back than that already, the start is where the camera is.
  const behind = new Orbit();
  behind.set(true, 0, 1.2);
  expect(behind.place(at(0.3, -0.1, ORBIT_BACK, 0.55, 0.25), ORBIT_BACK, 16)!.back).toBe(ORBIT_BACK);
});

test("led, the camera starts clear of the body, comes behind its heading while the mouse is still, and is the mouse's when it moves", () => {
  const { h, ada, at: from } = camp({ screen: true, cheats: false });
  try {
    const view = screen(h, ada), app = view.app, c = app.controls, orbit = app.orbit, own = () => app.scene!.own!;
    const off = (): number => Math.abs(Math.atan2(Math.sin(orbit.yaw - own().yaw), Math.cos(orbit.yaw - own().yaw)));
    // From the eye, looking north; sent a hundred metres east, a quarter turn from the look.
    press(h, view, "KeyV");
    c.yaw = 0; c.pitch = 0;
    h.run(600);
    expect([app.view.thirdPerson, own().firstPerson, orbit.on]).toEqual([false, true, false]);
    ada.text(`ee go ${from.x + 100} ${from.z}`);
    // From the first frame the orbit has the camera it is outside the body, which is drawn whole: no frame looks through it.
    let frames = 0, near = Infinity;
    h.run(500, () => {
      if (!orbit.on) return;
      frames++;
      near = Math.min(near, Math.hypot(app.cam.x - own().x, app.cam.z - own().z));
      expect(own().firstPerson).toBe(false);
    });
    expect(frames).toBeGreaterThan(10);
    expect(near).toBeGreaterThan(TAKE_CLEAR - 0.2);
    // The mouse is still: in about a second the camera is behind the way the body heads, looking a little down on it.
    h.run(1500);
    expect((ada.own.mflags & MF_LED) !== 0).toBe(true);
    expect(off()).toBeLessThan(0.12);
    expect(Math.abs(orbit.pitch - BEHIND_PITCH)).toBeLessThan(0.03);
    // The input carries the camera's look, so a key that takes over goes into the screen.
    expect([c.yaw, c.pitch]).toEqual([orbit.yaw, orbit.pitch]);
    // The mouse moves: the camera is where it put it, and stays there while it has not been still long.
    app.look(-900, 0);
    h.run(100);
    const left = orbit.yaw;
    expect(off()).toBeGreaterThan(0.5);
    h.run(STILL_MS - 300);
    expect(orbit.yaw).toBe(left);
    // Still again for two seconds, it goes back behind.
    h.run(300 + 1500);
    expect(off()).toBeLessThan(0.12);
    // Taken back with W, the view is from the eye again at once, and the orbit is over.
    app.key("KeyW", true);
    h.run(500);
    app.key("KeyW", false);
    expect([(ada.own.mflags & MF_LED) !== 0, orbit.on, orbit.inUse, own().firstPerson]).toEqual([false, false, false, true]);
    expect(Math.hypot(app.cam.x - own().x, app.cam.z - own().z)).toBeLessThan(0.5);
  } finally {
    h.host.shutdown();
  }
});

test("Sir. EE opens his menu under a cursor, the crosshair or a tap", () => {
  const { h, ada } = camp({ screen: true, cheats: false });
  try {
    const view = screen(h, ada), { app } = view, { ui, cam, controls } = app;
    h.say(ada, "ee call");
    h.run(1100);
    const d = dronesOf(ada).of(handleIndex(ada.ownHandle))!, on: number[] = [];
    expect(cam.project(d.x, d.y, d.z, on)).toBe(true);
    app.key("KeyI", true);
    ui.clickWorld(on[0], on[1]);
    expect(ui.opened("ee")).toBe(false);
    app.key("KeyI", false);
    app.key("Escape", true);
    app.key("KeyH", true);
    expect(ui.inspect).toBe(true);
    ui.clickWorld(on[0], on[1]);
    expect([ui.opened("ee"), ui.wantsPointerLock]).toEqual([true, false]);
    app.key("KeyH", false);
    ui.clickWorld(on[0], on[1]);
    expect([ui.opened("ee"), ui.wantsPointerLock]).toEqual([false, true]);

    // Turn the eye to the drone before he can follow the camera around.
    press(h, view, "KeyV");
    h.run(800);
    const x = d.x - cam.x, y = d.y - cam.y, z = d.z - cam.z;
    app.look((cam.yaw - Math.atan2(x, z)) / LOOK_SPEED, (cam.pitch - Math.atan2(y, Math.hypot(x, z))) / LOOK_SPEED);
    h.run(20);
    app.mouseButton(0, true);
    expect([ui.opened("ee"), ui.wantsPointerLock, controls.buttons & BTN_PRIMARY]).toEqual([true, false, 0]);
    app.mouseButton(0, false);
    press(h, view, "Escape");

    ui.layer = touch;
    ui.inputDevice = 2;
    resize(h, view, 844, 390);
    h.run(600);
    expect(cam.project(d.x, d.y, d.z, on)).toBe(true);
    expect(on[0]).toBeGreaterThan(0.5);
    const u = on[0]! * ui.frame.width, v = on[1]! * ui.frame.height;
    app.pointer(0, KEY_ZONE_LOOK, u, v, 0, 1);
    expect(ui.opened("ee")).toBe(false);
    app.pointer(1, KEY_ZONE_LOOK, u, v, 0, 1);
    expect([ui.opened("ee"), app.touch.pendingPrimary, controls.buttons & BTN_PRIMARY]).toEqual([true, false, 0]);
  } finally {
    h.host.shutdown();
  }
});
