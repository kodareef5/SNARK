import type { Def, ItemDef, PropDef } from "../../shared/content/defs.ts";
import { naturalRegion } from "../colours.ts";
import { PARASAUR } from "./parasaur.ts";

export const REGIONS = [
  naturalRegion("Silver armor", 0x6b6f7f, 0x5d6168, 0x75695e),
  naturalRegion("Steel edges", 0xada9b2, 0x9aa3ab, 0xb3a593),
  naturalRegion("Graphite underbody", 0x21232b, 0x2f2c2a, 0x1f2a33),
  naturalRegion("Fin and crest glass", 0x2787b7, 0x1e6f8f, 0x5a5fa8),
  naturalRegion("Light strips and lenses", 0x1784a1, 0xf1a44d, 0xab76dc),
  naturalRegion("Joint mechanisms", 0x171921, 0x2a2c33, 0x3a3631),
];

const color = REGIONS[0]!.colors[0]![0];

const base = PARASAUR.find((d) => d.type === "species")!;
const egg = PARASAUR.find((d): d is PropDef => d.type === "prop" && d.class === "egg")!;
const items = PARASAUR.filter((d): d is ItemDef => d.type === "item" && d.class === "egg");

export const TEK_PARASAUR: readonly Def[] = [
  { ...base, id: "core:tek_parasaur", mesh: "core:tek_parasaur",
    family: { base: "core:parasaur", chance: .05, levelScale: 1.2 },
    regions: REGIONS, color,
    // Its optics see half as far again and name what they find.
    sentry: { reach: 1.5, tells: true },
    breeds: { ...base.breeds!, egg: "core:egg_tek_parasaur" },
    drops: [{ item: "core:electronics", min: 1, max: 1, weight: 1 }, { item: "core:oil", min: 1, max: 1, weight: 1 }],
  },
  { ...egg, id: "core:egg_tek_parasaur", item: "core:tek_parasaur_egg", fertile: "core:tek_parasaur_egg_fertile" },
  ...items.map((d) => ({ ...d, id: d.id.replace(":parasaur", ":tek_parasaur"), label: d.label!.replace("parasaur", "Tek Parasaur") })),
];
