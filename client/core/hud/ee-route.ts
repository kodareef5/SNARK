import { mapU, mapV } from "../../../shared/world/coords.ts";
import { K_PANEL } from "../ui/nodes.ts";
import { S_MARK_SELF } from "../ui/style.ts";
import type { LED } from "../led-load.ts";
import { eeNews } from "./ee-late.ts";
import { passed } from "../render/ee-lane.ts";

// Draw dots independently of the replicated marker limit. Clip work even across a whole continent.
export const routeDots: NonNullable<typeof LED.dots> = (f, s, view, x, y, size, key) => {
  const g = eeNews(s.ee).pilot?.guide, hf = s.world?.hf;
  if (!g || !s.mapLocation || g.view === "off" || !hf) return;
  const px = (x: number) => (mapU(hf, x) - view.u0) * size / view.du;
  const py = (z: number) => (mapV(hf, z) - view.v0) * size / view.dv;
  const dot = (u: number, v: number, radius: number, tint: number, alpha: number) => {
    if (u < radius || v < radius || u > size - radius || v > size - radius) return;
    const n = f.add(key++, K_PANEL, x + u - radius, y + v - radius, radius * 2, radius * 2, S_MARK_SELF);
    n.tint = tint;
    n.alpha = alpha;
  };
  // Only on the full map. Region centres indicate visits, never a precise resource position.
  if (size > 240) {
    for (const cell of g.atlas ?? []) {
      dot(px(cell.x * 512 + 256), py(cell.z * 512 + 256), cell.productive ? 2.7 : 1.7,
        cell.productive ? 0x8ce68b : 0xbddbe2, cell.productive ? .85 : .48);
    }
    for (const camp of g.camps ?? []) {
      const u = px(camp.x), v = py(camp.z);
      dot(u, v, 5.2, 0x152633, .9);
      dot(u, v, 3.2, camp.linked ? 0x6ae7ff : 0xffcc65, 1);
    }
  }
  if (g.site) for (let i = 0; i < 12; i++) {
    const t = i * Math.PI / 6;
    dot(px(g.site.x) + Math.cos(t) * 9, py(g.site.z) + Math.sin(t) * 9, 1.4, 0xffc569, .9);
  }
  const r = g.route;
  if (!r) return;
  let a = px(s.own.x), b = py(s.own.z), skip = 4, left = 48, i = 0;
  // The server's way is a second or two old: its points behind the body are left out.
  while (i < r.path.length && passed(s.own, r.path[i]!, r.path[i + 1])) i++;
  for (; i <= r.path.length; i++) {
    const p = r.path[i] ?? r.destination, u = px(p.x), v = py(p.z), len = Math.hypot(u - a, v - b);
    if (len < .01) continue;
    for (; skip < len && left; skip += 7, left--)
      dot(a + (u - a) * skip / len, b + (v - b) * skip / len, 1.65, 0x57f2fa, i === r.path.length && r.uncertain ? .36 : .95);
    skip -= len;
    a = u; b = v;
    if (!left) break;
  }
  const u = px(r.destination.x), v = py(r.destination.z);
  dot(u, v, 6 + 2 * Math.sin(s.tickClock * .16), 0x56ffff, .4);
  dot(u, v, 3, 0xf6ffff, 1);
};
