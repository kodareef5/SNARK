import { region } from "../creature-traits.ts";

export const ALLOSAUR_REGIONS = [
  region("Hide", 0x775237, 0x655e4e, 0x814633),
  region("Stripes", 0x473225, 0x393738, 0x47382f),
  region("Belly", 0xad8c64, 0xb6a890, 0x978262),
  region("Spine", 0x644327, 0x523833, 0x48413b),
  region("Hands and feet", 0x74583c, 0x655849, 0x81654f),
  region("Brow crests", 0x863b24, 0xb77632, 0x8b2628),
];

export const ALLOSAUR_SEAT_ANCHOR = [0, 2.785, .68] as const;

export const ALLOSAUR_RIDER = {
  hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
  grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
  soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] },
} as const;
