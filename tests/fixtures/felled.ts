// Cut trees on a stage (stage.ts): a tree's standing level drawn whole, as its stump or as its top, its draws carrying
// the cut as Draws.draw, the near store and Scene.showFelled write it. Its materials get plain pictures unless told others.

import { COLUMN_FLOATS, FELL, FELL_CORES, FELL_EATEN, FELL_FLOATS, FELL_STUMPS, PALM, fellCode, fellColumn } from "../../client/core/render/fell-cut.ts";
import { fellEaten } from "../../client/core/render/fell-face.ts";
import { BONE_FLOATS, DRAW_BLEND, DRAW_CUTOUT, DRAW_ONE_BONE, DRAW_RANGED, DRAW_SIZED, DRAW_TEXTURED, DRAW_TWO_SIDED } from "../../client/core/render/packet.ts";
import type { Registry } from "../../shared/content/registry.ts";
import type { Pack } from "../../shared/pack/pack.ts";
import { SIZE_UNITS, cutHeight, cutSlopeX, cutSlopeZ, nodeForms } from "../../shared/world/nodes.ts";
import { PICK_SKY } from "../../tools/snap/raster.ts";
import { Stage } from "./stage.ts";

/** Draws the tree whole. */
export const WHOLE = 0;

export interface Standing {
  x: number;
  y: number;
  z: number;
  /** Radians. */
  yaw?: number;
}

export interface CutLook {
  /** The cut's light, 0 to 1. */
  heat?: number;
  /** As the flat program draws it: a ranged flat draw a section. */
  flat?: boolean;
  /** For a piece on a bone: how it has moved from where it stood, three rows of four in the world. */
  pose?: ArrayLike<number>;
  /** The height it is one clean trunk to, in place of its variant's own: a palm's to its crown, as it will be measured. */
  stem?: number;
  /** For a top being eaten: the metres its plane is over the cut's, up the tree. */
  rise?: number;
}

const WOOD = /bark$|palm_parts$/;
const STILL = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

export class FelledStage extends Stage {
  private readonly columns = new Map<string, Float32Array>();
  private readonly reg: Registry;

  constructor(pack: Pack, reg: Registry, width = 160, height = 90) {
    super(pack, width, height);
    this.reg = reg;
  }

  /** A mesh's column, from the first of its forms a blade may cut (fell-cut.ts fellColumn), to its own stem or to `stem` metres. */
  column(id: string, stem = 0): Float32Array {
    let column = this.columns.get(`${id} ${stem}`);
    if (column) return column;
    const forms = nodeForms(this.reg);
    column = new Float32Array(COLUMN_FLOATS);
    for (let f = 1; f < forms.count; f++) {
      if (forms.mesh[f] !== id || forms.cutSteps[f] === 0) continue;
      const scale = forms.size[f]! / SIZE_UNITS;
      fellColumn(forms.parts.box, forms.parts.start[f]! * 6, forms.parts.start[f + 1]! * 6, scale, stem > 0 ? stem * scale : forms.stem[f]!, column, 0, FELL_CORES[id]);
      break;
    }
    if (column[4] === 0) throw new Error(`${id} is no tree a blade may cut`);
    this.columns.set(`${id} ${stem}`, column);
    return column;
  }

  /** Where pixel (px, py) of the picture last drawn is in the world, into `out`. False for the sky. */
  place(px: number, py: number, out: number[]): boolean {
    const r = this.raster, at = py * r.width + px, cam = this.cam, m = cam.viewProj;
    if (r.pickKind[at] === PICK_SKY) return false;
    cam.ray((px + 0.5) / r.width, (py + 0.5) / r.height, out);
    // The depth kept is k + m[14] / w for a point w metres along the view.
    const w = m[14]! / (r.depth[at]! - (m[2]! * m[3]! + m[6]! * m[7]! + m[10]! * m[11]!)), t = w / (out[0]! * m[3]! + out[1]! * m[7]! + out[2]! * m[11]!);
    out[0] = cam.x + out[0]! * t;
    out[1] = cam.y + out[1]! * t;
    out[2] = cam.z + out[2]! * t;
    return true;
  }

  /** Metres a point of the world is over the plane of a tree standing at `at`, cut on `word`. */
  over(at: Standing, word: number, p: readonly number[]): number {
    const sx = cutSlopeX(word), sz = cutSlopeZ(word);
    return (p[1]! - at.y - cutHeight(word) - sx * (p[0]! - at.x) - sz * (p[2]! - at.z)) / Math.hypot(1, sx, sz);
  }

