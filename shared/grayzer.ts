/** Grayzer dimensions, in metres in its level chassis frame. */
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
export const DRIVE_ID = "core:grayzer_driveway";
export const DRIVE_RUN = 21;
export const DRIVE_BACK = 12 + DRIVE_RUN / 2;
export const HEAD_POST = 12;
export const HEAD_BED = 6;
