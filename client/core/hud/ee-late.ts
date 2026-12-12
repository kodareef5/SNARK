// What the view wears while Sir. EE leads the body (planning/workstreams/sir-ee.md): a border of soft lights in his
// three colours that drift round the view's edges, a faint wash over all of it, and a chip at the top that says what he
// is doing and how to take the body back. For ten seconds after he stops for a reason of his own the chip says why, and
// what a job that stopped then did. It comes with the led body's code (led-late.ts).

import { TICK_RATE } from "../../../shared/coords.ts";
import { BitReader } from "../../../shared/net/codec.ts";
import { readEeNews, type EeNews } from "../../../shared/net/ee.ts";
import { EE_END_ARRIVED, EE_END_OWN, SESSION_ALIVE } from "../../../shared/net/protocol.ts";
import { MF_LED } from "../../../shared/sim/character.ts";
import { KEY_EE, type EeTold, type LED } from "../led-load.ts";
import { K_PANEL, fitText, lineHeight, textWidth } from "../ui/nodes.ts";
import { glass } from "../ui/skin.ts";
import { LENS_GLOW, S_BANNER, S_DARK, S_PROMPT, addStyles } from "../ui/style.ts";

/** His colours: cyan, violet and gold. Trouble is red. */
export const EE_CYAN = 0x35d6ff, EE_VIOLET = 0x9a6bff, EE_GOLD = 0xffc24d;
const INKS = [EE_CYAN, EE_VIOLET, EE_GOLD], RED = 0xff4a4a;
/** A light: a panel in its tint, whole in the middle of its ellipse and none at its rim (style.ts LENS_GLOW). */
const S_LIGHT = addStyles([{ fill: 0xffffffff, ink: 0, font: 13, align: 0, shadow: false, lens: LENS_GLOW }]);
/** The first node of the border: the wash, then the lights. The chip's glass and words are KEY_EE and the next. */
export const KEY_EE_WASH = KEY_EE + 2;
/** Lights by keys or a pad, and by touch. */
export const EE_LIGHTS = 14, EE_LIGHTS_TOUCH = 6;
/** Milliseconds the border takes to come and to go, and that it stays red after trouble. */
export const EE_FADE_MS = 300, EE_RED_MS = 1000;
/** Seconds the chip says why he stopped. */
const WHY_SECONDS = 10;
/** How much of the wash shows, and of a light of the rim and of one that reaches in, at their brightest. */
const WASH = 0.028, RIM = 0.85, BULGE = 0.55;
/** How far in the rim reaches, as a share of the view's shorter side. */
const RIM_DEEP = 0.075;
/** Units of glass round the chip's words, each side. */
const PAD = 12;
const TAU = Math.PI * 2;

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
  /** The frame's time, and the last one's. */
  now = 0;
  was = 0;
  /** The tick the last word of him came on, and what the chip was made of, so its words are made again only on a change. */
  told = -1;
  doing = "";
  device = -1;
  kind = -1;
  /** By touch: fewer lights. */
  touch = false;
  /** The chip's words without who leads, for a view too narrow for all of them; "" where there are none shorter. */
  lean = "";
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

