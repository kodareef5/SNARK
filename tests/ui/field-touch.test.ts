import { expect, test } from "bun:test";
import { HudModel } from "../../client/core/hud.ts";
import { KEY_TOUCH_BUTTON, KEY_ZONE_LOOK, KEY_ZONE_MOVE, T_ATTACK, T_AIM, T_MORE, T_SHIFT, T_STANCE, T_SIC, TouchPlay, type TouchTarget } from "../../client/core/touch.ts";
import { UiFrame } from "../../client/core/ui/nodes.ts";
import { touchControls, touchZones } from "../../client/core/ui/touch.ts";

function rig() {
  const edges: string[] = [];
  const target: TouchTarget = {
    move: (x, z) => edges.push(`move ${x} ${z}`),
    look: (x, y) => edges.push(`look ${x} ${y}`),
    key: (key, down) => edges.push(`${key} ${down}`),
    mouse: (button, down) => edges.push(`mouse ${button} ${down}`),
    cancelPrimary: () => edges.push("cancel"),
  };
  const touch = new TouchPlay();
  const pointer = (kind: number, key: number, x: number, y: number, finger: number, ms: number) => {
    touch.pointer(kind, key, x, y, finger, ms, target, 1);
  };
  return { touch, edges, pointer, target };
}

test("Floating contacts appear under the player’s fingers and vanish on lift", () => {
  const { touch, pointer } = rig(), frame = new UiFrame(), hud = new HudModel();
  const samples: string[] = [];
  frame.icons = { place: (_n, id) => { samples.push(id); return true; } };
  const draw = () => {
    samples.length = 0;
    frame.begin(16 / 9);
    touchZones(frame, touch);
    touchControls(frame, touch, hud, "foot", 0, frame.height, 0);
    return [...samples];
  };
  touch.floatingPad = true;
  expect(draw()).toEqual([]);
  expect(frame.find(KEY_ZONE_MOVE)!.w).toBe(frame.width / 2);
  expect(frame.find(KEY_ZONE_LOOK)!.x).toBe(frame.width / 2);
  expect(frame.find(KEY_TOUCH_BUTTON + T_ATTACK)).toBeNull();
  hud.hotbar = [{ id: "core:stone_pick", label: "Pick", number: "", tint: 0 }];
  hud.held = 0;
  pointer(0, KEY_ZONE_MOVE, 200, 240, 7, 0);
  pointer(0, KEY_ZONE_LOOK, 750, 320, 8, 0);
  expect(draw()).toEqual(["ui:glass-touch-move", "ui:glass-touch-knob", "ui:glass-touch-look-lit", "core:stone_pick"]);
  pointer(2, KEY_ZONE_LOOK, 782, 330, 8, 60);
  expect(draw()).toContain("ui:glass-touch-look");
  expect([touch.actionX, touch.actionY]).toEqual([782, 330]);
  pointer(3, KEY_ZONE_LOOK, 782, 330, 8, 70);
  expect(draw()).toEqual(["ui:glass-touch-move", "ui:glass-touch-knob"]);
  pointer(1, KEY_ZONE_MOVE, 200, 240, 7, 90);
  expect(draw()).toEqual([]);
});

test("Only a completed field tap dismisses a panel and consumes the world action", () => {
  const { touch, pointer, target, edges } = rig();
  const taps: number[] = [];
  target.tapWorld = finger => { taps.push(finger); return true; };
  pointer(0, KEY_ZONE_MOVE, 100, 100, 1, 0);
  pointer(2, KEY_ZONE_MOVE, 130, 100, 1, 20);
  pointer(2, KEY_ZONE_MOVE, 100, 100, 1, 40);
  pointer(1, KEY_ZONE_MOVE, 100, 100, 1, 50);
  pointer(0, KEY_ZONE_LOOK, 600, 250, 2, 100);
  pointer(3, KEY_ZONE_LOOK, 600, 250, 2, 130);
  expect(taps).toEqual([]);
  pointer(0, KEY_ZONE_MOVE, 100, 100, 3, 200);
  pointer(1, KEY_ZONE_MOVE, 100, 100, 3, 240);
  pointer(0, KEY_ZONE_LOOK, 600, 250, 4, 300);
  pointer(1, KEY_ZONE_LOOK, 600, 250, 4, 340);
  expect(taps).toEqual([3, 4]);
  expect(touch.pendingPrimary).toBe(false);
  expect(edges.some(edge => edge.startsWith("mouse"))).toBe(false);
});

test("A quick right tap uses the held tool through one input sample", () => {
  const { touch, pointer, target, edges } = rig();
  pointer(0, KEY_ZONE_LOOK, 730, 280, 1, 0);
  pointer(2, KEY_ZONE_LOOK, 734, 283, 1, 20);
  expect(edges).toEqual([]);
  pointer(1, KEY_ZONE_LOOK, 734, 283, 1, 30);
  expect(edges).toEqual(["mouse 0 true"]);
  touch.sampled(target);
  touch.sampled(target);
  pointer(1, KEY_ZONE_LOOK, 734, 283, 1, 50);
  expect(edges).toEqual(["mouse 0 true", "mouse 0 false"]);
});

