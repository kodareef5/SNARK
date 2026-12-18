import { expect, test } from "bun:test";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, CMD_OPEN, EVENT_GAINED, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, MF_ROOTED, MODE_SWIM } from "../../shared/sim/character.ts";
import { V_FOOD, V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { camp, creature, id, pilot, pond, ride, send, tame, until, use } from "../kit/kit.ts";

const species = "castoroides";

test("a wild Castoroides eats berries after knockout and bears live young", () => {
  const { h, ada, at, me } = camp({ items: { berry: 1 }, rules: { TamingSpeedMultiplier: 30 } });
  try {
    const { e, rec } = creature(h, species, { x: at.x, z: at.z + 2.5 });
    h.host.survival.add(rec, V_TORPOR, 351);
    h.run(100);
    expect(rec.out).toBe(true);
    h.host.survival.add(rec, V_FOOD, -21);
    use(h, ada, e);
    const berry = id("berry"), slot = ada.inventory!.item.indexOf(berry);
    expect(send(h, ada, CMD_MOVE, w => {
      w.bits(BOX_SELF, 1); w.varint(slot); w.bits(BOX_OPEN, 1); w.varint(0); w.u16(1); w.u16(berry);
    })).toBe(RESULT_OK);
    expect(until(h, () => rec.team === me.team, 2)).toBe(true);
    expect([rec.out, rec.inv!.total(berry)]).toEqual([false, 0]);
    expect(h.reg.breedEgg[rec.kind]).toBe(0);
    expect(h.reg.incubateTicks[rec.kind]).toBeGreaterThan(0);
    expect(h.reg.matureTicks[rec.kind]!).toBeGreaterThan(h.reg.incubateTicks[rec.kind]!);
  } finally { h.host.shutdown(); }
});

test("only wood in the beaver's own bag gets the 80% reduction", () => {
  const { h, ada, me } = camp({ items: { wood: 100, stone: 20 } });
  try {
    const { e, rec } = tame(h, ada, species);
    expect(send(h, ada, CMD_OPEN, w => w.u32(e))).toBe(RESULT_OK);
    const move = (name: string, from: number, to: number, slot: number) => {
      const item = id(name);
      const source = (from === BOX_SELF ? ada.inventory! : ada.open!.inventory).item.indexOf(item);
      expect(send(h, ada, CMD_MOVE, w => {
        w.bits(from, 1); w.varint(source); w.bits(to, 1); w.varint(slot); w.u16(0); w.u16(item);
      })).toBe(RESULT_OK);
    };
    move("wood", BOX_SELF, BOX_OPEN, 0);
    move("stone", BOX_SELF, BOX_OPEN, 1);
    h.run(200);
    expect(rec.carryWeight).toEqual([20, 300]);
    expect(ada.subject!.load).toBeCloseTo(20, 1);
    move("wood", BOX_OPEN, BOX_SELF, 0);
    h.run(200);
    expect([rec.carryWeight![0], me.carryWeight![0], me.inv!.total(id("wood"))]).toEqual([10, 50, 100]);
    expect(h.host.items.mint(rec, id("wood"), 1000)).toBe(1000);
    h.run(200);
    expect(rec.carryWeight![0]).toBeCloseTo(110);
    expect(h.world.ents.mflags[e]! & MF_ROOTED).toBe(0);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("the saddled Castoroides runs into the pond and swims with its rider", () => {
  const { h, ada } = camp({ place: pond() });
  try {
    const { e, rec } = tame(h, ada, species, { saddled: true });
    expect(h.reg.craftAt[rec.saddle]).toBe(id("smithy"));
    expect(h.reg.recipeOf[rec.saddle]).toEqual(Uint16Array.of(
      id("hide"), 290, id("fiber"), 200, id("ingot"), 100, id("thatch"), 180, id("paste"), 140,
    ));
    ride(h, ada, e);
    const p = pilot(h, ada);
    p.yaw = p.pitch = 0; p.moveZ = 1;
    expect(until(h, () => h.world.ents.mode[e] === MODE_SWIM, 5)).toBe(true);
    h.run(1800);
    expect(ada.driving).toBe(e);
    expect(h.world.ents.vz[e]).toBeCloseTo(7, 1);
  } finally { h.host.shutdown(); }
});

artTest.each(["tree", "palm"])("holding attack fells a %s over several bites and reports each wood gain", tree => {
  const first = new Uint32Array(17); first.fill(1, 11);
  const map = writeMap(flatMap(4, { nodes: [{ kinds: [`core:${tree}`], first, kind: new Uint8Array(1),
    x: Uint16Array.of(0), z: Uint16Array.of(5 * 1024), yaw: new Uint16Array(1) }] }));
  const { h, ada, me } = camp({ place: { map, at: () => ({ x: 128, z: 128 }) } });
  try {
    const { e, rec } = tame(h, ada, species, { saddled: true });
    ride(h, ada, e);
    const p = pilot(h, ada);
    p.pitch = 0;
    expect(until(h, () => h.world.ents.yaw[e] === 0, 2)).toBe(true);
    if (tree === "palm") {
      p.pitch = -.7;
      p.moveZ = 1;
      h.run(1000);
      p.moveZ = 0;
      expect(h.world.ents.z[e]).toBeGreaterThan(132);
    }
    const wood = id("wood"), bites = tree === "tree" ? 6 : 5;
    const gains = () => ada.events.filter(ev => ev.kind === EVENT_GAINED && ev.item === wood).map(ev => ev.amount ?? 0);
    const standing = () => ada.nodeField!.standing(10, 0);
    p.buttons = BTN_PRIMARY;
    expect(until(h, () => gains().length > 0, 1)).toBe(true);
    expect(standing()).toBe(id(tree));
    expect(h.host.harvest!.hits).toBe(1);
    const firstBite = rec.inv!.total(wood);
    expect(gains()).toEqual([firstBite]);
    expect(until(h, () => standing() === 0, 5)).toBe(true);
    p.buttons = 0;
    h.run(300);
    expect(h.host.harvest!.hits).toBe(bites);
    expect(gains()).toHaveLength(bites);
    const count = rec.inv!.total(wood);
    expect(count).toBeGreaterThan(firstBite);
    expect(count).toBeGreaterThan(rec.inv!.total(id("thatch")));
    expect(gains().reduce((sum, n) => sum + n, 0)).toBe(count);
    expect(h.host.items.inv(me).total(wood)).toBe(0);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

artTest("a provoked wild beaver closes to biting distance before it strikes", () => {
  const { h, ada, me, at } = camp();
  try {
    const { e } = creature(h, species, { x: at.x, z: at.z + 5 });
    const health = () => h.host.survival.value(me, V_HEALTH);
    const before = health();
    h.host.creatures.provoke(e, at.x, at.z, h.ent(ada));
    expect(until(h, () => health() < before, 5)).toBe(true);
    expect(h.host.combat.hits).toBe(1);
  } finally { h.host.shutdown(); }
});
