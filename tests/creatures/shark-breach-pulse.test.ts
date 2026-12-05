import { expect } from "bun:test";
import { test } from "../fixtures/needs-art.ts";
import { AnimState, bodySeed } from "../../shared/anim/pose.ts";
import { seatFrame, SEAT_FLOATS } from "../../shared/anim/seat.ts";
import { poseCreatureOn } from "../../shared/anim/creature.ts";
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
    a.rollWait[e] = 3;
    h.server.players.onSaddlePulse.emit(e, c);
    expect(h.host.projectiles.fired).toBe(0);
    a.rollWait[e] = 0;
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
