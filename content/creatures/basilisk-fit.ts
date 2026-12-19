import { region } from "../creature-traits.ts";

export const BASILISK_REGIONS = [
  region("Scales", 0x735340, 0x384940, 0x693439),
  region("Cheeks", 0x996c4d, 0x596849, 0x623640),
  region("Crest", 0x825537, 0x46675a, 0xa1743d),
  region("Belly", 0xc39973, 0x937856, 0xd6c195),
  region("Dorsal ridge", 0x4c352a, 0x202c3a, 0x532e37),
  region("Horns", 0xa88259, 0x787578, 0xbea36d),
];

export const BASILISK_SEAT_ANCHOR = [0, .901, -.075] as const;

export const BASILISK_RIDER = {
  hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
  grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
  soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] },
} as const;
