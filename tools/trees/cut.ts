// Cuts a tree's mesh by a plane on the processor: the reference the game's cut is checked against, and what measures
// where each tree is one clean trunk.
//
// The game draws the standing mesh with a mask in its shader. Here `splitLevel` clips the triangles, which shows the
// same surface, and `rimsOf`, `loopsOf` and `capOf` find where the plane crosses the wood, join the crossings into
// loops and fill each loop.

/** The points p with nx*x + ny*y + nz*z > d are above the plane: the part that falls. */
export interface Plane { nx: number; ny: number; nz: number; d: number }

/** One level of a mesh drawn with materials. `sections` names each triangle's material, as unpackMeshes gives it. */
export interface Level {
  positions: Float32Array;
  normals: Float32Array;
  tangents: Float32Array;
  uvs: Float32Array;
  colors: Uint8Array;
  indices: Uint32Array;
  sections: Uint8Array;
}

/** Two unit vectors in the plane with e1 x e2 = n, so a loop that runs from e1 toward e2 is anticlockwise seen from above. */
export function planeAxes(p: Plane): { e1: [number, number, number]; e2: [number, number, number] } {
  const ax = Math.abs(p.nx), ay = Math.abs(p.ny), az = Math.abs(p.nz);
  // Cross the normal with the world axis it is least along.
  const h: [number, number, number] = ax <= ay && ax <= az ? [1, 0, 0] : az <= ay ? [0, 0, 1] : [0, 1, 0];
  let x = h[1] * p.nz - h[2] * p.ny, y = h[2] * p.nx - h[0] * p.nz, z = h[0] * p.ny - h[1] * p.nx;
  const l = Math.hypot(x, y, z);
  [x, y, z] = [x / l, y / l, z / l];
  return { e1: [x, y, z], e2: [p.ny * z - p.nz * y, p.nz * x - p.nx * z, p.nx * y - p.ny * x] };
}

/** The area of a level's triangles in square metres, for each section. */
export function areas(lod: Level, count: number): Float64Array {
  const out = new Float64Array(count), p = lod.positions, ix = lod.indices;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t]! * 3, b = ix[t + 1]! * 3, c = ix[t + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!, vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    out[lod.sections[t / 3]!]! += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return out;
}

class Side {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly tangents: number[] = [];
  readonly uvs: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];
  readonly sections: number[] = [];
  private readonly kept: Int32Array;
  private readonly made = new Map<number, number>();
  private readonly lod: Level;
  constructor(lod: Level) {
    this.lod = lod;
    this.kept = new Int32Array(lod.positions.length / 3).fill(-1);
  }

  /** A vertex of the level, as it is. */
  keep(v: number): number {
    let at = this.kept[v]!;
    if (at >= 0) return at;
    const l = this.lod;
    at = this.kept[v] = this.colors.length;
    this.positions.push(l.positions[v * 3]!, l.positions[v * 3 + 1]!, l.positions[v * 3 + 2]!);
    this.normals.push(l.normals[v * 3]!, l.normals[v * 3 + 1]!, l.normals[v * 3 + 2]!);
    this.tangents.push(l.tangents[v * 4]!, l.tangents[v * 4 + 1]!, l.tangents[v * 4 + 2]!, l.tangents[v * 4 + 3]!);
    this.uvs.push(l.uvs[v * 2]!, l.uvs[v * 2 + 1]!);
    this.colors.push(l.colors[v]!);
    return at;
  }

  /** The point where the edge from `a` to `b` meets the plane, `t` of the way along it. */
  cross(a: number, b: number, t: number): number {
    const key = a * 4194304 + b;
    let at = this.made.get(key);
    if (at !== undefined) return at;
    const l = this.lod, mix = (x: Float32Array, n: number, k: number): number => x[a * n + k]! + (x[b * n + k]! - x[a * n + k]!) * t;
    at = this.colors.length;
    this.made.set(key, at);
    this.positions.push(mix(l.positions, 3, 0), mix(l.positions, 3, 1), mix(l.positions, 3, 2));
    const nx = mix(l.normals, 3, 0), ny = mix(l.normals, 3, 1), nz = mix(l.normals, 3, 2), nl = Math.hypot(nx, ny, nz) || 1;
    this.normals.push(nx / nl, ny / nl, nz / nl);
    const tx = mix(l.tangents, 4, 0), ty = mix(l.tangents, 4, 1), tz = mix(l.tangents, 4, 2), tl = Math.hypot(tx, ty, tz) || 1;
    this.tangents.push(tx / tl, ty / tl, tz / tl, l.tangents[a * 4 + 3]!);
    this.uvs.push(mix(l.uvs, 2, 0), mix(l.uvs, 2, 1));
    this.colors.push(l.colors[a]!);
    return at;
  }

  triangle(a: number, b: number, c: number, section: number): void {
    if (a === b || b === c || a === c) return;
    this.indices.push(a, b, c);
    this.sections.push(section);
  }

  level(): Level {
    return {
      positions: Float32Array.from(this.positions), normals: Float32Array.from(this.normals), tangents: Float32Array.from(this.tangents), uvs: Float32Array.from(this.uvs),
      colors: Uint8Array.from(this.colors), indices: Uint32Array.from(this.indices), sections: Uint8Array.from(this.sections),
    };
  }
}

