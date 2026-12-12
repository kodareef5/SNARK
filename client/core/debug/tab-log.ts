// The Log tab: one list of what the page printed and the errors it met, the game's own notices and faults, and for an
// admin the server's lines, newest first. Filters by source and level; a line
// pressed opens whole beside its timestamp.

import { LEVEL_DEBUG, LEVEL_ERROR, LEVEL_INFO, LEVEL_NAMES, LEVEL_WARN } from "../../../shared/debug.ts";
import { wrapText } from "../ui/nodes.ts";
import type { DebugBar } from "./debug.ts";
import type { Draw } from "./draw.ts";
import { ALL_SOURCES, CLIENT_SOURCES, SOURCE_NAMES, SOURCE_SERVER, type LogLine } from "./log.ts";
import { D_BUTTON, D_DIM, D_FAINT, D_MONO, D_MONO_BAD, D_MONO_DIM, D_MONO_FAINT, D_MONO_WARN, D_TAB_ON, D_WELL } from "./styles.ts";
import { TAB_ACT, type Press, type Tab } from "./tab.ts";
import { clock } from "./words.ts";

const ACT_SOURCE = TAB_ACT, ACT_LEVEL = TAB_ACT + 1, ACT_LINE = TAB_ACT + 2;
const LINE = 17;
/** The levels a filter may start from: everything, info and worse, warnings and errors, errors. */
const LEAST = [LEVEL_DEBUG, LEVEL_INFO, LEVEL_WARN, LEVEL_ERROR];
const LEAST_NAMES = ["All levels", "Info and worse", "Warnings", "Errors"];
const STYLE_OF = [D_MONO_FAINT, D_MONO, D_MONO_WARN, D_MONO_BAD];

export class LogTab implements Tab {
  readonly name = "Log";
  readonly page = "debug-log";
  /** A bit for each SOURCE_ shown and the least level shown. */
  private sources = ALL_SOURCES;
  private least = 0;
  private listedSources = 0;
  private listedRevision = -1;
  private open: Pick<LogLine, "id"> | null = null;
  private readonly lines: LogLine[] = [];
  private readonly wrapped: string[] = [];

  badge(d: DebugBar): string {
    const n = d.log.since(d.app.session.admin ? ALL_SOURCES : CLIENT_SOURCES, LEVEL_ERROR);
    return n > 0 ? String(Math.min(99, n)) : "";
  }

