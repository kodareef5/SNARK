// What Cast asks of the world, and nothing more: so its engine runs headless under test (a fake world) and in the server
// (server/cast/host.ts, over the real one). Positions are the server's own metres.

import type { VehicleSurface } from "../../shared/sim/vehicle.ts";
import type { Style } from "./style.ts";

export interface CastPlayer {
  name: string;
  x: number;
  z: number;
}

/** A named place on the map: a landmark, a spawn point, an obelisk. */
export interface CastPlace {
  name: string;
  kind: string;
  x: number;
  z: number;
}

/** Something that moves, as a driver sees it: where it is, its velocity, its radius; a vehicle its heading and half its length too. */
export interface Mover {
  x: number;
  z: number;
  vx: number;
  vz: number;
  r: number;
  car: boolean;
  yaw: number;
  halfLength: number;
}

/**
 * A driver's question for the decider's steering point (server/decide/drive-arc.ts): its car, where its route points
 * it (`aimX`, `aimZ`), the speed and steer the plain driver would take, its cruising speed, and how it is placed: stuck
 * (backing off; no driver asks so yet), held up for `held` seconds, something seen on its way. `answer` takes the arc chosen: a steer, -1 to 1,
 * and a pace, metres a second, less than 0 to back.
 */
export interface ArcQuestion {
  car: { x: number; z: number; yaw: number; speed: number; self?: number; along?: number; size?: { readonly halfWidth: number; readonly halfLength: number; readonly wheelbase: number; readonly maxSteer: number } };
  aimX: number;
  aimZ: number;
  want: number;
  steer: number;
  cruise: number;
  /** How the driver drives (server/cast/style.ts), and the m/s² it plans its slowing at on the ground under it. */
  style: Style;
  brake: number;
  stuck: boolean;
  held: number;
  ahead: boolean;
  /** What it saw: where, its radius and, for a car, its heading and half its length; its speed along the car's way. */
  seen: { x: number; z: number; r: number; yaw: number; half: number; along: number };
  /** The arc chosen: a steer, a pace, and, to pass something, metres to move over to the right of the route (less than 0 left). */
  answer(steer: number, pace: number, shift: number): void;
}

/** The decider's steering point as a driver reaches it: whether anything decides it, whether its answers are acted on
 * (not only watched), and a question for this tick. */
export interface ArcAsk {
  on(): boolean;
  acts(): boolean;
  ask(q: ArcQuestion): void;
}

export interface CastWorld {
  /** Ticks a second. */
  readonly rate: number;
  tick(): number;
  /** The game's hour, 0 to 24. */
  hour(): number;
  /** The map's extent in metres. */
  readonly sizeX: number;
  readonly sizeZ: number;
  players(): readonly CastPlayer[];
  /** The ground's class (shared/world/vehicle-surface.ts GROUND_CLASS) where one stands, or -1 off the map. */
  ground(x: number, z: number): number;
  /** What a wheel meets there, as the physics reads it: a road piece's own surface, else the ground's class, each with
   * the grip the server's settings give it. Where not given, the ground's class with the untuned grips. */
  surface?(x: number, z: number): VehicleSurface;
  /** Metres of water over the ground; 0 or less is dry. */
  water(x: number, z: number): number;
  /** Something stands there that a body of radius `r` (a person's 0.35 m unless given) would not fit by: a building,
   * the map's own piece, a tree or a rock. */
  blocked(x: number, z: number, r?: number): boolean;
  /** Some player is sent the bodies there (within its ring of chunks, and one more): nothing appears or goes there. */
  seen(x: number, z: number): boolean;
  places(): readonly CastPlace[];
  /** What moves within `r` of (x, z): creatures, people, players and vehicles, parked or not, but the vehicle of pid
   * `self` and whoever sits in anything. The list is reused by the next call. */
  movers?(x: number, z: number, r: number, self: number): readonly Mover[];
  /** The decider's steering point, where the server has one. */
  arc?: ArcAsk;
  /** The nearest wild creature or thing holding loot within `r` metres, and what it is; null for none. */
  find?(what: "wild" | "loot", x: number, z: number, r: number): CastPlace | null;
}
