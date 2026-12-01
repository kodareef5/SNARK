import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { GREAT_WHITE_RIDER_SEATS } from "../creatures/great_white_shark.ts";

const item = "saddle_great_white_shark_tek";
const label = "Great white Tek saddle";
const bolt = "core:bolt_shark_saddle";
const engram = "core:engram-" + item;

export const SHARK_TEK_SADDLE: readonly Def[] = [
  { type: "item", class: "saddle", id: "core:" + item, label, stack: 1, weight: 26, color: 11,
    saddle: { fits: "core:great_white_shark", armor: 45, seats: GREAT_WHITE_RIDER_SEATS,
      pulse: { sockets: ["plasma_l", "plasma_r"], ammo: bolt, fuel: "core:element_shard", engram, interval: 18 } } },
  { type: "item", class: "ammo", id: bolt, label: "saddle plasma pulse", stack: 1, weight: 0, color: 14,
    ammo: { type: "energy", damage: 88, speed: 110, gravity: 0, reach: 80, mesh: "core:plasma_bolt",
      bolt: { flash: "core:plasma_flash", burst: "core:plasma_burst", size: 1.25 } } },
  ...making(item, label, 95, 0, 1, 18, [["saddle_great_white_shark", 1], ["ingot", 140], ["polymer", 50], ["crystal", 30], ["electronics", 20], ["element", 4]], 90, "workstation")
    .map(d => d.type === "engram" ? { ...d, requires: ["core:engram-saddle_great_white_shark", "core:engram-piece_workstation", "core:engram-element"] } : d),
];
