// The rider's view while its mount holds the greatsword, and what a pad feels of its blows (planning/workstreams/
// greatsword.md, "Second pass: the rider's view, the panel and rumble"): further back and higher than the plain riding
// view, eased in on a lift and out on a drop, and a rumble as the finisher bites the ground.

import { expect, test } from "bun:test";
import type { PadSample } from "../../client/core/gamepad.ts";
import { FOLLOW, WIELD_VIEW, crownsInTheWay, through } from "../../client/core/view/wield-view.ts";
import { glintTicks } from "../../client/core/wield-cuts.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { BTN_PRIMARY, BTN_USE } from "../../shared/sim/character.ts";
import { ACT_NONE, ACT_SWING } from "../../shared/sim/weapon.ts";
import { POWER_PERFECT, POWER_STEP } from "../../shared/sim/wield.ts";
import { lifted, swordPass } from "../fixtures/greatsword.ts";
import { windUp } from "../fixtures/sword-effects.ts";
import { camp, pilot, screen, until } from "../kit/kit.ts";
import type { Screen } from "../kit/screen.ts";

/** Where the camera stands from the mount as it is drawn: metres from its feet, and up; and radians it looks down. */
function framing(view: Screen): { far: number; up: number; down: number } {
  const cam = view.app.cam, own = view.app.director.own;
  return { far: Math.hypot(cam.x - own.x, cam.y - own.y, cam.z - own.z), up: cam.y - own.y, down: -cam.pitch };
}

/** The most a framing moved in one frame of `seen`, in metres, and its whole way from first to last. */
function steps(seen: { far: number; up: number }[]): { most: number; way: number } {
  let most = 0;
  for (let k = 1; k < seen.length; k++) most = Math.max(most, Math.hypot(seen[k]!.far - seen[k - 1]!.far, seen[k]!.up - seen[k - 1]!.up));
  return { most, way: Math.hypot(seen.at(-1)!.far - seen[0]!.far, seen.at(-1)!.up - seen[0]!.up) };
}

test("the view rises as the sword is lifted and comes back as it drops, with no jump", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  let plain = { far: 0, up: 0, down: 0 };
  const { rex } = lifted(h, ada, () => {
    pilot(h, ada).pitch = -0.12;
    h.run(600);
    plain = framing(view);
  });
  // Each frame from the lift, which the use key's press has begun: where the camera stands, until the view has settled.
  const seen: { far: number; up: number; down: number }[] = [];
  h.run(1500, () => seen.push(framing(view)));
  expect(ada.mountHold).toBe(HOLD_WIELD);
  const wielding = seen.at(-1)!, lift = { most: steps(seen).most, way: steps([plain, wielding]).way };
  expect(wielding.far).toBeGreaterThan(plain.far + 2);
  expect(wielding.up).toBeGreaterThan(plain.up + 5);
  expect(wielding.down).toBeGreaterThan(plain.down + 0.25);
  // No frame takes more than a seventh of the way, so it eases rather than cuts.
  expect(lift.most).toBeLessThan(lift.way / 7);
  // The drop: back to the plain view, eased the same way.
  pilot(h, ada).buttons |= BTN_USE;
  seen.length = 0;
  seen.push(wielding);
  h.run(1500, () => seen.push(framing(view)));
  pilot(h, ada).buttons &= ~BTN_USE;
  expect(h.world.ents.hold[rex.e]).toBe(0);
  const dropped = seen.at(-1)!, drop = steps(seen);
  expect([dropped.far, dropped.up, dropped.down]).toEqual([expect.closeTo(plain.far, 0), expect.closeTo(plain.up, 0), expect.closeTo(plain.down, 1)]);
  expect(drop.most).toBeLessThan(drop.way / 7);
});

