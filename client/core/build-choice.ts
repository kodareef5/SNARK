// The piece build mode builds: an item, which may lie in the bag. The editor (build.ts) builds from it. A piece taken in
// hand, the bag's Place, the field menu's Build and a pick set it.

import type { Registry } from "../../shared/content/registry.ts";
import { CMD_SELECT } from "../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, type Inventory } from "../../shared/sim/items.ts";
import type { ClientSession } from "./session.ts";

/** The item being built, 0 for none, and the pieces chosen this session, newest first, six at most. */
export interface BuildChoice {
  item: number;
  readonly recent: number[];
}

export const makeBuildChoice = (): BuildChoice => ({ item: 0, recent: [] });

/** Builds `item` from now. A hand that holds anything else is emptied, so the hotbar lights no other piece. */
export function chooseBuild(choice: BuildChoice, session: ClientSession, item: number): void {
  const r = choice.recent, at = r.indexOf(item), inv = session.inventory;
  choice.item = item;
  // Out comes the same piece, or past six the oldest.
  r.splice(at < 0 ? 5 : at, 1);
  r.unshift(item);
  if (inv && session.held >= 0 && inv.item[inv.hotbar + session.held] !== item) session.command(CMD_SELECT, (w) => w.u8(255));
}

/** The first item carried that places a piece, or 0. A blueprint places nothing. */
export function firstPiece(reg: Registry, inv: Inventory | null): number {
  for (let s = 0; inv && s < inv.cap; s++) if (inv.count[s]! > 0 && !(inv.flags[s]! & FLAG_BLUEPRINT) && reg.places[inv.item[s]!]) return inv.item[s]!;
  return 0;
}
