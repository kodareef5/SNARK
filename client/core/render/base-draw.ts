// A base frame draws its visible cells in runs. Its opaque materials cast together.

import { YAW_UNITS } from "../../../shared/coords.ts";
import type { Assets } from "../assets/assets.ts";
import type { BaseGroup, BaseMade } from "./base-bake.ts";
import type { Camera } from "./camera.ts";
import type { Casting } from "./casting.ts";
import type { Draws } from "./draws.ts";
import type { Hiding } from "./hide.ts";
import { DRAW_RANGED, MAX_CASCADES, PASS_FAR, PASS_NEAR, texturedFlags, type FramePacket } from "./packet.ts";

/** Bridging a gap in a shadow run may cost this many indices, as for the city's meshes. */
const CAST_GAP = 3 * 4096;

interface Queued {
  boxes: Float32Array;
  passes: Uint8Array;
  groups: readonly BaseGroup[];
  runs: number[];
  slot: number;
  buffer: number;
  fallback: number;
  x: number;
  y: number;
  z: number;
}

const NO_GROUPS: readonly BaseGroup[] = [];

export class BaseDraws {
  private readonly queue: Queued[] = [];
  private queued = 0;
  private reserved = 0;
  private masks = new Uint8Array(0);
  private readonly runs: number[] = [];

  private readonly packet: FramePacket;
  private readonly put: Draws;
  private readonly casting: Casting;
  private readonly assets: Assets;

  constructor(packet: FramePacket, put: Draws, casting: Casting, assets: Assets) {
    this.packet = packet;
    this.put = put;
    this.casting = casting;
    this.assets = assets;
  }

  begin(): void {
    for (let i = 0; i < this.queued; i++) this.queue[i]!.groups = NO_GROUPS;
    this.queued = this.reserved = 0;
  }

  draw(m: BaseMade, slot: number, buffer: number, fallbackMesh: number, x: number, y: number, z: number, yaw: number, cam: Camera, all: boolean, view: number, show: Uint8Array): void {
    const cells = m.cellBox.length / 6;
    let q = this.queue[this.queued];
    if (!q) {
      q = { boxes: new Float32Array(cells * 6), passes: new Uint8Array(cells), groups: NO_GROUPS, runs: [], slot: 0, buffer: 0, fallback: 0, x: 0, y: 0, z: 0 };
      this.queue.push(q);
    } else if (cells > q.passes.length) {
      q.boxes = new Float32Array(cells * 6);
      q.passes = new Uint8Array(cells);
    }
    if (cells > this.masks.length) this.masks = new Uint8Array(cells);
    const ox = x - cam.x, oy = y - cam.y, oz = z - cam.z;
    const turn = yaw * (2 * Math.PI / YAW_UNITS), c = Math.cos(turn), s = Math.sin(turn);
    const ac = Math.abs(c), as = Math.abs(s), box = m.cellBox, out = q.boxes, visible = q.passes;
    let cast = 0, passes = 0;
    for (let i = 0, k = 0; i < cells; i++, k += 6) {
      visible[i] = this.masks[i] = 0;
      if (!show[i] || box[k]! > box[k + 3]!) {
        out[k] = Infinity;
        out[k + 3] = -Infinity;
        continue;
      }
      const cx = (box[k]! + box[k + 3]!) / 2, cz = (box[k + 2]! + box[k + 5]!) / 2;
      const hx = (box[k + 3]! - box[k]!) / 2, hz = (box[k + 5]! - box[k + 2]!) / 2;
      const mx = ox + c * cx + s * cz, mz = oz - s * cx + c * cz;
      const rx = ac * hx + as * hz, rz = as * hx + ac * hz;
      const x0 = out[k] = mx - rx, x1 = out[k + 3] = mx + rx;
      const y0 = out[k + 1] = oy + box[k + 1]!, y1 = out[k + 4] = oy + box[k + 4]!;
      const z0 = out[k + 2] = mz - rz, z1 = out[k + 5] = mz + rz;
      const dx = Math.max(x0, -x1, 0), dy = Math.max(y0, -y1, 0), dz = Math.max(z0, -z1, 0);
      if (dx * dx + dy * dy + dz * dz <= view * view && cam.boxVisible(x0, y0, z0, x1, y1, z1)) {
        visible[i] = cam.passes(x0, y0, z0, x1, y1, z1);
        passes |= visible[i]!;
      }
      if (this.casting.on) {
        this.masks[i] = this.casting.castBox(x0, y0, z0, x1, y1, z1);
        cast |= this.masks[i]!;
      }
    }

    const runs = q.runs;
    runs.length = 0;
    for (let g = 0; g < m.groups.length; g++) {
      const group = m.groups[g]!;
      if (group.inside && !all) continue;
      for (let bit = 1 << PASS_NEAR; bit <= (1 << PASS_FAR); bit <<= 1) {
        if (!(passes & bit)) continue;
        let start = -1, end = 0;
        for (let i = 0; i < cells; i++) {
          if (group.first[i] === group.first[i + 1]) continue;
          if (visible[i]! & bit) {
            if (start < 0) start = i;
            end = i + 1;
          } else if (start >= 0) {
            runs.push(g, start, end, bit);
            start = -1;
          }
        }
        if (start >= 0) runs.push(g, start, end, bit);
      }
    }
    const needed = runs.length / 4;
    if (needed > 0 && this.put.keep(needed)) {
      this.queued++;
      this.reserved += needed;
      q.groups = m.groups;
      q.slot = slot;
      q.buffer = buffer;
      q.fallback = fallbackMesh;
      q.x = ox;
      q.y = oy;
      q.z = oz;
    }
    if (cast !== 0) this.shadows(m, all, cast, slot, buffer, fallbackMesh, ox, oy, oz, show);
  }

