import { MASK_LAYER, MASK_MATERIALS, SURFACE_NAMES, surfaceMaterial } from "../../../content/surfaces.ts";
import type { PackMaterial, PackTexture } from "../../../shared/pack/pack.ts";
import { topIn, type TextureFormat } from "../../../shared/pack/texture.ts";
import type { Tier } from "../assets/tiers.ts";

/** The world arrays share a side per role. The road masks occupy only packed layers. */
export class FinishMaps {
  readonly present: boolean;
  readonly materials: ReadonlySet<number>;
  readonly textures: number[][];
  readonly layers: number[][];
  private readonly tops: number[];

  constructor(materials: readonly PackMaterial[], textures: readonly PackTexture[]) {
    const finishes = SURFACE_NAMES.map((name) => materials.findIndex((m) => m.id === surfaceMaterial(name)));
    const masks = MASK_MATERIALS.map((id) => materials.findIndex((m) => m.id === id));
    this.present = finishes.every((m) => m >= 0);
    this.materials = new Set([...finishes, ...masks].filter((m) => m >= 0));
    const roles = ["base", "normal", "mro"] as const;
    const rows = [...finishes, ...masks];
    this.layers = roles.map((_, r) => rows.flatMap((m, layer) => this.present && m >= 0 && (layer < MASK_LAYER || r === 2) ? [layer] : []));
    this.textures = roles.map((role, r) => this.layers[r]!.map((layer) => materials[rows[layer]!]![role]));
    this.tops = this.textures.map((ts) => ts.length ? textures[ts[0]!]!.top : 0);
  }

  mapSide(tier: Tier, format: TextureFormat, role: number): number {
    if (!this.present || !tier.lit || (tier.finish === "light" && role > 0)) return 0;
    const top = this.tops[role]!;
    return Math.min(tier.finishes * top / this.tops[0]!, topIn(format, top));
  }
}
