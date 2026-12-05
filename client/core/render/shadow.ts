// Sun shadows as plain numbers: cascades over the near view, and which casters each cascade takes at which level.
//
// A cascade's square is fitted round the bounding sphere of its slice of the view. The sphere's size depends on the
// lens and the splits alone, so turning the camera never changes a texel's size. Each cascade keeps its centre as a
// world point, which moves toward its sphere's only by whole texels and depth steps along the light space's axes, so a
// world point keeps its place in its texel however the camera moves; when the sun turns, the centre stays put and the
// grid turns about it, not about the world's origin. All of it is worked in double precision, and the matrices are made
// camera-relative at the end, as every other position is.

export const MAX_CASCADES = 4;
/** Metres along the light that the box a cascade takes casters from is stretched toward the sun, at most. */
export const MAX_REACH = 192;
/** A caster whose radius is under this many of a cascade's texels is left out of that cascade. */
export const SMALLEST_CASTER = 1.5;
/**
 * Metres a map's filter may blur either way, at most, for a standing tree to be cast into it only at a level that cuts
 * its leaves out (Cascades.entries): a flat level's error measures how far its surface lies from the leaf cards', not
 * the light the leaves let through, so in a sharper map a flat crown cast a shadow of a few big triangles, and where the
 * dither handed over to it from a map that cut the leaves out, both showed at once (D953). Past it the leaves' light is
 * blurred away, as in high's farthest cascade (54 cm), and a flat crown is cast as before.
 */
export const LEAF_BLUR = 0.25;
/** The share of its radius the farthest cascade's square grows by when it is drawn every other frame. */
export const KEPT_MARGIN = 1 / 16;
/** Steps of a 16-bit depth map. */
export const DEPTH_STEPS = 65535;

/** The camera the cascades are fitted to: world position, turn as `Camera` has it, and lens. A `Camera` is one. */
export interface ShadowView {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly fovY: number;
  readonly aspect: number;
  readonly near: number;
}

/** A tier's shadows. A Tier's `shadows` is one. */
export interface ShadowSetup {
  readonly cascades: number;
  /** Texels a side of each cascade's map. */
  readonly size: number;
  /** The view depth at which the farthest cascade ends, in metres. */
  readonly distance: number;
  /** The practical split's blend of logarithmic against even spacing. */
  readonly blend: number;
  /** The farthest cascade is drawn every other frame. */
  readonly everyOther: boolean;
  /** Compared taps a lookup takes (shadowtext.ts): 1, 4 or 9. */
  readonly taps: number;
}

/** View depths of `count` slices from `near` to `far`: out[0] is `near` and out[count] is `far`. */
export function splitDepths(near: number, far: number, count: number, blend: number, out: Float64Array): void {
  out[0] = near;
  for (let i = 1; i < count; i++) {
    const k = i / count;
    out[i] = blend * near * Math.pow(far / near, k) + (1 - blend) * (near + (far - near) * k);
  }
  out[count] = far;
}

/**
 * The smallest sphere holding the slice of a view between depths d0 and d1: out[0] is how far along the view its centre
 * is and out[1] its radius. `tanY` is the tangent of half the vertical field of view.
 */
export function sliceSphere(d0: number, d1: number, tanY: number, aspect: number, out: Float64Array): void {
  // The slice's corners are k times their depth off its axis.
  const k2 = tanY * tanY * (1 + aspect * aspect);
  const c = 0.5 * (d0 + d1) * (1 + k2);
  if (c >= d1) {
    out[0] = d1;
    out[1] = d1 * Math.sqrt(k2);
  } else {
    out[0] = c;
    out[1] = Math.sqrt((d1 - c) * (d1 - c) + k2 * d1 * d1);
  }
}

/**
 * Axes of the light space for a unit vector toward the sun: x in out[0..2], y in out[3..5], and the sun in out[6..8].
 * They depend on the sun alone. x lies across world z, so they turn smoothly everywhere but with the sun due north or
 * south on the horizon, where it never is.
 */
export function lightBasis(sx: number, sy: number, sz: number, out: Float64Array): void {
  let ax = -sy;
  let ay = sx;
  let az = 0;
  let l = Math.hypot(ax, ay);
  if (l < 1e-6) {
    ax = 0;
    ay = -sz;
    az = sy;
    l = Math.hypot(ay, az);
  }
  ax /= l;
  ay /= l;
  az /= l;
  out[0] = ax;
  out[1] = ay;
  out[2] = az;
  out[3] = sy * az - sz * ay;
  out[4] = sz * ax - sx * az;
  out[5] = sx * ay - sy * ax;
  out[6] = sx;
  out[7] = sy;
  out[8] = sz;
}