/** A number from 0 to 1 that is light `i`'s own, the `k`th of them. */
const own = (i: number, k: number): number => {
  const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

export const EE_CHIP: NonNullable<(typeof LED)["chip"]> = {
  fill(m, c) {
    const s = c.session, b = borderOf(m), told = s.ee;
    const led = s.sessionState === SESSION_ALIVE && s.driving < 0 && (s.own.mflags & MF_LED) !== 0;
    const now = c.nowMs ?? b.now, dt = Math.max(0, Math.min(100, now - b.was));
    b.was = b.now = now;
    b.touch = c.frame?.device === 2;
    // A word that he stopped for a reason of his own turns the border red for a second.
    const ended = told ? told.bits >> 2 : EE_END_OWN, fresh = told !== null && told.at !== b.told;
    if (fresh) {
      b.told = told.at;
      b.red = ended > EE_END_ARRIVED ? EE_RED_MS : 0;
    }
    // The word may come a frame before the body's own flag does: the second is counted from the hand-back.
    if (!led) b.red = Math.max(0, b.red - dt);
    b.level = led || b.red > EE_FADE_MS ? Math.min(1, b.level + dt / EE_FADE_MS) : Math.max(0, b.level - dt / EE_FADE_MS);
    // The chip: while he leads, what he is doing and how to take over; for a while after he stopped or arrived, that.
    const why = !led && told !== null && ended !== EE_END_OWN && (s.tickClock - told.at) / TICK_RATE < WHY_SECONDS;
    const kind = led ? 1 : why ? 2 : 0, device = c.frame && c.frame.device !== 0 ? 1 : 0, doing = led ? (told?.doing ?? "") : "";
    if (kind === b.kind && device === b.device && doing === b.doing && !fresh) return;
    b.kind = kind;
    b.device = device;
    b.doing = doing;
    const over = device ? "move or jump takes over" : "W A S D or Space takes over";
    // A job that stopped with the lead adds what it did.
    const last = kind === 2 ? eeNews(told).job : null, job = last && !last.runs && last.why === told!.why ? last : null;
    const did = job ? ` · ${job.trips} ${job.trips === 1 ? "trip" : "trips"}, ${job.stored.toLocaleString("en-US")} stored` : "";
    m.ee = kind === 0 ? "" : kind === 2 ? (ended === EE_END_ARRIVED ? "Sir. EE has arrived" : `Sir. EE stopped: ${told!.why}${did}`) : `Sir. EE is leading · ${doing === "" ? "" : `${doing} · `}${over}`;
    b.lean = kind === 1 && doing !== "" ? `${doing} · ${over}` : "";
  },
  build(f, m, at) {
    const b = borderOf(m), W = at.W, H = at.H;
    if (b.level > 0.003) {
      const t = b.now / 1000, breath = 0.86 + 0.14 * Math.sin((t * TAU) / 4.2), red = b.red > 0;
      const wash = f.add(KEY_EE_WASH, K_PANEL, 0, 0, W, H, S_DARK);
      wash.tint = red ? RED : EE_VIOLET;
      wash.alpha = WASH * b.level;
      // The rim: long shallow lights that slide to and fro along an edge of their own, two an edge and one by touch, so
      // every edge is lit and its colour shifts. They are bright at the very edge and gone a little way in.
      const round = 2 * (W + H), n = b.touch ? EE_LIGHTS_TOUCH : EE_LIGHTS, rims = b.touch ? 4 : 8, unit = Math.min(W, H);
      for (let i = 0; i < rims; i++) {
        const e = i % 4, flat = (e & 1) === 0, L = flat ? W : H, far = e === 1 ? W : e === 2 ? H : 0;
        const on = L * (0.5 + 0.4 * Math.sin((t * TAU) / (17 + 12 * own(i, 1)) + TAU * own(i, 2))), long = L * (b.touch ? 1.3 : 0.85), deep = unit * RIM_DEEP;
        const node = flat ? f.add(KEY_EE_WASH + 1 + i, K_PANEL, on - long, far - deep, long * 2, deep * 2, S_LIGHT) : f.add(KEY_EE_WASH + 1 + i, K_PANEL, far - deep, on - long, deep * 2, long * 2, S_LIGHT);
        node.tint = red ? RED : INKS[(e * 2 + (i >> 2)) % 3]!;
        node.alpha = RIM * b.level * breath * (0.75 + 0.25 * Math.sin(t * (0.4 + 0.5 * own(i, 5)) + TAU * own(i, 6)));
      }
      // The rest are round, and go round the whole edge at their own pace, most one way and some the other, so they meet
      // and part. They reach further in than the rim. None changes its size, so the page lays nothing out again for them.
      for (let i = rims; i < n; i++) {
        const lap = (34 + 22 * own(i, 1)) * (i % 3 === 2 ? -1.5 : 1);
        let p = (((i - rims + 0.6 * own(i, 2)) / (n - rims) + t / lap) % 1) * round;
        if (p < 0) p += round;
        // Where it is: along the top, down the right, back along the foot, up the left.
        const cx = p < W ? p : p < W + H ? W : p < 2 * W + H ? 2 * W + H - p : 0;
        const cy = p < W ? 0 : p < W + H ? p - W : p < 2 * W + H ? H : round - p;
        const r = unit * (0.11 + 0.07 * own(i, 3));
        const node = f.add(KEY_EE_WASH + 1 + i, K_PANEL, cx - r, cy - r, r * 2, r * 2, S_LIGHT);
        node.tint = red ? RED : INKS[i % 3]!;
        node.alpha = BULGE * b.level * breath * (0.7 + 0.3 * Math.sin(t * (0.5 + 0.6 * own(i, 5)) + TAU * own(i, 6)));
      }
    }
    if (m.ee === "") return;
    // Under the compass, and under the banner and the restart's line where they show.
    const y = (m.restart !== "" ? 126 : m.banner !== "" ? 64 + lineHeight(S_BANNER) : Math.max(8, m.compassBottom)) + 6 + at.drop;
    // It keeps clear of the minimap beside it. A narrow view leaves out who leads, and cuts what is still too long.
    const beside = at.options.minimap && y < at.mapY + at.MAP ? 2 * (at.mapX - 8 - at.W / 2) : Infinity;
    const room = Math.max(60, Math.min(at.right - at.left, beside) - PAD * 2);
    let words = m.ee;
    if (b.lean !== "" && textWidth(words, S_PROMPT) > room) words = b.lean;
    if (textWidth(words, S_PROMPT) > room) words = fitText(words, room, S_PROMPT);
    const lh = lineHeight(S_PROMPT), w = textWidth(words, S_PROMPT) + PAD * 2;
    glass(f, KEY_EE, at.W / 2 - w / 2, y, w, lh + 10, 0.8);
    f.text(KEY_EE + 1, at.W / 2 - w / 2, y + 5, w, S_PROMPT, words);
  },
};
