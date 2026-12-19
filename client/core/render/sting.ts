import type { Pose } from "../../../shared/anim/clip.ts";
import { B_CHEST, B_HEAD, B_HIPS, B_UPPER_ARM_L, B_UPPER_ARM_R, B_LOWER_ARM_L, B_LOWER_ARM_R,
  B_HAND_L, B_HAND_R, B_UPPER_LEG_L, B_UPPER_LEG_R, B_LOWER_LEG_L, B_LOWER_LEG_R, B_FOOT_L, B_FOOT_R } from "../../../shared/anim/human.ts";
import type { Solved } from "../../../shared/anim/skeleton.ts";
import { quatAxis, quatMul } from "../../../shared/math/quat.ts";
import type { Stroke } from "../wyvern-fx.ts";

const joints = [B_CHEST, B_HIPS, B_LOWER_ARM_L, B_HAND_L, B_LOWER_ARM_R, B_HAND_R,
  B_LOWER_LEG_L, B_FOOT_L, B_LOWER_LEG_R, B_FOOT_R];
const parent = [0, 0, 0, 2, 0, 4, 1, 6, 1, 8];
const turn = new Float32Array(4);
function bend(p: Pose, bone: number, x: number, z: number, angle: number): void {
  quatAxis(turn, 0, x, 0, z, angle);
  quatMul(p.rot, bone * 4, p.rot, bone * 4, turn, 0);
}

export class Shock {
  readonly duration: number;
  readonly socket: string;
  readonly height: number;
  constructor(eel = false) {
    this.duration = eel ? 2 : 2.5;
    this.socket = eel ? "pulse" : "head";
    this.height = eel ? .2 : .96;
  }
  readonly points = joints.map((): [number, number, number] => [0, 0, 0]);
  seen = false;
  age = 0;

  // A strong initial contraction gives way to short, uneven kicks over the swimming stroke.
  contract(p: Pose): void {
    const t = this.age, pulse = .5 + .5 * Math.cos(23*t + .55*Math.sin(15*t));
    const k = Math.min(1, 6*(this.duration-t)) * (.36 + .64*pulse*pulse);
    const twist = k*Math.sin(49*t + Math.cos(13*t));
    bend(p, B_CHEST, 1, 0, -.23*k);
    bend(p, B_CHEST, 0, 1, .14*twist);
    bend(p, B_HEAD, 1, 0, .19*k);
    bend(p, B_UPPER_ARM_L, 0, 1, -.36*k-.26*twist);
    bend(p, B_UPPER_ARM_R, 0, 1, .36*k-.26*twist);
    bend(p, B_LOWER_ARM_L, 0, 1, 1.42*k+.16*twist);
    bend(p, B_LOWER_ARM_R, 0, 1, -1.32*k+.16*twist);
    bend(p, B_UPPER_LEG_L, 1, 0, -.24*k+.19*twist);
    bend(p, B_UPPER_LEG_R, 1, 0, -.24*k-.19*twist);
    bend(p, B_LOWER_LEG_L, 1, 0, .33*k);
    bend(p, B_LOWER_LEG_R, 1, 0, .28*k);
  }

  follow(solved: Solved, x: number, y: number, z: number, yaw: number): void {
    const c = Math.cos(yaw), s = Math.sin(yaw), p = solved.pos;
    for (let i = 0; i < joints.length; i++) {
      const out = this.points[i]!, j = joints[i]! * 3;
      out[0] = x + c*p[j]! + s*p[j+2]!;
      out[1] = y + p[j+1]!;
      out[2] = z + c*p[j+2]! - s*p[j]!;
    }
    this.seen = true;
  }

  draw(draw: Stroke): void {
    const t = this.age, fade = Math.min(1, (this.duration-t)*4);
    for (let i = 1; i < joints.length; i++) {
      const start = this.points[parent[i]!]!, end = this.points[i]!;
      const strength = fade * (.66 + .31*Math.cos(t*19 - i*2));
      draw(start, end, i === 1 ? .52 : .31, 3, t + .31*i, 0xc5faff, 0x206aff, strength);
      if (i % 2 && i > 1) draw(end, end, .2, 12, t + i, 0xc5faff, 0x206aff, strength*.75);
    }
  }
}