/**
 * How far along the light a caster `height` metres over the ground can be from the ground it shades, under a sun whose
 * unit vector climbs `sunY`: its height over the sine of the sun's elevation, at most MAX_REACH.
 */
export function reach(height: number, sunY: number): number {
  return sunY * MAX_REACH > height ? height / sunY : MAX_REACH;
}

/**
 * The level a caster is drawn at in a cascade where the shadow filter blurs `blur` metres either way, for a mesh whose
 * levels lie `errors` metres from its finest: the coarsest the card holds whose error is within it, else the finest it
 * holds, else -1. Bit l of `held` says the card holds level l. It does not depend on distance, so a caster keeps its
 * level as the camera moves.
 */
export function casterLevel(errors: readonly number[], blur: number, held: number): number {
  let finest = -1;
  for (let l = errors.length - 1; l >= 0; l--) {
    if (((held >>> l) & 1) === 0) continue;
    if (errors[l]! <= blur) return l;
    finest = l;
  }
  return finest;
}

export class Cascades {
  /** Cascades fitted this frame. 0 while the sun casts nothing, and then every mask is 0. */
  count = 0;
  /**
   * Bit i: cascade i is drawn this frame. A cascade not drawn keeps its map and its square from the frame it was. Bit
   * MAX_CASCADES is the street lamp's map (lamp.ts LAMP_BIT), which the scene sets, with its texel in metres at the
   * ground under it in `lampTexel`, 0 while no lamp casts: its casters are levelled as a cascade's are (`fits`, `entries`).
   */
  drawn = 0;
  lampTexel = 0;
  /** View depths of the slices, count + 1 of them. */
  readonly splits = new Float64Array(MAX_CASCADES + 1);
  /** The light space's axes, as lightBasis gives them. */
  readonly basis = new Float64Array(9);
  /** Per cascade: half its square's side, which is also half its depth range, and its texel, in metres. */
  readonly half = new Float64Array(MAX_CASCADES);
  readonly texel = new Float64Array(MAX_CASCADES);
  /** Texels a lookup's filter reaches either way: a tap's along each axis (shadowtext.ts `shadowKernel`). */
  blur = 1;
  /**
   * Per cascade: the world point at the centre of its square and depth range, which moves only by whole texels and depth
   * steps; after them a fit `round` a point's own, so the cascades come back to the grid they left.
   */
  readonly centre = new Float64Array((MAX_CASCADES + 1) * 3);
  /** Per cascade: the sphere round its slice, camera-relative x, y, z and radius. A pixel takes the finest cascade whose sphere holds it. */
  readonly sphere = new Float64Array(MAX_CASCADES * 4);
  /** Per cascade: column-major, from camera-relative metres to the cascade's clip space, depth -1 nearest the sun. */
  readonly matrix = new Float64Array(MAX_CASCADES * 16);
  /** Per cascade: the centre less the camera, in the light space. */
  private readonly rel = new Float64Array(MAX_CASCADES * 3);
  private readonly sun = new Float64Array(3);
  private readonly slice = new Float64Array(2);

