import { electricSwimmer } from "../shared/sim/school.ts";
import { poseCreatureOn } from "../shared/anim/creature.ts";
import { AnimState, bodySeed } from "../shared/anim/pose.ts";
import { boneToModel } from "../shared/anim/skeleton.ts";
import { ZONE_TORSO } from "../shared/anim/human.ts";
import type { CreatureAttackDef } from "../shared/content/defs.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { makeHandle } from "../shared/ids.ts";
import { TAU } from "../shared/math/scalar.ts";
import { EVENT_BREATH, S_EVENT } from "../shared/net/protocol.ts";
import { youngScale } from "../shared/sim/breeding.ts";
import { DMG_ENERGY, DMG_FIRE } from "../shared/sim/damage.ts";
import { breathPoint, CONTACT, FORK, LAUNCH, MIST_TICKS, STREAM, STREAM_HIT, breathVelocity, fireball, type Breath, type Point } from "../shared/sim/wyvern.ts";
import { castWorld, HIT_NONE, rayHit } from "../shared/world/ray.ts";
import type { CreatureContactContext } from "./creature-combat.ts";
import type { Client, GameServer } from "./game.ts";
import type { EntityRecord } from "./records.ts";

export type BreathEvent = (caster: number, phase: number, species: number, serial: number, p: Point, v: Point, target?: number, forkFrom?: number) => void;
interface Shot {
  owner: EntityRecord; gen: number; b: Breath; attack: CreatureAttackDef;
  id: number; from: Point; velocity: Point; age: number; mist: number;
}
const zero: Point = [0, 0, 0];

export function broadcastBreath(game: GameServer, visible: (c: Client, e: number) => boolean): BreathEvent {
  return (caster, phase, species, serial, p, v, target = -1, forkFrom = -1) => {
    for (const c of game.clients) {
      if (!c?.active || c.closed || c.ent < 0 || Math.hypot(c.body.x - p[0], c.body.y - p[1], c.body.z - p[2]) > 115) continue;
      // Both ends of a fork can give away hidden bodies.
      if (!visible(c, caster) || (target >= 0 && !visible(c, target)) || (forkFrom >= 0 && !visible(c, forkFrom))) continue;
      const w = game.begin(S_EVENT);
      w.u8(EVENT_BREATH); w.u8(phase); w.u16(species); w.u32(serial);
      for (const n of p) w.f32(n);
      for (const n of v) w.f32(n);
      if (electricSwimmer(game.world.reg.ids[species])) w.u32(makeHandle(caster, game.world.ents.gen[caster]!));
      game.endOwn(c);
    }
  };
}

function attackOf(b: Breath): CreatureAttackDef {
  return { name: b.name, clip: "breath_" + b.element, socket: "mouth", radius: b.radius, reach: b.reach, stamina: b.stamina,
    damage: b.damage, ticks: b.ticks, lands: b.release, through: b.release + (b.count - 1) * b.interval,
    type: b.element === "fire" ? "fire" : "energy", ...(b.element === "ice" && { slow: { multiplier: .58, seconds: 2.5 } }) };
}

/** Mouth release is evaluated on the authoritative, ground-fitted pose. A client can only request a cast. */
export class WyvernFlights {
  private readonly state = new AnimState();
  private readonly local = new Float64Array(3);
  private readonly live: Shot[] = [];
  private serial = 0;

  private readonly ctx: CreatureContactContext;
  private readonly targets: (e: number, from: Point, to: Point, radius: number) => readonly number[];
  private readonly clear: (a: Point, b: Point) => boolean;

  constructor(ctx: CreatureContactContext, targets: WyvernFlights["targets"], clear: WyvernFlights["clear"]) {
    this.ctx = ctx;
    this.targets = targets;
    this.clear = clear;
  }

