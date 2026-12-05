import { expect, test as plainTest } from "bun:test";
import { Harness } from "../fixtures/net.ts";
import { flatMap } from "../fixtures/map.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { FIELD_BAR_IN } from "../../shared/sim/field-flags.ts";
import { shellsFor } from "../../server/place.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { test } from "../fixtures/needs-art.ts";
import { FALL_UNITS_MOST } from "../../server/falls.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { HumanFalls } from "../../client/core/ragdoll.ts";
import { solidOf } from "../../shared/sim/vehicle-movers.ts";
import { MODE_SWIM, MODE_WALK, stepOut } from "../../shared/sim/character.ts";
import { RESULT_DENIED } from "../../shared/net/protocol.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { riddenShark } from "../fixtures/shark-breach.ts";

test("a shark and its rider fall at a bridge and the shark recovers in water", () => {
  const { h, e, a, c, rec, air } = riddenShark([{ kind: "core:ceiling", x: 96, y: 14, z: 98, yaw: 0 }]);
  try {
    const health = () => h.host.survival.value(rec, V_HEALTH);
    const second = h.join("second-rider");
    h.run(600);
    const mount = h.client(second)!;
    h.host.records.byPid.get(mount.pid)!.team = rec.team;
    a.team[mount.ent] = rec.team;
    a.setPosition(mount.ent, 96.5, 13, 98);
    const before = health();
    air(11.7, 98, 14, 0);
    h.run(100);
    expect(health()).toBeLessThan(before);
    expect(h.host.falls.isDown(e)).toBe(true);
    expect(h.host.falls.isDown(c.ent)).toBe(true);
    expect(c.drive).toBe(-1);
    a.setPosition(mount.ent, a.x[e]! + 1, a.y[e]!, a.z[e]!);
    expect(h.host.riding.mount(mount, e)).toBe(RESULT_DENIED);
    const checkpoint = h.host.falls.motion(e);
    expect(checkpoint?.data.length).toBeGreaterThan(100);
    h.run(1850);
    expect([h.host.falls.isDown(e), a.mode[e]]).toEqual([false, MODE_SWIM]);
  } finally { h.host.shutdown(); }
});

for (const cap of [true, false]) test(cap ? "a full fall budget keeps the rider through the impact"
  : "disabled knockdowns keep the rider through the impact", () => {
  const { h, a, e, c, rec, air } = riddenShark([{ kind: "core:ceiling", x: 96, y: 14, z: 98, yaw: 0 }]);
  try {
    if (cap) h.host.falls.units = FALL_UNITS_MOST - 2;
    else h.host.setSetting("Knockdowns", "false");
    const hp = h.host.survival.value(rec, V_HEALTH);
    air(11.7, 98, 14, 0);
    h.run(100);
    expect(h.host.survival.value(rec, V_HEALTH)).toBeLessThan(hp);
    expect(a.rollWait[e]).toBeGreaterThan(0);
    expect([c.drive, h.host.falls.count]).toEqual([e, 0]);
  } finally { h.host.shutdown(); }
});

test("a slow contact spares health and a lethal impact hands off its moving fall", () => {
  const { h, a, c, e, rec, air } = riddenShark();
  try {
    air(15, 98, 0, 9);
    const hp = h.host.survival.value(rec, V_HEALTH);
    Object.assign(stepOut, { breachHit: 5, breachNx: 0, breachNy: 0, breachNz: -1, breachRef: -1 });
    h.server.players.onMountBreachHit.emit(e, -1);
    expect([h.host.survival.value(rec, V_HEALTH), c.drive]).toEqual([hp, e]);
    h.host.survival.add(rec, V_HEALTH, 1 - hp);
    stepOut.breachHit = 18;
    const bodies = h.host.corpses.count;
    h.server.players.onMountBreachHit.emit(e, -1);
    expect(h.host.corpses.count).toBe(bodies + 1);
    const corpse = a.kind.findIndex((kind, i) => kind === rec.kind && !!h.host.corpses.at(i));
    expect(h.host.corpses.motion(corpse)).toBeTruthy();
    const z = a.z[corpse]!;
    h.run(200);
    expect(a.z[corpse]!).toBeGreaterThan(z + .2);
    expect(h.host.falls.isDown(c.ent)).toBe(true);
  } finally { h.host.shutdown(); }
});

test("a shark knocked onto a platform stays beached as it rises", () => {
  const { h, e, a, air } = riddenShark([{ kind: "core:ceiling", x: 96, y: 16, z: 98, yaw: 0 }]);
  try {
    air(16.5, 98, 0, 0);
    Object.assign(stepOut, { breachHit: 9, breachNx: 0, breachNy: 1, breachNz: 0, breachRef: -1 });
    h.server.players.onMountBreachHit.emit(e, -1);
    expect(h.host.falls.isDown(e)).toBe(true);
    h.run(4100);
    expect(h.host.falls.isDown(e)).toBe(false);
    expect(a.mode[e]).toBe(MODE_WALK);
    expect(a.y[e]).toBeGreaterThan(14);
  } finally { h.host.shutdown(); }
});

