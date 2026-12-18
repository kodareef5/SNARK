import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { expect, test } from "bun:test";
import { installDinosaurPreview, seedDinosaurPreview } from "../../tools/carbonemys-rex/dev.ts";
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
