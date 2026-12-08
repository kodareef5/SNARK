// Sword play for the tests of its rules (shared/sim/wield-late.ts): the Rex's moves built from its clips' timings, and a
// registry whose Rex has them. The game's own Rex still chops and spins (content/creatures/rex.ts).

import { CORE_CONTENT } from "../../content/core.ts";
import { CRESCENT_TICK, GLINT_TICKS, REX_SWEEP, REX_SWORD, type RexSwordClip } from "../../content/creatures/rex-sword.ts";
import type { Def, WieldCutDef, WieldMoveDef, WieldMovesDef } from "../../shared/content/defs.ts";
import { compileContent, type Registry } from "../../shared/content/registry.ts";

/** A move's two clips by the Rex's names, and its timing. */
const move = (name: RexSwordClip): WieldMoveDef => ({ clip: `${name}_l`, alternateClip: `${name}_r`, timing: REX_SWORD[name] });
const cut = (name: string, clip: RexSwordClip, damage: number, stamina: number, knockback: number, more: Partial<WieldCutDef> = {}): WieldCutDef =>
  ({ ...move(clip), name, radius: 1, reach: 14, damage, type: "melee", stamina, knockback, ...more });

/** The plan's first numbers: slice, back cut and finisher, the sweep with its crescent, the toss and the guard. */
export const REX_MOVES: WieldMovesDef = {
  rest: move("sword_idle"),
  string: [
    cut("Slice", "sword_slice_1", 110, 15, 3),
    cut("Back cut", "sword_slice_2", 120, 15, 3),
    cut("Finisher", "sword_finish", 220, 30, 9, { radius: 1.2, stagger: true, lift: 6, perfect: 1.25 }),
  ],
  sweep: {
    wind: move("sword_wind"), wound: move("sword_wound"), min: 12, glint: GLINT_TICKS, most: 150,
    cut: cut("Sweep", "sword_sweep", 150, 60, 10, { cooldown: 150 }),
    look: { high: 4, low: -14 }, lean: { high: REX_SWEEP.high.lean, low: REX_SWEEP.low.lean },
    quick: 0.7, perfect: 1.25,
    crescent: { at: CRESCENT_TICK, width: 6, radius: 0.8, speed: 30, reach: 15, damage: 60, type: "energy", knockback: 4 },
  },
  toss: { ...move("sword_toss"), stamina: 5 },
  guard: { ...move("sword_guard"), min: 6, most: 200, staminaPerSecond: 8, staminaPerDamage: 0.25, arc: 70, through: 0.2, parry: { ...move("sword_parry"), ticks: 8, cooldown: 45 } },
  recover: [
    { ticks: 10 },
    { ticks: REX_SWORD.sword_recoil.frames, clip: "sword_recoil_l", alternateClip: "sword_recoil_r" },
    { ticks: REX_SWORD.sword_stagger.frames, clip: "sword_stagger_l", alternateClip: "sword_stagger_r" },
    { ticks: 50, clip: "sword_stagger_l", alternateClip: "sword_stagger_r" },
  ],
};

/** The moves a first stage may ship: the string and no sweep, toss or guard. Secondary is then the wield's own second attack. */
export const REX_SLICES: WieldMovesDef = { rest: REX_MOVES.rest, string: REX_MOVES.string, recover: REX_MOVES.recover };

/** The core content with `moves` on the Rex's wield, as a later lane will write them. */
export function withMoves(moves: WieldMovesDef = REX_MOVES): Def[] {
  return CORE_CONTENT.map((d) => (d.type === "species" && d.id === "core:rex" && d.wields ? { ...d, wields: [{ ...d.wields[0]!, moves }] } : d));
}

const compiled = new Map<WieldMovesDef, Registry>();

/** The registry of `withMoves`, compiled once for each set of moves. Its ids and indices are the core's. */
export function movesRegistry(moves: WieldMovesDef = REX_MOVES): Registry {
  let made = compiled.get(moves);
  if (!made) {
    const { registry, errors } = compileContent(withMoves(moves));
    if (!registry) throw new Error(`the moves do not compile: ${errors.join("; ")}`);
    compiled.set(moves, (made = registry));
  }
  return made;
}
