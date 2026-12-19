// Gaits played by the ground covered (shared/anim/gait.ts): a planted foot holds at any speed and size on a rig made here,
// and on the creatures in the repository slides no more than their own clips make it. Gaits blend in step, a body backs
// up, turns on the spot and swims, survivors stride by their clips, and the client draws what the gait says.
import { expect, test } from "bun:test";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { CreatureAnim, advanceCreature, creatureStride, creaturePose } from "../../shared/anim/creature.ts";
import { FlightJoints, Gait, gaitShares } from "../../shared/anim/gait.ts";
import { B_FOOT_L, B_FOOT_R, B_TOE_L, B_TOE_R, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { AnimState, SPEED_STEP, advanceHuman, bodySeed } from "../../shared/anim/pose.ts";
import { buildRig, buildRigs, type Rig } from "../../shared/anim/rigs.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { MODE_SWIM } from "../../shared/sim/character.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { writeBones } from "../../client/core/render/characters.ts";
import { BONE_FLOATS } from "../../client/core/render/packet.ts";
import { provingView } from "../../tools/snap.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { RIG_OWNERS } from "../fixtures/assets.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { coreAnim, corePack } from "../fixtures/pack.ts";
import { FOOT_L, FOOT_R, HIP_L, STRIDER, STRIDER_RIG, strider, striderClips, striderGaits } from "../fixtures/strider.ts";

const FPS = 60;
const rigs = buildRigs(corePack().header.rigs, corePack().clips);
/** A species on `rig` that runs from `runAt` metres a second. */
const species = (rig: Rig, runAt: number): CreatureAnim => new CreatureAnim(rig, runAt, 0);

/** Each foot's world place (x, y, z) and its place along the body, a frame at a time. */
type Track = number[][][];

/**
 * Draws `rig` moving forward (backward with `back`) at `speedAt(frame)` metres a second, `size` times as large as made,
 * for `frames` frames at FPS, posed by its gait as the client poses it.
 */
function stride(rig: Rig, feet: readonly number[], runAt: number, size: number, frames: number, speedAt: (f: number) => number, back = false): Track {
  const a = species(rig, runAt);
  const st = new AnimState();
  const g = new Gait();
  const out: Track = [];
  let z = 0;
  for (let f = 0; f < frames; f++) {
    const v = speedAt(f);
    z += ((back ? -v : v) * 1) / FPS;
    st.speed = Math.min(15, Math.round(v / SPEED_STEP));
    st.dir = back ? 8 : 0;
    const tick = 1000 + (f * 30) / FPS;
    advanceCreature(a, g, st, tick, 0, z, 0, size);
    creaturePose(a, st, tick, rig.a, g);
    solve(rig, rig.a, rig.solved);
    const p = rig.solved.pos;
    out.push(feet.map((b) => [p[b * 3]! * size, p[b * 3 + 1]! * size, p[b * 3 + 2]! * size + z, p[b * 3 + 2]! * size]));
  }
  return out;
}

/**
 * How far a planted foot moves between two frames, the most and on average, in metres, and the most it slides over one
 * time down (the most its place on the ground spreads). Planted: within 12% of its rise above its lowest and not on its
 * way forward along the body, in the frame and in those either side, so that the frame it lifts in is not counted.
 */
function slip(track: Track, back = false, from = FPS): { most: number; mean: number; down: number } {
  let [most, sum, n, down] = [0, 0, 0, 0];
  for (let k = 0; k < track[0]!.length; k++) {
    const ys = track.map((f) => f[k]![1]!);
    const [low, high] = [Math.min(...ys), Math.max(...ys)];
    // Backing up, a planted foot goes forward along the body.
    const backward = (f: number): boolean => (back ? -1 : 1) * (track[f]![k]![3]! - track[f - 1]![k]![3]!) <= 1e-4;
    const planted = (f: number): boolean => track[f]![k]![1]! - low <= 0.12 * (high - low) && backward(f);
    let run: number[][] = [];
    for (let f = from; f + 1 < track.length; f++) {
      if (!planted(f - 1) || !planted(f) || !planted(f + 1)) {
        if (run.length > 1) down = Math.max(down, spread(run));
        run = [];
        continue;
      }
      const [a, b] = [track[f - 1]![k]!, track[f]![k]!];
      const d = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
      [most, sum, n] = [Math.max(most, d), sum + d, n + 1];
      if (run.length === 0) run.push(a);
      run.push(b);
    }
  }
  return { most, mean: sum / n, down };
}

/** How far apart the farthest two places on the ground are. */
function spread(run: number[][]): number {
  const xs = run.map((p) => p[0]!);
  const zs = run.map((p) => p[2]!);
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
}

test("a planted foot of the rig made here moves a few millimetres at most between frames, walking, running and between, at two sizes", () => {
  const rig = strider();
  for (const size of [1, 0.5]) {
    // Below the walk's own speed, between the walk and the run, and past the run's.
    for (const speed of [1, 2.5, 4.5].map((v) => v * size)) {
      const s = slip(stride(rig, [FOOT_L, FOOT_R], 99, size, 4 * FPS, () => speed));
      // What is left is the clip's frames: a foot is carried straight back at its keys and nearly so between them.
      expect([size, speed, s.most < 0.004]).toEqual([size, speed, true]);
    }
  }
});

test("backing up plays the gait backward, and the planted foot holds", () => {
  const rig = strider();
  for (const speed of [0.6, 1.5]) expect(slip(stride(rig, [FOOT_L, FOOT_R], 99, 1, 4 * FPS, () => speed, true), true).most).toBeLessThan(0.004);
});

test("movement below the replicated speed step still plants feet at adult and juvenile sizes", () => {
  for (const size of [1, .5]) {
    const rig = strider();
    expect(slip(stride(rig, [FOOT_L, FOOT_R], 99, size, 6 * FPS, () => .24 * size)).most).toBeLessThan(.004);
  }
  const g = new Gait();
  g.track(0, 0, 0, 0, 0, .2, 1);
  for (let tick = 1; tick <= 60; tick++) g.track(0, tick * .24 / 30, 0, tick, 0, .2, 1);
  expect(g.speed).toBeCloseTo(.24, 5);
  const before = g.speed;
  expect(g.track(0, 80, 0, 61, 0, .2, 1)).toBe(0);
  expect(g.speed).toBeLessThanOrEqual(before);
  for (let tick = 62; tick <= 122; tick++) g.track(0, 80, 0, tick, 0, .2, 1);
  expect(g.speed).toBeLessThan(.001);
});

test("legs sent walking on a body drawn standing ease to rest, and back once it moves", () => {
  const rig = strider();
  const a = species(rig, 99);
  const st = new AnimState();
  st.speed = Math.round(1.5 / SPEED_STEP);
  const walking = st.speed * SPEED_STEP;
  const g = new Gait();
  let [f, z] = [0, 0];
  const frames = (n: number, moves: boolean): void => {
    for (const end = f + n; f < end; f++) advanceCreature(a, g, st, 1000 + (f * 30) / FPS, 0, (z += moves ? walking / FPS : 0), 0, 1);
  };
  frames(FPS, true);
  expect(g.speed).toBeCloseTo(walking, 2);
  // Held where it is: its legs come most of the way to rest and stay there, its gait no further on.
  frames(FPS / 4, false);
  expect(g.speed).toBeLessThan(0.3 * walking);
  const phase = g.phase;
  frames(FPS, false);
  expect([g.speed < 0.01, g.phase]).toEqual([true, phase]);
  // Let go, they walk again.
  frames(FPS / 4, true);
  expect(g.speed).toBeGreaterThan(0.7 * walking);
  // A flyer in the air is not held: its speed may all be up or down.
  const air = new Gait();
  for (let tick = 0; tick <= 30; tick++) air.track(0, 0, 0, tick, 6, 0.2, 1, 1, false);
  expect(air.speed).toBeCloseTo(6, 2);
});

test("speeding up from a walk to a run blends the two in step: the feet hold and no joint jumps between frames", () => {
  const rig = strider();
  const a = species(rig, 99);
  const st = new AnimState();
  const g = new Gait();
  const before = new Float32Array(rig.bones * 4);
  let [z, jump] = [0, 0];
  const feet: Track = [];
  // From 1 to 4.5 metres a second over three seconds, the state's speed in its steps of 0.6.
  for (let f = 0; f < 3 * FPS; f++) {
    const v = 1 + (3.5 * f) / (3 * FPS);
    z += v / FPS;
    st.speed = Math.round(v / SPEED_STEP);
    const tick = (f * 30) / FPS;
    advanceCreature(a, g, st, tick, 0, z, 0, 1);
    creaturePose(a, st, tick, rig.a, g);
    if (f > 0) for (let b = 0; b < rig.bones; b++) {
      const dot = Math.abs(before[b * 4]! * rig.a.rot[b * 4]! + before[b * 4 + 1]! * rig.a.rot[b * 4 + 1]! + before[b * 4 + 2]! * rig.a.rot[b * 4 + 2]! + before[b * 4 + 3]! * rig.a.rot[b * 4 + 3]!);
      jump = Math.max(jump, (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI);
    }
    before.set(rig.a.rot);
    solve(rig, rig.a, rig.solved);
    const p = rig.solved.pos;
    feet.push([FOOT_L, FOOT_R].map((b) => [p[b * 3]!, p[b * 3 + 1]!, p[b * 3 + 2]! + z, p[b * 3 + 2]!]));
  }
  // A leg swings about 6 degrees a frame at the end. Between gaits played out of step it would jump by tens.
  expect(jump).toBeLessThan(8);
  // In the blend the two strides mix and a planted foot gives a little.
  expect(slip(feet).most).toBeLessThan(0.01);
});

test("a trot with a stride plays alone between the walk and the run", () => {
  const clips = striderClips(), walk = clips.find(c => c.id === `${STRIDER}/walk`)!;
  clips.push({ ...walk, id: `${STRIDER}/trot` });
  const rig = buildRig({ ...STRIDER_RIG, strides: { ...STRIDER_RIG.strides, trot: 1.6 }, gaitSpeeds: { walk: 1, trot: 2, run: 4 } },
    { clips, index: new Map(clips.map((c, i) => [c.id, i])), hash: 0 })!;
  const a = species(rig, 99);
  expect(a.gaits.map(g => g.stride)).toEqual([1.2, 1.6, 2]);
  const st = new AnimState();
  expect(creatureStride(a, st, 2)).toBeCloseTo(1.6, 6);
  expect(Array.from(rig.w.slice(0, 3))).toEqual([0, 1, 0]);
  expect(creatureStride(a, st, 3)).toBeGreaterThan(1.6);
  const g = new Gait(), run = a.gaits[2]!;
  st.grounded = true;
  g.speed = run.speed;
  g.phase = .37;
  creaturePose(a, st, 80, rig.a, g);
  sampleClip(run.clip, (run.start + g.phase) * run.clip.frames, rig.b);
  expect(rig.a.rot).toEqual(rig.b.rot);
  expect(rig.a.root).toEqual(rig.b.root);
});

test("five ground gaits take their measured speeds and blend with their neighbours", () => {
  const { clips, rig: spec } = striderGaits(STRIDER);
  const { strides, gaitSpeeds } = spec;
  const rig = buildRig(spec,
    { clips, index: new Map(clips.map((c, i) => [c.id, i])), hash: 0 })!;
  const a = species(rig, 99), st = new AnimState();
  expect(a.gaits.map(g => g.clip.id)).toEqual(Object.keys(strides).map(name => STRIDER + "/" + name));
  for (const [index, name] of (Object.keys(strides) as (keyof typeof strides)[]).entries()) {
    const g = new Gait(), speed = gaitSpeeds[name];
    st.setMotion(0, speed, 0, 0);
    advanceCreature(a, g, st, 80, 0, 0, 0, 1);
    expect(g.speed).toBeCloseTo(speed, 5);
    expect(creatureStride(a, st, speed)).toBeCloseTo(strides[name], 5);
    expect(rig.w[index]).toBe(1);
  }
  expect(creatureStride(a, st, (gaitSpeeds.trot + gaitSpeeds.canter) / 2)).toBeCloseTo(1.65, 5);
  expect(rig.w[2]).toBeCloseTo(.5);
  expect(rig.w[3]).toBeCloseTo(.5);
});

test("optional clips without a stride leave the other ground loops in step", () => {
  const { rig, clips } = striderGaits(STRIDER);
  const set = { clips, index: new Map(clips.map((c, i) => [c.id, i])), hash: 0 };
  const a = species(buildRig({ ...rig, strides: { walk: 1, canter: 1.8, run: 2.2 } }, set)!, 99);
  expect(a.gaits.map(g => g.clip.id)).toEqual(["walk", "canter", "run"].map(name => STRIDER + "/" + name));
  const timed = species(buildRig({ ...rig, strides: { canter: 1.8, run: 2.2 } }, set)!, 99);
  expect(timed.gaits).toEqual([]);
});

test("turning on the spot steps by the arc the feet turn through, and standing still stands", () => {
  const rig = strider();
  const a = species(rig, 99);
  const st = new AnimState();
  const g = new Gait();
  const idle = new Pose(rig.bones);
  creaturePose(a, st, 0, idle);
  // A quarter turn a second: the feet, 0.2 m from the middle, go 0.31 m a second.
  for (let f = 0; f <= FPS; f++) advanceCreature(a, g, st, (f * 30) / FPS, 5, 5, (f * Math.PI) / 2 / FPS, 1);
  expect(g.speed).toBeCloseTo((0.2 * Math.PI) / 2, 2);
  creaturePose(a, st, 30, rig.a, g);
  expect(rig.a.rot[HIP_L * 4]).not.toBeCloseTo(idle.rot[HIP_L * 4]!, 3);
  // Standing, it eases back to standing.
  for (let f = FPS + 1; f <= 2 * FPS; f++) advanceCreature(a, g, st, (f * 30) / FPS, 5, 5, Math.PI / 2, 1);
  expect(g.speed).toBeLessThan(0.01);
});

artTest("a body in water strokes by the water it covers, a creature and a survivor alike", () => {
  const a = species(strider(), 99);
  const st = new AnimState();
  st.mode = MODE_SWIM;
  st.grounded = false;
  st.speed = 2;
  const g = new Gait();
  advanceCreature(a, g, st, 0, 0, 0, 0, 1);
  const from = g.phase;
  // A metre in 20 ticks, the creature paddling with its walk, a stride's worth of turn for each stride of water.
  for (let f = 1; f <= 20; f++) advanceCreature(a, g, st, f, 0, f / 20, 0, 1);
  const turns = 1 / creatureStride(a, st, g.speed);
  expect((g.phase - from + 1) % 1).toBeCloseTo(turns - Math.floor(turns), 2);
  // A survivor's strokes go by its swim's stride: what it covers at its own rate, 2.4 m/s.
  const anim = coreAnim();
  const h = new Gait();
  advanceHuman(anim, h, st, 0, 0, 0, 0);
  const start = h.phase;
  for (let f = 1; f <= 20; f++) advanceHuman(anim, h, st, f, 0, f / 20, 0);
  const strokes = 1 / gaitShares(anim.swimming, h.speed, true, anim.w);
  expect((h.phase - start + 1) % 1).toBeCloseTo(strokes - Math.floor(strokes), 2);
});

artTest("a planted foot slides no farther than the gaits playing at that speed", () => {
  for (const { id, spec } of RIG_OWNERS) {
    const rig = rigs.get(id)!;
    const feet = spec.feet.map((n) => rig.names.indexOf(n));
    const plays = species(rig, 99);
    const walking = [plays.walkGait, plays.runGait].filter(g => g !== null);
    const gaits = plays.gaits.length ? plays.gaits : walking;
    const own = gaits.map(g => slip(stride(rig, feet, g === plays.runGait ? 0.01 : 99, 1, 6 * FPS, () => g.speed)).down);
    for (const gait of walking) {
      for (const size of [1, 0.5]) {
        for (const share of [0.6, 1, 1.4]) {
          const speed = gait.speed * share;
          const s = slip(stride(rig, feet, gait === plays.runGait ? 0.01 : 99, size, 6 * FPS, () => speed * size));
          // A faster walk may play the run alone or blend with a trot.
          if (plays.gaits.length) gaitShares(gaits, speed, true, rig.w, !!rig.gaitSpeeds);
          let limit = 0;
          for (const [i, clip] of gaits.entries()) {
            if (plays.gaits.length ? !rig.w[i] : clip !== gait) continue;
            // Blending swings the planted limb in an arc of up to 2% of a long stride.
            const slack = Math.max(0.01, 0.02 * clip.stride * size);
            limit = Math.max(limit, own[i]! * size * 1.25 + slack);
          }
          expect(s.down, `${id} ${gait.clip.id} size ${size} pace ${share}`).toBeLessThan(limit);
        }
      }
    }
  }
});

artTest("a survivor's gaits stride as far as their clips carry a planted foot back", () => {
  const anim = coreAnim();
  const pose = new Pose(HUMAN_BONES);
  const solved = new Solved(HUMAN_BONES);
  for (const g of anim.standing) {
    // The lower of foot and toe is on the ground while within 2 cm of its lowest. How fast it goes back is the stride.
    let [back, steps] = [0, 0];
    for (const [foot, toe] of [[B_FOOT_L, B_TOE_L], [B_FOOT_R, B_TOE_R]] as const) {
      const n = 240;
      const at: number[][] = [];
      for (let i = 0; i < n; i++) {
        sampleClip(g.clip, (i / n) * g.clip.frames, pose);
        solve(HUMAN, pose, solved);
        const b = solved.pos[foot * 3 + 1]! < solved.pos[toe * 3 + 1]! ? foot : toe;
        at.push([solved.pos[b * 3 + 1]!, solved.pos[b * 3 + 2]!]);
      }
      const low = Math.min(...at.map((p) => p[0]!));
      for (let i = 0; i < n; i++) {
        const [a, b] = [at[i]!, at[(i + 1) % n]!];
        if (a[0]! - low > 0.02 || b[0]! - low > 0.02) continue;
        back += a[1]! - b[1]!;
        steps++;
      }
    }
    const measured = (back / steps) * 240;
    expect([g.clip.id, Math.abs(measured / g.stride - 1) < 0.01]).toEqual([g.clip.id, true]);
  }
});

artTest("the client draws a creature with the gait it keeps for it", () => {
  const view = provingView(64, 36);
  const { scene, remote, reg, hf } = view;
  const cam = new Camera();
  const kind = reg.index.get("core:raptor")!;
  const rig = rigs.get("core:raptor")!;
  const a = species(rig, reg.runAt[kind]!);
  remote.count = 1;
  [remote.id[0], remote.kind[0], remote.flags[0], remote.yaw[0]] = [77, kind, 1, 0.3];
  const st = new AnimState();
  st.speed = 10;
  st.seed = bodySeed(77);
  remote.anim[0] = st.pack();
  const g = new Gait();
  const expected = new Float32Array(rig.bones * BONE_FLOATS);
  for (let f = 0; f < 90; f++) {
    remote.tick = 100 + f / 2;
    remote.x[0] = 250 + Math.sin(0.3) * (6 * f) / FPS;
    remote.z[0] = 250 + Math.cos(0.3) * (6 * f) / FPS;
    remote.y[0] = hf.heightAt(remote.x[0]!, remote.z[0]!);
    [cam.x, cam.y, cam.z] = [remote.x[0]! - 8, remote.y[0]! + 3, remote.z[0]! - 8];
    cam.yaw = Math.PI / 4;
    const p = scene.build(cam, remote);
    advanceCreature(a, g, st, remote.tick, remote.x[0]!, remote.z[0]!, 0.3, 1);
    creaturePose(a, st, remote.tick, rig.a, g);
    solve(rig, rig.a, rig.solved);
    writeBones(expected, 0, rig.solved, rig.rest, null, remote.x[0]! - cam.x, remote.y[0]! - cam.y, remote.z[0]! - cam.z, 0.3, 1);
    let off = 0;
    for (let k = 0; k < expected.length; k++) off = Math.max(off, Math.abs(p.bones[k]! - expected[k]!));
    expect(off).toBeLessThan(1e-4);
  }
});

test("the constrained flight joints trail direction changes, stay bounded and settle across render rates", () => {
  const evaluate = (hz: number) => {
    const joints = new FlightJoints();
    joints.step(0, 0, -1);
    for (let i = 0; i < hz; i++) joints.step(1,-1,1/hz);
    expect(joints.bend[0]).toBeGreaterThan(0.95);
    joints.step(-1,1,1/hz);
    expect(joints.bend[2]).toBeGreaterThan(joints.bend[0]!);
    for (let i = 1; i < hz/2; i++) {
      joints.step(-1,1,1/hz);
      expect([...joints.bend].every(x => Math.abs(x)<=1)).toBe(true);
    }
    const end = [...joints.bend];
    joints.step(0,0,1);
    expect([...joints.bend]).toEqual([0,0,0,0]);
    return end;
  };
  const reference = evaluate(120);
  for (const hz of [30, 60]) evaluate(hz).forEach((v,i) => expect(v).toBeCloseTo(reference[i]!,5));
});

test("a teleport discards a pilot's previous joint velocities", () => {
  const gait = new Gait();
  gait.track(0,0,0,10,6,0.12,1);
  gait.flightJoints = new FlightJoints();
  gait.flightJoints.step(1,-1,1/30);
  gait.track(50,0,0,11,6,0.12,1);
  expect(gait.flightJoints).toBeUndefined();
});

artTest("Carbonemys covers its walk and sprint stride with grounded toes", () => {
  const rig = rigs.get("core:carbonemys")!, anim = species(rig, 1.6);
  const reg = coreRegistry(), move = reg.move[reg.index.get("core:carbonemys")!]!;
  for (const [velocity, seconds] of [[move.walkSpeed, 1.26 / 1.05], [move.walkSpeed * move.sprintMul, 1.8 / 2.1]] as const) {
    const speed = Math.fround(velocity), state = new AnimState(), gait = new Gait(), track: Track = [];
    state.setMotion(0, speed, 0, 0);
    state.grounded = true;
    let turns = 0;
    const ticks = Math.ceil(30 * seconds);
    for (let tick = 0; tick <= ticks; tick++) {
      const z = speed * tick / 30, last = gait.phase;
      advanceCreature(anim, gait, state, tick, 0, z, 0, 1);
      if (tick) turns += (gait.phase - last + 1) % 1;
      creaturePose(anim, state, tick, rig.a, gait);
      solve(rig, rig.a, rig.solved);
      const p = rig.solved.pos;
      track.push(Array.from(rig.feet, b => [p[3 * b]!, p[3 * b + 1]!, p[3 * b + 2]! + z, p[3 * b + 2]!]));
    }
    expect(ticks / (turns * 30)).toBeCloseTo(seconds, 3);
    const contact = slip(track, false, 2);
    expect(contact.down).toBeLessThan(.015);
  }
});

artTest("Carbonemys backs up on its reverse stride and pivots on the authored feet", () => {
  const rig = rigs.get("core:carbonemys")!, anim = species(rig, 1.6);
  const state = new AnimState(), gait = new Gait();
  state.grounded = true;
  state.speed = 4;
  state.dir = 8;
  gait.speed = 1;
  gait.phase = .28;
  expect(anim.walkGait!.speed).toBe(1.05);
  expect(anim.runGait!.speed).toBe(2.1);
  const back = anim.backupGaits![0]!;
  expect(creatureStride(anim, state, gait.speed)).toBe(back.stride);
  creaturePose(anim, state, 100, rig.a, gait);
  sampleClip(back.clip, (back.start + gait.phase) * back.clip.frames, rig.b);
  const toe = rig.names.indexOf("fore_toes_l");
  solve(rig, rig.a, rig.solved);
  const position = rig.solved.pos.slice(toe * 3, toe * 3 + 3);
  solve(rig, rig.b, rig.solved);
  expect(position).toEqual(rig.solved.pos.slice(toe * 3, toe * 3 + 3));

  state.speed = gait.speed = 0;
  state.dir = 0;
  gait.turned = Math.PI / 4;
  gait.spin = anim.spinAt;
  creaturePose(anim, state, 100, rig.a, gait);
  sampleClip(anim.turn!, (anim.turn!.frames - 1) / 2, rig.b);
  solve(rig, rig.a, rig.solved);
  const pivot = rig.solved.pos.slice(toe * 3, toe * 3 + 3);
  solve(rig, rig.b, rig.solved);
  for (let k = 0; k < 3; k++) expect(pivot[k]!).toBeCloseTo(rig.solved.pos[toe * 3 + k]!, 4);
});

artTest("a Baryonyx keeps kicking on a vertical dive and reaches its sprint stroke", () => {
  const a = species(rigs.get("core:baryonyx")!, 5), st = new AnimState(), g = new Gait();
  st.mode = MODE_SWIM;
  st.grounded = false;
  advanceCreature(a, g, st, 0, 0, 0, 0, 1, 1, 0);
  const start = g.phase;
  for (let i = 1; i <= 12; i++) advanceCreature(a, g, st, i, 0, 0, 0, 1, 1, -i * .25);
  expect(g.speed).toBeGreaterThan(6);
  expect((g.phase - start + 1) % 1).toBeCloseTo(12 / a.swimGait!.clip.frames, 2);
  st.speed = 15;
  for (let i = 1; i <= 20; i++) advanceCreature(a, g, st, i + 12, 0, i * .425, 0, 1, 1, -3);
  expect(g.speed).toBeGreaterThan(12.5);
  expect(creatureStride(a, st, g.speed)).toBeCloseTo(a.swimGaits[1]!.stride, 1);
});
