// Sword play on the HUD (planning/workstreams/greatsword.md, "Second pass: keys and HUD" and "the rider's view, the
// panel and rumble"). High in the middle, in the sky over the rider where a board's tricks are told, a glass panel for
// the move a ridden wielder is in: a cut's bar with the window a press chains in, a wind-up's with its glints, a guard's
// with its stamina and its parry, and a word for what the rider's timing earned. Also what a finger's buttons say, and
// the prompt's words for each device. It comes with the sword's late code (heavy-late.ts) and hands itself to the action
// widget as it loads (SWORD_HUD).

import type { WieldFacet } from "../../../shared/content/creature-combat.ts";
import type { CreatureGroundActions } from "../../../shared/content/defs.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { STAMINA_UNITS } from "../../../shared/sim/character.ts";
import { ACT_COOL, ACT_DRAW, ACT_HOLD, ACT_RELOAD, ACT_SWING } from "../../../shared/sim/weapon.ts";
import { CUT_JOINED, GUARD_BLOCKED, GUARD_PARRIED, HEIGHT_HIGH, HEIGHT_LOW, LOWER_GUARD, POWER_FULL, POWER_HEIGHT_SHIFT, POWER_PERFECT, POWER_QUEUED, POWER_SPOILED, POWER_STEP, RECOVER_RECOIL, RECOVER_REEL, RECOVER_THROWN } from "../../../shared/sim/wield.ts";
import type { HudModel } from "../hud.ts";
import type { ClientSession } from "../session.ts";
import { K_BAR, K_PANEL, textWidth, type UiFrame } from "../ui/nodes.ts";
import { S_HUD_HIT, S_ICE, S_PROMPT, addStyles } from "../ui/style.ts";
import { KEY_SWORD, SWORD_HUD, SWORD_KEYS, type ActionModel } from "./action.ts";
import type { HudLayout } from "./widget.ts";
// The rider's view while the mount wields comes with the panel, as both come with the sword's code.
import "../view/wield-view.ts";

/**
 * The panel's keys from KEY_SWORD: its glass, its two words, its bar's fill, the join and the press, the bar's track,
 * its head and the parry's window. Then one to a marked span.
 */
const MARKS = 9;
/** The most spans a bar marks. */
const SPANS = Math.min(8, SWORD_KEYS - MARKS);

/** What a word beside the move's name says of the rider's timing. */
const TONE_PLAIN = 0, TONE_GOOD = 1, TONE_BAD = 2;
const GOOD = 0x9cf29a, BAD = 0xf2a477, WHITE = 0xffffff, GOLD = 0xffd36a, ICE_TRACK = 0xa6e3f4;
/** A word set to the right, by its TONE_: in the HUD's pale ink, the good ink and the warning's. Then the bar's fill over its own track. */
const S_WORD = addStyles([0xe8f8ff, GOOD, BAD].map((ink) => ({ fill: 0, ink, font: 15, align: 2, shadow: true, sans: true })));
const S_FILL = addStyles([{ fill: 0, ink: 0x91d4ee, font: 13, align: 0, shadow: false }]);
const S_TITLE = addStyles([{ fill: 0, ink: 0xf1f8ff, font: 15, align: 0, shadow: true, sans: true }]);

/** What a press in a cut earned. */
const NONE = 0, TIMED = 1, EARLY = 2, LATE = 3, PERFECT = 4;
const EARNED = ["", "In time", "Early", "Late", "Perfect"];
const HEIGHTS = ["Middle", "High", "Low"];
const RECOVERS: Record<number, string> = { [RECOVER_RECOIL]: "Clash", [RECOVER_REEL]: "Staggered", [RECOVER_THROWN]: "Parried" };

