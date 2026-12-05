// The tek workstation as ARK's Tek Replicator: it makes the smithy's, the fabricator's and the mortar's recipes besides
// its own, never a fire's, with no fuel; the engram and the level are still asked, and the client lists what the server takes.

import { expect, test } from "bun:test";
import { stationRecipes } from "../../client/core/ui/station.ts";
import { CORE_PACK } from "../../content/core.ts";
import { stationMakes, stationsMaking } from "../../shared/content/kinds/stations.ts";
import { compilePacks, type ContentPack } from "../../shared/content/packs.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { RESULT_DENIED, RESULT_INVALID, RESULT_OK, RESULT_SHORT } from "../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { flatGround } from "../fixtures/arena.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;
const [WORKSTATION, SMITHY, FABRICATOR, MORTAR, FORGE] = ["workstation", "smithy", "fabricator", "mortar", "forge"].map(id) as [number, number, number, number, number];
/** Every item made at a station, by the station its recipe names. */
const madeAt = (r: Registry): number[] => r.defs.flatMap((d, k) => (d?.type === "item" && r.craftAt[k] !== 0 ? [k] : []));

/** A Harness with ada joined, and one station of each kind of `kinds` placed in a row beside her, by kind. */
function workshop(kinds: readonly number[]) {
  const h = new Harness({}, 1, 60, { dev: true, startingCreatures: 0 }, reg);
  const s = h.join("ada");
  h.run(400);
  const at = flatGround(h, 30, 30);
  const me = h.host.records.byPid.get(h.client(s)!.pid)!;
  const stations = new Map(kinds.map((k, n) => [k, h.host.fixtures.ensure(h.world.structs.add(k, at.x + 2 + (n % 8) * 3, at.y + reg.halfY[k]!, at.z + 2 + Math.floor(n / 8) * 3, 0, me.team, reg.maxHp[k]!))]));
  return { h, me, stations };
}

test("the workstation makes as the smithy, the fabricator and the mortar; a fire or a thing that is no station is refused there", () => {
  expect([...reg.stationAlso[WORKSTATION]!]).toEqual([SMITHY, FABRICATOR, MORTAR]);
  expect([reg.stationAlso[SMITHY], reg.lights[WORKSTATION], reg.powered[WORKSTATION]]).toEqual([null, 0, 0]);
  const desk = (makesAs: unknown, more: Record<string, unknown> = {}): ContentPack => ({
    name: "test",
    requires: ["core"],
    defs: [{ id: "test:desk", type: "structure", class: "station", mesh: "box", color: 4, half: [0.5, 0.5, 0.5], hp: 1000, slots: 10, makesAs, ...more }],
  });
  const faults = (pack: ContentPack): string[] => compilePacks([CORE_PACK, pack]).errors;
  expect(faults(desk(["core:smithy", "core:fabricator_lit"]))).toEqual([]);
  expect(compilePacks([CORE_PACK, desk(["core:fabricator_lit"])]).registry!.stationAlso.at(-1)).toEqual(Uint16Array.of(FABRICATOR));
  expect(faults(desk(["core:forge"]))).toEqual(["test:desk: makesAs may not name core:forge, a fire"]);
  expect(faults(desk(["core:campfire_lit"]))).toEqual(["test:desk: makesAs may not name core:campfire, a fire"]);
  expect(faults(desk(["core:storage_box"]))).toEqual(["test:desk: makesAs names another station, not core:storage_box"]);
  expect(faults(desk(["test:desk"]))).toEqual(["test:desk: makesAs names another station, not test:desk"]);
  expect(faults(desk(["core:smithy", "core:smithy"]))).toEqual(["test:desk: makesAs names each station once"]);
  expect(faults(desk([]))).toEqual(["test:desk: only a station makes as others, and names at least one"]);
  expect(faults(desk(["core:smithy"], { class: "container" }))).toEqual(['test:desk: class structure/container may not declare "makesAs"']);
});

