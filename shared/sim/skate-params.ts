// The board's live settings travel in the same content tuning as its rider's prediction.

export const SKATE_ROWS = [
  { key: "push", name: "SkatePushMultiplier", def: 1, min: .25, max: 3, doc: "Multiplies the board's acceleration during a push." },
  { key: "popLow", name: "SkatePopLow", def: 4.2, min: 2, max: 8, doc: "Metres per second upward from a quick pop." },
  { key: "popHigh", name: "SkatePopHigh", def: 6.2, min: 2, max: 9, doc: "Metres per second upward from a full charge, at least the quick pop speed." },
  { key: "gravity", name: "SkateGravity", def: 16, min: 8, max: 30, doc: "Metres per second squared downward while the board is airborne." },
  { key: "spin", name: "SkateSpinRate", def: 20, min: 5, max: 50, doc: "Degrees per tick at full spin in the air." },
  { key: "turn", name: "SkateTurnRate", def: 2.5, min: .5, max: 5, doc: "Radians per second at full steering lock before speed widens the turn." },
] as const;

export type SkateParams = Record<(typeof SKATE_ROWS)[number]["key"], number>;

export function skateParams(given?: Partial<SkateParams>): SkateParams {
  const p = {} as SkateParams;
  for (const row of SKATE_ROWS) {
    const value = given?.[row.key];
    p[row.key] = typeof value === "number" && Number.isFinite(value) ? Math.max(row.min, Math.min(row.max, value)) : row.def;
  }
  p.spin = Math.round(p.spin);
  p.popHigh = Math.max(p.popLow, p.popHigh);
  return p;
}

export const SKATE_DEFAULT = skateParams();
