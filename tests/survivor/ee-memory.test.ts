import { expect, test } from "bun:test";
import { BitWriter } from "../../shared/net/codec.ts";
import { Inventory } from "../../shared/sim/items.ts";
import { EntityRecord } from "../../server/records.ts";
import { RecordCodec } from "../../server/persist/codec.ts";
import { savedId, savedAs } from "../../server/saved.ts";
import { firsts } from "../../server/ee/catalogue.ts";
import { preferenceWarning, resetDamagedPreferences } from "../../server/ee/memory.ts";
import { caughtBy } from "../../server/ee/ownership.ts";
import { contacts } from "../../server/ee/contacts.ts";
import { goals } from "../../server/ee/goals.ts";
import { settlements } from "../../server/ee/settlement.ts";
import { preferences } from "../../server/ee/guide.ts";
import { atlas } from "../../server/ee/atlas.ts";

const ids = Uint16Array.from({ length: 32 }, (_, i) => i);
function reload(me: EntityRecord) {
  const codec = new RecordCodec(ids, { runtime: ids, lost: new Map(), split: new Map() }, false);
  return codec.decode({ pid: me.pid, kind: me.kind, x: 1, y: 2, z: 3, yaw: 0, data: codec.encode(me).slice() })!;
}
function blob(text: string, version = 1) {
  const w = new BitWriter(50000);
  w.u8(version);
  w.string(text);
  return w.bytes().slice();
}

for (const name of ["goals", "settlements", "preferences", "contacts", "atlas", "turns", "wish", "collection"]) {
  test("malformed " + name + " loses only that optional list", () => {
    const id = savedId("ee_" + name);
    expect(savedAs(id)).toBeDefined();
    for (const data of [blob("[{}]"), blob("{"), blob("x".repeat(35000)), new Uint8Array([1, 42])]) {
      const me = new EntityRecord(123, 2);
      me.name = "Ada";
      me.own(caughtBy).pid = 999;
      me.inv = new Inventory(8, 8);
      me.inv.set(0, 3, 17, 0, 0, 0);
      if (name !== "collection") firsts.replace(me, [{ kind: "core:trike", best: 100 }]);
      me.extra.set(id, data);
      const copy = reload(reload(me));
      expect(copy.name).toBe("Ada");
      expect(copy.part(caughtBy)?.pid).toBe(999);
      expect(copy.inv!.total(3)).toBe(17);
      for (const book of [goals, settlements, preferences, contacts, atlas]) expect(book.list(copy)).toEqual([]);
      expect(firsts.list(copy).length).toBe(name === "collection" ? 0 : 1);
      expect(copy.extra.has(id)).toBeFalse();
      expect(!!preferenceWarning(copy)).toBe(name === "preferences");
      expect(resetDamagedPreferences(copy)).toBe(name === "preferences");
      expect(preferenceWarning(reload(copy))).toBe("");
    }
  });
}

test("a newer optional version round trips unchanged and cannot be overwritten", () => {
  const me = new EntityRecord(123, 2), id = savedId("ee_preferences");
  const bytes = blob("future", 2);
  me.extra.set(id, bytes);
  const copy = reload(me);
  expect(preferenceWarning(copy)).toContain("newer");
  expect(preferences.replace(copy, [])).toBeFalse();
  expect(resetDamagedPreferences(copy)).toBeFalse();
  expect(reload(copy).extra.get(id)).toEqual(bytes);
});
