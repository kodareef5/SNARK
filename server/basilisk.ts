import { TICK_RATE } from "../shared/coords.ts";
import { BURIED, DIG_WAIT, emergingTicks } from "../shared/sim/burrow.ts";
import { BTN_CROUCH, MF_DOWN, MF_OUT, MF_ROOTED, MODE_WALK } from "../shared/sim/character.ts";
import { atDoor } from "../shared/sim/seats.ts";
import { ACT_COOL, ACT_EQUIP, ACT_NONE } from "../shared/sim/weapon.ts";
import { lookDirection } from "../shared/world/ray.ts";
import type { Buffs } from "./buffs.ts";
import type { Combat } from "./combat.ts";
import type { GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import type { Projectiles } from "./projectiles.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";

function body(world: ServerWorld, e: number): number {
  const { ents } = world, mount = ents.seat[e]! - 1;
  return mount >= 0 && ents.gen[mount] === ents.seatGen[e] ? mount : e;
}

export function concealed(world: ServerWorld, e: number): boolean {
  const m = body(world, e);
  return world.ents.creatureMode[m] === BURIED && !!world.reg.combat[world.ents.kind[m]!]?.burrow;
}

export function digging(world: ServerWorld, e: number): boolean {
  const { ents } = world;
  return !!world.reg.combat[ents.kind[e]!]?.burrow &&
    (ents.creatureMode[e] === BURIED || ents.act[e] === ACT_EQUIP || ents.act[e] === ACT_COOL);
}

export function wireBasilisk(world: ServerWorld, game: GameServer, records: Records, items: Items,
    combat: Combat, buffs: Buffs, shots: Projectiles, notice: (pid: number, text: string) => void): void {
  const { ents, reg } = world, kind = reg.index.get("core:basilisk");
  if (kind === undefined) return;
  const venom = reg.index.get("core:basilisk_venom");
  combat.onCreatureHit.on((by, target, attack) => {
    if (by.kind !== kind || attack !== world.reg.combat[kind]?.primary || !venom) return;
    const victim = records.byPid.get(ents.pid[target]!);
    if (!victim || victim.dead || victim.out || buffs.has(victim, venom)) return;
    const def = reg.defs[victim.kind];
    if (def?.type === "species" && !def.boss && !def.still && !def.vehicle && combat.creatureHostile(by, victim)) {
      buffs.give(victim, venom, by.pid);
    }
  });
  combat.onHarm.on((victim, points) => {
    const target = records.entOf.get(victim.pid);
    if (target === undefined || points <= 0) return;
    const e = body(world, target);
    if (!digging(world, e) || ents.act[e] === ACT_COOL) return;
    ents.creatureSide[e] = ents.hold[e] = ents.act[e] === ACT_EQUIP ? 1 : 0;
    ents.actTicks[e] = emergingTicks(ents.act[e]!, ents.actTicks[e]!);
    ents.act[e] = ACT_COOL;
    ents.creatureMode[e] = 0;
    ents.creatureCooldown[e] = DIG_WAIT;
    ents.pose(e, world.tick);
  });

  const launcher = reg.index.get("core:rocket_launcher"), rocket = reg.index.get("core:rocket");
  const ready = new WeakMap<EntityRecord, number>(), d = [0, 0, 0];
  game.players.onMountInput.on((e, c) => {
    if (!(c.pressed & BTN_CROUCH) || ents.kind[e] !== kind || !launcher || !rocket ||
        c.closed || c.ent < 0 || atDoor(ents.seatSlot[c.ent]!) || ents.mode[e] !== MODE_WALK ||
        ents.act[e] !== ACT_NONE || concealed(world, e) ||
        ((ents.mflags[e]! | ents.mflags[c.ent]!) & (MF_DOWN | MF_OUT | MF_ROOTED))) return;
    const rider = records.byPid.get(c.pid);
    if (!rider || rider.dead || rider.out || (ready.get(rider) ?? 0) > world.tick) return;
    const slot = combat.heldSlot(rider), inv = items.inv(rider);
    if (slot < 0 || inv.item[slot] !== launcher || inv.ammo[slot] !== rocket ||
        !inv.dur[slot] || !items.spend(rider, slot)) return notice(c.pid, "Equip a loaded rocket launcher before mounting.");
    ready.set(rider, world.tick + 4 * TICK_RATE);
    items.wear(rider, slot, 1);
    lookDirection(c.heldYaw, c.heldPitch, d);
    shots.vehicleRound(c, rider, e, launcher, rocket, ents.x[c.ent]!, ents.y[c.ent]! + 1.02, ents.z[c.ent]!, d);
  });
}