  lay(d: DebugBar, draw: Draw, x: number, y: number, w: number, h: number): void {
    const allowed = d.app.session.admin ? ALL_SOURCES : CLIENT_SOURCES;
    if (!(this.sources & allowed)) this.sources = ALL_SOURCES;
    const visible = this.sources & allowed, least = LEAST[this.least]!;
    d.log.mark(visible, least);
    // The filters: the sources, then the levels, on one row where the drawer is wide enough and wrapped where not.
    const sources = [-1, 0, 1, 2].filter((s) => s !== SOURCE_SERVER || d.app.session.admin);
    const srcLabels = sources.map((s) => (s < 0 ? "Everything" : SOURCE_NAMES[s]![0]!.toUpperCase() + SOURCE_NAMES[s]!.slice(1)));
    const srcWidths = sources.map((s) => (s < 0 ? 84 : 64)), srcOn = sources.map((s) => (s < 0 ? this.sources === ALL_SOURCES : this.sources === 1 << s));
    const lvlWidths = LEAST.map(() => 104), lvlOn = LEAST.map((_, l) => this.least === l);
    const srcW = srcWidths.reduce((a, b) => a + b + 4, 0), lvlW = lvlWidths.reduce((a, b) => a + b + 4, 0), oneRow = srcW + 12 + lvlW + 150 <= w;
    const srcH = draw.buttons(x, y, w, srcLabels, srcWidths, srcOn, ACT_SOURCE, sources, D_TAB_ON, D_BUTTON);
    const lx = oneRow ? x + srcW + 12 : x, ly = oneRow ? y : y + srcH;
    const lvlH = draw.buttons(lx, ly, w - (lx - x), LEAST_NAMES, lvlWidths, lvlOn, ACT_LEVEL, LEAST.map((_, l) => l), D_TAB_ON, D_BUTTON);
    const head = oneRow ? Math.max(srcH, lvlH) : srcH + lvlH;
    const listTop = y + head + (oneRow ? 3 : 21);
    const native = d.holdsPointer;
    if (this.listedRevision !== d.log.revision || this.listedSources !== visible) {
      d.log.read(this.lines, visible, least, d.log.most);
      this.listedRevision = d.log.revision;
      this.listedSources = visible;
    }
    const total = this.lines.length;
    this.wrapped.length = 0;
    const summary = total+" line"+(total===1 ? "" : "s")+" · newest first";
    if (oneRow) draw.text(lx+lvlW+8,y,Math.max(0,x+w-lx-lvlW-8),D_DIM,summary);
    else draw.text(x,listTop-20,w,D_DIM,summary);
    if (total === 0) {
      draw.text(x+6,listTop+4,w-12,D_FAINT,d.port ? "Nothing logged yet." : "The page’s own lines need the browser.");
      return;
    }
    const compact = w*d.unit < 565;
    const rowH = Math.max(compact ? 42 : 27, Math.ceil((compact ? 44 : 28)/d.unit));
    const selected = this.open ? this.lines.findIndex((l) => l.id === this.open!.id) : -1;
    if (selected>=0) {
      for (const part of this.lines[selected]!.text.split("\n")) wrapText(part,w-32,D_MONO,this.wrapped);
    }
    const extra = this.wrapped.length ? this.wrapped.length*LINE+10 : 0;
    const selectedRow = selected<0 ? -1 : total-1-selected;
    const bottom = listTop+total*rowH+extra;
    const above = native ? d.scroll : listTop;
    const below = native ? above+d.app.ui.frame.height : y+h;
    const back = Math.max(0, Math.floor((above-listTop-extra)/rowH)-3);
    draw.box(x,listTop,w,Math.max(0,(native ? bottom : Math.min(bottom,y+h))-listTop),D_WELL);
    for (let i=back;i<total;i++) {
      const k=total-1-i, l=this.lines[k]!;
      const at=listTop+i*rowH+(selectedRow>=0 && i>selectedRow ? extra : 0);
      if (at > below+(native ? rowH*3 : -rowH)) break;
      if (at+rowH+(selectedRow===i ? extra : 0)<above-rowH*3) continue;
      const preview=l.text.split("\n",1)[0]!+(l.count>1 ? "  ×"+l.count : "");
      const meta=clock(l.at)+"  "+SOURCE_NAMES[l.source]+"  "+LEVEL_NAMES[l.level];
      draw.button(x,at,w,rowH-1,i===selectedRow ? D_TAB_ON : D_WELL,"",ACT_LINE,l.id,meta+" · "+l.text);
      draw.text(x+8,at+(compact?2:(rowH-LINE)/2),compact?w-16:174,D_MONO_DIM,meta);
      draw.text(compact?x+8:x+187,at+(compact?20:(rowH-LINE)/2),w-(compact?16:195),STYLE_OF[l.level]!,preview);
      if (selectedRow===i) {
        let yy=at+rowH+4;
        for (const part of this.wrapped) {
          if (yy+LINE<=below+ (native?rowH*3:0) && yy>=above-rowH*3) draw.text(x+16,yy,w-32,D_MONO,part);
          yy+=LINE;
        }
      }
    }
    if (native) draw.extend(bottom);
  }

  press(d: DebugBar, p: Press): void {
    if (p.act === ACT_SOURCE) this.sources = p.arg < 0 ? ALL_SOURCES : 1 << p.arg;
    else if (p.act === ACT_LEVEL) this.least = p.arg;
    else if (p.act === ACT_LINE) {
      this.open = this.open?.id === p.arg ? null : { id: p.arg };
      return;
    } else return;
    this.listedRevision = -1;
    this.open = null;
    d.restartPage();
  }
}
