import { expect, test } from "bun:test";
import { type StrikeContact } from "../../client/core/render/strike-contact.ts";
import { STANCE_CROUCH, STANCE_STAND } from "../../shared/sim/character.ts";
import { ownArms, ToolCarry } from "../../client/core/render/own-arms.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { B_FINGERTIPS_R, B_HAND_R, B_PROP_L, B_PROP_R, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { boneToModel, solve, Solved } from "../../shared/anim/skeleton.ts";
import { ACT_NONE, ACT_SWING, HOLD_PICK, HOLD_TOOL } from "../../shared/sim/weapon.ts";

const state = new AnimState(), solved = new Solved(HUMAN_BONES);
const eyeY = 1.62, eyeZ = .12, degree = Math.PI / 180;

function point(tick: number, fov: number, aspect: number, edge: number, haft: number, tool?: ToolCarry, phase = 0, hit?: StrikeContact): number[] {
  const pose = new Pose(HUMAN_BONES), out = [0, 0, 0];
  ownArms(pose, state, tick, eyeY, eyeZ, 0, phase, 0, undefined, HUMAN.rest, fov * degree / 2, aspect, tool, hit);
  solve(HUMAN, pose, solved);
  boneToModel(solved, B_PROP_R, 0, edge, haft, out);
  return [out[0]!, out[1]! - eyeY, out[2]! - eyeZ];
}

const minus = (a: number[], b: number[]) => a.map((v, i) => v - b[i]!);
const unit = (a: number[]) => a.map(v => v / Math.hypot(...a));

for (const pick of [false, true]) for (const odd of [0, 1]) {
  const name = (pick ? "pick" : "chop") + (odd ? "_b" : "_a");
  test(`${name} drives its cutting edge through the crosshair`, () => {
    const start = 1000 + odd;
    state.setAction(ACT_SWING, HOLD_TOOL | (pick ? HOLD_PICK : 0), start);
    const edge = pick ? .185 : .116, haft = pick ? .285 : .30;
    for (const fov of [70, 85, 100]) for (const aspect of [4 / 3, 16 / 9, 21 / 9]) {
      for (const tick of [4.5, 5, 5.5]) {
        const at = start + tick, sample = `${name}, ${tick} ticks, ${fov}°, ${aspect.toFixed(2)}:1`;
        const tip = point(at, fov, aspect, edge, haft), grip = point(at, fov, aspect, 0, 0);
        const blade = unit(minus(point(at, fov, aspect, 1, 0), grip));
        const shaft = minus(point(at, fov, aspect, 0, 1), grip);
        const velocity = unit(minus(point(at + .02, fov, aspect, edge, haft), point(at - .02, fov, aspect, edge, haft)));
        expect(Math.acos(Math.min(1, blade.reduce((sum, v, i) => sum + v * velocity[i]!, 0))) / degree, sample + " edge").toBeLessThan(30);
        expect(Math.atan2(Math.abs(shaft[2]!), Math.abs(shaft[1]!)) / degree, sample + " haft").toBeLessThan(15);
        expect(Math.atan2(Math.hypot(tip[0]!, tip[1]!), tip[2]!) / degree, sample + " aim").toBeLessThan(6);
      }
    }
  });
}

test("close targets stop the bit at the bark and distant targets use full reach", () => {
  const at = 1005;
  for (const pick of [false, true]) {
    state.setAction(ACT_SWING, HOLD_TOOL | (pick ? HOLD_PICK : 0), 1000);
    for (const strikeDistance of [.18, .35, .5, .65, 2.6]) {
      const hit: StrikeContact = { strikeAt: at, strikeMaterial: "wood", strikeDistance };
      const tip = point(at, 70, 16 / 9, pick ? .185 : .116, pick ? .285 : .30, undefined, 0, hit);
      expect(Math.abs(tip[2]! - Math.max(.35, Math.min(.65, strikeDistance)))).toBeLessThan(.02);
      expect(Math.hypot(tip[0]!, tip[1]!)).toBeLessThan(.025);
    }
  }
});

test("the moving tool stays framed as it goes from walking to sprint and crouch", () => {
  const tool = new ToolCarry(), fov = 70, aspect = 16 / 9, half = Math.tan(fov * degree / 2);
  state.setAction(ACT_NONE, HOLD_TOOL, 0);
  let tick = 1000, was: number[] | null = null;
  for (const [name, speed, stance, grounded] of [
    ["idle", 0, STANCE_STAND, true], ["walk", 1.4, STANCE_STAND, true], ["run", 4.5, STANCE_STAND, true],
    ["sprint", 7.2, STANCE_STAND, true], ["air", 4, STANCE_STAND, false], ["crouch", .6, STANCE_CROUCH, true],
  ] as const) {
    state.stance = stance; state.grounded = grounded;
    for (let i = 0; i < 20; i++, tick += .5) {
      tool.step(state, tick, speed, 0, 0, grounded ? 0 : -7);
      const tip = point(tick, fov, aspect, .116, .30, tool, tick / 15);
      if (was) expect(Math.hypot(...minus(tip, was)), name).toBeLessThan(.09);
      if (i === 19) {
        const across = Math.abs(tip[0]!) / (tip[2]! * half * aspect), up = tip[1]! / (tip[2]! * half);
        expect(across, name).toBeLessThan(name === "sprint" ? 1.3 : 1);
        expect(Math.abs(up), name).toBeLessThan(1);
      }
      was = tip;
    }
  }
  state.stance = STANCE_STAND; state.grounded = true;
});

test("the pick guide hand slides down the shaft and both grips hold at impact", () => {
  for (const pitch of [-1.33, 0, 1.27]) {
    const start = 1000;
    state.setAction(ACT_SWING, HOLD_TOOL | HOLD_PICK, start);
    const sample = (age: number) => {
      const pose = new Pose(HUMAN_BONES);
      ownArms(pose, state, start + age, eyeY, eyeZ, pitch, 0, 0);
      solve(HUMAN, pose, solved);
      const front = Array.from(solved.pos.subarray(B_PROP_L * 3, B_PROP_L * 3 + 3));
      const back = Array.from(solved.pos.subarray(B_PROP_R * 3, B_PROP_R * 3 + 3));
      const gap = Math.hypot(...minus(front, back)), target = [0, 0, 0];
      boneToModel(solved, B_PROP_R, 0, 0, gap, target);
      return { gap, drift: Math.hypot(...minus(front, target)), curl: Math.abs(pose.rot[B_FINGERTIPS_R * 4 + 2]!) };
    };
    const high = sample(3), hit = sample(5);
    expect(hit.drift).toBeLessThan(.001);
    expect(high.drift).toBeLessThan(.001);
    expect(high.gap - hit.gap).toBeGreaterThan(.03);
    expect(hit.curl).toBeGreaterThan(high.curl);
  }
});

test("the tool wrist rests inside the lower edge at a 68 degree field of view", () => {
  state.setAction(ACT_NONE, HOLD_TOOL, 0);
  point(0, 68, 16 / 9, 0, 0);
  const y = solved.pos[B_HAND_R * 3 + 1]! - eyeY, z = solved.pos[B_HAND_R * 3 + 2]! - eyeZ;
  expect(-y / (z * Math.tan(34 * degree))).toBeLessThan(.85);
});
