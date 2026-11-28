// The picture of a plasma bolt (client/core/plasma-flight.ts): from the muzzle of the gun that is drawn, in one straight
// line to where the shot ends, turning once when the end is found in flight.

import { expect, test } from "bun:test";
import { SOURCE_BODY, type Emitter, type ShotSource } from "../../client/core/emitters.ts";
import { BOLT_TRAIL_MS, BOLT_WIDE, Shots } from "../../client/core/shots.ts";
import type { Camera } from "../../client/core/render/camera.ts";
import type { Characters } from "../../client/core/render/characters.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import type { ClientSession, CombatEvent } from "../../client/core/session.ts";
import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import { EVENT_SHOT } from "../../shared/net/protocol.ts";
import { lookDirection } from "../../shared/world/ray.ts";
import { corePack } from "../fixtures/pack.ts";
import { Harness } from "../fixtures/net.ts";

type Vec = number[];
const sub = (a: Vec, b: Vec): Vec => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const dot = (a: Vec, b: Vec): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const length = (a: Vec): number => Math.hypot(a[0]!, a[1]!, a[2]!);
/** Metres from `p` to the line through `a` and `b`. */
function offLine(p: Vec, a: Vec, b: Vec): number {
  const ab = sub(b, a), ap = sub(p, a), t = dot(ap, ab) / dot(ab, ab);
  return length(sub(ap, [ab[0]! * t, ab[1]! * t, ab[2]! * t]));
}

interface Range { mine?: boolean; ended?: number; pistol?: boolean; gunDrawn?: boolean; pitch?: number; emitter?: (shots: Shots, ammo: number) => void }

/** One plasma round fired north from 20 m up, `pitch` wire units above level, seen by its shooter (`mine`) or by another. */
function range({ mine = true, ended = 0, pistol = false, gunDrawn = true, pitch = 0, emitter }: Range = {}) {
  const h = new Harness({}, 11), shots = new Shots(h.reg, corePack());
  const ammo = h.reg.index.get(pistol ? "core:plasma_charge" : "core:plasma_cell")!;
  const gun = h.reg.index.get(pistol ? "core:pistol_plasma" : "core:rifle_plasma")!;
  const shooter = mine ? -1 : 0;
  const speed = h.reg.ammoSpeed[ammo]!, reach = h.reg.ammoReach[ammo]!;
  const x = 200, y = h.world.hf.heightAt(x, 200) + 20, z = 200;
  const eye = [x, y, z], way = [0, 0, 0];
  lookDirection(0, pitch, way);
  const muzzle = [x + 0.24, y - 0.35, z + 0.65], axis = [0.06, 0.08, Math.sqrt(0.99)];
  const pack = corePack(), bolt = pack.meshIndex.get("core:plasma_bolt")!;
  const draws: { head: Vec; tail: Vec; wide: number }[] = [];
  const asked: ShotSource[] = [];
  const actors = {
    firedFrom: (source: ShotSource, which: number, at: Vec, barrel?: Vec) => {
      asked.push(source);
      expect([source.kind, source.id, source.own, source.ammo, source.x, source.y, source.z, which]).toEqual([SOURCE_BODY, shooter, mine, ammo, x, y, z, HELD_MUZZLE]);
      if (!gunDrawn) return false;
      at.splice(0, 3, ...muzzle);
      barrel?.splice(0, 3, ...axis);
      return true;
    },
    loose: (_p: FramePacket, mesh: number, xx: number, yy: number, zz: number, dx: number, dy: number, dz: number, long: number, wide: number) => {
      if (mesh === bolt) draws.push({ head: [xx, yy, zz], tail: [xx - dx * long, yy - dy * long, zz - dz * long], wide });
      return true;
    },
  } as unknown as Characters;
  emitter?.(shots, ammo);
  const cam = { x: 0, y: 0, z: 0, boxVisible: () => true } as unknown as Camera;
  const fired = mine ? [{ x, y, z, yaw: 0, pitch, cone: 0, seed: 1, ammo, weapon: gun, draw: 1 }] : [];
  const events = mine ? [] : [{ kind: EVENT_SHOT, flies: true, item: ammo, shooter, x, y, z, vx: way[0]! * speed, vy: way[1]! * speed, vz: way[2]! * speed, back: 1, far: ended } as CombatEvent];
  const session = { own: { x, y: y - 1.62, z, kind: h.reg.index.get("core:survivor")! }, events, fired } as unknown as ClientSession;
  const draw = (ms: number) => {
    const tick = 100 + ms * 0.03;
    shots.step(h.world, null, tick, ms);
    draws.length = 0;
    shots.draw(actors, {} as FramePacket, cam, tick);
    return draws.at(-1);
  };
  draw(0);
  shots.absorb(session, h.world, 0);
  // The way the flight itself goes: its shooter's aim is rounded as it is sent.
  const flight = shots.flying[0];
  if (flight) [way[0], way[1], way[2]] = [flight.vx / speed, flight.vy / speed, flight.vz / speed];
  const far = eye.map((v, k) => v + way[k]! * reach);
  return { draw, shots, muzzle, axis, eye, way, far, speed, asked, x, y, z, size: h.reg.ammoBoltSize[ammo]! };
}

