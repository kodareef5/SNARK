import { expect, test } from "bun:test";
import { CARRY_PICK_UP, CARRY_THROW, CMD_CARRY, RESULT_OK } from "../../shared/net/protocol.ts";
import { MODE_FLYER } from "../../shared/sim/character.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { type Camp, camp, creature, id, look, pond, send, tame, until } from "../kit/kit.ts";

function strike({ h, at, me }: Camp): void {
  const { e } = creature(h, "ichthyornis", { x: at.x, z: at.z - 2 });
  const ents = h.world.ents, player = h.host.records.entOf.get(me.pid)!;
  ents.setPosition(e, ents.x[player]!, ents.y[player]! + .85, ents.z[player]! - .67);
  ents.yaw[e] = ents.pitch[e] = 0;
  ents.mode[e] = MODE_FLYER;
  h.host.creatures.mind.attack(e, player);
  h.host.combat.bite(e);
  expect(h.host.creatures.mind.targetOf(e)).toBe(-1);
}

test("a wild bird finds no food and knocks a pistol into a recoverable bag", () => {
  const site = camp({ gear: ["pistol"] });
  const { h, me, ada } = site;
  try {
    takeInHand(h, ada, id("pistol"));
    strike(site);
    expect(me.inv!.total(id("pistol"))).toBe(0);
    const bag = [...h.host.records.byPid.values()].find(r => r.kind === id("bag"));
    expect(bag?.inv?.total(id("pistol"))).toBe(1);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("a wild bird takes one meal on a hit and breaks off its attack", () => {
  const site = camp({ items: { meat: 3, stone: 4 } });
  const { h, me } = site;
  try {
    strike(site);
    expect(me.inv!.total(id("meat"))).toBe(2);
    expect(me.inv!.total(id("stone"))).toBe(4);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("a shoulder throw sends the bird to fish and brings back a single catch", () => {
  const { h, ada, at } = camp({ place: pond() });
  try {
    const { e, rec } = tame(h, ada, "ichthyornis", { at: { x: at.x, z: at.z + 1.2 } });
    const fish = creature(h, "coelacanth", { x: at.x, y: -.53, z: at.z + 14 });
    const ents = h.world.ents, player = h.ent(ada);
    expect(send(h, ada, CMD_CARRY, w => { w.u8(CARRY_PICK_UP); w.u32(e); })).toBe(RESULT_OK);
    expect(h.host.carry.held(e)).toBe(true);
    expect(ents.y[e]! - ents.y[player]!).toBeGreaterThan(1.3);
    look(h, ada, fish.e);
    expect(send(h, ada, CMD_CARRY, w => w.u8(CARRY_THROW))).toBe(RESULT_OK);
    expect(h.host.creatures.mind.targetOf(e)).toBe(fish.e);
    expect(ents.mode[e]).toBe(MODE_FLYER);
    expect(until(h, () => !h.host.records.entOf.has(fish.rec.pid), 8)).toBe(true);
    const prime = id("meat_fish_prime");
    expect(rec.inv!.total(prime)).toBeGreaterThan(0);
    expect(rec.inv!.total(id("meat_fish"))).toBe(0);
    expect(h.host.corpses.count).toBe(0);
    expect(h.host.creatures.mind.leader[e]).toBe(player);
    const got = rec.inv!.total(prime);
    h.host.corpses.takeCatch(rec, fish.rec.pid);
    expect(rec.inv!.total(prime)).toBe(got);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("a bird ignores a fish too far below the surface to peck", () => {
  const { h, ada, at } = camp({ place: pond() });
  try {
    const { e } = tame(h, ada, "ichthyornis", { at: { x: at.x, z: at.z + 1.2 } });
    const fish = creature(h, "coelacanth", { x: at.x, y: -.94, z: at.z + 17 });
    expect(send(h, ada, CMD_CARRY, w => { w.u8(CARRY_PICK_UP); w.u32(e); })).toBe(RESULT_OK);
    look(h, ada, fish.e);
    expect(h.host.creatures.mind.sees(e, fish.e)).toBe(true);
    expect(send(h, ada, CMD_CARRY, w => w.u8(CARRY_THROW))).toBe(RESULT_OK);
    expect(h.host.creatures.mind.targetOf(e)).toBe(-1);
  } finally { h.host.shutdown(); }
});