  /** The finished depth picture can hide single cells inside a colour run. */
  finish(hiding: Hiding): void {
    let remaining = this.reserved;
    for (let j = 0; j < this.queued; j++) {
      const q = this.queue[j]!, box = q.boxes, visible = q.passes;
      const cells = q.groups[0]!.first.length - 1;
      if (hiding.on) for (let i = 0, k = 0; i < cells; i++, k += 6) {
        if (visible[i] && hiding.hidesOver(box[k]!, box[k + 1]!, box[k + 2]!, box[k + 3]!, box[k + 4]!, box[k + 5]!)) visible[i] = 0;
      }
      const runs = q.runs;
      for (let r = 0; r < runs.length; r += 4) {
        const group = q.groups[runs[r]!]!, from = runs[r + 1]!, to = runs[r + 2]!, bit = runs[r + 3]!;
        remaining--;
        if (!hiding.on) {
          this.drawRun(q, group, from, to, bit);
          continue;
        }
        let start = -1, end = 0;
        for (let i = from; i < to; i++) {
          if (!(visible[i]! & bit) || group.first[i] === group.first[i + 1]) continue;
          // A split needs a spare draw beyond the one kept for every run still to draw.
          if (start >= 0 && group.first[end] !== group.first[i] && this.packet.drawCount + this.put.doubled + remaining + 1 < this.put.limit) {
            this.drawRun(q, group, start, end, bit);
            start = -1;
          }
          if (start < 0) start = i;
          end = i + 1;
        }
        if (start >= 0) this.drawRun(q, group, start, end, bit);
      }
      q.groups = NO_GROUPS;
    }
    this.queued = this.reserved = 0;
  }

  private drawRun(q: Queued, group: BaseGroup, c0: number, c1: number, bit: number): void {
    const p = this.packet, put = this.put, d = p.drawCount;
    if (d + put.doubled >= put.limit) {
      p.dropped++;
      return;
    }
    const first = group.first[c0]!, count = group.first[c1]! - first, material = group.material;
    put.boxCells(d, d + 1, q.boxes, c0, c1, 0, 0, 0);
    if (material >= 0) this.assets.material(material, put.nearOf[d]!);
    p.drawMesh[d] = group.mesh < 0 ? q.fallback : group.mesh;
    p.drawLod[d] = 0;
    p.drawSlot[d] = q.slot;
    p.drawBuffer[d] = q.buffer;
    p.drawFirst[d] = 0;
    p.drawInstances[d] = 1;
    p.drawFlags[d] = DRAW_RANGED | (material < 0 ? 0 : texturedFlags(this.assets.table.materials[material]!.flags));
    p.drawMaterial[d] = Math.max(0, material);
    p.drawFirstIndex[d] = first;
    p.drawIndexCount[d] = count;
    p.drawOffset[d * 3] = q.x;
    p.drawOffset[d * 3 + 1] = q.y;
    p.drawOffset[d * 3 + 2] = q.z;
    put.passOf[d] = bit;
    p.drawCount++;
    p.triangles += count / 3;
  }

  private shadows(m: BaseMade, all: boolean, cast: number, slot: number, buffer: number, mesh: number, ox: number, oy: number, oz: number, show: Uint8Array): void {
    const runs = this.runs;
    runs.length = 0;
    for (let bit = 1; bit <= (1 << MAX_CASCADES); bit <<= 1) {
      if (!(cast & bit)) continue;
      let start = -1, end = 0, gap = 0;
      for (const group of m.shadow ?? m.groups) {
        if (group.inside && !all) continue;
        const first = group.first;
        for (let i = 0; i < first.length - 1; i++) {
          const from = first[i]!, to = first[i + 1]!;
          if (from === to) continue;
          if (!(this.masks[i]! & bit)) {
            gap += show[i] ? to - from : CAST_GAP + 1;
            continue;
          }
          if (start >= 0 && gap > CAST_GAP) {
            this.shadowRun(start, end, bit);
            start = -1;
          }
          if (start < 0) start = from;
          end = to;
          gap = 0;
        }
      }
      if (start >= 0) this.shadowRun(start, end, bit);
    }
    for (let i = 0; i < runs.length; i += 3) this.casting.caster(mesh, 0, slot, buffer, 0, 1, ox, oy, oz, DRAW_RANGED, 0, runs[i]!, runs[i + 1]! - runs[i]!, runs[i + 2]!);
  }

  /** One index run shared by several cascades takes one caster row. */
  private shadowRun(first: number, end: number, bit: number): void {
    const runs = this.runs;
    for (let i = 0; i < runs.length; i += 3) {
      if (runs[i] === first && runs[i + 1] === end) {
        runs[i + 2]! |= bit;
        return;
      }
    }
    runs.push(first, end, bit);
  }
}
