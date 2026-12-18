import { expect, test } from "bun:test";
import { weaponGrip } from "../../client/core/render/weapon-grip.ts";
import "../../client/core/render/own-arms.ts";
import { B_FINGERS_R, B_HAND_L, B_HAND_R, B_PROP_L, B_PROP_R, HUMAN } from "../../shared/anim/human.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { PoseBuilder } from "../../shared/anim/pose-builder.ts";
import { solve, Solved } from "../../shared/anim/skeleton.ts";
import { quatUnrotate } from "../../shared/math/quat.ts";
import { ACT_COOL, ACT_EQUIP, ACT_NONE, ACT_RELOAD, ACT_SWING, HOLD_PISTOL, HOLD_RIFLE, POSE_LAUNCHER, POSE_SIGHTED } from "../../shared/sim/weapon.ts";
import { expectSighted } from "../fixtures/gun-cast.ts";

function held(hold: number, pitch: number, act = ACT_NONE, age = 0, aspect = 16 / 9) {
  const st = new AnimState();
  st.wields = POSE_SIGHTED;
  st.setAction(act, hold, 80);
  const b = new PoseBuilder().turn(B_PROP_R, -pitch * 180 / Math.PI, 0, 3);
  const gun = new Float64Array(4), after = new Float64Array(4);
  b.rotation(B_PROP_R, gun, 0);
  const ahead = pitch < 0 ? .125 : 0, joints = new Float32Array(HUMAN.rest.length);
  expect(weaponGrip(b.pose, st, 80 + age, 1.62, ahead, pitch, .25, 2, HUMAN.rest, .61, aspect, joints)).toBe(true);
  b.from(b.pose);
  b.rotation(B_PROP_R, after, 0);
  const dot = after.reduce((sum, v, i) => sum + gun[i]! * v, 0);
  expect(Math.abs(dot)).toBeCloseTo(1, 5);
  const solved = new Solved(HUMAN.bones);
  solve(HUMAN, b.pose, solved, HUMAN.rest, null, joints);
  const point = (bone: number) => solved.pos.slice(3 * bone, 3 * bone + 3);
  const r = point(B_PROP_R), l = point(B_PROP_L), support = new Float64Array(3);
  quatUnrotate(gun, 0, l[0]! - r[0]!, l[1]! - r[1]!, l[2]! - r[2]!, support, 0);
  return { b, support, r, ahead };
}

test("both hands stay in view and the support stays on the gun through steep looks", () => {
  for (const hold of [HOLD_RIFLE, HOLD_PISTOL]) {
    for (const pitch of [-1.05, 0, 1.05]) {
      const { b, support, ahead } = held(hold, pitch, ACT_NONE, 0, .75);
      const target = hold === HOLD_RIFLE ? [0, -.005, .19] : [0, -.047, -.002];
      target.forEach((v, i) => expect(support[i]!).toBeCloseTo(v, 4));
      for (const bone of [B_HAND_L, B_HAND_R, B_FINGERS_R]) {
        const [x, y, z] = b.joint(bone);
        const depth = (z - ahead) * Math.cos(pitch) + (y - 1.62) * Math.sin(pitch);
        const rise = (y - 1.62) * Math.cos(pitch) - (z - ahead) * Math.sin(pitch);
        expect(Math.abs(x)).toBeLessThan(depth * Math.tan(.61) * .75);
        expect(Math.abs(rise)).toBeLessThan(depth * Math.tan(.61));
      }
    }
  }
});

test("recoil draws both hands back together and settles on the same sight line", () => {
  const rest = held(HOLD_RIFLE, 0);
  const shot = held(HOLD_RIFLE, 0, ACT_COOL);
  const settled = held(HOLD_RIFLE, 0, ACT_COOL, 6);
  expect(shot.r[2]).toBeLessThan(rest.r[2]! - .02);
  expect(shot.support[2]).toBeCloseTo(rest.support[2]!, 5);
  expect(settled.r[2]).toBeCloseTo(rest.r[2]!, 5);
  held(HOLD_PISTOL, .4, ACT_RELOAD, 2);
  held(HOLD_RIFLE, -.3, ACT_EQUIP, 8);
});

test("the launcher, gun bash and lowered reload retain their authored poses", () => {
  const b = new PoseBuilder(), st = new AnimState();
  for (const [pose, act] of [[POSE_LAUNCHER, ACT_NONE], [POSE_SIGHTED, ACT_SWING], [POSE_SIGHTED, ACT_RELOAD]] as const) {
    st.wields = pose;
    st.setAction(act, HOLD_RIFLE, 40);
    expect(weaponGrip(b.pose, st, 50, 1.62, 0, 0, 0, 0, HUMAN.rest, .61, 1, new Float32Array(HUMAN.rest.length))).toBe(false);
  }
});

test("the late arm solver keeps the drawn muzzle aligned with the shot", () => {
  expectSighted("rifle", "round_rifle", HOLD_RIFLE);
  expectSighted("pistol", "round_pistol", HOLD_PISTOL);
});
