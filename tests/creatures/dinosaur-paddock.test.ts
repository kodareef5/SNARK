import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { expect, test } from "bun:test";
import { SEVEN, sevenCourse, FRONTIER, RUNNERS, HUNTERS, LOT, WILD, installDinosaurPreview, seedDinosaurPreview } from "../../tools/carbonemys-rex/dev.ts";
import { DINOSAUR_COURSE, dinosaurCourse } from "../../tools/carbonemys-rex/course.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { Harness } from "../fixtures/net.ts";

test("new paddock visitors receive separate pairs and returning visitors keep their animals", () => {
  const h = new Harness({}, 1, 60, {dev: true, map: writeMap(dinosaurCourse())});
  try {
    for (const name of ["Ada", "Lin", "Ren"]) {
      const s = h.join(name);
      h.run(300);
      const owner = h.host.records.byPid.get(h.client(s)!.pid)!;
      expect(seedDinosaurPreview(h.host, owner)).toBe(2);
      expect(seedDinosaurPreview(h.host, owner)).toBe(0);
    }
    const mounts = [...h.host.records.byPid.values()].filter(r => r.saddle !== 0);
    expect(mounts).toHaveLength(6);
    for (const [i, a] of mounts.entries()) {
      for (const b of mounts.slice(i + 1)) {
        const reach = (kind: number) => h.world.anims[kind]?.rig.reach ?? h.reg.bodyRadius[kind]!;
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(reach(a.kind) + reach(b.kind));
      }
    }
  } finally {
    h.host.shutdown();
  }
});

test("the beaver paddock starts with a saddled mount and a wild colony", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(dinosaurCourse()) });
  try {
    installDinosaurPreview(h.host, ["core:castoroides"]);
    h.join("Ada");
    h.run(400);
    const beavers = [...h.host.records.byPid.values()].filter(r => r.kind === h.reg.index.get("core:castoroides"));
    expect(beavers.find(r => r.team)?.saddle).toBe(h.reg.index.get("core:saddle_castoroides")!);
    expect(beavers.filter(r => !r.team)).toHaveLength(2);
    const structs = h.world.structs;
    expect([...structs.held].some(c => structs.chunks[c]!.kind.includes(h.reg.index.get("core:beaver_dam")!))).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("the Daeodon paddock supplies berries, cooked meat and two patients", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(dinosaurCourse()) });
  try {
    installDinosaurPreview(h.host, ["core:daeodon", "core:carbonemys", "core:castoroides"]);
    h.join("Ada");
    h.run(400);
    const owned = [...h.host.records.byPid.values()].filter(r => r.team && r.saddle);
    const healer = owned.find(r => r.kind === h.reg.index.get("core:daeodon"))!;
    expect(healer.x).toBe(DINOSAUR_COURSE.spawn.x);
    expect(healer.z).toBeGreaterThan(DINOSAUR_COURSE.spawn.z);
    expect(healer.inv!.total(h.reg.index.get("core:stimberry")!)).toBe(20);
    expect(healer.inv!.total(h.reg.index.get("core:meat_cooked")!)).toBeGreaterThan(0);
    const patients = owned.filter(r => r !== healer);
    expect(patients).toHaveLength(2);
    for (const patient of patients) {
      expect(Math.hypot(patient.x - healer.x, patient.z - healer.z)).toBeLessThan(25);
      expect(patient.vitals!.at(V_HEALTH, h.world.tick)).toBeLessThan(patient.vitals!.max[V_HEALTH]!);
    }
  } finally { h.host.shutdown(); }
});

test("the theropod paddock supplies saddles and the right food for each hunter", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(dinosaurCourse(true)) });
  try {
    installDinosaurPreview(h.host, ["core:baryonyx", "core:yutyrannus"]);
    h.join("Ada");
    h.run(400);
    expect(h.world.hf.heightAt(208, 174)).toBeLessThan(-10);
    const fish = [...h.host.records.byPid.values()].filter(r => r.kind === h.reg.index.get("core:anglerfish"));
    expect(fish).toHaveLength(4);
    const owned = [...h.host.records.byPid.values()].filter(r => r.team && r.saddle);
    for (const [hunter, food] of [["baryonyx", "meat_fish"], ["yutyrannus", "meat"]]) {
      const rec = owned.find(r => r.kind === h.reg.index.get("core:" + hunter))!;
      const pad = DINOSAUR_COURSE.pads[hunter === "baryonyx" ? 0 : 1]!;
      expect([rec.x, rec.z]).toEqual([pad.x, pad.z]);
      expect(rec.saddle).toBe(h.reg.index.get("core:saddle_" + hunter)!);
      expect(rec.inv!.total(h.reg.index.get("core:" + food)!)).toBeGreaterThan(0);
    }
  } finally { h.host.shutdown(); }
});

