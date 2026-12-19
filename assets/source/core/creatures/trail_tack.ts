import type { MaterialSpec, SocketSpec, Vec3 } from "../../../../tools/art/spec.ts";

function hide(owner: string, span: number): MaterialSpec {
  return {
    dir: import.meta.dir + "/" + owner, span,
    base: "tex/tack_base.png", normal: "tex/tack_normal.png", packed: "tex/tack_packed.png",
    tops: { base: 512, normal: 512, mro: 256 },
  };
}

export const trail = hide("trike", 2.64);
export const flight = hide("deinonychus", 1.46);

export function contacts(bone: string, grip: Vec3, sole: Vec3, knee: Vec3): SocketSpec[] {
  const rest: Vec3 = [sole[0], sole[1] + .065, sole[2] - .12];
  return Object.entries({ grip, rest, sole, knee }).flatMap(([part, [x, y, z]]) => [
    { name: part + "_l", bone, offset: [x, y, z] as Vec3 },
    { name: part + "_r", bone, offset: [-x, y, z] as Vec3 },
  ]);
}
