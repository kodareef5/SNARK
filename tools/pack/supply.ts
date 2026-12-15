// The obelisk vaults use the Tek alloy. A pack without painted art keeps the plain drop.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { SOURCE } from "../art/source.ts";
import { aftershockMeshes } from "./drop-aftershock.ts";
import { keystoneMeshes } from "./drop-keystone.ts";
import { starbloomMeshes } from "./drop-starbloom.ts";
import { part } from "./drop-kit.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { boxMesh, type SourceLod, type SourceMesh } from "./write.ts";

const STEEL = 4;
const PORCELAIN = 10;
const BRONZE = 3;
type Box = readonly [cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, color: number];

/** Boxes as one mesh with its +Z up, as a loose mesh is drawn along its direction (Characters.loose). */
function build(boxes: readonly Box[]): SourceLod {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (const [cx, cy, cz, hx, hy, hz, color] of boxes) {
    const b = boxMesh([hx, hy, hz], color);
    const base = positions.length / 3;
    for (let v = 0; v < b.positions.length; v += 3) positions.push(b.positions[v]! + cx, b.positions[v + 1]! + cy, b.positions[v + 2]! + cz);
    for (const c of b.colors) colors.push(c);
    for (const i of b.indices) indices.push(base + i);
  }
  return { positions: Float32Array.from(positions), colors: Uint8Array.from(colors), indices: Uint32Array.from(indices) };
}

function vaults(): SourceMesh[] {
  if (!existsSync(resolve(SOURCE, "core/structures/tek-energy/tek-energy.snpk"))) return [];
  return [
    ...keystoneMeshes(), ...aftershockMeshes(), ...starbloomMeshes(),
    part("orbit", "blue", m => {
      const n = [48, 36, 24, 12][m.level]!;
      for (let i = 0; i < n; i++) {
        const a = (i + .5) * 2 * Math.PI / n, length = 2 * Math.tan(Math.PI / n);
        m.within(Math.sin(a), 0, Math.cos(a), a, 0, 0, () => {
          m.box(0, 0, 0, length, .033, .034, i % (n / 6) === 0 ? "tier" : "gold");
          if (m.level < 2 && i % (n / 6) === 0) m.box(0, 0, 0, .046, .082, .076, "gold", .015);
        });
      }
    }),
    part("tally", "blue", m => {
      const n = m.level === 0 ? 16 : 8;
      m.rod([0,0,0], [0,.032,0], .156, "tier", n);
      if (m.level < 2) m.rod([0,0,0], [0,.009,0], .165, "gold", n);
    }),
  ];
}

export function supplyMeshes(): SourceMesh[] {
  return [
    ...vaults(),
    // 2.2 m from its feet at the origin to the top of its lamp, 1.4 m across: the capsule's own measure.
    {
      id: "core:supply_box",
      lods: [build([[0, 0, 0.12, 0.7, 0.7, 0.12, BRONZE], [0, 0, 0.95, 0.55, 0.55, 0.75, PORCELAIN], [0, 0, 1.78, 0.6, 0.6, 0.08, STEEL], [0, 0, 2.03, 0.3, 0.3, 0.17, REGION_BASE]])],
    },
    // A metre across and a metre up from the origin, drawn as wide and as tall as the shaft is.
    { id: "core:supply_beam", lods: [build([[0, 0, 0.5, 0.5, 0.5, 0.5, REGION_BASE]])] },
  ];
}
