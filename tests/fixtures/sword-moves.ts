// Sword play for the tests of its rules (shared/sim/wield-late.ts). The game's Rex has every move
// (content/creatures/rex.ts). Here are a Rex with the string alone and its old spin for a second attack, a registry
// for each set of moves, and one whose Rex has no moves at all.

import { CORE_CONTENT } from "../../content/core.ts";
import { REX_MOVES } from "../../content/creatures/rex.ts";
import type { CreatureAttackDef, Def, WieldMovesDef } from "../../shared/content/defs.ts";
import { compileContent, type Registry } from "../../shared/content/registry.ts";

/** Every move, as the game's Rex has them: the string, the sweep with its crescent, the toss and the guard. */
export { REX_MOVES };

/** The string and no sweep, toss or guard. Secondary is then the wield's own second attack. */
export const REX_SLICES: WieldMovesDef = { rest: REX_MOVES.rest, string: REX_MOVES.string, recover: REX_MOVES.recover };

const blow = (name: string, clip: string, ticks: number, lands: number, through: number, more: Partial<CreatureAttackDef> = {}): CreatureAttackDef =>
  ({ name, clip, socket: "grip", radius: 1, reach: 14, damage: 120, type: "melee", ticks, lands, through, stamina: 15, knockback: 3, ...more });
/** A wield's two plain attacks, for a Rex whose moves do not stand in for them: the first cut's clip, and a spin all round. */
export const CHOP = blow("Slice", "sword_slice_1_l", 40, 9, 12);
export const SPIN = blow("Spin", "sword_spin", 91, 32, 67, { stamina: 120, cooldown: 300, braced: true, knockback: 10 });

/** The core content with `moves` on the Rex's wield, or with none for `null`: a wield of two plain attacks. */
export function withMoves(moves: WieldMovesDef | null = REX_MOVES): Def[] {
  return CORE_CONTENT.map((d) => {
    if (d.type !== "species" || d.id !== "core:rex" || !d.wields) return d;
    const { moves: _, ...wield } = d.wields[0]!;
    return { ...d, wields: [moves ? { ...wield, moves, ...(moves.sweep ? {} : { secondary: SPIN }) } : { ...wield, primary: CHOP, secondary: SPIN }] };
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
