import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";

function storage(name: string, label: string, half: readonly [number, number, number], slots: number, dedicated: boolean): Def[] {
  const id = "core:" + name, shape = "core:shape_" + name;
  const piece = "piece_" + name;
  const needs = dedicated
    ? [["ingot", 200], ["polymer", 75], ["crystal", 50], ["electronics", 40], ["element", 10]] as const
    : [["piece_vault", 1], ["ingot", 3000], ["polymer", 800], ["crystal", 500], ["electronics", 500], ["element", 100]] as const;
  return [
    { type: "shape", id: shape, role: "thing", boxes: [{ at: [0, 0, 0], half }] },
    {
      type: "structure", class: "container", id, shape, mesh: "shape", half, slots, color: 83,
      hp: dedicated ? 16000 : 62500, material: "core:mat_metal", decayDays: 16, locked: true,
      ...(dedicated ? { dedicated: true } : { falls: true }),
    },
    { type: "item", class: "structure", id: "core:" + piece, label: label.toLowerCase(), color: 83, stack: 1, weight: dedicated ? 5 : 25, places: [id] },
    ...making(piece, label, 90, 0, 1, dedicated ? 10 : 30, needs, dedicated ? 160 : 1500, "workstation").map(d =>
      d.type === "engram" ? { ...d, requires: ["core:engram-piece_workstation", "core:engram-element", "core:engram-piece_vault"] } : d),
  ];
}

export const TEK_STORAGE = [
  ...storage("tek_vault", "Tek Vault", [0.65, 0.95, 0.20], 1750, false),
  ...storage("tek_dedicated_storage", "Tek Dedicated Storage", [0.5, 0.5, 0.5], 1800, true),
];
