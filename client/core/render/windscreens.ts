// Camera-relative glass in the clear openings of the live road fleet. The body mesh supplies the
// cowl, seals, wipers and pillars. A single two-sided sheet transmits the cabin already drawn.
import type { Heightfield } from "../../../shared/world/heightfield.ts";
import { BONE_FLOATS, DETAIL, DETAIL_FLOATS, DETAIL_GLASS, FRAME, type FramePacket } from "./packet.ts";
import { finishSeed } from "./street-finish.ts";
import { VehicleCards } from "./vehicle-cards.ts";

import { SHEETS } from "../../../content/vehicles/windscreens.ts";

export class Windscreens extends VehicleCards {
  constructor() {
    super(24);
  }

  add(p: FramePacket, first: number, model: string, id: number, damage: number, missing = 0, bones?: Int16Array, hf?: Heightfield): void {
    const sheets = SHEETS[model];
    if (!sheets || !p.lit) return;
    const root = first * BONE_FLOATS;
    const level = hf && p.frame[FRAME.eyeHeight]! >= 0 ? hf.waterTop(p.camX + p.bones[root + 3]!, p.camY + p.bones[root + 7]!, p.camZ + p.bones[root + 11]!) : -Infinity;
    const water = p.camY >= level ? level - p.camY : -Infinity;
    for (const sheet of sheets) {
      const panel = sheet.panel;
      if (panel < 0 ? damage >= 3 : missing & (1 << panel)) continue;
      const bone = panel < 0 ? 0 : bones?.[panel] ?? 0;
      const secondary = sheet !== sheets[0];
      if (bone >= 0 && (!secondary || p.tier.texture)) this.sheet(p, first + bone, sheet, id, panel < 0 ? damage : 0, secondary, water);
    }
  }

  private sheet(p: FramePacket, bone: number, sheet: (typeof SHEETS)[string][number], id: number, damage: number, secondary: boolean, water: number): void {
    const hz = p.tier.reflectionHz, b = bone * BONE_FLOATS, m = p.bones;
    const [x, y, z] = sheet.middle;
    const x0 = m[b]! * x + m[b + 1]! * y + m[b + 2]! * z + m[b + 3]!,
      y0 = m[b + 4]! * x + m[b + 5]! * y + m[b + 6]! * z + m[b + 7]!,
      z0 = m[b + 8]! * x + m[b + 9]! * y + m[b + 10]! * z + m[b + 11]!;
    const d2 = x0 * x0 + y0 * y0 + z0 * z0,
      reach = secondary ? 12 : hz >= 2 ? 32 : hz ? 18 : 12,
      cap = hz >= 2 ? 24 : hz ? 8 : 4;
    if (d2 >= reach * reach) return;
    const [ax, ay, az] = sheet.along, [wx, wy, wz] = sheet.across;
    const rise = m[b + 4]! * ax + m[b + 5]! * ay + m[b + 6]! * az;
    const tilt = Math.abs(m[b + 4]! * wx + m[b + 5]! * wy + m[b + 6]! * wz);
    if (y0 + Math.max(-rise + tilt, rise + sheet.taper * tilt) <= water) return;
    let o;
    const out = this.cards;
    if (this.count < cap) o = this.next();
    else {
      let far = d2;
      for (let n = 0; n < this.count; n++) {
        const at = n * DETAIL_FLOATS,
          other = out[at]! ** 2 + out[at + 1]! ** 2 + out[at + 2]! ** 2;
        if (other > far) {
          far = other;
          o = at;
        }
      }
      if (o === undefined) return;
    }
    out[o] = x0;
    out[o + 1] = y0;
    out[o + 2] = z0;
    for (let k = 0; k < 3; k++) {
      const row = b + 4 * k;
      out[o + DETAIL.along + k] = m[row]! * ax + m[row + 1]! * ay + m[row + 2]! * az;
      out[o + DETAIL.across + k] = m[row]! * wx + m[row + 1]! * wy + m[row + 2]! * wz;
    }
    out[o + DETAIL.floor] = sheet.taper;
    // Only a crossing pane carries the waterline in millimetres below the eye, plus one.
    const crossing = y0 + Math.min(-rise - tilt, rise - sheet.taper * tilt) < water;
    this.words[o + DETAIL.colourA] = crossing ? 1 + Math.round(-water * 1000) : 0;
    const fade = Math.min(1, (reach - Math.sqrt(d2)) / 6) * (1 - 0.22 * damage);
    this.words[o + DETAIL.misc] = (Math.round(255 * finishSeed(id)) << 24) | (Math.round(255 * fade) << 16) | (DETAIL_GLASS << 8);
  }
}

/** Straight alpha for one thin sheet. Its reflected fraction plus absorbed tint is the covered share. */
export function paneOptics(cosine: number, height: number, seed: number, gloss: number, out: Float64Array): void {
  const inside = cosine < 0,
    grazing = (1 - Math.min(1, Math.abs(cosine))) ** 3;
  const reflected = Math.min(0.86, (inside ? 0.014 + 0.09 * grazing : 0.07 + 0.74 * grazing) * (1 + gloss * 0.45));
  const band = Math.max(0, Math.min(1, (height - 0.55) / 0.4));
  const tint = (inside ? 0.035 : 0.095) + 0.026 * seed + 0.085 * band * band;
  out[0] = reflected + (1 - reflected) * tint;
  out[1] = reflected / out[0]!;
}