/** The level's two sides of the plane, each triangle that crosses it clipped: what a mask in the shader would show. */
export function splitLevel(lod: Level, plane: Plane): { above: Level; below: Level } {
  const p = lod.positions, n = p.length / 3, dist = new Float64Array(n);
  for (let v = 0; v < n; v++) dist[v] = plane.nx * p[v * 3]! + plane.ny * p[v * 3 + 1]! + plane.nz * p[v * 3 + 2]! - plane.d;
  const above = new Side(lod), below = new Side(lod), ix = lod.indices;
  for (let t = 0; t < ix.length; t += 3) {
    const section = lod.sections[t / 3]!, v = [ix[t]!, ix[t + 1]!, ix[t + 2]!] as const;
    const up = [dist[v[0]]! >= 0, dist[v[1]]! >= 0, dist[v[2]]! >= 0] as const, ups = +up[0] + +up[1] + +up[2];
    if (ups === 3 || ups === 0) {
      const s = ups === 3 ? above : below;
      s.triangle(s.keep(v[0]), s.keep(v[1]), s.keep(v[2]), section);
      continue;
    }
    // `a` is the corner alone on its side. The triangle's order a, b, c keeps its winding.
    const k = up[0] === up[1] ? 2 : up[0] === up[2] ? 1 : 0, a = v[k]!, b = v[(k + 1) % 3]!, c = v[(k + 2) % 3]!;
    const alone = up[k] ? above : below, pair = up[k] ? below : above;
    // Each crossing point is made from its edge's ends in one order, so two triangles on the edge make the same point.
    const at = (s: Side, x: number, y: number): number => (x < y ? s.cross(x, y, dist[x]! / (dist[x]! - dist[y]!)) : s.cross(y, x, dist[y]! / (dist[y]! - dist[x]!)));
    alone.triangle(alone.keep(a), at(alone, a, b), at(alone, c, a), section);
    const ab = at(pair, a, b), ca = at(pair, c, a), kb = pair.keep(b), kc = pair.keep(c);
    pair.triangle(ab, kb, kc, section);
    pair.triangle(ab, kc, ca, section);
  }
  return { above: above.level(), below: below.level() };
}

/**
 * What of a level stands on the ground: the triangles joined, through shared places, to one that comes within
 * `floor` metres of it. Under a cut this leaves out the tip of a hanging root or a spray whose limb went with the top.
 */
