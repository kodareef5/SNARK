import type { Def, ItemDef, PropDef } from "../../shared/content/defs.ts";
import { naturalRegion } from "../colours.ts";
import { TRIKE } from "./trike.ts";

export const REGIONS = [
  naturalRegion("Silver armor", 0x727074, 0x786e73, 0x646e78),
  naturalRegion("Steel edges", 0xb6b6c0, 0xa6aeb8, 0xa9a7a1),
  naturalRegion("Graphite underbody", 0x13141c, 0x23272b, 0x222327),
  naturalRegion("Frill crystal", 0x115f5f, 0x267f99, 0x286a89),
  naturalRegion("Light strips and lenses", 0x1ae3f0, 0x29c8fb, 0x41d9e5),
  naturalRegion("Joint mechanisms", 0x393d41, 0x2b3640, 0x3c383f),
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
