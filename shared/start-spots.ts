export interface StartSpot { name: string; x: number; z: number; woodNearby?: boolean }

/** Keep a named choice by name across map revisions. Only improve an unchosen start known to lack trees. */
export function preferredStart(points: readonly StartSpot[], last: string | null = null): number {
  const usable = (p: StartSpot) => p.name.trim() !== "" && Number.isFinite(p.x) && Number.isFinite(p.z);
  const recalled = last ? points.findIndex(p => p.name === last && usable(p)) : -1;
  if (recalled >= 0) return recalled;
  const first = points.findIndex(usable), base = points[first];
  if (base?.woodNearby !== false) return first;
  let best = first, nearest = Infinity;
  points.forEach((p, index) => {
    if (!p.woodNearby || !usable(p)) return;
    const d = Math.hypot(base.x - p.x, base.z - p.z);
    if (d < nearest) { nearest = d; best = index; }
  });
  return best;
}

export function startLabel(p: StartSpot): string {
  return p.woodNearby === false ? p.name + " · Trees farther away" : p.name;
}
