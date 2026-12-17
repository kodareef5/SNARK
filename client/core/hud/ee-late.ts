// Sir. EE's chip: one line that says what he is doing, with a way to take over. The lit border round the screen already
// says who has control, so the chip does not. How far he is fills the ring round his eye. Why, and what comes next, stand
// on a card that a press opens for a few seconds: a survivor led all day looks at this line all day.

import { TICK_RATE } from "../../../shared/coords.ts";
import { BitReader } from "../../../shared/net/codec.ts";
import { EE_OP_STOP, readEeNews, type EeGuide, type EeNews } from "../../../shared/net/ee.ts";
import { CMD_EE, EE_END_ARRIVED, EE_END_OWN, SESSION_ALIVE } from "../../../shared/net/protocol.ts";
import { MF_LED } from "../../../shared/sim/character.ts";
import { KEY_EE, type EeTold, type LED } from "../led-load.ts";
import type { ClientSession } from "../session.ts";
import { K_BUTTON, fitText, lineHeight, textWidth, wrapText } from "../ui/nodes.ts";
import { S_BANNER, S_HUD_HIT, addStyles } from "../ui/style.ts";
import { CHIP, controlCard, controlChip, controlFrame } from "./ee-glass.ts";

export const KEY_EE_FRAME = KEY_EE + 2, KEY_EE_STOP = KEY_EE + 20;
/** What goes with his words, as metres left or goods stored; the keys that take over; and the press that opens the card. */
export const KEY_EE_FACT = KEY_EE + 21, KEY_EE_ACTION = KEY_EE + 22, KEY_EE_WHY = KEY_EE + 23;
/** The card's glass, then a label and its words by turns. */
export const KEY_EE_CARD = KEY_EE + 24;
export const EE_FADE_MS = 300, EE_RED_MS = 1000;
/** How long the keys that take over are named when a lead starts, and how long a card stays open. */
export const EE_HINT_MS = 5000, EE_CARD_MS = 9000;
const WHY_SECONDS = 10;
const SAY = addStyles([
  { fill: 0, ink: 0xffffff, font: 14, align: 0, shadow: false, sans: true },
  { fill: 0, ink: 0x9cc8e4, font: 13, align: 0, shadow: false, sans: true },
  { fill: 0, ink: 0xffc5ba, font: 14, align: 0, shadow: false, sans: true },
  { fill: 0, ink: 0xd6f1ff, font: 12, align: 1, shadow: true, sans: true },
  { fill: 0, ink: 0x7fb4d4, font: 12, align: 0, shadow: false, sans: true },
  { fill: 0, ink: 0xeef9ff, font: 12, align: 0, shadow: false, sans: true },
]);
const FACT = SAY + 1, ALERT = SAY + 2, HINT = SAY + 3, LABEL = SAY + 4, WORDS = SAY + 5;
/** Where his words start, right of the eye; the widest the line gets; and a card's row and label column. */
const INSET = 34, WIDEST = 340, ROW = 17, COLUMN = 53;
/** The line keeps its width this long after its words got shorter: it must not breathe with every metre. */
const HOLD_MS = 3000;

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
  /** The line as drawn: his words, what goes with them, and how far he is, 0 to 1, or -1 for no count. */
  say = "";
  fact = "";
  done = -1;
  device = -1;
  kind = -1;
  trouble = false;
  /** When this lead, or play with this device, began, and when the card was opened. */
  since = 0;
  opened = -Infinity;
  /** The line's width, and when its words last needed all of it. */
  wide = 0;
  filled = 0;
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

/** "12 / 40" as a part of one, or -1 for words that count nothing. */
function part(words: string | undefined): number {
  const n = words?.match(/^(\d+) ?\/ ?(\d+)$/);
  return n && +n[2]! > 0 ? Math.min(1, +n[1]! / +n[2]!) : -1;
}