export function rooted(lod: Level, floor = 0.25): Level {
  const w = weld(lod.positions), parent = Uint32Array.from(w), ix = lod.indices;
  const find = (v: number): number => {
    while (parent[v] !== v) v = parent[v] = parent[parent[v]!]!;
    return v;
  };
  for (let t = 0; t < ix.length; t += 3) {
    for (let k = 1; k < 3; k++) {
      const a = find(w[ix[t]!]!), b = find(w[ix[t + k]!]!);
      if (a !== b) parent[b] = a;
    }
  }
  const stands = new Set<number>();
  for (let v = 0; v < w.length; v++) if (lod.positions[v * 3 + 1]! < floor) stands.add(find(w[v]!));
  const indices: number[] = [], sections: number[] = [];
  for (let t = 0; t < ix.length; t += 3) {
    if (!stands.has(find(w[ix[t]!]!))) continue;
    indices.push(ix[t]!, ix[t + 1]!, ix[t + 2]!);
    sections.push(lod.sections[t / 3]!);
  }
  return { ...lod, indices: Uint32Array.from(indices), sections: Uint8Array.from(sections) };
}

/** For each vertex, the first vertex that stands in the same place: a mesh splits its vertices where pictures meet. */
export function weld(positions: Float32Array): Uint32Array {
  const n = positions.length / 3, out = new Uint32Array(n), seen = new Map<number, number[]>();
  for (let v = 0; v < n; v++) {
    const x = Math.round(positions[v * 3]! * 8192) + 33554432, y = Math.round(positions[v * 3 + 1]! * 8192) + 33554432, z = Math.round(positions[v * 3 + 2]! * 8192);
    const key = x * 67108864 + y;
    let list = seen.get(key);
    if (!list) seen.set(key, (list = []));
    let found = -1;
    for (let i = 0; i < list.length; i += 2) if (list[i] === z) found = list[i + 1]!;
    if (found < 0) list.push(z, (found = v));
    out[v] = found;
  }
  return out;
}

/** Where the plane crosses one section's surface. */
export interface Rim {
  section: number;
  /** x, y, z of each crossing point: where an edge of the welded mesh meets the plane. */
  points: number[];
  /** Pairs of points, one crossing of a triangle each, the solid on its left seen from above the plane. */
  segments: number[];
}

/** The crossings of the plane with each section named in `sections`, or with every section. `welded` is `weld` of the level. */
export function rimsOf(lod: Level, welded: Uint32Array, plane: Plane, sections?: readonly number[]): Rim[] {
  const p = lod.positions, ix = lod.indices, rims = new Map<number, Rim & { ids: Map<number, number> }>();
  const { nx, ny, nz, d } = plane, dist = (v: number): number => nx * p[v * 3]! + ny * p[v * 3 + 1]! + nz * p[v * 3 + 2]! - d;
  for (let t = 0; t < ix.length; t += 3) {
    const section = lod.sections[t / 3]!;
    if (sections && !sections.includes(section)) continue;
    const v0 = ix[t]!, v1 = ix[t + 1]!, v2 = ix[t + 2]!, d0 = dist(v0), d1 = dist(v1), d2 = dist(v2);
    const u0 = d0 >= 0, u1 = d1 >= 0, u2 = d2 >= 0;
    if (u0 === u1 && u1 === u2) continue;
    let rim = rims.get(section);
    if (!rim) rims.set(section, (rim = { section, points: [], segments: [], ids: new Map() }));
    const point = (a: number, b: number, da: number, db: number): number => {
      let wa = welded[a]!, wb = welded[b]!;
      if (wa > wb) [wa, wb, da, db] = [wb, wa, db, da];
      const key = wa * 67108864 + wb;
      let id = rim!.ids.get(key);
      if (id !== undefined) return id;
      id = rim!.points.length / 3;
      rim!.ids.set(key, id);
      const s = da / (da - db);
      rim!.points.push(p[wa * 3]! + (p[wb * 3]! - p[wa * 3]!) * s, p[wa * 3 + 1]! + (p[wb * 3 + 1]! - p[wa * 3 + 1]!) * s, p[wa * 3 + 2]! + (p[wb * 3 + 2]! - p[wa * 3 + 2]!) * s);
      return id;
    };
    // The two edges that cross are those that leave the corner alone on its side.
    const [a, b] = u0 === u1 ? [point(v2, v0, d2, d0), point(v2, v1, d2, d1)] : u0 === u2 ? [point(v1, v0, d1, d0), point(v1, v2, d1, d2)] : [point(v0, v1, d0, d1), point(v0, v2, d0, d2)];
    if (a === b) continue;
    // The face's normal by its winding: anticlockwise seen from outside, as the game draws front faces.
    const ux = p[v1 * 3]! - p[v0 * 3]!, uy = p[v1 * 3 + 1]! - p[v0 * 3 + 1]!, uz = p[v1 * 3 + 2]! - p[v0 * 3 + 2]!, wx = p[v2 * 3]! - p[v0 * 3]!, wy = p[v2 * 3 + 1]! - p[v0 * 3 + 1]!, wz = p[v2 * 3 + 2]! - p[v0 * 3 + 2]!;
    const fx = uy * wz - uz * wy, fy = uz * wx - ux * wz, fz = ux * wy - uy * wx;
    // Along n x f the outside is on the right, seen from above.
    const tx = ny * fz - nz * fy, ty = nz * fx - nx * fz, tz = nx * fy - ny * fx, q = rim.points;
    const along = (q[b * 3]! - q[a * 3]!) * tx + (q[b * 3 + 1]! - q[a * 3 + 1]!) * ty + (q[b * 3 + 2]! - q[a * 3 + 2]!) * tz;
    if (along >= 0) rim.segments.push(a, b);
    else rim.segments.push(b, a);
  }
  return [...rims.values()].map(({ section, points, segments }) => ({ section, points, segments }));
}

