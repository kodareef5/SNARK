import type { Registry } from "../../../shared/content/registry.ts";
import type { TekStorageSummary } from "../../../shared/net/tek-storage.ts";
import type { StructureStore } from "../../../shared/world/structures.ts";
import { itemLabel } from "../ui/item-words.ts";
import type { Camera } from "./camera.ts";
import { glyphPixel } from "./matrix-font.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_MATRIX, MAX_DETAILS, type FramePacket } from "./packet.ts";

const WHITE = 0xffefefdf, CYAN = 0xffe7dc59, DIM = 0xffad9864;
const AMBER = 0xff56b4ff, INK = 0xff21180d, TRACK = 0xff473723;
export const READOUTS = 8;
const CARDS = 64;
const glyphs = new Uint8Array(128 * 5);
for (let code = 0; code < 128; code++) {
  for (let x = 0; x < 5; x++) for (let y = 0; y < 7; y++) {
    if (glyphPixel(code, x, y)) glyphs[5 * code + x]! |= 1 << y;
  }
}

interface Panel {
  ref: number;
  data: TekStorageSummary;
  lines: string[];
  changed: number;
  distance: number;
}

function grouped(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function panelLines(reg: Registry, row: TekStorageSummary, vault: boolean): string[] {
  const free = row.slots - row.used;
  if (vault) return [grouped(row.used) + " / " + grouped(row.slots), row.kinds + (row.kinds === 1 ? " TYPE" : " TYPES"), free ? grouped(free) + " FREE" : "FULL"];
  if (!row.item) return ["EMPTY", "READY"];
  return [itemLabel(reg, row.item).toUpperCase(), grouped(row.total)];
}

/** The instrument and its lettering occupy the same tilted plane as the glass in tek-storage/model.py. */
export class TekReadouts {
  private readonly vault: number;
  private readonly drum: number;
  private readonly panels = new Map<number, Panel>();
  private readonly visible: Panel[] = [];
  private source?: ReadonlyMap<number, TekStorageSummary>;
  private version = -1;
  private readonly f = new Float32Array(READOUTS * CARDS * DETAIL_FLOATS);
  private readonly w = new Uint32Array(this.f.buffer);
  private cx = 0;
  private cy = 0;
  private cz = 0;
  private sine = 0;
  private cosine = 0;
  private lean = 0;
  count = 0;

  private readonly reg: Registry;

  constructor(reg: Registry) {
    this.reg = reg;
    this.vault = reg.index.get("core:tek_vault") ?? -1;
    this.drum = reg.index.get("core:tek_dedicated_storage") ?? -1;
  }

  private refresh(source: ReadonlyMap<number, TekStorageSummary>, version: number, now: number): void {
    this.source = source;
    this.version = version;
    for (const ref of this.panels.keys()) if (!source.has(ref)) this.panels.delete(ref);
    for (const ref of source.keys()) {
      const data = source.get(ref)!;
      const before = this.panels.get(ref)?.data;
      if (before === data) continue;
      const lines = panelLines(this.reg, data, data.kind === this.vault);
      this.panels.set(ref, { ref, data, lines, changed: before ? now : -Infinity, distance: 0 });
    }
  }

  build(store: StructureStore, source: ReadonlyMap<number, TekStorageSummary> | undefined, version: number,
        cam: Camera, now: number, viewHeight: number, packet?: FramePacket): void {
    this.count = 0;
    if (!source?.size) {
      this.panels.clear();
      this.source = undefined;
      return;
    }
    if (source !== this.source || version !== this.version) this.refresh(source, version, now);
    const list = this.visible;
    list.length = 0;
    for (const panel of this.panels.values()) {
      const { ref, data } = panel, t = store.chunks[Math.floor(ref / 65536)], i = ref & 65535;
      if (!t || t.kind[i] !== data.kind || t.concealed?.has(i)) continue;
      const vault = data.kind === this.vault;
      if (!vault && data.kind !== this.drum) continue;
      const x = t.x[i]! - cam.x, y = t.y[i]! - cam.y, z = t.z[i]! - cam.z;
      const r = vault ? 1.1 : .55;
      if (!cam.boxVisible(x-r, y-r, z-r, x+r, y+r, z+r)) continue;
      const yaw = t.yaw[i]! * Math.PI / 32768;
      const d = Math.hypot(x, y, z);
      if (d > 12 || (vault ? .78 : .292) * viewHeight < d * cam.fovY * 42) continue;
      if (x * Math.sin(yaw) + z * Math.cos(yaw) - (vault ? .113 + .063*y : .386) < .17*d) continue;
      panel.distance = d;
      let k = list.length;
      while (k && d < list[k - 1]!.distance) k--;
      if (k >= READOUTS) continue;
      for (let j = Math.min(READOUTS-1, list.length); j > k; j--) list[j] = list[j-1]!;
      list[k] = panel;
    }
    for (let k = list.length - 1; k >= 0; k--) {
      const panel = list[k]!, { ref, data } = panel, t = store.chunks[Math.floor(ref / 65536)]!, i = ref & 65535;
      const vault = data.kind === this.vault;
      const angle = t.yaw[i]! * Math.PI / 32768;
      this.sine = Math.sin(angle);
      this.cosine = Math.cos(angle);
      this.lean = vault ? .063 : 0;
      const mx = vault ? .212 : 0, my = vault ? .184 : 0, mz = vault ? -.117 + my*this.lean : -.390;
      this.cx = t.x[i]! - cam.x + mx*this.cosine + mz*this.sine;
      this.cy = t.y[i]! - cam.y + my;
      this.cz = t.z[i]! - cam.z - mx*this.sine + mz*this.cosine;
      const start = this.count;
      this.drawPanel(panel, vault, now);
      const mount = t.fr?.[i] || t.deckId?.get(i);
      const deck = mount && packet?.deckPose.get(mount);
      if (deck) this.mount(start, deck);
    }
  }

  /** The centre translates with the carrier. Both axes only rotate and scale. */
  private mount(start: number, m: Float32Array): void {
    const f = this.f;
    for (let i = start; i < this.count; i++) {
      for (let j = 0; j < 9; j += 3) {
        const o = i*DETAIL_FLOATS+j, x = f[o]!, y = f[o+1]!, z = f[o+2]!;
        for (let k = 0; k < 3; k++) f[o+k] = m[k]!*x + m[k+4]!*y + m[k+8]!*z + (j ? 0 : m[k+12]!);
      }
    }
  }

  private drawPanel(panel: Panel, vault: boolean, now: number): void {
    const { data, lines } = panel;
    const fill = data.used / data.slots;
    const hot = fill >= .9, tint = hot ? AMBER : CYAN;
    const width = vault ? .65 : .255, h = vault ? .019 : .008, y = vault ? -.454 : -.058;
    const recent = Math.max(0, 1 - (now - panel.changed) / 850);
    if (vault) {
      this.card(0, -.451, .74, .369, INK);
      this.card(0, -.271, .65, .003, TRACK);
      this.card(.311, -.324, .027, .012, tint);
      this.card(.270, -.324, .027, .012, hot ? tint : TRACK);
      this.card(.229, -.324, .027, .012, hot ? tint : TRACK);
      this.text("SLOTS USED", -.325, -.324, .024, DIM);
      this.text(lines[0]!, -.325, -.385, .057, WHITE);
      this.text(lines[1]!, -.325, -.543, .032, DIM);
      this.text(lines[2]!, .325, -.543, .032, tint, true);
      const t = (now % 4400) / 4400;
      this.card(0, -.17 + t*.59, .36, .004, CYAN, 0, Math.round(70*Math.sin(Math.PI*t)));
    } else {
      this.card(0, 0, .291, .161, INK);
      this.card(0, .078, .226, .0025, TRACK);
      const name = lines[0]!;
      this.text(name, -.127, .046, Math.min(.027, .294/name.length), data.item ? CYAN : DIM);
      this.text(lines[1]!, -.127, -.011, Math.min(.049, .29/lines[1]!.length), data.item ? WHITE : DIM);
    }
    this.card(0, y, width, h, TRACK);
    if (fill > 0) {
      const filled = Math.max(h*.6, width*fill);
      this.card((filled-width)*.5, y, filled, h, tint);
      this.card(filled-width*.5-h*.18, y, h*.36, h, WHITE);
    }
    const divisions = vault ? 10 : 4;
    for (let i = 1; i < divisions; i++) this.card(width*(i/divisions-.5), y, h*.18, h, INK);
    if (recent > 0) this.card(0, y, width, h*(1+recent), WHITE, 0, Math.round(132*recent));
  }

  private text(line: string, x: number, y: number, h: number, colour: number, right = false): void {
    const n = Math.min(line.length, 24), step = h * 6 / 7;
    if (right) x -= n*step;
    for (let i = 0; i < n; i++) {
      const code = line.charCodeAt(i);
      if (code !== 32) this.card(x+(i+.5)*step, y, h*5/7, h, colour, code < 128 ? code : 63);
    }
  }

  private card(x: number, y: number, width: number, height: number, color: number, code = 0, alpha = 255): void {
    const o = this.count++ * DETAIL_FLOATS, f = this.f, w = this.w;
    f[o] = this.cx - this.cosine*x + this.sine*y*this.lean;
    f[o+1] = this.cy + y;
    f[o+2] = this.cz + this.sine*x + this.cosine*y*this.lean;
    f[o+3] = this.sine*this.lean*height*.5;
    f[o+4] = height*.5;
    f[o+5] = this.cosine*this.lean*height*.5;
    f[o+6] = -this.cosine*width*.5;
    f[o+8] = this.sine*width*.5;
    const j = code*5;
    w[o+DETAIL.colourA] = color;
    w[o+DETAIL.colourB] = glyphs[j]! | glyphs[j+1]! << 8 | glyphs[j+2]! << 16;
    f[o+DETAIL.floor] = code ? glyphs[j+3]! + 128*glyphs[j+4]! : -1;
    w[o+DETAIL.misc] = DETAIL_MATRIX << 8 | alpha << 16;
  }

  write(p: FramePacket): void {
    if (!this.count || this.count + p.detailCount > MAX_DETAILS) return;
    p.detailWords.set(this.w.subarray(0, this.count*DETAIL_FLOATS), p.detailCount*DETAIL_FLOATS);
    p.detailCount += this.count;
  }
}