/** What sword play shows of the rider's mount. The action widget's model holds one, made when the first is filled. */
export interface SwordModel {
  /** The rider's mount has its sword in its jaws. */
  on: boolean;
  /** What a finger's buttons say: the cut, the second attack, the toss, the guard. "" for a move the wield has not. */
  readonly touch: string[];
  /** The move it is in, "" for none, and the word beside it with its TONE_. */
  title: string;
  word: string;
  tone: number;
  /** How far along its bar the move is, 0 to 1. Under 0 there is no bar. */
  value: number;
  /** The bar's marked spans, the first `spans` of them: a start and an end each, as shares of the bar. */
  readonly span: Float32Array;
  spans: number;
  /** Lines across the bar: where the next cut starts or a wind-up is whole, and where the rider's press fell. Under 0 for none. */
  join: number;
  press: number;
  /** What a span is for: a cut's window (GOOD) or a wind-up's glint (GOLD). */
  ink: number;
  /** A guard's parry: the share of its window left, 0 to 1, or under 0 where it has none or it waits. */
  parry: number;
  /** The cut last filled: its step, its ticks, its press flags, where its bar stood, what a press earned and where. */
  step: number;
  ticks: number;
  flags: number;
  head: number;
  earned: number;
  at: number;
}

const make = (): SwordModel => ({
  on: false, touch: ["", "", "", ""], title: "", word: "", tone: TONE_PLAIN, value: -1, span: new Float32Array(SPANS * 2), spans: 0, join: -1, press: -1, ink: GOOD, parry: -1,
  step: 0, ticks: 0, flags: 0, head: 0, earned: NONE, at: -1,
});

function mark(sw: SwordModel, from: number, to: number): void {
  if (sw.spans >= SPANS) return;
  sw.span[sw.spans * 2] = from;
  sw.span[sw.spans * 2 + 1] = to;
  sw.spans++;
}

/**
 * Fills what the rider of a mount sees, from `c`, its wield's actions. False where the wield has no moves: the widget's
 * own lines stand then. A press or a release is seen on the tick after the one drawn, so each window is marked a tick
 * early: the rider is in time while the bar's end is inside the mark.
 */
