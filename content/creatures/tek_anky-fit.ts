import { region } from "../creature-traits.ts";

export const TEK_ANKY_REGIONS = [
  region("Plating", 0x867a73, 0x3e71a1, 0xb46330),
  region("Undercarriage", 0x4c4745, 0x203f56, 0x603427),
  region("Trim", 0xad8a70, 0x97bdda, 0xd89939),
];

export const TEK_ANKY_SEAT_ANCHOR = [0, 2.78, .058] as const;

export const TEK_ANKY_RIDER = {
  hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
  grips: { radius: .021, span: [-.07, .075], forearmAlignment: 75 },
  soles: { sockets: ["sole_l", "sole_r"], half: [.086, .115] },
} as const;
