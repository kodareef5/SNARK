import type { SourceLod } from "./write.ts";

/** Rigid parts in the head move about the same trunnion as live aim. */
export function parkTurretHead(lod: SourceLod, up: number, motion: { pitch: number; retract: number }): SourceLod {
  const { pitch: tilt, retract: slide } = motion;
  const c = Math.cos(tilt),
    s = Math.sin(tilt);
  for (let v = 0; v < lod.colors.length; v++) {
    if (lod.bones![v] !== 1) continue;
    const i = v * 3,
      y = lod.positions[i + 1]! - up,
      z = lod.positions[i + 2]!;
    lod.positions[i + 1] = up + y * c + z * s;
    lod.positions[i + 2] = z * c - y * s - slide;
  }
  return lod;
}

/** Placement draws the parked head and foot together in structure space. */
export function turretPreview(base: SourceLod, head: SourceLod, pivot: number): SourceLod {
  const offset = base.colors.length,
    count = offset + head.colors.length;
  const positions = new Float32Array(count * 3),
    colors = new Uint8Array(count),
    indices = new Uint32Array(base.indices.length + head.indices.length);
  positions.set(base.positions);
  positions.set(head.positions, offset * 3);
  for (let i = offset * 3 + 1; i < positions.length; i += 3) positions[i]! += pivot;
  colors.set(base.colors);
  colors.set(head.colors, offset);
  indices.set(base.indices);
  indices.set(
    head.indices.map((v) => v + offset),
    base.indices.length,
  );
  return { positions, colors, indices };
}
