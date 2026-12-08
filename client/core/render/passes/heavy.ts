// Things too heavy to carry (shared/sim/heavy.ts), each drawn whole from its entity: its grip's centre, its yaw, and
// its pitch, which the wire carries coarsely and the ground under its tip makes fine. Each is its item's world mesh at
// the level its distance chooses; without that mesh, the missing cube drawn the size of its length.

import type { HeavyFacet } from "../../../../shared/content/kinds/items.ts";
import type { Registry } from "../../../../shared/content/registry.ts";
import { AnimState, PITCH_STEPS } from "../../../../shared/anim/pose.ts";
import { PI } from "../../../../shared/math/scalar.ts";
import { groundPitch, heavyFrame } from "../../../../shared/sim/heavy.ts";
import type { Assets } from "../../assets/assets.ts";
import { BONE_FLOATS, DRAW_PLAIN, DRAW_SKINNED, MAX_BONES, TRANSIENT_BUFFER } from "../packet.ts";
import type { Frame, Pass } from "../pass.ts";

/** Radians a step of the pitch the wire carries. */
const STEP = PI / 2 / PITCH_STEPS;
/** Metres across and through the stand-in, as a blade lying flat is. */
const STAND_WIDE = 0.5;
const STAND_THICK = 0.24;

export class HeavyPass implements Pass {
  /** Per kind, its heavy item, or 0. */
  private readonly items: Uint16Array;
  private readonly facets: readonly (HeavyFacet | null)[];
  /** Per item, its world mesh, -1 for none, or -2 not yet looked for; and its colour. */
  private readonly meshes: Int32Array;
  private readonly colors: Uint8Array;
  private readonly stand: number;
  private readonly assets: Assets;
  private readonly reg: Registry;
  private readonly st = new AnimState();
  private readonly frame = new Float64Array(9);
  private readonly rows = new Float32Array(BONE_FLOATS);
  /** How many it drew in the last frame, for a test. */
  drawn = 0;

  constructor(reg: Registry, assets: Assets) {
    this.reg = reg;
    this.items = reg.heavyItem;
    this.facets = reg.heavy;
    this.assets = assets;
    this.meshes = new Int32Array(reg.defs.length).fill(-2);
    this.colors = new Uint8Array(reg.defs.length);
    this.stand = assets.table.find("core:missing");
  }

  /** Item `item`'s own world mesh, or -1. */
  meshOf(item: number): number {
    if (this.meshes[item] === -2) {
      const id = this.reg.ids[item]!;
      this.meshes[item] = this.assets.bind.own(id, "world");
      const d = this.reg.defs[item];
      this.colors[item] = d && "color" in d ? (d.color ?? 0) : 0;
    }
    return this.meshes[item]!;
  }

  draw(f: Frame): void {
    this.drawn = 0;
    const r = f.remote;
    if (!r) return;
    const p = f.packet, cam = f.cam, fr = this.frame, rows = this.rows;
    for (let i = 0; i < r.count; i++) {
      const item = this.items[r.kind[i]!]!;
      if (item === 0) continue;
      const facet = this.facets[item];
      if (!facet) continue;
      if (p.transientCount >= p.transientIds.length || p.drawCount + f.put.doubled >= f.put.limit || p.boneCount >= Math.min(p.tier.bones, MAX_BONES)) return;
      const { from, to, radius } = facet.capsule;
      r.pose(this.st, i);
      const yaw = r.yaw[i]!;
      const pitch = groundPitch(f.world.hf, r.x[i]!, r.y[i]!, r.z[i]!, yaw, this.st.pitch * STEP, to, radius, STEP);
      heavyFrame(yaw, pitch, fr);
      const x = r.x[i]! - cam.x, y = r.y[i]! - cam.y, z = r.z[i]! - cam.z;
      // About the middle of its length, far enough to hold both ends and the guard.
      const mid = (from + to) / 2, half = (to - from) / 2 + 1.2;
      const cx = x + fr[6]! * mid, cy = y + fr[7]! * mid, cz = z + fr[8]! * mid;
      if (!cam.boxVisible(cx - half, cy - half, cz - half, cx + half, cy + half, cz + half)) continue;
      const own = this.meshOf(item);
      const m = own >= 0 ? own : this.stand;
      if (m < 0) continue;
      // The bone's columns are its own axes in the world; the stand-in's are stretched to the size of its length.
      const sx = own >= 0 ? 1 : STAND_THICK, sy = own >= 0 ? 1 : STAND_WIDE, sz = own >= 0 ? 1 : to - from + 2 * radius;
      const ox = own >= 0 ? 0 : mid;
      rows[0] = fr[0]! * sx;
      rows[1] = fr[3]! * sy;
      rows[2] = fr[6]! * sz;
      rows[3] = x + fr[6]! * ox;
      rows[4] = fr[1]! * sx;
      rows[5] = fr[4]! * sy;
      rows[6] = fr[7]! * sz;
      rows[7] = y + fr[7]! * ox;
      rows[8] = fr[2]! * sx;
      rows[9] = fr[5]! * sy;
      rows[10] = fr[8]! * sz;
      rows[11] = z + fr[8]! * ox;
      const first = p.transientCount++;
      const distance = Math.max(1, Math.hypot(cx, cy, cz) - half);
      const level = f.assets.choose(f.assets.table.error[m]!, distance, -1);
      f.assets.wantTextured(m, level, distance);
      const bone = p.boneCount++;
      p.bones.set(rows, bone * BONE_FLOATS);
      f.transient.setSkinned(first, bone, this.colors[item]!);
      p.transientIds[first] = 0;
      f.put.draw(m, level, TRANSIENT_BUFFER, first, 1, 0, 0, 0, DRAW_PLAIN | DRAW_SKINNED, cam.passes(cx - half, cy - half, cz - half, cx + half, cy + half, cz + half));
      this.drawn++;
    }
  }
}
