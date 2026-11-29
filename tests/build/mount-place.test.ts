// Where a turret may be set down: not past the limit within its range, not near another tribe's foundation, not where
// it could see nothing. The hard limit holds the newest over it from firing, and lets them go when one is removed or
// the setting is turned off.
import { expect, test } from "bun:test";
import { STRUCT_DEMOLISH } from "../../shared/world/upkeep.ts";
import { CMD_PLACE, CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { id, look, room, send, survivor } from "../kit/kit.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { writeNew } from "../../shared/net/place.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { plant, turretCamp } from "../fixtures/turrets.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import { start } from "../fixtures/slots.ts";

test("a turret past the limit within its range is refused, and one farther off is not", () => {
  const { h, ada } = turretCamp({ tribe: "Reds", rules: { LimitTurretsNum: 2, LimitTurretsRange: 2000 } });
  setDown(h, ada, "core:piece_turret_auto", 0, 3);
  setDown(h, ada, "core:piece_turret_auto", 3, 0);
  expect(() => setDown(h, ada, "core:piece_turret_auto", -3, 0)).toThrow(/not set down/);
  expect(ada.log.some(({ text: n }) => /Too many turrets near: 2 within 20 m/.test(n))).toBe(true);
  expect(h.host.mounts.count).toBe(2);
  expect(h.host.setSetting("bLimitTurretsInRange", "False")).toBe("");
  setDown(h, ada, "core:piece_turret_auto", -3, 0);
  expect(h.host.mounts.count).toBe(3);
});

test("a turret is refused near another tribe's foundation", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", items: { piece_turret_auto: 2 } });
  const bob = survivor(h, "bob", { at: { x: at.x + 20, z: at.z }, tribe: "Blues", items: { piece_foundation_wood: 1 } });
  setDown(h, bob, "core:piece_foundation_wood", 0, 3);
  expect(() => setDown(h, ada, "core:piece_turret_auto", 0, 3)).toThrow(/not set down/);
  expect(h.host.mounts.count).toBe(0);
});

test("a moved platform turret counts at its new place and keeps its settings", () => {
  const { h, me, at } = turretCamp({ tribe: "Reds" });
  const { structs } = h.world;
  const floor = start(h.world, id("foundation_wood"), at.x, at.y, at.z, 0, me.team);
  const frame = structs.frames.get(structs.frameAt(floor))!;
  frame.carrier = me.pid;
  const turret = plant(h, "core:turret_auto", at.x, at.z, me.team);
  structs.putOnDeck(turret.ref, frame);
  h.run(100);
  const mounts = h.host.mounts;
  const before = mounts.view(turret.id)!;
  expect(structs.moveFrame(frame.gid, frame.ox + 64 * STRUCT_UNITS, frame.oy + STRUCT_UNITS, frame.oz, frame.yaw)).toBe(true);
  const after = mounts.view(turret.id)!;
  expect([after.x, after.z]).toEqual([before.x + 64, before.z]);
  expect(after.y).toBeCloseTo(before.y + 1, 5);
  expect(after.settings).toEqual(before.settings);
  expect([mounts.countNear(before.x, before.z, 1), mounts.countNear(after.x, after.z, 1)]).toEqual([0, 1]);
  expect(mounts.bySlot.has(turret.ref)).toBe(false);
  expect(mounts.bySlot.get(turret.rec.at)).toBe(mounts.byId.get(turret.id));
});

test("a turret walled in on every side has no field of fire and is refused", () => {
  const { h, ada } = turretCamp({ place: room() });
  expect(() => setDown(h, ada, "core:piece_turret_auto", 0, 0.8)).toThrow(/not set down/);
  expect(ada.log.some(({ text: n }) => /no field of fire/.test(n))).toBe(true);
});

test("the hard limit holds the newest over it, and lets go on a removal or when turned off", () => {
  const { h, ada, me, at } = turretCamp({ tribe: "Reds", rules: { LimitTurretsNum: 2, LimitTurretsRange: 3000, bHardLimitTurretsInRange: true } });
  const ts = [0, 1, 2, 3].map((k) => plant(h, "core:turret_auto", at.x + k * 3, at.z + 2, me.team));
  look(h, ada, { x: at.x, y: h.world.hf.heightAt(at.x, at.z + 2) + 0.5, z: at.z + 2 });
  h.run(200);
  const limited = (): boolean[] => ts.map((t) => h.host.mounts.api().get(t.id)?.limited ?? false);
  expect(limited()).toEqual([false, false, true, true]);
  // The oldest is taken down: one of the newest fires again.
  const code = send(h, ada, CMD_STRUCT, (w) => (w.u32(ts[0]!.ref), w.u8(STRUCT_DEMOLISH)));
  h.run(300);
  expect(code).toBe(RESULT_OK);
  expect(h.host.mounts.api().get(ts[0]!.id)).toBeNull();
  expect(limited().slice(1)).toEqual([false, false, true]);
  expect(h.host.setSetting("bHardLimitTurretsInRange", "False")).toBe("");
  h.run(100);
  expect(limited().slice(1)).toEqual([false, false, false]);
});

/** Ada and a tribe mate each set a turret down in the same tick. */
function twoAtOnce(limit: number): { placed: number; ticks: number[] } {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { LimitTurretsNum: limit, LimitTurretsRange: 2000 } });
  const bea = survivor(h, "bea", { at: { x: at.x + 1, z: at.z - 1 }, tribe: "Reds", items: { piece_turret_auto: 1 } });
  const ticks: number[] = [];
  h.host.build.onPlaced.on(() => void ticks.push(h.world.tick));
  takeInHand(h, ada, id("piece_turret_auto"));
  takeInHand(h, bea, id("piece_turret_auto"));
  const place = (s: typeof ada, dx: number, dz: number): void => {
    const e = h.ent(s);
    const [x, z] = [Math.round((h.world.ents.x[e]! + dx) * STRUCT_UNITS), Math.round((h.world.ents.z[e]! + dz) * STRUCT_UNITS)];
    s.command(CMD_PLACE, (w) => writeNew(w, 0, x, z, 0));
  };
  place(ada, 0, 3);
  place(bea, 3, 0);
  h.run(500);
  return { placed: h.host.mounts.count, ticks };
}

test("control: two turrets set down at once both stand, in the same tick", () => {
  const r = twoAtOnce(5);
  expect(r.placed).toBe(2);
  expect(r.ticks[0]).toBe(r.ticks[1]);
});

test("two turrets set down in the same tick are both counted against the limit", () => {
  expect(twoAtOnce(1).placed).toBe(1);
});
