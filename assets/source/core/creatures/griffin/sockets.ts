// The griffin's sockets. Offsets are in metres from each bone's joint at rest (x to its left, y up, z forward).
// ref/DESIGN.md says where each lands on the standing animal. Those on its own body are written as the kit's and
// brought to its size by `kit`. A rider's are fitted at its size (ref/rider.json), since a rider does not change with it.
import { kit } from "../../../../../content/creatures/griffin.ts";
import type { SocketSpec, Vec3 } from "../../../../../tools/art/spec.ts";
import rider from "./ref/rider.json";

/** An offset on the kit, at the griffin's size. */
const at = (x: number, y: number, z: number): Vec3 => [kit(x), kit(y), kit(z)];

/** A rider's contact on the bone that carries its seat, mirrored for the right side. */
function contact(name: string, point: readonly number[], sign = 1, bone = rider.bone): SocketSpec {
  return { name, bone, offset: [sign * point[0]!, point[1]!, point[2]!] };
}

export const sockets: SocketSpec[] = [
  { name: "head", bone: "skull", offset: at(0, 0.275, 0.25) },
  { name: "mouth", bone: "jaw", offset: at(0, 0.0875, 0.281) },
  { name: "beak_tip", bone: "skull", offset: at(0, 0.104, 0.756) },
  // Over its crest and over a rider's head, so fitted at its size as the seats are.
  { name: "overhead", bone: "chest", offset: [0, 1.77, 0.45] },
  { name: "vent", bone: "pelvis", offset: at(0, -0.331, -0.5125) },
  // The kit's own carry bone, under the chest between the fore feet.
  { name: "carry", bone: "carry", offset: [0, 0, 0] },
  // The rider sits in the neck's ruff ahead of the wings, on the chest. A passenger sits on the loin between the folded
  // wings, on the pelvis, whose skin is under it.
  contact("seat", rider.seat),
  contact("seat_2", rider.seat_2, 1, rider.bone_2),
  ...(["l", "r"] as const).flatMap((side) => {
    const sign = side === "l" ? 1 : -1;
    return [
      ...(["grip", "knee", "rest", "sole"] as const).map((part) => contact(`${part}_${side}`, rider[part], sign)),
      // Where each foot meets the ground: under the palm's pad, and under the paw's.
      { name: `fore_sole_${side}`, bone: `fore_palm_${side}`, offset: at(sign * 0.125, -0.265, 0.3125) },
      { name: `hind_sole_${side}`, bone: `hind_paw_${side}`, offset: at(sign * 0.15, -0.235, 0.2125) },
    ];
  }),
];
