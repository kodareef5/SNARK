import { expect, test } from "bun:test";
import { corePack } from "../fixtures/pack.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { Scene } from "../../client/core/render/scene.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { handleIndex } from "../../shared/ids.ts";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { EVENT_BREATH, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_CROUCH, MF_ROOTED } from "../../shared/sim/character.ts";
import { CUE_ROAR, AnimState } from "../../shared/anim/pose.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { FORK } from "../../shared/sim/wyvern.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { camp, creature, id, pond, press, ride, tame, until, use } from "../kit/kit.ts";

artTest("a hunting Dilo opens with a blinding shot and the venom wears off", () => {
  const { h, me, at } = camp();
  try {
    const e = h.host.spawnCreature("core:dilophosaur", at.x, at.z - 9, 1, "wild");
    h.world.ents.yaw[e] = 0;
    const blind = () => h.host.buffs.has(me, id("dilo_venom"));
    expect(until(h, blind, 3)).toBe(true);
    expect(until(h, () => !blind(), 6)).toBe(true);
  } finally { h.host.shutdown(); }
});

function lagoon() {
  const place = { map: writeMap(flatMap(4, { seaLevel: 26 })), at: () => ({ x: 128, z: 128 }) };
  const c = camp({ place }), { h, ada } = c;
  h.world.ents.setPosition(h.ent(ada), 128, 24.4, 128);
  h.world.history.discontinuity(h.ent(ada));
  h.run(350);
  return c;
}

artTest("a deep bell is hidden from the air but visible to a swimmer", () => {
  const { h, ada } = lagoon();
  try {
    const e = h.host.spawnCreature("core:cnidaria", 128, 132, 1, "wild", 18);
    h.run(400);
    const remote = new RemoteSample(), pack = corePack();
    ada.sampleRemote(remote);
    const row = remote.id.indexOf(e);
    expect(row).toBeGreaterThanOrEqual(0);
    const scene = new Scene(ada.world!, h.reg, pack);
    scene.assets.tier = tierOf("high");
    const cam = new Camera();
    cam.x = 128;
    cam.z = 126;
    const sees = (y: number) => {
      cam.y = y;
      cam.pitch = Math.atan2(remote.y[row]! + .95 - y, remote.z[row]! - cam.z);
      const p = scene.build(cam, remote);
      return p.drawMesh.subarray(0, p.drawCount).includes(pack.meshIndex.get("core:cnidaria")!);
    };
    expect(sees(19)).toBe(true);
    expect(sees(35)).toBe(false);
    remote.y[row] = 24.3;
    expect(sees(35)).toBe(true);
  } finally { h.host.shutdown(); }
});

artTest("a free swimming jellyfish catches and stuns a swimmer", () => {
  const { h, ada, me } = lagoon();
  try {
    const jelly = h.host.spawnCreature("core:cnidaria", 128, 124, 1, "wild", 24.1);
    let shocked = false;
    h.run(6800, () => {
      for (const ev of ada.events) {
        if (ev.kind !== EVENT_BREATH || ev.item !== id("cnidaria")) continue;
        expect(ev.id).toBe(FORK);
        expect(handleIndex(ev.seed)).toBe(h.ent(ada));
        expect(handleIndex(ev.thrower!)).toBe(jelly);
        expect(Math.hypot(ev.vx - 128, ev.vz - 128)).toBeLessThan(.4);
        expect(Math.hypot(ev.x - ev.vx, ev.z - ev.vz)).toBeLessThan(1.8);
        shocked = true;
      }
    });
    expect(shocked).toBe(true);
    expect(h.host.buffs.has(me, id("jelly_stun"))).toBe(true);
    expect(h.world.ents.mflags[h.ent(ada)]! & MF_ROOTED).toBeTruthy();
  } finally { h.host.shutdown(); }
});

artTest("a jellyfish rises beside a cornered swimmer and stings again after immunity", () => {
  const { h, ada, me } = lagoon();
  try {
    const { ents, structs } = h.world, body = h.ent(ada);
    structs.add(id("wall"), 128, 24.7, 128.5, 0, 0, 1000);
    structs.add(id("wall"), 127.5, 24.7, 128, 16384, 0, 1000);
    const e = h.host.spawnCreature("core:cnidaria", 128, 127, 1, "wild", 19.4);
    const stunned = () => h.host.buffs.has(me, id("jelly_stun"));
    expect(until(h, stunned, 10)).toBe(true);
    const gap = Math.hypot(ents.x[e]! - ents.x[body]!, ents.z[e]! - ents.z[body]!);
    expect(gap).toBeGreaterThan(.65);
    expect(gap).toBeLessThan(1.15);
    expect(Math.abs(ents.y[e]! - ents.y[body]!)).toBeLessThan(.5);
    h.run(4000);
    expect(stunned()).toBe(false);
    expect(h.host.buffs.has(me, id("jelly_guard"))).toBe(true);
    expect(until(h, stunned, 6)).toBe(true);
  } finally { h.host.shutdown(); }
});