  /** Metres a point of the world is inside the column of tree `id` standing at `at`. */
  within(id: string, at: Standing, p: readonly number[], stem = 0): number {
    const c = Math.cos(at.yaw ?? 0), s = Math.sin(at.yaw ?? 0), dx = p[0]! - at.x, y = p[1]! - at.y, dz = p[2]! - at.z;
    const x = c * dx - s * dz, z = s * dx + c * dz, column = this.column(id, stem);
    return Math.max(column[4]!, column[5]! + column[6]! * y) - Math.hypot(x - column[0]! - column[2]! * y, z - column[1]! - column[3]! * y);
  }

  /** Sends a plain picture for each of the trees' textures: opaque, so a leaf's card is drawn whole. Once, in a frame begun. */
  plain(): void {
    this.pack.header.textures?.forEach((t, slot) => {
      if (!t.id.startsWith("core:trees/")) return;
      const leaf = /leaves|frond/.test(t.id);
      this.texture(slot, t.role, [Uint8Array.from(t.role === "base" ? (leaf ? [70, 120, 60, 255] : [120, 95, 70, 255]) : t.role === "normal" ? [128, 128, 255, 255] : [255, 230, 0, 255])]);
    });
  }

  /**
   * Queues level `level` of tree `id` where it stands, at its modelled size: whole, or cut on `word` and drawn as
   * `side` (fell-cut.ts FELL_STUMPS and the rest). Stumps are an instance that holds the word; any other side is on a bone.
   */
  tree(id: string, level: number, at: Standing, word = 0, side = WHOLE, look: CutLook = {}): void {
    const p = this.packet, from = p.drawCount, yaw = at.yaw ?? 0, materials = this.pack.header.materials ?? [];
    if (side === WHOLE || side === FELL_STUMPS) {
      this.add(id, level, { ...at, yaw, flags: DRAW_SIZED, regions: [0, word & 255, (word >> 8) & 255, (word >> 16) & 255, 0, SIZE_UNITS] });
    } else {
      // The standing tree's turn, then the pose, as Scene.showFelled has it.
      const pose = look.pose ?? STILL, c = Math.cos(yaw), s = Math.sin(yaw), bone = p.boneCount, b = bone * BONE_FLOATS;
      for (let r = 0; r < 12; r += 4) {
        p.bones[b + r] = pose[r]! * c - pose[r + 2]! * s;
        p.bones[b + r + 1] = pose[r + 1]!;
        p.bones[b + r + 2] = pose[r]! * s + pose[r + 2]! * c;
        p.bones[b + r + 3] = pose[r]! * at.x + pose[r + 1]! * at.y + pose[r + 2]! * at.z + pose[r + 3]! - [this.cam.x, this.cam.y, this.cam.z][r / 4]!;
      }
      p.bones.set(STILL, b + BONE_FLOATS);
      p.boneCount += 2;
      this.add(id, level, { x: 0, y: 0, z: 0, bone, standIn: bone + 1, flags: DRAW_ONE_BONE });
    }
    if (side === WHOLE) return;
    const column = this.column(id, look.stem), c = Math.cos(yaw), s = Math.sin(yaw), sx = cutSlopeX(word), sz = cutSlopeZ(word);
    const palm = (this.pack.header.meshes[this.pack.meshIndex.get(id)!]!.lods[level]!.sections ?? []).some((m, k) => k % 3 === 0 && materials[m]!.id.endsWith("palm_parts"));
    for (let d = from; d < p.drawCount; d++) {
      const textured = (p.drawFlags[d]! & DRAW_TEXTURED) !== 0, wood = !textured || WOOD.test(materials[p.drawMaterial[d]!]!.id), o = d * FELL_FLOATS;
      // Drawn flat, a section is a run of the level's indices in palette colours.
      if (look.flat && textured) p.drawFlags[d] = (p.drawFlags[d]! & ~(DRAW_TEXTURED | DRAW_TWO_SIDED | DRAW_CUTOUT | DRAW_BLEND)) | DRAW_RANGED;
      p.drawFlags[d]! |= (wood ? DRAW_TWO_SIDED : 0) | (textured && !look.flat ? DRAW_CUTOUT : 0);
      if (side !== FELL_STUMPS) {
        p.drawFell[o + FELL.plane] = sx * c - sz * s;
        p.drawFell[o + FELL.plane + 1] = sx * s + sz * c;
        p.drawFell[o + FELL.plane + 2] = cutHeight(word) + (look.rise ?? 0);
      }
      p.drawFell[o + FELL.heat] = side === FELL_EATEN ? fellEaten(look.heat ?? 0, look.rise ?? 0) : (look.heat ?? 0);
      p.drawFell.set(column.subarray(0, 7), o + FELL.line);
      p.drawFell[o + FELL.code] = fellCode(side, column[7]! + (palm ? PALM : 0)) * (wood ? -1 : 1);
    }
  }
}
