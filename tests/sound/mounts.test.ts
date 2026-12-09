// Turrets heard (client/core/sound/mounts.ts): the three firing nearest the ear play their shots, never more than three
// at once; the rest are one loop where they stand, which stops when they do. A Tek turret's bolt is its own cue, and
// never a gun's report (client/core/sound/actions.ts). A turret's power changing and its head taking a target are heard
// once, as client/core/mounts-late.ts finds them; a Tek lens hums while it charges.

import { expect, test } from "bun:test";
import { messages } from "../../client/core/readers.ts";
import { RemoteSample, type ClientSession, type CombatEvent } from "../../client/core/session.ts";
import { ActionSounds, type OwnState } from "../../client/core/sound/actions.ts";
import { CHARGE_FADE_MS, CHARGE_LOOP, MOUNTS_HEARD, MOUNT_LOOP, MountSounds, SHOT_SOUNDS_MS, type MountsHeard } from "../../client/core/sound/mounts.ts";
import { makeHandle } from "../../shared/ids.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { writeMountRow, writeMountsHead } from "../../shared/net/mounts.ts";
import { EVENT_ROCKET, S_MOUNTS } from "../../shared/net/protocol.ts";
import { MOUNT_FIRING, MOUNT_IDLE } from "../../shared/sim/mount.ts";
import { KEYS, cueKey } from "../../shared/sound/cues.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { BareMounts, type MountsSession } from "../fixtures/mount-view.ts";
import { coreRegistry } from "../fixtures/world.ts";

const FIRE = cueKey("mount/fire"), BOLT = cueKey("mount/bolt"), BATTERY = cueKey("mount/battery");
const ON = cueKey("mount/power/on"), OFF = cueKey("mount/power/off"), SERVO = cueKey("mount/servo"), CHARGE = cueKey("mount/charge");

/** A frame's sounds heard of no turret. */
const quiet = (): Pick<MountsHeard, "powered" | "servos" | "charging"> => ({ powered: [], servos: [], charging: [] });

/** Ten turrets in a line going away from the ear, 5 m apart, every one firing; `shooting` of them shot this frame. */
function line(shooting: number): MountsHeard {
  const heard: MountsHeard = { shots: [], bolts: [], firing: [], ...quiet(), ownerOf: () => "core:turret_auto" };
  for (let k = 0; k < 10; k++) {
    (heard.firing as number[]).push(100 + k, 0, 1, 5 + 5 * k);
    if (k < shooting) (heard.shots as number[]).push(100 + k, 0, 1.5, 5 + 5 * k);
  }
  return heard;
}

function listen(sounds: MountSounds): { shots: number[]; loops: [number, number, boolean, number][] } {
  const out = { shots: [] as number[], loops: [] as [number, number, boolean, number][] };
  sounds.update({ x: 0, y: 1.7, z: 0 }, () => 7, (_o, key, _e, _x, _y, z) => void (key === FIRE && out.shots.push(z)), (id, _o, key, _x, _y, z, _level, on) => void (key === BATTERY && out.loops.push([id, z, on, 0])));
  return out;
}

test("the three nearest turrets are heard shot by shot and the other seven as one loop", () => {
  const from = line(10);
  const sounds = new MountSounds(from);
  sounds.now = 1000;
  const first = listen(sounds);
  expect(first.shots).toEqual([5, 10, 15]);
  // The loop stands among the seven past them: 20 to 50 m off, its middle at 35.
  expect(first.loops).toEqual([[MOUNT_LOOP, 35, true, 0]]);
  // A tenth of a second on, the three one-shots still sound: a shot is in the loop's noise.
  sounds.now = 1100;
  expect(listen(sounds).shots).toEqual([]);
  sounds.now = 1000 + SHOT_SOUNDS_MS;
  expect(listen(sounds).shots.length).toBe(MOUNTS_HEARD);
});

test("a turret beyond the three nearest is never heard shot by shot, and the loop stops with the firing", () => {
  const from = line(10);
  (from.shots as number[]).splice(0, 12);
  const sounds = new MountSounds(from);
  sounds.now = 1000;
  expect(listen(sounds).shots).toEqual([]);
  (from.firing as number[]).length = 0;
  (from.shots as number[]).length = 0;
  expect(listen(sounds).loops).toEqual([[MOUNT_LOOP, 0, false, 0]]);
});

test("three or fewer firing are each heard, with no loop", () => {
  const from = line(3);
  (from.firing as number[]).length = 12;
  const sounds = new MountSounds(from);
  sounds.now = 500;
  const heard = listen(sounds);
  expect(heard.shots).toEqual([5, 10, 15]);
  expect(heard.loops).toEqual([]);
});