  cast(e: number, actor: EntityRecord, b: Breath, spit?: CreatureAttackDef): void {
    const { world } = this.ctx, { ents, tick } = world;
    const held = b.element !== "fire" || !!ents.creatureSide[e];
    if (!held) {
      if (ents.actTicks[e] !== b.release) return;
      b = fireball(b);
    }
    const pulse = (ents.actTicks[e]! - b.release) / b.interval;
    if (!Number.isInteger(pulse) || pulse < 0 || pulse >= b.count) return;
    const anim = world.anims[actor.kind], mouth = anim?.rig.sockets.get("mouth");
    if (!anim || !mouth) return;
    const yaw = ents.yaw[e]! * TAU / 65536, pitch = ents.pitch[e]! * TAU / 65536;
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    const size = ents.grown[e] ? youngScale(world.reg.birthScale[actor.kind]!, ents.span[e]!, ents.grown[e]!, tick) : 1;
    this.state.unpack(ents.anim[e]!, ents.cue[e]!);
    this.state.seed = bodySeed(e);
    this.state.ridden = !!ents.driven[e];
    poseCreatureOn(anim, this.state, tick, world, x, y, z, yaw, size);
    boneToModel(anim.rig.solved, mouth.bone, mouth.x, mouth.y, mouth.z, this.local);
    const [a, h, c] = this.local, co = Math.cos(yaw), si = Math.sin(yaw);
    const from: Point = [x + size * (co * a! + si * c!), y + size * h!, z + size * (co * c! - si * a!)];
    const chest: Point = [x, y + (spit ? world.reg.bodyHeight[actor.kind]! * .5 : 1.8) * size, z];
    if (!this.clear(chest, from) || this.barrier(actor, chest, from) < Infinity) return;
    const attack = spit ?? attackOf(b);
    const stream = b.count > 1;
    const velocity = breathVelocity(b, yaw, pitch);
    // Only projectiles need separate serials. A stream follows its caster.
    const id = stream ? e : this.serial = (this.serial + 1) >>> 0;
    const shot = { owner: actor, gen: ents.gen[e]!, b, attack, id, from, velocity, age: 0, mist: 0 };
    if (stream) this.move(e, shot, true);
    else {
      this.live.push(shot);
      this.ctx.breath?.(e, LAUNCH, actor.kind, id, from, velocity);
    }
  }

  step(): void {
    let kept = 0;
    for (const shot of this.live) {
      const e = this.ctx.records.entOf.get(shot.owner.pid);
      if (e === undefined || shot.owner.dead || this.ctx.world.ents.gen[e] !== shot.gen) continue;
      if (shot.mist) {
        if (shot.mist % 15 === 0) this.splash(e, shot, shot.from, -1, .21);
        if (--shot.mist > 0) this.live[kept++] = shot;
      } else if (this.move(e, shot)) this.live[kept++] = shot;
    }
    this.live.length = kept;
  }

  private centre(v: number): Point {
    const { ents, reg } = this.ctx.world;
    return [ents.x[v]!, ents.y[v]! + reg.bodyHeight[ents.kind[v]!]! * .5, ents.z[v]!];
  }

  private immune(shot: Shot, v: number): boolean {
    const { ents, reg } = this.ctx.world;
    return reg.groundActions[ents.kind[v]!]?.soar?.breath?.element === shot.b.element;
  }

  private hit(shot: Shot, v: number, p: Point, zone: number, multiplier: number): void {
    if (this.immune(shot, v)) return;
    this.ctx.hit(shot.owner, v, shot.attack, undefined, p, zone, multiplier, true);
  }

