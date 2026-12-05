import type { Def, ItemDef, PropDef } from "../../shared/content/defs.ts";
import { naturalRegion } from "../colours.ts";
import { TRIKE } from "./trike.ts";

export const REGIONS = [
  naturalRegion("Painted armor", 0x426c6b, 0x51545a, 0x655d51),
  naturalRegion("Ceramic guards", 0xabab98, 0x8f9797, 0xafa293),
  naturalRegion("Underbody", 0x535f64, 0x66605c, 0x384653),
  naturalRegion("Inlay", 0x4c7b88, 0x7a6e50, 0x4a657a),
  naturalRegion("Optical circuit", 0xe2ae63, 0xe4b16c, 0xa68fcd),
  naturalRegion("Bearing collars", 0xa87a59, 0x93928b, 0xab946e),
];

const base = TRIKE.find(d => d.type === "species")!;
const egg = TRIKE.find((d): d is PropDef => d.type === "prop" && d.class === "egg")!;
const eggs = TRIKE.filter((d): d is ItemDef => d.type === "item" && d.class === "egg");
const color = REGIONS[0]!.colors[0]![0];

export const TEK_TRIKE: readonly Def[] = [
  { ...base, id: "core:tek_trike", aliases: ["tek_triceratops"], mesh: "core:tek_trike", color, regions: REGIONS,
    family: { base: base.id, chance: .05, levelScale: 1.2 },
    breeds: { ...base.breeds!, egg: "core:egg_tek_trike" },
    drops: [{ item: "core:electronics", min: 1, max: 1, weight: 1 }, { item: "core:oil", min: 1, max: 1, weight: 1 }],
  },
  { ...egg, id: "core:egg_tek_trike", item: "core:tek_trike_egg", fertile: "core:tek_trike_egg_fertile", color },
  ...eggs.map(d => ({ ...d, id: d.id.replace(":trike", ":tek_trike"), label: d.label!.replace("trike", "Tek Trike"), color })),
];
