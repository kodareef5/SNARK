// The turrets' heads (tools/pack/turrets.ts): every structure with a mount facet in the near store gets its head, a ring
// on bone 0 and a gun on bone 1, aimed as the mounts' code turns it (mounts-late.ts) or at rest along its piece. The heads
// of a mesh at a level are one skinned draw of many instances, each on its own two bones; low poly draws the coarsest
// rigid, turned only. And one wire sphere of light for the reach of the turret looked at or held.

import type { Registry } from "../../../../shared/content/registry.ts";
import type { MountFacet, StructureDef } from "../../../../shared/content/kinds/structures.ts";
import { CHUNK_SIZE } from "../../../../shared/coords.ts";
import type { ChunkTable } from "../../../../shared/world/structures.ts";
import type { Assets } from "../../assets/assets.ts";
import { BONE_FLOATS, DRAW_BLEND, DRAW_EMISSIVE, DRAW_PLAIN, DRAW_SKINNED, MAX_BONES, TRANSIENT_BUFFER } from "../packet.ts";
import type { Frame, Pass } from "../pass.ts";

/** The reach's wire sphere, of radius 1 (tools/pack/turrets.ts). */
export const MOUNT_RANGE_MESH = "core:turret_range";
/** Metres past which no head is drawn: a head is a few pixels there. */
export const HEAD_REACH = 300;
/** Heads drawn at most in a frame. */
export const HEADS_MOST = 1024;
/** Levels a head has. */
const LEVELS = 3;
/** Floats a head in view takes in the frame's list: bucket, x, y, z from the eye, yaw, pitch, distance, its list's row. */
const SEEN = 8;
/** Floats a chunk's list holds a mount by: x, y, z of its pivot, its rest yaw, its kind, its slot. */
const HELD = 6;

/** A head's aim: its yaw about the vertical, the way +Z faces, and its gun's pitch up, in radians. */
export interface HeadAim {
  yaw: number;
  pitch: number;
}

interface Held {
  shape: number;
  at: Float32Array;
  levels: Uint8Array;
}

const NONE = new Float32Array(0);
const NO_LEVELS = new Uint8Array(0);
const NO_AIMS: ReadonlyMap<number, HeadAim> = new Map();

/** The pivot of a mount of `facet` whose piece stands at (x, y, z) turned `yaw`, into `out`. */
export function pivotOf(facet: MountFacet, x: number, y: number, z: number, yaw: number, out: number[] | Float64Array): void {
  const c = Math.cos(yaw), s = Math.sin(yaw), p = facet.pivot;
  out[0] = x + p[0] * c + p[2] * s;
  out[1] = y + p[1];
  out[2] = z - p[0] * s + p[2] * c;
}

export class MountPass implements Pass {
  /** The heads aimed away from rest, by structure ref. The mounts' code gives its own. */
  aims: ReadonlyMap<number, HeadAim> = NO_AIMS;
  /** The reach shown: its middle and radius, a radius of 0 for none. */
  readonly range = { x: 0, y: 0, z: 0, r: 0 };
  /** Heads and draws of the last frame, for the tests. */
  heads = 0;
  draws = 0;
  /** Per content kind, its mount facet or null, and the slot of its head's mesh in `meshes`, or -1. */
  readonly facets: (MountFacet | null)[];
  private readonly slotOf: Int16Array;
  private readonly meshes: number[] = [];
  /** Per head mesh, the first kind that names it: the facet its gun's trunnion is read from. */
  private readonly kindOf: number[] = [];
  private readonly sphere: number;
  private readonly any: boolean;
  private readonly lists = new WeakMap<ChunkTable, Held>();
  private readonly seen = new Float32Array(HEADS_MOST * SEEN);
  private readonly order = new Uint16Array(HEADS_MOST);
  private readonly counts: Int32Array;
  private readonly starts: Int32Array;
  private readonly pivot = [0, 0, 0];

  readonly reg: Registry;

  constructor(reg: Registry, assets: Assets) {
    const table = assets.table;
    this.reg = reg;
    this.facets = reg.defs.map((d) => (d?.type === "structure" ? ((d as StructureDef).mount ?? null) : null));
    this.slotOf = Int16Array.from(this.facets, (m) => {
      const mesh = m ? table.find(m.head) : -1;
      if (mesh < 0) return -1;
      const at = this.meshes.indexOf(mesh);
      return at >= 0 ? at : this.meshes.push(mesh) - 1;
    });
    for (let k = this.facets.length - 1; k >= 0; k--) if (this.slotOf[k]! >= 0) this.kindOf[this.slotOf[k]!] = k;
    this.counts = new Int32Array(Math.max(1, this.meshes.length) * LEVELS);
    this.starts = new Int32Array(this.counts.length);
    this.sphere = table.find(MOUNT_RANGE_MESH);
    this.any = this.meshes.length > 0;
  }

