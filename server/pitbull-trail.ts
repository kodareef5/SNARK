// A bonded dog's ordinary walk, warning and short fight all use the creature movement step.
import { CUE_HURT_SHIFT } from "../shared/anim/pose.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { NULL_HANDLE } from "../shared/ids.ts";
import { CUE_DOG_SIT } from "../shared/pitbull.ts";
import { bodyMass } from "../shared/sim/body-mass.ts";
import { MF_DOWN, MF_OUT, MODE_FLYER } from "../shared/sim/character.ts";
import { F_ALIVE, F_AWAKE, F_GROUNDED, F_HELD, F_PLAYER, F_PROP } from "../shared/sim/entities.ts";
import { ACT_NONE, ACT_SWING } from "../shared/sim/weapon.ts";
import { capsuleFree, groundUnder, nothingBuilt, restingAt, settleOnto, stepOnto } from "../shared/world/collide.ts";
import { GROUND_FREE, groundAt } from "../shared/world/path.ts";
import { ROLE_DOOR } from "../shared/world/snap.ts";
import { Found } from "../shared/world/structures.ts";
import { GOAL_HEEL_RUN, GOAL_NONE, GOAL_RUN, GOAL_STAY, GOAL_WALK, STANCE_PASSIVE, TEMPER_FLEES, TEMPER_HUNTS, type Behavior } from "./behavior.ts";
import type { ServerWorld } from "./world.ts";
import { creatureSize } from "./young-move.ts";

const LOOK_RANGE = 22;
const LEASH = 26;
const SMALL_KG = 180;
const SCAN_TICKS = 12;
const FLANK_TICKS = 5;
const READY = F_ALIVE | F_AWAKE;

interface Trail {
  generation: number;
  target: number;
  until: number;
  big: boolean;
  warned: number;
  quiet: number;
  scan: number;
  move: number;
  side: number;
  catching: boolean;
  sent: boolean;
  pinned: boolean;
}

export interface TrailCues {
  bark?: (dog: number, target: number) => void;
  keepMoving?: (dog: number, on: boolean) => void;
}

export class PitbullTrail {
  private readonly states = new Map<number, Trail>();
  private readonly nearby = new Found();
  private readonly world: ServerWorld;
  private readonly mind: Behavior;
  private readonly cues: TrailCues;

  constructor(world: ServerWorld, mind: Behavior, cues: TrailCues = {}) {
    this.world = world;
    this.mind = mind;
    this.cues = cues;
    mind.avoidsGround = e => this.states.get(e)?.generation === world.ents.gen[e] ? this.fire : undefined;
  }

  private state(e: number): Trail {
    const generation = this.world.ents.gen[e]!;
    let state = this.states.get(e);
    if (state?.generation !== generation) {
      state = { generation, target: NULL_HANDLE, until: 0, big: false, warned: NULL_HANDLE, quiet: 0, scan: 0, move: 0, side: 1, catching: false, sent: false, pinned: false };
      this.states.set(e, state);
    }
    return state;
  }

  private hotOrDoor(x: number, z: number, doors: boolean): boolean {
    const { hf, structs, reg } = this.world, y = hf.heightAt(x, z), gap = 1.6;
    const n = structs.query(x - gap, z - gap, x + gap, z + gap, this.nearby, y - 0.2, y + 1.3);
    for (let i = 0; i < n; i++) {
      const ref = this.nearby.refs[i]!, t = structs.chunks[Math.floor(ref / 65536)]!, slot = ref & 65535;
      const kind = t.kind[slot]!;
      if (!reg.burning[kind] && !(doors && (reg.doorway[kind] || reg.role[kind] === ROLE_DOOR))) continue;
      if (Math.hypot(t.x[slot]! - x, t.z[slot]! - z) < gap) return true;
    }
    return false;
  }

  private readonly fire = (x: number, z: number): boolean => this.hotOrDoor(x, z, false);

  private canStand(e: number, x: number, z: number, doors = false): boolean {
    const body = this.mind.walkerOf(e);
    return !!body && Number.isFinite(x + z) && groundAt(this.world, body, x, z) === GROUND_FREE && !this.hotOrDoor(x, z, doors);
  }

