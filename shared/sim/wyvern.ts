import { detCos, detSin } from "../math/scalar.ts";

/** One family of flyers. Casting runs on the same 30 Hz clock as locomotion. */
export const ELEMENTS = ["fire", "ice", "lightning", "poison"] as const;
export type Element = typeof ELEMENTS[number];
export interface Breath {
  element: Element;
  name: string;
  ticks: number;
  release: number;
  count: number;
  interval: number;
  stamina: number;
  cooldown: number;
  speed: number;
  reach: number;
  radius: number;
  gravity: number;
  splash: number;
  damage: number;
  /** A single corrosive glob eats through this many extra armour uses on contact. */
  corrosion?: number;
  /** A direct hit clouds the victim's sight. */
  blinding?: boolean;
  colors: [number, number, number];
}

export const BREATHS: Record<Element, Breath> = {
  fire: { element: "fire", name: "Flame jet", ticks: 50, release: 11, count: 7, interval: 4, stamina: 32, cooldown: 78,
    speed: 36, reach: 14, radius: .56, gravity: 0, splash: 1.6, damage: 17, colors: [0xfff5aa, 0xff8b20, 0xdc2818] },
  ice: { element: "ice", name: "Frost torrent", ticks: 47, release: 12, count: 8, interval: 3, stamina: 27, cooldown: 76,
    speed: 48, reach: 25, radius: .5, gravity: 0, splash: .6, damage: 13, colors: [0xebffff, 0x68edff, 0x3493eb] },
  lightning: { element: "lightning", name: "Forked current", ticks: 53, release: 14, count: 6, interval: 5, stamina: 41, cooldown: 94,
    speed: 195, reach: 39, radius: .28, gravity: 0, splash: 5, damage: 21, colors: [0xfaffff, 0x94afff, 0x953bff] },
  poison: { element: "poison", name: "Venom cannon", ticks: 48, release: 18, count: 1, interval: 1, stamina: 34, cooldown: 106,
    speed: 34, reach: 36, radius: .46, gravity: 9, splash: 3.7, damage: 46, colors: [0xefffa0, 0xa9fd36, 0x23a974] },
};

export type Point = readonly [number, number, number];
export const LAUNCH = 0, CONTACT = 1, FORK = 2, STREAM = 3, STREAM_HIT = 4;
export const MIST_TICKS = 90;

export function breathPoint(start: Point, velocity: Point, gravity: number, seconds: number): Point {
  return [start[0] + velocity[0] * seconds, start[1] + velocity[1] * seconds - gravity * .5 * seconds * seconds, start[2] + velocity[2] * seconds];
}

/** Tap to expel a single fireball, hold through ignition for a short jet.
 * Derive both from the ranked profile so reach and damage still scale. */
export function fireball(b: Breath): Breath {
  return { ...b, name: "Fireball", count: 1, interval: 1, speed: 32, gravity: 4.2,
    reach: b.reach * 2.3, splash: b.splash * 1.55, damage: b.damage * 5 };
}

export function breathVelocity(b: Breath, yaw: number, pitch: number): Point {
  const tilt = pitch + (b.element === "poison" && !b.corrosion ? .09 : b.gravity > 0 ? .046 : 0);
  const h = b.speed * detCos(tilt);
  return [h * detSin(yaw), b.speed * detSin(tilt), h * detCos(yaw)];
}

export function streamTime(b: Breath): number {
  return (b.interval * (b.count - 1) + 2) / 30;
}
