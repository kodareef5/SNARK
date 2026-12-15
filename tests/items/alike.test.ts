// ARK's alternative ingredients: keratin stands for chitin and chitin for keratin (ItemDef.standsFor,
// shared/sim/alike.ts). The server counts and spends them together, and the client's counts say the same.

import { expect, test } from "bun:test";
import { ingredientLabel } from "../../client/core/ui/item-words.ts";
import { unitsIn } from "../../client/core/ui/station.ts";
import type { EntityRecord } from "../../server/records.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import type { Def, ItemDef, SpeciesDef } from "../../shared/content/defs.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { RESULT_OK, RESULT_SHORT } from "../../shared/net/protocol.ts";
import { canon, group, holds, shares } from "../../shared/sim/alike.ts";
import { camp, id } from "../kit/kit.ts";

test("Keratin and chitin are one material to a recipe, the named one spent first", () => {
  const { h, me, at } = camp({ host: { startingCreatures: 0 } });
  const { items, fixtures, progression } = h.host, reg = h.reg;
  const chitin = id("chitin"), keratin = id("keratin"), paste = id("paste"), stone = id("stone");
  // The group is told both ways, and counted under the name the other stands for.
  expect([[...reg.alike[chitin]!], [...reg.alike[keratin]!], reg.alike[stone]]).toEqual([[keratin], [chitin], null]);
  expect([canon(reg, keratin), canon(reg, chitin), canon(reg, stone)]).toEqual([chitin, chitin, stone]);
  expect([group(reg, keratin), group(reg, stone)]).toEqual([[keratin, chitin], [stone]]);
  expect(ingredientLabel(reg, chitin)).toBe("chitin or keratin");

  me.engrams.push(id("engram-paste"));
  const mortar = fixtures.ensure(h.world.structs.add(id("mortar"), at.x + 2, at.y + reg.halfY[id("mortar")]!, at.z, 0, me.team, 2000));
  const inv = items.inv(mortar), held = (...what: number[]) => what.map(k => inv.total(k));
  /** The mortar's queue runs out, a unit at a time, each paying for itself as it starts. */
  const finish = (station: EntityRecord) => {
    for (let i = 0; i < 500 && station.jobs.length; i++) {
      h.world.tick = Math.max(h.world.tick, station.jobs[0]!.doneAt);
      progression.due(station.pid, station.jobs[0]!.doneAt);
    }
  };

  // Keratin alone makes paste: the recipe names chitin, and the mortar holds none.
  items.mint(mortar, keratin, 12);
  items.mint(mortar, stone, 24);
  expect([holds(reg, inv, chitin), holds(reg, inv, keratin), unitsIn(reg, inv, paste)]).toEqual([12, 12, 3]);
  expect(progression.craftAt(me, mortar, paste, 3)).toBe(RESULT_OK);
  finish(mortar);
  expect(held(paste, keratin, chitin, stone)).toEqual([3, 0, 0, 0]);

  // Of a mix the chitin it names goes first, and keratin makes up the rest.
  items.mint(mortar, chitin, 2);
  items.mint(mortar, keratin, 7);
  items.mint(mortar, stone, 16);
  const parts: number[] = [];
  expect([shares(reg, inv, chitin, 4, parts), parts]).toEqual([true, [chitin, 2, keratin, 2]]);
  expect(progression.craftAt(me, mortar, paste, 2)).toBe(RESULT_OK);
  finish(mortar);
  expect(held(paste, keratin, chitin, stone)).toEqual([5, 1, 0, 0]);

  // Too little of both together is refused, and nothing is spent.
  items.mint(mortar, chitin, 2);
  items.mint(mortar, stone, 8);
  expect([shares(reg, inv, chitin, 4, parts), parts]).toEqual([false, []]);
  expect(progression.craftAt(me, mortar, paste, 1)).toBe(RESULT_SHORT);
  expect(held(paste, keratin, chitin, stone)).toEqual([5, 1, 2, 8]);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A recipe may not name an ingredient and what stands for it, and nothing stands for what itself stands in", () => {
  const thing = (o: Partial<ItemDef>): Def => ({ type: "item", class: "resource", id: "test:thing", stack: 1, ...o }) as Def;
  const both = thing({ craft: { needs: [{ item: "core:chitin", count: 1 }, { item: "core:keratin", count: 1 }], seconds: 1, xp: 1 } });
  expect(compileContent([...CORE_CONTENT, both]).errors).toContain("test:thing: its recipe names an ingredient and what stands for it");
  expect(compileContent([...CORE_CONTENT, thing({ standsFor: "core:keratin" })]).errors).toContain("test:thing: standsFor names another item, which stands for none");
});

test("Carbonemys, stegos and trikes give keratin, and trilobites chitin", () => {
  const { h } = camp({ host: { startingCreatures: 0 } });
  const gives = (species: string, item: string) => !!(h.reg.defs[id(species)] as SpeciesDef).drops?.some(d => d.item === "core:" + item);
  expect(["carbonemys", "stego", "trike"].map(s => gives(s, "keratin"))).toEqual([true, true, true]);
  expect([gives("trilobite", "chitin"), gives("trilobite", "keratin")]).toEqual([true, false]);
  h.host.shutdown();
});
