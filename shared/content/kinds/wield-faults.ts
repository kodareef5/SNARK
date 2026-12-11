// The checks of sword play's content (CreatureWieldDef.moves). The page's build leaves them out (tools/page-script.ts
// serverChecked): what a page compiles is the server's content, which they were run on.

import { cutOf } from "../creature-combat.ts";
import type { CreatureAttackDef, CreatureWieldDef, SpeciesDef, WieldCutDef, WieldMoveDef } from "../defs.ts";

/**
 * What is wrong with the moves of wield `w` of species `d`. `attack` checks a cut as any attack, and says its own faults.
 *
 * - Every move names a clip for each side and lasts 2 to 250 ticks: a body's act ticks are a byte.
 * - A cut, a sweep and a toss end on the other side. Each re-grips by an odd count of half turns, after its blow and
 *   by its join.
 * - A cut that another follows may have a window, after its blow and before its join. The last cut and the sweep have none.
 * - A string has one to three cuts: its step is two bits.
 * - A sweep has min <= full < glint and most <= 250, and its crescent leaves within it.
 * - No cost and no factor of a blow is negative.
 *
 * A fault names the move by its clip.
 */
export function wieldMovesFaults(d: SpeciesDef, w: CreatureWieldDef, attack: (a: CreatureAttackDef | undefined) => void): string[] {
  const m = w.moves!, errors: string[] = [];
  const bad = (what: string | undefined): void => { errors.push(`${d.id}: wield ${what} is out of order`); };
  const span = (v: number, min: number): boolean => v >= min && v <= 250;
  // `how` is 0 for a move that stays on its side, 1 for one that crosses, 2 for a cut another follows.
  const move = (v: WieldMoveDef | undefined, how = 0): void => {
    const t = v?.timing, g = t?.regrip, p = t?.press, hit = t?.hit?.[1] ?? 0, join = t?.join;
    if (!(v?.clip && v.alternateClip && t && span(t.frames, 2) && (how > 0) === !!t.crosses && (how > 0) === !!(g && g.turns & 1)
      && (!g || (g.from > hit && g.to > g.from && g.to <= (join ?? t.frames - 1)))
      && (p ? how > 1 && p[0] > hit && p[1] >= p[0] && join! > p[1] && join! < t.frames : join === undefined))) bad(v?.clip);
  };
  const cut = (c: WieldCutDef, follows: boolean): void => {
    move(c, follows ? 2 : 1);
    if (c?.timing) attack(cutOf(w, c));
    if (c?.lift! < 0 || c?.perfect! < 0) bad(c.clip);
  };
  const string = m.string ?? [], s = m.sweep, g = m.guard;
  if (string.length < 1 || string.length > 3) bad("string");
  string.forEach((c, i) => cut(c, i < string.length - 1));
  move(m.rest);
  if (s) {
    cut(s.cut, false);
    move(s.wind);
    move(s.wound);
    const full = s.wind?.timing?.frames;
    const c = s.crescent;
    if (!(s.min >= 1 && s.min <= full && s.wound?.timing?.glints?.[0]! > 0 && s.glint >= 1 && s.most > full && s.most <= 250
      && s.quick >= 0 && s.perfect >= 0 && s.look?.low <= s.look?.high && (!c || (c.at >= 1 && c.at < s.cut?.timing?.frames && c.damage >= 0 && (c.fells === undefined || typeof c.fells === "boolean"))))) bad("sweep");
  }
  if (m.toss) {
    move(m.toss, 1);
    if (!(m.toss.stamina >= 0)) bad("toss");
  }
  if (g) {
    move(g);
    if (g.parry) move(g.parry);
    if (!(span(g.most, g.min) && g.min >= 1 && g.staminaPerSecond >= 0 && g.staminaPerDamage >= 0 && g.through >= 0 && g.through <= 1 && !(g.parry?.cooldown! > 1023))) bad("guard");
  }
  if (m.recover?.length !== 4 || m.recover.some(r => !span(r?.ticks, 1))) bad("recover");
  return errors;
}
