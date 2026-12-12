// The server accepts or refuses each order before this screen leaves the field.

import { TICK_RATE } from "../../../shared/coords.ts";
import { EE_OP_BOX, EE_OP_ORDER, EE_OP_CALL, EE_OP_DISMISS, EE_OP_GO_HOME, EE_OP_GO_LOOK, EE_OP_GO_PIN, EE_OP_STOP, EE_OP_WOOD, EE_OP_WOOD_PIN } from "../../../shared/net/ee.ts";
import { CMD_EE, EE_END_ARRIVED, RESULT_OK, TEXT_NOTICE } from "../../../shared/net/protocol.ts";
import { eeChart, eePlaces, type EePlace } from "../../../shared/world/ee-places.ts";
import { eeNews } from "../hud/ee-late.ts";
import { PIN_TINT, PIN_WORDS, type PinView } from "../pins.ts";
import type { ClientSession } from "../session.ts";
import { workMenu, type WorkPage } from "./ee-work.ts";
import { EE_ROW_STOP, EeBase, KEY_EE_SCREEN } from "./ee-base.ts";
import { K_PANEL, fitText, textWidth, wrapText, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { panelClearance } from "./panel-page.ts";
import type { ScreenCtx } from "./screen.ts";
import { STYLES, S_HUD_COUNT, S_HUD_HIT, S_MARK_SELF, S_MENU_NOTE, S_MENU_WARN } from "./style.ts";

export { EE_ROW_STOP, KEY_EE_SCREEN };
export const KEY_EE_TITLE = KEY_EE_SCREEN + 1, KEY_EE_CLOSE = KEY_EE_SCREEN + 2, KEY_EE_SAYS = KEY_EE_SCREEN + 3;
export const KEY_EE_BODY = KEY_EE_SCREEN + 5, KEY_EE_HINT = KEY_EE_SCREEN + 6;
const KEY_EE_ICON = KEY_EE_SCREEN + 7;
// Each row owns a button, a note at +20 and a pin colour at +40.
export const KEY_EE_ROW = KEY_EE_SCREEN + 10, KEY_EE_PLACE = KEY_EE_SCREEN + 100;
export const KEY_EE_BACK = KEY_EE_SCREEN + 200;
export const EE_ROW_CALL = 0, EE_ROW_GO = 1, EE_ROW_WOOD = 2, EE_ROW_BOX = 4, EE_ROW_WALK = 5, EE_ROW_WORK = 6, EE_ROW_RETRY = 7;
export const EE_SAID_TICKS = 6 * TICK_RATE;
const NO_WORDS = "Sir. EE cannot do that now";
const NO_HOME = "Choose Set home box or Work → Build for a new home.";
const WIDE = 408, PITCH = 48, ROW = 46, HEAD = 102;

interface Row {
  text: string;
  note: string;
  on: boolean;
  tint: number;
  run(): void;
}

function row(text: string, note: string, run: () => void, on = true, tint = -1): Row {
  return { text, note, on, tint, run };
}

// A screen gains these fields after the stand-in has already been constructed.
class Orders {
  asked = 0;
  mark = 0;
  shuts = false;
  said = "";
  saidAt = 0;
  owed = false;
  wood = false;
  destinations: (number | EePlace)[] = [];
  returnTo?: { page: number; row: number };
  pages: WorkPage[] = [];
  per = 6;
}

const kept = new WeakMap<EeBase, Orders>();

function moreOf(screen: EeBase): Orders {
  let m = kept.get(screen);
  if (!m) kept.set(screen, (m = new Orders()));
  return m;
}

const metres = (d: number): string => (d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`);
const ago = (seconds: number): string => (seconds < 60 ? `${Math.floor(seconds)} s` : seconds < 3600 ? `${Math.floor(seconds / 60)} min` : `${Math.floor(seconds / 3600)} h`);
const stored = (count: number): string => `${count.toLocaleString("en-US")} stored`;

export function eeDoing(s: ClientSession, touch: boolean): [string, string] {
  const told = s.ee, bits = told?.bits ?? 0, { job, work } = eeNews(told);
  const over = touch ? "Move or tap Stop to take over" : "Press WASD or Space to take over";
  if ((bits & 2) !== 0) {
    const words = told!.doing;
    if (work?.queue[0]?.includes("/")) return [words, work.queue[0]];
    if (job?.runs) return [words, `${stored(job.stored)} · ${over}`];
    return [words === "" ? "Sir. EE is in control" : words.startsWith("To ") ? `Leading you to ${words.slice(3)}` : words, over];
  }
  const since = told ? Math.max(0, (s.tickClock - told.at) / TICK_RATE) : 0;
  if ((bits >> 2) === EE_END_ARRIVED && since < 10) return [work?.note || "You’ve arrived", "You’re in control"];
  if (work?.note && !work.queue.length) return [work.note, "You’re in control"];
  if (work?.queue.length && work.note) return [work.note, "Resume · " + work.queue[0]];
  if (told?.why && job?.why !== told.why) return [`Stopped ${ago(since)} ago · ${told.why}`, "You’re in control"];
  if (job && !job.runs) return [`Stopped ${ago(job.ago + since)} ago · ${job.why}`, `${job.trips} ${job.trips === 1 ? "trip" : "trips"}, ${stored(job.stored)}`];
  return [(bits & 1) !== 0 ? "At your service" : "Choose a trip or open Work to start", over];
}

const lines: string[] = [];

export class EeScreen extends EeBase {
  override close(): void {
    super.close();
    kept.delete(this);
  }

  private send(s: ClientSession, op: number, shuts = false, walk = false, pin = 0, request = ""): void {
    const m = moreOf(this);
    // One tap can start a run. Repeated taps must not restart it while the answer is in flight.
    if (m.asked && op !== EE_OP_STOP) return;
    m.asked = s.command(CMD_EE, (w) => {
      w.bits(op, 4);
      if (op === EE_OP_ORDER) w.string(request);
      if (op === EE_OP_GO_LOOK || op === EE_OP_GO_PIN || op === EE_OP_GO_HOME) w.bool(walk);
      if (op === EE_OP_GO_PIN || op === EE_OP_WOOD_PIN) w.varint(pin);
    });
    m.mark = s.logVersion;
    m.shuts = shuts;
    m.said = m.asked ? "" : "Order not sent. Check your connection.";
    m.saidAt = s.tickClock;
    m.owed = false;
  }

  result(seq: number, code: number, c: ScreenCtx): void {
    const m = kept.get(this);
    if (!m || !seq || seq !== m.asked) return;
    m.asked = 0;
    if (code === RESULT_OK) {
      if (m.shuts) this.close();
      return;
    }
    m.said = NO_WORDS;
    m.saidAt = c.session?.tickClock ?? 0;
    m.owed = true;
    c.hear("error");
  }

  private work(c: ScreenCtx, s: ClientSession): void {
    if (!c.registry) return;
    const m = moreOf(this);
    m.destinations = [];
    m.wood = false;
    workMenu(s, c.registry, (page) => {
      const parent = m.pages.at(-1);
      if (parent) {
        parent.row = this.row;
        parent.page = this.list;
      }
      m.pages.push(page);
      m.said = "";
      m.owed = false;
      this.list = this.row = 0;
    }, text => this.send(s, EE_OP_ORDER, true, false, 0, text));
  }

  private openList(s: ClientSession, wood: boolean): void {
    const m = moreOf(this), far = (p: Pick<PinView, "x" | "z">): number => Math.hypot(p.x - s.own.x, p.z - s.own.z);
    m.wood = wood;
    m.said = "";
    m.owed = false;
    // Keep digits stable as the survivor moves and other players add or remove pins.
    m.destinations = [...s.pins].sort((a, b) => far(a) - far(b) || a.id - b.id).map((p) => p.id);
    if (!wood && s.world) {
      m.destinations.unshift(...eePlaces(s.world));
      m.destinations.push(...eeChart(s.world, s.chartPlaces).sort((a, b) => far(a) - far(b)));
    }
    this.list = this.row = 0;
  }

  private landmark(s: ClientSession, place: EePlace, walk: boolean, distance: string): void {
    const m = moreOf(this), queued = eeNews(s.ee).work?.queue.length;
    m.returnTo = { page: this.list, row: this.row };
    const ways = (add: boolean) => {
      const send = (verb: string) => this.send(s, EE_OP_ORDER, true, false, 0, (add ? "queue " : "") + verb + " " + place.key);
      const prefix = !queued ? "" : add ? "Queue · " : "Replace · ";
      const foot = row(prefix + "Walk", "Stay on foot", () => send("walk"));
      const suit = row(prefix + "Use flight suit", "Walk if needed", () => send("go"));
      return walk ? [foot, suit] : [suit, foot];
    };
    m.pages.push({
      title: place.label.length > 19 ? "Review trip" : place.label, page: 0, row: 0,
      lines: [place.label.length > 19 ? place.label + " · " + distance : distance + (place.shore ? " to the ship · Stop on dry land" : " away · Route updates as you go"),
        queued ? "Replace clears your current work." : "Move or press Stop to take over."],
      choices: queued ? [...ways(true), ...ways(false)] : ways(false),
    });
    this.list = this.row = 0;
  }

  private back(): void {
    const m = moreOf(this);
    if (m.pages.pop()) {
      const parent = m.pages.at(-1);
      this.list = parent?.page ?? m.returnTo?.page ?? -1;
      this.row = parent?.row ?? m.returnTo?.row ?? EE_ROW_WORK;
      delete m.returnTo;
      return;
    }
    this.list = -1;
    this.row = m.wood ? EE_ROW_WOOD : EE_ROW_GO;
  }

  private turn(by: number): void {
    const m = moreOf(this), page = Math.max(0, Math.min(Math.ceil((m.pages.at(-1)?.choices.length ?? m.destinations.length) / m.per) - 1, this.list + by));
    if (page === this.list) return;
    this.list = page;
    this.row = 0;
  }

  private rows(c: ScreenCtx, s: ClientSession): Row[] {
    const m = moreOf(this), told = s.ee, bits = told?.bits ?? 0, home = eeNews(told).home, walk = c.settings.eeWalk;
    const far = (x: number, z: number): string => metres(Math.hypot(x - s.own.x, z - s.own.z));
    if (this.list < 0) {
      const out = (bits & 1) !== 0, leads = (bits & 2) !== 0, pins = s.pins.length;
      const work = eeNews(told).work;
      const rows = [
        row(out ? "Dismiss him" : "Call him", out ? (leads ? "Stop and send away" : "Send away") : "Companion only", () => this.send(s, out ? EE_OP_DISMISS : EE_OP_CALL)),
        row("Take me to…", s.world?.tideEyes?.length ? "Obelisks · Places · Pins" : s.chartPlaces?.length ? "Places · Pins · Where I look" : pins ? `${pins} ${pins === 1 ? "pin" : "pins"} · ${home ? "Home · " : ""}Where I look` : home ? "Home or where I look" : "Where I look", () => this.openList(s, false)),
        row(pins ? "Chop wood…" : "Chop wood here", !home ? "Set a box first" : pins ? "Here or at a pin" : "Store and repeat", () => {
          if (home) return pins ? this.openList(s, true) : this.send(s, EE_OP_WOOD, true);
          this.row = EE_ROW_BOX;
          m.said = NO_HOME;
          m.saidAt = s.tickClock;
          m.owed = false;
        }),
        row("Stop", leads ? "Take control" : "You’re in control", () => this.send(s, EE_OP_STOP), leads),
        row("Set home box", home ? `${far(home.x, home.z)} · ${Math.round(home.x)}, ${Math.round(home.z)}` : "Aim at storage", () => this.send(s, EE_OP_BOX)),
        row("Suit flight on trips", walk ? "Off · Walk only" : "Automatic", () => {
          c.settings.eeWalk = !walk;
          c.settings.changed();
          c.hear("toggle");
        }),
        row("Work", work?.queue.length ? `${work.queue.length} in queue` : "Gather · Make · Build", () => this.work(c, s)),
      ];
      if (leads || work?.queue.length) {
        rows.push(row(leads ? "Unstick" : "Resume", leads ? "Retry approach" : "Continue work",
          () => this.send(s, EE_OP_ORDER, true, false, 0, leads ? "unstick" : "resume")));
      }
      return rows;
    }
    const page = m.pages.at(-1);
    if (page) return page.choices.slice(this.list * m.per, (this.list + 1) * m.per);
    const rows: Row[] = [];
    if (m.wood) rows.push(row("Here", "Store and repeat", () => this.send(s, EE_OP_WOOD, true)));
    else if (home) rows.push(row("Home box", far(home.x, home.z), () => this.send(s, EE_OP_GO_HOME, true, walk)));
    for (const id of m.destinations.slice(this.list * m.per, (this.list + 1) * m.per)) {
      if (typeof id !== "number") {
        const distance = far(id.x, id.z);
        rows.push(row(id.label, distance, () => this.landmark(s, id, walk, distance), true, id.tint));
        continue;
      }
      const p = s.pins.find((q) => q.id === id);
      if (!p) {
        rows.push(row("Pin removed", "", () => {}, false));
        continue;
      }
      const kind = PIN_WORDS[p.kind] ?? "Pin";
      rows.push(row(p.label || `${kind} pin`, `${p.label ? `${kind} · ` : ""}${far(p.x, p.z)}`, () => this.send(s, m.wood ? EE_OP_WOOD_PIN : EE_OP_GO_PIN, true, walk, p.id), true, PIN_TINT[p.kind] ?? -1));
    }
    if (!m.wood) rows.push(row("Where I look", "Within 300 m", () => this.send(s, EE_OP_GO_LOOK, true, walk)));
    return rows;
  }

  override key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const s = c.session;
    if (!this.open || !s) return false;
    const digit = /^Digit\d$/.test(code) ? (Number(code[5]) + 9) % 10 : -1;
    const up = code === "ArrowUp", arrow = up || code === "ArrowDown", enter = code === "Enter" || code === "NumpadEnter";
    const side = this.list >= 0 && (code === "ArrowLeft" || code === "ArrowRight"), leave = code === "Escape" || code === "Backspace";
    if (digit < 0 && !arrow && !enter && !side && !leave) return false;
    if (!down || (repeat && !arrow)) return true;
    const rows = this.rows(c, s);
    if (leave) {
      if (this.list < 0) this.close();
      else {
        this.back();
        c.hear("back");
      }
    } else if (side) this.turn(code === "ArrowLeft" ? -1 : 1);
    else if (arrow) {
      for (let i = 0; i < rows.length; i++) {
        this.row = (this.row + (up ? rows.length - 1 : 1)) % rows.length;
        if (rows[this.row]!.on) break;
      }
    } else {
      const at = digit < 0 ? this.row : digit, choice = rows[at];
      if (!choice?.on) return true;
      this.row = at;
      c.hear("click");
      choice.run();
    }
    return true;
  }

  override pointer(kind: number, key: number, _x: number, _y: number, button: number, c: ScreenCtx): boolean {
    const s = c.session;
    if (!this.open || !s) return false;
    const i = key - (this.list < 0 ? KEY_EE_ROW : KEY_EE_PLACE);
    if (kind === 2) {
      if (i >= 0 && i < 10 && c.frame.find(key)?.interactive) this.row = i;
      return true;
    }
    if (kind !== 0 || button !== 0) return true;
    if (key === KEY_EE_CLOSE) this.close();
    else if (this.list >= 0 && key === KEY_EE_BACK) this.back();
    else if (this.list >= 0 && (key === KEY_EE_BACK + 1 || key === KEY_EE_BACK + 3)) this.turn(key - KEY_EE_BACK - 2);
    else {
      const choice = this.rows(c, s)[i];
      if (choice?.on) {
        this.row = i;
        choice.run();
      }
    }
    return true;
  }

  override build(f: UiFrame, c: ScreenCtx): void {
    const s = c.session;
    if (!s) return;
    const m = moreOf(this), start = f.count, touch = c.inputDevice === 2, listed = this.list >= 0;
    const tall = (f.height - f.top - panelClearance(f, touch)) * f.unit, narrow = (f.width - f.left - f.right) * f.unit < 640;
    const above = Math.max(12, Math.min(narrow ? 190 : 84, tall - HEAD - 8 * PITCH - (touch ? 18 : 44)));
    const { x, y, w, u } = panelBox(f, WIDE, true, above);
    const pad = 16 * u, inner = w - 2 * pad, right = x + w - 14 * u;
    const head = panelField(f, KEY_EE_SCREEN, x, y, w, HEAD * u, true);
    head.panelClass += " ee-panel";
    head.interactive = true;
    head.label = "Sir. EE";
    const page = m.pages.at(-1);
    const title = page ? page.title : listed ? (m.wood ? "Chop wood" : "Take me to…") : "Sir. EE";
    const portrait = !listed && f.picture(KEY_EE_ICON, x + pad, y + 5 * u, 44 * u, 44 * u, S_MARK_SELF, "ui:glass-ee");
    const inset = portrait ? 50 * u : 0;
    panelWords(f, KEY_EE_TITLE, x + pad + inset, y + 10 * u, inner - inset - 60 * u, title, "title");
    const close = panelButton(f, KEY_EE_CLOSE, right - 52 * u, y + 6 * u, 52 * u, 44 * u, "Close");
    close.panelClass = "panel-label station-link ee-info";
    close.label = "Close Sir. EE menu";

    // A notice can arrive before or after the command result.
    if (m.owed) {
      const fresh = s.logVersion - m.mark;
      for (let i = s.log.length - 1; i >= Math.max(0, s.log.length - fresh); i--) {
        if (s.log[i]!.channel !== TEXT_NOTICE) continue;
        m.said = s.log[i]!.text;
        m.owed = false;
        break;
      }
    }
    const refused = m.said !== "" && s.tickClock - m.saidAt < EE_SAID_TICKS;
    if (!refused) m.owed = false;
    let [first, second] = eeDoing(s, touch);
    if (refused || m.asked) {
      first = refused ? m.said : "Waiting for Sir. EE…";
      second = "";
    } else if (page) {
      [first, second] = page.lines;
    } else if (listed) {
      first = m.wood ? "Bring a hatchet. He stores each load." : c.settings.eeWalk ? "Walk to your destination" : "Walk or fly in a powered suit";
      second = "He finds food and water and avoids danger.";
    }
    const space = inner * f.unit * STYLES[S_MENU_NOTE]!.font / 14;
    lines.length = 0;
    wrapText(first, space, S_MENU_NOTE, lines);
    if (lines.length > 2) lines[1] = lines.slice(1).join(" ");
    else if (lines.length < 2) lines[1] = second;
    for (let k = 0; k < 2; k++) {
      const line = f.text(KEY_EE_SAYS + k, x + pad, y + (52 + 20 * k) * u, inner, refused ? S_MENU_WARN : S_MENU_NOTE, fitText(lines[k]!, space, S_MENU_NOTE));
      line.h = 20 * u;
      line.panelClass = (refused ? "panel-label station-short" : k === 0 ? "panel-label" : "panel-muted") + " ee-info";
      if (k === 0) line.label = first;
    }

    const body = panelField(f, KEY_EE_BODY, x, y + HEAD * u, w, 0);
    body.panelClass += " ee-panel";
    body.interactive = true;
    body.label = page ? page.title : listed ? "Places" : "Orders";
    let top = body.y + 8 * u;
    if (listed) {
      const fixed = page ? 0 : !m.wood && eeNews(s.ee).home ? 2 : 1;
      const room = Math.floor((tall - above - HEAD - 8 - (touch ? 62 : 88)) / PITCH);
      m.per = Math.max(1, Math.min(9, room) - fixed);
      this.list = Math.min(this.list, Math.max(0, Math.ceil((m.pages.at(-1)?.choices.length ?? m.destinations.length) / m.per) - 1));
    }
    const rows = this.rows(c, s), from = listed ? KEY_EE_PLACE : KEY_EE_ROW, across = w - 28 * u;
    if (this.row >= rows.length) this.row = rows.length - 1;
    rows.forEach((r, i) => {
      const b = panelButton(f, from + i, x + 14 * u, top, across, ROW * u, "", r.on, !touch && i === this.row);
      b.panelClass += " panel-menu-row";
      if (!listed && i === EE_ROW_STOP && r.on) b.panelClass += " ee-stop";
      // The shell sets the action and note in CSS pixels at any canvas scale.
      const words = (touch ? "" : `${i + 1}   `) + r.text;
      const space = across * f.unit - 36, scale = STYLES[S_HUD_HIT]!.font / 20;
      const notePx = Math.min(textWidth(r.note, S_HUD_COUNT) * 13 / STYLES[S_HUD_COUNT]!.font + 3, Math.max(64, space - textWidth(words, S_HUD_HIT) / scale));
      b.text = fitText(words, (space - notePx) * scale, S_HUD_HIT);
      b.label = r.text + (r.note ? ` · ${r.note}` : "");
      if (r.note) {
        const note = f.text(from + 20 + i, right - (12 + notePx) * u, top + 12 * u, notePx * u, S_HUD_COUNT, fitText(r.note, notePx * STYLES[S_HUD_COUNT]!.font / 13, S_HUD_COUNT));
        note.h = 22 * u;
        note.panelClass = "panel-muted ee-note";
      }
      if (r.tint >= 0) f.add(from + 40 + i, K_PANEL, x + 20 * u, top + 12 * u, 4 * u, 22 * u, S_MARK_SELF).tint = r.tint;
      top += PITCH * u;
    });
    const pages = Math.max(1, Math.ceil((m.pages.at(-1)?.choices.length ?? m.destinations.length) / m.per));
    if (listed) {
      panelButton(f, KEY_EE_BACK, x + 14 * u, top + 4 * u, 96 * u, 44 * u, touch ? "Back" : "Esc  Back").label = "Back to orders";
      if (pages > 1) {
        panelButton(f, KEY_EE_BACK + 1, right - 148 * u, top + 4 * u, 44 * u, 44 * u, "‹", this.list > 0).label = "Previous page";
        f.text(KEY_EE_BACK + 2, right - 104 * u, top + 15 * u, 60 * u, S_HUD_HIT, `${this.list + 1} / ${pages}`).panelClass = "panel-muted ee-info";
        panelButton(f, KEY_EE_BACK + 3, right - 44 * u, top + 4 * u, 44 * u, 44 * u, "›", this.list < pages - 1).label = "Next page";
      }
      top += 52 * u;
    }
    if (!touch) {
      const hint = "↑ ↓ Select   ·   Enter or number key   ·   " + (listed && pages > 1 ? "← → Pages" : listed ? "Esc Back" : "Esc Close");
      panelWords(f, KEY_EE_HINT, x + pad, top + 4 * u, inner, fitText(hint, space, S_MENU_NOTE), "muted").panelClass += " ee-info";
      top += 26 * u;
    }
    body.h = top + 10 * u - body.y;
    finishPanel(f, listed ? "ee-places" : "ee", "Sir. EE", start, body.y + body.h, touch);
    f.panelPage!.nonmodal = true;
  }
}