test("getting off a mount that holds its sword eases the view to the survivor's own", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  lifted(h, ada);
  h.run(1200);
  const cam = view.app.cam, was = [cam.x, cam.y, cam.z], steps: number[] = [];
  h.host.riding.dismount(h.client(ada)!);
  h.run(1200, () => {
    steps.push(Math.hypot(cam.x - was[0]!, cam.y - was[1]!, cam.z - was[2]!));
    was[0] = cam.x; was[1] = cam.y; was[2] = cam.z;
  });
  expect(ada.driving).toBe(-1);
  // Its longest step in a frame is a small part of the way it went.
  const way = steps.reduce((a, b) => a + b, 0);
  expect(way).toBeGreaterThan(5);
  expect(Math.max(...steps)).toBeLessThan(way / 6);
});

/** A pad that keeps what its motors were asked for. */
function rumblePad(asked: { strongMagnitude: number; weakMagnitude: number; duration: number }[]): PadSample {
  return {
    connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    vibrationActuator: { playEffect: (_type, params) => (asked.push(params), Promise.resolve()) },
  };
}

test("the finisher swings the view round and back, and its bite rumbles a pad", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada), asked: { strongMagnitude: number; weakMagnitude: number; duration: number }[] = [];
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  h.run(800);
  const ents = h.world.ents, pad = rumblePad(asked);
  for (const shake of [false, true]) {
    view.app.ui.settings.viewShake = shake;
    asked.length = 0;
    // The primary held runs the string to its finisher.
    pilot(h, ada).buttons |= BTN_PRIMARY;
    expect(until(h, () => ents.act[rex.e] === ACT_SWING && (ents.creaturePower[rex.e]! & POWER_STEP) === 3, 8)).toBe(true);
    pilot(h, ada).buttons &= ~BTN_PRIMARY;
    // How far the camera looks off the rider's look, the most and at the end: the finisher's kick and shake add a little.
    let most = 0;
    const off = (): number => Math.abs(Math.atan2(Math.sin(view.app.cam.yaw - view.app.controls.yaw), Math.cos(view.app.cam.yaw - view.app.controls.yaw)));
    h.run(3000, (now) => {
      view.app.gamepads([pad], now);
      most = Math.max(most, off());
    });
    expect(ents.act[rex.e]).toBe(ACT_NONE);
    expect([most, off()]).toEqual([expect.closeTo(WIELD_VIEW.turn, 1), expect.closeTo(0, 2)]);
    if (!shake) expect(asked).toEqual([]);
    else expect(asked.reduce((a, b) => Math.max(a, b.strongMagnitude), 0)).toBeCloseTo(0.7, 2);
  }
});

test("looking up raises the view by part of the look, so cuts are seen from above", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  lifted(h, ada);
  const pitchAt = (look: number): number => {
    pilot(h, ada).pitch = look;
    h.run(1000);
    return view.app.cam.pitch;
  };
  const level = pitchAt(0), up = pitchAt(0.45);
  // Before, the view at a look 0.45 up looked up past the level and the cuts were beams.
  expect(up - level).toBeCloseTo(WIELD_VIEW.rise * 0.45, 1);
  expect(up).toBeLessThan(-0.1);
});

