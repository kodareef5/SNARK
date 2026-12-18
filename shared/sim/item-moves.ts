// Moving stacks between slots and inventories: the pure rules the server moves by, which a client replays to show a move
// before the server's answer (client/core/ui/moves.ts). Apart from items.ts, so that the first frame does not carry them.

import { CHARGED, FLAG_ON, fitsSlot, stackOf, type Inventory, type ItemTable } from "./items.ts";

/**
 * The spoil clock `at` as it is in an inventory that keeps things `to` times as long, coming from one that keeps them
 * `from` times: what it had left at `now` is scaled, and rounded down so that moving food never makes it fresher.
 */
export function carried(at: number, now: number, from: number, to: number): number {
  if (at === 0 || from === to || at <= now) return at;
  return Math.min(0xffffffff, now + Math.floor(((at - now) * to) / from));
}

/**
 * The clock the stack in slot `sa` of `a` has once it lies in `b`: scaled by how the two keep things, or, for a charge,
 * held full where `b` charges and run down from full where it leaves `a` that did. Within one inventory it stays as it is.
 */
export function clockMoved(a: Inventory, sa: number, b: Inventory, now: number, t: ItemTable): number {
  const at = a.spoilAt[sa]!;
  if (a === b) return at;
  const item = a.item[sa]!;
  if (at !== 0 && t.charge?.[item] === 1) return b.chargeFrom(a.charges ? CHARGED : at, now, t.spoilTicks[item]!);
  return carried(at, now, a.keep, b.keep);
}

/**
 * Moves up to `n` items (0 means the whole stack) into an empty slot or onto a matching stack. A whole stack moved onto a
 * different item swaps with it. Returns how many moved. 0 means the move was refused and nothing changed. `now` is needed
 * only between inventories that keep things for different times.
 */
export function moveSlot(a: Inventory, sa: number, b: Inventory, sb: number, n: number, t: ItemTable, now = 0): number {
  if (sa >= a.cap || sb >= b.cap || (a === b && sa === sb)) return 0;
  const item = a.item[sa]!;
  const have = a.count[sa]!;
  if (item === 0) return 0;
  if (n === 0 || n > have) n = have;
  const other = b.item[sb]!;
  // A weapon moved is no longer the thing in hand, so its attachment goes off (FLAG_ON).
  const flags = a.flags[sa]! & ~FLAG_ON;
  // An armor slot takes only its own kind of piece, and an item swapped back must fit its slot too.
  if (!fitsSlot(b, sb, item, t, flags) || (other !== 0 && (other !== item || b.flags[sb] !== flags) && !fitsSlot(a, sa, other, t, b.flags[sb]!))) return 0;
  const sp = clockMoved(a, sa, b, now, t);
  const ref = a.refOf(sa);
  const edition = a.editionOf(sa);
  const dye = a.dyeOf(sa);
  if (other === 0) {
    b.set(sb, item, n, a.quality[sa]!, a.dur[sa]!, sp, flags);
    // Both halves of a split stack are the one edition and dye.
    b.setStyle(sb, edition, dye);
    // A weapon moved whole keeps its rounds and attachment, and a one of a kind what it stands for.
    if (n === have) {
      b.setGear(sb, a.ammo[sa]!, a.loaded[sa]!, a.attach[sa]!);
      b.setRef(sb, ref);
    }
    a.remove(sa, n);
    return n;
  }
  if (joins(a, sa, b, sb, t)) {
    const fit = Math.min(n, stackOf(item, flags, t) - b.count[sb]!);
    if (fit <= 0) return 0;
    // The joined stack spoils as its older part would have.
    if (sp !== 0 && (b.spoilAt[sb] === 0 || sp < b.spoilAt[sb]!)) b.spoilAt[sb] = sp;
    b.count[sb] = b.count[sb]! + fit;
    b.touch(sb);
    a.remove(sa, fit);
    return fit;
  }
  if (n !== have) return 0;
  const q = a.quality[sa]!;
  const d = a.dur[sa]!;
  const ammo = a.ammo[sa]!;
  const loaded = a.loaded[sa]!;
  const attach = a.attach[sa]!;
  const otherRef = b.refOf(sb);
  const otherEdition = b.editionOf(sb);
  const otherDye = b.dyeOf(sb);
  a.set(sa, other, b.count[sb]!, b.quality[sb]!, b.dur[sb]!, clockMoved(b, sb, a, now, t), b.flags[sb]! & ~FLAG_ON);
  a.setGear(sa, b.ammo[sb]!, b.loaded[sb]!, b.attach[sb]!);
  a.setRef(sa, otherRef);
  a.setStyle(sa, otherEdition, otherDye);
  b.set(sb, item, have, q, d, sp, flags);
  b.setGear(sb, ammo, loaded, attach);
  b.setRef(sb, ref);
  b.setStyle(sb, edition, dye);
  return have;
}

/**
 * Whether the stack in slot `sa` of `a` joins the stack in slot `sb` of `b`: one item that stacks, at one quality, with the
 * same flags, edition and dye. A weapon switched on (FLAG_ON) never stacks, so that flag is left out.
 */
export function joins(a: Inventory, sa: number, b: Inventory, sb: number, t: ItemTable): boolean {
  const item = a.item[sa]!, flags = a.flags[sa]! & ~FLAG_ON;
  return item !== 0 && b.item[sb] === item && stackOf(item, flags, t) > 1 && b.quality[sb] === a.quality[sa] && b.flags[sb] === flags && b.sameStyle(sb, a, sa);
}

/**
 * Moves up to `n` items (0 means the whole stack) from slot `sa` of `a` into the bag of `b`: onto matching stacks first,
 * then into the first empty slots. Nothing swaps. Returns how many moved, 0 when nothing fit.
 */
export function placeAuto(a: Inventory, sa: number, b: Inventory, n: number, t: ItemTable, now = 0): number {
  if (sa >= a.cap || a.item[sa] === 0 || !b.accepts(a.item[sa]!, a.flags[sa]!, t)) return 0;
  if (n === 0 || n > a.count[sa]!) n = a.count[sa]!;
  const stack = stackOf(a.item[sa]!, a.flags[sa]!, t);
  let moved = 0;
  for (let s = 0; s < b.bag && moved < n; s++) if ((a !== b || s !== sa) && joins(a, sa, b, s, t)) moved += moveSlot(a, sa, b, s, n - moved, t, now);
  for (let s = 0; s < b.bag && moved < n; s++) if (b.item[s] === 0) moved += moveSlot(a, sa, b, s, Math.min(n - moved, stack), t, now);
  return moved;
}
