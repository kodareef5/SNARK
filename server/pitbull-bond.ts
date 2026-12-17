import { latLonText, latOf, lonOf } from "../shared/world/coords.ts";
import { TICK_RATE, YAW_UNITS } from "../shared/coords.ts";
import type { Clip } from "../shared/anim/clip.ts";
import { FADE, trickTravel } from "../shared/anim/creature.ts";
import { CUE_ROAR, CUE_STARTLE, LAYER_EAT } from "../shared/anim/pose.ts";
import { TAU, detCos, detSin } from "../shared/math/scalar.ts";
import { DOG_HELP, DOG_RECALL, DOG_STATUS, DOG_TRICK_ACT, DOG_TRICK_MIRROR, DOG_TRICK_PAW, DOG_TRICK_ROLL_OVER, PITBULL_BODY } from "../shared/pitbull.ts";
import { MF_DOWN, MF_OUT, MODE_WALK } from "../shared/sim/character.ts";
import { F_ALIVE, F_AWAKE, F_GROUNDED, F_HELD } from "../shared/sim/entities.ts";
import { ACT_NONE } from "../shared/sim/weapon.ts";
import { ORDER_ATTACK, ORDER_FOLLOW, ORDER_LEVEL, ORDER_MATE, ORDER_STAY, ORDER_UNMATE, RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_NOT_YOURS, RESULT_OBSTRUCTED, RESULT_OK, WHISTLE_RANGE } from "../shared/net/protocol.ts";
import { STANCE_PASSIVE } from "./behavior.ts";
import { castBeast } from "./cast/mark.ts";
import type { Client } from "./game.ts";
import type { Creatures, TrickStart } from "./creatures.ts";
import type { Items } from "./items.ts";
import type { Beds } from "./beds.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { saved } from "./saved.ts";
import type { Taming } from "./taming.ts";
import type { ServerWorld } from "./world.ts";
import type { PitbullTrail } from "./pitbull-trail.ts";
import type { PitbullRescue } from "./pitbull-rescue.ts";
import { creatureSize } from "./young-move.ts";

const TRICK_READY = F_ALIVE | F_AWAKE | F_GROUNDED;
export const DOG_BOND = part(() => ({ owner: 0, home: 0 }));
saved({
  name: "pitbull-bond",
  has: rec => !!rec.part(DOG_BOND)?.owner,
  write(rec, w) { const b = rec.part(DOG_BOND)!; w.uint53(b.owner); w.uint53(b.home); },
  read(rec, r) { const b = rec.own(DOG_BOND); b.owner = r.uint53(); b.home = r.uint53(); },
});

interface BondContext {
  world: ServerWorld;
  records: Records;
  creatures: Creatures;
  items: Items;
  taming: Taming;
  beds: Beds;
  trail: PitbullTrail;
  online(pid: number): boolean;
  travel(owner: EntityRecord): boolean;
  tameAllowed(dog: EntityRecord): boolean;
  notice(pid: number, text: string): void;
}

export class PitbullBond {
  readonly kind: number;
  private byOwner = new Map<number, number>();
  private offers = new Map<number, { by: number; at: number }>();
  private readonly meat: number[];
  private readonly spot = { x: 0, z: 0 };
  readonly rescue: PitbullRescue;
  private readonly ctx: BondContext;

  constructor(ctx: BondContext, rescue: PitbullRescue) {
    this.ctx = ctx;
    this.rescue = rescue;
    const reg = ctx.world.reg;
    this.kind = reg.index.get(PITBULL_BODY) ?? -1;
    this.meat = ["core:meat", "core:meat_cooked"].map(id => reg.index.get(id) ?? -1);
    for (const dog of ctx.records.byPid.values()) this.remember(dog);
    ctx.creatures.onAdopt.on((_e, dog) => this.remember(dog));
    ctx.creatures.onRemove.on(e => {
      if (ctx.world.ents.kind[e] !== this.kind) return;
      this.offers.delete(ctx.world.ents.pid[e]!);
      ctx.trail.release(e);
    });
  }

