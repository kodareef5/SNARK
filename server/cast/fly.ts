// How Cast's pilots fly: straight up to a height over everything on the way, across at a cruise, and at the end over the
// target, held over it, or down on clear ground by it. Each tick's goal goes to the aircraft's own autopilot
// (shared/autopilot.ts), which turns it into the cyclic, collective and pedals, so the rotor model carries it as it
// carries a player's. Pure: the stage keeps the flight and hands the goal to its helicopter (CastAir).

import type { CarrierGoal } from "../../shared/autopilot.ts";

/** What a body's vehicle is. */
export type Craft = "car" | "boat" | "air";

/** An aircraft as its pilot sees it. */
export interface AirState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  grounded: boolean;
}

/** How a fly step ends: over the target, down on it, or held over it. */
export interface FlyHow {
  mode: "over" | "land" | "hover";
  /** Seconds a hover holds. */
  hover?: [number, number];
  /** Metres out it goes once round the target first. */
  round?: number;
  /** Down, it stays at the controls. */
  stay?: boolean;
  fast?: boolean;
}

/** One flight: its height, where it rose from, where it comes down, and what it holds between turns. */
export interface Flight {
  how: FlyHow;
  alt: number;
  /** Where it began to rise, held there until it is up; and whether it is up. */
  hx: number;
  hz: number;
  risen: boolean;
  /** On a detour the pilot crosses at cruise height before descending at the destination. */
  overDefence?: boolean;
  /** The point it makes for: the target, its landing place, or a point of its round. */
  tx: number;
  ty: number;
  tz: number;
  /** The point of its round it is on, -1 once round; the bearing from the target its round begins at. */
  lap: number;
  lapFrom: number;
  /** Tick a hover ends, once it is over; tick it began to wait for a clear landing place, or -1. */
  until: number;
  waiting: number;
  heading: number;
  goal: CarrierGoal;
}

/** Metres over the highest thing on the way it cruises at, it hovers at over its target, and from its target it comes
 * down within; metres a second it cruises at. */
export const OVER_M = 35, HOVER_M = 18, NEAR_M = 30, CRUISE_AIR = 24;
/** Metres about a landing place that must be clear of everyone, and of anything higher than the ground. */
export const CLEAR_M = 9, PAD_M = 6;
/** Points on a round. */
const LAP = 10;

/** The height a flight from (x0, z0) to (x1, z1) cruises at: OVER_M over the highest top along the way. */
export function cruiseAlt(top: (x: number, z: number) => number, x0: number, z0: number, x1: number, z1: number, around = 0): number {
  const d = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(d / 20));
  let high = -Infinity;
  for (let k = 0; k <= n; k++) high = Math.max(high, top(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n));
  // A round goes out about the target: what stands about it counts too.
  for (let k = 0; around > 0 && k < LAP; k++) high = Math.max(high, top(x1 + Math.sin((k / LAP) * Math.PI * 2) * around, z1 + Math.cos((k / LAP) * Math.PI * 2) * around));
  return high + OVER_M;
}

/** The k-th point of a round of radius r about (x, z). */
export function lapPoint(x: number, z: number, r: number, k: number, from: number): { x: number; z: number } {
  const a = from + (k / LAP) * Math.PI * 2;
  return { x: x + Math.sin(a) * r, z: z + Math.cos(a) * r };
}
export const LAP_POINTS = LAP;

/**
 * A clear place to set down by (x, z): itself, else the nearest within 30 m, where the ground is flat a pad's width about
 * (nothing standing higher, so no wall for the rotor) and `free` holds (no water, nobody near). Null for none.
 */
export function padNear(top: (x: number, z: number) => number, free: (x: number, z: number) => boolean, x: number, z: number): { x: number; y: number; z: number } | null {
  for (const r of [0, 10, 18, 26]) {
    for (let k = 0; k < (r === 0 ? 1 : 8); k++) {
      const a = (k / 8) * Math.PI * 2, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
      const pad = padAt(top, free, px, pz);
      if (pad) return pad;
    }
  }
  return null;
}

