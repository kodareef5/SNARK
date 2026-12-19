import type { Registry } from "../../../shared/content/registry.ts";
import { SENSED_SURVIVOR, SENTRY_OFF } from "../../../shared/net/protocol.ts";
import type { Sensed } from "../../../shared/sim/sentry.ts";
import type { Camera } from "../render/camera.ts";
import { MAX_SENTRIES, type TimedScan } from "../session.ts";
import { IMAGE_ARROW, arrowSheet, placeArrow } from "../ui/arrow.ts";
import { K_IMAGE, K_PANEL, fitText, textWidth, type UiFrame } from "../ui/nodes.ts";
import { STYLES, S_LABEL, S_MARK_SELF, S_PANEL, addStyles } from "../ui/style.ts";
import { KEY_SENTRY, SENTRY_INK, SENTRY_KEYS } from "./marks.ts";
import type { HudLayout } from "./widget.ts";

const LIFE = 1500, EASE = 350, MATCH_METRES = 10;
const CAPTION = addStyles([{ ...STYLES[S_PANEL]!, align: 1 }]);
const LABEL_WIDTH = 132;

interface Dot {
  target: Sensed;
  x: number;
  y: number;
  z: number;
  rise: number;
  label: string;
  width: number;
  u: number;
  v: number;
  edge: boolean;
}

interface Alarm {
  sentry: number;
  radius: number;
  last: number;
  alpha: number;
  dots: Dot[];
}

function labelOf(reg: Registry, t: Sensed): string {
  if (t.name) return fitText(t.name, LABEL_WIDTH, CAPTION);
  if (t.kind === SENSED_SURVIVOR) return "";
  const def = reg.defs[t.species];
  if (!def) return "";
  const name = "label" in def && def.label ? def.label : def.id.slice(def.id.indexOf(":") + 1).replaceAll("_", " ");
  const level = " " + t.level;
  return fitText(name.charAt(0).toUpperCase() + name.slice(1), LABEL_WIDTH - textWidth(level, CAPTION), CAPTION) + level;
}

// A scan gives no target handles. Each old dot can match once.
function nearest(dots: Dot[], t: Sensed): Dot | undefined {
  let best = MATCH_METRES ** 2, index = -1;
  for (let i = 0; i < dots.length; i++) {
    const p = dots[i]!.target;
    if (p.kind !== t.kind) continue;
    const d = (t.x - p.x) ** 2 + (t.y - p.y) ** 2 + (t.z - p.z) ** 2;
    if (d < best) { best = d; index = i; }
  }
  if (index < 0) return;
  const dot = dots[index]!;
  dots[index] = dots[dots.length - 1]!;
  dots.pop();
  return dot;
}

function ease(ms: number): number {
  const t = Math.min(1, ms / EASE);
  return t * t * (3 - 2 * t);
}

/** The scene takes the scans once. Its rings and the HUD share their lifetime. */
export class Sentries {
  readonly active: Alarm[] = [];
  private queue?: TimedScan[];
  private now = 0;
  private readonly reg: Registry;

  constructor(reg: Registry) { this.reg = reg; }

