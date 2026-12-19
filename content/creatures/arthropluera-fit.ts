import { region } from "../creature-traits.ts";

export const ARTHROPLUERA_REGIONS = [
  region("Plates", 0x344141, 0x292f3c, 0x473d38),
  region("Skirt", 0x73503a, 0x63543f, 0x533d3e),
  region("Legs", 0x57392c, 0x49382c, 0x493438),
  region("Rim", 0xb18650, 0x9c875f, 0x974f32),
  region("Flecks", 0x49726b, 0x455869, 0x806446),
];

export const ARTHROPLUERA_SEAT_ANCHOR = [0, .697, .71] as const;

export const ARTHROPLUERA_RIDER = {
  hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
  grips: { radius: .018, span: [-.074, .068], forearmAlignment: 75 },
  soles: { sockets: ["sole_l", "sole_r"], half: [.086, .115] },
} as const;