  trickFloor(e: number, x: number, z: number): number {
    if (!this.canStand(e, x, z, true)) return NaN;
    const w = this.world, p = this.mind.walkerOf(e)!, y = w.ents.y[e]!;
    const distance = Math.hypot(x - w.ents.x[e]!, z - w.ents.z[e]!);
    const rise = distance * Math.sqrt(1 / (p.slopeCos * p.slopeCos) - 1);
    const low = y - Math.max(rise, p.stepDown), high = y + Math.max(rise, p.stepUp), r = p.radius, h = p.height;
    if (nothingBuilt(w, x, z, r, low, high + h)) {
      const floor = groundUnder(w.hf, x, z, r);
      return floor >= low && floor <= high ? floor : NaN;
    }
    if (capsuleFree(w, x, y, z, r, h)) {
      const on = restingAt(w, x, y, z, r, h, .02, p.slopeCos);
      return Number.isFinite(on) ? on : settleOnto(w, x, z, low, low, y, r, h, p.slopeCos);
    }
    return capsuleFree(w, x, high, z, r, h) ? stepOnto(w, x, z, y, high, r, h, p.slopeCos) : NaN;
  }

  /** A rescue can send the same dog along a dry route. */
  walkTo(dog: number, x: number, z: number): boolean {
    this.state(dog);
    if (!this.canStand(dog, x, z)) return false;
    this.sit(dog, false);
    this.mind.goTo(dog, x, z, GOAL_RUN);
    return true;
  }

  private wait(e: number): void {
    if (this.mind.goalPace[e] !== GOAL_STAY) this.mind.goTo(e, this.world.ents.x[e]!, this.world.ents.z[e]!, GOAL_STAY);
  }

