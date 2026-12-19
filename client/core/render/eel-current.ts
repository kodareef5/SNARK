import { CUE_DEAD, CUE_HELD, CUE_OUT } from "../../../shared/anim/pose.ts";
import { boneToModel } from "../../../shared/anim/skeleton.ts";
import type { Stroke } from "../wyvern-fx.ts";
import type { Characters } from "./characters.ts";
import type { Frame } from "./pass.ts";

type Point = [number, number, number];

function noise(key: number): number {
  const a = Math.imul(key ^ (key >>> 16), 0x45d9f3b);
  return ((a ^ (a >>> 16)) >>> 0) / 4294967296;
}

// Each swimmer gathers a pulse along the flank, then briefly throws sparks back down the other side.
export class EelCurrent {
  private readonly place = new Float64Array(5);
  private readonly at = new Float64Array(3);
  private readonly points: Point[] = Array.from({ length: 7 }, () => [0, 0, 0]);
  private readonly nodes = ["head", "spine_1", "spine_4", "spine_7", "spine_10", "spine_13", "spine_16"];
  private readonly bones = new Int8Array(7);
  private names?: readonly string[];

  prepare(f: Frame, chars: Characters, kind: number, palette: Uint8Array, draw: Stroke, room: number): void {
    const r = f.remote;
    if (!r || room < 6 || kind < 0) return;
    const { cam, now } = f;
    const rig = chars.creature(kind)?.rig;
    if (!rig) return;
    if (this.names !== rig.names) {
      this.names = rig.names;
      for (let j = 0; j < this.nodes.length; j++) this.bones[j] = rig.names.indexOf(this.nodes[j]!);
    }
    if (this.bones.includes(-1)) return;
    const above = cam.y >= f.world.hf.waterAt(cam.x, cam.z);
    for (let i = 0; i < r.count && room >= 6; i++) {
      if (r.kind[i] !== kind || (r.cue[i]! & (CUE_DEAD | CUE_OUT | CUE_HELD))) continue;
      const dx = cam.x-r.x[i]!, dy = cam.y-r.y[i]!, dz = cam.z-r.z[i]!;
      const d2 = dx*dx + dy*dy + dz*dz;
      if (d2 >= 24*24) continue;
      const id = r.id[i]!, p = this.place;
      const solved = chars.drawnPlace(id, kind, p);
      if (!solved) continue;
      const depth = above ? f.world.hf.waterAt(p[0]!, p[2]!) - p[1]! : 0;
      const visibility = Math.min(1, (3-depth)*.6, (576-d2)/300);
      if (visibility <= 0) continue;
      const seed = Math.imul(id+1, 2654435761) ^ r.gen[i]!;
      const t = now * .001 + 13 * noise(seed), cycle = Math.floor(t / 2.8);
      const key = seed ^ Math.imul(cycle, 1597334677);
      const age = (t - cycle*2.8 - 1.35*noise(key)) / (.88 + .42*noise(key ^ 0x95d31));
      const charging = age >= 0 && age < 1;
      const side = noise(seed ^ 0x624ac) > .5 ? 1 : -1;
      const angle = charging ? Math.PI * age : 0;
      const swell = Math.sin(angle);
      const inv = 1 / Math.max(.01, Math.sqrt(d2));
      const viewX = dx * inv, viewY = dy * inv, viewZ = dz * inv;
      const scale = p[4]!, co = Math.cos(p[3]!) * scale, si = Math.sin(p[3]!) * scale;
      const dye = r.colors[i*6 + 5]! * 4;
      const hot = dye ? palette[dye]! << 16 | palette[dye+1]! << 8 | palette[dye+2]! : 0x63efff;
      const rim = 0x346cff, phase = t % 32;
      for (let j = 0; j < this.points.length; j++) {
        const tip = this.points[j]!, a = this.at;
        const radius = .165 - .108 * (j/6)**2;
        const curl = 2*angle + .58*Math.sin(j*1.6 + t*3);
        boneToModel(solved, this.bones[j]!, side*radius*Math.cos(curl), radius*(.37+Math.sin(curl)), 0, a);
        // Lift the glow onto the near skin even as the wave crosses the far flank.
        const lift = scale * radius * 1.35;
        tip[0] = p[0]! + co*a[0]! + si*a[2]! + lift*viewX;
        tip[1] = p[1]! + scale*a[1]! + lift*viewY;
        tip[2] = p[2]! + co*a[2]! - si*a[0]! + lift*viewZ;
        if (!j) continue;
        const last = this.points[j-1]!;
        const wave = (j-.5)/6 - Math.abs(1 - 1.65*age);
        const power = swell * Math.max(0, 1 - 2.65*Math.abs(wave));
        const resting = .20 + .10*Math.cos(4.6*t + j);
        draw(last, tip, scale*(.34 + .21*power), 13, phase, hot, rim, visibility*Math.min(1, resting + 1.15*power));
        room--;
        if (power > .08 && room > 6-j && d2 < 18*18) {
          const start = j > 1 && power > .38 ? this.points[j-2]! : last;
          draw(start, tip, scale*.41, 14, phase+j, hot, rim, visibility*Math.min(1, 1.45*Math.sqrt(power)));
          room--;
        }
      }
    }
  }
}