function fill(m: ActionModel & { ammo: string }, s: ClientSession, c: CreatureGroundActions): boolean {
  const sw = (m.sword ??= make()), w = c.wield, second = c.secondary;
  sw.on = true;
  sw.touch[0] = c.primary?.name ?? "";
  sw.touch[1] = second?.name ?? "";
  sw.touch[2] = w?.toss ? "Toss" : "";
  sw.touch[3] = w?.guard ? "Guard" : "";
  sw.title = sw.word = "";
  sw.tone = TONE_PLAIN;
  sw.value = sw.join = sw.press = sw.parry = -1;
  sw.spans = 0;
  sw.ink = GOOD;
  if (!w) return false;
  const b = s.own, act = b.act, t = b.actTicks, p = b.creaturePower, step = p & POWER_STEP, height = (p >> POWER_HEIGHT_SHIFT) & 3;
  // The tick of the act that is drawn: the body is posed part of the way into its next tick (view/own-body.ts).
  const head = t + Math.max(0, Math.min(1, s.tickClock - s.simTick));
  const sweep = w.sweep, cut = act === ACT_SWING ? w.string[step - 1] : undefined;
  if (cut) {
    const press = w.string[step] ? cut.timing.press : undefined, ticks = cut.ticks;
    // A new cut: another step, or its ticks begun again. A correction may take a tick or two back.
    if (step !== sw.step || t < sw.ticks - 2) {
      // One that began on the join tick was chained in time, and says so until a press of its own is judged.
      sw.earned = !(height & CUT_JOINED) ? NONE : cut.perfect !== undefined && p & POWER_PERFECT ? PERFECT : TIMED;
      sw.at = -1;
      sw.flags = sw.head = 0;
    }
    const flags = p & (POWER_QUEUED | POWER_SPOILED);
    if (press && flags && !sw.flags) {
      // The step judged a press since the last frame. It fell where the bar stood then.
      const from = press[0] - 1, to = press[1];
      sw.earned = flags === POWER_QUEUED ? TIMED : flags === POWER_SPOILED ? EARLY : LATE;
      sw.at = sw.earned === TIMED ? Math.max(from, Math.min(to, sw.head)) : sw.earned === EARLY ? Math.min(from, sw.head) : Math.max(to, sw.head);
    } else if (sw.at < 0 && head > (press ? press[1] : cut.through)) sw.earned = NONE;
    sw.step = step;
    sw.ticks = t;
    sw.flags = flags;
    sw.head = head;
    sw.title = cut.name;
    sw.word = EARNED[sw.earned]!;
    sw.tone = sw.earned === EARLY || sw.earned === LATE ? TONE_BAD : TONE_GOOD;
    sw.value = head / ticks;
    if (press) {
      mark(sw, (press[0] - 1) / ticks, press[1] / ticks);
      sw.join = cut.timing.join! / ticks;
    }
    if (sw.at >= 0) sw.press = sw.at / ticks;
  } else {
    sw.step = 0;
    if (act === ACT_DRAW && sweep) {
      // The hold, to the tick it lets go by itself: a line where it is wound, and a mark over each glint.
      const full = sweep.wind.timing.frames, loop = sweep.wound.timing, most = sweep.most;
      sw.title = sweep.cut.name;
      sw.word = HEIGHTS[height === HEIGHT_HIGH || height === HEIGHT_LOW ? height : 0]!;
      sw.value = head / most;
      sw.join = full / most;
      sw.ink = GOLD;
      if (loop.glints) for (let g = full + loop.glints[0]!; g < most; g += loop.glintEvery || most) mark(sw, (g - 1) / most, (g - 1 + sweep.glint) / most);
    } else if (act === ACT_RELOAD && second) {
      sw.title = second.name;
      sw.value = head / second.ticks;
      if (sweep && p & POWER_PERFECT) {
        sw.word = EARNED[PERFECT]!;
        sw.tone = TONE_GOOD;
      } else if (sweep && !(p & POWER_FULL)) sw.word = "Quick";
    } else if (act === ACT_HOLD && w.guard) {
      // The server says in the height bits what a blow on the guard came to. The bar is the stamina it holds by, and
      // the parry's window runs down at its start while a blow there would be parried.
      const parry = w.guard.parry;
      sw.title = "Guard";
      sw.word = height === GUARD_PARRIED ? "Parry" : height === GUARD_BLOCKED ? "Blocked" : "";
      if (height === GUARD_PARRIED) sw.tone = TONE_GOOD;
      sw.value = b.stamina / Math.max(1, b.staminaMax * STAMINA_UNITS);
      if (parry && !height && b.creaturePrimaryCooldown <= 0 && head < parry.ticks) sw.parry = 1 - head / parry.ticks;
    } else if (act === ACT_COOL && RECOVERS[step]) {
      // Thrown from a guard is a guard broken; thrown from a cut is a blow parried.
      sw.title = step === RECOVER_THROWN && height === LOWER_GUARD ? "Guard broken" : RECOVERS[step]!;
      sw.value = head / w.recover[step]!.ticks;
    }
  }
  if (second && b.creatureCooldown > 0) m.ammo = `${second.name} in ${Math.ceil(b.creatureCooldown / TICK_RATE)} s`;
  return true;
}

/** The bar's width and height, the panel's edge, a line's width, and how far a span stands over the bar and a line past it. */
const WIDE = 280, BAR = 12, PAD = 12, RULE = 2, OVER = 3, PAST = 6;
/** The share of the bar the parry's window takes at its start while it runs. */
const PARRY_SHARE = 0.14;

function box(f: UiFrame, key: number, x: number, y: number, w: number, h: number, tint: number, alpha = 1): void {
  const n = f.add(key, K_PANEL, x, y, w, h, S_ICE);
  n.tint = tint;
  n.alpha = alpha;
}

/**
 * Where the panel's top is: in the sky over the rider, below the HUD's top row, where a board's tricks are told
 * (skate.ts). A phone on its side has no room there above its thumb's cluster, so there it stands under the top row.
 */
function swordTop(at: HudLayout): number {
  return at.touch && at.W > at.H ? at.top + 4 : Math.max(at.top + 70, Math.round(at.H * 0.16));
}