  /** The mounts of one chunk: HELD floats each, kept while its shapes are as they were. */
  private listOf(t: ChunkTable): Held {
    const held = this.lists.get(t);
    if (held && held.shape === t.shape) return held;
    const at: number[] = [], p = this.pivot;
    for (let s = 0; s < t.high; s++) {
      const kind = t.kind[s]!, facet = this.facets[kind];
      if (kind === 0 || !facet || this.slotOf[kind]! < 0) continue;
      const yaw = (t.yaw[s]! / 65536) * Math.PI * 2;
      pivotOf(facet, t.x[s]!, t.y[s]!, t.z[s]!, yaw, p);
      at.push(p[0]!, p[1]!, p[2]!, yaw, kind, s);
    }
    const made: Held = { shape: t.shape, at: at.length ? Float32Array.from(at) : NONE, levels: at.length ? new Uint8Array(at.length / HELD) : NO_LEVELS };
    this.lists.set(t, made);
    return made;
  }

  draw(f: Frame): void {
    this.heads = this.draws = 0;
    if (!this.any) return;
    const cam = f.cam, structs = f.world.structs, dims = f.world.dims, table = f.assets.table;
    const reach = Math.min(f.view, HEAD_REACH);
    const c0 = Math.max(0, Math.floor((cam.x - reach) / CHUNK_SIZE)), c1 = Math.min(dims.chunksX - 1, Math.floor((cam.x + reach) / CHUNK_SIZE));
    const r0 = Math.max(0, Math.floor((cam.z - reach) / CHUNK_SIZE)), r1 = Math.min(dims.chunksZ - 1, Math.floor((cam.z + reach) / CHUNK_SIZE));
    const rigid = !f.tier.lit, seen = this.seen, counts = this.counts, aims = this.aims;
    counts.fill(0);
    let n = 0;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const t = structs.chunks[r * dims.chunksX + c];
      if (!t || t.live === 0) continue;
      const held = this.listOf(t), at = held.at;
      for (let i = 0; i < at.length && n < HEADS_MOST; i += HELD) {
        const x = at[i]! - cam.x, y = at[i + 1]! - cam.y, z = at[i + 2]! - cam.z;
        const far = Math.sqrt(x * x + y * y + z * z);
        const kind = at[i + 4]!, mesh = this.meshes[this.slotOf[kind]!]!, rad = table.radius[mesh]!;
        if (far - rad > reach || !cam.boxVisible(x - rad, y - rad, z - rad, x + rad, y + rad, z + rad)) continue;
        const errors = table.error[mesh]!, row = i / HELD;
        const level = rigid ? errors.length - 1 : f.assets.choose(errors, far, held.levels[row]!);
        held.levels[row] = level;
        const aim = aims.get((r * dims.chunksX + c) * 65536 + at[i + 5]!);
        const o = n * SEEN, bucket = this.slotOf[kind]! * LEVELS + Math.min(level, LEVELS - 1);
        seen[o] = bucket;
        seen[o + 1] = x;
        seen[o + 2] = y;
        seen[o + 3] = z;
        seen[o + 4] = aim ? aim.yaw : at[i + 3]!;
        seen[o + 5] = aim ? aim.pitch : 0;
        seen[o + 6] = far;
        seen[o + 7] = level;
        counts[bucket]!++;
        n++;
      }
    }
    if (n > 0) this.batch(f, n, rigid);
    this.reach(f);
  }

  /** The heads in view, a draw for each mesh and level, nearest first within it. */
  private batch(f: Frame, n: number, rigid: boolean): void {
    const p = f.packet, cam = f.cam, seen = this.seen, order = this.order, counts = this.counts, starts = this.starts, table = f.assets.table;
    let sum = 0;
    for (let b = 0; b < counts.length; b++) {
      starts[b] = sum;
      sum += counts[b]!;
    }
    for (let k = 0; k < n; k++) order[starts[seen[k * SEEN]!]!++] = k;
    const bones = Math.min(p.tier.bones, MAX_BONES), draws = Math.min(f.put.limit, p.tier.budget.draws), room = p.transientIds.length;
    const each = rigid ? 0 : 2;
    let from = 0;
    for (let b = 0; b < counts.length; b++) {
      const count = counts[b]!;
      if (count === 0) continue;
      const list = from;
      from += count;
      if (p.drawCount + f.put.doubled >= draws) {
        p.dropped++;
        continue;
      }
      const mesh = this.meshes[Math.floor(b / LEVELS)]!, rad = table.radius[mesh]!, kind = this.kindOf[Math.floor(b / LEVELS)]!;
      const facet = this.facets[kind]!, up = facet.muzzle[1] - facet.pivot[1];
      const first = p.transientCount;
      let made = 0, x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, near = Infinity, level = 0, casts = 0;
      for (let q = list; q < list + count; q++) {
        if (first + made >= room || p.boneCount + each > bones) {
          p.dropped++;
          break;
        }
        const o = order[q]! * SEEN, x = seen[o + 1]!, y = seen[o + 2]!, z = seen[o + 3]!, yaw = seen[o + 4]!, pitch = seen[o + 5]!;
        level = seen[o + 7]!;
        if (rigid) f.transient.set(first + made, x, y, z, Math.round((yaw / (Math.PI * 2)) * 65536) & 65535, 0);
        else {
          const bone = p.boneCount;
          p.boneCount += 2;
          this.pose(p.bones, bone, x, y, z, yaw, pitch, up);
          f.transient.setSkinned(first + made, bone, 0);
        }
        p.transientIds[first + made] = 0;
        made++;
        if (seen[o + 6]! < near) near = seen[o + 6]!;
        x0 = Math.min(x0, x - rad);
        y0 = Math.min(y0, y - rad);
        z0 = Math.min(z0, z - rad);
        x1 = Math.max(x1, x + rad);
        y1 = Math.max(y1, y + rad);
        z1 = Math.max(z1, z + rad);
        if (f.casting.on) casts |= f.casting.castBox(x - rad, y - rad, z - rad, x + rad, y + rad, z + rad) & f.casting.cascades.fits(rad);
      }
      if (made === 0) continue;
      p.transientCount = first + made;
      f.assets.wantTextured(mesh, level, near);
      const flags = rigid ? DRAW_PLAIN : DRAW_PLAIN | DRAW_SKINNED, d = p.drawCount;
      f.put.draw(mesh, level, TRANSIENT_BUFFER, first, made, 0, 0, 0, flags, cam.passes(x0, y0, z0, x1, y1, z1));
      f.put.boxRows(d, p.drawCount, x0, y0, z0, x1, y1, z1);
      if (casts !== 0) f.casting.castBody(mesh, level, first, made, flags, casts, 0);
      this.draws += p.drawCount - d;
      this.heads += made;
    }
  }

  /** The ring's bone at `bone` and the gun's after it: turned by `yaw`, the gun pitched about its trunnion `up` over the pivot. */
  private pose(m: Float32Array, bone: number, x: number, y: number, z: number, yaw: number, pitch: number, up: number): void {
    const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    let b = bone * BONE_FLOATS;
    m[b] = c; m[b + 1] = 0; m[b + 2] = s; m[b + 3] = x;
    m[b + 4] = 0; m[b + 5] = 1; m[b + 6] = 0; m[b + 7] = y;
    m[b + 8] = -s; m[b + 9] = 0; m[b + 10] = c; m[b + 11] = z;
    b += BONE_FLOATS;
    m[b] = c; m[b + 1] = -s * sp; m[b + 2] = s * cp; m[b + 3] = x + up * s * sp;
    m[b + 4] = 0; m[b + 5] = cp; m[b + 6] = sp; m[b + 7] = y + up - up * cp;
    m[b + 8] = -s; m[b + 9] = -c * sp; m[b + 10] = c * cp; m[b + 11] = z + up * c * sp;
  }

  /** The reach shown as lines of light on its sphere, one bone that sizes it: never a filled tint over the sky. */
  private reach(f: Frame): void {
    const g = this.range, p = f.packet, cam = f.cam;
    if (!(g.r > 0) || this.sphere < 0) return;
    if (p.transientCount >= p.transientIds.length || p.boneCount >= Math.min(p.tier.bones, MAX_BONES) || p.drawCount + f.put.doubled >= Math.min(f.put.limit, p.tier.budget.draws)) {
      p.dropped++;
      return;
    }
    const x = g.x - cam.x, y = g.y - cam.y, z = g.z - cam.z, r = g.r;
    if (!cam.boxVisible(x - r, y - r, z - r, x + r, y + r, z + r)) return;
    const bone = p.boneCount++, b = bone * BONE_FLOATS, m = p.bones;
    m.fill(0, b, b + BONE_FLOATS);
    m[b] = m[b + 5] = m[b + 10] = r;
    m[b + 3] = x;
    m[b + 7] = y;
    m[b + 11] = z;
    const first = p.transientCount++;
    f.transient.setSkinned(first, bone, 0);
    p.transientIds[first] = 0;
    f.assets.wantTextured(this.sphere, 0, 0);
    f.put.draw(this.sphere, 0, TRANSIENT_BUFFER, first, 1, 0, 0, 0, DRAW_BLEND | DRAW_EMISSIVE | DRAW_PLAIN | DRAW_SKINNED, cam.passes(x - r, y - r, z - r, x + r, y + r, z + r));
    this.draws++;
  }
}