artTest("a hunting jellyfish rounds a submerged wall before stinging", () => {
  const { h, me } = lagoon();
  try {
    const { ents, structs } = h.world;
    const e = h.host.spawnCreature("core:cnidaria", 128, 124, 1, "wild", 24.1);
    ents.yaw[e] = 0;
    h.run(900);
    structs.add(id("wall"), 128, 24.7, 126.5, 0, 0, 1000);
    let rounded = false;
    const stung = () => {
      if (Math.abs(ents.z[e]! - 126.5) < .1 && Math.abs(ents.x[e]! - 128) > 1.75) rounded = true;
      return h.host.buffs.has(me, id("jelly_stun"));
    };
    expect(until(h, stung, 10)).toBe(true);
    expect(rounded).toBe(true);
  } finally { h.host.shutdown(); }
});

artTest("overlapping tentacles do not turn a school against itself", () => {
  const { h, ada, me } = lagoon();
  try {
    const { ents } = h.world, { records, creatures, survival } = h.host;
    h.world.structs.add(id("wall"), 128, 24.7, 128.5, 0, 0, 1000);
    let key = 0;
    const group = [-.94, 0, .94].map(dx => {
      const e = h.host.spawnCreature("core:cnidaria", 128 + dx, 124, 1, "wild", 24.1);
      ents.yaw[e] = 0;
      const rec = records.byPid.get(ents.pid[e]!)!;
      creatures.school(e, rec, key ||= rec.pid);
      return { e, rec, hp: survival.value(rec, V_HEALTH) };
    });
    expect(until(h, () => h.host.buffs.has(me, id("jelly_stun")), 6)).toBe(true);
    const first = survival.value(me, V_HEALTH);
    h.run(2400);
    expect(survival.value(me, V_HEALTH)).toBeLessThan(first - 10);
    for (const { e, rec, hp } of group) {
      expect(survival.value(rec, V_HEALTH)).toBe(hp);
      expect(creatures.mind.targetOf(e)).toBe(h.ent(ada));
    }
  } finally { h.host.shutdown(); }
});

test("a school keeps pace and changes leader when the first jellyfish dies", () => {
  const { h } = lagoon();
  try {
    const { creatures, records } = h.host, { ents } = h.world;
    let key = 0;
    const group = [0, 2, -2].map(dx => {
      const e = h.host.spawnCreature("core:cnidaria", 151 + dx, 132, 1, "wild", 22);
      const rec = records.byPid.get(ents.pid[e]!)!;
      creatures.school(e, rec, key ||= rec.pid);
      return e;
    });
    const [lead, second, third] = group as [number, number, number];
    h.run(12000);
    expect(Math.hypot(ents.x[lead]! - 151, ents.z[lead]! - 132)).toBeGreaterThan(2);
    for (const e of [second, third]) {
      const d = Math.hypot(ents.x[e]! - ents.x[lead]!, ents.z[e]! - ents.z[lead]!, ents.y[e]! - ents.y[lead]!);
      expect(d).toBeGreaterThan(.55);
      expect(d).toBeLessThan(3.7);
    }
    creatures.remove(lead);
    expect(creatures.mind.leader[second]).toBe(-1);
    expect(creatures.mind.leader[third]).toBe(second);
  } finally { h.host.shutdown(); }
});

test("a jellyfish unseats its victim once, with time to swim clear", () => {
  const place = pond(), { h, ada, me } = camp({ place });
  try {
    const { e, rec: mount } = tame(h, ada, "raptor", { saddled: true });
    ride(h, ada, e);
    h.run(500);
    const source = creature(h, "cnidaria", { ...place.water, y: -2 }).rec;
    const { ents } = h.world, body = h.ent(ada);
    const sting = h.reg.combat[source.kind]!.primary!;
    const strike = (target: number) => h.host.combat.creatureContact(source, target, sting, undefined,
      [ents.x[target]!, ents.y[target]! + 1, ents.z[target]!], ZONE_TORSO, 1);
    strike(e);
    expect(ents.seat[body]).toBe(0);
    expect(h.host.buffs.has(mount, id("jelly_stun"))).toBe(true);
    expect(ents.mflags[body]! & MF_ROOTED).toBeTruthy();
    h.run(2800);
    strike(body);
    expect(h.host.buffs.has(me, id("jelly_guard"))).toBe(true);
    expect(ents.mflags[body]! & MF_ROOTED).toBeFalsy();
  } finally { h.host.shutdown(); }
});

test("a wild Deinonychus clutch gives a fertile egg that its pack defends", () => {
  const { h, ada, at, me } = camp();
  try {
    const a = creature(h, "deinonychus", { x: at.x - 4, z: at.z });
    const b = creature(h, "deinonychus", { x: at.x + 4, z: at.z });
    h.run(200);
    const { breeding, records, eggs } = h.host;
    breeding.nest(a.rec, b.rec, a.e);
    const egg = [...records.byPid.values()].find(r => r.egg?.species === a.rec.kind)!;
    expect(egg.genome).toBeTruthy();
    expect(eggs.takeUp(me, egg, h.ent(ada))).toBe(RESULT_OK);
    expect(eggs.angered).toBeGreaterThan(0);
    expect(egg.egg!.carrier).toBe(egg.pid);
    expect(me.inv!.total(id("deinonychus_egg_fertile"))).toBe(1);
  } finally { h.host.shutdown(); }
});

