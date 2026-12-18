import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ARGENTAVIS } from "../../content/creatures/argentavis.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { CreatureAnim } from "../../shared/anim/creature.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { SOURCE } from "../../tools/art/source.ts";

const pack = parsePack(readFileSync(SOURCE + "/core/creatures/argentavis/argentavis.snpk"));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const bird = ARGENTAVIS.find(d => d.type === "species")!;
const soar = bird.fly!.soar!;
const feathers = rig.names.filter(n => /^(sec|pri)_\d\d_[lr]$/.test(n));

function joint(clip: string, frame: number, bone: string): number[] {
  sampleClip(rig.clips.get(clip)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
  const p = [0, 0, 0];
  boneToModel(rig.solved, rig.names.indexOf(bone), 0, 0, 0, p);
  return p;
}

test("it carries a heavy flyer's loops and one-shots, timed as its moves", () => {
  const loops = ["idle", "walk", "run", "swim", "fall", "torpor_idle", "hover", "fly", "fly_fast", "glide", "carry", "bank_l", "strafe_r"];
  const once = ["attack", "death", "land", "take_off", "alight", "dive", "attack_air", "grab", "release", "idle_stretch"];
  for (const name of loops) expect(rig.clips.get(name)?.loop, name).toBe(true);
  for (const name of once) expect(rig.clips.get(name)?.loop, name).toBe(false);
  expect(rig.clips.get("take_off")!.frames).toBe(soar.takeOff.ticks);
  expect(rig.clips.get("alight")!.frames).toBe(soar.alight.ticks);
  expect(rig.clips.get("dive")!.frames).toBe(soar.stoop.ticks);
  expect(rig.ragdoll!.limp).toBeLessThan(rig.clips.get("death")!.frames - 1);
});

test("every flight feather has its own bone and folds against the body", () => {
  expect(feathers.length).toBe(44);
  for (const name of feathers) expect(Math.abs(joint("idle", 0, name)[0]!), name).toBeLessThan(.7);
  expect(Math.abs(joint("glide", 0, "pri_05_l")[0]!)).toBeGreaterThan(2.3);
  expect(Math.abs(joint("glide", 0, "pri_05_r")[0]!)).toBeGreaterThan(2.3);
});

test("a planted foot keeps its height and slides back evenly through the walk", () => {
  const steps = [0, 4, 8].map(f => joint("walk", f, "toes_l"));
  for (const p of steps) expect(p[1]).toBeCloseTo(steps[0]![1]!, 2);
  expect(steps[0]![2]! - steps[1]![2]!).toBeCloseTo(steps[1]![2]! - steps[2]![2]!, 2);
  expect(steps[0]![2]! - steps[2]![2]!).toBeGreaterThan(.3);
});

test("the saddle's seat lies on the socket the rider sits on", () => {
  const saddle = ARGENTAVIS.find(d => d.type === "item")!;
  const anchor = saddle.saddle!.seats[0]!.anchor;
  const seat = rig.sockets.get("seat")!;
  const at = [seat.x, seat.y, seat.z].map((v, i) => v + rig.rest[seat.bone * 3 + i]!);
  for (const i of [0, 1, 2]) expect(Math.abs(at[i]! - anchor[i]!)).toBeLessThan(.06);
});

test("the beak rests shut and opens on the jaw's hinge alone", () => {
  const jaw = rig.names.indexOf("jaw") * 4;
  const turn = (clip: string, frame: number) => {
    sampleClip(rig.clips.get(clip)!, frame, rig.a);
    return 2 * Math.acos(Math.min(1, Math.abs(rig.a.rot[jaw + 3]!))) * 180 / Math.PI;
  };
  expect(turn("idle", 0)).toBeLessThan(3);
  expect(Math.max(...[4, 6, 8, 10].map(f => turn("attack", f)))).toBeGreaterThan(20);
});

test("no wing bone flips between frames, half-folded or raised", () => {
  const wing = rig.names.flatMap((n, i) => /^(humerus|forearm|hand|pri|sec|tail)_/.test(n) ? [i * 4] : []);
  for (const [name, clip] of rig.clips) {
    let worst = 0;
    const at = (f: number) => { sampleClip(clip, f, rig.a); return Float64Array.from(rig.a.rot); };
    for (let f = 0; f + 1 < clip.frames; f++) {
      const a = at(f), h = at(f + .5);
      for (const k of wing) {
        const dot = Math.abs(a[k]! * h[k]! + a[k + 1]! * h[k + 1]! + a[k + 2]! * h[k + 2]! + a[k + 3]! * h[k + 3]!) / Math.hypot(h[k]!, h[k + 1]!, h[k + 2]!, h[k + 3]!);
        worst = Math.max(worst, 2 * Math.acos(Math.min(1, dot)) * 180 / Math.PI);
      }
    }
    expect(worst, name).toBeLessThan(20);
  }
});

test("a flinch, a rake, a grab or a meal laid over the body leaves its wings alone", () => {
  const anim = new CreatureAnim(rig, 0, bird.swimSpeed ?? 2, undefined, true, true);
  for (const bones of [anim.flinchBones, anim.airBiteBones, anim.grabBones, anim.eatBones]) {
    expect(bones.length).toBeGreaterThan(0);
    for (const b of bones) expect(rig.names[b]!).not.toMatch(/^(humerus|forearm|hand|pri|sec)_/);
  }
});