test("every smithy, fabricator and mortar recipe queues at the workstation with no fuel, a forge's never; the engram and the level are still asked", () => {
  const { h, me, stations } = workshop([WORKSTATION]);
  try {
    const desk = stations.get(WORKSTATION)!, inv = h.host.items.inv(desk), progression = h.host.progression;
    const takes = new Set([WORKSTATION, SMITHY, FABRICATOR, MORTAR]);
    const items = madeAt(reg);
    const own = items.filter((k) => takes.has(reg.craftAt[k]!));
    expect(own.filter((k) => reg.craftAt[k] === FORGE)).toEqual([]);
    expect(new Set(own.map((k) => reg.craftAt[k]))).toEqual(takes);
    expect(items.some((k) => reg.craftAt[k] === FORGE)).toBe(true);
    // Unknown, a fabricator recipe is refused for its engram; known, the boat's for its level; polymer is made and lands.
    const [polymer, boat] = [id("polymer"), id("boat_assembly")], engramOf = (k: number): number => reg.defs.findIndex((d) => d?.type === "engram" && d.item === reg.ids[k]);
    const stock = (k: number): void => {
      for (let i = 0; i + 1 < reg.recipeOf[k]!.length; i += 2) h.host.items.mint(desk, reg.recipeOf[k]![i]!, reg.recipeOf[k]![i + 1]!);
    };
    expect([reg.craftAt[boat], h.host.progression.level(me) < 54]).toEqual([FABRICATOR, true]);
    stock(polymer);
    expect(progression.craftAt(me, desk, polymer, 1)).toBe(RESULT_DENIED);
    me.engrams.push(engramOf(polymer), engramOf(boat));
    expect(progression.craftAt(me, desk, boat, 1)).toBe(RESULT_SHORT);
    expect(progression.craftAt(me, desk, polymer, 1)).toBe(RESULT_OK);
    h.run(2600);
    expect([inv.total(polymer), desk.jobs.length]).toEqual([1, 0]);
    me.xp = 1e9;
    // Every engram known: each of the four stations' recipes queues from what lies in the desk, and nothing else does.
    for (const k of reg.defs.keys()) if (reg.defs[k]?.type === "engram") me.engrams.push(k);
    for (const k of items) {
      desk.jobs.length = 0;
      if (!takes.has(reg.craftAt[k]!)) {
        expect([reg.ids[k], progression.craftAt(me, desk, k, 1)]).toEqual([reg.ids[k], RESULT_INVALID]);
        continue;
      }
      stock(k);
      expect([reg.ids[k], progression.craftAt(me, desk, k, 1)]).toEqual([reg.ids[k], RESULT_OK]);
    }
    desk.jobs.length = 0;
    // A blueprint is made where its recipe may be: a smithy's at the desk, a forge's not.
    const sword = own.find((k) => reg.craftAt[k] === SMITHY)!, ingot = items.find((k) => reg.craftAt[k] === FORGE)!;
    for (const [k, want] of [[sword, RESULT_OK], [ingot, RESULT_INVALID]] as const) {
      const slot = inv.free();
      h.host.items.mint(desk, k, 1, 0, 0, slot, "", FLAG_BLUEPRINT);
      for (let i = 0; i + 1 < reg.recipeOf[k]!.length; i += 2) h.host.items.mint(desk, reg.recipeOf[k]![i]!, reg.recipeOf[k]![i + 1]! * 4);
      expect([reg.ids[k], progression.craftBlueprint(me, desk, slot, 1)]).toEqual([reg.ids[k], want]);
      desk.jobs.length = 0;
    }
  } finally {
    h.host.shutdown();
  }
});

test("the client lists what the server makes, at every station for every recipe", () => {
  const kinds = reg.defs.flatMap((d, k) => (d?.type === "structure" && d.class === "station" ? [k] : []));
  const { h, me, stations } = workshop(kinds);
  try {
    const items = madeAt(reg);
    let made = 0;
    for (const s of kinds) {
      const listed = new Set(stationRecipes(reg, s));
      for (const k of items) {
        // A fire makes its fired recipes by itself, and lists them; nobody queues them.
        if (reg.firedAt[k] !== 0) continue;
        // Unknown engrams: refused for the engram where the station makes it, as no such station anywhere else.
        const server = h.host.progression.craftAt(me, stations.get(s)!, k, 1) !== RESULT_INVALID;
        const where = stationsMaking(reg, k).includes(reg.stationBase[s]!);
        expect([reg.ids[s], reg.ids[k], stationMakes(reg, s, k), listed.has(k), where]).toEqual([reg.ids[s], reg.ids[k], server, server, server]);
        if (server) made++;
      }
    }
    expect(made).toBeGreaterThan(items.length);
  } finally {
    h.host.shutdown();
  }
});
