import { region } from "../creature-traits.ts";

// The griffin's six dye regions, in the order its masks are painted (assets/source/core/creatures/griffin/tex/paint.py).
// Each first colour is the palette colour nearest in hue to the kit's own there. Under these the baked base gives the
// kit's colours back, the flat levels are drawn in them, and the base they leave is near grey, which packs small.
export const GRIFFIN_REGIONS = [
  region("Pale plumage", 0xe8bb96, 0xd8cfc4, 0xb89a78),
  region("Rust plumage", 0x74482a, 0x5e4534, 0xa5652f),
  region("Flight feathers", 0x7d4222, 0x4a3328, 0x8a5a33),
  region("Hide", 0xc68e68, 0xa97f55, 0xd2b08a),
  region("Beak and talons", 0xda822b, 0xc2a25a, 0x9c6a3a),
  region("Tail tuft", 0x9e5d1c, 0x5f4030, 0xa9692e),
];
