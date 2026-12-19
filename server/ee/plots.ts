// Where he looks for ground to build on. Each builder had its own few points: a home's project tried rings at 24
// headings, a field camp twelve spots. Downtown those all fell on kerbs, houses and the house's own yard, and on
// 2026-12-18 a home with 60,000 stone stood idle for an hour: no keep, no tower, no camp, while ground for each lay
// 55 to 80 metres out, between and past the points he had tried (a few thousand places 2 m apart found it in 50 ms).
//
// So there is one search, and every builder brings only its own test of a place: the points of a lattice round a
// middle, nearest first, from where the last turn left off, a few hundred a turn.

/** Metres between the points he tries: about what a builder's own nudge gives, and well under a floor's width. */
export const PLOT_STEP = 2;

const lattices = new Map<string, Float32Array>();

/** The offsets of a `step` lattice between `near` and `far` metres from its middle, nearest first, then by bearing. */
function lattice(near: number, far: number, step: number): Float32Array {
  const key = `${near}/${far}/${step}`, known = lattices.get(key);
  if (known) return known;
  const n = Math.floor(far / step), points: [number, number, number, number][] = [];
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
    const dx = i * step, dz = j * step, r = Math.hypot(dx, dz);
    if (r >= near && r <= far) points.push([r, Math.atan2(dx, dz), dx, dz]);
  }
  // By bearing too, so that two runs on the same ground set the same building in the same place.
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = new Float32Array(2 * points.length);
  points.forEach(([, , dx, dz], k) => {
    out[2 * k] = dx;
    out[2 * k + 1] = dz;
  });
  lattices.set(key, out);
  return out;
}

/** How far round its middle a builder looks: from `near` to `far` metres, `step` apart. */
export interface Band {
  near: number;
  far: number;
  step?: number;
}

/**
 * The nearest place round `middle` that `fits` takes, going on from `cursor`: what `fits` gave for it, null once every
 * place in the band has been judged, undefined when `tries` places were judged this turn and none would do. `fits`
 * gives undefined for a place that will not do. The cursor is the builder's to keep, and to drop when it is done.
 */
export function seek<T>(cursor: { at: number }, middle: { x: number; z: number }, band: Band, tries: number,
  fits: (x: number, z: number) => T | undefined): T | null | undefined {
  const offsets = lattice(band.near, band.far, band.step ?? PLOT_STEP), total = offsets.length / 2;
  for (let n = 0; n < tries; n++, cursor.at++) {
    if (cursor.at >= total) return null;
    const got = fits(middle.x + offsets[2 * cursor.at]!, middle.z + offsets[2 * cursor.at + 1]!);
    if (got !== undefined) {
      cursor.at++;
      return got;
    }
  }
  return undefined;
}
