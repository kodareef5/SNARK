import type { HumanClipsAsset } from "../../../../../tools/art/spec.ts";

function key(take: string, id: string, frame: number) {
  return { raw: `cmu-134/${take}.bvh`, clips: [{ source: take, id: "human/skate/" + id, from: frame, to: frame }] };
}

// Mirroring the performer into left-foot-forward stance also swaps the two turns.
export default {
  kind: "human-clips",
  libraries: [key("134_02", "coast", 49), key("134_03", "carve_left", 25), key("134_15", "carve_right", 32)],
} satisfies HumanClipsAsset;
