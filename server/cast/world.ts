// What Cast asks of the world, and nothing more: so its engine runs headless under test (a fake world) and in the server
// (server/cast/host.ts, over the real one). Positions are the server's own metres.

import type { DrivingWorld } from "../../shared/driving/world.ts";
export type { ArcAsk, ArcQuestion, Mover } from "../../shared/driving/world.ts";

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

export interface CastWorld extends DrivingWorld {
  tick(): number;
  /** The game's hour, 0 to 24. */
  hour(): number;
  players(): readonly CastPlayer[];
  /** Some player is sent the bodies there (within its ring of chunks, and one more): nothing appears or goes there. */
  seen(x: number, z: number): boolean;
  places(): readonly CastPlace[];
  /** The nearest wild creature or thing holding loot within `r` metres, and what it is; null for none. */
  find?(what: "wild" | "loot", x: number, z: number, r: number): CastPlace | null;
}