for (const mine of [true, false]) for (const pistol of [false, true]) {
  const gun = pistol ? "pistol" : "rifle", view = mine ? "shooter" : "observer";
  test(`the ${view} sees the ${gun} bolt fly one straight line from the muzzle to its far point`, () => {
    const { draw, shots, muzzle, axis, eye, far } = range({ mine, pistol });
    const flash = shots.flashes[0]!;
    expect([flash.x, flash.y, flash.z]).toEqual(muzzle);
    expect([flash.dx, flash.dy, flash.dz]).toEqual(axis);
    const first = draw(0)!;
    for (let k = 0; k < 3; k++) expect(first.tail[k]!).toBeCloseTo(muzzle[k]!, 7);
    let last = 0;
    for (const ms of [4, 12, 24, 36, 48, 70, 96]) {
      const seen = draw(ms)!;
      expect(offLine(seen.head, muzzle, far)).toBeLessThan(1e-6);
      expect(offLine(seen.tail, muzzle, far)).toBeLessThan(1e-6);
      const out = length(sub(seen.head, muzzle));
      expect(out).toBeGreaterThan(last);
      last = out;
    }
    // Still beside the line from the eye, so the eye sees it as a streak closing on the aim and not as a dot.
    expect(offLine(draw(100)!.head, eye, far)).toBeGreaterThan(0.3);
  });
}

test("a bolt's tail stays on the muzzle while it leaves, then trails the flight of a few frames", () => {
  const { draw, muzzle, far, speed, size } = range();
  const trail = (speed * BOLT_TRAIL_MS) / 1000;
  // Fired on a whole tick, the bolt is as far out as its age.
  for (const ms of [4, 20, BOLT_TRAIL_MS - 4]) {
    const seen = draw(ms)!;
    for (let k = 0; k < 3; k++) expect(seen.tail[k]!).toBeCloseTo(muzzle[k]!, 7);
    expect(seen.wide).toBe(size * BOLT_WIDE);
  }
  for (const ms of [BOLT_TRAIL_MS + 12, 150]) {
    const seen = draw(ms)!;
    expect(length(sub(seen.head, seen.tail))).toBeCloseTo(trail, 1);
    expect(offLine(seen.tail, muzzle, far)).toBeLessThan(1e-6);
  }
});

for (const mine of [true, false]) {
  test(`${mine ? "the shooter's" : "an observed"} bolt turns once to an end found in flight and stops on it`, () => {
    // About 29 degrees down, in wire units: the ground is some 40 m along.
    const { draw, shots, muzzle, eye, way, far, speed } = range({ mine, pitch: -5215 });
    const heads: Vec[] = [];
    let ms = 0;
    for (; shots.bursts.length === 0 && ms < 400; ms += 4) {
      const seen = draw(ms);
      if (seen) heads.push(seen.head);
    }
    expect(shots.bursts).toHaveLength(1);
    const end = [shots.bursts[0]!.x, shots.bursts[0]!.y, shots.bursts[0]!.z];
    // The ground is more than a tick's flight off, so the bolt set out for its far point.
    expect(length(sub(end, eye))).toBeGreaterThan(20);
    const turned = heads.findIndex((p) => offLine(p, muzzle, far) > 1e-6);
    expect(turned).toBeGreaterThan(1);
    const from = heads[turned - 1]!;
    for (const p of heads.slice(turned)) expect(offLine(p, from, end)).toBeLessThan(1e-6);
    // It never passes its end.
    for (const p of heads) expect(dot(sub(end, p), way)).toBeGreaterThan(-1e-6);
    expect(length(sub(end, heads.at(-1)!))).toBeLessThan(speed * 0.004 + 1e-6);
  });
}

