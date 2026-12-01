import type { Def, ItemDef, PropDef } from "../../shared/content/defs.ts";
import { naturalRegion } from "../colours.ts";
import { PARASAUR } from "./parasaur.ts";

export const TEK_PARASAUR_REGIONS = [
  naturalRegion("dorsal enamel", 0xc6c1b1, 0x7d919c, 0x777b77),
  naturalRegion("flank and cheek armor", 0xa7b4b2, 0x708786, 0xb5a79c),
  naturalRegion("belly armor", 0x87877f, 0x746b65, 0x899897),
  naturalRegion("crest housing", 0xb57950, 0xa88b5d, 0x957169),
  naturalRegion("optics", 0x46c5d4, 0xf1a44d, 0xab76dc),
];

export const TEK_PARASAUR_DYES = TEK_PARASAUR_REGIONS.map((r) => r.colors[0]![0]);

const base = PARASAUR.find((d) => d.type === "species")!;
const egg = PARASAUR.find((d): d is PropDef => d.type === "prop" && d.class === "egg")!;
const items = PARASAUR.filter((d): d is ItemDef => d.type === "item" && d.class === "egg");

export const TEK_PARASAUR: readonly Def[] = [
  { ...base, id: "core:tek_parasaur", mesh: "core:tek_parasaur",
    family: { base: "core:parasaur", chance: .05, levelScale: 1.2 },
    regions: [...TEK_PARASAUR_REGIONS, null], color: TEK_PARASAUR_DYES[0]!,
    breeds: { ...base.breeds!, egg: "core:egg_tek_parasaur" },
    drops: [{ item: "core:electronics", min: 1, max: 1, weight: 1 }, { item: "core:oil", min: 1, max: 1, weight: 1 }],
  },
  { ...egg, id: "core:egg_tek_parasaur", item: "core:tek_parasaur_egg", fertile: "core:tek_parasaur_egg_fertile" },
  ...items.map((d) => ({ ...d, id: d.id.replace(":parasaur", ":tek_parasaur"), label: d.label!.replace("parasaur", "Tek Parasaur") })),
];
