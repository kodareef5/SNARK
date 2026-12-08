// What the bag's action button does with a stack, and taking a stack in hand. Only the bag's late file imports this.

import type { ItemDef } from "../../shared/content/defs.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, CMD_SELECT } from "../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS, fitsSlot, type Inventory } from "../../shared/sim/items.ts";
import type { ClientSession } from "./session.ts";

/** The action button's word for the stack in own slot `slot`: what using it does. */
export function useLabel(reg: Registry, inv: Inventory, slot: number): string {
  const item = inv.item[slot]!, def = reg.defs[item] as ItemDef | null;
  if ((inv.flags[slot]! & FLAG_BLUEPRINT) !== 0) return "Craft";
  if (reg.places[item]) return "Place";
  if (reg.vehicleDeploy[item]) return "Assemble";
  if (reg.wearSlot[item]! >= 0 || reg.garmentSlot[item]! >= 0) return inv.armor >= 0 && slot >= inv.armor ? "Take off" : "Wear";
  if (def?.eat?.food) return "Eat";
  if (def?.eat?.water || def?.use?.holds) return "Drink";
  if (def?.tool || def?.weapon || def?.class === "weapon" || def?.class === "shield" || def?.class === "instrument") return "Hold";
  return "Use";
}

/**
 * Puts the stack in `slot` of `box` in hand. One on the hotbar is selected. Another moves to the first empty hotbar slot,
 * or with the hotbar full swaps with the held slot (the last slot if none is held), and is then selected: the server runs
 * a session's commands in order, so the move lands first. False where it cannot go.
 */
export function takeInHand(session: ClientSession, reg: Registry, box: number, slot: number): boolean {
  const inv = session.inventory, from = box === BOX_OPEN ? session.open?.inventory : inv;
  const item = from?.item[slot] ?? 0;
  if (!inv || !from || inv.hotbar < 0 || item === 0) return false;
  let at = from === inv && slot >= inv.hotbar && slot < inv.hotbar + HOTBAR_SLOTS ? slot - inv.hotbar : -1;
  if (at < 0) {
    for (let i = 0; i < HOTBAR_SLOTS && at < 0; i++) if (inv.item[inv.hotbar + i] === 0) at = i;
    // A box only taken from takes nothing back in a swap.
    if (at < 0 && box === BOX_OPEN && session.open?.takeOnly) return false;
    if (at < 0) at = session.held >= 0 ? session.held : HOTBAR_SLOTS - 1;
    const to = inv.hotbar + at;
    if (!fitsSlot(inv, to, item, reg, from.flags[slot]!)) return false;
    session.command(CMD_MOVE, (w) => (w.bits(box, 1), w.varint(slot), w.bits(BOX_SELF, 1), w.varint(to), w.u16(0), w.u16(item)));
  }
  if (session.held !== at) session.command(CMD_SELECT, (w) => w.u8(at));
  return true;
}