/** A run of a rim's crossings joined end to end. */
export interface Loop {
  /** Its points in the plane's own axes, u then v, in order. */
  flat: number[];
  /** Whether it ends where it began. An open one comes from a surface with a hole in it. */
  closed: boolean;
  /** Square metres it encloses: above zero for wood, below for a hollow in wood, zero for a card's two faces. */
  area: number;
  /** Its middle in the plane's axes, and how far its farthest point is from it. */
  centre: [number, number];
  reach: number;
}

/** A rim's crossings joined into loops. A loop that touches itself is split where it touches. */
export function loopsOf(rim: Rim, plane: Plane): Loop[] {
  const { e1, e2 } = planeAxes(plane), count = rim.points.length / 3, flat = new Float64Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = rim.points[i * 3]!, y = rim.points[i * 3 + 1]!, z = rim.points[i * 3 + 2]!;
    flat[i * 2] = x * e1[0] + y * e1[1] + z * e1[2];
    flat[i * 2 + 1] = x * e2[0] + y * e2[1] + z * e2[2];
  }
  // The segments that leave each point.
  const first = new Int32Array(count).fill(-1), next = new Int32Array(rim.segments.length / 2).fill(-1), into = new Int32Array(count);
  for (let s = rim.segments.length / 2 - 1; s >= 0; s--) {
    const from = rim.segments[s * 2]!;
    next[s] = first[from]!;
    first[from] = s;
    into[rim.segments[s * 2 + 1]!]!++;
  }
  const used = new Uint8Array(rim.segments.length / 2), loops: Loop[] = [], placed = new Int32Array(count).fill(-1);
  const leave = (point: number): number => {
    for (let s = first[point]!; s >= 0; s = next[s]!) if (!used[s]) return s;
    return -1;
  };
  const emit = (ids: number[], closed: boolean): void => {
    const pts: number[] = [];
    for (const id of ids) pts.push(flat[id * 2]!, flat[id * 2 + 1]!);
    let area = 0, cx = 0, cy = 0;
    const n = ids.length;
    for (let i = 0; closed && i < n; i++) {
      const j = (i + 1) % n, w = pts[i * 2]! * pts[j * 2 + 1]! - pts[j * 2]! * pts[i * 2 + 1]!;
      area += w;
      cx += (pts[i * 2]! + pts[j * 2]!) * w;
      cy += (pts[i * 2 + 1]! + pts[j * 2 + 1]!) * w;
    }
    area /= 2;
    let centre: [number, number];
    if (Math.abs(area) > 1e-9) centre = [cx / (6 * area), cy / (6 * area)];
    else {
      centre = [0, 0];
      for (let i = 0; i < n; i++) centre[0] += pts[i * 2]! / n, centre[1] += pts[i * 2 + 1]! / n;
    }
    let reach = 0;
    for (let i = 0; i < n; i++) reach = Math.max(reach, Math.hypot(pts[i * 2]! - centre[0], pts[i * 2 + 1]! - centre[1]));
    loops.push({ flat: pts, closed, area, centre, reach });
  };
  const trace = (start: number): void => {
    const path: number[] = [];
    let at = start;
    for (;;) {
      const seen = placed[at]!;
      if (seen >= 0) {
        // Back at a point of this path: what lies between is a loop. Go on from the point with what came before it.
        const ring = path.splice(seen);
        for (const id of ring) placed[id] = -1;
        emit(ring, true);
      }
      const s = leave(at);
      if (s < 0) break;
      used[s] = 1;
      placed[at] = path.length;
      path.push(at);
      at = rim.segments[s * 2 + 1]!;
    }
    if (path.length > 0) {
      path.push(at);
      emit(path, false);
    }
    for (const id of path) placed[id] = -1;
  };
  // A chain that is not a loop starts at a point that more segments leave than reach.
  for (let i = 0; i < count; i++) {
    let leaves = 0;
    for (let s = first[i]!; s >= 0; s = next[s]!) leaves++;
    for (let k = into[i]!; k < leaves; k++) trace(i);
  }
  for (let s = 0; s < used.length; s++) if (!used[s]) trace(rim.segments[s * 2]!);
  return loops;
}

