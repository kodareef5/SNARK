// Sword play on the HUD (planning/workstreams/greatsword.md, "Second pass: keys and HUD"). Under the crosshair, a bar
// for the move a ridden wielder is in: a cut's with the window a press chains in, a wind-up's with its glints, and a
// word for what the rider's timing earned. Also what a finger's buttons say, and the prompt's words for each device.
// It comes with the sword's late code (heavy-late.ts) and hands itself to the action widget as it loads (SWORD_HUD).

import type { WieldFacet } from "../../../shared/content/creature-combat.ts";
import type { CreatureGroundActions } from "../../../shared/content/defs.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { ACT_COOL, ACT_DRAW, ACT_HOLD, ACT_RELOAD, ACT_SWING } from "../../../shared/sim/weapon.ts";
import { CUT_JOINED, GUARD_BLOCKED, GUARD_PARRIED, HEIGHT_HIGH, HEIGHT_LOW, LOWER_GUARD, POWER_FULL, POWER_HEIGHT_SHIFT, POWER_PERFECT, POWER_QUEUED, POWER_SPOILED, POWER_STEP, RECOVER_RECOIL, RECOVER_REEL, RECOVER_THROWN } from "../../../shared/sim/wield.ts";
import type { HudModel } from "../hud.ts";
import type { ClientSession } from "../session.ts";
import { K_BAR, K_PANEL, textWidth, type UiFrame } from "../ui/nodes.ts";
import { ICE, glass } from "../ui/skin.ts";
import { S_ICE, S_OXYGEN, S_PROMPT, S_TEXT, addStyles } from "../ui/style.ts";
import { KEY_SWORD, SWORD_HUD, SWORD_KEYS, type ActionModel } from "./action.ts";
import type { HudLayout } from "./widget.ts";

/** The panel's keys from KEY_SWORD: its glass, its two words, its bar and the bar's two lines. Then four to a marked span. */
const MARKS = 6;
/** The most spans a bar marks. */
const SPANS = (SWORD_KEYS - MARKS) / 4;

/** What a word beside the move's name says of the rider's timing. */
const TONE_PLAIN = 0, TONE_GOOD = 1, TONE_BAD = 2;
const GOOD = 0x9cf29a, BAD = 0xf2a477, WHITE = 0xffffff;
/** A word set to the right, by its TONE_: in the HUD's pale ink, the good ink and the warning's. */
const S_WORD = addStyles([0xe8f8ff, GOOD, BAD].map((ink) => ({ fill: 0, ink, font: 13, align: 2, shadow: true, sans: true })));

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
  /** The cut last filled: its step, its ticks, its press flags, where its bar stood, what a press earned and where. */
  step: number;
  ticks: number;
  flags: number;
  head: number;
  earned: number;
  at: number;
}

const make = (): SwordModel => ({
  on: false, touch: ["", "", "", ""], title: "", word: "", tone: TONE_PLAIN, value: -1, span: new Float32Array(SPANS * 2), spans: 0, join: -1, press: -1,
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
  sw.value = sw.join = sw.press = -1;
  sw.spans = 0;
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
      if (loop.glints) for (let g = full + loop.glints[0]!; g < most; g += loop.glintEvery || most) mark(sw, (g - 1) / most, (g - 1 + sweep.glint) / most);
    } else if (act === ACT_RELOAD && second) {
      sw.title = second.name;
      sw.value = head / second.ticks;
      if (sweep && p & POWER_PERFECT) {
        sw.word = EARNED[PERFECT]!;
        sw.tone = TONE_GOOD;
      } else if (sweep && !(p & POWER_FULL)) sw.word = "Quick";
    } else if (act === ACT_HOLD && w.guard) {
      // The server says in the height bits what a blow on the guard came to.
      sw.title = "Guard";
      sw.word = height === GUARD_PARRIED ? "Parry" : height === GUARD_BLOCKED ? "Blocked" : "";
      if (height === GUARD_PARRIED) sw.tone = TONE_GOOD;
    } else if (act === ACT_COOL && RECOVERS[step]) {
      // Thrown from a guard is a guard broken; thrown from a cut is a blow parried.
      sw.title = step === RECOVER_THROWN && height === LOWER_GUARD ? "Guard broken" : RECOVERS[step]!;
      sw.value = head / w.recover[step]!.ticks;
    }
  }
  if (second && b.creatureCooldown > 0) m.ammo = `${second.name} in ${Math.ceil(b.creatureCooldown / TICK_RATE)} s`;
  return true;
}

/** The bar's width and height, the panel's edge, and a mark's line. */
const WIDE = 200, BAR = 8, PAD = 8, RULE = 2;
/**
 * How far under the crosshair the panel's top is, which is under the prompt's two lines. By touch the prompt's pill and
 * the thumb's cluster have that place on a phone, so there the panel's foot is this far over the crosshair.
 */
const UNDER = 56, OVER = 44;

function box(f: UiFrame, key: number, x: number, y: number, w: number, h: number, tint: number, alpha = 1): void {
  const n = f.add(key, K_PANEL, x, y, w, h, S_ICE);
  n.tint = tint;
  n.alpha = alpha;
}

function build(f: UiFrame, m: HudModel, at: HudLayout): void {
  const sw = m.sword;
  if (!sw?.on || !sw.title || !m.crosshair) return;
  const { W, H } = at, w = Math.min(WIDE, W - 48), x = f.snap((W - w) / 2), bar = sw.value >= 0, tall = bar ? 40 : 24;
  const y = f.snap(at.touch ? H / 2 - OVER - tall : H / 2 + UNDER);
  glass(f, KEY_SWORD, x - PAD, y, w + PAD * 2, tall, 0.8);
  f.text(KEY_SWORD + 1, x, y + 3, w, S_TEXT, sw.title);
  if (sw.word) f.text(KEY_SWORD + 2, x, y + 3, w, S_WORD + sw.tone, sw.word);
  if (!bar) return;
  // Every mark starts and ends on a whole pixel, and is a pixel wide at the least.
  const top = f.snap(y + 25), high = f.snap(BAR), rule = Math.max(1 / f.unit, f.snap(RULE)), thin = rule / 2, place = (share: number): number => f.snap(x + share * w);
  f.add(KEY_SWORD + 3, K_BAR, x, top, w, high, S_OXYGEN).value = Math.min(1, sw.value);
  for (let i = 0; i < sw.spans; i++) {
    // A frame about the span, so it reads over the bar's filled part and its empty one.
    const from = place(sw.span[i * 2]!), to = place(sw.span[i * 2 + 1]!), key = KEY_SWORD + MARKS + i * 4;
    box(f, key, from, top - rule, to - from, rule, WHITE, 0.9);
    box(f, key + 1, from, top + high, to - from, rule, WHITE, 0.9);
    box(f, key + 2, from, top, thin, high, WHITE, 0.9);
    box(f, key + 3, to - thin, top, thin, high, WHITE, 0.9);
  }
  if (sw.join >= 0) box(f, KEY_SWORD + 4, place(sw.join), top - rule, thin, high + rule * 2, ICE, 0.9);
  if (sw.press >= 0) box(f, KEY_SWORD + 5, place(sw.press) - thin, top - rule * 2, rule, high + rule * 4, sw.tone === TONE_BAD ? BAD : GOOD);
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
