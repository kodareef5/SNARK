import type { Def } from "../../shared/content/defs.ts";
import { AMMO } from "./ammo.ts";
import { SPORTS } from "./sports.ts";
import { BALLS } from "./balls.ts";
import { BLOCKOUTS } from "./blockouts.ts";
import { CONSUMABLES } from "./consumables.ts";
import { EXPLOSIVES } from "./explosives.ts";
import { GARMENTS } from "./garments.ts";
import { GLIDERS } from "./gliders.ts";
import { GREATSWORD } from "./greatsword.ts";
import { GROOMING } from "./grooming.ts";
import { LAUNCHER } from "./launcher.ts";
import { PLASMA } from "./plasma.ts";
import { RESOURCE_NODES } from "./nodes.ts";
import { RESOURCES } from "./resources.ts";
import { STATIONS } from "./stations.ts";
import { TEK_CHAINSAW } from "./tek-chainsaw.ts";
import { TEK_POWER } from "./tek-power.ts";
import { TELEPORTER } from "./teleporter.ts";
import { TEK_STORAGE } from "./tek-storage.ts";
import { TEK_SHIELD } from "./tek-shield.ts";
import { TURRETS } from "./turrets.ts";
import { TV } from "./tv.ts";
import { UPLINK } from "./uplink.ts";
import { WEAPONS } from "./weapons.ts";

// The item program's content (planning/reference/items-plan.md), and the weapons program's (weapons-plan.md): one file per
// category, each owned by one task. A new category adds its file here and nothing else, so tasks built side by side meet
// only on this list.

export const ITEMS: readonly Def[] = [...CONSUMABLES, ...STATIONS, ...WEAPONS, ...AMMO, ...EXPLOSIVES, ...RESOURCES, ...RESOURCE_NODES, ...GLIDERS, ...BALLS, ...BLOCKOUTS, ...PLASMA, ...LAUNCHER, ...GARMENTS, ...GROOMING, ...TEK_POWER, ...TEK_CHAINSAW, ...TELEPORTER, ...TEK_SHIELD, ...TEK_STORAGE, ...TURRETS, ...UPLINK, ...SPORTS, ...TV, ...GREATSWORD];
