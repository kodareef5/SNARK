// A knockout tame uses the arithmetic in shared/sim/taming.ts. Each bite is a deadline computed
// from the creature's hunger, so a tame finishes on the same tick watched or not (D77).

import { SHELL_MODE, SHELL_SPECIES } from "../shared/anim/shell.ts";
import { watchOf } from "../shared/sim/sentry.ts";
import { reachBarred } from "./place.ts";
import { TICK_RATE } from "../shared/coords.ts";
import type { BitReader } from "../shared/net/codec.ts";
import { CUE_DEAD, CUE_NONE, CUE_STARTLE } from "../shared/anim/pose.ts";
import { BOX_OPEN, EVENT_TAMED, EVENT_WHISTLE, MAX_NAME_BYTES, MOVE_AUTO, ORDER_ALL, ORDER_ATTACK, ORDER_FOLLOW, ORDER_LAND, ORDER_LEVEL, ORDER_MATE, ORDER_MOVE, ORDER_PATROL, ORDER_RETRACT, ORDER_EMERGE, ORDER_SEED, ORDER_STANCE, ORDER_STAY, ORDER_UNMATE, ORDER_UNSADDLE, ORDER_WANDER, ORDER_YOURS, RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_FULL, RESULT_INVALID, RESULT_NOT_YOURS, RESULT_OK, RESULT_STALE, SESSION_ALIVE, S_EVENT, SENTRY_OFF, SENTRY_WILD, WHISTLE_RANGE } from "../shared/net/protocol.ts";
import { GOAL_NONE, MIND_FLEE, STANCE_YOURS } from "./behavior.ts";
import type { TameOrders } from "./courses.ts";
import type { Creatures } from "./creatures.ts";
import type { ParasaurSentry } from "./sentry.ts";
import type { Progression } from "./progression.ts";
import { Rng } from "../shared/rng.ts";
import { MF_DOWN, MODE_WALK, STAMINA_UNITS, STANCE_STAND, stanceEye } from "../shared/sim/character.ts";
import { STAT_COUNT } from "../shared/sim/genome.ts";
import { F_ALIVE, F_GROUNDED, F_HELD, F_PROP } from "../shared/sim/entities.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../shared/sim/items.ts";
import type { DeadlineHeap } from "../shared/sim/schedule.ts";
import { bonusLevels, effectiveness, harmCost, pieceCost, pieceWorth, tameNeeded } from "../shared/sim/taming.ts";
import { V_FOOD, V_HEALTH, V_OXYGEN, V_TORPOR } from "../shared/sim/vitals.ts";
import type { Buffs } from "./buffs.ts";
import type { Client, GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import type { EntityRecord, Records } from "./records.ts";
import { saved } from "./saved.ts";
import type { Riding } from "./riding.ts";
import type { Rules } from "./settings/rules.ts";
import type { Lists } from "./settings/lists.ts";
import { STAT_MELEE, STAT_SPEED, statOf, type Survival } from "./survival.ts";
import type { Tribes } from "./tribes.ts";
import type { ServerWorld } from "./world.ts";
import type { TameLimits } from "./tame-limits.ts";
import { event } from "./events/bus.ts";
import { castBeast } from "./cast/mark.ts";
import { HIT_NONE, castWorld } from "../shared/world/ray.ts";

const TAME_ALLOW = event("tame.allow");
const TAME_DONE = event("tame.done");
const CREATURE_ORDER = event("creature.order");
const NAME_SET = event("name.set");
/** Metres. The furthest a survivor may set her creatures on what she looks at. Chosen: ARK's whistle reach is not published. */
const ATTACK_REACH = 100;

export interface TamingContext {
  readonly limits: TameLimits;
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly items: Items;
  readonly survival: Survival;
  readonly buffs: Buffs;
  readonly rules: Rules;
  readonly tribes: Tribes;
  readonly deadlines: DeadlineHeap;
  readonly creatures: Creatures;
  readonly riding: Riding;
  readonly progression: Progression;
  openOf(c: Client): EntityRecord | null;
  /** Recomputes what derives from a record: its body's level, name, team and limits. */
  refresh(rec: EntityRecord): void;
  onTamed?(rec: EntityRecord, owner: EntityRecord): void;
  readonly lists: Lists;
  onNotice?(pid: number, text: string): void;
}

/** What a session sees of a creature it has open. */
export interface Subject {
  taming: boolean;
  owned: boolean;
  level: number;
  /** `progress` is its share of the affinity it needs. `te` is effectiveness so far. Both are 0 to 1. */
  progress: number;
  te: number;
  /** Shares of their maxima, 0 to 1. */
  torpor: number;
  food: number;
  saddled: boolean;
  /** `id` is an entity index, or -1. `points` is the levels it has to spend. */
  id: number;
  points: number;
  stance: number;
  following: boolean;
  /** Ordered to wander (ORDER_WANDER), until told to stay or follow. */
  wandering: boolean;
  /** 0 without an available shell order, 1 when open, 2 when tucked. */
  shell: number;
  /** 0 where it cannot stand watch, else 1 plus its SENTRY_ mode (shared/sim/sentry.ts watchOf). */
  watch: number;
  /**
   * `breeds` is whether its kind breeds. `stage` is a stage of shared/sim/breeding.ts and `maturity` how far grown, 0 to 1.
   * `mate` is how far its pair has got, 0 to 1. `wait` is the seconds until a female may mate again.
   */
  breeds: boolean;
  mating: boolean;
  female: boolean;
  stage: number;
  maturity: number;
  mate: number;
  wait: number;
  /** Its experience, what its next level takes, and the highest level it can reach. */
  xp: number;
  nextXp: number;
  levelCap: number;
  /** Points per stat, in STAT_NAMES order: wild, mutated and spent. */
  wild: Uint8Array;
  mutated: Uint8Array;
  tamed: Uint8Array;
  /** Current values and maxima of its vitals and stamina; its load and carrying capacity in kilograms. */
  healthNow: number;
  healthMax: number;
  staminaNow: number;
  staminaMax: number;
  oxygenNow: number;
  oxygenMax: number;
  foodNow: number;
  foodMax: number;
  torporNow: number;
  torporMax: number;
  load: number;
  capacity: number;
  /** Melee and speed as multiples of its species' base. */
  melee: number;
  speed: number;
  /**
   * Its imprinting, 0 to 1, and the name of the survivor it is imprinted on. While young, what it wants next (a WANT_ of
   * shared/sim/breeding.ts), the food item it names, the tick that is due (0 for none), whether imprinting is being lost
   * for want of it, and how far a walk has gone, 0 to 1.
   */
  imprint: number;
  imprinter: string;
  want: number;
  wantItem: number;
  careAt: number;
  late: boolean;
  walked: number;
  mutMat: number;
  mutPat: number;
  /** The parents' names, "" for one unnamed or gone. */
  mother: string;
  father: string;
  /** The saddle's item index, 0 for none, and its quality. */
  saddle: number;
  saddleQuality: number;
}

const NO_STATS = new Uint8Array(STAT_COUNT);

/** Used when no `bred` hook is set. It shows a grown creature. */
const NO_BREEDING = { mating: false, female: false, stage: 3, maturity: 1, mate: 0, wait: 0, imprint: 0, imprinter: "", want: 0, wantItem: 0, careAt: 0, late: false, walked: 0 };

export class Taming {
  readonly limits: TameLimits;
  /** Counters. `lost` is tames lost to waking. `bites` are pieces eaten during a tame, `meals` pieces an owned creature ate. */
  tamed = 0;
  bites = 0;
  lost = 0;
  doses = 0;
  orders = 0;
  /** The tick each client's last whistle to all was told to others, who are told of at most four a second. */
  private readonly whistledAt = new WeakMap<Client, number>();
  meals = 0;
  leaveFeces?: (rec: EntityRecord, e: number) => boolean;
  private readonly lastStimberry = new WeakMap<EntityRecord, number>();
  companionOrder?: (e: number, rec: EntityRecord, owner: EntityRecord, what: number, target: number) => number | undefined;
  /** Breeding hooks. `onMate` gets ORDER_MATE or ORDER_UNMATE and returns a RESULT code. `bred` fills a Subject's breeding fields. */
  onMate: ((rec: EntityRecord, what: number, by: number) => number) | null = null;
  bred: ((rec: EntityRecord) => typeof NO_BREEDING) | null = null;
  private readonly equus = new Map<number, { rider: Client; phase: "mount" | "wait" | "rear" }>();
  /** ORDER_MOVE and ORDER_PATROL (server/courses.ts). Without it they are refused. */
  courses: TameOrders | null = null;
  sentry: ParasaurSentry | null = null;
  private readonly ctx: TamingContext;
  private readonly rng: Rng;
  /** Pids of creatures being tamed. Few at any time. */
  private readonly lying = new Set<number>();
  /** Those of them that a tame limit turned away, whose taker has been told. Each is offered again once it has been shut. */
  private readonly held = new Set<number>();
  /** What each session had open at the last step, by its place in the server's list. */
  private readonly shown: number[] = [];
  private readonly drugged: number;
  /** Its kind in the deadline heap. */
  private readonly deadline: number;

  constructor(ctx: TamingContext, seed: number) {
    this.ctx = ctx;
    this.limits = ctx.limits;
    this.deadline = ctx.deadlines.kind("tame", (a, stamp) => this.due(a, stamp));
    this.rng = new Rng(seed);
    this.drugged = ctx.world.reg.index.get("core:drugged") ?? 0;
  }

  /** Call after a load. It restores the set of creatures being tamed and schedules owned creatures' meals. */
  resume(): void {
    for (const rec of this.ctx.records.byPid.values()) {
      if (rec.tame) {
        // Seats do not survive a restart, so a wild Equus cannot keep a rider's claim.
        if (this.ctx.world.reg.ids[rec.kind] === "core:equus" && !this.ctx.rules.on("bDisableDinoRiding")) {
          rec.tame = null;
          this.ctx.records.dirty.add(rec.pid);
        } else if (rec.out) this.lying.add(rec.pid);
        else if (!this.ctx.world.reg.taming[rec.kind]?.handSeconds) rec.tame = null;
      } else if (rec.team !== 0 && rec.keyHash === null && this.ctx.world.reg.eats[rec.kind]) {
        rec.mealDue = 0;
        this.meal(rec);
      }
    }
  }

  /** Sets a body's next meal again once its hunger's rate has changed: a creature being tamed, or an owned one. */
  rerate(rec: EntityRecord): void {
    if (rec.tame && rec.out && !rec.dead) this.schedule(rec);
    else this.meal(rec);
  }

  // An owned Daeodon gets more food from meat than one being tamed.
  private mealFood(rec: EntityRecord, k: number): number {
    const reg = this.ctx.world.reg, eats = reg.eats[rec.kind]!;
    if (reg.ids[rec.kind] === "core:daeodon") {
      switch (reg.ids[eats[k]!]) {
        case "core:meat": return 50;
        case "core:meat_cooked": case "core:meat_prime": case "core:meat_prime_cooked": return 100;
      }
    }
    return eats[k + 1]!;
  }

  /** Sets the tick an owned creature next eats from what it carries. Call it when its inventory may have changed, and after each meal. */
  meal(rec: EntityRecord): void {
    const { world, survival, deadlines } = this.ctx;
    if (rec.team === 0 || rec.tame || rec.dead || !rec.vitals || rec.stored !== 0) return;
    const k = this.best(rec);
    if (k < 0) {
      rec.mealDue = 0;
      return;
    }
    survival.value(rec, V_FOOD);
    const v = rec.vitals;
    const level = v.max[V_FOOD]! - Math.round(this.mealFood(rec, k) * 1e6);
    const rate = v.rate[V_FOOD]!;
    const over = v.value[V_FOOD]! - level;
    if (over > 0 && !(rate < 0)) {
      rec.mealDue = 0;
      return;
    }
    const at = over <= 0 ? world.tick : v.tick + Math.ceil(over / -rate);
    const due = at > world.tick ? at : world.tick + 1;
    if (due === rec.mealDue) return;
    rec.mealDue = due;
    deadlines.push(due, this.deadline, rec.pid, due);
  }

  private wild(rec: EntityRecord): boolean {
    // A young creature is claimed, not tamed.
    if (this.ctx.rules.on("bDisableDinoTaming") || this.ctx.lists.kinds("PreventDinoTameClassNames").has(rec.kind) || castBeast(rec)) return false;
    return rec.team === 0 && rec.keyHash === null && rec.grown === 0 && this.ctx.world.reg.taming[rec.kind] !== null && this.ctx.world.reg.taming[rec.kind] !== undefined;
  }

  /** Use reaches a wild animal on foot along the same unobstructed ray as a saddle. */
  offer(c: Client, e: number, rec: EntityRecord): number {
    const { world, records, creatures, rules, onNotice } = this.ctx;
    const hyena = world.reg.ids[rec.kind] === "core:hyaenodon";
    if (hyena && rec.team && !rec.dead && !rec.out) {
      const owner = records.byPid.get(c.pid);
      if (!owner || owner.dead || owner.out || !this.ctx.tribes.may(owner, rec.team)) return -1;
      this.ctx.buffs.give(rec, world.reg.index.get("core:pet_hyaena")!, owner.pid);
      creatures.cue(e, CUE_STARTLE, false);
      onNotice?.(c.pid, "Petted Hyaenodon · stronger bite and defence for two minutes.");
      return RESULT_OK;
    }
    if (!world.reg.taming[rec.kind]?.handSeconds || rec.team || rec.out || rec.dead) return -1;
    const owner = records.byPid.get(c.pid);
    if (!this.wild(rec) || !owner?.team || owner.out || owner.dead || c.drive >= 0 || c.ent < 0 ||
        world.ents.seat[c.ent] || (world.ents.mflags[c.ent]! & MF_DOWN)) return RESULT_DENIED;
    const afterShock = world.reg.ids[rec.kind] === "core:electrophorus" &&
      this.ctx.buffs.has(owner, world.reg.index.get("core:eel_guard")!);
    if (creatures.mind.targetOf(e) >= 0 && !afterShock) {
      onNotice?.(owner.pid, "Lose its attention before feeding it.");
      return RESULT_BUSY;
    }
    if (hyena && (creatures.mind.mind[e] === MIND_FLEE || world.ents.stance[c.ent] === STANCE_STAND || world.ents.creatureMode[e] === 1)) {
      onNotice?.(c.pid, world.ents.creatureMode[e] === 1 ? "Separate the leader from its pack first." : "Crouch and approach a calm Hyaenodon.");
      return RESULT_BUSY;
    }
    const equus = world.reg.ids[rec.kind] === "core:equus";
    if (equus && creatures.mind.mind[e] === MIND_FLEE) {
      onNotice?.(c.pid, "Let the Equus settle before you feed it.");
      return RESULT_BUSY;
    }
    const trial = this.equus.get(rec.pid);
    if (trial) {
      if (trial.rider !== c || trial.phase !== "mount") {
        onNotice?.(c.pid, "Another rider is calming this Equus.");
        return RESULT_BUSY;
      }
      return this.ctx.riding.mount(c, e);
    }
    const last = rec.tame, tick = world.tick;
    if (last && tick < last.due) {
      onNotice?.(owner.pid, `${hyena ? "Pet" : "Feed"} again in ${Math.ceil((last.due - tick) / TICK_RATE)} s.`);
      return RESULT_BUSY;
    }
    return this.handFeed(c, owner, e, rec, equus && !rules.on("bDisableDinoRiding") ? "start" : "ordinary");
  }

  /** Only the feeder's live connection can claim and keep the wild seat. */
  training(c: Client, e: number): boolean {
    if (!this.equus.size || e < 0 || !c.active || c.closed || c.state !== SESSION_ALIVE || c.ent < 0 || c.drive >= 0) return false;
    const { world, records, rules, creatures } = this.ctx;
    const pid = world.ents.pid[e]!, trial = this.equus.get(pid);
    if (trial?.rider !== c || rules.on("bDisableDinoRiding")) return false;
    const rec = records.byPid.get(pid), owner = records.byPid.get(c.pid);
    return !!owner?.team && !owner.dead && !owner.out && !!rec && rec.tame?.by === c.pid &&
      this.wild(rec) && !rec.out && !rec.dead && creatures.mind.mind[e] !== MIND_FLEE &&
      (trial.phase !== "mount" || world.tick < rec.tame.due);
  }

  /** Outside the brief rear, Use still gets off. Only the current rider can answer the cue. */
  calm(c: Client): boolean {
    if (!this.equus.size || c.ent < 0) return false;
    const e = this.ctx.riding.mountOf(c.ent);
    if (!this.training(c, e)) return false;
    const { world, records } = this.ctx;
    const rec = records.byPid.get(world.ents.pid[e]!)!;
    if (this.equus.get(rec.pid)!.phase !== "rear") return false;
    if (world.tick < rec.tame!.due) this.handFeed(c, records.byPid.get(c.pid)!, e, rec, "calm");
    return true;
  }

  private stepEquus(): void {
    const { world, creatures, records, riding, onNotice } = this.ctx;
    for (const [pid, trial] of this.equus) {
      const c = trial.rider, e = records.entOf.get(pid) ?? -1, rec = records.byPid.get(pid);
      const seated = e >= 0 && riding.riderOf(e)?.pid === c.pid;
      if (!rec?.tame || !this.training(c, e) || (!seated && trial.phase !== "mount")) {
        this.equus.delete(pid);
        if (rec?.tame?.by === c.pid) {
          if (trial.phase === "mount" && world.tick >= rec.tame.due) onNotice?.(c.pid, "The Equus moved on. Offer another berry to start again.");
          rec.tame = null;
          records.dirty.add(pid);
        }
        if (seated) riding.standDown(c.pid);
        continue;
      }
      const tame = rec.tame;
      if (trial.phase === "mount") {
        if (!seated) continue;
        trial.phase = "wait";
        tame.due = world.tick + Math.ceil(world.reg.taming[rec.kind]!.handSeconds! * TICK_RATE);
        creatures.mind.stay(e, 0);
        onNotice?.(c.pid, "Let the Equus lead. Press E when it rears.");
      } else if (world.tick >= tame.due) {
        if (trial.phase === "wait") {
          trial.phase = "rear";
          tame.due = world.tick + 2 * TICK_RATE;
          creatures.mind.stay(e, tame.due);
          creatures.cue(e, CUE_STARTLE, false);
          onNotice?.(c.pid, "Press E now to feed the Equus!");
        } else {
          this.equus.delete(pid);
          rec.tame = null;
          records.dirty.add(pid);
          riding.standDown(c.pid);
          creatures.mind.frighten(e, world.ents.x[c.ent]!, world.ents.z[c.ent]!, 4 * TICK_RATE);
          onNotice?.(c.pid, "The Equus bucked you off. Let it settle and try again.");
        }
      }
    }
  }

  private handFeed(c: Client, owner: EntityRecord, e: number, rec: EntityRecord, mode: "ordinary" | "start" | "calm"): number {
    const { world, records, items, creatures, rules, onNotice } = this.ctx;
    const p = world.reg.taming[rec.kind]!, seconds = p.handSeconds!, tick = world.tick;
    const inv = items.inv(owner), eats = world.reg.eats[rec.kind];
    if (!eats || inv.hotbar < 0) return RESULT_INVALID;
    const pet = world.reg.ids[rec.kind] === "core:hyaenodon";
    let slot = -1, k = pet ? 0 : -1;
    if (!pet) for (const s of [owner.held, HOTBAR_SLOTS - 1]) {
      if (s < 0 || s >= HOTBAR_SLOTS || inv.flags[inv.hotbar + s]! & FLAG_BLUEPRINT) continue;
      for (let i = 0; i < eats.length; i += 3) if (eats[i] === inv.item[inv.hotbar + s]) {
        slot = inv.hotbar + s;
        k = i;
        break;
      }
      if (k >= 0) break;
    }
    if (!pet && slot < 0) {
      const food = world.reg.defs[eats[0]!];
      if (food?.type === "item") onNotice?.(owner.pid, `Put ${food.label} in your last hotbar slot, then offer it by hand.`);
      return RESULT_INVALID;
    }
    const full = this.full(owner.team, rec);
    if (full) {
      onNotice?.(owner.pid, full);
      return RESULT_FULL;
    }
    const speed = rules.num("TamingSpeedMultiplier");
    if (!(speed > 0)) return RESULT_DENIED;
    if (!pet && !items.burn(owner, slot, 1)) return RESULT_STALE;
    if (pet) creatures.cue(e, CUE_STARTLE, false);
    const tame = rec.tame ??= { affinity: 0, sum: 0, by: 0, seen: -1, due: 0 };
    const affinity = eats[k + 2]!;
    tame.affinity += pieceWorth(affinity, speed);
    tame.sum += pieceCost(affinity, speed);
    tame.by = owner.pid;
    tame.due = tick + Math.ceil(seconds * TICK_RATE);
    this.bites++;
    records.dirty.add(rec.pid);
    const needed = tameNeeded(p, rec.genome?.level ?? 1);
    if (mode === "start") {
      // Even a boosted server waits for one successful feed from the saddle.
      tame.affinity = Math.min(tame.affinity, .8 * needed);
      tame.due = tick + 5 * TICK_RATE;
      this.equus.set(rec.pid, { rider: c, phase: "mount" });
      creatures.mind.stay(e, tame.due);
      onNotice?.(c.pid, "Press E again within 5 s to mount the Equus.");
    } else if (tame.affinity >= needed - 1e-6) {
      this.finish(rec);
      if (mode === "calm") {
        this.equus.delete(rec.pid);
        creatures.cue(e, CUE_NONE, false);
        if (rec.team === owner.team) this.ctx.riding.handOver(e);
        else this.ctx.riding.standDown(c.pid);
      }
    } else if (mode === "calm") {
      this.equus.get(rec.pid)!.phase = "wait";
      creatures.cue(e, CUE_NONE, false);
      creatures.mind.stay(e, 0);
      onNotice?.(c.pid, `Taming ${Math.floor(100 * tame.affinity / needed)}% · Wait for the next rear.`);
    } else {
      creatures.mind.stay(e, tame.due + TICK_RATE);
      onNotice?.(owner.pid, `Taming ${Math.floor(100 * tame.affinity / needed)}% · ${pet ? "Pet" : "Feed"} again in ${seconds} s.`);
    }
    return RESULT_OK;
  }

  /** A body went unconscious, or came round. */
  out(rec: EntityRecord, out: boolean): void {
    if (out && this.ctx.world.reg.taming[rec.kind]?.handSeconds) {
      rec.tame = null;
      this.ctx.records.dirty.add(rec.pid);
      return;
    }
    if (out) {
      if (!this.wild(rec) || rec.tame) return;
      rec.tame = { affinity: 0, sum: 0, by: 0, seen: -1, due: 0 };
      this.lying.add(rec.pid);
      this.ctx.records.dirty.add(rec.pid);
      return;
    }
    // It woke before the tame finished, so everything it was given is lost.
    if (rec.tame) {
      rec.tame = null;
      this.lost++;
      this.ctx.records.dirty.add(rec.pid);
    }
    this.lying.delete(rec.pid);
    this.held.delete(rec.pid);
  }

  step(): void {
    if (this.equus.size) this.stepEquus();
    const { records, game } = this.ctx;
    // A creature somebody was looking into, and no longer is, may eat of what it was left, however it came to be shut.
    for (let i = 0; i < game.clients.length; i++) {
      const c = game.clients[i];
      const open = c?.active ? c.open : 0;
      const was = this.shown[i] ?? 0;
      if (open === was) continue;
      this.shown[i] = open;
      const rec = records.byPid.get(was);
      if (rec) this.meal(rec);
    }
    if (this.lying.size === 0) return;
    for (const pid of this.lying) {
      const rec = records.byPid.get(pid);
      if (!rec || !rec.tame || !rec.out) {
        this.lying.delete(pid);
        this.held.delete(pid);
        continue;
      }
      // The tame goes to the session that has it open, or the last one that did.
      let open = false;
      for (const c of game.clients) {
        if (!c?.active || c.open !== pid) continue;
        open = true;
        if (!this.held.has(pid) && rec.tame.by !== c.pid) rec.tame.by = c.pid;
      }
      if (!open) this.held.delete(pid);
      // A creature that already has the affinity it needs finishes once someone opens it.
      if (rec.tame.by !== 0 && rec.tame.affinity >= tameNeeded(this.ctx.world.reg.taming[rec.kind]!, rec.genome ? rec.genome.level : 1) - 1e-6) {
        this.finish(rec);
        continue;
      }
      const version = rec.inv ? rec.inv.version : 0;
      if (version !== rec.tame.seen) {
        rec.tame.seen = version;
        this.schedule(rec);
      }
    }
  }

  /** Index into its species' `eats` list of the best food it holds, or -1. */
  private best(rec: EntityRecord): number {
    const eats = this.ctx.world.reg.eats[rec.kind];
    if (!eats || !rec.inv) return -1;
    const inv = this.ctx.items.inv(rec);
    for (let k = 0; k + 2 < eats.length; k += 3) if (inv.total(eats[k]!) > 0) return k;
    return -1;
  }

  /** Sets the tick a creature being tamed next eats. */
  private schedule(rec: EntityRecord): void {
    const { world, survival, deadlines } = this.ctx;
    const tame = rec.tame!;
    const k = this.best(rec);
    if (k < 0) {
      tame.due = 0;
      return;
    }
    const reg = world.reg;
    const food = reg.eats[rec.kind]![k + 1]!;
    // It is hungry enough when it is a piece's worth short of full. The tick is computed from the vital's stored
    // integers and base tick, so the answer is the same before a restart and after.
    survival.value(rec, V_FOOD);
    const v = rec.vitals!;
    const level = v.max[V_FOOD]! - Math.round(food * 1e6);
    const rate = v.rate[V_FOOD]!;
    const over = v.value[V_FOOD]! - level;
    if (over > 0 && !(rate < 0)) {
      tame.due = 0;
      return;
    }
    const at = over <= 0 ? world.tick : v.tick + Math.ceil(over / -rate);
    const due = at > world.tick ? at : world.tick + 1;
    if (due === tame.due) return;
    tame.due = due;
    deadlines.push(due, this.deadline, rec.pid, due);
  }

  /** A deadline of its kind came due, for an owned creature's meal or a bite of a tame. */
  due(pid: number, stamp: number): void {
    const { world, records, items, survival, rules } = this.ctx;
    const rec = records.byPid.get(pid);
    if (rec && !rec.tame && rec.team !== 0 && rec.stored === 0 && rec.mealDue === stamp) {
      // An owned creature's meal.
      rec.mealDue = 0;
      const k = this.best(rec);
      if (k >= 0 && rec.vitals) {
        const item = world.reg.eats[rec.kind]![k]!, food = this.mealFood(rec, k);
        survival.value(rec, V_FOOD);
        if (rec.vitals.at(V_FOOD, world.tick) <= rec.vitals.max[V_FOOD]! - Math.round(food * 1e6) && items.burnItem(rec, item, 1)) {
          survival.add(rec, V_FOOD, food);
          if (world.reg.ids[rec.kind] === "core:baryonyx") survival.add(rec, V_HEALTH, .3 * food * rules.num("BaryonyxFishHealingMultiplier"));
          this.meals++;
        }
        this.meal(rec);
      }
      return;
    }
    if (!rec?.tame || rec.tame.due !== stamp || !rec.out) return;
    const tame = rec.tame;
    tame.due = 0;
    const k = this.best(rec);
    if (k < 0) return;
    const reg = world.reg;
    const eats = reg.eats[rec.kind]!;
    const [item, food, affinity] = [eats[k]!, eats[k + 1]!, eats[k + 2]!];
    survival.value(rec, V_FOOD);
    const v = rec.vitals!;
    const hungry = v.at(V_FOOD, world.tick) <= v.max[V_FOOD]! - Math.round(food * 1e6);
    if (hungry && items.burnItem(rec, item, 1)) {
      const e = records.entOf.get(pid);
      if (e !== undefined) this.ctx.creatures.ate(e);
      survival.add(rec, V_FOOD, food);
      const speed = rules.num("TamingSpeedMultiplier");
      tame.affinity += pieceWorth(affinity, speed);
      tame.sum += pieceCost(affinity, speed);
      this.bites++;
      records.dirty.add(pid);
      if (tame.affinity >= tameNeeded(reg.taming[rec.kind]!, rec.genome ? rec.genome.level : 1) - 1e-6) {
        this.finish(rec);
        return;
      }
    }
    tame.seen = rec.inv ? rec.inv.version : 0;
    this.schedule(rec);
  }

  /** Harm to a creature being tamed costs effectiveness, by the share of its health taken. */
  harmed(rec: EntityRecord, points: number): void {
    const tame = rec.tame;
    if (!tame || !rec.out || !(points > 0) || !rec.vitals) return;
    const most = rec.vitals.max[V_HEALTH]! / 1e6;
    if (most > 0) tame.sum += harmCost(this.ctx.world.reg.taming[rec.kind]!, tame.sum, points / most);
  }

  /** It joins the team of the survivor who last opened it, and gains bonus levels for effectiveness. */
  private finish(rec: EntityRecord): void {
    const { world, records } = this.ctx;
    const tame = rec.tame!;
    const owner = records.byPid.get(tame.by);
    // With no owner it waits, keeping its affinity, until someone opens it.
    if (!owner || owner.team === 0) {
      tame.due = 0;
      tame.seen = -1;
      return;
    }
    // The tribe or the server is at its tame limit, so it waits the same way until someone opens it again.
    const full = this.full(owner.team, rec);
    if (full !== "") {
      tame.by = 0;
      tame.due = 0;
      tame.seen = -1;
      this.held.add(rec.pid);
      this.ctx.onNotice?.(owner.pid, full);
      return;
    }
    const p = world.reg.taming[rec.kind]!;
    const te = effectiveness(p, tame.sum);
    const g = rec.genome;
    if (g) {
      // Bonus levels go into the stats a wild creature's levels go into.
      const stats = world.reg.wildStats[rec.kind]!;
      for (let n = bonusLevels(g.level, te); n > 0; n--) g.wild[stats[this.rng.int(stats.length)]!]!++;
    }
    const refused = this.join(rec, owner, te, "fed");
    if (refused) this.ctx.onNotice?.(owner.pid, refused);
  }

  count(team: number): { all: number; ours: number } {
    return this.limits.count(team);
  }

  /** Returns why `team` may have no more tamed creatures, or "" if it may. */
  full(team: number, rec?: EntityRecord): string {
    return this.limits.full(team, rec);
  }

  /** Gives a creature to its owner and tells the owner if it cannot join. */
  give(rec: EntityRecord, owner: EntityRecord, te: number, how = "fed"): boolean {
    const refused = this.tryGive(rec, owner, te, how);
    if (refused) this.ctx.onNotice?.(owner.pid, refused);
    return refused === "";
  }

  /** A command can return the reason to its caller. */
  tryGive(rec: EntityRecord, owner: EntityRecord, te: number, how = "fed"): string {
    return this.full(owner.team, rec) || this.join(rec, owner, te, how);
  }

  private join(rec: EntityRecord, owner: EntityRecord, te: number, how: string): string {
    const { world, records, survival, game } = this.ctx;
    const g = rec.genome;
    const species = world.reg.defs[rec.kind];
    if (species?.type === "species" && species.wildOnly) return "This creature stays wild.";
    const told = { pid: rec.pid, kind: world.reg.ids[rec.kind]!, level: g ? g.level : 1, byPid: owner.pid, team: owner.team, how };
    // An animal of a Cast story is someone's already, whoever asks.
    const refused = castBeast(rec) ? "That one belongs to someone." : game.bus.before(TAME_ALLOW, { ...told });
    if (refused !== "") {
      rec.tame = null;
      records.dirty.add(rec.pid);
      return refused;
    }
    rec.tame = null;
    // Older saves can hold experience from a wild kill.
    if (rec.team === 0) rec.xp = 0;
    rec.te = te;
    if (rec.team !== owner.team) {
      this.sentry?.end(rec);
      this.limits.admitted(rec);
    }
    rec.team = owner.team;
    this.lying.delete(rec.pid);
    this.held.delete(rec.pid);
    this.tamed++;
    records.dirty.add(rec.pid);
    // It wakes. The drugged buff and all its torpor go.
    this.ctx.buffs.take(rec, this.drugged);
    survival.add(rec, V_TORPOR, -survival.value(rec, V_TORPOR) - 1);
    this.ctx.refresh(rec);
    this.ctx.onTamed?.(rec, owner);
    this.meal(rec);
    // The owner's client gets EVENT_TAMED, so it can ask for a name.
    const e = records.entOf.get(rec.pid);
    const to = game.clients.find((c) => c?.active && !c.closed && c.pid === owner.pid) ?? null;
    if (to && e !== undefined) {
      const w = game.begin(S_EVENT);
      w.u8(EVENT_TAMED);
      w.u32(world.ents.handleOf(e));
      w.u16(rec.kind);
      w.u16(g ? g.level : 1);
      w.u8(Math.round(te * 100));
      game.endOwn(to);
    }
    game.bus.after(TAME_DONE, { ...told, te });
    return "";
  }

  /**
   * Uses an item in the open creature's own inventory on that creature. A saddle is put on, and a narcotic doses an
   * unconscious creature. The command carries the slot and the item the client expects there.
   */
  feed(c: Client, r: BitReader): number {
    const slot = r.varint();
    const expect = r.u16();
    if (r.overflow) return RESULT_INVALID;
    const { world, items } = this.ctx;
    const box = this.ctx.openOf(c);
    if (!box || world.reg.defs[box.kind]?.type !== "species" || box.keyHash !== null) return RESULT_DENIED;
    const inv = items.inv(box);
    if (slot >= inv.cap) return RESULT_INVALID;
    const item = inv.item[slot]!;
    if (item !== expect || item === 0) return RESULT_STALE;
    if (world.reg.saddleFits[item] !== 0) return this.fit(c, box, box, slot);
    if (world.reg.ids[box.kind] === "core:daeodon" && world.reg.ids[item] === "core:stimberry") return this.stimberry(c, box, slot);
    if (!box.out) return RESULT_DENIED;
    if (!(world.reg.doseTorpor[item]! > 0) || this.drugged === 0) return RESULT_INVALID;
    if (!items.burn(box, slot, 1)) return RESULT_STALE;
    this.dose(box, item, c.pid);
    this.doses++;
    return RESULT_OK;
  }

  private stimberry(c: Client, rec: EntityRecord, slot: number): number {
    const { records, tribes, world, items, survival, rules } = this.ctx;
    const me = records.byPid.get(c.pid), e = records.entOf.get(rec.pid);
    if (!tribes.may(me, rec.team)) return RESULT_NOT_YOURS;
    if (!me || me.dead || me.out || rec.dead || rec.out || e === undefined || rec.stored) return RESULT_DENIED;
    const { ents, tick } = world, ready = F_ALIVE | F_GROUNDED;
    if ((ents.flags[e]! & (ready | F_HELD)) !== ready || ents.mode[e] !== MODE_WALK) return RESULT_BUSY;
    if (tick - (this.lastStimberry.get(rec) ?? -Infinity) < rules.num("DaeodonStimberryCooldown") * TICK_RATE) return RESULT_BUSY;
    const cost = rules.num("DaeodonStimberryFoodCost");
    if (survival.value(rec, V_FOOD) <= cost || (rec.inv!.flags[slot]! & FLAG_BLUEPRINT)) return RESULT_DENIED;
    // A full world or a refused drop leaves the berry and food alone.
    if (!this.leaveFeces?.(rec, e)) return RESULT_FULL;
    items.burn(rec, slot, 1);
    survival.add(rec, V_FOOD, -cost);
    this.lastStimberry.set(rec, tick);
    this.meal(rec);
    return RESULT_OK;
  }

  /** Fits or takes off the open tame's saddle (CMD_SADDLE): from the bag or the tame's own inventory, and into either. */
  saddle(c: Client, r: BitReader): number {
    const which = r.bits(1);
    const slot = r.varint();
    const expect = r.u16();
    if (r.overflow) return RESULT_INVALID;
    const { world, items, records } = this.ctx;
    const tame = this.ctx.openOf(c), me = records.byPid.get(c.pid);
    if (!tame || !me || c.ent < 0 || me.dead || world.reg.defs[tame.kind]?.type !== "species" || tame.keyHash !== null) return RESULT_DENIED;
    const holder = which === BOX_OPEN ? tame : me;
    if (expect === 0) {
      if (tame.team === 0 || !this.ctx.tribes.may(me, tame.team)) return RESULT_NOT_YOURS;
      if (this.ctx.game.bus.before(CREATURE_ORDER, { pid: tame.pid, byPid: me.pid, order: "unsaddle" }) !== "") return RESULT_DENIED;
      return this.unsaddle(tame, holder, slot === MOVE_AUTO ? -1 : slot);
    }
    const inv = items.inv(holder);
    if (slot >= inv.cap) return RESULT_INVALID;
    if (inv.item[slot] !== expect) return RESULT_STALE;
    return world.reg.saddleFits[expect] !== 0 ? this.fit(c, tame, holder, slot) : RESULT_INVALID;
  }

  /** Puts the saddle in `slot` of `holder` on `tame` with its quality. Worn, it is out of the ledger. */
  private fit(c: Client, tame: EntityRecord, holder: EntityRecord, slot: number): number {
    const { world, items } = this.ctx;
    const inv = items.inv(holder), item = inv.item[slot]!, quality = inv.quality[slot]!;
    if (world.reg.saddleFits[item] !== world.reg.family[tame.kind] || tame.saddle !== 0) return RESULT_INVALID;
    // Nothing young is saddled.
    if (tame.grown !== 0) return RESULT_DENIED;
    if (tame.team === 0 || !this.ctx.tribes.may(this.ctx.records.byPid.get(c.pid), tame.team)) return RESULT_NOT_YOURS;
    // Ridden bareback, it keeps the seats it has until its riders are off.
    const e = this.ctx.records.entOf.get(tame.pid);
    if (e !== undefined && this.ctx.riding.occupied(e)) return RESULT_BUSY;
    if (!items.burn(holder, slot, 1)) return RESULT_STALE;
    tame.saddle = item;
    items.packChanged(tame, 0);
    tame.saddleQuality = quality;
    this.ctx.records.dirty.add(tame.pid);
    this.ctx.refresh(tame);
    return RESULT_OK;
  }

  /** Takes `rec`'s saddle off into `holder` with its quality: into `slot` if that is empty, else wherever it fits. */
  private unsaddle(rec: EntityRecord, holder: EntityRecord, slot: number): number {
    const { world, items } = this.ctx;
    const e = this.ctx.records.entOf.get(rec.pid), inv = items.inv(holder);
    if (rec.saddle === 0) return RESULT_INVALID;
    if (world.reg.ids[rec.kind] === "core:equus" && rec.jobs.length) return RESULT_BUSY;
    if (world.reg.ids[rec.saddle] === "core:saddle_bronto_platform") {
      for (const f of world.structs.frames.carried) if (f.carrier === rec.pid) return RESULT_BUSY;
    }
    if (e !== undefined && (world.ents.driven[e] !== 0 || this.ctx.riding.occupied(e))) return RESULT_BUSY;
    const placed = slot >= 0 && slot < inv.cap && inv.item[slot] === 0 ? items.mintAt(holder, slot, rec.saddle, 1, rec.saddleQuality) : 0;
    if (placed === 0 && items.mint(holder, rec.saddle, 1, rec.saddleQuality) === 0) return RESULT_FULL;
    const previous = rec.saddle;
    rec.saddle = rec.saddleQuality = 0;
    items.packChanged(rec, previous);
    this.ctx.records.dirty.add(rec.pid);
    this.ctx.refresh(rec);
    return RESULT_OK;
  }

  /**
   * Gives `rec` the torpor of one `item`, eaten or fed, from `by` (a pid, or 0). Doses queue: what is left of the one
   * acting and this one are given over their two times together.
   */
  dose(rec: EntityRecord, item: number, by: number): void {
    const { world, buffs } = this.ctx;
    const torpor = world.reg.doseTorpor[item]!;
    const seconds = world.reg.doseSeconds[item]!;
    if (!(torpor > 0) || !(seconds > 0) || this.drugged === 0) return;
    const on = rec.buffs.find((b) => b.buff === this.drugged);
    const left = on && on.until > world.tick ? (on.until - world.tick) / TICK_RATE : 0;
    buffs.give(rec, this.drugged, by, left + seconds, ((left > 0 ? on!.torpor * left : 0) + torpor) / (left + seconds));
  }

  /** The command carries an entity index. The creature must be near, or the one the session rides. */
  open(c: Client, r: BitReader): number {
    const which = r.u32();
    if (r.overflow) return RESULT_INVALID;
    return this.openNear(c, which);
  }

  /** Players and Sir. EE must both reach the same live tame. */
  openNear(c: Client, which: number): number {
    const { world, records, tribes } = this.ctx;
    const ents = world.ents;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0 || me.dead || me.out) return RESULT_DENIED;
    const e = which < ents.cap ? which : -1;
    const rec = e >= 0 && (ents.flags[e]! & 1) !== 0 ? records.byPid.get(ents.pid[e]!) : undefined;
    if (!rec || world.reg.defs[rec.kind]?.type !== "species" || rec.keyHash !== null) return RESULT_INVALID;
    if (rec.team === 0 || !tribes.may(me, rec.team)) return RESULT_NOT_YOURS;
    const near = c.drive === e ? RESULT_OK : this.reach(c, e, rec.kind);
    if (near !== RESULT_OK) return near;
    if (c.open !== rec.pid && !this.ctx.game.mayOpen(c, rec.pid)) return RESULT_DENIED;
    c.open = c.open === rec.pid ? 0 : rec.pid;
    return RESULT_OK;
  }

  /** RESULT_OK where the session's body reaches creature `e` of `kind`, RESULT_FAR beyond reach, RESULT_DENIED with something between. */
  private reach(c: Client, e: number, kind: number): number {
    const { world } = this.ctx;
    const ents = world.ents;
    const dx = ents.x[e]! - ents.x[c.ent]!;
    const dz = ents.z[e]! - ents.z[c.ent]!;
    const reach = 3.5 + world.reg.bodyRadius[kind]!;
    if (dx * dx + dz * dz > reach * reach) return RESULT_FAR;
    return reachBarred(world, c.ent, e) ? RESULT_DENIED : RESULT_OK;
  }

  private allowed(rec: EntityRecord, me: EntityRecord, order: string): boolean {
    const refused = this.ctx.game.bus.before(CREATURE_ORDER, { pid: rec.pid, byPid: me.pid, order });
    if (refused) this.ctx.onNotice?.(me.pid, refused);
    return !refused;
  }

  private near(c: Client, e: number, rec: EntityRecord): number {
    return this.ctx.openOf(c) === rec ? RESULT_OK : this.reach(c, e, rec.kind);
  }

  watch(c: Client, r: BitReader): number {
    const e = r.u32(), gen = r.u16(), mode = r.u8();
    const { world, records, tribes, rules, survival } = this.ctx, { ents, reg } = world;
    if (r.overflow || mode > SENTRY_WILD || e >= ents.cap) return RESULT_INVALID;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0 || me.dead || me.out) return RESULT_DENIED;
    if (ents.gen[e] !== gen) return RESULT_STALE;
    const rec = records.byPid.get(ents.pid[e]!), def = reg.defs[ents.kind[e]!];
    if (!rec || !(ents.flags[e]! & F_ALIVE) || def?.type !== "species" || !def.sentry || rec.keyHash !== null) return RESULT_INVALID;
    if (!tribes.may(me, rec.team)) return RESULT_NOT_YOURS;
    if (!this.sentry || !rules.num("ParasaurSentryRadius")) return RESULT_DENIED;
    if (rec.grown || rec.dead || rec.out || (ents.mflags[e]! & MF_DOWN) || (ents.flags[e]! & F_HELD)) return RESULT_DENIED;
    if (ents.driven[e] || this.ctx.riding.occupied(e)) return RESULT_BUSY;
    if (mode !== SENTRY_OFF && survival.value(rec, V_FOOD) <= 0) return RESULT_DENIED;
    const near = this.near(c, e, rec);
    if (near !== RESULT_OK) return near;
    if (!this.allowed(rec, me, "sentry")) return RESULT_DENIED;
    if (mode === SENTRY_OFF) this.sentry.end(rec);
    else this.sentry.start(rec, mode);
    this.orders++;
    return RESULT_OK;
  }

  /** Without a leader the tame stays here. */
  follow(e: number, rec: EntityRecord, leader?: Client): void {
    this.unroute(e, rec);
    rec.follow = leader?.pid ?? 0;
    rec.wander = false;
    this.ctx.creatures.mind.follow(e, leader?.ent ?? -1);
  }

  /**
   * Orders one creature of the session's tribe, or with ORDER_ALL every one within WHISTLE_RANGE. ORDER_ATTACK carries the
   * entity to go for, which must be alive, of no tribe of hers, within ATTACK_REACH and in her sight.
   */
  order(c: Client, r: BitReader): number {
    const which = r.u32();
    const what = r.u8();
    const target = what === ORDER_ATTACK ? r.u32() : 0;
    if (r.overflow) return RESULT_INVALID;
    const { world, records, tribes, creatures, progression } = this.ctx;
    const ents = world.ents;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0 || me.dead) return RESULT_DENIED;
    const course = what === ORDER_MOVE || what === ORDER_PATROL;
    if (course) {
      if (!this.courses) return RESULT_INVALID;
      const read = this.courses.read(what, r, c, me);
      if (read !== RESULT_OK) return read;
    }
    const stance = what === ORDER_YOURS ? STANCE_YOURS : what - ORDER_STANCE;
    const shell = what === ORDER_RETRACT || what === ORDER_EMERGE;
    const mate = what === ORDER_MATE || what === ORDER_UNMATE;
    if (what !== ORDER_STAY && what !== ORDER_FOLLOW && what !== ORDER_UNSADDLE && what !== ORDER_WANDER && what !== ORDER_ATTACK && what !== ORDER_LAND && !course && !mate && !shell && !(what >= ORDER_STANCE && stance >= 0 && stance <= STANCE_YOURS) && what < ORDER_LEVEL) return RESULT_INVALID;
    if (what === ORDER_ATTACK) {
      const seen = this.mayAttack(c, me, target);
      if (seen !== RESULT_OK) return seen;
    }
    const obey = (e: number, rec: EntityRecord): number => {
      const order = what === ORDER_SEED ? "seed" : shell ? (what === ORDER_RETRACT ? "retract" : "emerge") : what === ORDER_MOVE ? "move" : what === ORDER_PATROL ? "patrol" : what === ORDER_STAY ? "stay" : what === ORDER_FOLLOW ? "follow" : what === ORDER_WANDER ? "wander" : what === ORDER_ATTACK ? "attack" : what === ORDER_LAND ? "land" : what === ORDER_UNSADDLE ? "unsaddle" : what === ORDER_MATE ? "mate" : what === ORDER_UNMATE ? "unmate" : what >= ORDER_LEVEL ? "level" : "stance";
      if (!this.allowed(rec, me, order)) return RESULT_DENIED;
      const companion = this.companionOrder?.(e, rec, me, what, target);
      if (companion !== undefined) return companion;
      if (what === ORDER_SEED) {
        if (world.reg.ids[rec.kind] !== "core:iguanodon" || this.ctx.openOf(c) !== rec || rec.dead || rec.out || me.out) return RESULT_DENIED;
        const items = this.ctx.items, inv = items.inv(rec);
        let total = 0;
        for (const fruit of ["berry", "narcoberry", "stimberry"]) {
          const item = world.reg.index.get("core:" + fruit)!, seed = world.reg.index.get("core:" + fruit + "_seed")!;
          for (let i = 0; i < inv.bag; i++) {
            if (inv.item[i] !== item || (inv.flags[i]! & FLAG_BLUEPRINT)) continue;
            const count = inv.count[i]!;
            if (count > items.table.stack[seed]! + inv.room(seed, 0, items.table)) continue;
            if (items.burn(rec, i, count)) total += items.mint(rec, seed, count);
          }
        }
        this.ctx.onNotice?.(c.pid, total ? `Extracted ${total} seeds.` : "Put berries in the Iguanodon's inventory first.");
        return total ? RESULT_OK : RESULT_INVALID;
      }
      if (shell) {
        if (me.out) return RESULT_DENIED;
        // Given from its open inventory, or from its wheel within reach.
        const near = this.near(c, e, rec);
        if (near !== RESULT_OK) return near;
        const close = what === ORDER_RETRACT;
        const ready = this.shellReady(rec, e, close);
        if (ready !== RESULT_OK) return ready;
        if (rec.creatureMode === (close ? SHELL_MODE : 0)) return RESULT_OK;
        creatures.setShell(e, close);
        rec.creatureMode = ents.creatureMode[e]!;
      } else if (what === ORDER_UNSADDLE) {
        // The saddle comes off into its inventory.
        const done = this.unsaddle(rec, rec, -1);
        if (done !== RESULT_OK) return done;
      } else if (mate) {
        const done = this.onMate ? this.onMate(rec, what, me.pid) : RESULT_INVALID;
        if (done !== RESULT_OK) return done;
      } else if (course) {
        // A ridden creature goes where its rider takes it.
        if (ents.driven[e] !== 0) return RESULT_BUSY;
        rec.follow = 0;
        rec.wander = false;
        creatures.mind.follow(e, -1);
        const done = this.courses!.give(e, rec, me.pid);
        if (done !== RESULT_OK) return done;
      } else if (what === ORDER_STAY || what === ORDER_FOLLOW) {
        this.follow(e, rec, what === ORDER_FOLLOW ? c : undefined);
      } else if (what === ORDER_WANDER) {
        this.unroute(e, rec);
        rec.follow = 0;
        rec.wander = true;
        creatures.mind.wander(e);
      } else if (what === ORDER_LAND) {
        // A flyer comes down where it is (ARK's whistle, ASE 288.113). A ridden one lands as its rider takes it.
        if (!world.reg.flies[rec.kind]) return RESULT_INVALID;
        if (ents.driven[e] !== 0) return RESULT_BUSY;
        this.unroute(e, rec);
        creatures.mind.land(e);
      } else if (what === ORDER_ATTACK) {
        // A ridden creature goes where its rider takes it, and none goes for one of its own tribe or for itself.
        if (ents.driven[e] !== 0) return RESULT_BUSY;
        if (target === e || !world.trust.isTarget(rec.team, ents.team[target]!)) return RESULT_INVALID;
        this.unroute(e, rec);
        creatures.mind.attack(e, target);
      } else if (what >= ORDER_LEVEL) {
        const done = progression.spend(rec, what - ORDER_LEVEL);
        if (done !== RESULT_OK) return done;
        this.ctx.refresh(rec);
      } else {
        rec.stance = stance;
        if (!rec.sentry) creatures.mind.order(e, stance);
      }
      // Stay leaves the watch on: a whistled stay at a base must not quietly end it.
      if (rec.sentry && (course || what === ORDER_FOLLOW || what === ORDER_WANDER || what === ORDER_ATTACK)) this.sentry?.end(rec);
      records.dirty.add(rec.pid);
      this.orders++;
      return RESULT_OK;
    };
    if (which === ORDER_ALL) {
      // A whistle cannot give levels, take saddles off, order mating or wandering (the reference has no whistle for it). Each
      // that hears obeys as it can.
      if (what >= ORDER_LEVEL || what === ORDER_UNSADDLE || what === ORDER_WANDER || mate || shell) return RESULT_INVALID;
      for (const e of creatures.mind.owned) {
        const rec = records.byPid.get(ents.pid[e]!);
        if (!rec || !tribes.may(me, rec.team)) continue;
        const dx = ents.x[e]! - ents.x[c.ent]!;
        const dz = ents.z[e]! - ents.z[c.ent]!;
        if (dx * dx + dz * dz <= WHISTLE_RANGE * WHISTLE_RANGE) obey(e, rec);
      }
      this.whistled(c, what);
      return RESULT_OK;
    }
    const e = which < ents.cap ? which : -1;
    const rec = e >= 0 && (ents.flags[e]! & 1) !== 0 ? records.byPid.get(ents.pid[e]!) : undefined;
    if (!rec || world.reg.defs[rec.kind]?.type !== "species" || rec.keyHash !== null) return RESULT_INVALID;
    if (rec.team === 0 || !tribes.may(me, rec.team)) return RESULT_NOT_YOURS;
    const dx = ents.x[e]! - ents.x[c.ent]!;
    const dz = ents.z[e]! - ents.z[c.ent]!;
    if (dx * dx + dz * dz > WHISTLE_RANGE * WHISTLE_RANGE) return RESULT_FAR;
    return obey(e, rec);
  }

  /** Tells everyone within WHISTLE_RANGE of `c` but `c` that it whistled `what` to every creature that hears; `c` heard it as it pressed. */
  private whistled(c: Client, what: number): void {
    const { world, game } = this.ctx, ents = world.ents, tick = world.tick;
    if (tick - (this.whistledAt.get(c) ?? -TICK_RATE) < TICK_RATE / 4) return;
    this.whistledAt.set(c, tick);
    const x = ents.x[c.ent]!, y = ents.y[c.ent]!, z = ents.z[c.ent]!, handle = ents.handleOf(c.ent);
    for (const o of game.clients) {
      if (!o?.active || o.closed || o === c || o.ent < 0 || Math.hypot(o.body.x - x, o.body.y - y, o.body.z - z) > WHISTLE_RANGE) continue;
      const w = game.begin(S_EVENT);
      w.u8(EVENT_WHISTLE);
      w.u32(handle);
      w.u8(what);
      game.endOwn(o);
    }
  }

  /** A move or a patrol ends, and any goal it was walking to: the orders that move a tame otherwise put it to its own. */
  private unroute(e: number, rec: EntityRecord): void {
    if (this.courses) this.courses.clear(e, rec);
    else this.ctx.creatures.mind.goTo(e, this.ctx.world.ents.x[e]!, this.ctx.world.ents.z[e]!, GOAL_NONE);
  }

  /** Whether `me` may set her creatures on entity `target`: a live body of no tribe of hers, near enough and in her sight. */
  private mayAttack(c: Client, me: EntityRecord, target: number): number {
    const { world } = this.ctx;
    const ents = world.ents;
    if (target >= ents.cap || (ents.flags[target]! & (F_ALIVE | F_PROP)) !== F_ALIVE || (ents.cue[target]! & CUE_DEAD) !== 0 || target === c.ent) return RESULT_INVALID;
    if (!world.trust.isTarget(me.team, ents.team[target]!)) return RESULT_INVALID;
    const eye = ents.y[c.ent]! + stanceEye(world.reg.move[ents.kind[c.ent]!]!, ents.stance[c.ent]!);
    const dx = ents.x[target]! - ents.x[c.ent]!;
    const dy = ents.y[target]! + world.reg.bodyHeight[ents.kind[target]!]! * 0.55 - eye;
    const dz = ents.z[target]! - ents.z[c.ent]!;
    const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (far > ATTACK_REACH) return RESULT_FAR;
    // Nothing built, grown or ground may stand between her eye and its middle: she cannot point at what she cannot see.
    if (far > 0.5 && castWorld(world, ents.x[c.ent]!, eye, ents.z[c.ent]!, dx / far, dy / far, dz / far, far) !== HIT_NONE) return RESULT_DENIED;
    return RESULT_OK;
  }

  /** The command carries an entity handle and the name. */
  rename(c: Client, r: BitReader): number {
    const handle = r.u32();
    const name = r.string(MAX_NAME_BYTES);
    if (r.overflow) return RESULT_INVALID;
    const { world, records } = this.ctx, e = world.ents.resolve(handle);
    const rec = e >= 0 ? records.byPid.get(world.ents.pid[e]!) : undefined;
    return rec ? this.call(c, rec, name) : RESULT_INVALID;
  }

  /** Gives a creature of `c`'s tribe a name, as CMD_NAME asks. A RESULT_ code. Sir. EE names what he tames by it too. */
  call(c: Client, rec: EntityRecord, name: string): number {
    const { world, records, tribes } = this.ctx;
    if (world.reg.defs[rec.kind]?.type !== "species" || rec.keyHash !== null) return RESULT_INVALID;
    if (rec.team === 0 || !tribes.may(records.byPid.get(c.pid), rec.team)) return RESULT_NOT_YOURS;
    // Letters, digits, spaces and a few marks.
    // A module may refuse the name or reword it.
    const asked = { what: "creature", text: name.replace(/[^\p{L}\p{N} '._-]/gu, "").trim().slice(0, MAX_NAME_BYTES) };
    if (this.ctx.game.bus.before(NAME_SET, asked) !== "") return RESULT_DENIED;
    const clean = String(asked.text).replace(/[^\p{L}\p{N} '._-]/gu, "").trim().slice(0, MAX_NAME_BYTES);
    rec.name = clean;
    records.dirty.add(rec.pid);
    this.ctx.refresh(rec);
    return RESULT_OK;
  }

  private shellReady(rec: EntityRecord, e: number, retract: boolean): number {
    const { reg, ents } = this.ctx.world;
    if (reg.ids[rec.kind] !== SHELL_SPECIES || rec.team === 0) return RESULT_INVALID;
    if (rec.out || rec.dead || (ents.mflags[e]! & MF_DOWN) || (ents.flags[e]! & F_HELD)) return RESULT_DENIED;
    if (ents.driven[e] || this.ctx.riding.occupied(e)) return RESULT_BUSY;
    if (retract && (ents.mode[e] !== MODE_WALK || !(ents.flags[e]! & F_GROUNDED))) return RESULT_DENIED;
    return RESULT_OK;
  }

  /** Null if `rec` is not a creature. */
  subject(rec: EntityRecord): Subject | null {
    const { world, survival } = this.ctx;
    if (world.reg.defs[rec.kind]?.type !== "species" || rec.keyHash !== null || !rec.vitals) return null;
    const share = (i: number): number => {
      const most = rec.vitals!.max[i]! / 1e6;
      return most > 0 ? Math.max(0, Math.min(1, survival.value(rec, i) / most)) : 0;
    };
    const p = world.reg.taming[rec.kind];
    const level = rec.genome ? rec.genome.level : 1;
    const e = this.ctx.records.entOf.get(rec.pid);
    const { progression, records } = this.ctx;
    const g = rec.genome;
    const now = (i: number): number => survival.value(rec, i);
    const most = (i: number): number => rec.vitals!.max[i]! / 1e6;
    const parent = (pid: number): string => (pid !== 0 ? records.byPid.get(pid)?.name ?? "" : "");
    return {
      xp: rec.xp,
      nextXp: progression.xpFor(rec, progression.level(rec) + 1),
      levelCap: progression.levelCap(rec),
      wild: g ? g.wild : NO_STATS,
      mutated: g ? g.mutated : NO_STATS,
      tamed: g ? g.tamed : NO_STATS,
      healthNow: now(V_HEALTH),
      healthMax: most(V_HEALTH),
      staminaNow: e !== undefined ? world.ents.stamina[e]! / STAMINA_UNITS : 0,
      staminaMax: e !== undefined ? world.ents.staminaMax[e]! : 0,
      oxygenNow: now(V_OXYGEN),
      oxygenMax: most(V_OXYGEN),
      foodNow: now(V_FOOD),
      foodMax: most(V_FOOD),
      torporNow: now(V_TORPOR),
      torporMax: most(V_TORPOR),
      load: rec.carryWeight?.[0] ?? 0,
      capacity: rec.carryWeight?.[1] ?? 0,
      melee: statOf(world.reg, rec, STAT_MELEE, 1),
      speed: statOf(world.reg, rec, STAT_SPEED, 1),
      mutMat: g ? g.mutMat : 0,
      mutPat: g ? g.mutPat : 0,
      mother: g ? parent(g.mother) : "",
      father: g ? parent(g.father) : "",
      saddle: rec.saddle,
      saddleQuality: rec.saddleQuality,
      ...(this.bred ? this.bred(rec) : NO_BREEDING),
      breeds: world.reg.breedEgg[rec.kind] !== 0xffff,
      saddled: rec.saddle !== 0,
      id: e ?? -1,
      points: rec.team !== 0 ? Math.min(255, this.ctx.progression.statPoints(rec)) : 0,
      stance: rec.stance,
      following: rec.follow !== 0,
      wandering: rec.wander,
      shell: e !== undefined && this.shellReady(rec, e, rec.creatureMode !== SHELL_MODE) === RESULT_OK
        ? (rec.creatureMode === SHELL_MODE ? 2 : 1) : 0,
      watch: watchOf(world.reg.defs[rec.kind], rec.team, rec.sentry),
      taming: rec.tame !== null,
      owned: rec.team !== 0,
      level,
      progress: rec.tame && p ? Math.min(1, rec.tame.affinity / tameNeeded(p, level)) : 0,
      te: rec.tame && p ? effectiveness(p, rec.tame.sum) : rec.te,
      torpor: share(V_TORPOR),
      food: share(V_FOOD),
    };
  }
}

/** How well a tamed creature was tamed and, for one being tamed, what it has been given so far and for whom; then its orders, its saddle and the saddle's quality. */
saved({
  name: "tame",
  has: (rec) => rec.tame !== null || rec.te > 0 || rec.follow !== 0 || rec.stance !== 1 || rec.saddle !== 0 || rec.wander,
  write(rec, w, to) {
    w.f32(rec.te);
    w.bool(rec.tame !== null);
    if (rec.tame) {
      w.f64(rec.tame.affinity);
      w.f64(rec.tame.sum);
      w.uint53(rec.tame.by);
    }
    w.u8(rec.stance);
    w.uint53(rec.follow);
    w.varint(rec.saddle === 0 ? 0 : to.toSaved[rec.saddle]!);
    w.bool(rec.wander);
    w.u8(rec.saddleQuality);
  },
  read(rec, r, from) {
    rec.te = r.f32();
    if (r.bool()) rec.tame = { affinity: r.f64(), sum: r.f64(), by: r.uint53(), seen: -1, due: 0 };
    rec.stance = r.u8();
    rec.follow = r.uint53();
    const saddle = r.varint();
    rec.saddle = saddle === 0 ? 0 : (from.toRuntime[saddle] ?? 0);
    rec.wander = r.bool();
    // A save from before saddles kept their quality ends here.
    const quality = r.remainingBits >= 8 ? r.u8() : 0;
    rec.saddleQuality = rec.saddle === 0 ? 0 : quality;
  },
  rebase: (rec) => void (rec.mealDue = 0),
});
