// Buffs, in a column above the bottom row.

import { TICK_RATE } from "../../../shared/coords.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import type { ClientSession } from "../session.ts";
import { K_PANEL, lineHeight } from "../ui/nodes.ts";
import { S_BUFF, S_CROSS, S_VIGNETTE } from "../ui/style.ts";
import { HOTBAR_CELL } from "./layout.ts";
import { band, type HudWidget } from "./widget.ts";

/** One mark per buff. */
export const KEY_BUFF = 180;
const KEY_DAZE = 17720;

export interface BuffsModel {
  venom?: number;
  daze?: number;
  shock?: number;
  /** tint is 0xRRGGBB. seconds is -1 for no end. */
  buffs: { label: string; tint: number; seconds: number }[];
}

export function fillBuffs(m: BuffsModel, session: ClientSession | null, reg: Registry, palette: Uint8Array, rivalry = false): void {
  m.buffs.length = 0;
  m.venom = m.daze = m.shock = 0;
  if (!session) return;
  if (session.driving >= 0 && session.own.creatureMode === 1 && reg.combat[session.own.kind]?.pack) {
    m.buffs.push({ label: "Pack leader · +50% damage · −25% taken", tint: 0xb34f25, seconds: -1 });
  }
  if (rivalry && session.driving >= 0) m.buffs.push({ label: "Rivalry · large predator nearby", tint: 0x824a34, seconds: -1 });
  for (const b of session.buffs) {
    const def = reg.defs[b.buff];
    if (def?.type !== "buff") continue;
    if (def.id === "core:dilo_venom") m.venom = Math.max(0, (b.until - session.serverTick) / TICK_RATE);
    if (def.id === "core:jelly_stun") m.shock = Math.max(0, (b.until - session.serverTick) / TICK_RATE);
    if (def.id === "core:wing_stun") m.daze = Math.max(0, (b.until - session.serverTick) / TICK_RATE);
    const c = def.color * 4;
    m.buffs.push({ label: def.label, tint: def.id === "core:jelly_stun" ? 0x54c5ff : (palette[c]! << 16) | (palette[c + 1]! << 8) | palette[c + 2]!, seconds: b.until === 0 ? -1 : Math.max(0, Math.ceil((b.until - session.serverTick) / TICK_RATE)) });
  }
}

export const BUFFS: HudWidget<BuffsModel> = {
  name: "buffs",
  bands: [band(KEY_BUFF, 16), band(KEY_DAZE, 13)],
  make: () => ({ buffs: [] }),
  fill(m, c) {
    const a = c.frame;
    if (a) fillBuffs(m, a.alive ? c.session : null, a.reg, a.palette, a.rivalry);
  },
  build(f, m, at) {
    const { touch, left, right, foot, panel, dashY, dashH } = at;
    if (m.venom) {
      const veil = f.add(KEY_DAZE + 12, K_PANEL, 0, 0, f.width, f.height, S_CROSS);
      veil.tint = 0x364e15;
      veil.alpha = .84 * Math.min(1, m.venom / 2.5);
    }
    if (m.shock) {
      const fade = Math.min(1, m.shock * 3) * (.84 + .16 * Math.sin(m.shock * 9));
      const halo = f.add(KEY_DAZE, K_PANEL, 0, 0, f.width, f.height, S_VIGNETTE);
      halo.tint = 0x167aff;
      halo.alpha = .62 * fade;
    } else if (m.daze) {
      const t = m.daze, fade = Math.min(1, t * 4);
      for (let j = 0; j < 4; j++) {
        const a = j * Math.PI / 2 - 3.8 * t, k = KEY_DAZE + 3 * j;
        const x = f.width / 2 + 72 * Math.cos(a), y = f.height / 2 - 66 + 18 * Math.sin(a);
        const r = 5 + 2 * Math.sin(3 * a);
        const glow = f.add(k, K_PANEL, x - 3, y - 3, 6, 6, S_CROSS);
        const row = f.add(k + 1, K_PANEL, x - r, y - 1, 2 * r, 2, S_CROSS);
        const col = f.add(k + 2, K_PANEL, x - 1, y - r, 2, 2 * r, S_CROSS);
        glow.tint = row.tint = col.tint = 0xffd362;
        glow.alpha = .35 * fade;
        row.alpha = col.alpha = fade;
      }
    }
    const barW = 150;
    const labelW = 62;
    // Buffs stay in a column above the bottom row. A buff with negative seconds shows no time.
    const buffW = barW + labelW;
    const buffH = lineHeight(S_BUFF) + 2;
    let by = foot - HOTBAR_CELL - 64 - buffH;
    const buffTop = panel ? Math.max(200, dashY + dashH + 4) : 200;
    for (let i = 0; i < m.buffs.length && i < 16 && by > buffTop; i++) {
      const b = m.buffs[i]!;
      const n = f.add(KEY_BUFF + i, K_PANEL, touch ? left : Math.max(left, right - buffW - 58), by, buffW, buffH, S_BUFF);
      n.tint = b.tint;
      n.text = b.seconds < 0 ? b.label : `${b.label}  ${b.seconds}s`;
      by -= buffH + 2;
    }
  },
};
