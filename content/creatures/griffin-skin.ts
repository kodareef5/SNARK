import { region } from "../creature-traits.ts";

// The griffin's six dye regions, in the order its masks are painted (assets/source/core/creatures/griffin/tex/paint.py).
// Each first colour is the palette's nearest to the kit's own mean colour there: under these the baked base gives the
// kit's colours back, and the flat levels are drawn in them.
export const GRIFFIN_REGIONS = [
  region("Pale plumage", 0xd9a680, 0xd8cfc4, 0xb89a78),
  region("Rust plumage", 0x874f2c, 0x5e4534, 0xa5652f),
  region("Flight feathers", 0x7e482b, 0x4a3328, 0x8a5a33),
  region("Hide", 0xbf8a62, 0xa97f55, 0xd2b08a),
  region("Beak and talons", 0xb06e28, 0xc2a25a, 0x9c6a3a),
  region("Tail tuft", 0x98551f, 0x5f4030, 0xa9692e),
];
