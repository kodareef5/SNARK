// Turrets heard (client/core/sound/mounts.ts): the three firing nearest the ear play their shots, never more than three
// at once; the rest are one loop where they stand, which stops when they do. A Tek turret's bolt is its own cue, and
// never a gun's report (client/core/sound/actions.ts).

import { expect, test } from "bun:test";
import { RemoteSample, type CombatEvent } from "../../client/core/session.ts";
import { ActionSounds, type OwnState } from "../../client/core/sound/actions.ts";
import { MOUNTS_HEARD, MOUNT_LOOP, MountSounds, SHOT_SOUNDS_MS, type MountsHeard } from "../../client/core/sound/mounts.ts";
import { EVENT_ROCKET } from "../../shared/net/protocol.ts";
import { KEYS, cueKey } from "../../shared/sound/cues.ts";
import { coreRegistry } from "../fixtures/world.ts";

const FIRE = cueKey("mount/fire"), BOLT = cueKey("mount/bolt"), BATTERY = cueKey("mount/battery");

/** Ten turrets in a line going away from the ear, 5 m apart, every one firing; `shooting` of them shot this frame. */
function line(shooting: number): MountsHeard {
  const heard: MountsHeard = { shots: [], bolts: [], firing: [], ownerOf: () => "core:turret_auto" };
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
  const from: MountsHeard = { shots: [], bolts: [65537, 0, 1.5, 20], firing: [], ownerOf: () => "core:turret_tek" };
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