test("a close observed hit flies straight from the muzzle to the reported contact", () => {
  const { draw, shots, muzzle, x, y, z } = range({ mine: false, ended: 4 });
  expect(shots.flying).toHaveLength(0);
  expect(shots.bursts).toHaveLength(1);
  const contact = [x, y, z + 4];
  expect([shots.bursts[0]!.x, shots.bursts[0]!.y, shots.bursts[0]!.z]).toEqual(contact);
  const leaving = draw(3)!;
  for (let k = 0; k < 3; k++) expect(leaving.tail[k]!).toBeCloseTo(muzzle[k]!, 7);
  for (const ms of [6, 10, 14]) expect(offLine(draw(ms)!.head, muzzle, contact)).toBeLessThan(1e-6);
  const arriving = draw(16.5)!;
  expect(arriving.head[2]!).toBeLessThanOrEqual(z + 4);
  expect(arriving.head[2]!).toBeGreaterThan(z + 3.9);
  expect(draw(17)).toBeUndefined();
});

test("a moving gun carries its flash, and the bolt keeps the muzzle it left", () => {
  const { draw, shots, muzzle } = range();
  muzzle[0]! += 0.05;
  const launchX = muzzle[0]!;
  expect(draw(0)!.tail[0]!).toBeCloseTo(launchX, 7);
  muzzle[0]! += 0.1;
  expect(draw(4)!.tail[0]!).toBeCloseTo(launchX, 7);
  expect(shots.flashes[0]!.x).toBe(muzzle[0]!);
});

test("an observer who is not shown the gun sees the bolt on its true line", () => {
  const { draw, shots, x, y, z } = range({ mine: false, gunDrawn: false });
  const flash = shots.flashes[0]!;
  expect([flash.x, flash.y, flash.z]).toEqual([x, y - 0.1, z + 0.7]);
  const bolt = draw(3)!;
  expect(bolt.head[0]!).toBe(x);
  expect(bolt.head[1]!).toBe(y);
  expect(bolt.head[2]!).toBeGreaterThan(z + 2);
});

test("a bolt against a close wall stays on the near side of its contact", () => {
  const { draw, z } = range({ mine: false, ended: 1 });
  for (const ms of [1, 2, 3, 4]) expect(draw(ms)!.head[2]!).toBeLessThanOrEqual(z + 1);
});

/** A source kind a turret would bring, and the barrel end its emitter gives. */
const TURRET = 1;

test("a round of an ammunition another emitter fires leaves from that emitter's muzzle", () => {
  const barrel = [0, 0, 0], seen: ShotSource[] = [];
  const turret: Emitter = {
    firedFrom: (source, which, out, axis) => {
      seen.push(source);
      expect(which).toBe(HELD_MUZZLE);
      barrel.splice(0, 3, source.x - 0.5, source.y + 0.2, source.z + 0.3);
      for (let k = 0; k < 3; k++) out[k] = barrel[k]!;
      if (axis) [axis[0], axis[1], axis[2]] = [0, 0, 1];
      return true;
    },
  };
  const { draw, shots, asked, far, x, y, z } = range({ mine: false, emitter: (s, ammo) => s.emitFrom(TURRET, turret, [ammo]) });
  // The bodies are not asked for a turret's round.
  expect(asked).toHaveLength(0);
  expect(seen[0]).toMatchObject({ kind: TURRET, own: false, x, y, z });
  const first = draw(0)!;
  for (let k = 0; k < 3; k++) expect(first.tail[k]!).toBeCloseTo(barrel[k]!, 7);
  expect(offLine(draw(30)!.head, barrel, far)).toBeLessThan(1e-6);
  expect([shots.flashes[0]!.x, shots.flashes[0]!.y, shots.flashes[0]!.z]).toEqual(barrel);
});

test("a turret's round whose head is not drawn starts where its line starts", () => {
  const { shots, x, y, z } = range({ mine: false, emitter: (s, ammo) => s.emitFrom(TURRET, { firedFrom: () => false }, [ammo]) });
  const flash = shots.flashes[0]!;
  expect([flash.x, flash.y, flash.z]).toEqual([x, y, z]);
});
