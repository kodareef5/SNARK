// The griffin's sockets. Offsets are in metres from each bone's joint at rest (x to its left, y up, z forward).
// ref/DESIGN.md says where each lands on the standing animal.
import type { SocketSpec, Vec3 } from "../../../../../tools/art/spec.ts";
import rider from "./ref/rider.json";

/** A rider's contact on the bone that carries the seat, mirrored for the right side. */
function contact(name: string, point: readonly number[], sign = 1): SocketSpec {
  return { name, bone: rider.bone, offset: [sign * point[0]!, point[1]!, point[2]!] };
}

export const sockets: SocketSpec[] = [
  { name: "head", bone: "skull", offset: [0, 0.22, 0.2] },
  { name: "mouth", bone: "jaw", offset: [0, 0.07, 0.225] },
  { name: "beak_tip", bone: "skull", offset: [0, 0.083, 0.605] },
  { name: "overhead", bone: "chest", offset: [0, 2.16, 0.64] },
  { name: "vent", bone: "pelvis", offset: [0, -0.265, -0.41] },
  // The kit's own carry bone, under the chest between the fore feet.
  { name: "carry", bone: "carry", offset: [0, 0, 0] },
  // The rider sits on the neck's ruff ahead of the wings, and a passenger in the hollow between the wing roots.
  contact("seat", rider.seat),
  contact("seat_2", rider.seat_2),
  ...(["l", "r"] as const).flatMap((side) => {
    const sign = side === "l" ? 1 : -1;
    return [
      ...(["grip", "knee", "rest", "sole"] as const).map((part) => contact(`${part}_${side}`, rider[part], sign)),
      // Where each foot meets the ground: under the palm's pad, and under the paw's.
      { name: `fore_sole_${side}`, bone: `fore_palm_${side}`, offset: [sign * 0.1, -0.212, 0.25] as Vec3 },
      { name: `hind_sole_${side}`, bone: `hind_paw_${side}`, offset: [sign * 0.12, -0.188, 0.17] as Vec3 },
    ];
  }),
];
