import type { Def } from "../../shared/content/defs.ts";
import { SPORT_CHEST, SPORT_HEAVE, SPORT_OVERARM, SPORT_UNDERHAND, type SportBallProfile } from "../../shared/sim/sport-profile.ts";

type Ball = Omit<SportBallProfile, "prop"> & { name: string; color: number };

const large = [SPORT_CHEST, SPORT_OVERARM, SPORT_UNDERHAND];
const small = [SPORT_OVERARM, SPORT_UNDERHAND];

export const SPORT_BALLS: readonly Ball[] = [
  { name: "basketball", grips: large, radius: .12, mass: .62, speed: 18, drag: .09, rebound: .82, rolling: .8, damage: 7, balance: 9, color: 5 },
  { name: "soccer_ball", grips: large, radius: .11, mass: .43, speed: 19, drag: .14, rebound: .73, rolling: .48, damage: 6, balance: 8.5, color: 14 },
  { name: "beach_ball", grips: large, radius: .21, mass: .08, speed: 10, drag: 1.4, rebound: .63, rolling: 1.1, damage: 0, balance: .9, color: 13 },
  { name: "baseball", grips: small, radius: .037, mass: .145, speed: 29, drag: .09, rebound: .45, rolling: .85, damage: 14, balance: 4.8, color: 14 },
  { name: "bowling_ball", grips: [SPORT_UNDERHAND, SPORT_HEAVE], radius: .108, mass: 6.4, speed: 10, drag: .025, rebound: .14, rolling: .32, damage: 22, balance: 13, color: 10 },
  { name: "tennis_ball", grips: small, radius: .034, mass: .058, speed: 22, drag: .29, rebound: .78, rolling: .95, damage: 1, balance: 1.8, color: 12 },
];

export const SPORTS: readonly Def[] = SPORT_BALLS.flatMap(({ name, color, ...profile }): Def[] => {
  const item = `core:${name}`, prop = `core:loose_${name}`, label = name.replaceAll("_", " ");
  return [
    { type: "item", class: "weapon", id: item, label, color, stack: 1, weight: profile.mass,
      sportBall: { ...profile, prop }, weapon: { kind: "thrown", hold: "tool", draw: 1, interval: .45, uses: 1, mesh: item } },
    { type: "prop", class: "sport", id: prop, mesh: item + "/world", color, radius: profile.radius, height: profile.radius * 2, slots: 1, pitched: true },
  ];
});
