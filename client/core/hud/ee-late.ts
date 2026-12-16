// Sir. EE shows who has control, the current task and a way to take over.

import { TICK_RATE } from "../../../shared/coords.ts";
import { BitReader } from "../../../shared/net/codec.ts";
import { EE_OP_STOP, readEeNews, type EeNews } from "../../../shared/net/ee.ts";
import { CMD_EE, EE_END_ARRIVED, EE_END_OWN, SESSION_ALIVE } from "../../../shared/net/protocol.ts";
import { MF_LED } from "../../../shared/sim/character.ts";
import { KEY_EE, type EeTold, type LED } from "../led-load.ts";
import type { ClientSession } from "../session.ts";
import { K_BUTTON, fitText, lineHeight, textWidth } from "../ui/nodes.ts";
import { S_BANNER, S_HUD_HIT, addStyles } from "../ui/style.ts";
import { controlChip, controlFrame } from "./ee-glass.ts";

export const KEY_EE_FRAME = KEY_EE + 2, KEY_EE_STOP = KEY_EE + 20;
export const KEY_EE_TASK = KEY_EE + 21, KEY_EE_ACTION = KEY_EE + 22;
export const EE_FADE_MS = 300, EE_RED_MS = 1000;
const WHY_SECONDS = 10;
const TITLE = addStyles([
  { fill: 0, ink: 0x96faff, font: 13, align: 0, shadow: false, sans: true },
  { fill: 0, ink: 0xffffff, font: 13, align: 0, shadow: false, sans: true },
  { fill: 0, ink: 0xf7fbff, font: 12, align: 1, shadow: false, sans: true },
  { fill: 0, ink: 0xffc5ba, font: 13, align: 0, shadow: false, sans: true },
]);
const WHY = KEY_EE + 23;
const TASK = TITLE + 1, ACTION = TITLE + 2, ALERT = TITLE + 3;

const NO_NEWS: EeNews = { job: null, home: null };
const news = new WeakMap<EeTold, EeNews>();

/** His job and his home box as OWN_EE told them, read once from the bytes its first reader kept (led-load.ts). */
export function eeNews(t: EeTold | null): EeNews {
  if (!t?.more) return NO_NEWS;
  let n = news.get(t);
  if (!n) news.set(t, (n = readEeNews(new BitReader(t.more), t.kind ?? 0) ?? NO_NEWS));
  return n;
}

/** What the border keeps between frames, for one HUD. */
class Border {
  /** How much of it shows, 0 to 1, and the milliseconds of red left. */
  level = 0;
  red = 0;
  now = 0;
  told: EeTold | null = null;
  title = "";
  task = "";
  action = "";
  device = -1;
  kind = -1;
  trouble = false;
  expanded = false;
  session: ClientSession | null = null;
}

const borders = new WeakMap<object, Border>();

function borderOf(m: object): Border {
  let b = borders.get(m);
  if (!b) borders.set(m, (b = new Border()));
  return b;
}

/** How much of the border shows on the HUD model `m`, and whether it is red: for a test or a tool. */
export function borderShown(m: object): { level: number; red: boolean } {
  const b = borderOf(m);
  return { level: b.level, red: b.red > 0 };
}

