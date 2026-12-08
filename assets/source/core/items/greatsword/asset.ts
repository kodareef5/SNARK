// The greatsword too heavy to lift, built by model.py from the close mesh shape.py cut from the HY 3D scan, with the
// pictures bake.py made from that scan. It lies in the held frame: the grip's middle at the origin, the blade along +Z,
// the notched spine +Y. It has no hold: players and dinos drag it, and a Rex carries it in its jaws.

import type { PiecesAsset } from "../../../../../tools/art/spec.ts";

const tops = { normal: 1024, mro: 256 };
// bake.py writes each normal step conditioned for the player's BC5.
const normalSteps = Object.fromEntries(Array.from({ length: Math.log2(tops.normal) + 1 }, (_, level) => [2 ** level, `tex/normal/${2 ** level}.png`]));

export default {
  kind: "pieces",
  modelCredit: "Tencent HY 3D generated this model from the owner's concept picture. SNARK adapted it.",
  source: { scripts: ["model.py"] },
  pieces: [{ id: "core:greatsword", object: "greatsword" }],
  materials: {
    greatsword: {
      base: "tex/greatsword_base.png", normal: "tex/greatsword_normal.png", packed: "tex/greatsword_packed.png",
      tops, normalSteps,
    },
  },
  flat: 2,
  budgets: { triangles: [8000, 3000, 1000, 300, 80], texture: { top: 2048, megabytes: 9 } },
} satisfies PiecesAsset;