test("A right drag, a long press and a canceled touch cannot use a tool", () => {
  const { touch, pointer, target, edges } = rig();
  touch.width = 844; touch.height = 390;
  pointer(0, KEY_ZONE_LOOK, 500, 280, 1, 0);
  pointer(2, KEY_ZONE_LOOK, 200, 280, 1, 10);
  pointer(2, KEY_ZONE_LOOK, 500, 280, 1, 20);
  pointer(1, KEY_ZONE_LOOK, 500, 280, 1, 30);
  expect(edges.filter(s => s.startsWith("look"))).toHaveLength(2);
  pointer(0, KEY_ZONE_LOOK, 500, 280, 1, 100);
  pointer(1, KEY_ZONE_LOOK, 500, 280, 1, 630);
  pointer(0, KEY_ZONE_LOOK, 500, 280, 1, 700);
  pointer(3, KEY_ZONE_LOOK, 500, 280, 1, 720);
  pointer(0, KEY_ZONE_LOOK, 843, 280, 1, 730);
  pointer(1, KEY_ZONE_LOOK, 845, 280, 1, 740);
  touch.sampled(target);
  expect(edges.filter(s => s.startsWith("mouse"))).toEqual([]);
});

test("Opening a modal releases walking and discards an armed field contact", () => {
  const { touch, pointer, target, edges } = rig();
  touch.floatingPad = true;
  pointer(0, KEY_ZONE_MOVE, 50, 150, 1, 0);
  pointer(2, KEY_ZONE_MOVE, 50, 80, 1, 50);
  pointer(0, KEY_ZONE_LOOK, 500, 280, 2, 100);
  touch.frame(110, 0, target, false);
  pointer(1, KEY_ZONE_LOOK, 500, 280, 2, 140);
  expect([touch.stick, touch.action]).toEqual([false, false]);
  expect(edges).toEqual(["move 0 1", "ShiftLeft true", "move 0 0", "ShiftLeft false"]);
});

test("Canceling a held attack or stance releases it without committing", () => {
  const { touch, pointer, target, edges } = rig();
  pointer(0, KEY_TOUCH_BUTTON + T_ATTACK, 670, 380, 1, 0);
  pointer(3, KEY_TOUCH_BUTTON + T_ATTACK, 670, 380, 1, 100);
  pointer(0, KEY_TOUCH_BUTTON + T_STANCE, 640, 380, 2, 100);
  pointer(3, KEY_TOUCH_BUTTON + T_STANCE, 640, 380, 2, 180);
  for (const button of [T_AIM, T_MORE, T_SHIFT, T_SIC]) {
    pointer(0, KEY_TOUCH_BUTTON + button, 640, 380, 2, 200);
    pointer(3, KEY_TOUCH_BUTTON + button, 640, 380, 2, 240);
    pointer(0, KEY_TOUCH_BUTTON + button, 640, 380, 2, 250);
    pointer(2, KEY_TOUCH_BUTTON + button, 680, 380, 2, 260);
    pointer(1, KEY_TOUCH_BUTTON + button, 640, 380, 2, 280);
  }
  touch.sampled(target);
  expect(touch.aiming || touch.more || touch.shifted).toBe(false);
  expect(edges).toEqual(["mouse 0 true", "cancel"]);
});


test("The fixed pad stays under the left thumb across drags and device rotations", () => {
  const { touch, pointer, edges } = rig(), frame = new UiFrame(), hud = new HudModel();
  const art: string[] = [];
  frame.icons = { place: (_node, id) => { art.push(id); return true; } };
  for (const [w, h] of [[390, 844], [844, 390]]) {
    frame.begin(w / h, h);
    frame.unit = 1;
    frame.left = 24; frame.bottom = 16;
    touchZones(frame, touch);
    touchControls(frame, touch, hud, "foot", 0, frame.height, 0);
    expect(art.splice(0)).toEqual(["ui:glass-touch-move", "ui:glass-touch-knob"]);
    const x = touch.stickX, y = touch.stickY;
    expect(x - touch.padRadius).toBeGreaterThan(frame.left);
    expect(y + touch.padRadius).toBeLessThan(h - frame.bottom);
    pointer(0, KEY_ZONE_MOVE, x, y, 1, 0);
    pointer(2, KEY_ZONE_MOVE, x, y - 110, 1, 40);
    expect([touch.stickX, touch.stickY, touch.knobY]).toEqual([x, y, -touch.padTravel]);
    expect(edges).toContain("move 0 1");
    pointer(1, KEY_ZONE_MOVE, x, y - 110, 1, 65);
    expect([touch.stick, touch.knobY, touch.stickX, touch.stickY]).toEqual([false, 0, x, y]);
    edges.length = 0;
    pointer(0, KEY_ZONE_MOVE, x, y - 120, 2, 100);
    pointer(2, KEY_ZONE_MOVE, x, y, 2, 125);
    pointer(1, KEY_ZONE_MOVE, x, y, 2, 150);
    expect(edges).toEqual([]);
  }
});

test("Pad travel sets full speed in CSS pixels in either mode", () => {
  for (const floating of [false, true]) {
    const { touch, target, edges } = rig();
    touch.floatingPad = floating;
    touch.padTravel = 50;
    touch.stickX = touch.stickY = 100;
    touch.pointer(0, KEY_ZONE_MOVE, 100, 100, 1, 0, target, .8);
    touch.pointer(2, KEY_ZONE_MOVE, 100, 100 - 27.5 / .8, 1, 10, target, .8);
    expect(edges.at(-1)).toBe("move 0 0.5");
    touch.pointer(2, KEY_ZONE_MOVE, 100, 100 - 50 / .8, 1, 30, target, .8);
    expect(edges.slice(-2)).toEqual(["move 0 1", "ShiftLeft true"]);
  }
});
