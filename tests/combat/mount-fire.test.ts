// A turret fires on what comes in reach, as its mode says: it kills, spares its own tribe and, on PvE, every other
// tribe; its damage takes the turret rows; a death it causes names it; its kills give nobody experience.
import { expect, test } from "bun:test";
import { EVENT_DEATH } from "../../shared/net/protocol.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { creature, record, survivor, tame, until } from "../kit/kit.ts";
import { held, plant, turret, turretCamp } from "../fixtures/turrets.ts";

type H = ReturnType<typeof turretCamp>["h"];
const alive = (h: H, pid: number): boolean => {
  const rec = h.host.records.byPid.get(pid);
  return !!rec && !rec.dead && h.host.survival.value(rec, V_HEALTH) > 0;
};
const standing = (h: H, e: number, gen: number): boolean => h.world.ents.gen[e] === gen && (h.world.ents.flags[e]! & F_ALIVE) !== 0;

test("a turret kills a wild creature in reach and its kill gives no experience", () => {
  const { h, ada, me, at } = turretCamp({ tribe: "Reds" });
  const t = turret(h, ada, 0, 3);
  const xp = me.xp;
  const kills: number[] = [];
  h.host.combat.onMountKill.on((_by, victim) => void kills.push(victim.pid));
  const dodo = creature(h, "dodo", { x: at.x + 12, z: at.z + 3 });
  const pid = h.world.ents.pid[dodo.e]!, gen = h.world.ents.gen[dodo.e]!;
  expect(until(h, () => !standing(h, dodo.e, gen), 20)).toBe(true);
  h.run(200);
  expect(kills).toEqual([pid]);
  expect(me.xp).toBe(xp);
  expect(held(h, t).magazine + held(h, t).stored).toBeLessThan(200);
  expect(h.host.tribes.logOf(me.team).some((l) => /auto turret killed a dodo/.test(l.text))).toBe(true);
});

test("a turret spares its own tribe's tame and survivors", () => {
  const { h, ada, me, at } = turretCamp({ tribe: "Reds" });
  const mate = survivor(h, "bea", { at: { x: at.x + 1, z: at.z - 1 }, tribe: "Reds" });
  const pet = tame(h, ada, "dodo");
  const t = turret(h, ada, -4, 0);
  h.run(5000);
  expect(standing(h, pet.e, h.world.ents.gen[pet.e]!)).toBe(true);
  expect(alive(h, record(h, mate).pid)).toBe(true);
  expect(held(h, t).stored).toBe(200);
  expect(h.host.mounts.shots).toBe(0);
  void me;
});

test("on PvE a turret leaves other tribes' survivors alone and still shoots the wild", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { serverPVE: true } });
  const bob = survivor(h, "bob", { at: { x: at.x + 8, z: at.z + 3 }, tribe: "Blues" });
  turret(h, ada, 0, 3);
  h.run(4000);
  expect(h.host.mounts.shots).toBe(0);
  expect(alive(h, record(h, bob).pid)).toBe(true);
  const dodo = creature(h, "dodo", { x: at.x - 10, z: at.z + 3 });
  const gen = h.world.ents.gen[dodo.e]!;
  expect(until(h, () => !standing(h, dodo.e, gen), 20)).toBe(true);
});

test("TurretDamageMultiplier scales a turret's blow", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  turret(h, ada, 0, 3);
  const trike = creature(h, "trike", { x: at.x + 14, z: at.z + 3 });
  const pid = h.world.ents.pid[trike.e]!;
  expect(until(h, () => h.host.combat.last.victim === pid, 10)).toBe(true);
  const base = h.host.combat.last.damage;
  expect(base).toBeGreaterThan(0);
  expect(h.host.setSetting("TurretDamageMultiplier", "2")).toBe("");
  h.host.combat.last.victim = 0;
  expect(until(h, () => h.host.combat.last.victim === pid, 10)).toBe(true);
  expect(h.host.combat.last.damage).toBeCloseTo(base * 2, 4);
});

test("a death a turret causes names the turret and its tribe", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x + 10, z: at.z + 3 }, tribe: "Blues" });
  turret(h, ada, 0, 3);
  expect(until(h, () => bob.events.some((e) => e.kind === EVENT_DEATH), 30)).toBe(true);
  const death = bob.events.find((e) => e.kind === EVENT_DEATH)!;
  expect((death as { name: string }).name).toBe("Reds's auto turret");
});

test("a turret told to fire on survivors alone lets a wild creature go and does not take it again", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { DinoTurretDamageMultiplier: 0 } });
  const t = turret(h, ada, 0, 3);
  for (const dx of [14, 18, -14, -18]) creature(h, "trike", { x: at.x + dx, z: at.z + 3 });
  const api = h.host.mounts.api();
  expect(until(h, () => api.get(t.id)!.state === "firing", 10)).toBe(true);
  api.set(t.id, { mode: "survivors" });
  h.run(300);
  const shots = h.host.mounts.shots;
  h.run(3000);
  expect([api.get(t.id)!.state, h.host.mounts.shots - shots, h.host.mounts.hotCount]).toEqual(["idle", 0, 0]);
});

test("a turret told to fire on survivors before its first pick takes no creature offered before", () => {
  const { h, ada, at, me } = turretCamp({ tribe: "Reds", rules: { DinoTurretDamageMultiplier: 0 } });
  for (const dx of [14, 18, -14, -18]) creature(h, "trike", { x: at.x + dx, z: at.z + 3 });
  const api = h.host.mounts.api();
  const ts = [0, 1, 2, 3, 4, 5].map((k) => plant(h, "core:turret_auto", at.x - 5 + k * 2, at.z + 8, me.team));
  h.run(70);
  for (const t of ts) api.set(t.id, { mode: "survivors" });
  h.run(3000);
  expect(ts.map((t) => api.get(t.id)!.state)).toEqual(ts.map(() => "idle"));
  void ada;
});
