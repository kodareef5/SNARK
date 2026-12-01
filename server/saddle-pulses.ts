// A powered saddle fires on the driver's secondary press from the socket on its swimming mount.
import { poseCreatureOn } from "../shared/anim/creature.ts";
import { AnimState, bodySeed } from "../shared/anim/pose.ts";
import { SEAT_FLOATS, seatFrame } from "../shared/anim/seat.ts";
import { TAU, clamp } from "../shared/math/scalar.ts";
import { MF_DOWN, MF_OUT, MF_ROOTED } from "../shared/sim/character.ts";
import { atDoor } from "../shared/sim/seats.ts";
import { lookDirection } from "../shared/world/ray.ts";
import type { GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import type { Progression } from "./progression.ts";
import type { Projectiles } from "./projectiles.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";

export function wireSaddlePulses(world: ServerWorld, game: GameServer, records: Records, items: Items,
    progression: Progression, shots: Projectiles, notice: (pid: number, text: string) => void): void {
  const barrels = new WeakMap<EntityRecord, { ready: number; next: number }>();
  const state = new AnimState(), muzzle = new Float64Array(SEAT_FLOATS), dir = [0, 0, 0];
  game.players.onMountSecondary.on((e, c) => {
    const { ents, reg, tick } = world, mount = records.byPid.get(ents.pid[e]!);
    const pulse = mount && reg.saddlePulse[mount.saddle];
    if (!pulse || !mount || mount.dead || mount.out || c.closed || c.ent < 0 || atDoor(ents.seatSlot[c.ent]!) ||
        ((ents.mflags[e]! | ents.mflags[c.ent]!) & (MF_DOWN | MF_OUT | MF_ROOTED)) !== 0) return;
    const old = barrels.get(mount), rider = records.byPid.get(c.pid);
    if (!rider || rider.dead || rider.out || tick < (old?.ready ?? 0)) return;
    if (!progression.knows(rider, pulse.engram)) return notice(c.pid, "Learn the Tek saddle engram to fire its emitters.");
    const side = old?.next ?? 0, anim = world.anims[mount.kind], socket = anim?.rig.sockets.get(pulse.sockets[side]!);
    if (!anim || !socket) return;
    if (!items.burnItem(mount, pulse.fuel, 1)) return notice(c.pid, "Load Element shards into the shark’s inventory.");
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, heading = ents.yaw[e]!, yaw = heading * TAU / 65536;
    state.unpack(ents.anim[e]!, ents.cue[e]!);
    state.seed = bodySeed(e);
    poseCreatureOn(anim, state, tick, world, x, y, z, yaw);
    seatFrame(anim.rig.solved, socket, x, y, z, yaw, muzzle, 0);
    // The paired apertures converge on the rider's sight line twenty metres ahead.
    const across = (muzzle[0]! - x) * Math.cos(yaw) - (muzzle[2]! - z) * Math.sin(yaw);
    const turn = ((c.heldYaw - heading + 32768) & 65535) - 32768;
    lookDirection(heading + clamp(turn, -2731, 2731) - Math.atan2(across, 20) * 65536 / TAU, clamp(c.heldPitch, -6372, 6372), dir);
    barrels.set(mount, { ready: tick + pulse.interval, next: 1 - side });
    shots.vehicleRound(c, rider, e, mount.saddle, pulse.ammo, muzzle[0]!, muzzle[1]!, muzzle[2]!, dir);
  });
}