  private remember(dog: EntityRecord): void {
    const owner = dog.part(DOG_BOND)?.owner;
    if (owner && dog.kind === this.kind) this.byOwner.set(owner, dog.pid);
  }

  dogOf(owner: number): EntityRecord | undefined {
    const pid = this.byOwner.get(owner);
    return pid === undefined ? undefined : this.ctx.records.byPid.get(pid);
  }

  join(dog: EntityRecord, owner: EntityRecord): void {
    if (dog.kind !== this.kind || this.dogOf(owner.pid) || dog.part(DOG_BOND)?.owner) return;
    dog.own(DOG_BOND).owner = owner.pid;
    this.byOwner.set(owner.pid, dog.pid);
    dog.follow = owner.pid;
    dog.stance = STANCE_PASSIVE;
    const e = this.ctx.records.entOf.get(dog.pid);
    if (e !== undefined) this.ctx.creatures.mind.order(e, STANCE_PASSIVE);
    this.ctx.records.dirty.add(dog.pid);
  }

  use(c: Client, e: number, dog: EntityRecord): number {
    if (dog.kind !== this.kind || dog.out || castBeast(dog)) return -1;
    const { records, world, items, creatures, notice, taming } = this.ctx;
    const owner = records.byPid.get(c.pid);
    if (!owner || owner.out || owner.dead || !owner.team) return RESULT_DENIED;
    if (this.rescue.answer(dog, owner)) return RESULT_OK;
    const bond = dog.part(DOG_BOND);
    if (bond?.owner) {
      if (bond.owner !== owner.pid) return -1;
      creatures.cue(e, CUE_STARTLE, false);
      notice(c.pid, (dog.name || "Your dog") + " leans into your hand.");
      return RESULT_OK;
    }
    if (dog.team && dog.team !== owner.team) return RESULT_NOT_YOURS;
    if (this.dogOf(owner.pid)) {
      notice(c.pid, "Your companion is already bonded to you.");
      return RESULT_BUSY;
    }
    if (!this.ctx.tameAllowed(dog)) return RESULT_DENIED;
    const offer = this.offers.get(dog.pid);
    if (!offer || world.tick - offer.at > 30 * TICK_RATE) {
      const inv = items.inv(owner);
      const slot = inv.item.findIndex(item => this.meat.includes(item));
      if (slot < 0 || !items.burn(owner, slot, 1)) {
        notice(c.pid, "Offer the stray a piece of raw or cooked meat.");
        return RESULT_DENIED;
      }
      this.offers.set(dog.pid, { by: owner.pid, at: world.tick });
      creatures.mind.stay(e, world.tick + 3 * TICK_RATE);
      creatures.cue(e, LAYER_EAT, true);
      notice(c.pid, "The stray sniffs your hand and eats. Pet it to bond.");
      return RESULT_OK;
    }
    if (offer.by !== owner.pid || world.tick - offer.at < TICK_RATE) return RESULT_BUSY;
    if (!taming.give(dog, owner, 1, "befriended")) return RESULT_DENIED;
    this.offers.delete(dog.pid);
    creatures.cue(e, CUE_STARTLE, false);
    return RESULT_OK;
  }

  order(e: number, dog: EntityRecord, owner: EntityRecord, what: number, target: number): number | undefined {
    const bond = dog.part(DOG_BOND);
    if (!bond?.owner) return;
    if (bond.owner !== owner.pid) return RESULT_NOT_YOURS;
    if (what >= ORDER_LEVEL || what === ORDER_MATE || what === ORDER_UNMATE) return;
    if (dog.out || dog.dead || dog.stored !== 0) return RESULT_BUSY;
    const { trail, records } = this.ctx;
    if (what === ORDER_ATTACK) {
      const o = records.entOf.get(owner.pid);
      if (o === undefined || dog.grown || this.rescue.busy(dog) || this.ctx.world.ents.act[e] === DOG_TRICK_ACT) return RESULT_BUSY;
      if (!trail.attack(e, o, target)) return RESULT_INVALID;
      dog.follow = owner.pid;
    } else if (what === ORDER_FOLLOW || what === ORDER_STAY) {
      this.rescue.cancel(dog);
      dog.follow = what === ORDER_STAY ? 0 : owner.pid;
      if (dog.follow) trail.recall(e);
      else { trail.stop(e); trail.sit(e, true); }
    } else return RESULT_INVALID;
    dog.wander = false;
    records.dirty.add(dog.pid);
    return RESULT_OK;
  }