test("a perfect sweep's view goes after its crescent and comes back", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  pilot(h, ada).pitch = 0;
  h.run(800);
  const rest = framing(view), arcs = view.app.scene!.swordArcs!, cam = view.app.cam, sweep = h.reg.wield[rex.rec.kind]!.actions.wield!.sweep!;
  windUp(h, ada, rex.e, glintTicks(sweep)[0]! + 2);
  expect(h.world.ents.creaturePower[rex.e]! & POWER_PERFECT).toBe(POWER_PERFECT);
  // Each frame: how wide the crescent's 6 m show on a view 900 pixels high while it flies, and how far the camera stands
  // from the Rex after it breaks; and the nearest the camera comes to being over the Rex.
  let flying = 0, last = 0, most = 0, behind = Infinity;
  const seen: { far: number; up: number }[] = [];
  h.run(3000, () => {
    if (arcs.crescents > 0) {
      flying++;
      const a = arcs.crescentAt, cp = Math.cos(cam.pitch);
      const depth = (a[0]! - cam.x) * Math.sin(cam.yaw) * cp + (a[1]! - cam.y) * Math.sin(cam.pitch) + (a[2]! - cam.z) * Math.cos(cam.yaw) * cp;
      last = (6 * 450) / (Math.tan(cam.fovY / 2) * depth);
    }
    if (flying > 0 && arcs.crescents === 0) most = Math.max(most, framing(view).far);
    behind = Math.min(behind, view.app.director.own.z - cam.z);
    seen.push(framing(view));
  });
  // As it breaks it is 160 pixels wide or more; from the view stood back for the sweep's ring it was about 100. The
  // camera stays behind the Rex, which faces north.
  expect(flying).toBeGreaterThan(5);
  expect(last).toBeGreaterThan(160);
  expect(behind).toBeGreaterThan(3);
  // After it the view never stands back for the ring again, and it comes back to the wield framing, eased.
  expect(most).toBeLessThan(rest.far + 1);
  const end = seen.at(-1)!;
  // The blade ends out the other side, where the pivot stands a little differently.
  expect([Math.abs(end.far - rest.far) < 1, Math.abs(end.up - rest.up) < 1]).toEqual([true, true]);
  expect(steps(seen).most).toBeLessThan(1.5);
});

test("a rider thrown off mid-follow keeps no zoom and thins no crown", async () => {
  const { h, ada } = camp({ screen: true });
  const view = screen(h, ada);
  await swordPass(h, view);
  const { rex } = lifted(h, ada);
  pilot(h, ada).pitch = 0;
  h.run(800);
  const cam = view.app.cam, plain = cam.fovY, sweep = h.reg.wield[rex.rec.kind]!.actions.wield!.sweep!;
  windUp(h, ada, rex.e, glintTicks(sweep)[0]! + 2);
  // Until the view has gone after the crescent and narrowed, with the crowns' point on the Rex.
  const followed = (): boolean => FOLLOW.zoom > 0.1;
  expect(until(h, followed, 4)).toBe(true);
  expect(Number.isNaN(through.x)).toBe(false);
  h.host.riding.dismount(h.client(ada)!);
  h.run(1500);
  expect(ada.driving).toBe(-1);
  expect([FOLLOW.zoom, Number.isNaN(through.x), Math.abs(cam.fovY - plain) < 1e-6]).toEqual([0, true, true]);
});

test("a crown between the raised view and its mount is thinned, most on the line", () => {
  // A palm 14 m high and 5 m across, three of them, in a chunk whose corner is at (-50, -50); the eye 17 m up and 11 m
  // behind the mount, which stands at the origin.
  const table = { high: Float32Array.of(14), side: Float32Array.of(5) }, cam = { x: 0, y: 17, z: -11 }, mount = { x: 0, y: 2.5, z: 0, round: 1 };
  const at = [[0, -6], [3.4, -6], [12, -6], [0, 6]];
  const places = new Float32Array(at.length * 5);
  at.forEach(([x, z], i) => places.set([x! + 50, 0, z! + 50], i * 5));
  const b = { minX: -50, maxX: 50, minZ: -50, maxZ: 50, places }, out = new Int32Array(8), share = new Float32Array(8);
  const n = crownsInTheWay(table, cam, mount, b, 0, at.length, 0, 1, -50 - cam.x, -cam.y, -50 - cam.z, out, share);
  // The one on the line is all but bare, the one beside it thinned less, and neither the far one nor one beyond the mount.
  expect([n, out[0], out[1]]).toEqual([2, 0, 1]);
  expect(share[0]).toBeLessThan(0.15);
  expect([share[1]! > share[0]!, share[1]! < 1]).toEqual([true, true]);
  // With no mount to see, nothing is thinned.
  expect(crownsInTheWay(table, cam, { ...mount, x: Number.NaN }, b, 0, at.length, 0, 1, -50 - cam.x, -cam.y, -50 - cam.z, out, share)).toBe(0);
});