test("a Tek turret's bolt plays its own cue, and no gun's report or pump", () => {
  const reg = coreRegistry(), a = new ActionSounds(reg, () => -1), heard: string[] = [];
  const own: OwnState = { alive: true, x: 0, y: 0, z: 0, act: 0, actTicks: 0, held: 0, female: false, vitals: null, tick: 0, level: 0, engrams: 0 };
  const bolt = (id: number, mount?: number): CombatEvent => ({ kind: EVENT_ROCKET, x: 0, y: 1.5, z: 20, zone: 0, damage: 0, kill: false, blocked: false, bearing: 0, side: false, silenced: false, name: "", item: reg.index.get("core:bolt_tek_turret")!, far: 0, level: 0, xp: 0, flies: true, vx: 0, vy: 0, vz: -60, back: 0, rays: 1, seed: 0, id, own: false, surface: 0, made: 0, ...(mount === undefined ? {} : { mount }) });
  const update = (): void => a.update(new RemoteSample(), 0, 1.6, 0, own, -1, 0, 1, () => false, (_o, key) => void heard.push(KEYS[key]!.key), () => {});
  // The same round from a hand would be a report and a pump.
  a.absorb([bolt(1)], [], 0);
  update();
  expect(heard).toEqual(["fire/rifle", "pump"]);
  heard.length = 0;
  a.absorb([bolt(2, 65537)], [], 0);
  update();
  expect(heard).toEqual([]);
  const from: MountsHeard = { shots: [], bolts: [65537, 0, 1.5, 20], firing: [], ...quiet(), ownerOf: () => "core:turret_tek" };
  const sounds = new MountSounds(from), keys: number[] = [];
  sounds.now = 1000;
  sounds.update({ x: 0, y: 1.7, z: 0 }, () => 7, (_o, key) => void keys.push(key), () => {});
  expect(keys).toEqual([BOLT]);
});

test("bolts are ranked with bullets: the three nearest turrets are heard, bolts never in the loop", () => {
  const from = line(0);
  // Ten Tek turrets beside the line, each a bolt this frame, the nearest 2 m off.
  for (let k = 0; k < 10; k++) (from.bolts as number[]).push(200 + k, 0, 1.5, 2 + 10 * k);
  // The two nearest bullet turrets shoot too.
  (from.shots as number[]).push(100, 0, 1.5, 5, 101, 0, 1.5, 10);
  const sounds = new MountSounds(from), played: [number, number][] = [];
  sounds.now = 1000;
  const loops: number[] = [];
  sounds.update({ x: 0, y: 1.7, z: 0 }, () => 7, (_o, key, _e, _x, _y, z) => void played.push([key, z]), (_id, _o, _key, _x, _y, _z, _level, on) => void (on && loops.push(1)));
  expect(played).toEqual([[FIRE, 5], [FIRE, 10], [BOLT, 2]]);
  // The loop holds the eight bullet turrets past the nearest three; no bolt is in it.
  expect(loops).toEqual([1]);
});

test("at most three power, head and lens sounds a frame, the nearest the ear", () => {
  const from = line(0);
  for (let k = 0; k < 10; k++) {
    from.powered.push(100 + k, 0, 1, 5 + 5 * k, k % 2);
    from.servos.push(100 + k, 0, 1, 5 + 5 * k);
    from.charging.push(200 + k, 0, 1.5, 3 + 5 * k, 0.5);
  }
  const sounds = new MountSounds(from), played: number[][] = [], loops: unknown[][] = [];
  const update = (): void => sounds.update({ x: 0, y: 1.7, z: 0 }, () => 7, (_o, key, _e, _x, _y, z) => void played.push([key, z]), (id, _o, key, _x, _y, z, level, on) => void (key === CHARGE && loops.push([id, z, level, on])));
  update();
  expect(played).toEqual([[OFF, 5], [ON, 10], [OFF, 15], [SERVO, 5], [SERVO, 10], [SERVO, 15]]);
  expect(loops).toEqual([[CHARGE_LOOP, 3, 0.5, true], [CHARGE_LOOP + 1, 8, 0.5, true], [CHARGE_LOOP + 2, 13, 0.5, true]]);
  // The nearest lens is spent: its loop stops, the others keep theirs, and the next nearest takes the one freed.
  played.length = loops.length = from.powered.length = from.servos.length = 0;
  from.charging.splice(0, 5);
  update();
  expect(played).toEqual([]);
  expect(loops).toEqual([[CHARGE_LOOP, 0, 0, false], [CHARGE_LOOP + 1, 8, 0.5, true], [CHARGE_LOOP + 2, 13, 0.5, true], [CHARGE_LOOP, 18, 0.5, true]]);
});

const reg = coreRegistry(), OWN = makeHandle(3, 1);

/** `refs` told to fire at `target` from tick `tick`, or to go idle. */
function told(s: MountsSession, tick: number, refs: number[], target: number, state = MOUNT_FIRING): void {
  const w = new BitWriter(4096);
  writeMountsHead(w, tick, 256, refs.length);
  for (const ref of refs) writeMountRow(w, ref, state, target, 0);
  messages.read(S_MOUNTS, s as unknown as ClientSession, new BitReader(w.bytes()));
}

