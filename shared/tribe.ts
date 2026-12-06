export const TRIBE_OWNER_RANK = 2;

// Some ownership checks also match two unowned things.
export function sameOwner(a: number, b: number): boolean {
  return a === b;
}

// Team zero belongs to nobody.
export function sameTribe(a: number, b: number): boolean {
  return a !== 0 && sameOwner(a, b);
}