  private readyForTrick(e: number, dog: EntityRecord): boolean {
    const ents = this.ctx.world.ents;
    return !dog.dead && !dog.out && !this.rescue.busy(dog) && (ents.flags[e]! & (TRICK_READY | F_HELD)) === TRICK_READY &&
      ents.mode[e] === MODE_WALK && !(ents.mflags[e]! & (MF_OUT | MF_DOWN)) && !ents.driven[e] && !ents.seat[e];
  }

  private trickSpot(start: TrickStart, clip: Clip, age: number) {
    const x = trickTravel(clip, age, 0), z = trickTravel(clip, age, 2);
    this.spot.x = Math.fround(start.x + start.cos * x + start.sin * z);
    this.spot.z = Math.fround(start.z + start.cos * z - start.sin * x);
    return this.spot;
  }

  private trick(c: Client, e: number, dog: EntityRecord, hold: number): number {
    const { world, trail, creatures } = this.ctx, ents = world.ents;
    if (dog.part(DOG_BOND)?.owner !== c.pid) return RESULT_NOT_YOURS;
    if (ents.act[e] !== ACT_NONE || !this.readyForTrick(e, dog) || trail.attacking(e)) return RESULT_BUSY;
    if (Math.hypot(ents.x[e]! - c.body.x, ents.y[e]! - c.body.y, ents.z[e]! - c.body.z) > 20) return RESULT_FAR;
    const size = creatureSize(world, e), anim = world.anims[this.kind]?.atSize(size);
    const clip = anim?.trickClip(hold);
    if (!anim || !clip) return RESULT_INVALID;
    const x = ents.x[e]!, z = ents.z[e]!;
    const facing = Math.round(Math.atan2(c.body.x - x, c.body.z - z) * YAW_UNITS / TAU) & 65535;
    const yaw = facing * TAU / YAW_UNITS;
    const start = { tick: world.tick, x, z, cos: size * detCos(yaw), sin: size * detSin(yaw) };
    const end = this.trickSpot(start, clip, clip.frames - 1);
    if ((end.x !== x || end.z !== z) && !Number.isFinite(trail.trickFloor(e, end.x, end.z))) {
      hold |= DOG_TRICK_MIRROR;
      const mirror = anim.trickClip(hold)!;
      const other = this.trickSpot(start, mirror, mirror.frames - 1);
      if (!Number.isFinite(trail.trickFloor(e, other.x, other.z))) return RESULT_OBSTRUCTED;
    }
    trail.stop(e);
    ents.yaw[e] = creatures.mind.look[e] = facing;
    ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
    ents.act[e] = DOG_TRICK_ACT;
    ents.hold[e] = hold;
    ents.actTicks[e] = 0;
    creatures.trickStarts.set(e, start);
    ents.pose(e, world.tick);
    return RESULT_OK;
  }

  private playingTrick(e: number, dog: EntityRecord, start: TrickStart): boolean {
    const { world, creatures, trail } = this.ctx, ents = world.ents;
    if (ents.act[e] !== DOG_TRICK_ACT) {
      creatures.trickStarts.delete(e);
      return false;
    }
    const clip = world.anims[this.kind]?.atSize(creatureSize(world, e)).trickClip(ents.hold[e]!);
    const age = world.tick - start.tick;
    if (clip && age < clip.frames - 1 + FADE && this.readyForTrick(e, dog)) {
      const { x, z } = this.trickSpot(start, clip, age);
      const moved = x !== ents.x[e] || z !== ents.z[e];
      const y = moved ? trail.trickFloor(e, x, z) : ents.y[e]!;
      if (Number.isFinite(y)) {
        if (moved && ents.setPosition(e, x, y, z)) creatures.relocated(e);
        ents.actTicks[e] = age;
        return true;
      }
    }
    creatures.trickStarts.delete(e);
    ents.act[e] = ACT_NONE;
    ents.hold[e] = ents.actTicks[e] = 0;
    ents.pose(e, world.tick);
    return false;
  }

