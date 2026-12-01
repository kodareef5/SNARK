// Only these street pieces change form under a car. Work is the energy in joules spent at the foot.
export const streetKind = (name: string): string => `core:zzstreet_${name}`;
export const STREET_TOPPLES: Readonly<Record<string, { into: string; work: number }>> = {
  [streetKind("lamp")]: { into: streetKind("lamp_fallen"), work: 30000 },
  [streetKind("lamp_lit")]: { into: streetKind("lamp_fallen"), work: 30000 },
  [streetKind("lamp_leaning")]: { into: streetKind("lamp_fallen"), work: 15000 },
  [streetKind("pole")]: { into: streetKind("pole_leaning"), work: 60000 },
};

type Topples = ReadonlyMap<number, { into: number; work: number }>;
const tables = new WeakMap<ReadonlyMap<string, number>, Topples>();
export function streetTopples(index: ReadonlyMap<string, number>): Topples {
  const found = tables.get(index);
  if (found) return found;
  const made = new Map<number, { into: number; work: number }>();
  for (const [name, t] of Object.entries(STREET_TOPPLES)) {
    const kind = index.get(name), into = index.get(t.into);
    if (kind !== undefined && into !== undefined) made.set(kind, { into, work: t.work });
  }
  tables.set(index, made);
  return made;
}