test("a rewound shot at the fallen head meets the shark the watcher drew", () => {
  const { h, a, e, air } = riddenShark();
  try {
    const watcher = h.join("watcher", { latencyMs: 100 });
    h.run(900);
    air(16, 98, 1, 4, 6000);
    Object.assign(stepOut, { breachHit: 11, breachNx: 0, breachNy: 0, breachNz: -1, breachRef: -1 });
    h.server.players.onMountBreachHit.emit(e, -1);
    const fall = new HumanFalls(k => h.reg.ids[k] === "core:survivor", k => solidOf(h.reg, k), h.world.anims);
    const sample = new RemoteSample(), head = h.world.anims[a.kind[e]!]!.rig.names.indexOf("skull") * 3;
    let hits = 0;
    h.run(1100, () => {
      watcher.sampleRemote(sample);
      fall.update(sample, watcher.world!, watcher.corpseMotions, watcher.ownHandle, false);
      const body = fall.of(e), at = sample.id.subarray(0, sample.count).indexOf(e);
      if (!body?.down || at < 0 || !watcher.corpseMotions.has(a.handleOf(e))) return;
      const pos = body.solved.pos, cx = Math.cos(body.yaw), sx = Math.sin(body.yaw);
      const x = sample.x[at]! + cx * pos[head]! + sx * pos[head + 2]!, y = sample.y[at]! + pos[head + 1]!;
      const z = sample.z[at]! + cx * pos[head + 2]! - sx * pos[head]!;
      expect(h.host.combat.castBodies(h.ent(watcher), x - .8, y, z, 1, 0, 0, 1.6, 0, sample.tick)).toBe(e);
      hits++;
    });
    expect(hits).toBeGreaterThan(10);
  } finally { h.host.shutdown(); }
});

plainTest("a shark with no authored rig declines the physical knock", () => {
  const h = new Harness({}, 1, 30, { clips: NO_CLIPS, rigs: [], wild: false, map: writeMap(flatMap(3, { seaLevel: 12 })) });
  try {
    const e = h.host.spawnCreature("core:great_white_shark", 96, 98, 1);
    expect(e).toBeGreaterThanOrEqual(0);
    expect(h.host.falls.creatureMayFall(e, true)).toBe(false);
    expect(h.host.falls.admits(e, [])).toBe(false);
  } finally { h.host.shutdown(); }
});

test("a fallen shark gets up on a submerged deck with too little water above it", () => {
  const { h, e, a, air } = riddenShark();
  try {
    const deck = 10.7, kind = h.reg.index.get("core:ceiling")!;
    for (const dx of [-3, 0, 3]) for (const dz of [-3, 0, 3]) {
      h.world.structs.add(kind, 96 + dx, deck, 98 + dz, 0, 0, 1);
    }
    air(deck + .5, 98, -.3, 0);
    Object.assign(stepOut, { breachHit: 8, breachNx: 0, breachNy: 1, breachNz: 0, breachRef: -1 });
    h.server.players.onMountBreachHit.emit(e, -1);
    expect(h.host.falls.isDown(e)).toBe(true);
    for (let i = 0; i < 120 && h.host.falls.isDown(e); i++) h.server.tick();
    expect(h.host.falls.isDown(e)).toBe(false);
    expect(a.mode[e]).toBe(MODE_WALK);
    expect(a.flags[e]! & F_GROUNDED).toBe(F_GROUNDED);
    expect(a.y[e]).toBeCloseTo(deck + h.reg.halfY[kind]!, 2);
    const p = h.reg.tamedMove[a.kind[e]!]!;
    expect(capsuleFree(h.world, a.x[e]!, a.y[e]!, a.z[e]!, p.radius, p.height)).toBe(true);
    h.server.tick();
    expect(a.mode[e]).toBe(MODE_WALK);
  } finally { h.host.shutdown(); }
});

test("a shark rises outside the field that blocks its swimming depth", () => {
  const { h, e, a, air } = riddenShark();
  try {
    h.world.shells!.add(96, 0, 98, 10.7, 7, 0, FIELD_BAR_IN, h.world.tick);
    air(11.2, 98, -.3, 0);
    Object.assign(stepOut, { breachHit: 8, breachNx: 0, breachNy: 1, breachNz: 0, breachRef: -1 });
    h.server.players.onMountBreachHit.emit(e, -1);
    for (let t = 0; t < 120 && h.host.falls.isDown(e); t++) h.server.tick();
    const x = a.x[e]!, y = a.y[e]!, z = a.z[e]!, p = h.reg.tamedMove[a.kind[e]!]!;
    expect(h.host.falls.isDown(e)).toBe(false);
    expect(a.mode[e]).toBe(MODE_WALK);
    expect(shellsFor(h.world, e, x, y + 1, z, 5)?.outside(x, y, z, p.radius, p.height)).toBe(true);
  } finally { h.host.shutdown(); }
});
