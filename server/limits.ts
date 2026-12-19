// Building limits count from the middle of a piece, whether loose or on a base.

import { platformFor } from "../content/building/platforms.ts";
import { STRUCT_UNITS, chunkAt } from "../shared/coords.ts";
import { GRAYZER_ID, HEAD_BED, HEAD_POST } from "../shared/grayzer.ts";
import { limitWords } from "../shared/net/limit-words.ts";
import type { LimitDetail } from "../shared/net/placed.ts";
import { PLACED_COUNTS, PLACED_NONE, PLACED_PLATFORM_BOUNDS, PLACED_PLATFORM_DEFENCE, PLACED_PLATFORM_GATES, PLACED_PLATFORM_PIECES, PLACED_PLATFORM_REACH, PLACED_PLATFORM_STOREY, PLACED_PLATFORMS, PLACED_SLOTS } from "../shared/net/protocol.ts";
import { LEVEL_M, STOREY_LEVELS } from "../shared/world/lattice/forms.ts";
import type { Frame } from "../shared/world/lattice/frames.ts";
import { chunkLimit, smallLimit } from "../shared/world/limits.ts";
import { Found } from "../shared/world/structures.ts";
import type { Records } from "./records.ts";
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

type World = Pick<ServerWorld, "structs" | "claims"> & Partial<Pick<ServerWorld, "reg" | "ents">>;
type Limit = (piece: Piece, out: LimitDetail) => boolean;

function refuse(out: LimitDetail, detail: number, have: number, cap: number): true {
  [out.detail, out.a, out.b] = [detail, have, cap];
  return true;
}

export class BuildLimits {
  private readonly found = new Found();
  private readonly out = { detail: PLACED_NONE, a: 0, b: 0, radius: 0 };
  private readonly world: World;
  private readonly rules: Rules;
  private readonly records?: Records;

