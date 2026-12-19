import { region } from "../creature-traits.ts";

export const BASILOSAURUS_REGIONS = [
  region("Mantle", 0x424b57, 0x304040, 0x4a3937),
  region("Flanks", 0x6b7274, 0x52706e, 0x825d51),
  region("Belly", 0xc4b6a0, 0xc8cebf, 0xb29a7b),
  region("Flippers", 0x505d68, 0x3d4845, 0x534245),
  region("Flukes", 0x545c68, 0x364348, 0x564843),
  region("Speckles", 0x939694, 0x7c907e, 0xb69986),
];

export const BASILOSAURUS_SEAT_ANCHOR = [0, 2.467, 1.25] as const;

export const BASILOSAURUS_RIDER = {
  hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
  grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
  soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] },
} as const;
