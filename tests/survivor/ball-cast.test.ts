// A soul ball's cast (shared/anim/strikes.ts, human/ball_cast): thrown, the palm held out while the ball is open, and
// caught again, over the whole act, in third person and from the thrower's own eye; and castAway, which says when the
// ball is out of the hand.

import { expect, test } from "bun:test";
import { ownArms } from "../../client/core/render/own-arms.ts";
import { castAt, castAway, castFraction } from "../../shared/anim/ball-cast.ts";
import { Pose, sampleClip, type Clip } from "../../shared/anim/clip.ts";
import { Gait } from "../../shared/anim/gait.ts";
import { B_FINGERS_L, B_FINGERTIPS_R, B_HAND_L, B_HAND_R, B_PROP_R, B_UPPER_ARM_R, B_UPPER_LEG_L, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { AnimState, HumanAnim, advanceHuman, humanPose } from "../../shared/anim/pose.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { BALL_CARRY_MOVE, BALL_CAST_MOVE, SAMPLE, S_AT, S_CURL, S_EYE, S_RIGHT, sampleMove } from "../../shared/anim/strikes.ts";
import { wield } from "../../shared/anim/wield.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import { BODY_REACH, BODY_REACH_Y, humanHitPose } from "../../shared/anim/zones.ts";
import { BALL_CATCH, BALL_OPEN, BALL_OPENED, BALL_RELEASE, BALL_SHUT, BALL_TICKS } from "../../shared/sim/balls.ts";
import { STANCE_CROUCH, STANCE_STAND } from "../../shared/sim/character.ts";
import { ACT_NONE, ACT_SWING, HOLD_HANDS, HOLD_THROW, POSE_BALL, POSE_PLAIN, SWING_TICKS } from "../../shared/sim/weapon.ts";
import { frozenPack } from "../fixtures/pack.ts";
import { coreRegistry } from "../fixtures/world.ts";

const anim = new HumanAnim(frozenPack().clips);
const START = 1000;
const pose = new Pose(HUMAN_BONES);
const solved = new Solved(HUMAN_BONES);

/** A survivor holding a ball (or with `wields` another thrown thing), in its act from START, or at rest. */
function state(acting: boolean, pitch = 0, stance = STANCE_STAND, wields = POSE_BALL): AnimState {
  const st = new AnimState();
  st.pitch = pitch;
  st.stance = stance;
  st.setAction(acting ? ACT_SWING : ACT_NONE, HOLD_THROW, acting ? START : 0);
  st.wields = wields;
  st.coolTicks = wields === POSE_BALL ? BALL_TICKS : SWING_TICKS;
  return st;
}

const rot = (p: Pose): number[] => [...p.rot];

function posed(st: AnimState, tick: number, eye: { y: number; ahead: number; pitch: number } | null = null): Pose {
  const out = new Pose(HUMAN_BONES);
  humanPose(anim, st, tick, out, null, eye !== null);
  if (eye) ownArms(out, st, tick, eye.y, eye.ahead, eye.pitch, 0, 0);
  return out;
}

/** Where a model point is seen from an eye `y` up and `ahead`, pitched: across and up the view, -1 to 1 at its edges, and metres off. */
function seen(p: ArrayLike<number>, at: number, eye: { y: number; ahead: number; pitch: number }): { across: number; up: number; off: number } {
  const y = p[at + 1]! - eye.y, z = p[at + 2]! - eye.ahead;
  const off = z * Math.cos(eye.pitch) + y * Math.sin(eye.pitch), up = y * Math.cos(eye.pitch) - z * Math.sin(eye.pitch);
  const half = Math.tan((35 * Math.PI) / 180);
  return { across: -p[at]! / (off * half * (16 / 9)), up: up / (off * half), off };
}

test("a ball's cast starts and ends at the ball's carry, seen from outside and from its eye", () => {
  const first = new Float64Array(SAMPLE), last = new Float64Array(SAMPLE), carry = new Float64Array(SAMPLE);
  sampleMove(BALL_CAST_MOVE, 0, first);
  sampleMove(BALL_CAST_MOVE, BALL_CAST_MOVE.length, last);
  sampleMove(BALL_CARRY_MOVE, 0, carry);
  expect(BALL_CAST_MOVE.length).toBe(BALL_TICKS);
  for (let k = 0; k < 3; k++) {
    for (const c of [S_RIGHT + S_AT + k, S_RIGHT + S_EYE + k]) expect([first[c], last[c]]).toEqual([carry[c]!, carry[c]!]);
  }
  const eye = { y: 1.62, ahead: 0.12, pitch: 0 };
  for (const e of [0, BALL_TICKS]) {
    expect(rot(posed(state(true), START + e))).toEqual(rot(posed(state(false), START + e)));
    expect(rot(posed(state(true), START + e, eye))).toEqual(rot(posed(state(false), START + e, eye)));
  }
  // At rest the ball is carried on the right arm, which a hand at rest is not.
  const bare = new AnimState();
  bare.setAction(ACT_NONE, HOLD_HANDS, 0);
  const a = posed(state(false), START), b = posed(bare, START);
  expect(a.rot.subarray(B_UPPER_ARM_R * 4, B_UPPER_ARM_R * 4 + 4)).not.toEqual(b.rot.subarray(B_UPPER_ARM_R * 4, B_UPPER_ARM_R * 4 + 4));
});

test("its own eye sees the ball's hand ahead at the release and through the hold, at any pitch", () => {
  for (const [stance, y] of [[STANCE_STAND, 1.62], [STANCE_CROUCH, 1.05]] as const) {
    for (const pitch of [-0.8, 0, 0.5]) {
      const eye = { y, ahead: 0.12, pitch };
      const ticks = [BALL_RELEASE];
      for (let t = BALL_OPEN; t <= BALL_SHUT; t++) ticks.push(t);
      for (const t of ticks) {
        solve(HUMAN, posed(state(true, 0, stance), START + t, eye), solved);
        const where = `eye at ${y} m, pitch ${pitch}, tick ${t}`;
        for (const bone of [B_HAND_R, B_PROP_R]) {
          const s = seen(solved.pos, bone * 3, eye);
          expect(s.off, where).toBeGreaterThan(0.2);
          expect(s.across, where).toBeGreaterThan(-0.5);
          expect(s.across, where).toBeLessThan(0.75);
          expect(Math.abs(s.up), where).toBeLessThan(0.75);
        }
        // The ball leaves a little right of the look and above it.
        if (t === BALL_RELEASE) {
          const s = seen(solved.pos, B_PROP_R * 3, eye);
          expect(s.across, where).toBeGreaterThan(0.05);
          expect(s.up, where).toBeGreaterThan(-0.05);
        }
      }
    }
  }
});

const EYES = [[STANCE_STAND, 1.62], [STANCE_CROUCH, 1.05]] as const;
const PITCHES = [-0.8, 0, 0.5];

/** How far apart two bones of the solved pose are, in metres. */
const apart = (a: number, b: number): number =>
  Math.hypot(solved.pos[a * 3]! - solved.pos[b * 3]!, solved.pos[a * 3 + 1]! - solved.pos[b * 3 + 1]!, solved.pos[a * 3 + 2]! - solved.pos[b * 3 + 2]!);

test("its own eye sees neither wrist in the middle third of the view while it holds", () => {
  for (const [stance, y] of EYES) {
    for (const pitch of PITCHES) {
      const eye = { y, ahead: 0.12, pitch };
      for (let t = BALL_OPENED + 4; t <= BALL_SHUT; t += 0.5) {
        solve(HUMAN, posed(state(true, 0, stance), START + t, eye), solved);
        for (const bone of [B_HAND_R, B_HAND_L]) {
          const s = seen(solved.pos, bone * 3, eye);
          const middle = s.off > 0 && Math.abs(s.across) < 1 / 3 && Math.abs(s.up) < 1 / 3;
          expect(middle, `eye at ${y} m, pitch ${pitch}, tick ${t}, bone ${bone}`).toBe(false);
        }
      }
    }
  }
});

test("its own eye sees no wrist or bracing fingers in the middle third at the pop", () => {
  for (const [stance, y] of EYES) {
    for (const pitch of PITCHES) {
      const eye = { y, ahead: 0.12, pitch };
      for (let t = BALL_OPEN; t <= BALL_OPENED + 2; t += 0.25) {
        solve(HUMAN, posed(state(true, 0, stance), START + t, eye), solved);
        for (const bone of [B_HAND_R, B_HAND_L, B_FINGERS_L]) {
          const s = seen(solved.pos, bone * 3, eye);
          const middle = s.off > 0 && Math.abs(s.across) < 1 / 3 && Math.abs(s.up) < 1 / 3;
          expect(middle, `eye at ${y} m, pitch ${pitch}, tick ${t}, bone ${bone}`).toBe(false);
        }
      }
    }
  }
});

test("the other hand braces the ball's wrist as it opens, then drops away", () => {
  for (const [stance, y] of EYES) {
    for (const pitch of PITCHES) {
      const eye = { y, ahead: 0.12, pitch };
      const where = `eye at ${y} m, pitch ${pitch}`;
      solve(HUMAN, posed(state(true, 0, stance), START + BALL_OPENED, eye), solved);
      expect(apart(B_FINGERS_L, B_HAND_R), where).toBeLessThan(0.15);
      solve(HUMAN, posed(state(true, 0, stance), START + BALL_OPENED + 4, eye), solved);
      expect(apart(B_FINGERS_L, B_HAND_R), where).toBeGreaterThan(0.3);
    }
  }
});

test("the right palm cups inward and faces the flight at release and catch", () => {
  const palm = new Float64Array(3);
  for (const [stance, y] of EYES) {
    for (const pitch of [null, ...PITCHES]) {
      const eye = pitch === null ? null : { y, ahead: 0.12, pitch };
      for (const t of [0, BALL_RELEASE, BALL_OPENED, BALL_CATCH]) {
        const cast = posed(state(true, 0, stance), START + t, eye);
        solve(HUMAN, cast, solved);
        quatRotate(solved.rot, B_HAND_R * 4, 0, -1, 0, palm, 0);
        const where = `stance ${stance}, pitch ${pitch}, tick ${t}`;
        expect(palm[0]!, where).toBeGreaterThan(t === 0 ? 0 : 0.15);
        if (t === BALL_RELEASE || t === BALL_CATCH) {
          const forward = palm[1]! * Math.sin(pitch ?? 0) + palm[2]! * Math.cos(pitch ?? 0);
          expect(forward, where).toBeGreaterThan(0.2);
        }
        if (t === BALL_OPENED) {
          // The right forearm points along its local -X. Flexing the wrist turns its palm back toward the elbow.
          quatRotate(cast.rot, B_HAND_R * 4, 0, -1, 0, palm, 0);
          expect(palm[0]!, where).toBeGreaterThan(0);
        }
      }
    }
  }
});

test("the thrower sees the whole grip through the wind-up", () => {
  for (const [stance, y] of EYES) {
    for (const pitch of PITCHES) {
      const eye = { y, ahead: 0.12, pitch };
      for (const t of [0, 1, 2.5, 4, 5]) {
        solve(HUMAN, posed(state(true, 0, stance), START + t, eye), solved);
        const grip = seen(solved.pos, B_PROP_R * 3, eye);
        const where = `pitch ${pitch}, tick ${t}`;
        expect(grip.off, where).toBeGreaterThan(0.24);
        expect(Math.abs(grip.across), where).toBeLessThan(0.7);
        expect(Math.abs(grip.up), where).toBeLessThan(0.75);
      }
    }
  }
});

test("the caught ball settles into an upturned palm without flipping", () => {
  const palm = new Float64Array(3);
  for (const pitch of [-1.15, -0.8, -0.32, 0, 0.5]) {
    const eye = { y: 1.62, ahead: 0.12, pitch };
    const previous = new Float64Array(3);
    for (let t = BALL_CATCH; t <= BALL_TICKS; t += 0.5) {
      solve(HUMAN, posed(state(true), START + t, eye), solved);
      quatRotate(solved.rot, B_HAND_R * 4, 0, -1, 0, palm, 0);
      if (t > BALL_CATCH) {
        const facing = palm[0]! * previous[0]! + palm[1]! * previous[1]! + palm[2]! * previous[2]!;
        expect(facing, `pitch ${pitch}, tick ${t}`).toBeGreaterThan(Math.cos(Math.PI / 6));
      }
      previous.set(palm);
    }
    const up = palm[1]! * Math.cos(pitch) - palm[2]! * Math.sin(pitch);
    expect(up).toBeGreaterThan(0.25);
  }
});

test("looking steeply down keeps the caught ball on the same side of the hand", () => {
  const palm = new Float64Array(3);
  function facing(stance: number, y: number, pitch: number, tick: number): number[] {
    solve(HUMAN, posed(state(true, 0, stance), START + tick, { y, ahead: 0.12, pitch }), solved);
    quatRotate(solved.rot, B_HAND_R * 4, 0, -1, 0, palm, 0);
    return [palm[0]!, palm[1]! * Math.cos(pitch) - palm[2]! * Math.sin(pitch), palm[1]! * Math.sin(pitch) + palm[2]! * Math.cos(pitch)];
  }
  for (const [stance, y] of EYES) {
    for (const t of [BALL_CATCH, BALL_CATCH + 3.5, BALL_CATCH + 4.5, BALL_TICKS]) {
      const shallow = facing(stance, y, -0.32, t);
      for (const pitch of [-0.8, -1.15, -1.45]) {
        const down = facing(stance, y, pitch, t);
        const dot = shallow[0]! * down[0]! + shallow[1]! * down[1]! + shallow[2]! * down[2]!;
        expect(dot, `pitch ${pitch}, tick ${t}`).toBeGreaterThan(0.8);
      }
    }
  }
});

test("the wrist gives a little as the ball is caught and comes back", () => {
  for (const eye of [null, { y: 1.62, ahead: 0.12, pitch: 0 }]) {
    const height = (t: number): number => (solve(HUMAN, posed(state(true), START + t, eye), solved), solved.pos[B_HAND_R * 3 + 1]!);
    const caught = height(BALL_CATCH);
    let low = caught;
    for (let t = BALL_CATCH + 0.5; t <= BALL_CATCH + 1.5; t += 0.25) low = Math.min(low, height(t));
    const where = eye ? "from its eye" : "from outside";
    expect(low, where).toBeLessThan(caught - 0.03);
    expect(height(BALL_CATCH + 2.5), where).toBeGreaterThan(low + 0.02);
  }
});

test("the carried ball shows low on the right of its own view", () => {
  const eye = { y: 1.62, ahead: 0.05, pitch: 0 };
  solve(HUMAN, posed(state(false), START, eye), solved);
  const s = seen(solved.pos, B_PROP_R * 3, eye);
  expect(s.across).toBeGreaterThan(0.15);
  expect(s.across).toBeLessThan(0.75);
  expect(s.up).toBeGreaterThan(-0.85);
  expect(s.up).toBeLessThan(-0.1);
});

test("the hand lets go open, stays open through the hold, and closes on the catch", () => {
  const s = new Float64Array(SAMPLE);
  const curl = (t: number): number => (sampleMove(BALL_CAST_MOVE, t, s), s[S_RIGHT + S_CURL]!);
  expect(curl(BALL_RELEASE)).toBeLessThan(curl(0) - 0.2);
  for (let t = BALL_OPEN; t <= BALL_SHUT; t += 0.25) {
    expect(curl(t), `tick ${t}`).toBeLessThan(0.35);
    expect(curl(t), `tick ${t}`).toBeGreaterThan(-0.02);
  }
  // The fingers work while the stream runs.
  let most = -1, least = 2;
  for (let t = BALL_OPEN + 2; t <= BALL_SHUT; t += 0.25) (most = Math.max(most, curl(t))), (least = Math.min(least, curl(t)));
  expect(most - least).toBeGreaterThan(0.15);
  expect(curl(BALL_CATCH)).toBeGreaterThan(curl(0) - 0.1);
  for (const t of [2.5, 4, BALL_CATCH, BALL_CATCH + 1.5]) expect(curl(t)).toBeLessThanOrEqual(curl(0) + 0.005);
  expect(curl(BALL_CATCH - 2)).toBeLessThan(0.3);
});

test("castAway is true from the release until the catch, and only for a ball's act", () => {
  const st = state(true);
  for (let e = 0; e <= BALL_TICKS + 2; e += 0.25) expect(castAway(st, START + e), `tick ${e}`).toBe(e >= BALL_RELEASE && e < BALL_CATCH);
  expect([castAt(st, START + 21), castFraction(st, START + 12)]).toEqual([21, 12 / BALL_TICKS]);
  expect(castAway(state(false), START + 20)).toBe(false);
  expect(castAway(state(true, 0, STANCE_STAND, POSE_PLAIN), START + 10)).toBe(false);
  // An act given twice the ticks plays the cast at half the speed.
  const slow = state(true);
  slow.coolTicks = 2 * BALL_TICKS;
  expect([castAway(slow, START + 2 * BALL_RELEASE - 0.5), castAway(slow, START + 2 * BALL_RELEASE)]).toEqual([false, true]);
});

test("a ball's cast is posed the same on the server's path and on a watcher's", () => {
  const reg = coreRegistry();
  const ball = reg.index.get("core:soul_ball")!;
  const word = state(true, 6).pack();
  const server = new AnimState(), client = new AnimState();
  const g = new Gait();
  const drawn = new Pose(HUMAN_BONES);
  for (let e = 0; e <= BALL_TICKS; e += 0.5) {
    const tick = START + e;
    server.unpack(word);
    client.unpack(word);
    server.seed = client.seed = 37;
    wield(server, reg, ball);
    wield(client, reg, ball);
    expect([client.wields, client.coolTicks]).toEqual([POSE_BALL, BALL_TICKS]);
    humanHitPose(anim, server, tick, 0, 0, 0, 0, null, pose);
    advanceHuman(anim, g, client, tick, 0, 0, 0);
    humanPose(anim, client, tick, drawn, g);
    expect(rot(drawn), `tick ${e}`).toEqual(rot(pose));
    expect(castAway(client, tick)).toBe(castAway(server, tick));
    // No pose of it reaches out of the sphere a shot is tested against first.
    solve(HUMAN, pose, solved);
    for (let bone = 0; bone < HUMAN_BONES; bone++) {
      expect(Math.hypot(solved.pos[bone * 3]!, solved.pos[bone * 3 + 1]! - BODY_REACH_Y, solved.pos[bone * 3 + 2]!)).toBeLessThan(BODY_REACH);
    }
  }
});

test("a grenade's throw still plays the library's throw, and it rests as bare hands do", () => {
  const throwing: Clip = anim.throwing!;
  expect(throwing).not.toBeNull();
  const grenade = state(true, 0, STANCE_STAND, POSE_PLAIN);
  const e = 6;
  const p = posed(grenade, START + e);
  const want = new Pose(HUMAN_BONES);
  sampleClip(throwing, (e / SWING_TICKS) * (throwing.frames - 1), want);
  for (let k = 0; k < 4; k++) expect(p.rot[B_UPPER_ARM_R * 4 + k]!).toBeCloseTo(want.rot[B_UPPER_ARM_R * 4 + k]!, 6);
  expect(rot(p)).not.toEqual(rot(posed(state(true), START + e)));
  const bare = new AnimState();
  bare.setAction(ACT_NONE, HOLD_HANDS, 0);
  expect(rot(posed(state(false, 0, STANCE_STAND, POSE_PLAIN), START))).toEqual(rot(posed(bare, START)));
  expect(rot(posed(grenade, START))).toEqual(rot(posed(bare, START)));
  // A ball's act is a long one: it still holds the ball out at a tick past a throw's end.
  const out = posed(state(true), START + 20);
  expect(out.rot.subarray(0, B_UPPER_LEG_L * 4)).not.toEqual(posed(state(false), START + 20).rot.subarray(0, B_UPPER_LEG_L * 4));
});

test("the fingertips squeeze before release and cushion the returning ball", () => {
  const eye = { y: 1.62, ahead: .12, pitch: -.65 };
  const curl = (at: number) => Math.abs(posed(state(true), START + at, eye).rot[B_FINGERTIPS_R * 4 + 2]!);
  expect(curl(3)).toBeGreaterThan(curl(0));
  expect(curl(BALL_RELEASE)).toBeLessThan(curl(0) / 2);
  expect(curl(BALL_CATCH + 1)).toBeGreaterThan(curl(BALL_CATCH));
  expect(curl(BALL_CATCH + 1)).toBeGreaterThan(curl(BALL_TICKS));
});

test("the lens turns toward the eye while the ball rests in the palm", () => {
  const lens = new Float64Array(3);
  for (const pitch of [-1.2, 0, .75]) {
    const eye = { y: 1.62, ahead: .12, pitch };
    solve(HUMAN, posed(state(false), START, eye), solved);
    quatRotate(solved.rot, B_PROP_R * 4, 0, 0, 1, lens, 0);
    const at = B_PROP_R * 3;
    const x = -solved.pos[at]!, y = eye.y - solved.pos[at + 1]!, z = eye.ahead - solved.pos[at + 2]!;
    const facing = (x * lens[0]! + y * lens[1]! + z * lens[2]!) / Math.hypot(x, y, z);
    expect(facing).toBeGreaterThan(.25);
  }
});
