import type { SocketSpec, Vec3 } from "../../../../../tools/art/spec.ts";
import rider from "./ref/rider.json";

const shellY = 1.03424, shellZ = -.10504;
function onShell(name: string, point: readonly number[], side = 1): SocketSpec {
  return { name, bone: "shell", offset: [side * point[0]!, point[1]! - shellY, point[2]! - shellZ] };
}

export const sockets: SocketSpec[] = [
  { name: "head", bone: "skull", offset: [0, .23, .23] },
  { name: "mouth", bone: "skull", offset: [0, .084, .587] },
  { name: "beak_tip", bone: "skull", offset: [0, .084, .587] },
  { name: "vent", bone: "tail_1", offset: [0, -.152, -.09] },
  onShell("overhead", [0, 2.48, 0]),
  onShell("seat", rider.seat),
  ...(["l", "r"] as const).flatMap(side => {
    const sign = side === "l" ? 1 : -1;
    return [
      ...(["grip", "knee", "rest", "sole"] as const).map(part => onShell(part + "_" + side, rider[part], sign)),
      { name: "fore_foot_" + side, bone: "fore_toes_" + side, offset: [sign * .04, -.08, .045] as Vec3 },
      { name: "hind_foot_" + side, bone: "hind_toes_" + side, offset: [sign * .04, -.08, .09] as Vec3 },
    ];
  }),
];