  private barrier(by: EntityRecord, a: Point, b: Point): number {
    const { shells, tick } = this.ctx.world;
    if (!shells?.rows) return Infinity;
    const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2], len = Math.hypot(x, y, z);
    if (len < 1e-7) return Infinity;
    return shells.ray(this.ctx.breathFields?.passOf(by) ?? by.team, ...a, x / len, y / len, z / len, len, tick);
  }

  private move(e: number, shot: Shot, stream = false): boolean {
    const { b, from, velocity, owner, id } = shot;
    const limit = b.reach / b.speed;
    const a = breathPoint(from, velocity, b.gravity, shot.age / TICK_RATE);
    const time = stream ? limit : Math.min(limit, ++shot.age / TICK_RATE);
    const end = breathPoint(from, velocity, b.gravity, time);
    const dx = end[0]-a[0], dy = end[1]-a[1], dz = end[2]-a[2], len = Math.hypot(dx,dy,dz);
    if (len < 1e-7) return false;
    const wall = castWorld(this.ctx.world, ...a, dx/len, dy/len, dz/len, len) !== HIT_NONE ? rayHit.t : Infinity;
    const shell = this.barrier(owner, a, end);
    // Save the row before checking each target, which reuses the same ray result.
    const field = shell <= len && shell <= wall ? this.ctx.world.shells!.hit : -1;
    const blocked = wall <= len || field >= 0;
    let dist = Math.min(wall, shell, len), victim = -1, zone = ZONE_TORSO;
    for (const v of this.targets(e, a, end, b.radius)) {
      const hit = this.ctx.test(v, a, end, b.radius);
      if (!hit || hit.distance > dist) continue;
      const at = this.centre(v);
      if (!this.clear(a, at) || this.barrier(owner, a, at) < Infinity) continue;
      victim = v; dist = hit.distance; zone = hit.zone;
    }
    if (victim < 0 && !blocked && time < limit) return true;
    // Keep a burst just outside a wall so its own surface cannot hide it.
    const w = Math.max(0, dist - .025) / len;
    const p: Point = [a[0]+dx*w, a[1]+dy*w, a[2]+dz*w];
    if (stream) {
      const hit = victim >= 0 || blocked;
      this.ctx.breath?.(e, hit ? STREAM_HIT : STREAM, owner.kind, id, from, p, victim);
      if (!hit) return false;
    } else this.ctx.breath?.(e, CONTACT, owner.kind, id, p, zero, victim);
    if (victim >= 0) this.hit(shot, victim, p, zone, 1);
    else if (field >= 0) {
      this.ctx.breathFields?.strikeField(field, {
        by: owner, x: from[0], z: from[2], item: 0, base: b.damage, type: b.element === "fire" ? DMG_FIRE : DMG_ENERGY,
        quality: 1, draw: 1, attack: 1, torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0,
      }, 1, false, ...p);
    }
    if (b.element === "lightning" && victim >= 0) this.splash(e, shot, p, victim, .5);
    if (b.element === "fire") this.splash(e, shot, p, victim, .45);
    if (b.element !== "poison" || b.corrosion || shot.attack.spit) return false;
    this.splash(e, shot, p, victim, .7);
    shot.from = p; shot.mist = MIST_TICKS;
    return true;
  }

  private splash(e: number, shot: Shot, p: Point, exclude: number, power: number): void {
    const arc = shot.b.element === "lightning";
    const sites: { v: number; at: Point; distance: number }[] = [];
    for (const v of this.targets(e, p, p, shot.b.splash)) {
      if (v === exclude || this.immune(shot, v)) continue;
      const at = this.centre(v), d = Math.hypot(at[0]-p[0],at[1]-p[1],at[2]-p[2]);
      // A large animal can have its head in the cloud with its centre outside.
      // Test the posed hit volumes for overlap. Arcs jump to the centre itself.
      if (d > shot.b.splash && (arc || !this.ctx.test(v, p, p, shot.b.splash))) continue;
      if (this.clear(p, at) && this.barrier(shot.owner, p, at) === Infinity) sites.push({ v, at, distance: d });
    }
    if (arc) sites.sort((a,b) => a.distance - b.distance);
    for (const { v, at } of arc ? sites.slice(0,2) : sites) {
      if (arc) this.ctx.breath?.(e, FORK, shot.owner.kind, shot.id, p, at, v, exclude);
      this.hit(shot, v, at, ZONE_TORSO, power);
    }
  }
}
