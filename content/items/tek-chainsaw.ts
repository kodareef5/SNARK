import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";

const saw = "core:tek_chainsaw";
const uses = 2000;

export const TEK_CHAINSAW: readonly Def[] = [
  {
    type: "item", class: "weapon", id: saw, label: "Tek chainsaw", stack: 1, weight: 12, color: 14,
    tool: { on: "wood", power: 10, uses },
    weapon: { kind: "melee", mesh: saw, hold: "tool", damage: 32, type: "melee", uses,
      reach: 2.25, interval: 8 / 30, strike: 3 / 30, wet: false },
  },
  ...making("tek_chainsaw", "Tek chainsaw", 90, 0, 1, 15,
    [["ingot", 120], ["polymer", 55], ["electronics", 30], ["crystal", 20], ["element", 5]], 240, "fabricator")
    .map(d => d.type === "engram" ? { ...d, requires: ["core:engram-element", "core:engram-hatchet_metal"] } : d),
];
