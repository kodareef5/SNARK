import type { Def, ItemDef, PropDef } from "../../shared/content/defs.ts";
import { naturalRegion } from "../colours.ts";
import { STEGO } from "./stego.ts";

export const REGIONS = [
  naturalRegion("Painted armor", 0x63636f, 0x51545a, 0x655d51),
  naturalRegion("Ceramic guards", 0xb5b4be, 0x8f9797, 0xafa293),
  naturalRegion("Underbody", 0x1a191f, 0x66605c, 0x384653),
  naturalRegion("Crystal panes", 0x0f84a6, 0x7a6e50, 0x4a657a),
  naturalRegion("Luminous lines", 0x0cb0c2, 0xe4b16c, 0xa68fcd),
  naturalRegion("Bearing collars", 0x383841, 0x93928b, 0xab946e),
];

const base = STEGO.find(d => d.type === "species")!;
const egg = STEGO.find((d): d is PropDef => d.type === "prop" && d.class === "egg")!;
const eggs = STEGO.filter((d): d is ItemDef => d.type === "item" && d.class === "egg");
const color = REGIONS[0]!.colors[0]![0];

export const TEK_STEGO: readonly Def[] = [
  { ...base, id: "core:tek_stego", aliases: ["tek_stegosaurus"], mesh: "core:tek_stego", color, regions: REGIONS,
    family: { base: base.id, chance: .05, levelScale: 1.2 },
    breeds: { ...base.breeds!, egg: "core:egg_tek_stego" },
    drops: [{ item: "core:electronics", min: 1, max: 1, weight: 1 }, { item: "core:oil", min: 1, max: 1, weight: 1 }],
  },
  { ...egg, id: "core:egg_tek_stego", item: "core:tek_stego_egg", fertile: "core:tek_stego_egg_fertile", color },
  ...eggs.map(d => ({ ...d, id: d.id.replace(":stego", ":tek_stego"), label: d.label!.replace("stego", "Tek Stego"), color })),
];
