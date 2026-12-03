import type { Def } from "../../shared/content/defs.ts";
import type { Seat } from "../../shared/sim/seats.ts";
import { making } from "../craft.ts";
import { GREAT_WHITE_RIDER_SEATS } from "../creatures/great_white_shark.ts";
import { REX_RIDER_SEATS } from "../creatures/rex.ts";

const bolt = "core:bolt_shark_saddle";

function upgrade(species: string, label: string, weight: number, seats: readonly Seat[], sockets: readonly [string, string],
    trigger: "secondary" | "special", materials: readonly (readonly [string, number])[]): Def[] {
  const base = "saddle_" + species, name = base + "_tek", engram = "core:engram-" + name;
  return [
    { type: "item", class: "saddle", id: "core:" + name, label, stack: 1, weight, color: 11,
      saddle: { fits: "core:" + species, armor: 45, seats, pulse: { sockets, trigger, ammo: bolt, fuel: "core:element_shard", engram, interval: 18 } } },
    ...making(name, label, 95, 0, 1, 18, [[base, 1], ...materials], 90, "workstation").map(d => d.type === "engram"
      ? { ...d, requires: ["core:engram-" + base, "core:engram-piece_workstation", "core:engram-element"] } : d),
  ];
}

export const TEK_SADDLES: readonly Def[] = [
  { type: "item", class: "ammo", id: bolt, label: "saddle plasma pulse", stack: 1, weight: 0, color: 14,
    ammo: { type: "energy", damage: 88, speed: 110, gravity: 0, reach: 80, mesh: "core:plasma_bolt",
      bolt: { flash: "core:plasma_flash", burst: "core:plasma_burst", size: 1.25 } } },
  ...upgrade("great_white_shark", "Great white Tek saddle", 26, GREAT_WHITE_RIDER_SEATS, ["plasma_l", "plasma_r"], "secondary",
    [["ingot", 140], ["polymer", 50], ["crystal", 30], ["electronics", 20], ["element", 4]]),
  ...upgrade("rex", "Rex Tek saddle", 38, REX_RIDER_SEATS, ["tek_muzzle_l", "tek_muzzle_r"], "special",
    [["ingot", 180], ["polymer", 65], ["crystal", 40], ["electronics", 25], ["element", 5]]),
];