/** A loop filled with triangles, in the plane's axes. */
export interface Cap {
  /** u, v of each vertex. The loop's points come first, in order, and a fan's centre last. */
  flat: number[];
  /** Triangles, anticlockwise seen from above the plane. */
  indices: number[];
  /** A fan about the loop's middle, where every point of the loop is seen from it. Else its ears, clipped. */
  fan: boolean;
}

const cross = (f: readonly number[], a: number, b: number, c: number): number => (f[b * 2]! - f[a * 2]!) * (f[c * 2 + 1]! - f[a * 2 + 1]!) - (f[b * 2 + 1]! - f[a * 2 + 1]!) * (f[c * 2]! - f[a * 2]!);

/** Fills a closed loop that encloses wood. Null for one that encloses nothing or is a hollow. */
export function capOf(loop: Loop): Cap | null {
  if (!loop.closed || loop.area <= 1e-7) return null;
  // Points that repeat the one before add nothing.
  const flat: number[] = [];
  for (let i = 0; i < loop.flat.length; i += 2) {
    const j = flat.length - 2;
    if (j >= 0 && Math.hypot(loop.flat[i]! - flat[j]!, loop.flat[i + 1]! - flat[j + 1]!) < 1e-7) continue;
    flat.push(loop.flat[i]!, loop.flat[i + 1]!);
  }
  while (flat.length > 6 && Math.hypot(flat[0]! - flat[flat.length - 2]!, flat[1]! - flat[flat.length - 1]!) < 1e-7) flat.length -= 2;
  const n = flat.length / 2;
  if (n < 3) return null;
  const [cx, cy] = loop.centre;
  let star = true;
  for (let i = 0; star && i < n; i++) {
    const j = (i + 1) % n;
    if ((flat[i * 2]! - cx) * (flat[j * 2 + 1]! - cy) - (flat[i * 2 + 1]! - cy) * (flat[j * 2]! - cx) <= 0) star = false;
  }
  if (star) {
    const indices: number[] = [];
    for (let i = 0; i < n; i++) indices.push(n, i, (i + 1) % n);
    return { flat: [...flat, cx, cy], indices, fan: true };
  }
  // Ears: a corner that turns left and holds no other point is cut off, until three are left.
  const left = Array.from({ length: n }, (_, i) => i), indices: number[] = [], FLAT = 1e-12;
  const inside = (a: number, b: number, c: number, p: number): boolean => cross(flat, a, b, p) > 0 && cross(flat, b, c, p) > 0 && cross(flat, c, a, p) > 0;
  let guard = n * n + 8;
  while (left.length > 3 && guard-- > 0) {
    let cut = -1, ear = false, flattest = -1, least = Infinity;
    for (let i = 0; i < left.length && cut < 0; i++) {
      const a = left[(i + left.length - 1) % left.length]!, b = left[i]!, c = left[(i + 1) % left.length]!, turn = cross(flat, a, b, c);
      if (Math.abs(turn) < least) [least, flattest] = [Math.abs(turn), i];
      // A corner on a straight run is dropped, and covers nothing.
      if (Math.abs(turn) <= FLAT) { cut = i; break; }
      if (turn < 0) continue;
      let clear = true;
      for (let k = 0; clear && k < left.length; k++) {
        const p = left[k]!;
        if (p !== a && p !== b && p !== c && inside(a, b, c, p)) clear = false;
      }
      if (clear) [cut, ear] = [i, true];
    }
    // No ear: the loop crosses itself. Drop its flattest corner and go on, and the caller's area check tells.
    if (cut < 0) cut = flattest;
    if (ear) indices.push(left[(cut + left.length - 1) % left.length]!, left[cut]!, left[(cut + 1) % left.length]!);
    left.splice(cut, 1);
  }
  if (cross(flat, left[0]!, left[1]!, left[2]!) > FLAT) indices.push(left[0]!, left[1]!, left[2]!);
  return { flat, indices, fan: false };
}

