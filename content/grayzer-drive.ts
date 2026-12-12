// The retractable bed is one continuous convex road. Its tread breaks are
// cosmetic so suspension rays never fall through a joint between segments.
import { shapeHalf, type Def } from "../shared/content/defs.ts";
import { DECK_TOP, DRIVE_ID, DRIVE_RUN } from "../shared/grayzer.ts";
import { DRIVE_TREAD } from "../shared/world/vehicle-surface.ts";

function plate(from: number, to: number, x: number, width: number, offset: number, depth: number) {
  return { corners: [from, to].flatMap(z => {
    const y = DECK_TOP * z / DRIVE_RUN + offset;
    return [x - width / 2, x + width / 2].flatMap(u => [[u,y,z] as const,[u,y-depth,z] as const]);
  }) };
}
const hulls = [plate(-10.5,10.5,0,6,0,.28)];
const look = { hulls: [plate(-10.5,10.5,0,5.9,-.07,.22)] };
for (let i = 0; i < 14; i++) {
  const z = -10.5 + i * 1.5;
  for (const sign of [-1,1]) {
    look.hulls.push(plate(z+.019,z+1.481,sign*1.49,2.956,0,.13));
    look.hulls.push(plate(z+.05,z+1.45,sign*2.81,.11,.015,.025));
  }
}
const shape = "core:shape_grayzer_driveway";
export const GRAYZER_DRIVE: readonly Def[] = [
  {type:"shape", id:shape, role:"thing", boxes:[], hulls, look},
  {type:"structure", class:"piece", id:DRIVE_ID, mesh:"shape", shape, half:shapeHalf([],hulls,look),
    color:90, hp:10000, material:"core:mat_metal", vehicleSurface:DRIVE_TREAD},
];