export const EE_CHIP: NonNullable<(typeof LED)["chip"]> = {
  fill(m, c) {
    const s = c.session, b = borderOf(m), told = s.ee;
    const alive = s.sessionState === SESSION_ALIVE && (s.driving < 0 || !!(s.own.mflags & MF_LED));
    const led = alive && (s.own.mflags & MF_LED) !== 0;
    const now = c.nowMs ?? b.now, dt = Math.max(0, Math.min(100, now - b.now));
    b.now = now;
    b.session = s;
    if (led) m.prompt = "";
    const ended = told ? told.bits >> 2 : EE_END_OWN, fresh = told !== b.told;
    // An alarm during a retreat shares the stop bit. The survivor is still being led.
    const leading = !!told && (told.bits & 2) !== 0;
    if (fresh) b.red = ended > EE_END_ARRIVED ? EE_RED_MS : 0;
    if (!led || leading) b.red = Math.max(0, b.red - dt);
    if (!alive) b.level = b.red = 0;
    else b.level = led || b.red > EE_FADE_MS ? Math.min(1, b.level + dt / EE_FADE_MS) : Math.max(0, b.level - dt / EE_FADE_MS);
    const why = alive && !leading && told && ended !== EE_END_OWN && (s.tickClock - told.at) / TICK_RATE < WHY_SECONDS;
    const kind = led ? 1 : why ? 2 : 0, device = c.frame?.device ?? 0;
    if (kind === b.kind && device === b.device && !fresh) return;
    b.told = told;
    b.kind = kind;
    b.device = device;
    b.trouble = ended > EE_END_ARRIVED;
    b.action = "";
    if (!kind) {
      m.ee = "";
      return;
    }
    const { job, work, pilot } = eeNews(told);
    if (led) {
      b.title = "Sir. EE in control";
      b.task = told?.doing || "";
      const progress = !pilot?.active && work?.queue[0]?.match(/\d+\/\d+$/)?.[0];
      if (progress) b.task += " · " + progress;
      else if (job?.runs && job.stored) b.task += ` · ${job.stored.toLocaleString("en-US")} stored`;
      b.action = device === 2 ? "Stop" : device === 1 ? "Move or jump to take over" : "WASD or Space to take over";
    } else {
      const last = job && !job.runs && job.why === told!.why;
      const did = last ? ` · ${job.trips} ${job.trips === 1 ? "trip" : "trips"}, ${job.stored.toLocaleString("en-US")} stored` : "";
      b.title = ended === EE_END_ARRIVED ? "Sir. EE has arrived" : "Sir. EE stopped";
      b.task = told!.why + did;
      if (ended === EE_END_ARRIVED && work?.note) {
        b.title = "Sir. EE finished work";
        b.task = work.note;
      }
    }
    m.ee = [b.title, b.task, b.action].filter(Boolean).join(" · ");
  },
  frame(f, m) {
    const b = borderOf(m);
    if (b.level > .003) controlFrame(f, KEY_EE_FRAME, b.level, b.red > 0, b.now / 1000, b.device === 2);
  },
  build(f, m, at) {
    if (!m.ee) return;
    const b = borderOf(m), touch = b.device === 2;
    // Keep the exit visible even if the destination is long or the minimap takes most of the top row.
    const left = at.left, right = at.right, plan = at.touch;
    let y = Math.max(f.top + 14, m.compassBottom + 6);
    if (m.restart || m.banner) y = Math.max(y, at.drop + (m.restart ? 132 : 70 + lineHeight(S_BANNER)));
    const beside = plan ? plan.topEnd + 3 * plan.vitalPitch : left + 340;
    const limit = at.options.minimap ? at.mapX - 8 : right;
    const centre = (left + right) / 2;
    const space = 2 * Math.min(centre - beside, limit - centre);
    let room = space;
    if (space < 325) {
      y = Math.max(y, plan ? plan.under + 6 : f.top + 76);
      room = right - left;
      if (y < at.mapY + at.MAP && at.options.minimap) room = Math.min(room, 2 * (limit - centre));
      if (room < 315) {
        y = Math.max(y, at.mapY + at.MAP + 8);
        room = right - left;
      }
    }
    const active = b.kind === 1;
    const guide = active && eeNews(b.told).pilot?.guide;
    const hint = guide ? "Stop" : active && !touch && room < 350 ? (b.device === 1 ? "Move to take over" : "Space to take over") : b.action;
    const action = active ? Math.max(61, Math.ceil(textWidth(hint, ACTION)) + 22) : 0;
    const notes = guide ? [
      [guide.progress, guide.next && "Next · " + guide.next].filter(Boolean).join("  ·  "),
      (guide.seconds + Math.floor(Math.max(0, (b.session?.tickClock ?? 0) - (b.told?.at ?? 0)) / TICK_RATE)) + "s · " + (b.expanded ? "Hide details" : "Why this?"),
      ...(b.expanded ? [guide.reason, ...guide.history] : []),
    ].filter(Boolean) : [];
    const h = (b.task ? 46 : 38) + 16 * notes.length, inset = 41, padding = inset + 18 + action;
    const width = Math.min(room, padding + Math.ceil(Math.max(textWidth(b.title, TITLE), textWidth(b.task, TASK), guide ? 290 : active ? 122 : 0)));
    const x = f.snap(centre - width / 2), w = width - padding, red = b.trouble && (!active || b.red > 0);
    // The expanded corner chart can be much larger than the minimap, especially on a phone.
    const map = m.mapBox;
    if (active && m.mapSeen >= m.frames - 1 && map.size <= 296 && map.x + map.size > f.width * .75 &&
        x + width > map.x && y < map.y + map.size) y = map.y + map.size + 8;
    controlChip(f, KEY_EE, x, y, width, h, red, action);
    const title = f.text(KEY_EE + 1, x + inset, y + (b.task ? 5 : (h - lineHeight(TITLE)) / 2), w, red ? ALERT : TITLE, guide ? fitText("Sir. EE · " + guide.project, w, TITLE) : b.title);
    title.label = m.ee;
    if (b.task) f.text(KEY_EE_TASK, x + inset, y + 22, w, TASK, fitText(b.task, w, TASK));
    for (let i = 0; i < notes.length; i++) {
      const style = i < 2 ? TITLE : TASK;
      f.text(WHY + i + 1, x + inset, y + (b.task ? 39 : 29) + 16 * i, w, style, fitText(notes[i]!, w, style));
    }
    // On a phone the chat log starts just under the tools and any chip below them.
    if (plan && y + h > plan.under) plan.under = y + Math.max(h, 44 / f.unit);
    if (!active) return;
    f.text(KEY_EE_ACTION, x + width - action - 7, y + (h - lineHeight(ACTION)) / 2, action, ACTION, hint);
    const bh = touch ? Math.max(h, 44 / f.unit) : h;
    const bw = touch || guide ? Math.min(width, Math.max(action + 7, 44 / f.unit)) : width;
    if (guide) {
      const why = f.add(WHY, K_BUTTON, x, y, width - bw, h, S_HUD_HIT);
      why.label = "Why this?";
      why.interactive = true;
    }
    const stop = f.add(KEY_EE_STOP, K_BUTTON, x + width - bw, y - (bh - h) / 2, bw, bh, S_HUD_HIT);
    stop.interactive = true;
    stop.label = "Stop Sir. EE";
  },
  press(key, m) {
    const b = borderOf(m);
    if (key === WHY && b.kind === 1) { b.expanded = !b.expanded; return true; }
    if (key !== KEY_EE_STOP || b.kind !== 1 || !b.session) return false;
    b.session.command(CMD_EE, (w) => w.bits(EE_OP_STOP, 4));
    return true;
  },
};