  /**
   * Fits the cascades to the view for a unit vector toward the sun. `frame` counts frames: when the farthest cascade is
   * drawn every other frame, on odd frames it keeps its square if that still holds its slice under the same sun. With
   * `round`, one cascade is fitted to the sphere `round[1]` metres across round the point `round[0]` along the view.
   */
  fit(view: ShadowView, sx: number, sy: number, sz: number, setup: ShadowSetup, frame: number, round?: readonly [number, number]): void {
    const n = round ? 1 : Math.min(setup.cascades, MAX_CASCADES);
    const sl = Math.hypot(sx, sy, sz);
    sx /= sl;
    sy /= sl;
    sz /= sl;
    this.drawn = 0;
    if (n <= 0) return this.clear();
    const b = this.basis;
    const turned = sx !== this.sun[0] || sy !== this.sun[1] || sz !== this.sun[2];
    if (turned) {
      lightBasis(sx, sy, sz, b);
      this.sun[0] = sx;
      this.sun[1] = sy;
      this.sun[2] = sz;
    }
    this.count = n;
    this.blur = Math.max(1, Math.round(Math.sqrt(setup.taps)));
    splitDepths(view.near, setup.distance, n, setup.blend, this.splits);
    const cp = Math.cos(view.pitch);
    const fx = Math.sin(view.yaw) * cp;
    const fy = Math.sin(view.pitch);
    const fz = Math.cos(view.yaw) * cp;
    const tanY = Math.tan(view.fovY / 2);
    const size = setup.size;
    // The first fit moves each centre out from the world's origin; a jump is the same, by however many texels it takes.
    const at = this.centre;
    for (let i = 0; i < n; i++) {
      if (round) [this.slice[0], this.slice[1]] = round;
      else sliceSphere(this.splits[i]!, this.splits[i + 1]!, tanY, view.aspect, this.slice);
      const c = this.slice[0]!;
      const r = this.slice[1]!;
      const s = i * 4;
      this.sphere[s] = fx * c;
      this.sphere[s + 1] = fy * c;
      this.sphere[s + 2] = fz * c;
      this.sphere[s + 3] = r;
      // Snapping leaves the centre half a texel off the sphere's at most, so the square is that much wider than the sphere.
      const last = i === n - 1 && setup.everyOther && !round;
      const h = (r * (last ? 1 + KEPT_MARGIN : 1) * size) / (size - 1);
      const o = (round ? MAX_CASCADES : i) * 3;
      // From the centre to the sphere's, along the light space's axes.
      const dx = view.x + fx * c - at[o]!;
      const dy = view.y + fy * c - at[o + 1]!;
      const dz = view.z + fz * c - at[o + 2]!;
      const du = dx * b[0]! + dy * b[1]! + dz * b[2]!;
      const dv = dx * b[3]! + dy * b[4]! + dz * b[5]!;
      const dw = dx * b[6]! + dy * b[7]! + dz * b[8]!;
      const keep = last && (frame & 1) === 1 && !turned && this.half[i] === h && Math.abs(du) + r <= h && Math.abs(dv) + r <= h && Math.abs(dw) + r <= h;
      if (!keep) {
        const t = (2 * h) / size;
        const d = (2 * h) / DEPTH_STEPS;
        const mu = Math.round(du / t) * t;
        const mv = Math.round(dv / t) * t;
        const mw = Math.round(dw / d) * d;
        // A move rounds by about 1e-12 m, which a session's moves cannot add up to a visible slide.
        at[o] = at[o]! + mu * b[0]! + mv * b[3]! + mw * b[6]!;
        at[o + 1] = at[o + 1]! + mu * b[1]! + mv * b[4]! + mw * b[7]!;
        at[o + 2] = at[o + 2]! + mu * b[2]! + mv * b[5]! + mw * b[8]!;
        this.drawn |= 1 << i;
      }
      this.half[i] = h;
      this.texel[i] = (2 * h) / size;
      const ex = at[o]! - view.x;
      const ey = at[o + 1]! - view.y;
      const ez = at[o + 2]! - view.z;
      const ru = (this.rel[i * 3] = ex * b[0]! + ey * b[1]! + ez * b[2]!);
      const rv = (this.rel[i * 3 + 1] = ex * b[3]! + ey * b[4]! + ez * b[5]!);
      const rw = (this.rel[i * 3 + 2] = ex * b[6]! + ey * b[7]! + ez * b[8]!);
      const m = this.matrix;
      const k = i * 16;
      const inv = 1 / h;
      m[k] = b[0]! * inv;
      m[k + 4] = b[1]! * inv;
      m[k + 8] = b[2]! * inv;
      m[k + 12] = -ru * inv;
      m[k + 1] = b[3]! * inv;
      m[k + 5] = b[4]! * inv;
      m[k + 9] = b[5]! * inv;
      m[k + 13] = -rv * inv;
      m[k + 2] = -b[6]! * inv;
      m[k + 6] = -b[7]! * inv;
      m[k + 10] = -b[8]! * inv;
      m[k + 14] = rw * inv;
      m[k + 3] = 0;
      m[k + 7] = 0;
      m[k + 11] = 0;
      m[k + 15] = 1;
    }
    for (let i = n; i < MAX_CASCADES; i++) this.half[i] = 0;
  }

  /** No cascades this frame, as when the sun casts nothing: every mask is 0, and the next fit draws every cascade. */
  clear(): void {
    this.count = 0;
    this.drawn = 0;
    this.lampTexel = 0;
    this.half.fill(0);
  }

  /** The cascades drawn this frame, and the lamp's map, whose texels are fine enough for a caster of this radius. */
  fits(radius: number): number {
    let bits = 0;
    for (let i = 0; i < this.count; i++) if (radius >= SMALLEST_CASTER * this.texel[i]!) bits |= 1 << i;
    if (this.lampTexel > 0 && radius >= SMALLEST_CASTER * this.lampTexel) bits |= 1 << MAX_CASCADES;
    return bits & this.drawn;
  }