  update(queue: TimedScan[] | undefined, now: number): void {
    const alarms = this.active;
    if (queue !== this.queue || now < this.now) alarms.length = 0;
    this.queue = queue;
    this.now = now;
    for (let i = alarms.length - 1; i >= 0; i--) if (now - alarms[i]!.last >= LIFE) alarms.splice(i, 1);
    if (queue?.length) {
      for (const scan of queue) {
        const last = Math.min(now, scan.received ?? now);
        if (now - last >= LIFE) continue;
        const i = alarms.findIndex(a => a.sentry === scan.sentry);
        const old = i < 0 ? undefined : alarms.splice(i, 1)[0];
        if (scan.mode === SENTRY_OFF || !scan.targets.length) continue;
        const k = old ? ease(Math.max(0, last - old.last)) : 1;
        const dots: Dot[] = [];
        for (const target of scan.targets) {
          const p = old && nearest(old.dots, target);
          const label = scan.tells ? labelOf(this.reg, target) : "";
          const rise = (scan.tells ? this.reg.bodyHeight[target.species] || 1.8 : 1.8) + .4;
          const x = p ? p.x + (p.target.x - p.x) * k : target.x;
          const y = p ? p.y + (p.target.y - p.y) * k : target.y;
          const z = p ? p.z + (p.target.z - p.z) * k : target.z;
          dots.push({ target, x, y, z, label, rise, width: textWidth(label, CAPTION) + 12, u: 0, v: 0, edge: false });
        }
        if (alarms.length === MAX_SENTRIES) alarms.shift();
        alarms.push({ sentry: scan.sentry, radius: scan.radius, last, alpha: 1, dots });
      }
      queue.length = 0;
    }
    for (const a of alarms) a.alpha = Math.min(1, (LIFE - (now - a.last)) / 500);
  }

  project(cam: Camera): void {
    const m = cam.viewProj;
    for (const a of this.active) {
      const k = ease(this.now - a.last);
      for (const d of a.dots) {
        const x = d.x + (d.target.x - d.x) * k - cam.x;
        const y = d.y + (d.target.y - d.y) * k + d.rise - cam.y;
        const z = d.z + (d.target.z - d.z) * k - cam.z;
        const depth = cam.depth(x, y, z);
        const right = m[0]! * x + m[4]! * y + m[8]! * z;
        // Behind the eye, point down without flipping left and right.
        const down = depth <= 0 ? Math.max(.01, -depth) : -(m[1]! * x + m[5]! * y + m[9]! * z);
        d.edge = Math.max(Math.abs(right), Math.abs(down)) > depth;
        const scale = d.edge ? Math.max(Math.abs(right), Math.abs(down)) : depth;
        d.u = right / scale;
        d.v = down / scale;
      }
    }
  }

  build(f: UiFrame, at: HudLayout): void {
    const { W, H, left, right, foot } = at;
    const first = f.count;
    let key = KEY_SENTRY;
    for (const a of this.active) for (const d of a.dots) {
      const pad = d.edge ? 15 : 0;
      const x = Math.max(left + pad, Math.min(right - pad, (1 + d.u) * W / 2));
      let y = Math.max(f.top + 6, Math.min(foot - (d.label ? 28 : 0), (1 + d.v) * H / 2));
      if (d.edge) {
        y = Math.max(f.top + 58, Math.min(foot - 102, y));
        if (at.options.minimap && x + 25 > at.mapX) y = Math.max(y, at.mapY + at.MAP + 28);
        const angle = Math.atan2(d.u * W, -d.v * H);
        f.images[IMAGE_ARROW] ??= arrowSheet();
        const arrow = f.add(key + 2, K_IMAGE, x + 12 * Math.sin(angle) - 14, y - 12 * Math.cos(angle) - 14, 28, 28, S_LABEL);
        placeArrow(arrow, angle * 180 / Math.PI);
        arrow.alpha = a.alpha;
      }
      const rim = f.add(key, K_PANEL, x - 6, y - 6, 12, 12, S_PANEL);
      const dot = f.add(key + 1, K_PANEL, x - 4, y - 4, 8, 8, S_MARK_SELF);
      dot.tint = SENTRY_INK;
      rim.round = dot.round = true;
      rim.alpha = dot.alpha = a.alpha;
      if (d.label) {
        const lx = Math.max(left, Math.min(right - d.width, x - d.width / 2));
        let ly = y + (d.edge && d.v > .5 ? 22 : 8);
        for (let i = first; i < f.count; i++) {
          const n = f.nodes[i]!;
          if (n.style === CAPTION && lx < n.x + n.w && lx + d.width > n.x && Math.abs(ly - n.y) < 20) ly = n.y + 20;
        }
        f.text(key + 3, lx, Math.min(foot - 18, ly), d.width, CAPTION, d.label).alpha = a.alpha;
      }
      key += SENTRY_KEYS;
    }
  }
}
