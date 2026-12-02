// What the flight lab counts of one play of a scene, for every craft alike, so the audit reads them all the same way.

import type { Split } from "./contacts.ts";
import type { Watched } from "./watch.ts";

/** `pilot` flies with the look-ahead (the hand pilot); `base` with the plain seek alone, straight at the next gate; `city-player` with the trained city player (server/flight.ts FlightSuitPolicy). */
export type Mode = "pilot" | "base" | "city-player";

/** What one play of a scene counts. */
export interface Played {
  family: string;
  seed: number;
  mode: Mode;
  /** Gates passed in order of those there are, whether it did what the scene asks, and when (seconds, NaN for never). */
  gates: number;
  of: number;
  arrived: boolean;
  seconds: number;
  bound: number;
  /** Things struck in flight and the speed of the worst, metres a second; health lost, a share of the whole in hundredths. */
  contacts: number;
  worst: number;
  health: number;
  /** Reserve ticks and stamina points spent. */
  reserve: number;
  stamina: number;
  /** Changes of manoeuvre a second, the view's mean turn in degrees a second, and ticks spent standing still (under 0.5 m/s) with somewhere still to go. */
  switches: number;
  turn: number;
  stopped: number;
  /** Smoothness: the view's mean change of turn rate, degrees a second squared, and of level acceleration, m/s³. */
  jerk?: number;
  paceJerk?: number;
  /** A glider's: pulses of pace a second in the air (its level speed falling and rising again), and seconds aloft barely moving with somewhere to go. */
  pulses?: number;
  still?: number;
  /** Mean level speed in flight as a share of the best the craft holds. */
  kept?: number;
  /** Of the time in flight, the share at the craft's best level speed or over it. */
  fast?: number;
  /** The pilot's character, where it was not the even one. */
  traits?: string;
  expertActiveTicks?: number;
  expertFallbackTicks?: number;
  cruiseCuts?: number;
  encounterDecisions?: number;
  decisions: number;
  steps: number;
  /** In a chase or a flight: caught, and the share of the time out of the pursuer's sight. */
  caught?: boolean;
  unseen?: number;
  /** The suit's leg plans made at each pass gate it set out for: seconds planned, then flown to that gate, each. */
  legs?: [number, number][];
  /** A gate moved in mid-leg: when (s), and the view's and the pace's jerk (deg/s², m/s³) and the view's fastest turn (deg/s) in the second before and the second after. */
  moved?: { at: number; view: [number, number]; pace: [number, number]; turn: [number, number] };
  /** A glider's first touchdown, down and level metres a second; metres over the landing as it came within reach of it; metres from it at the end. */
  touchdown?: number;
  touchLevel?: number;
  spare?: number;
  miss?: number;
  /** A skateboard's: bails, its mean speed in metres a second, points banked, and landings Perfect, Clean and Sloppy. */
  bails?: number;
  speedKept?: number;
  /** A skateboard's: the mean of what it could hold where it rode, its measured top speed on that ground. */
  speedTop?: number;
  points?: number;
  grades?: number[];
  /** A craft's own: rotor strikes among the contacts, and whether it was wrecked. */
  rotor?: number;
  wrecked?: boolean;
  /** Seconds under the course's height band, and nearly still in the air with somewhere to go: counted as contacts are. */
  low?: number;
  hover?: number;
  /** The most level speed reached, as a share of the best the craft holds. */
  fastest?: number;
  /** A suit with a kite: seconds the kite was open, and times it came down to fill up. */
  glided?: number;
  rests?: number;
  /** The pilot's own counts of its looks (PilotCounts): probes, runs given up and twins, and the shadow's tallies. */
  looks?: Record<string, number>;
  /** Walls, touchdowns by speed and time on foot, counted alike for every pilot (tools/flight/contacts.ts). */
  split?: Split;
  /** What the flyer touched (tools/flight/touch.ts): by built, craft and body, contacts under 1.5 m/s, to 4, over 4, and the worst. */
  touched?: { built: number[]; craft: number[]; body: number[]; worst: { built: number; craft: number; body: number } };
  /** A city flight's: by turn of its route passed before the change, the level speed as it passed the turn's gate and the mean in the air on the leg to it (m/s); and the route's gates passed before the change, of those to its middle. */
  turns?: [number, number][];
  route?: [number, number];
  /** A city flight's route gates in all, before the change. */
  routeOf?: number;
  /** A city flight's: the ticks played when it passed its route's middle (-1 for never) and when its objective changed. */
  middle?: [number, number];
  /** What was wrong with the scene itself, which a pilot cannot be blamed for. */
  faults: string[];
  /** Ticks each manoeuvre was in hand, by name. */
  held?: Record<string, number>;
  /** What a watcher would see (tools/flight/watch.ts), read from the frames the sheet draws. */
  watch?: Watched;
  hash: number;
}
