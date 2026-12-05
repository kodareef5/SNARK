// The tek workstation's chair as the desk's holds see it: where a body's joints are against the desk, in its frame.

import type { Clip } from "../../shared/anim/clip.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { DESK, bodyToDesk } from "../../shared/anim/desk.ts";
import { HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";

const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);

/** The joints of `clip` at `frame` in the desk's frame, the body's feet `back` metres behind where they are when seated. */
export function deskJoints(clip: Clip, frame: number, back = 0): [number, number, number][] {
  sampleClip(clip, frame, pose);
  solve(HUMAN, pose, solved);
  const p = solved.pos, out: [number, number, number][] = [];
  for (let b = 0; b < HUMAN_BONES; b++) {
    const at = bodyToDesk(p[b * 3]!, p[b * 3 + 1]!, p[b * 3 + 2]!);
    at[2] += back;
    out.push(at);
  }
  return out;
}

/**
 * How far a point is into the desk, in metres: under its desktop (or the laptop's top over the laptop) and not in the
 * room for the knees. 0 or less is clear.
 */
export function intoDesk([x, y, z]: readonly number[]): number {
  if (!(z! < DESK.edge && z! > -DESK.edge && Math.abs(x!) < 1)) return 0;
  const [x0, x1, z0, z1, top] = DESK.laptop;
  const surface = x! > x0 && x! < x1 && z! > z0 && z! < z1 ? top : DESK.top;
  if (y! >= surface) return 0;
  if (Math.abs(x!) < DESK.knees && y! < DESK.under) return 0;
  return Math.min(surface - y!, DESK.edge - z!, Math.abs(x!) < DESK.knees ? y! - DESK.under : Infinity);
}

/** The joints that are hands and fingers, by name. */
export const HANDS = HUMAN.names.flatMap((n, b) => /hand|finger|thumb|prop/.test(n) ? [b] : []);