test("the hunting paddock keeps one trio and a saddled miner per team", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(dinosaurCourse(false, true)) });
  try {
    installDinosaurPreview(h.host, HUNTERS);
    const s = h.join("Ada");
    h.run(1200);
    const owner = h.host.records.byPid.get(h.client(s)!.pid)!;
    expect(seedDinosaurPreview(h.host, owner, HUNTERS)).toBe(0);
    const owned = [...h.host.records.byPid.values()].filter(r => r.team === owner.team && r.saddle);
    const pack = owned.filter(r => r.kind === h.reg.index.get("core:allosaur"));
    expect(pack).toHaveLength(3);
    expect(pack.map(r => h.world.ents.creatureMode[h.host.records.entOf.get(r.pid)!])).toEqual([1, 2, 2]);
    const miner = owned.find(r => r.kind === h.reg.index.get("core:ankylo"))!;
    expect(miner.saddle).toBe(h.reg.index.get("core:saddle_ankylo")!);
    expect(h.host.harvest!.field.standing(10, 0)).toBe(h.reg.index.get("core:metal_rock")!);
  } finally { h.host.shutdown(); }
});

test("the joint course separates wild encounters from equipped mounts", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(dinosaurCourse(true, true)) });
  try {
    installDinosaurPreview(h.host, LOT);
    const ada = h.join("Ada"); h.run(1000);
    const owner = h.host.records.byPid.get(h.client(ada)!.pid)!;
    const bodies = [...h.host.records.byPid.values()].filter(r => !r.dead);
    const owned = bodies.filter(r => r.team === owner.team && r.saddle);
    expect(owned.map(r => h.reg.ids[r.kind]).sort()).toEqual([...LOT].sort());
    expect(seedDinosaurPreview(h.host, owner, LOT)).toBe(0);
    const tank = owned.find(r => r.kind === h.reg.index.get("core:tek_anky"))!;
    expect(tank.inv!.total(h.reg.index.get("core:element")!)).toBe(20);
    const inv = owner.inv!;
    expect(inv.total(h.reg.index.get("core:scuba_tank")!)).toBe(1);
    for (const gun of ["rocket_launcher", "rifle"]) {
      const kind = h.reg.index.get("core:" + gun)!;
      expect(inv.total(kind)).toBe(1);
      expect(inv.loaded[inv.item.indexOf(kind)]).toBe(1);
    }
    const wild = (id: string) => bodies.filter(r => r.kind === h.reg.index.get(id) && !r.team);
    expect(wild("core:archaeopteryx")).toHaveLength(1);
    expect(wild("core:ammonite")[0]!.y).toBeLessThan(-20);
    expect(wild("core:arthropluera")[0]!.y).toBeLessThan(0);
  } finally { h.host.shutdown(); }
});

test("the woodland course gives both saw tiers and keeps the reef in the water", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(dinosaurCourse(true)) });
  try {
    installDinosaurPreview(h.host, WILD);
    const ada = h.join("Ada");
    h.run(1000);
    const owner = h.host.records.byPid.get(h.client(ada)!.pid)!;
    const bodies = [...h.host.records.byPid.values()].filter(r => !r.dead);
    const pets = bodies.filter(r => r.team === owner.team && r !== owner && WILD.includes(h.reg.ids[r.kind]!));
    expect(pets.map(r => h.reg.ids[r.kind]).sort()).toEqual([...WILD].sort());
    expect(seedDinosaurPreview(h.host, owner, WILD)).toBe(0);
    expect(owner.inv!.total(h.reg.index.get("core:tek_chainsaw")!)).toBe(2);
    expect(owner.inv!.total(h.reg.index.get("core:element")!)).toBe(10);
    const inv = owner.inv!;
    expect(inv.item[inv.hotbar]).toBe(h.reg.index.get("core:tek_chainsaw")!);
    for (const part of ["hat", "shirt", "gloves", "pants", "boots"]) {
      const item = h.reg.index.get("core:meridian_" + part)!;
      expect(inv.item[inv.armor + h.reg.wearSlot[item]!]).toBe(item);
    }
    for (const id of ["raptor", "argentavis", "rex", "great_white_shark"]) {
      const pet = pets.find(r => r.kind === h.reg.index.get("core:" + id));
      expect(pet?.saddle).toBe(h.reg.index.get("core:saddle_" + id)!);
    }
    const platform = pets.find(r => r.saddle === h.reg.index.get("core:saddle_bronto_platform"));
    expect(platform?.inv!.total(h.reg.index.get("core:piece_foundation_wood")!)).toBe(4);
    const school = bodies.filter(r => r.kind === h.reg.index.get("core:cnidaria"));
    expect(school).toHaveLength(3);
    expect(school.every(r => r.follow === school[0]!.pid)).toBe(true);
    for (const id of ["core:coelacanth", "core:cnidaria", "core:basilosaurus", "core:great_white_shark"]) {
      expect(bodies.find(r => r.kind === h.reg.index.get(id))!.y).toBeLessThan(0);
    }
  } finally { h.host.shutdown(); }
});

