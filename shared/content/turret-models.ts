// Each collection offers the same three mounts with its own structure and placement kit.
export const TURRET_TIERS = ["auto", "heavy", "tek"] as const;
export type TurretTier = (typeof TURRET_TIERS)[number];
export const TURRET_COLLECTIONS = [
  { key: "dockyard", prefix: "", label: "Dockyard" },
  { key: "transit", prefix: "transit_", label: "Armoured Transit" },
  { key: "architect", prefix: "architect_", label: "Ancient Architect" },
] as const;
const labels = { auto: "Auto turret", heavy: "Heavy auto turret", tek: "Tek turret" };
export const TURRET_MODELS = TURRET_COLLECTIONS.flatMap((collection) =>
  TURRET_TIERS.map((tier) => {
    const name = `turret_${collection.prefix}${tier}`;
    const label = collection.prefix ? `${collection.label} ${labels[tier]}` : labels[tier];
    return { collection: collection.key, tier, id: `core:${name}`, item: `core:piece_${name}`, label };
  }),
);

/** With the square plinths the Auto's lens sits just above the Heavy's brow. */
export const COLLECTION_SCALE = { auto: 1.28, heavy: 0.92, tek: 1 } as const;
