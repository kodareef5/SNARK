// A powered saddle fires from the aperture on the mount's current pose.
import { poseCreatureOn } from "../shared/anim/creature.ts";
import { AnimState, bodySeed } from "../shared/anim/pose.ts";
import { SEAT_FLOATS, seatFrame } from "../shared/anim/seat.ts";
import { TAU } from "../shared/math/scalar.ts";
import { MF_DOWN, MF_OUT, MF_ROOTED, MODE_WALK } from "../shared/sim/character.ts";
import { F_GROUNDED } from "../shared/sim/entities.ts";
import { ACT_NONE } from "../shared/sim/weapon.ts";
import { atDoor } from "../shared/sim/seats.ts";
import { saddleDirection } from "../shared/sim/aim.ts";
import type { GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import type { Progression } from "./progression.ts";
import type { Projectiles } from "./projectiles.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";

/** Installs saddle firing and returns the mount’s firing delay after a breach impact. */
export function wireSaddlePulses(world: ServerWorld, game: GameServer, records: Records, items: Items,
    progression: Progression, shots: Projectiles, notice: (pid: number, text: string) => void): (mount: EntityRecord, ticks: number) => void {
  const barrels = new WeakMap<EntityRecord, { ready: number; next: number }>();
  const state = new AnimState(), muzzle = new Float64Array(SEAT_FLOATS), dir = [0, 0, 0];
  game.players.onSaddlePulse.on((e, c) => {
    const { ents, reg, tick } = world, mount = records.byPid.get(ents.pid[e]!);
    const pulse = mount && reg.saddlePulse[mount.saddle];
    if (!pulse || !mount || mount.dead || mount.out || c.closed || c.ent < 0 || atDoor(ents.seatSlot[c.ent]!) ||
        ((ents.mflags[e]! | ents.mflags[c.ent]!) & (MF_DOWN | MF_OUT | MF_ROOTED)) !== 0) return;
    const airborne = reg.tamedMove[mount.kind]?.breach && ents.mode[e] === MODE_WALK && !(ents.flags[e]! & F_GROUNDED);
    const old = barrels.get(mount), rider = records.byPid.get(c.pid);
    if (!rider || rider.dead || rider.out || tick < (old?.ready ?? 0)) return;
    if (pulse.volley && !ents.actTicks[e]) {
      if (!items.inv(mount).total(pulse.fuel)) {
        ents.act[e] = ACT_NONE;
        ents.creatureCooldown[e] = 0;
        ents.pose(e, tick);
        notice(c.pid, "Load Element into the Tek Anky’s inventory.");
      }
      return;
    }
    if (!pulse.volley && !progression.knows(rider, pulse.engram)) return notice(c.pid, "Learn the Tek saddle engram to fire its emitters.");
    const side = old?.next ?? 0, anim = world.anims[mount.kind], socket = anim?.rig.sockets.get(pulse.sockets[side]!);
    if (!anim || !socket) return;
    if (pulse.volley && !anim.rig.sockets.has(pulse.sockets[1])) return;
    if (!items.burnItem(mount, pulse.fuel, 1)) return notice(c.pid, pulse.volley ? "Load Element into the Tek Anky’s inventory." : "Load Element shards into the mount’s inventory.");
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, heading = ents.yaw[e]!, yaw = heading * TAU / 65536;
    state.unpack(ents.anim[e]!, ents.cue[e]!);
    state.seed = bodySeed(e);
    poseCreatureOn(anim, state, tick, world, x, y, z, yaw);
    barrels.set(mount, { ready: tick + pulse.interval, next: pulse.volley ? 0 : 1 - side });
    for (let barrel = side; barrel <= (pulse.volley ? 1 : side); barrel++) {
      seatFrame(anim.rig.solved, anim.rig.sockets.get(pulse.sockets[barrel]!)!, x, y, z, yaw, muzzle, 0);
      // The paired apertures converge on the rider's sight line twenty metres ahead.
      const across = (muzzle[0]! - x) * Math.cos(yaw) - (muzzle[2]! - z) * Math.sin(yaw);
      saddleDirection(heading, airborne ? ents.tilt[e]! : 0, c.heldYaw, c.heldPitch, across, dir);
      shots.vehicleRound(c, rider, e, mount.saddle, pulse.ammo, muzzle[0]!, muzzle[1]!, muzzle[2]!, dir, barrel);
    }
  });
  return (mount, ticks) => {
    const old = barrels.get(mount);
    barrels.set(mount, { ready: Math.max(old?.ready ?? 0, world.tick + ticks), next: old?.next ?? 0 });
  };
}
