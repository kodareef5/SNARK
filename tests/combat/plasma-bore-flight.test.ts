// The picture of a plasma bolt (client/core/plasma-flight.ts): from the muzzle of the gun that is drawn, in one straight
// line to where the shot ends, turning once when the end is found in flight. And of every other round from a gun
// (client/core/shots.ts): its flash on the drawn muzzle, and its streak or its flight from there.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { SOURCE_BODY, SOURCE_SADDLE, type Emitter, type ShotSource } from "../../client/core/emitters.ts";
import { BOLT_TRAIL_MS, BOLT_WIDE, FLASH_MS, LEAVE, Shots } from "../../client/core/shots.ts";
import type { Camera } from "../../client/core/render/camera.ts";
import type { Characters } from "../../client/core/render/characters.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import type { ClientSession, CombatEvent } from "../../client/core/session.ts";
import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import { EVENT_SHOT } from "../../shared/net/protocol.ts";
import { GEAR_COUNT, GEAR_HELD } from "../../shared/sim/entities.ts";
import { HOLD_RIFLE } from "../../shared/sim/weapon.ts";
import { lookDirection } from "../../shared/world/ray.ts";
import { cast } from "../fixtures/gun-cast.ts";
import { corePack } from "../fixtures/pack.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const reg = coreRegistry();
const item = (name: string): number => reg.index.get(`core:${name}`)!;

type Vec = number[];
const sub = (a: Vec, b: Vec): Vec => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const dot = (a: Vec, b: Vec): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const length = (a: Vec): number => Math.hypot(a[0]!, a[1]!, a[2]!);
/** Metres from `p` to the line through `a` and `b`. */
function offLine(p: Vec, a: Vec, b: Vec): number {
  const ab = sub(b, a), ap = sub(p, a), t = dot(ap, ab) / dot(ab, ab);
  return length(sub(ap, [ab[0]! * t, ab[1]! * t, ab[2]! * t]));
}

interface Range { mine?: boolean; ended?: number; pistol?: boolean; ammoId?: string; gunDrawn?: boolean; pitch?: number; emitter?: (shots: Shots, ammo: number) => void }

