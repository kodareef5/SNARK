import { expect, test } from "bun:test";
import { TURRET_MODELS } from "../../shared/content/turret-models.ts";
import { coreRegistry } from "../fixtures/world.ts";

test("each turret kit places its own model and uses its tier's crafting station", () => {
  const r = coreRegistry();
  const get = (id: string) => r.defs[r.index.get(id)!]!;
  for (const model of TURRET_MODELS) {
    const piece = get(model.id),
      kit = get(model.item),
      base = get("core:turret_" + model.tier);
    const standard = get("core:piece_turret_" + model.tier),
      unlock = get("core:engram-" + model.item.slice(5));
    if (
      piece.type !== "structure" ||
      base.type !== "structure" ||
      kit.type !== "item" ||
      standard.type !== "item" ||
      unlock.type !== "engram"
    )
      throw new Error(model.label);
    expect(kit.places).toEqual([model.id]);
    expect(kit.craft?.at).toBe("core:fabricator");
    expect(kit.craft?.seconds).toBe(standard.craft?.seconds);
    expect(piece.mount?.ammo).toBe(base.mount?.ammo);
    expect(piece.mount?.weapon).toBe(base.mount?.weapon);
    expect(piece.mount?.head).toBe(model.id + "_head");
    expect(piece.mount?.parked).toBe(model.id + "_head_off");
    expect(piece.mount?.light).toBe(model.id + "_light");
    expect(unlock.item).toBe(model.item);
    if (model.collection === "dockyard") continue;
    expect(unlock.requires).toEqual(["core:engram-piece_turret_" + model.tier]);
    expect(unlock.cost).toBe(0);
    const inputs = kit.craft!.needs.map((n) => n.item);
    if (model.tier === "heavy") expect(inputs).toContain("core:piece_turret_" + model.collection + "_auto");
  }
});
