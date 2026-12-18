// Close Meridian gloves use the same palm, fingertip hinges and wrist seam as the uncovered hands.
import { B_HAND_L, B_HAND_R } from "../../shared/anim/human.ts";
import { DIGITS } from "../../shared/anim/grip.ts";
import type { SourceMesh } from "./write.ts";

type V = [number, number, number];
type Point = { at: V; skin: number; u: number; v: number };
type Profile = (x: number, z: number) => number;

// Islands on the existing four by four suit atlas. The palm shares an island with brass.
const ceramic = 0,
  seam = 1,
  alloy = 3,
  glass = 4,
  indicator = 5,
  palm = 6,
  silver = 7,
  limb = 9,
  rubber = 11;
const colors = [10, 85, 82, 86, 41, 64, 82, 91, 10, 93, 83, 82];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

export function gauntlet(hand: SourceMesh, worn: SourceMesh, rest: readonly number[]): SourceMesh {
  const skin = hand.lods[0]!,
    p = [...skin.positions],
    n = [...skin.normals!],
    uv: number[] = [];
  const b = [...skin.bones!],
    j = [...skin.joints!],
    w = [...skin.weights!];
  const c = new Array<number>(b.length).fill(colors[palm]!);
  const ix = [...skin.indices],
    sections = new Array<number>(ix.length / 3).fill(0);
  const small = hand.rig === "human_f";

  function atlas(tile: number, u: number, v: number): void {
    uv.push(((tile % 4) + 0.045 + u * 0.91) / 4, (Math.floor(tile / 4) + 0.045 + v * 0.91) / 4);
  }

  // Rescale each hand's own unwrap into the staggered rubber grip pads left of the brass strip.
  for (const sign of [-1, 1]) {
    const ref = skin.uvs!;
    const grain = (x: number) => 1 - Math.abs(1 - ((x * 2.75) % 2));
    let lo = 1,
      hi = 0,
      bottom = 1,
      top = 0;
    for (let i = 0; i < skin.colors.length; i++) {
      if (sign * p[i * 3]! < 0) continue;
      lo = Math.min(lo, ref[i * 2]!);
      hi = Math.max(hi, ref[i * 2]!);
      bottom = Math.min(bottom, ref[i * 2 + 1]!);
      top = Math.max(top, ref[i * 2 + 1]!);
    }
    for (let i = 0; i < skin.colors.length; i++) {
      if (sign * p[i * 3]! < 0) continue;
      uv[i * 2] = ((palm % 4) + 0.04 + 0.7 * grain((ref[2 * i]! - lo) / (hi - lo))) / 4;
      uv[i * 2 + 1] = (1.04 + 0.92 * grain((ref[2 * i + 1]! - bottom) / (top - bottom))) / 4;
    }
  }

  for (const side of [-1, 1]) {
    const h = 3 * (side < 0 ? B_HAND_R : B_HAND_L);
    // Dimensions below are millimetres from the wrist in the open hand.
    const sx = small ? 0.77 : 1,
      sz = small ? 0.78 : 1;
    const at = (x: number, y: number, z: number): V => [
      rest[h]! + side * x * sx * 0.001,
      rest[h + 1]! + y * sz * 0.001,
      rest[h + 2]! + z * sz * 0.001,
    ];
    function nearest(pt: V): number {
      let closest = 0,
        best = Infinity;
      for (let i = 0; i < skin.positions.length; i += 3) {
        const dx = p[i]! - pt[0],
          dy = p[i + 1]! - pt[1],
          dz = p[i + 2]! - pt[2];
        const d = dx * dx + dy * dy + dz * dz;
        if (d < best) {
          best = d;
          closest = i / 3;
        }
      }
      return closest;
    }
    function face(tile: number, ...points: Point[]): void {
      if (side < 0) points.reverse();
      const a = sub(points[1]!.at, points[0]!.at),
        d = sub(points.at(-1)!.at, points[0]!.at);
      const x = a[1] * d[2] - a[2] * d[1],
        y = a[2] * d[0] - a[0] * d[2],
        z = a[0] * d[1] - a[1] * d[0];
      const length = Math.hypot(x, y, z),
        base = b.length;
      for (const [i, point] of points.entries()) {
        p.push(...point.at);
        n.push(x / length, y / length, z / length);
        b.push(b[point.skin]!);
        for (let k = 4 * point.skin; k < 4 * point.skin + 4; k++) {
          j.push(j[k]!);
          w.push(w[k]!);
        }
        c.push(colors[tile]!);
        if (points.length === 4) atlas(tile, i === 1 || i === 2 ? 0.86 : 0.14, i >= 2 ? 0.55 : 0.45);
        else atlas(tile, point.u, point.v);
      }
      for (let k = 2; k < points.length; k++) {
        ix.push(base, base + k - 1, base + k);
        sections.push(tile === indicator ? 1 : 0);
      }
    }

    // The layers of each instrument share one skin sample to keep the glass and light together.
    const dorsal = nearest(at(64 / sx, 8, 6)),
      palmar = nearest(at(49, -25, -5));

    // Every bevel shares its lower edge's skin sample, so the lip keeps its thickness as a finger bends.
    function plate(
      profile: Profile,
      start: number,
      end: number,
      z: number,
      width: number,
      height: number,
      tile: number,
      base = -2,
      inside = false,
    ): void {
      const mount = inside ? palmar : profile === back ? dorsal : undefined;
      const surface = inside ? (x: number, y: number, z: number) => at(x, -y, -z) : at;
      const length = end - start,
        cut = Math.min(width * 0.26, length * 0.24);
      const bevel = Math.min(2, cut * 0.55, (height - base) * 0.4);
      const path = [
        [0, cut],
        [0, width - cut],
        [cut, width],
        [length - cut, width],
        [length, width - cut],
        [length, cut],
        [length - cut, 0],
        [cut, 0],
      ] as const;
      const ring = path.map(([x, t]) => {
        const u = x / length,
          v = t / width;
        const from = start + x,
          across = z + t - width / 2;
        const y = profile(from, across),
          skin = mount ?? nearest(surface(from, y, across));
        const a = from + (1 - 2 * u) * bevel,
          d = across + (1 - 2 * v) * bevel;
        return [
          { at: surface(from, y + base, across), skin, u, v: 0 },
          { at: surface(from, y + height - bevel, across), skin, u, v: 1 },
          { at: surface(a, profile(a, d) + height, d), skin, u, v },
        ];
      });
      const mid = surface((start + end) / 2, profile((start + end) / 2, z) + height, z);
      const center = { at: mid, skin: mount ?? nearest(mid), u: 0.5, v: 0.5 };
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k]!,
          d = ring[(k + 1) % ring.length]!;
        face(alloy, a[0]!, d[0]!, d[1]!, a[1]!);
        face(tile === indicator ? glass : tile, a[1]!, d[1]!, d[2]!, a[2]!);
        face(tile, a[2]!, d[2]!, center);
      }
    }

    const back: Profile = (x, z) => 24 - x * 0.205 - 0.009 * (z - 6) ** 2;
    plate(back, 28, 92, 6, 65, 4.2, seam, -6);
    plate(back, 30, 77, 6, 59, 7.6, ceramic, 3);
    plate(back, 79, 90, 6, 55, 6.6, limb, 3);
    plate(back, 35, 72, 6, 23, 9, alloy, 6);
    plate(back, 37, 70, 6, 19, 10, glass, 8);
    plate(back, 40, 58, 6, 3, 10.8, indicator, 9);
    plate(back, 61, 64, 6, 3, 10.8, indicator, 9);

    // A recessed readout on the heel stays visible with the hand turned palm up.
    const heel: Profile = (x, z) => (small ? 25 : 27) - 0.12 * (x - 36) + 0.105 * z;
    plate(heel, 35, 59, 5, 38, 4.3, limb, -5, true);
    plate(heel, 39, 55, 5, 33, 5.5, glass, 2.8, true);
    plate(heel, 45, 49, 5, 23, 6.2, indicator, 4.8, true);

    // Leave the flexible webbing exposed between each pair of articulated guards.
    for (const [knuckle, middle, end, axis] of DIGITS[small ? 1 : 0]) {
      const z = (axis * 1000) / sz,
        a = (knuckle * 1000) / sx,
        m = (middle * 1000) / sx,
        e = (end * 1000) / sx;
      const finger: Profile = (x, t) => -1 - (t - z) ** 2 * 0.043 - Math.max(0, x - 125) * 0.053;
      plate(finger, a - 9, a + 7, z, 16, 4.2, alloy);
      plate(finger, a + 10, m - 5, z, 15, 3.9, ceramic);
      plate(finger, m + 4, e - 4, z, 13, 2.7, limb);
    }

    // The cuff bears on the forearm. Its turned-in ends overlap the liner at both edges.
    const anchor = nearest(at(0, 14, 0));
    const band = [
      [-14, 29, rubber],
      [-14, 36, alloy],
      [-11, 39, silver],
      [-8, 39, alloy],
      [-6, 37, seam],
      [2, 37, rubber],
      [4, 39, alloy],
      [11, 39, limb],
      [14, 36, silver],
      [14, 27, rubber],
    ] as const;
    const count = 12;
    function rim(row: number, i: number): Point {
      const [x, r] = band[row]!,
        angle = (i * Math.PI * 2) / count;
      return {
        at: at(x, r * 0.87 * Math.cos(angle) - 6, (r + 5) * Math.sin(angle) + 3),
        skin: anchor,
        u: i / count,
        v: row / (band.length - 1),
      };
    }
    for (let row = 1; row < band.length; row++) {
      for (let i = 0; i < count; i++) face(band[row]![2], rim(row - 1, i), rim(row - 1, i + 1), rim(row, i + 1), rim(row, i));
    }
  }
  return {
    ...worn,
    id: worn.id + "/grip",
    flat: 1,
    lods: [
      {
        positions: Float32Array.from(p),
        normals: Float32Array.from(n),
        uvs: Float32Array.from(uv),
        indices: Uint32Array.from(ix),
        colors: Uint8Array.from(c),
        sections: Uint8Array.from(sections),
        joints: Uint8Array.from(j),
        weights: Float32Array.from(w),
        bones: Uint8Array.from(b),
        error: 0,
      },
    ],
  };
}