/** One plasma round fired north from 20 m up over flat ground, `pitch` wire units above level, seen by its shooter (`mine`) or by another. */
function range({ mine = true, ended = 0, pistol = false, ammoId, gunDrawn = true, pitch = 0, emitter }: Range = {}) {
  const h = { reg, world: flatWorld(8) }, shots = new Shots(h.reg, corePack());
  const ammo = h.reg.index.get(ammoId ?? (pistol ? "core:plasma_charge" : "core:plasma_cell"))!;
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
      if (source.kind === SOURCE_SADDLE) {
        if (!gunDrawn) return false;
        expect(source.barrel).toBe(1);
      }
      expect([source.kind, source.id, source.own, source.ammo, source.x, source.y, source.z, which]).toEqual([ammoId === "core:bolt_shark_saddle" ? SOURCE_SADDLE : SOURCE_BODY, shooter, mine, ammo, x, y, z, HELD_MUZZLE]);
      if (!gunDrawn) return false;
      at.splice(0, 3, ...muzzle);
      barrel?.splice(0, 3, ...axis);
      return true;
    },
    loose: (p: FramePacket, mesh: number, xx: number, yy: number, zz: number, dx: number, dy: number, dz: number, long: number, wide: number) => {
      if (mesh === bolt) draws.push({ head: [xx, yy, zz], tail: [xx - dx * long, yy - dy * long, zz - dz * long], wide });
      p.boneCount++;
      return true;
    },
    poseLoose: () => {},
  } as unknown as Characters;
  emitter?.(shots, ammo);
  const cam = { x: 0, y: 0, z: 0, boxVisible: () => true } as unknown as Camera;
  const fired = mine ? [{ x, y, z, yaw: 0, pitch, cone: 0, seed: 1, ammo, weapon: gun, draw: 1 }] : [];
  const events = mine ? [] : [{ kind: EVENT_SHOT, flies: true, item: ammo, shooter, barrel: 1, x, y, z, vx: way[0]! * speed, vy: way[1]! * speed, vz: way[2]! * speed, back: 1, far: ended } as CombatEvent];
  const session = { own: { x, y: y - 1.62, z, kind: h.reg.index.get("core:survivor")! }, events, fired } as unknown as ClientSession;
  const packet = { boneCount: 0 } as FramePacket;
  /** A frame at `ms`: the shots are drawn, then put on the guns as the scene poses them. The bolt as it was first drawn. */
  const draw = (ms: number) => {
    const tick = 100 + ms * 0.03;
    shots.step(h.world, null, tick, ms);
    draws.length = packet.boneCount = 0;
    shots.draw(actors, packet, cam, tick);
    shots.poseOnGuns(actors, packet, cam);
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
  test(`the ${view} sees the ${gun} bolt fly straight from the muzzle to its far point`, () => {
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

test("a bolt's tail stays on the muzzle as it leaves, then trails its flight", () => {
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

test("a nearby saddle pulse travels from its posed socket to the reported hit", () => {
  const { draw, shots, eye, z } = range({ mine: false, gunDrawn: false, ended: 3, ammoId: "core:bolt_shark_saddle" });
  expect(shots.flying).toHaveLength(0);
  expect(shots.bursts).toHaveLength(1);
  const launch = draw(0);
  expect(launch?.tail).toEqual(eye);
  const head = draw(15)!.head;
  expect(head.slice(0, 2)).toEqual(eye.slice(0, 2));
  expect(head[2]).toBeGreaterThan(z + 1);
  expect(head[2]).toBeLessThan(z + 3);
});

test("a saddle bolt starts at the drawn aperture and ends at the server hit", () => {
  const { draw, muzzle, x, y, z } = range({ mine: false, ended: 4, ammoId: "core:bolt_shark_saddle" });
  expect(draw(0)!.tail).toEqual(muzzle);
  expect(offLine(draw(10)!.head, muzzle, [x, y, z + 4])).toBeLessThan(1e-6);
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

test("an observer who is not shown the gun sees the bolt on its true line, and its flash at a hand point", () => {
  const { draw, shots, x, y, z } = range({ mine: false, gunDrawn: false });
  const flash = shots.flashes[0]!;
  expect([flash.x, flash.y, flash.z]).toEqual([x - 0.12, y - 0.2, z + 0.75]);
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

test("a turret's round leaves from the muzzle its emitter gives", () => {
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

const EYE = [100, 1.62, 100];

interface Drawn { mesh: string; at: Vec; way: Vec; long: number; wide: number; roll: number }

/** Shots on flat ground, a gun the test places and poses, and what a frame draws by bone row, in the world. The camera is 4 m behind the eye. */
function firing(zoom = 1) {
  const world = flatWorld(4), pack = corePack(), shots = new Shots(reg, pack);
  const gun = { muzzle: [99.74, 1.23, 101.07], axis: [0, 0, 1], drawn: true };
  const rows: Drawn[] = [];
  const packet = { boneCount: 0 } as FramePacket;
  const actors = {
    firedFrom: (_s: ShotSource, _which: number, at: Vec, barrel?: Vec) => {
      if (!gun.drawn) return false;
      at.splice(0, 3, ...gun.muzzle);
      barrel?.splice(0, 3, ...gun.axis);
      return true;
    },
    loose: (p: FramePacket, mesh: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, long: number, wide = 1, _region = 0, roll = 0) => {
      rows[p.boneCount++] = { mesh: pack.header.meshes[mesh]!.id, at: [x + cam.x, y + cam.y, z + cam.z], way: [dx, dy, dz], long, wide, roll };
      return true;
    },
    poseLoose: (_p: FramePacket, row: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, long: number, wide: number, roll = 0) => {
      Object.assign(rows[row]!, { at: [x + cam.x, y + cam.y, z + cam.z], way: [dx, dy, dz], long, wide, roll });
    },
  } as unknown as Characters;
  const cam = { x: EYE[0]!, y: EYE[1]!, z: EYE[2]! - 4, fovY: 1.2217, zoom, boxVisible: () => true } as unknown as Camera;
  const events: CombatEvent[] = [], fired: ClientSession["fired"] = [];
  const session = { own: { x: 100, y: 0, z: 100, kind: item("survivor"), stance: 0, seat: 0 }, ownHandle: 1, driving: -1, events, fired, inventory: null, held: -1 } as unknown as ClientSession;
  /** A frame at `ms`: what was told is taken, flown and drawn; then the guns are posed, after `posing` has moved them. */
  const frame = (ms: number, posing?: () => void): Drawn[] => {
    const tick = 100 + ms * 0.03;
    shots.absorb(session, world, ms);
    shots.step(world, null, tick, ms);
    rows.length = packet.boneCount = 0;
    shots.draw(actors, packet, cam, tick);
    posing?.();
    shots.poseOnGuns(actors, packet, cam);
    return rows;
  };
  // A frame drawn tells the shots who places the guns.
  frame(0);
  /** Another's rifle round from the eye, told to have ended 40 m north. */
  const told = (over: Partial<CombatEvent> = {}): void => void events.push({ kind: EVENT_SHOT, flies: false, item: item("round_rifle"), x: EYE[0], y: EYE[1], z: EYE[2], vx: EYE[0], vy: EYE[1], vz: EYE[2]! + 40, rays: 1, seed: 0, silenced: false, shooter: 7, ...over } as CombatEvent);
  /** The viewer's own round, level and north. */
  const own = (ammo = "round_rifle", weapon = "rifle"): void => void fired.push({ x: EYE[0]!, y: EYE[1]!, z: EYE[2]!, yaw: 0, pitch: 0, cone: 0, seed: 5, draw: 1, ammo: item(ammo), weapon: item(weapon) });
  const of = (mesh: string): Drawn[] => rows.filter((r) => r.mesh === `core:${mesh}`);
  return { shots, session, gun, frame, told, own, of, world };
}

test("a rifle's flash sits on the drawn muzzle along its barrel, and follows the gun", () => {
  const c = firing();
  c.told();
  c.frame(16);
  let [flash] = c.of("muzzle_flash");
  for (let k = 0; k < 3; k++) expect(flash!.at[k]!).toBeCloseTo(c.gun.muzzle[k]!, 9);
  expect([flash!.way, c.of("muzzle_flash").length]).toEqual([c.gun.axis, 1]);
  // Its round's 34 cm, stretched as its shot rolls it: long by 0.8 to 1.25, across 0.6 of 34 cm by 0.85 to 1.15.
  const long = flash!.long, wide = flash!.wide;
  expect([long >= 0.34 * 0.8, long <= 0.34 * 1.25, wide >= 0.34 * 0.6 * 0.85, wide <= 0.34 * 0.6 * 1.15]).toEqual([true, true, true, true]);
  // The gun swings: the flash is put where this frame poses it, after the bodies.
  const swung = [99.9, 1.3, 101.2], turned = [0.6, 0, 0.8];
  c.frame(32, () => {
    c.gun.muzzle = swung;
    c.gun.axis = turned;
  });
  [flash] = c.of("muzzle_flash");
  for (let k = 0; k < 3; k++) expect(flash!.at[k]!).toBeCloseTo(swung[k]!, 9);
  expect(flash!.way).toEqual(turned);
  // It shrinks toward 55% over its 50 ms, and is gone.
  expect(flash!.long).toBeCloseTo(long * (1 - 0.45 * (16 / FLASH_MS)), 9);
  c.frame(16 + FLASH_MS);
  expect([c.of("muzzle_flash").length, c.shots.flashes.length]).toEqual([0, 0]);
});

test("a rifle's streak leaves the muzzle posed on its first frame and keeps it", () => {
  const c = firing();
  c.told();
  const end = [EYE[0]!, EYE[1]!, EYE[2]! + 40], left = [99.8, 1.2, 101];
  c.frame(16, () => void (c.gun.muzzle = left));
  const first = c.of("tracer")[0]!;
  for (let k = 0; k < 3; k++) expect(first.at[k]!).toBeCloseTo(left[k]!, 9);
  // The gun moves on, and the streak crosses the line it left on.
  c.gun.muzzle = [101, 2, 100];
  let last = 0;
  for (const ms of [24, 32, 48, 64]) {
    c.frame(ms);
    const [seen] = c.of("tracer");
    const head = seen!.at.map((v, k) => v + seen!.way[k]! * seen!.long);
    expect(offLine(seen!.at, left, end)).toBeLessThan(1e-9);
    expect(offLine(head, left, end)).toBeLessThan(1e-9);
    expect(length(sub(head, left))).toBeGreaterThan(last);
    last = length(sub(head, left));
  }
  expect(c.shots.tracers[0]).toMatchObject({ x: left[0], y: left[1], z: left[2], ex: end[0], ey: end[1], ez: end[2] });
});

test("a shot whose gun is not drawn flashes at a hand point by the eye, and nothing is drawn at the eye", () => {
  const c = firing();
  c.gun.drawn = false;
  c.told();
  const rows = c.frame(16), hand = [EYE[0]! - 0.12, EYE[1]! - 0.2, EYE[2]! + 0.75];
  expect(rows.map((r) => r.mesh).sort()).toEqual(["core:muzzle_flash", "core:tracer"]);
  for (const r of rows) {
    for (let k = 0; k < 3; k++) expect(r.at[k]!).toBeCloseTo(hand[k]!, 9);
    expect(length(sub(r.at, EYE))).toBeGreaterThan(0.7);
  }
  expect(c.of("muzzle_flash")[0]!.way).toEqual([0, 0, 1]);
});

test("the viewer's own shot with no gun drawn has no flash, and its streak starts 2 m out", () => {
  const c = firing();
  c.gun.drawn = false;
  c.own();
  const rows = c.frame(16);
  expect(rows.map((r) => r.mesh)).toEqual(["core:tracer"]);
  expect(length(sub(rows[0]!.at, EYE))).toBeCloseTo(2, 6);
  expect(rows[0]!.way[2]!).toBeGreaterThan(0.999);
});

test("a silenced shot draws its streak and no flash", () => {
  const c = firing();
  c.told({ silenced: true });
  expect(c.frame(16).map((r) => r.mesh)).toEqual(["core:tracer"]);
  // The viewer's own gun's silencer is on its own books.
  Object.assign(c.session, { inventory: { hotbar: 0, attach: [item("silencer")] }, held: 0 });
  c.own();
  expect(c.frame(200).map((r) => r.mesh)).toEqual(["core:tracer"]);
});

test("a sight shrinks the viewer's own flash by its zoom, and no one else's", () => {
  const long = (zoom: number, mine: boolean): number => {
    const c = firing(zoom);
    if (mine) c.own();
    else c.told();
    c.frame(16);
    return c.of("muzzle_flash")[0]!.long;
  };
  expect(long(4, true)).toBeCloseTo(long(1, true) / 4, 9);
  expect(long(4, false)).toBe(long(1, false));
  // A bolt of light's flash too.
  const bolt = (zoom: number): number => {
    const c = firing(zoom);
    c.own("plasma_cell", "rifle_plasma");
    c.frame(16);
    return c.of("plasma_flash")[0]!.long;
  };
  expect(bolt(6)).toBeCloseTo(bolt(1) / 6, 9);
});

test("a streak is no thinner than a pixel and a half where its nearer end is, and a flash under half a pixel is not drawn", () => {
  const c = firing(), pixel = (2 * Math.tan(1.2217 / 2)) / 720;
  // Near, it is as wide as its round: the tracer's mesh is 2.5 cm across.
  c.told();
  c.frame(16);
  expect([c.of("tracer")[0]!.wide, c.of("muzzle_flash").length]).toEqual([1, 1]);
  // From a pistol 300 m off, where a pixel is 58 cm: the streak is a pixel and a half there, and its 16 cm flash is left out.
  c.gun.muzzle = [400, 1.23, 100];
  c.told({ item: item("round_pistol"), x: 400, vx: 400 });
  c.frame(200);
  const [far] = c.of("tracer");
  expect(far!.wide * 0.025).toBeCloseTo(1.5 * pixel * length(sub(c.gun.muzzle, [EYE[0]!, EYE[1]!, EYE[2]! - 4])), 6);
  expect(c.of("muzzle_flash").length).toBe(0);
});

/** A flying round of `ammo` from the eye, level and north, seen by its shooter or by another; and where each frame draws its mesh. */
function flown(ammo: string, weapon: string, mine: boolean) {
  const c = firing(), speed = reg.ammoSpeed[item(ammo)]!;
  if (mine) c.own(ammo, weapon);
  else c.told({ flies: true, item: item(ammo), vx: 0, vy: 0, vz: speed, back: 1, far: 0 });
  return { ...c, speed };
}

for (const [name, ammo, weapon, mesh] of [["a dart", "dart_tranq", "rifle", "dart"], ["an arrow from a bow", "arrow_stone", "bow", "arrow"], ["a crossbow bolt", "arrow_stone", "crossbow", "arrow"], ["the sniper's round", "round_advanced_sniper", "rifle_sniper", "tracer"]] as const) {
  test(`${name} leaves the drawn muzzle and comes onto its true path`, () => {
    for (const mine of [true, false]) {
      const c = flown(ammo, weapon, mine), streak = mesh === "tracer";
      let off = Infinity, out = 0;
      for (let ms = 16; ms < 400; ms += 16) {
        c.frame(ms);
        const [seen] = c.of(mesh);
        if (!seen) break;
        // The streak's mesh starts at its tail, any other's at its head.
        const head = streak ? seen.at.map((v, k) => v + seen.way[k]! * seen.long) : seen.at;
        const gone = c.shots.flying[0] ? c.shots.flying[0].flown : Infinity;
        // The gun is 26 cm to the side of the eye, and the true path falls straight north from the eye.
        const beside = Math.abs(head[0]! - EYE[0]!);
        // Its own leaves the muzzle itself; one told a tick late is already some way out. Neither is ever further off its path.
        if (out === 0 && mine) expect(length(sub(head, c.gun.muzzle))).toBeLessThan(c.speed * 0.034);
        expect(beside).toBeLessThanOrEqual(off + 1e-9);
        if (gone > LEAVE + c.speed / 30) expect(beside).toBeLessThan(1e-6);
        off = beside;
        out++;
      }
      // It was seen, and came onto its path.
      expect(out).toBeGreaterThan(3);
      expect(off).toBeLessThan(1e-6);
      // Its flight is the true line's, whatever is drawn.
      expect([c.shots.flying[0]!.x, c.shots.flying[0]!.y > 0]).toEqual([EYE[0]!, true]);
    }
  });
}

test("a dart and the sniper's round flash at their gun's muzzle as they leave, and an arrow does not", () => {
  for (const [ammo, weapon, long] of [["dart_tranq", "rifle", 0.14], ["round_advanced_sniper", "rifle_sniper", 0.3], ["arrow_stone", "bow", 0]] as const) {
    const c = flown(ammo, weapon, false);
    c.frame(16);
    const flashes = c.of("muzzle_flash");
    expect([ammo, flashes.length]).toEqual([ammo, long > 0 ? 1 : 0]);
    if (long === 0) continue;
    for (let k = 0; k < 3; k++) expect(flashes[0]!.at[k]!).toBeCloseTo(c.gun.muzzle[k]!, 9);
    expect(flashes[0]!.long / long).toBeGreaterThanOrEqual(0.8);
    expect(flashes[0]!.long / long).toBeLessThanOrEqual(1.25);
  }
});

test("the sniper's round is drawn as a streak of light 20 ms of its flight long", () => {
  const c = flown("round_advanced_sniper", "rifle_sniper", false);
  c.frame(16);
  c.frame(120);
  const [seen] = c.of("tracer");
  expect(seen!.long).toBeCloseTo(c.speed * 0.02, 3);
  expect(seen!.way[2]!).toBeGreaterThan(0.99);
});

/** The fixture's three riflemen and the shots a scene of them draws: the viewer is body 8, and bodies 9 and 0 stand shoulder to shoulder ahead. */
function crowd(gun = "rifle_assault") {
  const c = cast(false, 0, 0, gun, HOLD_RIFLE), world = flatWorld(4), shots = new Shots(reg, corePack());
  c.scene.shots = shots;
  const events: CombatEvent[] = [], fired: ClientSession["fired"] = [];
  const session = { own: { x: 100, y: 0, z: 100, kind: item("survivor"), stance: 0, seat: 0 }, ownHandle: 8, driving: -1, events, fired, inventory: null, held: -1 } as unknown as ClientSession;
  let now = 1000;
  const frame = (ms = 16) => {
    now += ms;
    shots.absorb(session, world, now, c.rem);
    shots.step(world, c.rem, c.rem.tick, now);
    return c.scene.build(c.cam, c.rem);
  };
  // A frame drawn tells the shots who places the guns.
  frame();
  /** A round from the eye of the body at place `i` of the sample, north, told with `shooter` or with none. */
  const told = (i: number, shooter: number | undefined, ammo = "round_advanced_rifle"): void => {
    const x = c.rem.x[i]!, z = c.rem.z[i]!;
    events.push({ kind: EVENT_SHOT, flies: false, item: item(ammo), x, y: 1.62, z, vx: x, vy: 1.62, vz: z + 30, rays: 1, seed: 0, silenced: false, shooter } as CombatEvent);
  };
  const muzzle = (id: number): Vec => {
    const at = [0, 0, 0];
    expect(c.ch.heldPoint(id, HELD_MUZZLE, at)).toBe(true);
    return at;
  };
  return { ...c, shots, session, fired, frame, told, muzzle };
}

test("twenty flashes and twenty streaks are one draw each", () => {
  const c = crowd(), pack = corePack();
  for (let n = 0; n < 20; n++) c.told(n % 2, n % 2 === 0 ? 9 : 0);
  const p = c.frame();
  const draws = (mesh: string): number[] => [...p.drawMesh.subarray(0, p.drawCount)].flatMap((m, d) => (pack.header.meshes[m]!.id === mesh ? [p.drawInstances[d]!] : []));
  expect([draws("core:muzzle_flash"), draws("core:tracer")]).toEqual([[20], [20]]);
});

test("two riflemen shoulder to shoulder, no shooter told: each round flashes at the gun under where it left", () => {
  const c = crowd();
  for (const i of [0, 1]) {
    c.told(i, undefined);
    c.frame();
    const flash = c.shots.flashes.at(-1)!, at = c.muzzle(c.rem.id[i]!);
    expect([flash.x, flash.y, flash.z]).toEqual(at);
    expect(c.shots.tracers.at(-1)).toMatchObject({ x: at[0], y: at[1], z: at[2] });
  }
  expect(c.muzzle(9)).not.toEqual(c.muzzle(0));
});

test("a shooter out of view, or holding no gun, flashes at a hand point; one holding another gun, at that gun", () => {
  const c = crowd("rifle");
  // Body 37 is not drawn: the rifles beside where its line starts are not its.
  c.told(0, 37);
  c.frame();
  const hand = [c.rem.x[0]! - 0.12, 1.42, c.rem.z[0]! + 0.75];
  expect([c.shots.flashes[0]!.x, c.shots.flashes[0]!.y, c.shots.flashes[0]!.z]).toEqual([expect.closeTo(hand[0]!, 6), expect.closeTo(hand[1]!, 6), expect.closeTo(hand[2]!, 6)]);
  // Body 9 holds a long rifle, and is told to have fired a pistol's round: it left the gun it holds.
  c.frame(100);
  c.told(0, 9, "round_pistol");
  c.frame();
  expect([c.shots.flashes[0]!.x, c.shots.flashes[0]!.y, c.shots.flashes[0]!.z]).toEqual(c.muzzle(9));
  // It puts the rifle away for a hatchet, which has no muzzle.
  c.frame(100);
  c.rem.gear[GEAR_HELD] = item("hatchet");
  c.frame();
  c.frame();
  c.told(0, 9);
  c.frame();
  expect(c.shots.flashes[0]!.y).toBeCloseTo(1.42, 6);
  expect(c.shots.flashes[0]!.z).toBeCloseTo(c.rem.z[0]! + 0.75, 6);
});

test("the viewer's gun switched away on the firing frame: its flash stays where the muzzle was, not at the eye", () => {
  const c = crowd("rifle");
  const was = c.muzzle(8);
  c.fired.push({ x: 100, y: 1.62, z: 100, yaw: 0, pitch: 0, cone: 0, seed: 3, draw: 1, ammo: item("round_rifle"), weapon: item("rifle") });
  c.scene.own = { ...c.scene.own!, gear: new Uint16Array(GEAR_COUNT) };
  for (let n = 0; n < 3; n++) {
    c.frame();
    const [flash] = c.shots.flashes;
    expect([flash!.x, flash!.y, flash!.z]).toEqual(was);
    expect(Math.hypot(flash!.x - 100, flash!.y - 1.62, flash!.z - 100)).toBeGreaterThan(0.5);
  }
  expect(c.shots.tracers[0]).toMatchObject({ x: was[0], y: was[1], z: was[2] });
});

test("300 frames of rifle fire retain no objects", () => {
  const world = flatWorld(4), shots = new Shots(reg, corePack());
  const muzzle = [99.74, 1.23, 101.07];
  const actors = { firedFrom: (_s: ShotSource, _w: number, at: Vec, axis?: Vec) => (at.splice(0, 3, ...muzzle), axis?.splice(0, 3, 0, 0, 1), true), loose: () => true, poseLoose: () => {} } as unknown as Characters;
  const cam = { x: 0, y: 0, z: 0, fovY: 1.2217, zoom: 1, boxVisible: () => true } as unknown as Camera, packet = { boneCount: 0 } as FramePacket;
  const events: CombatEvent[] = [];
  const session = { own: { x: 100, y: 0, z: 100, kind: item("survivor"), stance: 0, seat: 0 }, ownHandle: 1, driving: -1, events, fired: [], inventory: null, held: -1 } as unknown as ClientSession;
  let struck = 0;
  shots.onStrike = () => void struck++;
  const run = (from: number): void => {
    for (let f = from; f < from + 300; f++) {
      const ms = f * (1000 / 60), tick = 100 + f / 2;
      // Eight a frame, 480 a second, each onto the ground some way north.
      for (let n = 0; n < 8; n++) events.push({ kind: EVENT_SHOT, flies: false, item: item("round_rifle"), x: 100 + n, y: 1.62, z: 100, vx: 100 + n, vy: 0, vz: 120 + f % 50, rays: 1, seed: 0, silenced: false, shooter: n } as CombatEvent);
      shots.absorb(session, world, ms);
      shots.step(world, null, tick, ms);
      shots.draw(actors, packet, cam, tick);
      shots.poseOnGuns(actors, packet, cam);
    }
  };
  run(0);
  Bun.gc(true);
  const before = heapStats().objectCount, told = struck;
  run(300);
  Bun.gc(true);
  // Every round struck the ground, and none of them left a record behind: the engine's own noise is a few dozen.
  expect(struck - told).toBeGreaterThan(2300);
  expect(heapStats().objectCount - before).toBeLessThan(40);
});