function build(f: UiFrame, m: HudModel, at: HudLayout): void {
  const sw = m.sword;
  if (!sw?.on || !sw.title || !m.crosshair) return;
  const { W } = at, w = Math.min(WIDE, W - 40), x = f.snap((W - w) / 2), bar = sw.value >= 0, tall = bar ? 52 : 30;
  const y = f.snap(swordTop(at));
  // The HUD's instrument glass (client/index.html), as the placement card has.
  f.add(KEY_SWORD, K_PANEL, x - PAD, y, w + PAD * 2, tall, S_HUD_HIT).panelClass = "instrument-glass";
  f.text(KEY_SWORD + 1, x, y + 5, w, S_TITLE, sw.title);
  if (sw.word) f.text(KEY_SWORD + 2, x, y + 5, w, S_WORD + sw.tone, sw.word);
  if (!bar) return;
  // Every mark starts and ends on a whole pixel, and is a pixel wide at the least.
  const top = f.snap(y + 31), high = f.snap(BAR), rule = Math.max(1 / f.unit, f.snap(RULE)), place = (share: number): number => f.snap(x + share * w);
  const value = Math.min(1, sw.value), head = place(value);
  box(f, KEY_SWORD + 6, x, top, w, high, ICE_TRACK, 0.22);
  f.add(KEY_SWORD + 3, K_BAR, x, top, w, high, S_FILL).value = value;
  for (let i = 0; i < sw.spans; i++) {
    // A block over the bar, brighter while the bar's end is in it: a press or a release now is in time.
    const from = sw.span[i * 2]!, to = sw.span[i * 2 + 1]!, inside = value >= from && value < to;
    box(f, KEY_SWORD + MARKS + i, place(from), top - OVER, Math.max(rule, place(to) - place(from)), high + OVER * 2, inside ? WHITE : sw.ink, inside ? 0.95 : 0.6);
  }
  if (sw.parry >= 0) box(f, KEY_SWORD + 8, x, top - OVER, Math.max(rule, f.snap(w * PARRY_SHARE * sw.parry)), high + OVER * 2, GOOD, 0.9);
  if (sw.join >= 0) box(f, KEY_SWORD + 4, f.snap(place(sw.join) - rule / 2), top - PAST, rule, high + PAST * 2, WHITE, 0.9);
  box(f, KEY_SWORD + 7, f.snap(head - rule / 2), top - 1, rule, high + 2, WHITE);
  if (sw.press >= 0) box(f, KEY_SWORD + 5, f.snap(place(sw.press) - rule), top - PAST - 2, rule * 2, high + PAST * 2 + 4, sw.tone === TONE_BAD ? BAD : GOOD);
}

/** The prompt's line (hud/prompt.ts), in units. */
const PROMPT_WIDE = 300;
/** Each device's names for the cut, the second attack, the toss, the guard, the saddle's pulse and the use key: keys, then a pad. */
const NAMES = [["LMB", "RMB", "R", "C", "G", "E"], ["RT", "LT", "X", "LB", "RB", "Y"]] as const;

/**
 * The prompt while a mount wields the thing called `label`: each move its wield has by the device's name for it, then
 * the saddle's pulse if it has one, then the key that drops the thing. A finger (device 2) is told only of the drop,
 * which its pill offers: its buttons say the moves. Words too long for the prompt's line put the drop on a second.
 */
export function wieldWords(wield: WieldFacet, label: string, pulse: boolean, device: number): string {
  if (device === 2) return `E drop the ${label}`;
  const k = NAMES[device]!, c = wield.actions, m = c.wield;
  const moves = [`${k[0]} ${(c.primary?.name ?? "bite").toLowerCase()}`];
  if (c.secondary) moves.push(`${m?.sweep ? "hold " : ""}${k[1]} ${c.secondary.name.toLowerCase()}`);
  if (m?.toss) moves.push(`${k[2]} toss`);
  if (m?.guard) moves.push(`hold ${k[3]} guard`);
  const first = moves.join("   "), last = `${pulse ? `${k[4]} plasma pulse   ` : ""}${k[5]} drop the ${label}`;
  return textWidth(`${first}   ${last}`, S_PROMPT) <= PROMPT_WIDE ? `${first}   ${last}` : `${first}\n${last}`;
}

SWORD_HUD.code = { fill, build };