/**
 * `n` powered turrets of `kind` on a flat map, the own body standing 20 m north of them to be fired on, at 60 frames a
 * second; the cues each frame makes heard there, and the lens loops asked.
 */
function camp(kind: string, n = 1) {
  const dims = { chunksX: 16, chunksZ: 16 }, hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 64);
  hf.heights.fill(32 * 64);
  const structs = new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const refs: number[] = [];
  for (let k = 0; k < n; k++) refs.push(structs.add(reg.index.get(kind)!, 512 + k * 1.8, 0.45, 510, 0, 0, 3000));
  for (const ref of refs) structs.setMountOnline(ref, true);
  const own = { x: 512, z: 530, mode: 0, stance: 0, vx: 0, vy: 0, vz: 0 };
  const session: MountsSession = { shown: 0, renderClock: 0, own, ownHandle: OWN, bodyKind: reg.index.get("core:survivor")! };
  const mounts = new BareMounts(reg, { dims, hf, structs }, null, undefined, session);
  Object.assign(mounts.frame, { alive: true, bx: 512, by: 0, bz: 530 });
  const keys: number[] = [], loops: { id: number; level: number; on: boolean; fade?: number }[] = [];
  let f = 0;
  const frame = (): void => {
    f++;
    session.renderClock = f / 2;
    session.shown = session.renderClock - 3;
    mounts.step(f * (1000 / 60));
    mounts.late.sounds.update({ x: 512, y: 1.7, z: 530 }, () => 7, (_o, key) => void keys.push(key), (id, _o, key, _x, _y, _z, level, on, _flat, fade) => void (key === CHARGE && loops.push({ id, level, on, fade })));
  };
  const count = (key: number): number => keys.filter((k) => k === key).length;
  return { refs, structs, session, late: mounts.late, frame, count, loops };
}

test("a turret's power is heard once as it goes and comes, never at first sight", () => {
  const c = camp("core:turret_auto", 2);
  // The second is first seen without its power.
  c.structs.setMountOnline(c.refs[1]!, false);
  told(c.session, 0, c.refs, OWN);
  for (let k = 0; k < 30; k++) c.frame();
  expect(c.late.mounts.size).toBe(2);
  expect([c.count(ON), c.count(OFF)]).toEqual([0, 0]);
  c.structs.setMountOnline(c.refs[0]!, false);
  for (let k = 0; k < 30; k++) c.frame();
  expect([c.count(ON), c.count(OFF)]).toEqual([0, 1]);
  c.structs.setMountOnline(c.refs[0]!, true);
  c.structs.setMountOnline(c.refs[1]!, true);
  for (let k = 0; k < 30; k++) c.frame();
  expect([c.count(ON), c.count(OFF)]).toEqual([2, 1]);
});

test("a head whirs as it takes its target and goes back to rest, not each shot", () => {
  const c = camp("core:turret_auto");
  c.late.log = [];
  told(c.session, 0, c.refs, OWN);
  for (let k = 0; k < 120; k++) c.frame();
  expect(c.late.log.length / 2).toBeGreaterThan(4);
  expect(c.count(FIRE)).toBeGreaterThan(4);
  expect(c.count(SERVO)).toBe(1);
  told(c.session, Math.floor(c.session.shown) + 2, c.refs, 0, MOUNT_IDLE);
  for (let k = 0; k < 30; k++) c.frame();
  expect(c.count(SERVO)).toBe(2);
  // Let go at rest, it is seen afresh when told to fire again, and whirs as it takes aim.
  expect(c.late.mounts.size).toBe(0);
  told(c.session, Math.floor(c.session.shown) + 2, c.refs, OWN);
  for (let k = 0; k < 30; k++) c.frame();
  expect(c.count(SERVO)).toBe(3);
});

test("a Tek lens hums at its glow's level while it charges, and the hum stops after", () => {
  const c = camp("core:turret_tek");
  told(c.session, 0, c.refs, OWN);
  const glow: number[] = [];
  for (let k = 0; k < 240; k++) {
    const before = c.loops.length;
    c.frame();
    const m = c.late.mounts.get(c.refs[0]!)!, asked = c.loops.slice(before);
    if (m.charge > 0) {
      glow.push(m.charge);
      expect(asked).toEqual([{ id: CHARGE_LOOP, level: m.charge, on: true, fade: CHARGE_FADE_MS }]);
    } else expect(asked.every((l) => !l.on)).toBe(true);
  }
  // A bolt a second: three charges after the first, each up to its full glow.
  expect(glow.length).toBeGreaterThan(60);
  expect(Math.max(...glow)).toBeGreaterThan(0.9);
  expect(c.loops.filter((l) => !l.on).length).toBeGreaterThanOrEqual(2);
  told(c.session, Math.floor(c.session.shown) + 2, c.refs, 0, MOUNT_IDLE);
  for (let k = 0; k < 60; k++) c.frame();
  expect(c.loops.at(-1)).toEqual({ id: CHARGE_LOOP, level: 0, on: false, fade: undefined });
  expect(c.late.mounts.size).toBe(0);
});
