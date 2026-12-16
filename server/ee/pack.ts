// Valuable street finds have no place on a second trip. Keep their ordinary item identities.
export const rare = new Set(["core:silica_pearls", "core:element", "core:element_shard", "core:electronics", "core:polymer", "core:crystal"]);

// Stops speculative hauling. A bill that is already waiting for its materials takes precedence.
export const bulkCeiling: Readonly<Record<string, number>> = {
  "core:wood": 12000, "core:thatch": 6000, "core:stone": 16000, "core:flint": 4000, "core:fiber": 6000,
};