test("only wolves join the bareback leader's howl", () => {
  const { h, ada, at } = camp();
  try {
    const a = tame(h, ada, "direwolf", { level: 48 });
    ride(h, ada, a.e);
    const b = tame(h, ada, "direwolf", { at: { x: at.x + 6, z: at.z } });
    const outsider = tame(h, ada, "deinonychus", { at: { x: at.x - 6, z: at.z } });
    h.run(700);
    const { ents } = h.world;
    expect(ents.creatureMode[a.e]).toBe(0);
    tame(h, ada, "direwolf", { at: { x: at.x + 7, z: at.z - 5 } });
    h.run(700);
    expect(ents.creatureMode[a.e]).toBe(1);
    expect(ents.creatureMode[outsider.e]).toBe(0);
    press(h, ada, BTN_CROUCH);
    const pose = new AnimState();
    pose.unpackCue(ents.cue[b.e]!);
    expect(pose.cue).toBe(CUE_ROAR);
  } finally { h.host.shutdown(); }
});

test("a Carno gores and a Deinonychus pounces without needing a leader", () => {
  const { h, at, ada } = camp();
  try {
    for (const [name, side] of [["carno", -1], ["deinonychus", 1]] as const) {
      const hunter = tame(h, ada, name, { at: { x: at.x + side * 6, z: at.z } });
      const prey = creature(h, "trike", { x: at.x + side * 6, z: at.z + 6 }, 25);
      const actions = h.reg.combat[hunter.rec.kind]!;
      const attack = actions.charge?.attack ?? actions.primary!;
      const { ents } = h.world;
      h.host.combat.creatureContact(hunter.rec, prey.e, attack, undefined,
        [ents.x[prey.e]!, ents.y[prey.e]! + 1, ents.z[prey.e]!], ZONE_TORSO, 1);
      expect(h.host.buffs.has(prey.rec, id("gashed"))).toBe(true);
    }
  } finally { h.host.shutdown(); }
});

artTest("a wild eel pulses, takes toxin and leaves its school when tamed", () => {
  const { h, ada, me } = lagoon();
  try {
    const { records, creatures, items, buffs } = h.host, { ents } = h.world;
    const slot = items.inv(me).hotbar + HOTBAR_SLOTS - 1;
    expect(items.mintAt(me, slot, id("bio_toxin"), 2)).toBeTruthy();
    const eel = (x: number) => h.host.spawnCreature("core:electrophorus", x, 124, 1, "wild", 24.6);
    const e = eel(128), wing = eel(145);
    const leader = records.byPid.get(ents.pid[e]!)!;
    creatures.school(e, leader, leader.pid);
    creatures.school(wing, records.byPid.get(ents.pid[wing]!)!, leader.pid);
    let pulse = false;
    h.run(4800, () => {
      for (const ev of ada.events) if (ev.kind === EVENT_BREATH && ev.item === id("electrophorus")) {
        expect(ev.id).toBe(FORK);
        expect(handleIndex(ev.seed)).toBe(h.ent(ada));
        expect(handleIndex(ev.thrower!)).toBe(e);
        pulse = true;
      }
    });
    expect(pulse).toBe(true);
    expect(buffs.has(me, id("eel_guard"))).toBe(true);
    expect(ents.mflags[h.ent(ada)]! & MF_ROOTED).toBeFalsy();
    use(h, ada, e);
    expect(items.inv(me).total(id("bio_toxin"))).toBe(1);
    expect(leader.team).toBe(me.team);
    expect(leader.follow).toBe(0);
    expect(creatures.schoolmates(wing)).toEqual([wing]);
    expect(creatures.mind.leader[wing]).toBe(-1);
  } finally { h.host.shutdown(); }
});

test("an eel weakens mount and rider once without dismounting or stunning", () => {
  const place = pond(), { h, ada, me } = camp({ place });
  try {
    const { e, rec: mount } = tame(h, ada, "raptor", { saddled: true });
    ride(h, ada, e);
    h.run(500);
    const eel = creature(h, "electrophorus", { ...place.water, y: -2 }).rec;
    const { ents } = h.world, body = h.ent(ada);
    const shock = (target: number) => h.host.combat.creatureContact(eel, target, h.reg.combat[eel.kind]!.primary!, undefined,
      [ents.x[target]!, ents.y[target]! + 1, ents.z[target]!], ZONE_TORSO, 1);
    shock(e);
    for (const rec of [mount, me]) expect(h.host.buffs.has(rec, id("eel_shock"))).toBe(true);
    expect(ents.seat[body]).not.toBe(0);
    expect(ents.mflags[body]! & MF_ROOTED).toBeFalsy();
    h.run(2300);
    shock(body);
    expect(h.host.buffs.has(me, id("eel_guard"))).toBe(true);
    expect(h.host.buffs.has(me, id("eel_shock"))).toBe(false);
    expect(ents.seat[body]).not.toBe(0);
  } finally { h.host.shutdown(); }
});
