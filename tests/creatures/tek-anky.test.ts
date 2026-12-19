import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { BTN_SECONDARY, MODE_WALK } from "../../shared/sim/character.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { Harness } from "../fixtures/net.ts";

function tank(depth: number) {
  const pack = parsePack(readFileSync(new URL("../../assets/source/core/creatures/tek_anky/tek_anky.snpk", import.meta.url)));
  const h = new Harness({}, 1, 60, { dev: true, clips: pack.clips, rigs: pack.header.rigs, map: writeMap(flatMap(3, { seaLevel: depth })) });
  const ada = h.join("ada"); h.run(700);
  const { ents } = h.world, c = h.client(ada)!, rider = h.host.records.byPid.get(c.pid)!;
  const e = h.host.spawnCreature("core:tek_anky", 97, 102, 1);
  const rec = h.host.records.byPid.get(ents.pid[e]!)!;
  h.host.taming.give(rec, rider, 0, "forced");
  rec.saddle = h.reg.index.get("core:saddle_tek_anky")!;
  h.host.refreshBody(rec);
  ents.setPosition(e, 97, h.world.hf.heightAt(97, 102), 102); ents.yaw[e] = 0;
  ents.setPosition(c.ent, 99.3, ents.y[e]!, 102);
  expect(h.host.riding.mount(c, e)).toBe(RESULT_OK);
  h.run(500);
  return { h, c, rider, e, rec, ents, pilot: h.pilots[0]! };
}

artTest("the throne shields its occupant and one Element fires two delayed shots", () => {
  const { h, rec, rider, c, pilot, ents, e } = tank(-10);
  try {
    const fuel = h.reg.index.get("core:element")!, inv = h.host.items.inv(rec);
    const attack = () => { pilot.buttons = BTN_SECONDARY; h.run(100); pilot.buttons = 0; h.run(400); };
    const shots = () => [h.host.projectiles.fired, inv.total(fuel)];
    attack();
    expect([ents.act[e], ents.creatureCooldown[e], ...shots()]).toEqual([0, 0, 0, 0]);
    h.host.items.mint(rec, fuel, 2);
    expect(h.host.combat.resistanceModifier!(rider)).toBeCloseTo(.2);
    attack(); expect(shots()).toEqual([0, 2]);
    h.run(700); expect(shots()).toEqual([2, 1]);
    h.run(2000); attack(); h.run(1000); expect(shots()).toEqual([2, 1]);
    h.run(4000); attack(); h.run(1000); expect(shots()).toEqual([4, 0]);
    h.host.riding.dismount(c); h.run(600);
    expect(h.host.combat.resistanceModifier!(rider)).toBe(1);
  } finally { h.host.shutdown(); }
});

artTest("the Tek Anky walks along the submerged floor", () => {
  const { h, ents, e, pilot } = tank(12);
  try {
    const z = ents.z[e]!;
    pilot.moveZ = 1; h.run(1800);
    expect(ents.mode[e]).toBe(MODE_WALK);
    expect(ents.y[e]).toBeCloseTo(h.world.hf.heightAt(ents.x[e]!, ents.z[e]!), 1);
    expect(ents.z[e]! - z).toBeGreaterThan(.8);
  } finally { h.host.shutdown(); }
});
