// Building limits count from the middle of a piece, whether loose or on a base.

import { STRUCT_UNITS, chunkAt } from "../shared/coords.ts";
import { limitWords } from "../shared/net/limit-words.ts";
import type { LimitDetail } from "../shared/net/placed.ts";
import { PLACED_COUNTS, PLACED_NONE, PLACED_SLOTS } from "../shared/net/protocol.ts";
import type { Frame } from "../shared/world/lattice/frames.ts";
import { chunkLimit, smallLimit } from "../shared/world/limits.ts";
import { Found } from "../shared/world/structures.ts";
import type { Rules } from "./settings/rules.ts";
import type { ServerWorld } from "./world.ts";

interface Piece {
  kind: number;
  x: number;
  y: number;
  z: number;
  frame: Frame | null;
  team: number;
}

type World = Pick<ServerWorld, "structs" | "claims">;
type Limit = (piece: Piece, out: LimitDetail) => boolean;

export class BuildLimits {
  private readonly found = new Found();
  private readonly out = { detail: PLACED_NONE, a: 0, b: 0, radius: 0 };
  private readonly world: World;
  private readonly rules: Rules;

  constructor(world: World, rules: Rules) {
    this.world = world;
    this.rules = rules;
  }

  get rangeCap(): number { return this.rules.num("TheMaxStructuresInRange"); }
  get chunkCap(): number { return this.rules.num("MaxStructuresPerChunk"); }
  get smallCap(): number { return this.rules.num("MaxStructuresInSmallRadius"); }
  get radius(): number { return Math.round(this.rules.num("RadiusStructuresInSmallRadius")) / 100; }

  /** Plans and the preview also ask how near the range limit they are. */
  range(x: number, z: number, out: LimitDetail): boolean {
    const cap = this.rangeCap;
    const have = this.world.claims.near(x, z);
    [out.a, out.b] = [have, cap];
    if (cap <= 0 || have < cap) return false;
    out.detail = PLACED_COUNTS;
    return true;
  }

  chunk(x: number, z: number, out: LimitDetail): boolean {
    const t = this.world.structs.chunks[chunkAt(this.world.structs.dims, x, z)];
    return !!t && chunkLimit(t.differs - t.changed, t.mapped, this.chunkCap, out);
  }

  private readonly checks: readonly Limit[] = [
    (p, out) => this.rangeCap > 0 && this.range(p.x, p.z, out),
    (p, out) => this.chunk(p.x, p.z, out),
    (p, out) => smallLimit(this.world.structs, p.x, p.y, p.z, p.team, this.smallCap, this.radius, out, this.found),
  ];

  /** A bulk admin command can record the limits it passes until a chunk runs out of slots. */
  full(kind: number, x: number, y: number, z: number, frame: Frame | null, team: number, out: LimitDetail, passed?: (limit: LimitDetail) => void): boolean {
    // The store rounds free pieces to the same lattice as pieces placed in slots.
    const u = STRUCT_UNITS;
    const piece = { kind, x: Math.round(x * u) / u, y: Math.round(y * u) / u, z: Math.round(z * u) / u, frame, team };
    for (const check of this.checks) {
      if (!check(piece, out)) continue;
      if (!passed || out.detail === PLACED_SLOTS) return true;
      passed(out);
    }
    return false;
  }

  words(kind: number, x: number, y: number, z: number, frame: Frame | null, team: number): string {
    return this.full(kind, x, y, z, frame, team, this.out) ? limitWords(this.out) : "";
  }
}
