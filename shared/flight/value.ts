// A learned correction to the guide's value (guide.ts) at a look's horizon: a small network (shared/learn/net.ts) read
// from value-net.json, fitted to the seconds the search's best plans achieved from states of the spot arena (the
// fitting tools are on the branch learn/value). Its inputs are the fight in the frame of the way it is fought
// (away from a pursuer, toward a body chased), mirrored so the suit drifts to its right, and scaled by the suit's measured
// envelope; it gives seconds to add to the guide's. With no file, or one made for other inputs, the guide alone serves.

import { forward, readNet, type Layout, type Net } from "../learn/net.ts";
import { JET_BOOST, JET_CAPACITY, JET_HOVER } from "../sim/character.ts";
import { guideOut, type GuideIn } from "./guide.ts";
import type { SuitEnvelope } from "./suit-envelope.ts";
import file from "./value-net.json" with { type: "json" };

export const VALUE_LAYOUT: Layout = {
  name: "suit-value",
  inputs: [
    ["fight", 2],
    ["gap", 4],
    ["velocity", 3],
    ["other", 6],
    ["energy", 4],
    ["jet", 6],
    ["view", 2],
    ["guide", 4],
  ],
  outputs: [["seconds", 1]],
};

export const VALUE_INPUTS = VALUE_LAYOUT.inputs.reduce((n, g) => n + g[1], 0);

/**
 * The network in use (null: the guide alone), the lab's switch, and whether it values a chase too: the arena's quarries
 * it learned from are scripted, steady wheels, and the lab's real ones are not caught as they are.
 */
export const VALUE: { net: Net | null; on: boolean; chase: boolean; why: string } = { net: null, on: true, chase: false, why: "" };

/** Takes the network in `f` for the value, or says why not and keeps the guide alone. */
export function useValueNet(f: unknown): boolean {
  const n = readNet(f, VALUE_LAYOUT);
  VALUE.net = typeof n === "string" ? null : n;
  VALUE.why = typeof n === "string" ? n : "";
  return VALUE.net !== null;
}

useValueNet(file);

/** Guide's seconds past which its value is read as this many, for the network. */
const GUIDE_MOST = 40;

/**
 * The network's inputs for the fight in `g`, with the guide's `seconds` for it and its findings (guideOut) beside: the
 * kind, the gap, the suit's and the other's velocities in the fight's frame, its energy and reserve, its jet, its view.
 */
export function valueInputs(g: GuideIn, env: SuitEnvelope, flee: boolean, seconds: number, out: Float64Array): void {
  const top = env.boost, e0 = (top * top) / (2 * env.gravity);
  // The frame: level, away from a pursuer or toward a body chased; across it to the right, as the suit drifts.
  let fx = flee ? g.x - g.ox : g.ox - g.x, fz = flee ? g.z - g.oz : g.oz - g.z;
  const level = Math.sqrt(fx * fx + fz * fz);
  if (level > 1e-3) {
    fx /= level;
    fz /= level;
  } else {
    fx = Math.sin(g.yaw);
    fz = Math.cos(g.yaw);
  }
  let rx = fz, rz = -fx;
  if (g.vx * rx + g.vz * rz < 0) {
    rx = -rx;
    rz = -rz;
  }
  const dy = g.y - g.oy, d = Math.sqrt(level * level + dy * dy);
  let i = 0;
  out[i++] = flee ? 1 : 0;
  out[i++] = g.flies ? 1 : 0;
  out[i++] = d / top;
  out[i++] = level / top;
  out[i++] = dy / top;
  out[i++] = g.radius / top;
  out[i++] = (g.vx * fx + g.vz * fz) / top;
  out[i++] = (g.vx * rx + g.vz * rz) / top;
  out[i++] = g.vy / top;
  out[i++] = (g.ovx * fx + g.ovz * fz) / top;
  out[i++] = (g.ovx * rx + g.ovz * rz) / top;
  out[i++] = g.ovy / top;
  out[i++] = flee ? g.top / top : 0;
  out[i++] = flee ? Math.min(g.accel, 3 * env.boostAccel) / env.boostAccel : 0;
  out[i++] = flee ? g.reach / top : 0;
  const speed2 = g.vx * g.vx + g.vy * g.vy + g.vz * g.vz;
  out[i++] = g.h / e0;
  out[i++] = (g.h + speed2 / (2 * env.gravity)) / e0;
  out[i++] = g.left / JET_CAPACITY;
  out[i++] = Math.max(-1, g.spare / JET_CAPACITY);
  out[i++] = g.coasts ? 1 : 0;
  out[i++] = g.boosts ? 1 : 0;
  out[i++] = g.grounded ? 1 : 0;
  out[i++] = g.thrust === JET_BOOST ? 1 : 0;
  out[i++] = g.thrust === JET_HOVER ? 1 : 0;
  out[i++] = g.thrust === 0 && g.coasts && !g.grounded ? 1 : 0;
  const vf = Math.sin(g.yaw) * fx + Math.cos(g.yaw) * fz, vr = Math.sin(g.yaw) * rx + Math.cos(g.yaw) * rz;
  out[i++] = vf;
  out[i++] = vr;
  out[i++] = Math.min(seconds, GUIDE_MOST) / 10;
  out[i++] = guideOut.caught ? 1 : 0;
  out[i++] = Math.min(guideOut.at, GUIDE_MOST) / 10;
  out[i++] = guideOut.brake ? 1 : 0;
}

const inputs = new Float64Array(VALUE_INPUTS);

/** Seconds the network adds to the guide's `seconds` for the fight in `g`; 0 with no network. */
export function learned(g: GuideIn, env: SuitEnvelope, flee: boolean, seconds: number): number {
  const net = VALUE.net;
  if (!net || !VALUE.on || (!flee && !VALUE.chase)) return 0;
  valueInputs(g, env, flee, seconds, inputs);
  return forward(net, inputs)[0]!;
}
