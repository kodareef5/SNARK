import { expect } from "bun:test";
import { Blockers, pushOut } from "../../shared/sim/blockers.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { BTN_PRIMARY, BTN_CROUCH, BTN_USE } from "../../shared/sim/character.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { CMD_PLACE, RESULT_OK } from "../../shared/net/protocol.ts";
import { writeJoin } from "../../shared/net/place.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { keyOf } from "../fixtures/house.ts";
import { flatMap } from "../fixtures/map.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { camp, id, pilot, ride, tame, until, pos, press, survivor, put } from "../kit/kit.ts";

artTest("a mounted tail sweep puts berries and wood in the Bronto's inventory", () => {
  const first = new Uint32Array(17);
  first.fill(2, 11);
  const map = writeMap(flatMap(4, { nodes: [{ kinds: ["core:bush", "core:tree"], first, kind: Uint8Array.of(0, 1),
    x: Uint16Array.of(10 * 1024, 13 * 1024), z: Uint16Array.of(9 * 1024, 10 * 1024), yaw: new Uint16Array(2) }] }));
  const { h, ada, me } = camp({ place: { map, at: () => ({ x: 141, z: 146 }) } });
  try {
    const { e, rec } = tame(h, ada, "bronto", { at: { x: 138, z: 146 }, saddled: true });
    expect(h.reg.craftAt[rec.saddle]).toBe(id("smithy"));
    h.world.ents.yaw[e] = h.host.creatures.mind.look[e] = 0;
    ride(h, ada, e);
    const p = pilot(h, ada);
    p.yaw = p.pitch = 0;
    expect(until(h, () => h.world.ents.yaw[e] === 0, 4)).toBe(true);
    p.buttons = BTN_PRIMARY;
    expect(until(h, () => rec.inv!.total(id("berry")) > 0 && rec.inv!.total(id("wood")) > 0, 2)).toBe(true);
    p.buttons = 0;
    expect(h.host.items.inv(me).total(id("berry"))).toBe(0);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

artTest("a Bronto carries four wood foundations and lets the driver build on top", () => {
  const { h, ada } = camp({ tribe: "Woodland", items: { piece_wall_wood: 1 }, place: { map: writeMap(flatMap(4)), at: () => ({ x: 141, z: 146 }) } });
  try {
    const { e, rec } = tame(h, ada, "bronto", { at: { x: 138, z: 146 } });
    rec.saddle = id("saddle_bronto_platform");
    h.host.refreshBody(rec);
    expect(h.reg.craftAt[rec.saddle]).toBe(id("smithy"));
    h.world.ents.yaw[e] = h.host.creatures.mind.look[e] = 0;
    ride(h, ada, e);
    const p = pilot(h, ada), { ents, structs } = h.world;
    p.yaw = p.pitch = 0;
    h.run(1200);
    press(h, ada, BTN_USE);
    h.run(600);
    expect(pos(h, ada).y).toBeCloseTo(ents.y[e]! + 5.875, 1);
    press(h, ada, BTN_USE);
    h.run(600);
    expect(ada.driving).toBe(e);
    const bob = survivor(h, "bob");
    const z = ents.z[e]!;
    h.say(bob, `tp ${ents.x[e]!+1.5} ${ents.y[e]!+6} ${z-1}`);
    h.run(600);
    p.moveZ = 1;
    h.run(800);
    expect(ents.z[e]!).toBeCloseTo(z, 2);
    expect(pos(h, bob).y).toBeCloseTo(ents.y[e]! + 5.875, 1);
    p.moveZ = 0;
    put(h, bob, { x: 150, z: 151 });
    h.run(600);
    const timber = id("piece_foundation_wood");
    h.host.items.mint(rec, timber, 4);
    press(h, ada, BTN_CROUCH);
    const f = [...structs.frames.carried][0]!;
    expect(f?.live).toBe(4);
    expect(f.carrier).toBe(rec.pid);
    expect(rec.inv!.total(timber)).toBe(0);
    const before = f.oz;
    p.moveZ = 1;
    h.run(1500);
    p.moveZ = 0;
    h.run(600);
    expect(f.oz - before).toBeGreaterThan(STRUCT_UNITS);
    expect(f.oz).toBe(Math.round(STRUCT_UNITS * (ents.z[e]! - 1.5)));
    expect(ada.world!.structs.frames.get(f.gid)?.oz).toBe(f.oz);
    press(h, ada, BTN_USE);
    h.run(600);
    expect(pos(h, ada).y).toBeCloseTo(f.oy / STRUCT_UNITS, 1);
    takeInHand(h, ada, id("piece_wall_wood"));
    const wall = keyOf("wall_wood", 1, -2, 0, 0);
    let code = -1;
    ada.onPlaced = result => { code = result.code; };
    ada.command(CMD_PLACE, w => writeJoin(w, 0, f.gid, ...wall));
    h.run(300);
    expect(code).toBe(RESULT_OK);
    expect(structs.refAt(f.gid, ...wall)).toBeGreaterThanOrEqual(0);
    p.pitch = .3;
    press(h, ada, BTN_USE);
    h.run(600);
    expect(ada.driving).toBe(e);
    p.yaw = Math.PI / 2;
    h.run(3800);
    expect(f.yaw).toBe(ents.yaw[e]!);
    expect(f.ox / STRUCT_UNITS).toBeCloseTo(ents.x[e]! - 1.5, 1);
    expect(structs.refAt(f.gid, ...wall)).toBeGreaterThanOrEqual(0);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

artTest("a survivor can cross under the belly but each Bronto leg blocks", () => {
  const { h } = camp({});
  try {
    const bl = new Blockers(), me = id("survivor"), bronto = id("bronto");
    bl.add(h.reg, 1, bronto, 0, 0, 0, Math.PI / 2, false, me, 0, 0, 5, 0);
    for (const height of [.55, h.reg.bodyHeight[me]!]) {
      for (const z of [-1.5, 0, 1.5]) expect(pushOut(bl, me, 0, 0, z, 0, height, 0)).toBe(false);
      for (const side of [-1, 1]) {
        expect(pushOut(bl, me, -2.3, 0, side * 1.3, 0, height, 0)).toBe(true);
        expect(pushOut(bl, me, 2.2, 0, side * .87, 0, height, 0)).toBe(true);
      }
    }
    expect(pushOut(bl, me, 0, .4, 1, 0, 1.8, 0)).toBe(true);
  } finally { h.host.shutdown(); }
});