/** The card's rows: what the line does not say already, and nothing twice. */
function details(g: EeGuide, say: string): [string, string][] {
  const told = new Set([say, g.project === say ? "" : say.replace(/^To /, "")]), rows: [string, string][] = [];
  const add = (label: string, ...words: string[]) => {
    const fresh = [...new Set(words)].filter((w) => w && !told.has(w));
    for (const w of fresh) told.add(w);
    if (fresh.length) rows.push([label, fresh.join(" · ")]);
  };
  const plan = g.plan;
  add("For", g.project, g.progress === g.project || plan?.waiting && g.progress.startsWith("Need ") ? "" : g.progress);
  if (plan) add("Now", plan.now, plan.minutes ? "~" + plan.minutes + " min" : "");
  add("Next", g.next);
  if (plan) add("Waiting", plan.waiting);
  add("Why", g.reason);
  // Group all three decisions under one heading. At most six labels and
  // nine lines (including the second line of Why) fit below the emote keys.
  const historyAt = rows.length;
  for (const old of g.history.slice(0, 3)) add(rows.length === historyAt ? "Earlier" : "", old);
  return rows;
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
    if (kind !== b.kind || device !== b.device) b.since = now;
    if (kind !== b.kind) (b.opened = -Infinity), (b.wide = 0);
    b.told = told;
    b.kind = kind;
    b.device = device;
    b.trouble = ended > EE_END_ARRIVED;
    b.action = b.fact = "";
    b.done = -1;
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
      // He says what he is at first, and the newest figure last.
      const words = b.task.split(" · ");
      b.say = words[0]!.replace(/^(?=-?\d+, -?\d+$)/, "To ") || b.title;
      if (words.length > 1) b.fact = words.at(-1)!.replace(/^(\d{4,}) m$/, (_, n) => (+n / 1000).toFixed(1) + " km");
      b.done = part(progress || pilot?.guide?.progress);
      // The ring shows a count. The line does not repeat it.
      if (part(b.fact) >= 0) b.fact = "";
    } else {
      const last = job && !job.runs && job.why === told!.why;
      const did = last ? ` · ${job.trips} ${job.trips === 1 ? "trip" : "trips"}, ${job.stored.toLocaleString("en-US")} stored` : "";
      b.title = ended === EE_END_ARRIVED ? "Sir. EE has arrived" : "Sir. EE stopped";
      b.task = told!.why + did;
      if (ended === EE_END_ARRIVED && work?.note) {
        b.title = "Sir. EE finished work";
        b.task = work.note;
      }
      b.say = b.title;
    }
    m.ee = [b.title, b.task, b.action].filter(Boolean).join(" · ");
  },
  frame(f, m) {
    const b = borderOf(m);
    if (b.level > .003) controlFrame(f, KEY_EE_FRAME, b.level, b.red > 0, b.now / 1000, b.device === 2);
  },
  build(f, m, at) {
    if (!m.ee) return;
    const b = borderOf(m), touch = b.device === 2, active = b.kind === 1;
    const left = at.left, right = at.right, plan = at.touch;
    let y = Math.max(f.top + 14, m.compassBottom + 6);
    if (m.restart || m.banner) y = Math.max(y, at.drop + (m.restart ? 132 : 70 + lineHeight(S_BANNER)));
    const beside = plan ? plan.topEnd + 3 * plan.vitalPitch : left + 340;
    const limit = at.options.minimap ? at.mapX - 8 : right;
    const centre = (left + right) / 2;
    let room = 2 * Math.min(centre - beside, limit - centre);
    // Too little between the vitals and the corner map for a few words: it goes under them.
    if (room < 240) {
      y = Math.max(y, plan ? plan.under + 8 : f.top + 76);
      room = right - left;
      if (y < at.mapY + at.MAP && at.options.minimap) room = Math.min(room, 2 * (limit - centre));
      if (room < 240) {
        y = Math.max(y, at.mapY + at.MAP + 8);
        room = right - left;
      }
    }
    const red = b.trouble && (!active || b.red > 0), ink = red ? ALERT : SAY, cap = Math.min(room, WIDEST);

    if (!active) {
      // It stopped or arrived: for a few seconds the whole reason, on as many lines as that takes.
      const why: string[] = [];
      if (b.task) wrapText(b.task, cap - INSET - 14, FACT, why);
      if (why.length > 3) why.length = 3;
      const w = Math.min(cap, INSET + 16 + Math.ceil(Math.max(textWidth(b.say, ink), ...why.map((l) => textWidth(l, FACT)))));
      const h = CHIP + (why.length ? 3 + ROW * why.length : 0), x = f.snap(centre - w / 2);
      controlChip(f, KEY_EE, x, y, w, h, red, false, -1);
      f.text(KEY_EE + 1, x + INSET, y + (why.length ? 6 : (CHIP - lineHeight(ink)) / 2), w - INSET - 12, ink, fitText(b.say, w - INSET - 12, ink)).label = m.ee;
      why.forEach((l, i) => f.text(KEY_EE_CARD + 1 + i, x + INSET, y + 26 + ROW * i, w - INSET - 12, FACT, l));
      if (plan && y + h > plan.under) plan.under = y + h;
      return;
    }

    const guide = eeNews(b.told).pilot?.guide, card = guide ? details(guide, b.say) : [];
    const open = card.length > 0 && b.now - b.opened < EE_CARD_MS;
    const fact = b.fact ? Math.ceil(textWidth(b.fact, FACT)) + 8 : 0;
    // A thumb gets its full size round the small glyph, and the words end where that starts.
    const grip = touch ? Math.max(CHIP, 44 / f.unit) : CHIP, end = (CHIP + grip) / 2 + 6;
    const need = INSET + Math.ceil(textWidth(b.say, ink)) + fact + end;
    if (need >= b.wide) b.filled = b.now;
    if (need >= b.wide || b.now - b.filled > HOLD_MS) b.wide = need;
    const w = Math.min(cap, b.wide), x = f.snap(centre - w / 2), across = open ? Math.min(room, Math.max(w, 318)) : w;
    // The expanded corner chart can be much larger than the minimap, especially on a phone.
    const map = m.mapBox;
    if (m.mapSeen >= m.frames - 1 && map.size <= 296 && map.x + map.size > f.width * .75 &&
        centre + across / 2 > map.x && y < map.y + map.size) y = map.y + map.size + 8;

    controlChip(f, KEY_EE, x, y, w, CHIP, red, true, b.done);
    const space = w - INSET - end, beyond = space - fact >= 70 ? fact : 0, say = fitText(b.say, space - beyond, ink);
    const sayW = Math.min(space - beyond, Math.ceil(textWidth(say, ink)));
    f.text(KEY_EE + 1, x + INSET, y + (CHIP - lineHeight(ink)) / 2, sayW, ink, say).label = m.ee;
    if (beyond) f.text(KEY_EE_FACT, x + INSET + sayW + 8, y + (CHIP - lineHeight(FACT)) / 2, fact - 8, FACT, b.fact);

    const up = y - (grip - CHIP) / 2, stopX = Math.min(x + w - (CHIP + grip) / 2, f.width - grip);
    if (card.length) {
      const why = f.add(KEY_EE_WHY, K_BUTTON, x, up, stopX - x, grip, S_HUD_HIT);
      why.label = open ? "Hide details" : "Why this?";
      why.interactive = true;
    }
    const stop = f.add(KEY_EE_STOP, K_BUTTON, stopX, up, grip, grip, S_HUD_HIT);
    stop.interactive = stop.round = true;
    stop.label = "Stop Sir. EE";

    let foot = y + CHIP;
    if (open) {
      const cx = f.snap(centre - across / 2), words = across - COLUMN - 26;
      const lines: [string, string][] = [];
      for (const [label, text] of card) {
        const out: string[] = [];
        wrapText(text, words, WORDS, out);
        // The reason may take a second line. A name is cut.
        if (label !== "Why" || out.length > 2) out.splice(0, Infinity, ...(label === "Why" ? [out[0]!, fitText(out.slice(1).join(" "), words, WORDS)] : [fitText(text, words, WORDS)]));
        out.forEach((l, i) => lines.push([i ? "" : label, l]));
      }
      const h = 15 + ROW * lines.length;
      controlCard(f, KEY_EE_CARD, cx, foot + 5, across, h);
      let key = KEY_EE_CARD + 1;
      lines.forEach(([label, text], i) => {
        const ly = foot + 12 + ROW * i;
        if (label) f.text(key++, cx + 13, ly, COLUMN, LABEL, label);
        f.text(key++, cx + 13 + COLUMN, ly, words, WORDS, text);
      });
      foot += 5 + h;
    }
    // On a phone the chat log starts just under the tools and any chip below them.
    if (plan) plan.under = Math.max(plan.under, up + grip, foot);
    if (touch) return;
    const shown = open ? 1 : Math.min(1, (b.since + EE_HINT_MS - b.now) / 600);
    if (shown > 0) f.text(KEY_EE_ACTION, centre - 110, foot + 4, 220, HINT, b.action).alpha = shown;
  },
  press(key, m) {
    const b = borderOf(m);
    if (b.kind !== 1) return false;
    if (key === KEY_EE_WHY) {
      b.opened = b.now - b.opened < EE_CARD_MS ? -Infinity : b.now;
      return true;
    }
    if (key !== KEY_EE_STOP || !b.session) return false;
    b.session.command(CMD_EE, (w) => w.bits(EE_OP_STOP, 4));
    return true;
  },
};
