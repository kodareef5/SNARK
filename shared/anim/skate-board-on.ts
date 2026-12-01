// CMU 134_10 and 134_11, mirrored: the front ankle rises first, then bears weight while the back ankle clears the deck.
import { PI, detAtan2, detCos, detSin, wrapAngle } from "../math/scalar.ts";
import { quatAxis, quatMul, quatRotate } from "../math/quat.ts";
import { BOARD_ON_TICKS, boardFromX, boardFromY, boardFromYaw, boardFromZ, boardOnTicks, boardStandX, boardStandZ } from "../sim/skate-state.ts";
import { blendPose, Pose, sampleClip, type Clip } from "./clip.ts";
import { B_CHEST, B_HEAD, B_FOOT_L, B_FOOT_R, B_LOWER_ARM_L, B_LOWER_ARM_R, B_UPPER_ARM_L, B_UPPER_ARM_R, HUMAN, HUMAN_BONES } from "./human.ts";
import { mirrorPose } from "./emote.ts";
import { lookJoints, plantLookFeet } from "./look.ts";
import { solve, Solved } from "./skeleton.ts";
import { PoseBuilder } from "./pose-builder.ts";

const stand = new PoseBuilder().aim(B_UPPER_ARM_L, .13, -.9, -.09).aim(B_LOWER_ARM_L, .035, -.8, .20)
  .aim(B_UPPER_ARM_R, -.13, -.9, -.09).aim(B_LOWER_ARM_R, -.035, -.8, .20).pose;
const start = new Pose(HUMAN_BONES), mirrored = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES), joints = new Float32Array(HUMAN_BONES * 3);
const turn = new Float64Array(4), forward = new Float64Array(3);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const unit = (x: number): number => Math.max(0, Math.min(1, x));
const smooth = (x: number): number => { const t = unit(x); return t * t * (3 - 2 * t); };
const arc = (s: number): number => { const wave = detSin(PI * unit(s)); return wave * wave; };
const turnTo = (a: number, b: number, t: number): number => a + wrapAngle(b - a) * t;

/** How far along the walk each foot has reached. It stays at its footprint through the opposite step. */
function footprint(beat: number, steps: number, side: number): number {
  if (!steps) return 1;
  const leg = Math.min(steps - 1, Math.floor(beat)), last = (leg % 2 === side ? leg : leg - 1);
  if (last < 0) return 0;
  const next = Math.min(1, (last + 2) / steps), prev = last < 2 ? 0 : last / steps;
  return leg === last ? mix(prev, next, smooth(beat - leg)) : next;
}

/** The caller supplies the final coast pose and its contact targets; release both unchanged once the feet have settled. */
export function sampleBoardOn(phase: number, word: number, body: Pose, feet?: Float64Array, idle?: Clip | null,
  rest = HUMAN.rest, scale: Float32Array | null = null, switchExit = false): void {
  if (phase >= .999) return;
  const total = boardOnTicks(word), lead = total - BOARD_ON_TICKS, tick = phase * total;
  const walk = lead ? unit(tick / lead) : 1, t = unit((tick - lead - 4) / (BOARD_ON_TICKS - 4));
  const x0 = boardFromX(word), z0 = boardFromZ(word), y0 = boardFromY(word), yaw0 = boardFromYaw(word);
  const x = lead ? boardStandX(x0) : x0, z = lead ? boardStandZ(z0) : z0, endY = lead ? 0 : y0;
  const dx = x - x0, dz = z - z0, steps = lead ? Math.max(2, Math.ceil(Math.sqrt(dx * dx + dz * dz) / .36)) : 0;
  const beat = walk * steps, facing = lead ? detAtan2(dx, dz) : yaw0;
  const yawAt = (u: number): number => turnTo(yaw0, facing, smooth(u * Math.max(1, steps)));
  const yaw = yawAt(walk);
  const cx = mix(x0, x, walk), cz = mix(z0, z, walk), ground = mix(y0, endY, walk);
  const upper = smooth((t - .13) / .8), transfer = smooth((t - .21) / .49);
  if (idle) sampleClip(idle, 0, start);
  else { start.rot.set(stand.rot); start.root.set(stand.root); }
  if (switchExit) { mirrorPose(start, mirrored); start.rot.set(mirrored.rot); start.root.set(mirrored.root); }
  lookJoints(rest, scale, joints);
  solve(HUMAN, start, solved, rest, scale, joints);
  if (scale) plantLookFeet(start, solved, scale, rest);
  const cos = detCos(yaw), sin = detSin(yaw), sx = solved.pos[0]!, sz = solved.pos[2]!;
  const startHipX = cx + sx * cos + sz * sin, startHipZ = cz - sx * sin + sz * cos;
  const rx = solved.pos[B_FOOT_R * 3]! - sx, rz = solved.pos[B_FOOT_R * 3 + 2]! - sz;
  const trailX = rx * cos + rz * sin, trailZ = rz * cos - rx * sin;
  const hipsX = mix(startHipX + trailX * .65 * arc(t / .52), body.root[0]!, transfer);
  const hipsZ = mix(startHipZ + trailZ * .65 * arc(t / .52), body.root[2]!, transfer) + .037 * arc((t - .33) / .49);
  const hipsY = mix(solved.pos[1]! - .935 + ground, body.root[1]!, smooth((t - .52) / .45))
    - .095 * arc((t - .03) / .67) - .040 * arc((t - .68) / .32) + .014 * arc(beat % 1) * (1 - t);
  quatAxis(turn, 0, 0, 1, 0, yaw);
  quatMul(start.rot, 0, turn, 0, start.rot, 0);
  blendPose(body, start, body, upper);
  body.root[0] = hipsX; body.root[1] = hipsY; body.root[2] = hipsZ;
  const load = arc((t - .12) / .72);
  quatAxis(turn, 0, 1, 0, 0, load * .14);
  quatMul(body.rot, B_CHEST * 4, body.rot, B_CHEST * 4, turn, 0);
  quatAxis(turn, 0, 1, 0, 0, -load * .08);
  quatMul(body.rot, B_HEAD * 4, body.rot, B_HEAD * 4, turn, 0);
  if (!feet) return;
  for (let side = 0; side < 2; side++) {
    const at = side * 4, left = side === 0, foot = left ? B_FOOT_L : B_FOOT_R;
    const footX = solved.pos[foot * 3]!, footZ = solved.pos[foot * 3 + 2]!;
    const where = footprint(beat, steps, side), direction = yawAt(where);
    const c = detCos(direction), s = detSin(direction);
    const startX = mix(x0, x, where) + footX * c + footZ * s;
    const startZ = mix(z0, z, where) - footX * s + footZ * c;
    quatRotate(solved.rot, foot * 4, 0, 0, 1, forward, 0);
    const swing = left ? unit((t - .08) / .32) : unit((t - .53) / .33);
    const step = smooth(swing), hiking = walk < 1 && Math.floor(beat) % 2 === side ? .095 * arc(beat % 1) : 0;
    // Foot targets use the bind ankle and the rig's setback; the worn sole sits 9.6 cm lower off the deck.
    const setback = left ? .038 : .017;
    feet[at] = mix(startX, feet[at]!, step);
    feet[at + 2] = mix(startZ + HUMAN.rest[2]! + setback, feet[at + 2]!, step);
    feet[at + 1] += (mix(y0, endY, where) - .096) * (1 - step) + hiking + (left ? .21 : .20) * arc(swing);
    feet[at + 3] = turnTo(direction + detAtan2(forward[0]!, forward[2]!), feet[at + 3]!, step);
  }
}
