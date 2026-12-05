import { expect } from "bun:test";
import { test } from "../fixtures/needs-art.ts";
import { AnimState, bodySeed } from "../../shared/anim/pose.ts";
import { seatFrame, SEAT_FLOATS } from "../../shared/anim/seat.ts";
import { poseCreatureOn } from "../../shared/anim/creature.ts";
import { MODE_SWIM } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { EVENT_SHOT } from "../../shared/net/protocol.ts";
import { riddenShark } from "../fixtures/shark-breach.ts";

test("airborne plasma leaves the pitched aperture at full speed within its gimbal", () => {
  const { h, a, c, e, rec, rider, session, air } = riddenShark();
  try {
    const pulse = h.reg.saddlePulse[rec.saddle]!;
    rider.engrams.push(pulse.engram);
    h.host.items.mint(rec, pulse.fuel, 2);
    const turn = (degrees: number) => Math.round(degrees * 65536 / 360);
    air(23, 98, -2, 8, turn(-55));
    c.heldPitch = turn(-75);
    const st = new AnimState(), anim = h.world.anims[rec.kind]!;
    st.unpack(a.anim[e]!, a.cue[e]!); st.seed = bodySeed(e);
    poseCreatureOn(anim, st, h.world.tick, h.world, a.x[e]!, a.y[e]!, a.z[e]!, 0);
    const barrel = new Float64Array(SEAT_FLOATS);
    seatFrame(anim.rig.solved, anim.rig.sockets.get(pulse.sockets[0]!)!, a.x[e]!, a.y[e]!, a.z[e]!, 0, barrel, 0);
    h.server.players.onSaddlePulse.emit(e, c);
    h.run(100);
    const shot = session.events.find(s => s.kind === EVENT_SHOT && s.shooter === e);
    if (!shot || shot.kind !== EVENT_SHOT) throw new Error("No airborne saddle shot");
    const speed = Math.hypot(shot.vx, shot.vy, shot.vz);
    expect(speed).toBeCloseTo(h.reg.ammoSpeed[pulse.ammo]!, 0);
    expect(Math.asin(shot.vy / speed) * 180 / Math.PI).toBeCloseTo(-75, 0);
    expect(Math.hypot(shot.x - barrel[0]!, shot.y - barrel[1]!, shot.z - barrel[2]!)).toBeLessThan(.10);
    h.run(650);
    air(23, 98, -2, 8, turn(-55));
    c.heldPitch = turn(45);
    h.server.players.onSaddlePulse.emit(e, c);
    h.run(100);
    const last = session.events.findLast(s => s.kind === EVENT_SHOT && s.shooter === e);
    if (!last || last.kind !== EVENT_SHOT) throw new Error("No second saddle shot");
    expect(Math.asin(last.vy / Math.hypot(last.vx, last.vy, last.vz)) * 180 / Math.PI).toBeCloseTo(-20, 0);
    expect(h.host.items.inv(rec).total(pulse.fuel)).toBe(0);
  } finally { h.host.shutdown(); }
});

for (const dry of [false, true]) test(dry ? "an impact blocks the saddle until the tumble ends on land"
  : "an impact blocks the saddle until the tumble ends underwater", () => {
  const { h, a, c, e, rec, rider, air } = riddenShark([{ kind: "core:ceiling", x: 96, y: 14, z: 98, yaw: 0 }]);
  try {
    h.host.setSetting("Knockdowns", "false");
    const p = h.reg.tamedMove[a.kind[e]!]!, pulse = h.reg.saddlePulse[rec.saddle]!;
    rider.engrams.push(pulse.engram);
    h.host.items.mint(rec, pulse.fuel, 2);
    if (dry) h.world.hf.seaLevel = -Infinity;
    air(11.7, 98, 14, 0);
    let hit = -1, recovered = false;
    h.server.players.onMountBreachHit.on(() => { hit = h.world.tick; });
    for (let i = 0; i < 3 && hit < 0; i++) h.server.tick();
    expect(hit).toBeGreaterThan(0);
    while (h.world.tick < hit + p.breach!.tumbleTicks) {
      h.server.players.onSaddlePulse.emit(e, c);
      expect(h.host.projectiles.fired).toBe(0);
      recovered ||= dry ? !!(a.flags[e]! & F_GROUNDED) : a.mode[e] === MODE_SWIM;
      h.server.tick();
    }
    expect(recovered).toBe(true);
    expect(h.host.items.inv(rec).total(pulse.fuel)).toBe(2);
    h.server.players.onSaddlePulse.emit(e, c);
    expect(h.host.projectiles.fired).toBe(1);
  } finally { h.host.shutdown(); }
});

for (const clean of [false, true]) test(clean ? "a clean water entry leaves the saddle ready"
  : "a broadside water entry leaves the saddle ready", () => {
  const { h, a, c, e, rec, rider, air } = riddenShark();
  try {
    const pulse = h.reg.saddlePulse[rec.saddle]!, breach = h.reg.tamedMove[a.kind[e]!]!.breach!;
    rider.engrams.push(pulse.engram);
    h.host.items.mint(rec, pulse.fuel, 1);
    const pitch = clean ? -14500 : 9800;
    air(10.6, 98, -9, 1, pitch);
    c.heldPitch = pitch;
    for (let t = 0; t < 12 && a.mode[e] !== MODE_SWIM; t++) h.server.tick();
    expect(a.mode[e]).toBe(MODE_SWIM);
    expect(a.rollWait[e]).toBe(clean ? breach.cleanTicks : breach.flopTicks);
    h.server.players.onSaddlePulse.emit(e, c);
    expect(h.host.projectiles.fired).toBe(1);
  } finally { h.host.shutdown(); }
});