  whistle(c: Client, action: number): number {
    const { records, notice, world } = this.ctx;
    const owner = records.byPid.get(c.pid), dog = this.dogOf(c.pid);
    if (!owner || !dog) return RESULT_INVALID;
    const e = records.entOf.get(dog.pid);
    if (action === DOG_STATUS) {
      const text = this.rescue.status(dog) || (dog.stored ? "in a soul ball" : dog.follow ? "at heel" : "staying");
      const pos = e === undefined ? dog : { x: world.ents.x[e]!, z: world.ents.z[e]! };
      const where = latLonText(latOf(world.hf.dims, pos.z), lonOf(world.hf.dims, pos.x));
      notice(c.pid, `${dog.name || "Pit bull"} — ${text} (${where})`);
      return RESULT_OK;
    }
    if (c.ent < 0 || owner.out || owner.dead || e === undefined || owner.team !== dog.team || dog.stored || dog.out) return RESULT_DENIED;
    if (action >= DOG_TRICK_PAW && action <= DOG_TRICK_ROLL_OVER) return this.trick(c, e, dog, action - DOG_TRICK_PAW);
    if (action === DOG_RECALL) return this.order(e, dog, owner, ORDER_FOLLOW, -1) ?? RESULT_INVALID;
    if (action !== DOG_HELP) return RESULT_INVALID;
    if (Math.hypot(world.ents.x[e]! - c.body.x, world.ents.y[e]! - c.body.y, world.ents.z[e]! - c.body.z) > WHISTLE_RANGE) return RESULT_FAR;
    return this.rescue.help(dog, owner) ? RESULT_OK : RESULT_BUSY;
  }

  home(c: Client, bed: EntityRecord | null | undefined): number {
    const dog = this.dogOf(c.pid), owner = this.ctx.records.byPid.get(c.pid);
    if (!dog || !bed || !owner || owner.team !== dog.team || !this.ctx.beds.placeFor(owner, bed.pid)) return RESULT_DENIED;
    dog.own(DOG_BOND).home = bed.pid;
    this.ctx.records.dirty.add(dog.pid);
    this.ctx.notice(c.pid, (dog.name || "Your dog") + " will bring your kit here.");
    return RESULT_OK;
  }

  bark(e: number, target: number): void {
    const { world, records, notice, creatures } = this.ctx;
    creatures.cue(e, CUE_ROAR, false);
    if (target < 0) return;
    const dog = records.byPid.get(world.ents.pid[e]!);
    const owner = dog?.part(DOG_BOND)?.owner;
    if (!dog || !owner) return;
    const a = Math.atan2(world.ents.x[target]! - world.ents.x[e]!, world.ents.z[target]! - world.ents.z[e]!);
    const bearing = ["north", "northwest", "west", "southwest", "south", "southeast", "east", "northeast"][(Math.round(a * 4 / Math.PI) + 8) % 8];
    notice(owner, `${dog.name || "Your dog"} barks to the ${bearing}.`);
  }

  step(): void {
    const { records, trail, creatures } = this.ctx;
    for (const [ownerPid, dogPid] of this.byOwner) {
      const dog = records.byPid.get(dogPid);
      if (!dog) { this.byOwner.delete(ownerPid); continue; }
      const e = records.entOf.get(dogPid);
      if (e === undefined || dog.stored) continue;
      const start = creatures.trickStarts.get(e);
      if (start !== undefined && this.playingTrick(e, dog, start)) continue;
      if (this.rescue.busy(dog)) continue;
      const owner = records.byPid.get(ownerPid), o = records.entOf.get(ownerPid);
      if (dog.out || !owner || o === undefined || owner.dead || owner.out || dog.team !== owner.team || !this.ctx.online(ownerPid)) {
        trail.stop(e);
        trail.sit(e, !dog.out && dog.follow !== ownerPid);
        continue;
      }
      trail.step(e, o, dog.follow !== ownerPid, this.ctx.travel(owner));
    }
  }
}
