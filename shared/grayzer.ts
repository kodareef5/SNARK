/** Grayzer dimensions, in metres in its level chassis frame. */
export const BRONTO_ID = "core:bronto";
export const BRONTO_PLATFORM = "core:saddle_bronto_platform";
export const BRONTO_BED = 5.875, BRONTO_TOP = 6.25, BRONTO_CENTER = -1.5;
export const BRONTO_FLOOR = "core:foundation_wood";
export const GRAYZER_ID = "core:grayzer";
export const MAST_FORWARD = 4.26;
export const MAST_HEIGHT = 11.25;
export const COLLECT_REACH = 47;
export const COLLECT_TICKS = 9;
export const COLLECT_POWER = "core:element_shard";
export const COLLECT_PROFILE = { materials: ["stone", "wood", "plant"], damage: 4, power: 2 } as const;

export const DECK_FLOOR = "core:foundation_metal";
export const DECK_COST = 10;
/** Contact plane of the stock deck with the underside of a foundation. */
export const DECK_BED = 9.625;
export const DECK_TOP = DECK_BED + .375;
const DECK_REAR = 12, DECK_SIDE = 3;
export const DECK_REACH = Math.hypot(DECK_REAR, DECK_SIDE);
/** The stock surface extends past the foundation grid to either side of the seat. */
export function onDeck(dx: number, dz: number, s: number, c: number, bronto = false): boolean {
  const along = dx * s + dz * c;
  return (bronto ? Math.abs(along - BRONTO_CENTER) <= 3 : along >= -DECK_REAR && along <= 5) && Math.abs(dx * c - dz * s) <= DECK_SIDE;
}
export const DRIVE_ID = "core:grayzer_driveway";
export const DRIVE_RUN = 21;
export const DRIVE_BACK = 12 + DRIVE_RUN / 2;
export const HEAD_POST = 12;
export const HEAD_BED = 6;