/** One dry, clear, level pad for the rotor. */
export function padAt(top: (x: number, z: number) => number, free: (x: number, z: number) => boolean, x: number, z: number): { x: number; y: number; z: number } | null {
  if (!free(x, z)) return null;
  const y = top(x, z);
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4;
    if (Math.abs(top(x + Math.sin(a) * PAD_M, z + Math.cos(a) * PAD_M) - y) > 1.2) return null;
  }
  return { x, y, z };
}

/**
 * The goal for this tick toward the flight's point, written into its `goal`, and what it has come to: still flying,
 * over the point (and, for a hover, at its height), or down on it. Up first, straight up from where it rose, so it never
 * goes across low over a roof or a crowd; down last, only once it stands over the place.
 */
export function airGoal(st: AirState, fl: Flight, mode: "over" | "land" | "hover"): "flying" | "over" | "down" {
  const g = fl.goal;
  const dx = fl.tx - st.x, dz = fl.tz - st.z, far = Math.hypot(dx, dz), speed = Math.hypot(st.vx, st.vz);
  if (far > 10) fl.heading = Math.atan2(dx, dz);
  g.vx = 0;
  g.vz = 0;
  g.yaw = fl.heading;
  g.speed = fl.how.fast ? CRUISE_AIR * 1.6 : CRUISE_AIR;
  g.precise = false;
  if (st.y >= fl.alt - 6) fl.risen = true;
  if ((far > NEAR_M || fl.overDefence) && !fl.risen) {
    g.x = fl.hx;
    g.z = fl.hz;
    g.y = fl.alt;
    return "flying";
  }
  g.x = fl.tx;
  g.z = fl.tz;
  if (fl.overDefence && far > 3 && mode !== "over") {
    g.y = fl.alt;
    g.precise = far < NEAR_M;
    return "flying";
  }
  if (mode === "over") {
    g.y = fl.alt;
    g.precise = far < NEAR_M;
    return far < 8 && speed < 4 ? "over" : "flying";
  }
  if (mode === "hover") {
    g.y = far > NEAR_M ? fl.alt : fl.ty + HOVER_M;
    g.precise = far < NEAR_M;
    return far < 5 && speed < 2 && Math.abs(st.y - g.y) < 3 ? "over" : "flying";
  }
  if (st.grounded && far < 4) {
    // Down: held there, the collective low, the rotor turning.
    g.x = st.x;
    g.z = st.z;
    g.y = fl.ty - 3;
    g.precise = true;
    return "down";
  }
  g.precise = far < NEAR_M;
  // Across at its height, then down to a hover over the place, and only then onto it.
  g.y = far > NEAR_M ? fl.alt : far > 2.5 || speed > 1.2 ? Math.max(fl.ty + 10, Math.min(st.y, fl.alt)) : fl.ty - 3;
  return "flying";
}

type AirPoint = { x: number; y: number; z: number };

/** Checks the commanded leg and looks for a clear climb, crossing and descent. */
export function clearFlight(st: AirState, fl: Flight, mode: FlyHow["mode"], pass: (from: AirPoint, to: AirPoint) => boolean): boolean {
  if (pass(st, fl.goal)) return true;
  const top = Math.max(st.y, fl.alt);
  const end = { x: fl.tx, y: mode === "land" ? fl.ty : fl.ty + HOVER_M, z: fl.tz };
  for (const rise of [16, 32, 64, 128, 256, 512]) {
    const up = { x: st.x, y: top + rise, z: st.z };
    const across = { x: fl.tx, y: up.y, z: fl.tz };
    if (!pass(st, up) || !pass(up, across) || (mode !== "over" && !pass(across, end))) continue;
    fl.alt = up.y;
    fl.hx = st.x;
    fl.hz = st.z;
    fl.risen = false;
    fl.overDefence = true;
    airGoal(st, fl, mode);
    return true;
  }
  return false;
}
