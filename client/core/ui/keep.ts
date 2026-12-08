/** How many elements the shell keeps hidden, so a screen opened again writes only what changed. */
export const KEEP_HIDDEN = 600;

/**
 * Hides each of `all` not drawn in `pass`, then lets the longest hidden go while more than `cap` are hidden. A hidden one
 * moves to the end of `all`, so the map runs from the longest hidden. `kept` is how many were hidden before; returns how
 * many are now.
 */
export function keepHidden<T extends { seen: number; hidden: boolean }>(all: Map<number, T>, pass: number, kept: number, cap: number, hide: (t: T, key: number) => void, drop: (t: T) => void): number {
  for (const key of all.keys()) {
    const t = all.get(key)!;
    if (t.seen === pass || t.hidden) continue;
    t.hidden = true;
    kept++;
    hide(t, key);
    all.delete(key);
    all.set(key, t);
  }
  for (const key of all.keys()) {
    if (kept <= cap) break;
    const t = all.get(key)!;
    if (!t.hidden) continue;
    drop(t);
    all.delete(key);
    kept--;
  }
  return kept;
}
