import { region } from "../creature-traits.ts";

export const ANKYLO_REGIONS = [
  region("Flank", 0x855837, 0x493931, 0x967556),
  region("Legs", 0x6f492f, 0x443729, 0x856046),
  region("Plates", 0x92613a, 0x483e38, 0x647054),
  region("Belly", 0xaf8655, 0x94734f, 0xc7aa79),
  region("Club", 0xa07049, 0x6f5140, 0xbb925d),
  region("Spikes", 0xb88b5b, 0x876849, 0xd5b78f),
];

export const ANKYLO_SEAT_ANCHOR = [0, 2.058, -.08] as const;
