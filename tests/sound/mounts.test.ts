// Turrets heard (client/core/sound/mounts.ts): the three firing nearest the ear play their shots, never more than three
// at once; the rest are one loop where they stand, which stops when they do.

import { expect, test } from "bun:test";
import { MOUNTS_HEARD, MOUNT_LOOP, MountSounds, SHOT_SOUNDS_MS, type MountsHeard } from "../../client/core/sound/mounts.ts";
import { cueKey } from "../../shared/sound/cues.ts";

const FIRE = cueKey("mount/fire"), BATTERY = cueKey("mount/battery");

/** Ten turrets in a line going away from the ear, 5 m apart, every one firing; `shooting` of them shot this frame. */
function line(shooting: number): MountsHeard {
  const heard: MountsHeard = { shots: [], firing: [], ownerOf: () => "core:turret_auto" };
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
