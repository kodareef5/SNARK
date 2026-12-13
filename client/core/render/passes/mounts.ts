// The powered head and its optics share a pose. A parked head draws in its piece's rest frame.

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
/** Floats a head in view takes in the frame's list: bucket, x, y, z from the eye, yaw, pitch, distance, level, lift and forward travel. */
const SEEN = 10;
const PARK_MS = 450;
/** Floats a chunk's list holds a mount by: x, y, z of its pivot, its rest yaw, its kind, its slot. */
const HELD = 6;

/** A head's aim: its yaw about the vertical, the way +Z faces, and its gun's pitch up, in radians; its gun kicked back, in metres. */
export interface HeadAim {
  yaw: number;
  pitch: number;
  kick?: number;
}

interface Held {
  shape: number;
  at: Float32Array;
  levels: Uint8Array;
  deployment: Float32Array;
  lastSeen: Float64Array;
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
  /** Whether a chunk's pieces are drawn near this frame, where the scene says: a head waits for its base. */
  drawnNear: ((chunk: number) => boolean) | null = null;
  /** The reach shown: its middle and radius, a radius of 0 for none. */
  readonly range = { x: 0, y: 0, z: 0, r: 0 };
  /** Heads and draws of the last frame, for the tests. */
  heads = 0;
  draws = 0;
  /** Each content kind has a mount facet or null. */
  readonly facets: (MountFacet | null)[];
  private readonly slotOf: Int16Array;
  private readonly parkedSlot: Int16Array;
  private readonly headsBySlot: { mesh: number; light: number; up: number }[] = [];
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
    this.slotOf = new Int16Array(this.facets.length).fill(-1);
    this.parkedSlot = this.slotOf.slice();
    for (let kind = 0; kind < this.facets.length; kind++) {
      const facet = this.facets[kind];
      if (!facet) continue;
      const mesh = table.find(facet.head);
      if (mesh < 0) continue;
      const light = facet.light ? table.find(facet.light) : -1;
      const up = facet.muzzle[1] - facet.pivot[1];
      this.slotOf[kind] = this.headsBySlot.push({ mesh, light, up }) - 1;
      const parked = facet.parked ? table.find(facet.parked) : -1;
      this.parkedSlot[kind] = parked < 0 && light < 0 ? this.slotOf[kind]! :
        this.headsBySlot.push({ mesh: parked < 0 ? mesh : parked, light: -1, up }) - 1;
    }
    this.counts = new Int32Array(Math.max(1, this.headsBySlot.length) * LEVELS * 2);
    this.starts = new Int32Array(this.counts.length);
    this.sphere = table.find(MOUNT_RANGE_MESH);
    this.any = this.headsBySlot.length > 0;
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
    const count = at.length / HELD;
    const made: Held = { shape: t.shape, at: count ? Float32Array.from(at) : NONE, levels: count ? new Uint8Array(count) : NO_LEVELS,
      deployment: new Float32Array(count), lastSeen: new Float64Array(count).fill(-Infinity) };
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
      if (!t || t.live === 0 || (this.drawnNear && !this.drawnNear(r * dims.chunksX + c))) continue;
      const held = this.listOf(t), at = held.at;
      for (let i = 0; i < at.length && n < HEADS_MOST; i += HELD) {
        const x = at[i]! - cam.x, y = at[i + 1]! - cam.y, z = at[i + 2]! - cam.z;
        const far = Math.sqrt(x * x + y * y + z * z);
        const kind = at[i + 4]!, slot = at[i + 5]!;
        const online = t.mountOnline?.has(slot) === true;
        const head = online ? this.slotOf[kind]! : this.parkedSlot[kind]!;
        const mesh = this.headsBySlot[head]!.mesh, rad = table.radius[mesh]!;
        if (far - rad > reach || !cam.boxVisible(x - rad, y - rad, z - rad, x + rad, y + rad, z + rad)) continue;
        const errors = table.error[mesh]!, row = i / HELD;
        const level = rigid ? errors.length - 1 : f.assets.choose(errors, far, held.levels[row]!);
        held.levels[row] = level;
        const aim = aims.get((r * dims.chunksX + c) * 65536 + slot);
        const motion = this.facets[kind]!.parkMotion;
        const target = online ? 1 : 0, previous = held.deployment[row]!;
        const elapsed = Math.max(0, f.now - held.lastSeen[row]!);
        // A tracking head goes straight to its live aim so effects leave the drawn muzzle.
        const progress = rigid || !motion || (online && aim) ? target :
          previous + Math.sign(target - previous) * Math.min(Math.abs(target - previous), elapsed / PARK_MS);
        held.deployment[row] = progress;
        held.lastSeen[row] = f.now;
        const forward = progress * progress * (3 - 2 * progress);
        const rest = at[i + 3]!, useAim = online || forward > 0 || this.slotOf[kind] === this.parkedSlot[kind];
        let pitch = aim && useAim ? aim.pitch : 0, lift = 0, slide = 0;
        if (motion && progress !== target) {
          const travel = -motion.retract * (1 - forward);
          lift = travel * Math.sin(pitch);
          slide = travel * Math.cos(pitch);
          pitch += motion.pitch * (target - forward);
          if (!online) {
            // Undo the offset baked into the parked mesh before applying the moving pose.
            lift += motion.retract * Math.sin(pitch);
            slide += motion.retract * Math.cos(pitch);
          }
        }
        const kick = aim && useAim ? aim.kick ?? 0 : 0;
        lift -= kick * Math.sin(pitch);
        slide -= kick * Math.cos(pitch);
        const o = n * SEEN, bucket = (head * LEVELS + Math.min(level, LEVELS - 1)) * 2 + (rigid && pitch === 0 && kick === 0 ? 1 : 0);
        seen[o] = bucket;
        seen[o + 1] = x;
        seen[o + 2] = y;
        seen[o + 3] = z;
        seen[o + 4] = aim && useAim ? aim.yaw : rest;
        seen[o + 5] = pitch;
        seen[o + 6] = far;
        seen[o + 7] = level;
        seen[o + 8] = lift;
        seen[o + 9] = slide;
        counts[bucket]!++;
        n++;
      }
    }
    if (n > 0) this.batch(f, n);
    this.reach(f);
  }

  /** The heads in view, a draw for each mesh and level, nearest first within it. */
  private batch(f: Frame, n: number): void {
    const p = f.packet, cam = f.cam, seen = this.seen, order = this.order, counts = this.counts, starts = this.starts, table = f.assets.table;
    let sum = 0;
    for (let b = 0; b < counts.length; b++) {
      starts[b] = sum;
      sum += counts[b]!;
    }
    for (let k = 0; k < n; k++) order[starts[seen[k * SEEN]!]!++] = k;
    const bones = Math.min(p.tier.bones, MAX_BONES), draws = Math.min(f.put.limit, p.tier.budget.draws), room = p.transientIds.length;
    let from = 0;
    for (let b = 0; b < counts.length; b++) {
      const count = counts[b]!;
      if (count === 0) continue;
      const rigid = (b & 1) === 1, each = rigid ? 0 : 2;
      const list = from;
      from += count;
      if (p.drawCount + f.put.doubled >= draws) {
        p.dropped++;
        continue;
      }
      const { mesh, up, light } = this.headsBySlot[Math.floor(b / (2 * LEVELS))]!, rad = table.radius[mesh]!;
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
          this.pose(p.bones, bone, x, y, z, yaw, pitch, up, seen[o + 8]!, seen[o + 9]!);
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
      const passes = cam.passes(x0, y0, z0, x1, y1, z1);
      f.put.draw(mesh, level, TRANSIENT_BUFFER, first, made, 0, 0, 0, flags, passes);
      if (light >= 0) {
        const lightLevel = Math.min(level, table.error[light]!.length - 1);
        f.assets.wantTextured(light, lightLevel, near);
        // Only flat optics need the signal program. The prism carries its glow in the material.
        const glow = f.put.texturedAt(light, lightLevel, flags) ? 0 : DRAW_EMISSIVE;
        if (p.drawCount > d) f.put.draw(light, lightLevel, TRANSIENT_BUFFER, first, made, 0, 0, 0, flags | glow, passes);
      }
      f.put.boxRows(d, p.drawCount, x0, y0, z0, x1, y1, z1);
      if (casts !== 0) f.casting.castBody(mesh, level, first, made, flags, casts, 0);
      this.draws += p.drawCount - d;
      this.heads += made;
    }
  }

  /** The ring's bone at `bone` and the gun's after it: turned by `yaw`, the gun pitched about its trunnion `up` over the pivot. */
  private pose(m: Float32Array, bone: number, x: number, y: number, z: number, yaw: number, pitch: number, up: number, lift: number, slide: number): void {
    const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    let b = bone * BONE_FLOATS;
    m[b] = c; m[b + 1] = 0; m[b + 2] = s; m[b + 3] = x;
    m[b + 4] = 0; m[b + 5] = 1; m[b + 6] = 0; m[b + 7] = y;
    m[b + 8] = -s; m[b + 9] = 0; m[b + 10] = c; m[b + 11] = z;
    b += BONE_FLOATS;
    m[b] = c; m[b + 1] = -s * sp; m[b + 2] = s * cp; m[b + 3] = x + s * (up * sp + slide);
    m[b + 4] = 0; m[b + 5] = cp; m[b + 6] = sp; m[b + 7] = y + up - up * cp + lift;
    m[b + 8] = -s; m[b + 9] = -c * sp; m[b + 10] = c * cp; m[b + 11] = z + c * (up * sp + slide);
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
