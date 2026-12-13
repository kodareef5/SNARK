// What a player of the game knows without having to learn it in play: how a fight with each creature goes, alone and
// in a pack, with a melee weapon, a bow, or bare hands. A real game supplies its own (its wiki, its data); these are
// the mock world's. The character's own fights, once it has had some, count for more than this.

export interface CreatureLore {
  /** One, for a character at full health with a melee weapon (a hatchet, a pick). */
  armed: string;
  /** One, with a bow and arrows, from range. */
  ranged: string;
  /** One, bare-handed. */
  unarmed: string;
  /** Several together, with a melee weapon; with a bow. */
  pack_armed: string;
  pack_ranged: string;
  /** From the back of a mount that fights (a tame raptor), alone and in a pack. */
  mounted: string;
  pack_mounted: string;
  /** Whether an armed character at full health beats one. */
  beatable: boolean;
}

export const CREATURES: Record<string, CreatureLore> = {
  raptor: {
    armed: "a fair fight: about 6 swings, and it costs about a third of your health",
    ranged: "a good fight from range: about 4 arrows, and it seldom reaches you",
    unarmed: "a losing fight",
    pack_armed: "a losing fight in melee: run, or fight them from range",
    pack_ranged: "fair from range if you keep moving: about 4 arrows each",
    mounted: "a good fight from the saddle: your mount's bite kills it in about 4, and it takes the bites, not you",
    pack_mounted: "fair from the saddle while your mount's health holds: break off below a quarter",
    beatable: true,
  },
};

/** What a player calls each kind of thing in the games grunt has met: a role, and the item names that fill it in each
 * (the mock's first, then SNARK's), best first. */
export const ROLES: Record<"pick" | "hatchet" | "bow" | "arrow" | "food" | "berries", string[]> = {
  pick: ["stone_pick", "pick", "metal_pick"],
  hatchet: ["stone_hatchet", "hatchet", "metal_hatchet"],
  bow: ["bow", "crossbow"],
  arrow: ["arrow", "arrow_stone"],
  food: ["berries", "berry", "meat_cooked", "cooked_meat"],
  berries: ["berries", "berry"],
};

/** Melee weapons, best first. */
export const MELEE = [...ROLES.pick, ...ROLES.hatchet, "club"];

/** How many of a role the bag holds, whichever names fill it. */
export function holding(count: (item: string) => number, role: keyof typeof ROLES): number {
  return ROLES[role].reduce((n, item) => n + count(item), 0);
}

/** Items each node type gives, most likely first. Used for leads before a node is harvested. */
export const NODES: Record<string, string[]> = {
  tree: ["wood", "thatch"], metal_rock: ["ore", "stone"], rock: ["stone", "flint", "ore"], rubble: ["stone"], bush: ["fiber", "berries", "berry"],
};

/** Forge and fire fuels, preferred first. */
export const FUELS = ["wood", "thatch"];
/** Seconds one unit of each fuel burns. */
export const FUEL_SECONDS: Record<string, number> = { wood: 30, thatch: 7.5 };
/** Items that come from hunting. */
/** How the worker spends stat points: weight alone until the carry limit reaches `weightFirst`, then this cycle. */
export const STAT_PLAN = { weightFirst: 400, then: ["weight", "health", "weight", "stamina"] };

export const GAME = ["hide", "meat", "raw_meat", "chitin", "keratin", "pelt"];
/** Items a rock gives only with a pick. */
export const PICK_ONLY = ["flint", "ore", "metal", "obsidian"];

/** The loadout every character keeps: tools to gather with, a weapon to fight from range with, some food. */
export const KIT: { role: keyof typeof ROLES; count: number }[] = [
  { role: "pick", count: 1 },
  { role: "hatchet", count: 1 },
  { role: "bow", count: 1 },
  { role: "arrow", count: 20 },
];

/** Default progression, in order. */
export const LADDER: { key: string; have?: Record<string, number>; built?: string; tier?: string }[] = [
  { key: "tools", have: { pick: 1, hatchet: 1 } },
  { key: "first storage", built: "first_store", tier: "wood" },
  { key: "the wood 3x3", built: "home_3x3", tier: "wood" },
  { key: "a bed", built: "bed" },
  { key: "the forge", built: "forge" },
  { key: "the smithy", built: "smithy" },
  { key: "the stone 5x5", built: "home_5x5", tier: "stone" },
  { key: "the metal 6x6", built: "home_6x6", tier: "metal" },
  { key: "the vault room", built: "vault_room", tier: "metal" },
  { key: "the perimeter", built: "perimeter", tier: "metal" },
];
/** Target counts of basic materials in tribe stores. */
export { PAR } from "../shared/autopilot/worker.ts";
/** Source items worth a tribe map pin. */
export const PIN_WORTHY = ["ore", "obsidian", "crystal", "oil"];
