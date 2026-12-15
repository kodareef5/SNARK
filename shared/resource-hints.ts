/** Short ways to find a missing ingredient. Wrecks and shellfish are alternate sources across city maps. */
const sources: Readonly<Record<string, string>> = {
  "core:silica_pearls": "Hand-pick clams or strip intact bus and truck wrecks",
  "core:crystal": "Salvage intact wrecks or mine crystal deposits",
  "core:oil": "Salvage wrecks or mine underwater oil rocks",
  "core:electronics": "Salvage wrecks or use a fabricator",
  "core:polymer": "Strip intact wrecks or use a fabricator",
  "core:gasoline": "Strip intact wrecks or refine oil and hide",
  "core:ore": "Mine veined rocks with a pick",
  "core:ingot": "Smelt metal ore in a forge",
  "core:obsidian": "Mine veined metal rocks",
  "core:chitin": "Trilobites on the coast give chitin. Carbonemys, stegos and trikes give keratin, which does as well",
  "core:keratin": "Carbonemys, stegos and trikes give keratin. Chitin from trilobites does as well",
  "core:paste": "Grind chitin or keratin with stone in a mortar",
  "core:wood": "Gather from trees",
  "core:thatch": "Gather from trees",
  "core:fiber": "Pick bushes or ferns by hand",
  "core:flint": "Mine rocks with a pick",
  "core:stone": "Gather from rocks",
};

/** The shorter lines share a forty-character chip with the missing material. */
export const resourceSource: Readonly<Record<string, string>> = {
  "core:silica_pearls": "Clams or trucks", "core:chitin": "Turtles, trikes, trilobites", "core:keratin": "Turtles, stegos, trikes",
  "core:crystal": "Rocks or wrecks", "core:oil": "Rocks or wrecks", "core:electronics": "Wrecks or fabricator",
  "core:polymer": "Wrecks or fabricator", "core:gasoline": "Oil and hide or wrecks",
  "core:paste": "Chitin and stone", "core:ingot": "Smelt ore", "core:ore": "Veined rocks",
};

export function resourceHint(id: string): string | undefined {
  return sources[id];
}