/** Square metres a cap's triangles cover, and how many of them are turned over. */
export function capArea(cap: Cap): { area: number; flipped: number } {
  let area = 0, flipped = 0;
  for (let t = 0; t < cap.indices.length; t += 3) {
    const w = cross(cap.flat, cap.indices[t]!, cap.indices[t + 1]!, cap.indices[t + 2]!) / 2;
    area += w;
    if (w < -1e-12) flipped++;
  }
  return { area, flipped };
}

/** Whether (x, y) lies inside a loop, by the crossings of a ray from it. */
export function inLoop(flat: readonly number[], x: number, y: number): boolean {
  let inside = false;
  const n = flat.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = flat[i * 2]!, yi = flat[i * 2 + 1]!, xj = flat[j * 2]!, yj = flat[j * 2 + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Metres between two caps that overlap. */
export const LAYER = 0.0004;

/** A picture's cell that holds a disc of cut wood: u0, v0, u1, v1, and the share of the cell the disc is across. */
export interface Disc { cell: readonly [number, number, number, number]; share: number }

/**
 * The caps of one cut as a level to draw: `up` true for the stump's, which face up the plane's normal, false for the
 * fallen part's, which face down it. A fan lays the disc's rim along the loop, so the rings follow the bark as rings
 * do. A clipped cap lays the disc flat over the loop's reach.
 */
export function capLevel(caps: readonly { cap: Cap; loop: Loop }[], plane: Plane, disc: Disc, up: boolean, section = 0): Level {
  const { e1, e2 } = planeAxes(plane), positions: number[] = [], normals: number[] = [], tangents: number[] = [], uvs: number[] = [], indices: number[] = [];
  const sign = up ? 1 : -1, [u0, v0, u1, v1] = disc.cell, mu = (u0 + u1) / 2, mv = (v0 + v1) / 2, ru = ((u1 - u0) * disc.share) / 2, rv = ((v1 - v0) * disc.share) / 2;
  for (const [rank, { cap, loop }] of caps.entries()) {
    const base = positions.length / 3, n = cap.flat.length / 2, [cx, cy] = loop.centre;
    // Caps that overlap are two stems grown together. Each later one lies a hair behind, so they do not flicker.
    const d = plane.d - sign * rank * LAYER;
    for (let i = 0; i < n; i++) {
      const a = cap.flat[i * 2]!, b = cap.flat[i * 2 + 1]!;
      // The point on the plane: its two axes, and the plane's distance along its normal.
      positions.push(a * e1[0] + b * e2[0] + plane.nx * d, a * e1[1] + b * e2[1] + plane.ny * d, a * e1[2] + b * e2[2] + plane.nz * d);
      normals.push(plane.nx * sign, plane.ny * sign, plane.nz * sign);
      tangents.push(e1[0], e1[1], e1[2], sign);
      const dx = a - cx, dy = b - cy, far = Math.hypot(dx, dy);
      if (cap.fan && i === n - 1) uvs.push(mu, mv);
      else if (cap.fan) uvs.push(mu + (ru * dx) / far, mv + (rv * dy) / far);
      else uvs.push(mu + (ru * dx) / loop.reach, mv + (rv * dy) / loop.reach);
    }
    for (let t = 0; t < cap.indices.length; t += 3) {
      if (up) indices.push(base + cap.indices[t]!, base + cap.indices[t + 1]!, base + cap.indices[t + 2]!);
      else indices.push(base + cap.indices[t]!, base + cap.indices[t + 2]!, base + cap.indices[t + 1]!);
    }
  }
  return {
    positions: Float32Array.from(positions), normals: Float32Array.from(normals), tangents: Float32Array.from(tangents), uvs: Float32Array.from(uvs),
    colors: new Uint8Array(positions.length / 3), indices: Uint32Array.from(indices), sections: new Uint8Array(indices.length / 3).fill(section),
  };
}

/** What one cut of one level comes to. */
export interface CutReport {
  /** Loops that enclose wood and are filled, and of them those filled as a fan. */
  loops: number;
  fans: number;
  /** Loops that lie wholly inside another, which covers them: a limb's root inside the trunk. They get no cap. */
  nested: number;
  /** Runs of crossings that do not close, hollows, and loops whose fill does not cover them exactly. */
  open: number;
  hollows: number;
  bad: number;
  /** Loops under 12 cm across: twigs. */
  twigs: number;
  capTriangles: number;
  capArea: number;
  /** The largest loop's reach, in metres. */
  widest: number;
  /** The caps, the largest first. */
  caps: { cap: Cap; loop: Loop }[];
}

/** Whether every point of `inner` lies inside `outer`. */
function within(inner: Loop, outer: Loop): boolean {
  if (Math.hypot(inner.centre[0] - outer.centre[0], inner.centre[1] - outer.centre[1]) + inner.reach > outer.reach * 1.001) return false;
  for (let i = 0; i < inner.flat.length; i += 2) if (!inLoop(outer.flat, inner.flat[i]!, inner.flat[i + 1]!)) return false;
  return true;
}

/** The caps of the sections named, with what there is to say of them. Loops smaller across than `least` metres are left open. */
export function capsOf(lod: Level, welded: Uint32Array, plane: Plane, sections: readonly number[], least = 0): CutReport {
  const out: CutReport = { loops: 0, fans: 0, nested: 0, open: 0, hollows: 0, bad: 0, twigs: 0, capTriangles: 0, capArea: 0, widest: 0, caps: [] };
  const closed: Loop[] = [];
  for (const rim of rimsOf(lod, welded, plane, sections)) {
    for (const loop of loopsOf(rim, plane)) {
      if (!loop.closed) out.open++;
      else if (loop.area < -1e-7) out.hollows++;
      else if (loop.area > 1e-7 && loop.reach * 2 >= least) closed.push(loop);
    }
  }
  closed.sort((a, b) => b.area - a.area);
  for (const [k, loop] of closed.entries()) {
    let covered = false;
    for (let j = 0; !covered && j < k; j++) covered = within(loop, closed[j]!);
    if (covered) { out.nested++; continue; }
    const cap = capOf(loop);
    if (!cap) continue;
    const { area, flipped } = capArea(cap);
    out.loops++;
    if (cap.fan) out.fans++;
    if (loop.reach * 2 < 0.12) out.twigs++;
    if (flipped > 0 || Math.abs(area - loop.area) > 1e-6 + loop.area * 1e-6) out.bad++;
    out.capTriangles += cap.indices.length / 3;
    out.capArea += area;
    out.widest = Math.max(out.widest, loop.reach);
    out.caps.push({ cap, loop });
  }
  return out;
}