  private park(dog: number): void {
    const { ents } = this.world, x = ents.x[dog]!, z = ents.z[dog]!;
    if (!this.canStand(dog, x, z, true)) {
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4, gx = x + Math.sin(a) * 2.8, gz = z + Math.cos(a) * 2.8;
        if (this.canStand(dog, gx, gz, true)) {
          this.mind.goTo(dog, gx, gz, GOAL_WALK);
          return;
        }
      }
    }
    this.wait(dog);
  }

  private keep(dog: number, s: Trail, on: boolean): void {
    if (on === s.pinned) return;
    s.pinned = on;
    this.cues.keepMoving?.(dog, on);
  }

  /** Stops the current action immediately. The caller holds Stay across ticks and saves. */
  stop(dog: number): void {
    const s = this.state(dog);
    this.keep(dog, s, false);
    s.target = NULL_HANDLE;
    s.move = 0;
    s.catching = false;
    this.mind.order(dog, STANCE_PASSIVE);
    if (this.mind.leader[dog]! >= 0 || this.mind.wanders[dog]) this.mind.follow(dog, -1);
    this.mind.pressed[dog] = 0;
    const ents = this.world.ents;
    if (ents.act[dog] === ACT_SWING) {
      ents.act[dog] = ACT_NONE;
      ents.actTicks[dog] = 0;
      ents.pose(dog, this.world.tick);
    }
    this.wait(dog);
  }

  recall(dog: number): void {
    this.stop(dog);
    this.sit(dog, false);
  }

  sit(dog: number, on: boolean): void {
    const ents = this.world.ents, cue = ents.cue[dog]!;
    const next = on ? cue | CUE_DOG_SIT : cue & ~CUE_DOG_SIT;
    if (cue === next) return;
    ents.cue[dog] = next;
    this.world.history.cued(dog);
  }

  release(dog: number): void {
    if (this.states.get(dog)?.generation === this.world.ents.gen[dog]) {
      this.stop(dog);
      this.sit(dog, false);
      this.mind.goTo(dog, 0, 0, GOAL_NONE);
    }
    this.states.delete(dog);
  }

  private range(a: number, b: number): number {
    const e = this.world.ents;
    return Math.hypot(e.x[a]! - e.x[b]!, e.y[a]! - e.y[b]!, e.z[a]! - e.z[b]!);
  }

  private awake(e: number): boolean {
    const b = this.world.ents;
    return e >= 0 && (b.flags[e]! & (READY | F_HELD | F_PROP | F_PLAYER)) === READY && !(b.mflags[e]! & (MF_OUT | MF_DOWN));
  }

  private valid(dog: number, owner: number, prey: number): boolean {
    const { ents, reg } = this.world;
    if (!this.awake(prey) || prey === dog || ents.team[prey] !== 0 || ents.driven[prey]) return false;
    const def = reg.defs[ents.kind[prey]!];
    return def?.type === "species" && def.class === "creature" && this.range(dog, prey) <= LEASH && (owner < 0 || this.range(owner, prey) <= LEASH);
  }

  private reachablePrey(dog: number, owner: number, prey: number): boolean {
    const { reg, ents } = this.world;
    return this.valid(dog, owner, prey) && (!reg.flies[ents.kind[prey]!] ||
      (ents.mode[prey] !== MODE_FLYER && (ents.flags[prey]! & F_GROUNDED) !== 0));
  }

  private fit(dog: number): boolean {
    const { ents, tick } = this.world;
    return this.awake(dog) && ents.grown[dog]! <= tick && ((ents.cue[dog]! >>> CUE_HURT_SHIFT) & 3) < 2;
  }

  private ownerReady(dog: number, owner: number): boolean {
    const ents = this.world.ents;
    return owner >= 0 && (ents.flags[owner]! & (F_ALIVE | F_PLAYER)) === (F_ALIVE | F_PLAYER) &&
      !(ents.mflags[owner]! & (MF_DOWN | MF_OUT)) && !this.world.trust.isTarget(ents.team[dog]!, ents.team[owner]!);
  }

  attacking(dog: number): boolean {
    return this.state(dog).target !== NULL_HANDLE || this.mind.targetOf(dog) >= 0;
  }

  attack(dog: number, owner: number, prey: number): boolean {
    const { reg, ents, tick } = this.world;
    if (!this.fit(dog) || !this.ownerReady(dog, owner) || !this.reachablePrey(dog, owner, prey) || !this.mind.sees(dog, prey) || !this.mind.sees(owner, prey)) return false;
    this.stop(dog);
    this.sit(dog, false);
    const s = this.state(dog);
    s.target = ents.handleOf(prey);
    s.big = bodyMass(reg, ents.kind[prey]!, creatureSize(this.world, prey)) > SMALL_KG;
    s.until = tick + (s.big ? 6 : 10) * TICK_RATE;
    s.sent = false;
    if (!s.big) this.mind.attack(dog, prey);
    return true;
  }

  private look(dog: number, owner: number, s: Trail): void {
    const { ents, tick } = this.world;
    if (tick < s.scan) return;
    s.scan = tick + SCAN_TICKS;
    const target = this.mind.nearWild(ents.x[dog]!, ents.z[dog]!, LOOK_RANGE, e => {
      if (!this.valid(dog, owner, e)) return false;
      const prey = this.mind.targetOf(e);
      return (this.mind.temper(e) === TEMPER_HUNTS || prey === dog || (owner >= 0 && prey === owner)) && this.mind.sees(dog, e);
    });
    if (target < 0) { s.warned = NULL_HANDLE; return; }
    const handle = ents.handleOf(target);
    if (handle === s.warned || tick < s.quiet) return;
    s.warned = handle;
    s.quiet = tick + 3 * TICK_RATE;
    this.mind.face(dog, ents.x[target]!, ents.z[target]!);
    this.cues.bark?.(dog, target);
  }

  guard(dog: number, owner = -1): void {
    if (this.awake(dog)) this.look(dog, owner, this.state(dog));
  }

  private circle(dog: number, prey: number, s: Trail): void {
    const { ents, reg, tick } = this.world, px = ents.x[prey]!, pz = ents.z[prey]!;
    const dx = ents.x[dog]! - px, dz = ents.z[dog]! - pz;
    const distance = Math.hypot(dx, dz);
    const reach = Math.max(4, reg.reach[ents.kind[prey]!]! * creatureSize(this.world, prey) + 2.5);
    if (!s.sent && distance <= reach + 3 && this.mind.temper(prey) !== TEMPER_FLEES && this.mind.sees(dog, prey)) {
      // A single bark can turn the wild animal's attention. It makes its own decisions after that.
      this.mind.defend(prey, dog);
      if (s.warned !== s.target || tick >= s.quiet) this.cues.bark?.(dog, prey);
      s.warned = s.target;
      s.quiet = tick + 3 * TICK_RATE;
      s.sent = true;
    }
    const from = Math.atan2(dx, dz);
    for (const turn of [s.side, -s.side]) {
      const angle = from + turn * 0.65;
      if (this.walkTo(dog, px + Math.sin(angle) * reach, pz + Math.cos(angle) * reach)) {
        s.side = turn;
        return;
      }
    }
    this.stop(dog);
  }

  private heelTo(dog: number, owner: number, x: number, z: number, s: Trail): boolean {
    if (!this.canStand(dog, x, z, true)) return false;
    const { ents } = this.world, size = creatureSize(this.world, dog);
    const form = this.world.anims[ents.kind[dog]!]?.atSize(size);
    const canter = form?.gaits.find(g => g.clip === form.rig.clips.get("canter"));
    if (!canter && !form?.gaits.some(g => g.clip === form.rig.clips.get("walk_fast"))) {
      this.mind.goTo(dog, x, z, this.range(dog, owner) > 7 ? GOAL_RUN : GOAL_WALK);
      return true;
    }
    const vx = ents.vx[owner]!, vz = ents.vz[owner]!;
    const distance = Math.hypot(x - ents.x[dog]!, z - ents.z[dog]!);
    s.catching = distance > (s.catching ? 1.5 : 3);
    const ownerSpeed = Math.hypot(vx, vz);
    const catchup = size * Math.max(canter?.speed ?? 5.8, distance * .8);
    const pace = s.catching ? Math.max(ownerSpeed + 1, catchup) : ownerSpeed || size * (form?.walkGait?.speed ?? 1.1);
    const body = this.mind.walkerOf(dog)!;
    const walk = body.walkSpeed * ents.speedQ[dog]! / 1000, sprint = pace > walk;
    // Round down so the dog never gains on an owner holding a steady pace.
    const effort = Math.min(127, Math.floor(pace * 127 / (sprint ? walk * body.sprintMul : walk)));
    // Aim past the moving spot so the dog can keep walking between flank checks.
    if (ownerSpeed > 0) {
      const ahead = FLANK_TICKS / TICK_RATE + 1 / ownerSpeed;
      const gx = x + vx * ahead, gz = z + vz * ahead;
      if (this.canStand(dog, gx, gz, true)) { x = gx; z = gz; }
    }
    this.mind.goTo(dog, x, z, sprint ? GOAL_HEEL_RUN : GOAL_WALK, effort);
    return true;
  }

  private heel(dog: number, owner: number, s: Trail): void {
    const ents = this.world.ents, yaw = ents.yaw[owner]! * Math.PI / 32768;
    const fx = Math.sin(yaw), fz = Math.cos(yaw), px = ents.x[owner]!, pz = ents.z[owner]!;
    for (const side of [s.side, -s.side]) {
      const x = px + fz * 2.1 * side - fx * 1.5, z = pz - fx * 2.1 * side - fz * 1.5;
      if (!this.heelTo(dog, owner, x, z, s)) continue;
      s.side = side;
      return;
    }
    // A narrow passage can fit a single file. Leave several steps for the owner to turn around.
    const x = px - fx * 3.4, z = pz - fz * 3.4;
    if (!this.heelTo(dog, owner, x, z, s)) this.park(dog);
  }

  step(dog: number, owner: number, stay = false, travelling = false): void {
    const { tick, ents } = this.world, s = this.state(dog);
    this.sit(dog, stay);
    const following = !stay && !travelling && this.ownerReady(dog, owner);
    const canTravel = (ents.flags[dog]! & (F_ALIVE | F_HELD | F_PROP | F_PLAYER)) === F_ALIVE && !(ents.mflags[dog]! & (MF_OUT | MF_DOWN));
    this.keep(dog, s, following && canTravel && this.range(dog, owner) > 22);
    if (!this.awake(dog)) return;
    if (this.mind.stance[dog] !== STANCE_PASSIVE) this.mind.order(dog, STANCE_PASSIVE);
    if (this.mind.leader[dog]! >= 0 || this.mind.wanders[dog]) this.mind.follow(dog, -1);
    if (!this.ownerReady(dog, owner) || stay) {
      this.stop(dog);
      if (stay && !travelling && this.ownerReady(dog, owner)) this.look(dog, owner, s);
      return;
    }
    if (travelling) {
      if (s.target !== NULL_HANDLE || this.mind.targetOf(dog) >= 0) this.stop(dog);
      this.park(dog);
      return;
    }
    if (s.target !== NULL_HANDLE) {
      const prey = ents.resolve(s.target);
      if (!this.fit(dog) || !this.reachablePrey(dog, owner, prey) || tick >= s.until || !this.mind.sees(dog, prey) ||
        (!s.big && this.mind.targetOf(dog) !== prey)) this.stop(dog);
      else {
        if (s.big && tick >= s.move) { s.move = tick + FLANK_TICKS; this.circle(dog, prey, s); }
        return;
      }
    }
    // A group attack whistle cannot override the bonded dog's own order.
    if (this.mind.targetOf(dog) >= 0) this.stop(dog);
    this.look(dog, owner, s);
    if (tick < s.move) return;
    s.move = tick + FLANK_TICKS;
    this.heel(dog, owner, s);
  }
}