  /**
   * The cascades drawn this frame that a caster takes, bit i for cascade i. The caster lies in a camera-relative box,
   * and `radius` is its own size, a mesh's radius, which leaves it out of cascades whose texels are too coarse for it.
   * `stretch` is how far toward the sun past a cascade's depth range a caster can still shade it, as `reach` gives it.
   */
  mask(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, radius: number, stretch: number): number {
    if (this.drawn === 0) return 0;
    const b = this.basis;
    const x = (minX + maxX) / 2, y = (minY + maxY) / 2, z = (minZ + maxZ) / 2;
    const ex = (maxX - minX) / 2, ey = (maxY - minY) / 2, ez = (maxZ - minZ) / 2;
    return this.test(
      x * b[0]! + y * b[1]! + z * b[2]!,
      x * b[3]! + y * b[4]! + z * b[5]!,
      x * b[6]! + y * b[7]! + z * b[8]!,
      Math.abs(b[0]!) * ex + Math.abs(b[1]!) * ey + Math.abs(b[2]!) * ez,
      Math.abs(b[3]!) * ex + Math.abs(b[4]!) * ey + Math.abs(b[5]!) * ez,
      Math.abs(b[6]!) * ex + Math.abs(b[7]!) * ey + Math.abs(b[8]!) * ez,
      radius,
      stretch,
    );
  }

  /** As `mask`, for a caster within `radius` of a camera-relative point, such as a body. */
  sphereMask(x: number, y: number, z: number, radius: number, stretch: number): number {
    if (this.drawn === 0) return 0;
    const b = this.basis;
    return this.test(x * b[0]! + y * b[1]! + z * b[2]!, x * b[3]! + y * b[4]! + z * b[5]!, x * b[6]! + y * b[7]! + z * b[8]!, radius, radius, radius, radius, stretch);
  }

  /**
   * The caster entries a mesh needs in the cascades of `mask`: one per level, at the level `casterLevel` gives for what
   * each cascade's filter blurs, with the cascades that take it. Writes level and mask pairs to `out` and returns how
   * many. `scale` is the most times its modelled size the mesh is drawn at, which scales its errors. `leafy` is a
   * standing tree's levels that cut its leaves out and can be cut out now, a bit each, which a map that blurs LEAF_BLUR
   * or less takes in place of `held`; 0 for any other mesh.
   */
  entries(mask: number, errors: readonly number[], held: number, out: Uint8Array, scale = 1, leafy = 0): number {
    let n = 0;
    for (let i = 0; i <= MAX_CASCADES; i++) {
      const bit = 1 << i;
      if ((mask & bit) === 0 || (i >= this.count && i < MAX_CASCADES)) continue;
      // The lamp's map is filtered by two taps an axis (shadowtext.ts `lampFilter`).
      const blur = i < MAX_CASCADES ? this.texel[i]! * this.blur : this.lampTexel * 2;
      const level = casterLevel(errors, blur / scale, leafy !== 0 && blur <= LEAF_BLUR ? leafy : held);
      if (level < 0) continue;
      let k = 0;
      while (k < n && out[k * 2] !== level) k++;
      if (k === n) {
        out[n * 2] = level;
        out[n * 2 + 1] = 0;
        n++;
      }
      out[k * 2 + 1]! |= bit;
    }
    return n;
  }

  /** Writes each cascade's matrix, 16 floats, and its sphere, 4, for the packet. */
  write(matrices: Float32Array, spheres: Float32Array): void {
    matrices.set(this.matrix.subarray(0, this.count * 16));
    spheres.set(this.sphere.subarray(0, this.count * 4));
  }

  private test(u: number, v: number, w: number, eu: number, ev: number, ew: number, radius: number, stretch: number): number {
    let mask = 0;
    for (let i = 0; i < this.count; i++) {
      const bit = 1 << i;
      if ((this.drawn & bit) === 0 || radius < SMALLEST_CASTER * this.texel[i]!) continue;
      const h = this.half[i]!;
      const o = i * 3;
      if (Math.abs(u - this.rel[o]!) > eu + h || Math.abs(v - this.rel[o + 1]!) > ev + h) continue;
      const dw = w - this.rel[o + 2]!;
      if (dw + ew < -h || dw - ew > h + stretch) continue;
      mask |= bit;
    }
    return mask;
  }
}
