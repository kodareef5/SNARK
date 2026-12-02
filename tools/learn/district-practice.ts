// These geometry checks select fresh practice starts immediately after reset. The player never reads their result.
import { YAW_UNITS } from "../../shared/coords.ts";
import { nativeSurface } from "../../shared/flight/suit-native.ts";
import type { DistrictCourse } from "./district-course.ts";

export function isDifficultDistrict(c: DistrictCourse): boolean {
  const w = c.world, g = c.goal;
  if (c.family === "district-roof") {
    const yaw = c.body.yaw * (2 * Math.PI / YAW_UNITS), sx = 3 * Math.sin(yaw), cz = 3 * Math.cos(yaw);
    const heights = [
      nativeSurface(w, g.x + sx, g.z + cz), nativeSurface(w, g.x - sx, g.z - cz),
      nativeSurface(w, g.x - cz, g.z + sx), nativeSurface(w, g.x + cz, g.z - sx),
    ];
    return Math.max(...heights) - Math.min(...heights) >= 2;
  }
  if (c.family !== "district-street") return false;
  const a = c.start, dx = g.x - a.x, dz = g.z - a.z, length = Math.hypot(dx, dz);
  const sideX = -dz / length, sideZ = dx / length;
  let left = 0, right = 0;
  for (const f of [.2, .4, .6, .8]) {
    const x = a.x + f * dx, z = a.z + f * dz, above = a.y + f * (g.y - a.y) + 1.5;
    for (const offset of [5, 10]) {
      if (left < 2 && nativeSurface(w, x - sideX * offset, z - sideZ * offset) > above) left++;
      if (right < 2 && nativeSurface(w, x + sideX * offset, z + sideZ * offset) > above) right++;
      if (left >= 2 && right >= 2) return true;
    }
  }
  return false;
}
