import type { Pose } from "../../../shared/anim/clip.ts";
import { B_NECK, B_PROP_L, B_PROP_R } from "../../../shared/anim/human.ts";
import { arm, reach, type Side } from "../../../shared/anim/limb-pose.ts";
import { actElapsed, PITCH_STEPS, smooth, type AnimState } from "../../../shared/anim/pose.ts";
import { PoseBuilder } from "../../../shared/anim/pose-builder.ts";
import { gripRotation, reachShoulder, rollForearm } from "../../../shared/anim/strikes.ts";
import { quatMul, quatNlerp, quatRotate, quatUnrotate } from "../../../shared/math/quat.ts";
import { ACT_RELOAD, ACT_SWING } from "../../../shared/sim/weapon.ts";
import { BONE_FLOATS } from "./packet.ts";
import guide from "./chainsaw.json";

const { links, hub, nose, height, radius } = guide;
const span = nose - hub, pitch = (span + Math.PI * radius) / (links / 2);

function track(index: number, out: Float64Array, at: number): void {
  const d = index % (links / 2) * pitch, sign = index % links < links / 2 ? 1 : -1;
  const angle = Math.max(0, d - span) / radius;
  const c = sign * Math.cos(angle), s = sign * Math.sin(angle);
  out[at] = height + c * radius;
  out[at + 1] = (sign > 0 ? hub : nose) + sign * Math.min(d, span) + s * radius;
  out[at + 2] = c;
  out[at + 3] = s;
}

const bind = new Float64Array(4 * links), moving = new Float64Array(4);
for (let i = 0; i < links; i++) track(i, bind, i * 4);

// The alternate left and right bevels return to their starting pattern after four links.
function drive(rows: Float32Array, first: number, prop: number, rest: Float32Array, st: AnimState, tick: number, powered: boolean): void {
  const act = st.action & 7;
  const shift = !powered ? 0 : act === ACT_SWING ? actElapsed(st, tick) * 1.5 : act === ACT_RELOAD ? (tick % 16) * .25 : 0;
  const h = prop * BONE_FLOATS, r = B_PROP_R * 3;
  for (let i = 0; i < links; i++) {
    track(i + shift, moving, 0);
    const o = i * 4, y = bind[o]!, z = bind[o + 1]!;
    const c = moving[2]! * bind[o + 2]! + moving[3]! * bind[o + 3]!;
    const s = moving[3]! * bind[o + 2]! - moving[2]! * bind[o + 3]!;
    const dy = rest[r + 1]! + moving[0]! - c * y + s * z;
    const dz = rest[r + 2]! + moving[1]! - s * y - c * z;
    for (let k = 0; k < 12; k += 4) {
      const t = (first + i) * BONE_FLOATS + k, a = rows[h + k]!, b = rows[h + k + 1]!, d = rows[h + k + 2]!;
      rows[t] = a;
      rows[t + 1] = c * b + s * d;
      rows[t + 2] = c * d - s * b;
      rows[t + 3] = rows[h + k + 3]! + a * rest[r]! + b * dy + d * dz;
    }
  }
}

const tool = new Float64Array(4), palm = new Float64Array(4), offset = new Float64Array(3);
const trigger = new Float64Array(4), handle = new Float64Array(4), carry = new Float64Array(4);
const grip = new Float64Array(4), relaxed = new Float64Array(4), carryEye = new Float64Array(4), handleEye = new Float64Array(4);
gripRotation(-1, 0, 1, .24, 0, 0, 1, trigger);
gripRotation(-1, 1, 0, 0, 0, -1, .23, carry);
gripRotation(1, -1, 0, 0, 0, -.36, 1, handle);
gripRotation(-1, 1, 0, 0, 0, -.41, 1, carryEye);
gripRotation(1, 0, 0, -1, -1, -.26, 0, handleEye);
gripRotation(1, 0, .25, 1, .08, -1, .25, relaxed);
const builder = new PoseBuilder(), left = arm(1), right = arm(-1);
const target: [number, number, number] = [0, 0, 0], pole: [number, number, number] = [0, 0, 0];

function length(rest: Float32Array, a: number, b: number): number {
  a *= 3;
  b *= 3;
  return Math.hypot(rest[a]! - rest[b]!, rest[a + 1]! - rest[b + 1]!, rest[a + 2]! - rest[b + 2]!);
}

function grasp(side: Side, x: number, y: number, z: number, curl: number, brace: number): void {
  const { upper, lower, hand, shoulder, fingers, tips, thumb } = side > 0 ? left : right;
  const prop = side > 0 ? B_PROP_L : B_PROP_R, r = builder.rest;
  const a = length(r, upper, lower), b = length(r, lower, hand), p = 3 * prop, h = 3 * hand;
  quatRotate(palm, 0, r[p]! - r[h]!, r[p + 1]! - r[h + 1]!, r[p + 2]! - r[h + 2]!, offset, 0);
  target[0] = x - offset[0]!;
  target[1] = y - offset[1]!;
  target[2] = z - offset[2]!;
  pole[0] = side * .65;
  pole[1] = -.83;
  pole[2] = -.56;
  builder.aim(shoulder, side, -.18, mix(-.36, .38, brace));
  reachShoulder(builder, shoulder, upper, target[0], target[1], target[2], (a + b) * .992);
  reach(builder, upper, lower, a, b, target, pole);
  rollForearm(builder, side, palm);
  builder.rotate(hand, palm, 0).rotate(prop, tool, 0);
  builder.straighten(fingers).local(fingers, 0, 0, -60 * side * curl);
  builder.straighten(tips).local(tips, 0, 0, -112 * side * curl);
  builder.straighten(thumb).local(thumb, 0, -64 * side * curl, 19 * side);
}

