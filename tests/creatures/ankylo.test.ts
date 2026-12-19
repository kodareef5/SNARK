import { expect, test } from "bun:test";
import { BTN_PRIMARY, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { type CampOptions, camp, creature, id, pilot, ride, tame, until } from "../kit/kit.ts";

function quarry(rules: CampOptions["rules"] = {}, rock = "metal_rock", distance = 3.75) {
  const first = new Uint32Array(17); first.fill(1, 11);
  const map = writeMap(flatMap(4, { nodes: [{ kinds: ["core:" + rock], first, kind: new Uint8Array(1),
    x: Uint16Array.of(0), z: Uint16Array.of((3 + distance) * 1024), yaw: new Uint16Array(1) }] }));
  return camp({ rules, place: { map, at: () => ({ x: 128, z: 128 }) } });
}

test("the Anky lightens ore and other rock drops while ingots keep full weight", () => {
  const { h, ada } = camp();
  try {
    const { rec } = tame(h, ada, "ankylo");
    const ore = id("ore"), ingot = id("ingot");
    expect(h.reg.breedEgg[rec.kind]).toBe(id("egg_ankylo"));
    expect(h.host.items.mint(rec, ore, 100)).toBe(100);
    expect(h.host.items.mint(rec, ingot, 10)).toBe(10);
    expect(h.host.items.mint(rec, id("stone"), 20)).toBe(20);
    h.run(200);
    expect(rec.carryWeight![0]).toBeCloseTo(30);
    const rates = () => h.world.reg.combat[rec.kind]!.primary!.harvest!.yields;
    expect(rates()).toContainEqual({ item: "core:ore", mult: 3 });
    expect(h.host.setSetting("CastoroidesWoodHarvestMultiplier", "5")).toBe("");
    expect(h.host.setSetting("AnkylosaurusMetalWeightMultiplier", ".5")).toBe("");
    expect(h.host.setSetting("AnkylosaurusMetalHarvestMultiplier", "7")).toBe("");
    expect(h.host.setSetting("AnkylosaurusRockHarvestMultiplier", "4")).toBe("");
    expect(h.host.setSetting("AnkylosaurusRockWeightMultiplier", ".2")).toBe("");
    h.run(400);
    expect(rec.carryWeight![0]).toBeCloseTo(62);
    expect(rates()).toContainEqual({ item: "core:ore", mult: 7 });
    expect(rates()).toContainEqual({ item: "core:crystal", mult: 4 });
    expect(ada.registry.combat[rec.kind]!.primary!.harvest!.yields).toEqual(rates());
    expect(h.world.reg.combat[id("castoroides")]!.primary!.harvest!.yields![0]!.mult).toBe(5);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("one swing gathers a whole metal rock at the configured rates", () => {
  function mine(rate: number) {
    const { h, ada } = quarry({ AnkylosaurusMetalHarvestMultiplier: rate, HarvestHealthMultiplier: 2,
      HarvestAmountMultiplier: 2, DinoHarvestingDamageMultiplier: .01 });
    try {
      const { rec } = tame(h, ada, "ankylo");
      const harvest = h.host.harvest!, profile = h.world.reg.combat[rec.kind]!.primary!.harvest!;
      expect(harvest.creature(rec, 10, 0, profile)).toBe(true);
      expect(harvest.field.standing(10, 0)).toBe(0);
      return { hits: harvest.hits, ore: rec.inv!.total(id("ore")), stone: rec.inv!.total(id("stone")), obsidian: rec.inv!.total(id("obsidian")) };
    } finally { h.host.shutdown(); }
  }
  const base = mine(1);
  expect(base.hits).toBe(1);
  expect(base.stone).toBe(120);
  expect(base.ore).toBeGreaterThanOrEqual(60);
  expect(mine(3)).toEqual({ ...base, ore: base.ore * 3 });
});

test("the club takes only what remains when one-hit mining comes on", () => {
  const { h, ada } = quarry({ AnkylosaurusOneHitRocks: false });
  try {
    const { rec } = tame(h, ada, "ankylo");
    const harvest = h.host.harvest!, profile = h.world.reg.combat[rec.kind]!.primary!.harvest!;
    expect(harvest.creature(rec, 10, 0, profile)).toBe(true);
    expect(harvest.field.standing(10, 0)).toBe(id("metal_rock"));
    expect(h.host.setSetting("AnkylosaurusOneHitRocks", "True")).toBe("");
    expect(harvest.creature(rec, 10, 0, profile)).toBe(true);
    expect(harvest.field.standing(10, 0)).toBe(0);
    expect(rec.inv!.total(id("stone"))).toBe(30);
    expect(harvest.creature(rec, 10, 0, profile)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("Tek mining scales the regular rates and follows live speed and health", () => {
  const { h, ada } = quarry();
  try {
    const { rec } = tame(h, ada, "tek_anky");
    const walk = () => h.world.reg.move[rec.kind]!.walkSpeed;
    const regular = h.world.reg.move[id("ankylo")]!;
    expect(walk()).toBeCloseTo(regular.walkSpeed * .8);
    expect(h.world.reg.move[rec.kind]!.sprintMul).toBe(regular.sprintMul);
    const health = rec.vitals!.max[V_HEALTH]!;
    expect(health / 1e6).toBeGreaterThanOrEqual(8000);
    expect(h.host.items.mint(rec, id("ore"), 100)).toBe(100);
    expect(h.host.items.mint(rec, id("stone"), 20)).toBe(20);
    h.run(200);
    expect(rec.carryWeight![0]).toBeCloseTo(16);
    expect(h.host.setSetting("AnkylosaurusMetalWeightMultiplier", ".1")).toBe("");
    expect(h.host.setSetting("AnkylosaurusRockHarvestMultiplier", "4")).toBe("");
    expect(h.host.setSetting("TekAnkyWeightMultiplier", ".5")).toBe("");
    expect(h.host.setSetting("TekAnkyHarvestMultiplier", "1.5")).toBe("");
    expect(h.host.setSetting("TekAnkySpeedMultiplier", ".7")).toBe("");
    expect(h.host.setSetting("TekAnkyHealth", "6000")).toBe("");
    h.run(400);
    expect(rec.carryWeight![0]).toBeCloseTo(7.5);
    expect(walk()).toBeCloseTo(regular.walkSpeed * .7);
    expect(ada.registry.move[rec.kind]!.walkSpeed).toBe(walk());
    expect((health - rec.vitals!.max[V_HEALTH]!) / 1e6).toBeCloseTo(2000);
    const profile = h.world.reg.combat[rec.kind]!.primary!.harvest!;
    expect(ada.registry.combat[rec.kind]!.primary!.harvest).toEqual(profile);
    expect(profile.yields).toContainEqual({ item: "core:ore", mult: 4.5 });
    expect(h.host.harvest!.creature(rec, 10, 0, profile)).toBe(true);
    expect(rec.inv!.total(id("stone"))).toBe(20 + 15 * 4 * 1.5);
    expect(h.host.harvest!.field.standing(10, 0)).toBe(0);
  } finally { h.host.shutdown(); }
});

artTest("the club hits ore on the forward sweep and the bite leaves it alone", () => {
  const { h, ada, me } = quarry();
  try {
    const { e, rec } = tame(h, ada, "ankylo", { saddled: true });
    expect(h.reg.craftAt[rec.saddle]).toBe(id("smithy"));
    ride(h, ada, e);
    const p = pilot(h, ada), a = h.world.ents, ore = id("ore");
    p.yaw = p.pitch = 0;
    expect(until(h, () => a.yaw[e] === 0, 2)).toBe(true);
    p.buttons = BTN_SECONDARY;
    expect(until(h, () => a.act[e] === ACT_RELOAD, 1)).toBe(true);
    p.buttons = 0;
    h.run(1000);
    expect(h.host.harvest!.hits).toBe(0);
    p.buttons = BTN_PRIMARY;
    expect(until(h, () => a.act[e] === ACT_SWING, 1)).toBe(true);
    expect(until(h, () => rec.inv!.total(ore) > 0, 1)).toBe(true);
    expect(a.actTicks[e]!).toBeGreaterThanOrEqual(20);
    expect(a.actTicks[e]!).toBeLessThanOrEqual(27);
    h.run(350);
    expect(h.host.harvest!.hits).toBe(1);
    expect(h.host.harvest!.field.standing(10, 0)).toBe(0);
    expect(rec.inv!.total(ore)).toBeGreaterThan(rec.inv!.total(id("stone")));
    expect(h.host.items.inv(me).total(ore)).toBe(0);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

artTest("an idle Anky mines below half load without hitting bystanders", () => {
  const { h, ada } = quarry();
  try {
    const { e, rec } = tame(h, ada, "ankylo");
    const a = h.world.ents;
    expect(h.host.items.mint(rec, id("ingot"), 125)).toBe(125);
    a.yaw[e] = h.host.creatures.mind.look[e] = 0;
    const other = creature(h, "dodo", { x: 124.3, z: 131 }).rec;
    const before = h.host.survival.value(other, V_HEALTH);
    h.run(2400);
    expect(h.host.harvest!.hits).toBe(0);
    expect(h.host.items.burnItem(rec, id("ingot"), 125)).toBe(true);
    expect(until(h, () => h.host.harvest!.hits > 0, 3)).toBe(true);
    expect(rec.inv!.total(id("ore"))).toBeGreaterThan(0);
    expect(h.host.survival.value(other, V_HEALTH)).toBe(before);
    expect(h.host.harvest!.hits).toBe(1);
  } finally { h.host.shutdown(); }
});

artTest("an idle Tek Anky breaks ordinary rock and collects flint in one swing", () => {
  const { h, ada } = quarry({}, "rock", 6.75);
  try {
    const { e, rec } = tame(h, ada, "tek_anky");
    h.world.ents.yaw[e] = h.host.creatures.mind.look[e] = 0;
    expect(until(h, () => !h.host.harvest!.field.standing(10, 0), 3)).toBe(true);
    expect(h.host.harvest!.hits).toBe(1);
    expect(rec.inv!.total(id("flint"))).toBeGreaterThanOrEqual(24);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

artTest("a ridden Tek club mines crystal without spending Element", () => {
  const { h, ada } = quarry({}, "crystal_rock", 6.75);
  try {
    const { e, rec } = tame(h, ada, "tek_anky", { saddled: true });
    ride(h, ada, e);
    const p = pilot(h, ada);
    p.yaw = p.pitch = 0;
    expect(until(h, () => h.world.ents.yaw[e] === 0, 6)).toBe(true);
    expect(h.host.harvest!.hits).toBe(0);
    p.buttons = BTN_PRIMARY;
    expect(until(h, () => !h.host.harvest!.field.standing(10, 0), 2)).toBe(true);
    expect(h.host.harvest!.hits).toBe(1);
    expect(rec.inv!.total(id("crystal"))).toBeGreaterThan(0);
    expect(rec.inv!.total(id("stone"))).toBe(24);
    expect(h.host.projectiles.fired).toBe(0);
  } finally { h.host.shutdown(); }
});
