// Sword play for the tests of its rules (shared/sim/wield-late.ts). The game's Rex has the string of cuts and its old
// spin (content/creatures/rex.ts). Here are the moves it does not have yet, the sweep, the toss and the guard, built
// from its clips' timings, a registry whose Rex has them, and one whose Rex has no moves at all.

import { CORE_CONTENT } from "../../content/core.ts";
import { CRESCENT_TICK, GLINT_TICKS, REX_SWEEP, REX_SWORD, type RexSwordClip } from "../../content/creatures/rex-sword.ts";
import { REX_SLICES } from "../../content/creatures/rex.ts";
import type { Def, WieldCutDef, WieldMoveDef, WieldMovesDef } from "../../shared/content/defs.ts";
import { compileContent, type Registry } from "../../shared/content/registry.ts";

/** A move's two clips by the Rex's names, and its timing. */
const move = (name: RexSwordClip): WieldMoveDef => ({ clip: `${name}_l`, alternateClip: `${name}_r`, timing: REX_SWORD[name] });
const cut = (name: string, clip: RexSwordClip, damage: number, stamina: number, knockback: number, more: Partial<WieldCutDef> = {}): WieldCutDef =>
  ({ ...move(clip), name, radius: 1, reach: 14, damage, type: "melee", stamina, knockback, ...more });

/** The moves the game's Rex has: the string and no sweep, toss or guard. Secondary is then the wield's own second attack. */
export { REX_SLICES };

/** The plan's first numbers for every move: the Rex's string, the sweep with its crescent, the toss and the guard. */
export const REX_MOVES: WieldMovesDef = {
  ...REX_SLICES,
  sweep: {
    wind: move("sword_wind"), wound: move("sword_wound"), min: 12, glint: GLINT_TICKS, most: 150,
    cut: cut("Sweep", "sword_sweep", 150, 60, 10, { cooldown: 150 }),
    look: { high: 4, low: -14 }, lean: { high: REX_SWEEP.high.lean, low: REX_SWEEP.low.lean },
    quick: 0.7, perfect: 1.25,
    crescent: { at: CRESCENT_TICK, width: 6, radius: 0.8, speed: 30, reach: 15, damage: 60, type: "energy", knockback: 4 },
  },
  toss: { ...move("sword_toss"), stamina: 5 },
  guard: { ...move("sword_guard"), min: 6, most: 200, staminaPerSecond: 8, staminaPerDamage: 0.25, arc: 70, through: 0.2, parry: { ...move("sword_parry"), ticks: 8, cooldown: 45 } },
};

/** The core content with `moves` on the Rex's wield, or with none for `null`: a wield of two plain attacks. */
export function withMoves(moves: WieldMovesDef | null = REX_MOVES): Def[] {
  return CORE_CONTENT.map((d) => {
    if (d.type !== "species" || d.id !== "core:rex" || !d.wields) return d;
    const { moves: _, ...wield } = d.wields[0]!;
    return { ...d, wields: [moves ? { ...wield, moves } : wield] };
  });
}

const compiled = new Map<WieldMovesDef | null, Registry>();

/** The registry of `withMoves`, compiled once for each set of moves. Its ids and indices are the core's. */
export function movesRegistry(moves: WieldMovesDef | null = REX_MOVES): Registry {
  let made = compiled.get(moves);
  if (!made) {
    const { registry, errors } = compileContent(withMoves(moves));
    if (!registry) throw new Error(`the moves do not compile: ${errors.join("; ")}`);
    compiled.set(moves, (made = registry));
  }
  return made;
}
