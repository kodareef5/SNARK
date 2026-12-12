import type { ItemTable } from "../../shared/sim/items.ts";
import type { EntityRecord } from "../records.ts";

interface Move {
  from: EntityRecord;
  slot: number;
  to: EntityRecord;
  count: number;
  target?: number;
}

interface Group {
  box: EntityRecord;
  total: number;
  slot: number;
  room: number;
  partial?: number;
}

// Only move plain stacks. A trip through the pack must never substitute a player's special item.
export function nextMove(boxes: EntityRecord[], table: ItemTable): Move | undefined {
  const groups = new Map<number, Group[]>();
  for (const box of boxes) {
    const inv = box.inv;
    if (!inv) continue;
    let empty = 0;
    const here = new Map<number, Group>();
    for (let i = 0; i < inv.bag; i++) {
      const item = inv.item[i]!, stack = table.stack[item]!;
      if (!item) {
        empty++;
        continue;
      }
      if (stack <= 1 || inv.flags[i] || inv.quality[i] || inv.editionOf(i) || inv.dyeOf(i)) continue;
      let group = here.get(item);
      if (!group) {
        group = { box, slot: i, total: 0, room: 0 };
        here.set(item, group);
      }
      const count = inv.count[i]!;
      group.total += count;
      if (count >= stack) continue;
      if (group.partial !== undefined) return { from: box, slot: i, to: box, target: group.partial, count: Math.min(count, group.room) };
      group.room = stack - count;
      group.partial = group.slot = i;
    }
    for (const [item, group] of here) {
      group.room += empty * table.stack[item]!;
      const list = groups.get(item);
      if (list) list.push(group);
      else groups.set(item, [group]);
    }
  }
  // Transfers always increase the larger holding. Stable ties prevent shuffling between boxes.
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => b.total - a.total || a.box.pid - b.box.pid);
    const src = group.at(-1)!;
    for (const dst of group) {
      if (dst === src || !dst.room) continue;
      return { from: src.box, slot: src.slot, to: dst.box, count: Math.min(dst.room, src.box.inv!.count[src.slot]!) };
    }
  }
}