test("the frontier has a shore colony and a wild eel school", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(dinosaurCourse(true)) });
  try {
    installDinosaurPreview(h.host, FRONTIER);
    const s = h.join("Ada");
    h.run(400);
    const owner = h.host.records.byPid.get(h.client(s)!.pid)!;
    expect(seedDinosaurPreview(h.host, owner, FRONTIER)).toBe(0);
    const animals = (id: string) => [...h.host.records.byPid.values()].filter(r => r.kind === h.reg.index.get("core:" + id));
    expect(animals("kairuku").filter(r => r.team)).toHaveLength(2);
    expect(animals("kairuku").filter(r => !r.team)).toHaveLength(3);
    const school = animals("electrophorus").filter(r => !r.team);
    expect(school).toHaveLength(3);
    expect(school.every(r => r.follow === school[0]!.pid)).toBe(true);
    expect(animals("electrophorus").filter(r => r.team)).toHaveLength(1);
    expect(owner.inv!.item[owner.inv!.hotbar + 9]).toBe(h.reg.index.get("core:bio_toxin")!);
  } finally { h.host.shutdown(); }
});

test("the runners course offers both saddles, a wild horse and a quiet eel", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(dinosaurCourse(true)) });
  try {
    installDinosaurPreview(h.host, RUNNERS);
    const s = h.join("Ada");
    h.run(400);
    const owner = h.host.records.byPid.get(h.client(s)!.pid)!;
    expect(seedDinosaurPreview(h.host, owner, RUNNERS)).toBe(0);
    const find = (id: string) => [...h.host.records.byPid.values()].filter(r => r.kind === h.reg.index.get("core:" + id));
    expect(find("equus").map(r => r.saddle)).toEqual([h.reg.index.get("core:saddle_equus")!, 0, 0]);
    expect(find("equus").some(r => !r.team && r.z < 105)).toBe(true);
    expect(find("gallimimus").find(r => r.team)?.saddle).toBe(h.reg.index.get("core:saddle_gallimimus")!);
    expect(find("electrophorus").find(r => r.team)?.z).toBe(157);
    expect(owner.inv!.item[owner.inv!.hotbar + 9]).toBe(h.reg.index.get("core:berry")!);
  } finally { h.host.shutdown(); }
});

test("the seven species start with fitted gear, food and prey on the shore", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: sevenCourse() });
  try {
    installDinosaurPreview(h.host, SEVEN);
    const client = h.join("Ada");
    h.run(240);
    const owner = h.host.records.byPid.get(h.client(client)!.pid)!;
    const bodies = [...h.host.records.byPid.values()].filter(r => !r.dead);
    const kind = (id: string) => h.reg.index.get("core:" + id)!;
    const pet = (id: string) => bodies.find(r => r.kind === kind(id) && r.team === owner.team)!;
    expect(pet("giga").x).toBeLessThan(DINOSAUR_COURSE.spawn.x);
    expect(pet("karkinos").x).toBeGreaterThan(DINOSAUR_COURSE.spawn.x);
    expect(seedDinosaurPreview(h.host, owner, SEVEN)).toBe(0);
    for (const id of ["iguanodon", "kaprosuchus", "giga", "karkinos"]) {
      expect(pet(id).saddle).toBe(kind("saddle_" + id));
    }
    expect(pet("hyaenodon").saddle).toBe(kind("meat_pack"));
    expect(pet("hyaenodon").inv!.total(kind("meat"))).toBeGreaterThan(0);
    expect(pet("kentrosaurus").inv!.total(kind("berry"))).toBeGreaterThan(0);
    expect(pet("iguanodon").inv!.total(kind("berry"))).toBeGreaterThan(0);
    expect(pet("ichthyornis").inv!.total(kind("meat_fish"))).toBeGreaterThan(0);
    expect(pet("karkinos").inv!.total(kind("spoiled_meat"))).toBeGreaterThan(0);
    const inv = owner.inv!, shirt = kind("meridian_shirt");
    expect(inv.item[inv.armor + h.reg.wearSlot[shirt]!]).toBe(shirt);
    expect(inv.item[inv.hotbar + 9]).toBe(kind("berry"));
    expect(bodies.some(r => r.kind === kind("trike"))).toBe(false);
    expect(bodies.some(r => !r.team && r.kind === kind("coelacanth") && r.y < 0)).toBe(true);
    expect(bodies.some(r => !r.team && r.kind === kind("dodo") && r.x > 160)).toBe(true);
  } finally { h.host.shutdown(); }
});