function mix(a: number, b: number, weight: number): number {
  return a + (b - a) * weight;
}

// The palm rests on the top bar until the other hand takes its weight.
function pose(out: Pose, rest: Float32Array, st: AnimState, tick: number, eyeY: number, ahead: number, look: number, powered: boolean,
    phase: number, speed: number, motion: Float64Array | undefined, joints: Float32Array, scales: Float32Array | null = null): void {
  builder.from(out, rest);
  const first = eyeY > 0, neck = builder.joint(B_NECK);
  const act = st.action & 7;
  const run = powered && (act === ACT_RELOAD || act === ACT_SWING);
  const stride = phase * 2 * Math.PI, gait = smooth(speed / 3);
  const step = -Math.sin(stride - .46) * gait, trail = -Math.sin(stride - 1.27) * gait;
  let lift = run ? 1 : 0, feed = powered && act === ACT_SWING ? 1 : 0;
  if (motion) {
    const dt = tick - motion[0]!;
    if (dt >= 0 && dt < 9 && motion[0]! > 0) {
      lift = run ? Math.min(1, motion[1]! + dt / 7) : Math.max(0, motion[1]! - dt / 7);
      feed = mix(motion[2]!, feed, 1 - Math.exp(-dt * .7));
    }
    motion[0] = tick;
    motion[1] = lift;
    motion[2] = feed;
  }
  const brace = smooth(lift), press = smooth(feed) * brace;
  const support = smooth(lift / .53), rear = smooth((lift - .46) / .54);
  const pitch = first ? look : .77 * brace * st.pitch * Math.PI / (2 * PITCH_STEPS);
  const up = Math.sin(pitch), forward = Math.cos(pitch);
  const buzz = run ? (.0017 + .006 * press) * (Math.sin(tick * 2.53) + .38 * Math.sin(tick * 3.4)) : 0;
  const breath = .007 * Math.sin(tick * .14) + .016 * step;
  const low = first ? 0 : smooth((1.12 - neck[1]) / .76);
  const hang = first ? .475 + .025 * step : .055 + .118 * step + .32 * low;
  const depth = mix(hang, first ? .27 : .185, brace) + (first ? .055 : .136) * press + buzz;
  const drop = mix(first ? .258 : .605 - step * step * .02, first ? .313 : .39, brace) - (first ? .014 : .173) * press + breath;
  const tilt = pitch + mix(first ? -.05 + trail * .044 : mix(-.234 + trail * .144, .02, low), first ? .069 : -.106, brace) + (first ? .113 : .185) * press + buzz;
  const y = first ? eyeY : neck[1], z = first ? ahead : neck[2];
  const spread = mix(first ? -.404 : -.349, first ? -.412 : -.272, brace) + (first ? .039 : .079) * press;
  const cross = mix(first ? .104 : -.12, first ? .58 : .36, brace) - press * (first ? .165 : .163);
  const cant = first ? mix(.86, -.24 + press * .1, brace) : mix(.96, .88, brace);
  gripRotation(1, cross, Math.sin(tilt), Math.cos(tilt), cant, -forward * (1 - cant), up * (1 - cant), tool);

  const p = B_PROP_R * 3, h = right.hand * 3;
  const top = .175 * (scales?.[p + 1] ?? 1), front = .287 * (scales?.[p + 2] ?? 1);
  const open = 4 * rear * (1 - rear);
  const gripX = -.04 * support * (1 - rear) - .12 * open;
  const gripY = top * (1 - rear) + .046 * open, gripZ = front * (1 - rear);
  quatNlerp(grip, 0, carry, 0, carryEye, 0, first ? 1 : low);
  quatNlerp(grip, 0, grip, 0, trigger, 0, rear);
  quatMul(palm, 0, tool, 0, grip, 0);
  // The prop bone is at the trigger. Move it back from the grip in wrist space.
  quatUnrotate(grip, 0, -gripX, -gripY, -gripZ, joints, p);
  if (scales) for (let i = 0; i < 3; i++) joints[p + i]! /= scales[h + i]!;
  // A crouch or crawl brings the bar forward and keeps its teeth above ground.
  quatRotate(tool, 0, 0, -top * (1 - brace), -front * (1 - brace), offset, 0);
  const tx = spread + offset[0]!, tz = z + forward * depth + up * drop + offset[2]!;
  let ty = y - forward * drop + up * depth + offset[1]!;
  if (!first) ty = Math.max(ty, .15, .09 - Math.sin(tilt) * nose);
  quatRotate(tool, 0, gripX, gripY, gripZ, offset, 0);
  grasp(-1, tx + offset[0]!, ty + offset[1]!, tz + offset[2]!, 1 - .65 * open, first ? 1 : brace);
  const rail = builder.point(B_PROP_R, .055 * support * (1 - rear) - gripX, top - gripY, front - gripZ);
  quatMul(palm, 0, tool, 0, first ? handleEye : handle, 0);
  quatNlerp(palm, 0, relaxed, 0, palm, 0, support);
  grasp(1, mix(.312, rail[0], support), mix(Math.max(.13, y - .58), rail[1], support),
    mix(z + .11 - step * .19 + .25 * low, rail[2], support), .25 + .75 * support, support);
  out.rot.set(builder.pose.rot);
}

export const chainsaw = { links, drive, pose };