  constructor(world: World, rules: Rules, records?: Records) {
    this.world = world;
    this.rules = rules;
    this.records = records;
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

  /** The map gains a platform when a carrier takes a frame for the first time. */
  carry(frame: Frame): string {
    const have = this.world.structs.frames.carried.size;
    const cap = this.rules.num("MaxPlatformSaddleStructureLimit");
    return frame.carrier === 0 && have >= cap ? limitWords({ detail: PLACED_PLATFORMS, a: have, b: cap }) : "";
  }

  private gateways(frame: Frame): number {
    const { structs } = this.world;
    const forms = structs.forms!;
    const rows = structs.rowsOf(frame.gid, this.found);
    let count = 0;
    for (let i = 0; i < rows; i++) {
      const ref = this.found.refs[i]!;
      const kind = structs.chunks[ref >>> 16]!.kind[ref & 65535]!;
      if (forms.def[kind]?.takes === "gate") count++;
    }
    return count;
  }

  private platform(p: Piece, frame: Frame, out: LimitDetail): boolean {
    const { structs, reg } = this.world;
    const carrier = this.records?.byPid.get(frame.carrier);
    const platform = platformFor(reg?.ids[carrier?.kind ?? 0] ?? "");
    const have = frame.live + structs.deck.of(frame.gid).size;
    const grayzer = carrier && reg?.ids[carrier.kind] === GRAYZER_ID;
    const cap = Math.floor((grayzer ? this.rules.num("GrayzerMaxStructures") : platform.pieces) * this.rules.num("PerPlatformMaxStructuresMultiplier"));
    if (have >= cap) return refuse(out, PLACED_PLATFORM_PIECES, have, cap);

    const e = this.records?.entOf.get(frame.carrier);
    const { ents } = this.world;
    const x = e !== undefined && ents ? ents.x[e]! : carrier?.x ?? frame.ox / STRUCT_UNITS;
    const y = e !== undefined && ents ? ents.y[e]! : carrier?.y ?? frame.oy / STRUCT_UNITS;
    const z = e !== undefined && ents ? ents.z[e]! : carrier?.z ?? frame.oz / STRUCT_UNITS;
    const distance = Math.hypot(p.x - x, p.y - y, p.z - z);
    const radius = platform.radius * this.rules.num("PlatformSaddleBuildAreaBoundsMultiplier");
    if (distance > radius) return refuse(out, PLACED_PLATFORM_REACH, Math.ceil(distance * 1000), Math.floor(radius * 1000));

    if (carrier && reg?.ids[carrier.kind] === "core:bronto") {
      const yaw = frame.yaw * Math.PI / 32768, dx = p.x - x, dz = p.z - z;
      const forward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
      if (forward > 1.55 || forward < -6.05 || p.y - structs.halfY[p.kind]! < frame.oy / STRUCT_UNITS - .39)
        return refuse(out, PLACED_PLATFORM_BOUNDS, 0, 0);
    }
    if (grayzer) {
      const angle = frame.yaw * Math.PI / 32768, s = Math.sin(angle), c = Math.cos(angle);
      const dx = p.x - frame.ox / STRUCT_UNITS, dz = p.z - frame.oz / STRUCT_UNITS;
      const side = dx * c - dz * s, along = dx * s + dz * c, up = p.y - frame.oy / STRUCT_UNITS;
      // The first lane over the rider needs a storey of clearance. The upper
      // bridge can cross the crown at 9 m. Only a post can start on the head.
      const full = this.rules.on("bAllowPlatformSaddleMultiFloors");
      const top = this.rules.num("GrayzerMaxFloors") * LEVEL_M * STOREY_LEVELS;
      const foot = up - structs.halfY[p.kind]!;
      const post = Math.abs(side) < .05 && Math.abs(along - HEAD_POST) < .05 && Math.abs(foot - HEAD_BED) < .05 &&
        structs.forms?.def[p.kind]?.layer === "post" && this.rules.on("GrayzerHeadSupport");
      const clearance = Math.abs(side) > 2.95 ? -.38 : along > 11.9 ? 8.5 : along > 6 ? 5.5 : along > 3.1 ? 2.5 : -.38;
      if (Math.abs(side) > this.rules.num("GrayzerDeckWidth")/2 + .05 || along < -12.1 || along > 18.1 ||
          (!post && foot < clearance) || (full && up + structs.halfY[p.kind]! > top + .04))
        return refuse(out, PLACED_PLATFORM_BOUNDS, 0, 0);
    }
    const kind = reg?.defs[p.kind];
    if (kind?.type === "structure" && kind.class === "defence" && !this.rules.on("OverrideStructurePlatformPrevention")) {
      return refuse(out, PLACED_PLATFORM_DEFENCE, 1, 0);
    }
    const form = structs.forms?.def[p.kind];
    if (form?.takes === "gate") {
      const gates = this.gateways(frame), cap = this.rules.num("MaxGateFrameOnSaddles");
      if (gates >= cap) return refuse(out, PLACED_PLATFORM_GATES, gates, cap);
    }
    if (!this.rules.on("bAllowPlatformSaddleMultiFloors")) {
      const base = p.y - frame.oy / STRUCT_UNITS - (form?.at[1] ?? Math.round(structs.halfY[p.kind]! * STRUCT_UNITS) / STRUCT_UNITS);
      const storey = LEVEL_M * STOREY_LEVELS;
      // A ceiling at the top of the first storey can close its room.
      const roof = base === storey && ((form?.layer === "slab" && !form.root) || (form?.plane === "flat" && form.hangs?.includes("hatch")));
      if (!roof && Math.abs(base) >= storey) return refuse(out, PLACED_PLATFORM_STOREY, 1 + Math.floor(Math.abs(base) / storey), 1);
    }
    return false;
  }

  private readonly checks: readonly Limit[] = [
    (p, out) => this.rangeCap > 0 && this.range(p.x, p.z, out),
    (p, out) => this.chunk(p.x, p.z, out),
    (p, out) => smallLimit(this.world.structs, p.x, p.y, p.z, p.team, this.smallCap, this.radius, out, this.found),
    (p, out) => !!p.frame?.carrier && this.platform(p, p.frame, out),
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
