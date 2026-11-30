// A bonded dog's errand belongs to its record. Its body walks each leg and its inventory carries what it takes.
import { CUE_ROAR, LAYER_EAT } from "../shared/anim/pose.ts";
import type { SpeciesDef } from "../shared/content/defs.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { SESSION_ALIVE, TEXT_NOTICE } from "../shared/net/protocol.ts";
import { F_AWAKE } from "../shared/sim/entities.ts";
import { BLUEPRINT_KG, FLAG_BLUEPRINT, FLAG_ON, HOTBAR_SLOTS, stackOf } from "../shared/sim/items.ts";
import { latLonText, latOf, lonOf } from "../shared/world/coords.ts";
import { HIT_NONE, HIT_STRUCTURE, castWorld, rayHit } from "../shared/world/ray.ts";
import type { Beds } from "./beds.ts";
import type { Creatures } from "./creatures.ts";
import type { Death } from "./death.ts";
import type { GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import type { Persistence } from "./persist/persistence.ts";
import { DOG_BOND } from "./pitbull-bond.ts";
import { freeAt, freePlace, reachBarredTo } from "./place.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { moved, saved } from "./saved.ts";
import { STAT_WEIGHT, statOf, type Survival } from "./survival.ts";
import type { ServerWorld } from "./world.ts";

const Job = { None: 0, Kit: 1, Bed: 2, Seek: 3, Bark: 4, Lead: 5, Return: 6, Hold: 7, Recover: 8, Guard: 9 } as const;
type Job = (typeof Job)[keyof typeof Job];
const RESCUE = part(() => ({
  job: Job.None as Job, assisting: false, cache: 0, bed: 0, helper: 0, due: 0, refused: [] as number[], note: "",
}));
type Mission = ReturnType<typeof RESCUE.make>;
interface Point { x: number; y: number; z: number; }
interface Journey { best: number; since: number; until: number; }

saved({
  name: "pitbull-rescue",
  has: rec => (rec.part(RESCUE)?.job ?? Job.None) !== Job.None,
  write(rec, w) {
    const m = rec.part(RESCUE)!;
    w.u8(m.job); w.bool(m.assisting); w.uint53(m.cache); w.uint53(m.bed); w.uint53(m.helper); w.uint53(m.due);
    w.string(m.note); w.u16(m.refused.length);
    for (const pid of m.refused) w.uint53(pid);
  },
  read(rec, r, from) {
    const m = rec.own(RESCUE);
    m.job = r.u8() as Job; m.assisting = r.bool(); m.cache = r.uint53(); m.bed = r.uint53(); m.helper = r.uint53(); m.due = r.uint53();
    m.note = r.string(256);
    const n = r.u16();
    if (m.job < Job.Kit || m.job > Job.Guard) { from.refused = true; return; }
    for (let i = 0; i < n; i++) m.refused.push(r.uint53());
  },
  rebase(rec, delta) { const m = rec.part(RESCUE); if (m) m.due = moved(m.due, delta); },
});

/** A recovering dog keeps its record while its body is absent. */
export const recoveringPitbull = (rec: EntityRecord): boolean => rec.part(RESCUE)?.job === Job.Recover;

interface RescueContext {
  world: ServerWorld; records: Records; game: GameServer; items: Items; creatures: Creatures;
  survival: Survival; death: Death; beds: Beds; persistence: Persistence | null;
  dogOf(ownerPid: number): EntityRecord | undefined;
  cooldown(): number;
  walkTo(e: number, x: number, z: number): boolean;
  stop(e: number): void;
  guard?(e: number, owner: number): void;
}

export class PitbullRescue {
  private readonly active = new Set<number>();
  private readonly journeys = new Map<number, Journey>();

  private readonly ctx: RescueContext;

  constructor(ctx: RescueContext) {
    this.ctx = ctx;
    ctx.creatures.onRemove.on(e => {
      const dog = ctx.records.byPid.get(ctx.world.ents.pid[e]!);
      if (dog && this.busy(dog) && !recoveringPitbull(dog)) this.cancel(dog);
    });
  }

  /** Restores only errands with unfinished work. Waiting dogs keep their status on their records. */
  resume(): void {
    for (const dog of this.ctx.records.byPid.values()) {
      const job = dog.part(RESCUE)?.job;
      if (job && job !== Job.Hold) this.active.add(dog.pid);
    }
  }

  busy(dog: EntityRecord): boolean { return !!dog.part(RESCUE)?.job; }

  status(dog: EntityRecord): string {
    const m = dog.part(RESCUE);
    if (!m?.job) return "";
    if (m.job === Job.Recover) return `Recovering for ${Math.max(0, Math.ceil((m.due - this.ctx.world.tick) / TICK_RATE))}s.`;
    return m.note;
  }

  private position(rec: EntityRecord): Point {
    const e = this.ctx.records.entOf.get(rec.pid), a = this.ctx.world.ents;
    return e === undefined ? rec : { x: a.x[e]!, y: a.y[e]!, z: a.z[e]! };
  }

  private notice(pid: number, words: string): void {
    for (const c of this.ctx.game.clients) if (c?.active && c.pid === pid) this.ctx.game.sendText(c, TEXT_NOTICE, words);
  }

  private change(dog: EntityRecord, job: Job, note: string): Mission {
    const m = dog.own(RESCUE), e = this.ctx.records.entOf.get(dog.pid);
    m.job = job; m.note = note;
    if (job === Job.Kit || job === Job.None || job === Job.Recover) m.assisting = false;
    this.journeys.delete(dog.pid);
    if (job && job !== Job.Hold) this.active.add(dog.pid);
    else this.active.delete(dog.pid);
    if (e !== undefined) {
      this.ctx.stop(e);
      this.ctx.creatures.mind.follow(e, -1);
      this.ctx.creatures.keepMoving(e, job === Job.Kit || job === Job.Bed || job === Job.Seek || job === Job.Return || job === Job.Lead);
    }
    if (job) dog.follow = 0;
    this.ctx.records.dirty.add(dog.pid);
    if (job === Job.Hold || job === Job.Guard) {
      const p = this.position(dog);
      const dims = this.ctx.world.hf.dims, place = latLonText(latOf(dims, p.z), lonOf(dims, p.x));
      this.notice(dog.part(DOG_BOND)!.owner, `${dog.name || "Your dog"}: ${note} ${place}.`);
    }
    return m;
  }

  cancel(dog: EntityRecord): boolean {
    if (!this.busy(dog) || recoveringPitbull(dog)) return false;
    this.change(dog, Job.None, "");
    return true;
  }

  ownerDied(owner: EntityRecord, cachePid: number): void {
    const dog = this.ctx.dogOf(owner.pid), cache = this.ctx.records.byPid.get(cachePid);
    if (!dog || !cache || dog.grown > this.ctx.world.tick || dog.stored || dog.out || dog.dead) return;
    const bond = dog.part(DOG_BOND);
    if (bond?.owner !== owner.pid || dog.team !== owner.team || (!dog.part(RESCUE)?.assisting && dog.follow !== owner.pid) || !this.ctx.records.entOf.has(dog.pid)) return;
    const m = this.change(dog, Job.Kit, "Finding your death cache.");
    m.cache = cachePid; m.bed = bond.home;
  }

  ownerDown(owner: EntityRecord): void {
    const dog = this.ctx.dogOf(owner.pid);
    if (dog?.follow === owner.pid && !this.busy(dog)) this.help(dog, owner);
  }

  help(dog: EntityRecord, owner: EntityRecord): boolean {
    if (dog.part(DOG_BOND)?.owner !== owner.pid || dog.team !== owner.team || dog.dead || dog.out || dog.stored || !this.ctx.records.entOf.has(dog.pid) || this.busy(dog)) return false;
    const assisting = dog.follow === owner.pid;
    const m = this.change(dog, Job.Seek, "Looking for a tribemate.");
    m.assisting = assisting;
    m.refused.length = 0; m.helper = 0;
    return true;
  }

  private helpers(owner: EntityRecord): EntityRecord[] {
    const found: EntityRecord[] = [];
    if (!owner.team) return found;
    for (const c of this.ctx.game.clients) {
      if (!c?.active || c.state !== SESSION_ALIVE || c.ent < 0 || c.pid === owner.pid) continue;
      const rec = this.ctx.records.byPid.get(c.pid);
      if (rec && rec.team === owner.team && !rec.out && !rec.dead) found.push(rec);
    }
    return found;
  }

  answer(dog: EntityRecord, helper: EntityRecord): boolean {
    const m = dog.part(RESCUE), owner = this.ctx.records.byPid.get(dog.part(DOG_BOND)?.owner ?? 0);
    const e = this.ctx.records.entOf.get(dog.pid);
    if (m?.job !== Job.Bark || m.helper !== helper.pid || !owner || !this.helpers(owner).includes(helper) || e === undefined || !this.near(e, this.position(helper))) return false;
    this.change(dog, Job.Lead, "Leading help back.");
    this.notice(helper.pid, `Follow ${dog.name || "the dog"} to ${owner.name || "your tribemate"}.`);
    return true;
  }

  /** The dog drops all its actual possessions before its body leaves. */
  defeat(dog: EntityRecord): boolean {
    const bond = dog.part(DOG_BOND);
    if (!bond?.owner) return false;
    if (recoveringPitbull(dog)) return true;
    const { world, records, death, creatures, persistence, survival } = this.ctx;
    const e = records.entOf.get(dog.pid), p = this.position(dog);
    dog.x = p.x; dog.y = p.y; dog.z = p.z;
    const m = this.change(dog, Job.Recover, "");
    m.due = Math.max(1, world.tick + Math.ceil(Math.max(0, this.ctx.cooldown()) * TICK_RATE));
    death.dropAll(dog, p.x, p.y, p.z);
    dog.dead = true;
    if (e !== undefined) {
      world.ents.died[e] = world.ents.gen[e]!;
      persistence?.detach(dog.pid);
      creatures.remove(e);
    }
    survival.forget(dog.pid);
    this.notice(bond.owner, `${dog.name || "Your dog"} dropped its pack and is recovering.`);
    return true;
  }

  private recover(dog: EntityRecord, owner: EntityRecord | undefined, m: Mission): void {
    const { world, creatures, persistence, survival } = this.ctx;
    if (world.tick < m.due) return;
    const bond = dog.part(DOG_BOND)!;
    const bed = owner ? this.ctx.beds.placeFor(owner, bond.home) : null;
    const p = bed ?? (owner && this.ctx.records.entOf.has(owner.pid) && !owner.dead ? this.position(owner) : dog);
    const move = world.reg.move[dog.kind]!;
    if (!freePlace(world, p.x, p.y, p.z, move.radius, move.height, dog.team, move.stepUp, move.slopeCos)) return;
    const prior = [dog.x, dog.y, dog.z];
    dog.x = freeAt.x; dog.y = freeAt.y; dog.z = freeAt.z;
    survival.refill(dog);
    dog.dead = false;
    const e = creatures.adopt(dog);
    if (e < 0) {
      [dog.x, dog.y, dog.z] = [prior[0]!, prior[1]!, prior[2]!];
      dog.dead = true;
      return;
    }
    persistence?.attach(dog, e);
    survival.touch(dog);
    this.change(dog, Job.Hold, "Recovered and waiting.");
  }

  private near(e: number, to: Point, bedRef = -1): boolean {
    const world = this.ctx.world, a = world.ents;
    const x = a.x[e]!, y = a.y[e]! + .35, z = a.z[e]!;
    const dx = to.x - x, dy = to.y + .35 - y, dz = to.z - z, far = Math.hypot(dx, dy, dz);
    if (far > 2.5 || reachBarredTo(world, e, x, y, z, to.x, to.y + .35, to.z)) return false;
    if (far < .01) return true;
    const hit = castWorld(world, x, y, z, dx / far, dy / far, dz / far, far);
    return hit === HIT_NONE || (hit === HIT_STRUCTURE && rayHit.ref === bedRef);
  }

  /** One route may detour. It gives up when it stops making progress or exhausts its travel time. */
  private travel(dog: EntityRecord, e: number, to: Point, bedRef = -1): "there" | "walking" | "blocked" {
    if (this.near(e, to, bedRef)) return "there";
    const { world, creatures } = this.ctx, p = this.position(dog), tick = world.tick;
    creatures.keepMoving(e, true);
    const far = Math.hypot(to.x - p.x, to.z - p.z, to.y - p.y);
    let j = this.journeys.get(dog.pid);
    if (!j) {
      j = { best: far, since: tick, until: tick + Math.ceil((45 + 4 * far / Math.max(1, creatures.movesOf(e).walkSpeed)) * TICK_RATE) };
      this.journeys.set(dog.pid, j);
    }
    if (far + .5 < j.best) { j.best = far; j.since = tick; }
    if (tick - j.since > 35 * TICK_RATE || tick > j.until) return "blocked";
    if (this.ctx.walkTo(e, to.x, to.z)) return "walking";
    // A bed or a survivor can occupy its own goal. Approach a free side within reach.
    const yaw = Math.atan2(p.x - to.x, p.z - to.z);
    for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const angle = yaw + turn * Math.PI / 4;
      if (this.ctx.walkTo(e, to.x + 1.6 * Math.sin(angle), to.z + 1.6 * Math.cos(angle))) return "walking";
    }
    this.ctx.stop(e);
    return "walking";
  }

  private loadKit(dog: EntityRecord, cache: EntityRecord): number {
    const { items, world } = this.ctx, src = items.inv(cache), dst = items.inv(dog);
    const limit = statOf(world.reg.defs[dog.kind] as SpeciesDef, dog.genome, STAT_WEIGHT, 0);
    // At full capacity the movement controller roots the dog.
    let left = Math.max(0, limit - 1e-6 - dst.weight(items.table)), moved = 0;
    const hot = Math.min(src.cap, src.bag + HOTBAR_SLOTS);
    const ranges = [[hot, src.cap], [src.bag, hot], [0, src.bag]] as const;
    for (const [first, end] of ranges) for (let s = first; s < end; s++) {
      const item = src.item[s]!;
      if (!item) continue;
      const flags = src.flags[s]! & ~FLAG_ON;
      const gear = (items.table.weight[src.ammo[s]!] ?? 0) * src.loaded[s]! + (items.table.weight[src.attach[s]!] ?? 0);
      const kg = flags & FLAG_BLUEPRINT ? BLUEPRINT_KG : items.table.weight[item]!;
      let n = Math.min(src.count[s]!, kg > 0 ? Math.floor((left - gear) / kg) : left >= gear ? src.count[s]! : 0);
      for (const merge of [true, false]) for (let slot = 0; slot < dst.bag && n > 0; slot++) {
        const other = dst.item[slot]!;
        if ((other !== 0) !== merge) continue;
        if (other && (other !== item || dst.flags[slot] !== flags || dst.quality[slot] !== src.quality[s] ||
          !dst.sameStyle(slot, src, s) || dst.count[slot]! >= stackOf(item, flags, items.table))) continue;
        const take = items.move(cache, s, dog, slot, n);
        if (take > 0) { left -= kg * take + gear; n -= take; moved += take; }
      }
    }
    return moved;
  }

  /** Only dogs with an unfinished job are visited. Physics and pathfinding run at their normal rates. */
  step(): void {
    if (!this.active.size || this.ctx.world.tick % 6 !== 0) return;
    for (const pid of this.active) {
      const dog = this.ctx.records.byPid.get(pid), m = dog?.part(RESCUE);
      if (!dog || !m?.job || dog.stored) { this.active.delete(pid); continue; }
      const owner = this.ctx.records.byPid.get(dog.part(DOG_BOND)?.owner ?? 0);
      if (m.job === Job.Recover) { this.recover(dog, owner, m); continue; }
      if (!owner) { this.change(dog, Job.Hold, "Waiting for its owner."); continue; }
      const e = this.ctx.records.entOf.get(pid);
      if (e === undefined || dog.out) continue;
      if (m.job === Job.Guard) {
        if ((this.ctx.world.ents.flags[e]! & F_AWAKE) && this.ctx.world.tick % 12 === 0) this.ctx.guard?.(e, this.ctx.records.entOf.get(owner.pid) ?? -1);
        continue;
      }
      if (m.job === Job.Kit || m.job === Job.Bed) this.kit(dog, owner, e, m);
      else this.aid(dog, owner, e, m);
    }
  }

  private kit(dog: EntityRecord, owner: EntityRecord, e: number, m: Mission): void {
    if (m.job === Job.Bed) {
      const bed = this.ctx.beds.placeFor(owner, m.bed);
      if (!bed) { this.change(dog, Job.Hold, "The home bed is gone. Holding the kit here."); return; }
      const way = this.travel(dog, e, bed, bed.ref);
      if (way === "there") this.change(dog, Job.Hold, "Waiting at home with the kit.");
      if (way === "blocked") this.change(dog, Job.Hold, "The bed is unreachable. Holding the kit here.");
      return;
    }
    const cache = this.ctx.records.byPid.get(m.cache);
    if (!cache || cache.expiresAt <= this.ctx.world.tick) { this.change(dog, Job.Hold, "The death cache is gone. Waiting here."); return; }
    const way = this.travel(dog, e, cache);
    if (way === "blocked") { this.change(dog, Job.Hold, "The death cache is unreachable. Waiting here."); return; }
    if (way !== "there") return;
    if (!this.ctx.beds.placeFor(owner, m.bed)) { this.change(dog, Job.Guard, "Guarding the death cache."); return; }
    if (!this.loadKit(dog, cache)) { this.change(dog, Job.Guard, "Guarding the cache. There is nothing I can carry."); return; }
    this.change(dog, Job.Bed, "Carrying your kit home.");
    this.ctx.creatures.cue(e, LAYER_EAT, true);
  }

  private aid(dog: EntityRecord, owner: EntityRecord, e: number, m: Mission): void {
    const { creatures, world } = this.ctx;
    const mates = this.helpers(owner), at = this.position(dog);
    let mate = mates.find(r => r.pid === m.helper);
    if (m.job === Job.Seek || m.job === Job.Bark) {
      if (!mate && m.job === Job.Bark) this.change(dog, Job.Seek, "Looking for another tribemate.");
      if (!mate) {
        const distance = (rec: EntityRecord): number => { const p = this.position(rec); return Math.hypot(p.x - at.x, p.z - at.z, p.y - at.y); };
        mate = mates.filter(r => !m.refused.includes(r.pid)).sort((a, b) => distance(a) - distance(b) || a.pid - b.pid)[0];
        if (!mate) { this.change(dog, Job.Return, "Returning to guard you."); return; }
        m.helper = mate.pid;
        this.journeys.delete(dog.pid);
        this.ctx.records.dirty.add(dog.pid);
      }
      const p = this.position(mate);
      if (m.job === Job.Bark && this.near(e, p)) {
        if (world.tick % (4 * TICK_RATE) === 0) creatures.cue(e, CUE_ROAR, false);
        return;
      }
      if (m.job === Job.Bark) this.change(dog, Job.Seek, "Following the tribemate.");
      const way = this.travel(dog, e, p);
      if (way === "blocked") {
        m.refused.push(mate.pid); m.helper = 0;
        this.change(dog, Job.Seek, "Looking for another tribemate.");
      } else if (way === "there") {
        this.change(dog, Job.Bark, "Barking for help.");
        creatures.cue(e, CUE_ROAR, false);
        this.notice(mate.pid, `${dog.name || "A dog"} needs help. Press E near it to follow it back to ${owner.name || "its owner"}.`);
      }
      return;
    }
    if (m.job === Job.Lead) {
      if (!mate) { this.change(dog, Job.Seek, "Looking for another tribemate."); return; }
      const helper = this.position(mate);
      if (Math.hypot(helper.x - at.x, helper.z - at.z) > 8) {
        this.ctx.stop(e);
        this.journeys.delete(dog.pid);
        return;
      }
    }
    const way = this.travel(dog, e, this.position(owner));
    if (way === "there") {
      if (mate && m.job === Job.Lead) this.notice(mate.pid, `You reached ${owner.name || "your tribemate"}.`);
      this.change(dog, Job.Guard, "Guarding its owner.");
    } else if (way === "blocked") this.change(dog, Job.Hold, "Cannot reach its owner. Waiting here.");
  }
}
