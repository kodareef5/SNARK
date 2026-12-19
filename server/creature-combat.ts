// Contacts follow the same animated sockets that players see. Each attack owns its victim and node sets until it ends.
import type { Combat } from "./combat.ts";
import { WyvernFlights, type BreathEvent } from "./wyvern.ts";
import { poseCreatureOn, type CreatureAnim } from "../shared/anim/creature.ts";
import { AnimState, bodySeed } from "../shared/anim/pose.ts";
import { boneToModel } from "../shared/anim/skeleton.ts";
import { wieldNow } from "../shared/anim/wielded.ts";
import type { CreatureAttackDef, CreatureGroundActions, CreatureModeDef, WieldCut } from "../shared/content/defs.ts";
import { CHUNK_SIZE, TICK_RATE } from "../shared/coords.ts";
import { TAU, detCos, detSin } from "../shared/math/scalar.ts";
import { stadium } from "../shared/sim/blockers.ts";
import { youngScale } from "../shared/sim/breeding.ts";
import { F_ALIVE, F_GROUNDED, F_HELD, F_PROP } from "../shared/sim/entities.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../shared/sim/weapon.ts";
import { POWER_FULL, POWER_PERFECT, POWER_STEP, RECOVER_RECOIL, RECOVER_REEL } from "../shared/sim/wield.ts";
import { crescentAcross, crescentEnd, crescentLine, crescentPoints, crescentReach, type Crescent } from "../shared/sim/wield-late.ts";
import { soarBlow, soarSlam } from "../shared/sim/soar-late.ts";
import "../shared/anim/soared.ts";
import { MODE_FLYER, MODE_SWIM } from "../shared/sim/character.ts";
import { ZONE_TORSO } from "../shared/anim/human.ts";
import { HOLD_WIELD, actionsOf } from "../shared/sim/creature-actions.ts";
import { heldOf, heldWorld, type HeldLocal } from "../shared/sim/heavy.ts";
import { FELL_CRESCENT, FELL_ROWS, FELL_SWING, fellJumped, fellSweep, woodForms, type FellTake } from "../shared/world/fell.ts";
import { cutHeight } from "../shared/world/nodes.ts";
import { HIT_NODE, HIT_NONE, HIT_STRUCTURE, castWorld, rayBox, rayHit } from "../shared/world/ray.ts";
import { capsuleHull, hullPush, rayHull } from "../shared/world/convex.ts";
import { Found, type StructureStore } from "../shared/world/structures.ts";
import { frame, frameOf } from "../shared/world/frame.ts";
import { EVENT_CLASH, S_EVENT } from "../shared/net/protocol.ts";
import type { GameServer } from "./game.ts";
import type { Harvest } from "./harvest.ts";
import type { EntityRecord, Records } from "./records.ts";
import { lightEnough, miningStart } from "./ankylo.ts";
import type { ServerWorld } from "./world.ts";

type Point = readonly [number, number, number];
interface Swing {
  gen: number; pid: number; start: number; act: number; mode: number;
  /** Where each of its points was a tick ago: the socket, or the points along a held blade. */
  was: Float64Array;
  hit: Set<number>; nodes: Set<number>; built: Set<number>;
  /** A perfect sweep has thrown its crescent. */
  thrown?: boolean;
  mining?: boolean;
  /** The trees it has felled. */
  felled?: number;
}
/** A crescent in flight: an arc of energy a perfect sweep threw, level, along its thrower's facing. */
interface Flight {
  rec: EntityRecord; crescent: Crescent; attack: CreatureAttackDef;
  /** Its middle as it left, the way it flies, the metres it flies in all and has flown, and the built piece that ends it, or -1. */
  x: number; y: number; z: number; dx: number; dz: number; reach: number; flown: number; piece: number;
  /** The bodies it has struck: each once. */
  swing: Swing;
  /** It cuts the trees in its way: its crescent fells, and its thrower was a team's and ridden as it left. */
  fells: boolean;
}
/** A held blade's blow this tick, swept after every blade's way is known so that two that cross both stop. */
interface Blow {
  e: number; rec: EntityRecord; attack: CreatureAttackDef; mode: CreatureModeDef | undefined; swing: Swing;
  /** Each point's way, six numbers a point: where it was, then where it is. */
  ways: Float64Array;
  radius: number; size: number; origin: Point; power: number;
  /** Its wield has moves: a clash sends it to its recoil, not to rest. */
  recoils: boolean;
}
export interface CreatureContactContext {
  breath?: BreathEvent;
  breathFields?: Pick<Combat, "passOf" | "strikeField">;
  world: ServerWorld;
  records: Records;
  harvest: Harvest | null;
  /** Tests the posed target, returning its contacted zone and distance along the sweep. */
  test(target: number, from: Point, to: Point, radius: number): { zone: number; distance: number } | null;
  structure?(actor: EntityRecord, ref: number, attack: CreatureAttackDef, mode: CreatureModeDef | undefined, point: Point, power: number): void;
  /** `flown` is a crescent's contact: its thrower may be far from it. */
  grip?(actor: EntityRecord, target: number, attack: CreatureAttackDef): boolean;
  hit(actor: EntityRecord, target: number, attack: CreatureAttackDef, mode: CreatureModeDef | undefined, point: Point, zone: number, power: number, flown: boolean): void;
  /** Two held blades met at `point`: both blows have stopped, and each body was pushed back from the other. */
  clash?(a: number, b: number, point: Point): void;
  /** Creature `e` threw a crescent this tick from `centre`, along `yaw` (65536 to a turn), to fly `reach` metres. */
  crescent?(e: number, centre: Point, yaw: number, reach: number): void;
  /** Creature `e`'s blade or crescent felled `n` trees this tick: `trees` holds each one's ref, then the way its top is pushed (fellPush). */
  fell?(e: number, trees: ArrayLike<number>, n: number): void;
}
export class CreatureContacts {
  private readonly swings = new Map<number, Swing>();
  private readonly seen = new Set<number>();
  private readonly state = new AnimState();
  private readonly point = new Float64Array(3);
  /** The ends of a blocking body's round in plan (shared/sim/blockers.ts). */
  private readonly ends = new Float64Array(4);
  private readonly centre: [number, number, number] = [0, 0, 0];
  private readonly witness: [number, number, number] = [0, 0, 0];
  private readonly surface: [number, number, number] = [0, 0, 0];
  private readonly found = new Found();
  private readonly candidates: number[] = [];
  /** Each point of the blow being stepped, where it is and where it was, three numbers a point; a held blade's frame. */
  private readonly at = new Float64Array(3 * 32);
  private readonly from = new Float64Array(3 * 32);
  private readonly grip = new Float64Array(12);
  private readonly blows: Blow[] = [];
  private readonly flights: Flight[] = [];
  /** A felling blade's root and tip, a tick ago and now. */
  private readonly rootWas = new Float64Array(3);
  private readonly tipWas = new Float64Array(3);
  private readonly rootNow = new Float64Array(3);
  private readonly tipNow = new Float64Array(3);
  /** The trees one blade felled this tick: a ref and a push each. How many, and where they must be in sight of. */
  private readonly felled = new Float64Array(FELL_ROWS * 2);
  private felledNow = 0;
  private fellFrom: Point = [0, 0, 0];
  /** The forms a felling blade's sight and a felling crescent pass over: the trees'. */
  private readonly wood: Uint8Array | undefined;
  private readonly maxTargetReach: number;
  private readonly breath: WyvernFlights;
  readonly ctx: CreatureContactContext;
  constructor(ctx: CreatureContactContext) {
    this.ctx = ctx;
    this.breath = new WyvernFlights(ctx, (e, a, b, r) => {
      this.targets(e, a, b, r);
      return this.candidates;
    }, (a, b) => this.clear(a, b));
    this.wood = ctx.harvest ? woodForms(ctx.harvest.field.forms, ctx.world.reg) : undefined;
    this.maxTargetReach = Math.max(4, ...ctx.world.anims.map(a => a?.rig.reach ?? 0), ...ctx.world.reg.bodyRadius);
  }

  /** Use the awake list, including mounts driven by clients, after their bodies and poses have stepped. */
  step(active: ArrayLike<number>, count: number): void {
    const { world, records } = this.ctx, ents = world.ents;
    const seen = this.seen;
    seen.clear();
    this.breath.step();
    if (this.flights.length > 0) this.fly();
    for (let at = 0; at < count; at++) {
      const e = active[at]!, kind = ents.kind[e]!, c = actionsOf(world.reg, kind, ents.hold[e]!);
      if (!c || (ents.flags[e]! & (F_ALIVE | F_HELD)) !== F_ALIVE) continue;
      const act = ents.act[e]!, rec = records.byPid.get(ents.pid[e]!);
      // Each cut of a wield's string is an attack of its own, and the body's power says which is under way.
      const cut: WieldCut | undefined = c.wield?.string[(ents.creaturePower[e]! & POWER_STEP) - 1];
      // A flyer with moves lands its own blows (shared/sim/soar-late.ts): by its foot's side, or with both feet.
      const flying = ents.mode[e] === MODE_FLYER, side = ents.creatureSide[e]!;
      if (c.soar && rec && !rec.dead && !rec.out) this.slam(e, rec, c, act, flying);
      if (c.soar?.breath && act === ACT_DRAW && rec && !rec.dead && !rec.out) this.breath.cast(e, rec, c.soar.breath);
      const own = c.soar ? soarBlow(c, act, flying, side, ents.creaturePower[e]!) : null;
      const claw = c.primary?.impale && c.secondary?.impale && (act === ACT_DRAW || act === ACT_EQUIP);
      const attack = claw ? (act === ACT_DRAW ? c.primary : c.secondary) : c.soar ? own?.attack : act === ACT_SWING ? (c.wield ? cut : c.primary) : act === ACT_RELOAD ? c.secondary : act === ACT_HOLD ? c.charge?.attack : undefined;
      if (!attack || !rec || rec.dead || rec.out) continue;
      if (act === ACT_RELOAD && world.reg.saddlePulse[rec.saddle]?.volley) continue;
      if (attack.spit) {
        if (ents.actTicks[e] === attack.lands) this.breath.cast(e, rec, attack.spit, attack);
        continue;
      }
      const other = own && attack.alternateSocket ? attack.alternateSocket : "";
      const anim = world.anims[kind], socket = anim?.rig.sockets.get(claw ? attack.impale!.socket : own && !own.both && side && other ? other : attack.socket);
      const second = own?.both && other ? anim?.rig.sockets.get(other) : undefined;
      // A missing authored socket never invents a hit from the eye or the origin.
      if (!anim || !socket || (act === ACT_RELOAD && !anim.rig.clips.has(attack.clip))) continue;
      // A wielder's blows land along its item's blade, from its grip as its pose holds it.
      const wield = ents.hold[e] === HOLD_WIELD ? world.reg.wield[kind] : null;
      const held = wield ? heldOf(anim, wield.def) : null, blade = wield ? world.reg.heavy[wield.item]?.blade : undefined;
      if (wield && (!held || !blade)) continue;
      seen.add(e);
      const ticks = ents.actTicks[e]!, start = world.tick - ticks;
      this.state.unpack(ents.anim[e]!, ents.cue[e]!); this.state.seed = bodySeed(e);
      this.state.ridden = ents.driven[e] !== 0;
      const size = ents.grown[e] ? youngScale(world.reg.birthScale[kind]!, ents.span[e]!, ents.grown[e]!, world.tick) : 1;
      const yaw = ents.yaw[e]! / 65536 * TAU, s = detSin(yaw), cs = detCos(yaw);
      poseCreatureOn(anim, this.state, world.tick, world, ents.x[e]!, ents.y[e]!, ents.z[e]!, yaw, size);
      const n = held && blade ? this.bladeAt(anim, held, blade, attack.radius, size, e, yaw) : second ? 2 : 1;
      if (!held) for (let k = 0; k < n; k++) {
        const from = k === 0 ? socket : second!;
        boneToModel(anim.rig.solved, from.bone, from.x, from.y, from.z, this.point);
        this.at[k * 3] = ents.x[e]! + size * (cs * this.point[0]! + s * this.point[2]!);
        this.at[k * 3 + 1] = ents.y[e]! + size * this.point[1]!;
        this.at[k * 3 + 2] = ents.z[e]! + size * (cs * this.point[2]! - s * this.point[0]!);
      }
      let swing = this.swings.get(e);
      if (!swing || swing.gen !== ents.gen[e] || swing.pid !== rec.pid || swing.start !== start || swing.act !== act || swing.was.length !== n * 3) {
        swing = { gen: ents.gen[e]!, pid: rec.pid, start, act, mode: ents.creatureMode[e]!, was: this.at.slice(0, n * 3), hit: new Set(), nodes: new Set(), built: new Set() };
        if (miningStart.get(rec) === start) swing.mining = true;
        this.swings.set(e, swing);
      }
      const was = swing.was;
      this.from.set(was);
      was.set(this.at.subarray(0, n * 3));
      // A sweep let go on a glint throws its crescent from the blade's middle as it is posed on that tick.
      const crescent = c.wield?.sweep?.crescent;
      if (crescent && held && act === ACT_RELOAD && !swing.thrown && ticks >= crescent.at && ents.creaturePower[e]! & POWER_PERFECT) {
        swing.thrown = true;
        this.launch(e, rec, crescent, n);
      }
      if (act !== ACT_HOLD && (ticks < attack.lands || ticks > attack.through)) continue;
      const radius = attack.radius * size, mode = c.modes?.[swing.mode];
      const origin: Point = [ents.x[e]!, ents.y[e]! + world.reg.bodyHeight[kind]! * .5 * size, ents.z[e]!];
      const power = own ? own.power : act === ACT_HOLD ? .6 + .4 * ents.creaturePower[e]! / 255 : c.wield ? wieldPower(c, act, ents.creaturePower[e]!) : 1;
      if (held) {
        const ways = new Float64Array(n * 6);
        for (let k = 0; k < n; k++) {
          ways.set(this.from.subarray(k * 3, k * 3 + 3), k * 6);
          ways.set(this.at.subarray(k * 3, k * 3 + 3), k * 6 + 3);
        }
        this.blows.push({ e, rec, attack, mode, swing, ways, radius, size, origin, power, recoils: !!c.wield });
        continue;
      }
      for (let k = 0; k < n * 3; k += 3) this.sweep(e, rec, attack, mode, swing, [this.from[k]!, this.from[k + 1]!, this.from[k + 2]!], [this.at[k]!, this.at[k + 1]!, this.at[k + 2]!], radius, size, origin, power);
      if (own && act === ACT_DRAW) this.fallsOn(e, rec, attack, swing, n, radius, power);
    }
    if (this.blows.length > 0) this.swingBlades();
    for (const e of this.swings.keys()) if (!seen.has(e)) this.swings.delete(e);
  }

  /**
   * A pounce comes down on the body that stopped its leap. Its fore feet meet the ground in front of that body, and a
   * tall one has nothing so low for a foot's sweep to meet. So a body whose own round (shared/sim/blockers.ts) is
   * within the blow's radius of one of the blow's `n` points is struck too, once a pounce.
   */
  private fallsOn(e: number, rec: EntityRecord, attack: CreatureAttackDef, swing: Swing, n: number, radius: number, power: number): void {
    const world = this.ctx.world, ents = world.ents, reg = world.reg, ends = this.ends;
    for (let k = 0; k < n * 3; k += 3) {
      const at: Point = [this.at[k]!, this.at[k + 1]!, this.at[k + 2]!];
      this.targets(e, at, at, radius);
      for (const victim of this.candidates.slice()) {
        const pid = ents.pid[victim]!, kind = ents.kind[victim]!, low = ents.y[victim]!, high = low + reg.bodyHeight[kind]!;
        if (swing.hit.has(pid) || at[1] < low - radius || at[1] > high + radius) continue;
        // The nearest point of its round's middle line to the foot, in plan.
        stadium(reg, kind, ents.x[victim]!, ents.z[victim]!, (ents.yaw[victim]! / 65536) * TAU, ends);
        const ux = ends[2]! - ends[0]!, uz = ends[3]! - ends[1]!, uu = ux * ux + uz * uz;
        const t = uu > 0 ? Math.max(0, Math.min(1, ((at[0] - ends[0]!) * ux + (at[2] - ends[1]!) * uz) / uu)) : 0;
        const x = ends[0]! + ux * t, z = ends[1]! + uz * t;
        if (Math.hypot(at[0] - x, at[2] - z) > radius + (reg.footRadius[kind]! || reg.bodyRadius[kind]!)) continue;
        const point: Point = [x, Math.max(low, Math.min(high, at[1] + 1)), z];
        if (!this.clear(at, point)) continue;
        swing.hit.add(pid);
        this.ctx.hit(rec, victim, attack, undefined, point, ZONE_TORSO, power, false);
      }
    }
  }

  /**
   * A stoop that met the ground this tick strikes each body within its radius of where `e` landed, once, if no wall
   * stands between. ARK's dive bomb does its damage "around the impact point".
   */
  private slam(e: number, rec: EntityRecord, c: CreatureGroundActions, act: number, flying: boolean): void {
    const world = this.ctx.world, ents = world.ents;
    const blow = soarSlam(c, act, flying, ents.actTicks[e]!, ents.creaturePower[e]!);
    if (!blow) return;
    const attack = blow.attack, power = blow.power, r = attack.radius;
    const at: Point = [ents.x[e]!, ents.y[e]! + 0.5, ents.z[e]!];
    this.targets(e, at, at, r);
    for (const victim of this.candidates.slice()) {
      const kind = ents.kind[victim]!, reach = r + world.reg.bodyRadius[kind]!;
      const y = Math.max(ents.y[victim]!, Math.min(ents.y[victim]! + world.reg.bodyHeight[kind]!, at[1]));
      if (Math.hypot(ents.x[victim]! - at[0], y - at[1], ents.z[victim]! - at[2]) > reach) continue;
      const point: Point = [ents.x[victim]!, y, ents.z[victim]!];
      if (this.clear(at, point)) this.ctx.hit(rec, victim, attack, undefined, point, ZONE_TORSO, power, false);
    }
  }

  /**
   * Throws creature `e`'s crescent: from the middle of its blade, whose `n` points are in `at`, level, along its facing.
   * Its reach is cut by what stands in its way as it leaves (crescentReach), and a built piece that cut it is kept to strike.
   */
  private launch(e: number, rec: EntityRecord, crescent: Crescent, n: number): void {
    const world = this.ctx.world, ents = world.ents, at = this.at, last = n * 3 - 3;
    const x = (at[0]! + at[last]!) / 2, y = (at[1]! + at[last + 1]!) / 2, z = (at[2]! + at[last + 2]!) / 2;
    const yaw = ents.yaw[e]!, turn = (yaw / 65536) * TAU;
    const reach = crescentReach(world, crescent, x, y, z, yaw, this.wood);
    this.flights.push({ rec, crescent, attack: crescentBlow(crescent), x, y, z, dx: detSin(turn), dz: detCos(turn), reach, flown: 0,
      piece: crescentEnd.kind === HIT_STRUCTURE ? crescentEnd.ref : -1, fells: crescent.fells === true && rec.team !== 0 && ents.driven[e] !== 0,
      swing: { gen: ents.gen[e]!, pid: rec.pid, start: world.tick, act: ACT_RELOAD, mode: 0, was: this.at.slice(0, 0), hit: new Set(), nodes: new Set(), built: new Set() } });
    this.ctx.crescent?.(e, [x, y, z], yaw, reach);
  }

  /**
   * Flies each crescent a tick further: every point of its line from where it was to where it is, striking each body
   * once and passing through it. One that fells cuts the trees its line met, level, before that. At the end of its
   * reach it is over, and strikes the built piece that cut its reach. A crescent whose thrower has gone harms nobody
   * and is dropped.
   */
  private fly(): void {
    const { world, records } = this.ctx, ents = world.ents, flights = this.flights;
    let kept = 0;
    for (const f of flights) {
      const e = records.entOf.get(f.rec.pid), c = f.crescent;
      if (e === undefined || f.rec.dead || ents.gen[e] !== f.swing.gen) continue;
      const from = f.flown, to = Math.min(f.reach, from + c.speed / TICK_RATE), n = crescentPoints(c);
      f.flown = to;
      // What it strikes is in sight of its own middle a tick ago, not of its thrower.
      const origin: Point = [f.x + f.dx * from, f.y, f.z + f.dz * from];
      if (f.fells && to > from) {
        // Its line is its blade: from its left point to its right, a tick ago and now.
        crescentLine(c, f.x, f.y, f.z, f.dx, f.dz, from, to, this.rootWas, this.tipWas, this.rootNow, this.tipNow);
        this.fellTrees(e, f.swing, c.radius, origin, FELL_CRESCENT);
      }
      for (let k = 0; k < n && to > from; k++) {
        const across = crescentAcross(c, k, n), x = f.x + f.dz * across, z = f.z - f.dx * across;
        this.sweep(e, f.rec, f.attack, undefined, f.swing, [x + f.dx * from, f.y, z + f.dz * from], [x + f.dx * to, f.y, z + f.dz * to], c.radius, 1, origin, 1, true);
      }
      if (to < f.reach) flights[kept++] = f;
      else if (f.piece >= 0) this.ctx.structure?.(f.rec, f.piece, f.attack, undefined, [f.x + f.dx * to, f.y, f.z + f.dz * to], 1);
    }
    flights.length = kept;
  }

  /**
   * One point's way this tick, from `from` to `to`: the bodies, the pieces built and the nodes it meets, each once a blow.
   * `flown` is a crescent's point: it flies free of its thrower, and meets bodies only.
   */
  private sweep(e: number, rec: EntityRecord, attack: CreatureAttackDef, mode: CreatureModeDef | undefined, swing: Swing, from: Point, to: Point, radius: number, size: number, origin: Point, power: number, flown = false): void {
    const { world } = this.ctx, ents = world.ents;
    const x = to[0], y = to[1], z = to[2];
    // A teleport, a bad rig, or a discontinuity cannot sweep an attack across the world.
    if (!flown && (Math.hypot(x - ents.x[e]!, y - ents.y[e]!, z - ents.z[e]!) > attack.reach * size + 0.05 || Math.hypot(x - from[0], y - from[1], z - from[2]) > attack.reach * size)) return;
    if (swing.mining) {
      if (lightEnough(rec)) this.gather(rec, attack, mode, swing, from, to, radius, origin);
      return;
    }
    this.targets(e, from, to, radius);
    for (const victim of this.candidates) {
      if (attack.waterOnly && ents.mode[victim] !== MODE_SWIM) continue;
      const pid = ents.pid[victim]!;
      if (swing.hit.has(pid)) continue;
      const contact = this.ctx.test(victim, from, to, radius);
      if (!contact) continue;
      const distance = Math.hypot(x - from[0], y - from[1], z - from[2]);
      const t = distance > 1e-9 ? Math.min(1, contact.distance / distance) : 1;
      const point: Point = [from[0] + (x - from[0]) * t, from[1] + (y - from[1]) * t, from[2] + (z - from[2]) * t];
      if (!this.clear(origin, point) || !this.clear(from, point)) continue;
      // Check from the contact to the victim too, so a radius cannot reach through a thin wall.
      const targetSize = ents.grown[victim] ? youngScale(world.reg.birthScale[ents.kind[victim]!]!, ents.span[victim]!, ents.grown[victim]!, world.tick) : 1;
      const targetPoint: Point = [ents.x[victim]!, Math.max(ents.y[victim]!, Math.min(ents.y[victim]! + world.reg.bodyHeight[ents.kind[victim]!]! * targetSize, point[1])), ents.z[victim]!];
      if (!this.clear(point, targetPoint)) continue;
      swing.hit.add(pid);
      if (attack.impale && (swing.act === ACT_DRAW || swing.act === ACT_EQUIP)) {
        if (this.ctx.grip?.(rec, victim, attack)) break;
      } else this.ctx.hit(rec, victim, attack, mode, point, contact.zone, power, flown);
    }
    if (flown || attack.waterOnly || (attack.impale && (swing.act === ACT_DRAW || swing.act === ACT_EQUIP))) return;
    if (this.ctx.structure) {
      const store = world.structs;
      const n = store.query(Math.min(from[0], x) - radius, Math.min(from[2], z) - radius, Math.max(from[0], x) + radius, Math.max(from[2], z) + radius, this.found, Math.min(from[1], y) - radius, Math.max(from[1], y) + radius);
      const refs = Array.from(this.found.refs.subarray(0, n)).sort((a, b) => a - b);
      for (const ref of refs) {
        if (swing.built.has(ref)) continue;
        const point = this.partContact(store, ref, from, to, radius, origin, HIT_STRUCTURE);
        if (!point) continue;
        swing.built.add(ref);
        this.ctx.structure(rec, ref, attack, mode, point, power);
      }
    }
    this.gather(rec, attack, mode, swing, from, to, radius, origin);
  }

  private gather(rec: EntityRecord, attack: CreatureAttackDef, mode: CreatureModeDef | undefined, swing: Swing, from: Point, to: Point, radius: number, origin: Point): void {
    const [x, y, z] = to;
    const profile = mode?.harvest ?? attack.harvest;
    const field = this.ctx.harvest?.field;
    if (!profile || !field || rec.team === 0) return;
    const n = field.store.query(Math.min(from[0], x) - radius, Math.min(from[2], z) - radius, Math.max(from[0], x) + radius, Math.max(from[2], z) + radius, this.found, Math.min(from[1], y) - radius, Math.max(from[1], y) + radius);
    const refs = Array.from(this.found.refs.subarray(0, n)).sort((a, b) => a - b);
    for (const ref of refs) {
      if (swing.nodes.has(ref)) continue;
      const chunk = Math.floor(ref / 65536), slot = ref & 65535, table = field.store.chunks[chunk];
      const kind = field.standing(chunk, slot);
      if (!table || !kind) continue;
      if (!this.partContact(field.store, ref, from, to, radius, origin, HIT_NODE)) continue;
      swing.nodes.add(ref);
      this.ctx.harvest!.creature(rec, chunk, slot, profile);
    }
  }

  /**
   * Fells the trees a blade met this tick (shared/world/fell.ts fellSweep), for creature `e`: its root and tip, a tick ago
   * and now, are in `rootWas`, `tipWas`, `rootNow` and `tipNow`. `most` are felled a swing: those in sight of `origin`
   * past ground, rock and built pieces. Clients near are told of them.
   */
  private fellTrees(e: number, swing: Swing, radius: number, origin: Point, most: number): void {
    const harvest = this.ctx.harvest, felled = swing.felled ?? 0;
    if (!harvest || felled >= most) return;
    this.fellFrom = origin;
    this.felledNow = 0;
    swing.felled = felled + fellSweep(harvest.field, this.found, this.rootWas, this.tipWas, this.rootNow, this.tipNow, radius, swing.nodes, most - felled, this.takes);
    if (this.felledNow > 0) this.ctx.fell?.(e, this.felled, this.felledNow);
  }

  /** A tree a blade met is felled if it is in sight and the harvest takes its cut, and noted for the clients' word. */
  private readonly takes: FellTake = (ref, word, push, x, y, z) => {
    if (!this.sees(this.fellFrom, x, y + cutHeight(word), z) || this.ctx.harvest!.fell(Math.floor(ref / 65536), ref & 65535, word) === 0) return false;
    this.felled[this.felledNow * 2] = ref;
    this.felled[this.felledNow * 2 + 1] = push;
    this.felledNow++;
    return true;
  };

  /** Whether (x, y, z) is in sight of `from` past ground, rock and built pieces. Trees and bushes do not hide it. */
  private sees(from: Point, x: number, y: number, z: number): boolean {
    const dx = x - from[0], dy = y - from[1], dz = z - from[2], length = Math.hypot(dx, dy, dz);
    return length < .001 || castWorld(this.ctx.world, from[0], from[1], from[2], dx / length, dy / length, dz / length, length, true, -1, undefined, this.wood) === HIT_NONE;
  }

  /**
   * The points along a held blade where its blows land, into `at`, for creature `e` facing `yaw` (radians): from the
   * blade's root to its tip, no further apart than `radius`. Their count. The blade is where the pose just made of `e`
   * has it (`state` and `anim.rig.solved`): out the side its wield word says, or in the air as it changes sides.
   */
  private bladeAt(anim: CreatureAnim, held: HeldLocal, blade: { readonly from: number; readonly to: number }, radius: number, size: number, e: number, yaw: number): number {
    const world = this.ctx.world, ents = world.ents, g = this.grip, at = this.at;
    wieldNow(anim, this.state, world.tick, anim.rig.solved, held, g);
    heldWorld(g, size, ents.x[e]!, ents.y[e]!, ents.z[e]!, yaw, g);
    const n = Math.min(at.length / 3, Math.max(2, Math.ceil((blade.to - blade.from) / radius) + 1));
    for (let k = 0; k < n; k++) {
      const along = blade.from + ((blade.to - blade.from) * k) / (n - 1);
      at[k * 3] = g[0]! + g[9]! * along;
      at[k * 3 + 1] = g[1]! + g[10]! * along;
      at[k * 3 + 2] = g[2]! + g[11]! * along;
    }
    return n;
  }

  /**
   * The held blades' blows of this tick. Two whose ways come within both radii of each other clash: neither lands, both
   * acts stop, and each body is pushed back from the other. A wielder with moves recoils (shared/sim/wield.ts), which
   * reaches its rider as a correction. The rest sweep point by point. Before that, a blade whose attack fells cuts the
   * trees it met, if a player rides its wielder and the wielder is a team's.
   */
  private swingBlades(): void {
    const blows = this.blows, ents = this.ctx.world.ents, tick = this.ctx.world.tick;
    for (let a = 0; a < blows.length; a++) {
      for (let b = a + 1; b < blows.length; b++) {
        const p = blows[a]!, q = blows[b]!;
        if (p.swing.act === ACT_NONE || q.swing.act === ACT_NONE || !this.crossed(p, q)) continue;
        for (const [one, other] of [[p, q], [q, p]] as const) {
          one.swing.act = ACT_NONE;
          if (one.recoils) recover(this.ctx.world, one.e, RECOVER_RECOIL);
          else {
            ents.act[one.e] = ACT_NONE;
            ents.actTicks[one.e] = 0;
            ents.pose(one.e, tick);
          }
          const dx = ents.x[one.e]! - ents.x[other.e]!, dz = ents.z[one.e]! - ents.z[other.e]!, d = Math.hypot(dx, dz);
          if (d > .001) {
            ents.vx[one.e] = Math.fround(ents.vx[one.e]! + (dx / d) * CLASH_PUSH);
            ents.vz[one.e] = Math.fround(ents.vz[one.e]! + (dz / d) * CLASH_PUSH);
          }
        }
        this.ctx.clash?.(p.e, q.e, [this.centre[0], this.centre[1], this.centre[2]]);
      }
    }
    for (const w of blows) {
      if (w.swing.act === ACT_NONE) continue;
      const ways = w.ways;
      if (w.attack.fells && w.rec.team !== 0 && ents.driven[w.e] !== 0) this.fellBlade(w);
      // A blow that throws its own wielder, as a parried one does, lands no more.
      for (let k = 0; k < ways.length && ents.act[w.e] === w.swing.act; k += 6) this.sweep(w.e, w.rec, w.attack, w.mode, w.swing, [ways[k]!, ways[k + 1]!, ways[k + 2]!], [ways[k + 3]!, ways[k + 4]!, ways[k + 5]!], w.radius, w.size, w.origin, w.power);
    }
    blows.length = 0;
  }

  /** Fells the trees blow `w`'s blade met this tick, from its root's way and its tip's. A way too long for a blade to go is a jump, and fells nothing. */
  private fellBlade(w: Blow): void {
    const ways = w.ways, tip = ways.length - 6, ents = this.ctx.world.ents, reach = w.attack.reach * w.size;
    for (let k = 0; k < 3; k++) {
      this.rootWas[k] = ways[k]!;
      this.rootNow[k] = ways[k + 3]!;
      this.tipWas[k] = ways[tip + k]!;
      this.tipNow[k] = ways[tip + k + 3]!;
    }
    const x = ents.x[w.e]!, y = ents.y[w.e]!, z = ents.z[w.e]!;
    if (fellJumped(this.rootWas, this.rootNow, x, y, z, reach) || fellJumped(this.tipWas, this.tipNow, x, y, z, reach)) return;
    this.fellTrees(w.e, w.swing, w.radius, w.origin, FELL_SWING);
  }

  /** Whether two blades' ways this tick come within both radii of each other: where, into `centre`. */
  private crossed(p: Blow, q: Blow): boolean {
    const reach = p.radius + q.radius;
    for (let i = 0; i < p.ways.length; i += 6) for (let j = 0; j < q.ways.length; j += 6) {
      if (segmentGap(p.ways, i, q.ways, j, this.centre) <= reach) return true;
    }
    return false;
  }

  /** Earliest visible surface of an actual part, not the centre of its radius-expanded broad-phase shape. */
  private partContact(store: StructureStore, ref: number, from: Point, to: Point, radius: number, origin: Point, kind: number): Point | null {
    const table = store.chunks[Math.floor(ref / 65536)], slot = ref & 65535;
    if (!table || !table.kind[slot]) return null;
    const form = table.kind[slot]!, parts = store.parts;
    frameOf(table.yaw[slot]!, table.twAt(slot));
    const sx = from[0] - table.x[slot]!, sy = from[1] - table.y[slot]!, sz = from[2] - table.z[slot]!;
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2], length = Math.hypot(dx, dy, dz);
    const vx = length > 0 ? dx / length : 1, vy = length > 0 ? dy / length : 0, vz = length > 0 ? dz / length : 0;
    const scale = 1 / frame.stretch;
    const ox = (frame.cos * sx - frame.sin * sz) * scale, oz = (frame.sin * sx + frame.cos * sz) * scale;
    const ux = (frame.cos * vx - frame.sin * vz) * scale, uz = (frame.sin * vx + frame.cos * vz) * scale;
    let best = Infinity;
    for (let b = parts.start[form]! * 6; b < parts.start[form + 1]! * 6; b += 6) {
      const box = parts.box, rx = box[b + 3]! + radius * scale, ry = box[b + 4]! + radius, rz = box[b + 5]! + radius * scale;
      const broad = rayBox(ox, sy, oz, ux, vy, uz, box[b]! - rx, box[b + 1]! - ry, box[b + 2]! - rz, box[b]! + rx, box[b + 1]! + ry, box[b + 2]! + rz);
      if (broad > length || broad >= best) continue;
      const hit = this.touch(store, ref, b, -1, from, vx, vy, vz, radius, broad, Math.min(length, best));
      if (hit < best && this.visiblePart(origin, from, ref, kind)) best = hit;
    }
    const hulls = parts.hulls;
    if (hulls) for (let p = hulls.start[form]!; p < hulls.start[form + 1]!; p++) {
      const broad = rayHull(hulls, p, table.yaw[slot]!, table.twAt(slot), sx, sy, sz, vx, vy, vz, radius);
      if (broad > length || broad >= best) continue;
      const hit = this.touch(store, ref, -1, p, from, vx, vy, vz, radius, broad, Math.min(length, best));
      if (hit < best && this.visiblePart(origin, from, ref, kind)) best = hit;
    }
    return best < Infinity ? this.surface : null;
  }

  private visiblePart(origin: Point, from: Point, ref: number, kind: number): boolean {
    if (!this.clear(origin, this.centre, ref, kind) || !this.clear(from, this.centre, ref, kind) || !this.clear(this.centre, this.witness, ref, kind)) return false;
    this.surface[0] = this.witness[0]; this.surface[1] = this.witness[1]; this.surface[2] = this.witness[2];
    return true;
  }

  /**
   * Conservative advancement against a convex part's supporting plane. Unlike an expanded box, its exact nearest
   * surface rejects corner-only overlaps. The support plane bounds every next step; no swept interval is skipped.
   */
  private touch(store: StructureStore, ref: number, box: number, hull: number, from: Point, vx: number, vy: number, vz: number, radius: number, start: number, end: number): number {
    let at = start;
    for (let n = 0; n < 32 && at <= end + 1e-7; n++) {
      this.centre[0] = from[0] + vx * at; this.centre[1] = from[1] + vy * at; this.centre[2] = from[2] + vz * at;
      const distance = this.closest(store, ref, box, hull);
      if (distance <= radius + 1e-7) return at;
      const closing = -((this.centre[0] - this.witness[0]) * vx + (this.centre[1] - this.witness[1]) * vy + (this.centre[2] - this.witness[2]) * vz) / distance;
      if (closing <= 1e-10) return Infinity;
      at += Math.max(1e-8, (distance - radius) / closing);
    }
    return Infinity;
  }

  /** Signed distance to the part and an actual nearest face/edge/corner point, in world coordinates. */
  private closest(store: StructureStore, ref: number, box: number, hull: number): number {
    const table = store.chunks[Math.floor(ref / 65536)]!, slot = ref & 65535;
    const sx = table.x[slot]!, sy = table.y[slot]!, sz = table.z[slot]!, yaw = table.yaw[slot]!, tw = table.twAt(slot);
    const dx = this.centre[0] - sx, dy = this.centre[1] - sy, dz = this.centre[2] - sz;
    if (hull >= 0) {
      // A zero-radius, zero-length capsule asks the existing convex distance solver for the nearest surface.
      capsuleHull(store.parts.hulls!, hull, yaw, tw, dx, dz, dy, dy, 0, Infinity);
      this.witness[0] = this.centre[0] + hullPush.x; this.witness[1] = this.centre[1] + hullPush.y; this.witness[2] = this.centre[2] + hullPush.z;
      return -hullPush.depth;
    }
    frameOf(yaw, tw);
    const c = frame.cos, s = frame.sin, wide = frame.stretch, b = store.parts.box;
    const x = c * dx - s * dz - b[box]! * wide, y = dy - b[box + 1]!, z = s * dx + c * dz - b[box + 2]! * wide;
    const hx = b[box + 3]! * wide, hy = b[box + 4]!, hz = b[box + 5]! * wide;
    let px = Math.max(-hx, Math.min(hx, x)), py = Math.max(-hy, Math.min(hy, y)), pz = Math.max(-hz, Math.min(hz, z));
    let distance = Math.hypot(x - px, y - py, z - pz);
    if (distance === 0) {
      // Inside the part: use its nearest exit face as the witness, retaining a negative distance.
      distance = hx - Math.abs(x); px = x < 0 ? -hx : hx;
      if (hy - Math.abs(y) < distance) { distance = hy - Math.abs(y); px = x; py = y < 0 ? -hy : hy; }
      if (hz - Math.abs(z) < distance) { distance = hz - Math.abs(z); px = x; py = y; pz = z < 0 ? -hz : hz; }
      distance = -distance;
    }
    px += b[box]! * wide; py += b[box + 1]!; pz += b[box + 2]! * wide;
    this.witness[0] = sx + c * px + s * pz; this.witness[1] = sy + py; this.witness[2] = sz + c * pz - s * px;
    return distance;
  }

  private clear(from: Point, to: Point, ref = -1, kind = HIT_NODE): boolean {
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2], length = Math.hypot(dx, dy, dz);
    if (length < .001) return true;
    const what = castWorld(this.ctx.world, from[0], from[1], from[2], dx / length, dy / length, dz / length, Math.max(0, length - .005));
    return what === HIT_NONE || (what === kind && rayHit.ref === ref);
  }
  private targets(e: number, a: Point, b: Point, radius: number): void {
    const { world } = this.ctx, ents = world.ents, dims = world.dims, pad = radius + this.maxTargetReach;
    const x0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - pad) / CHUNK_SIZE)), x1 = Math.min(dims.chunksX - 1, Math.floor((Math.max(a[0], b[0]) + pad) / CHUNK_SIZE));
    const z0 = Math.max(0, Math.floor((Math.min(a[2], b[2]) - pad) / CHUNK_SIZE)), z1 = Math.min(dims.chunksZ - 1, Math.floor((Math.max(a[2], b[2]) + pad) / CHUNK_SIZE));
    this.candidates.length = 0;
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) for (let target = ents.chunkHead[z * dims.chunksX + x]!; target >= 0; target = ents.next[target]!) {
      if (target === e || (ents.flags[target]! & (F_ALIVE | F_HELD | F_PROP)) !== F_ALIVE) continue;
      if (ents.seat[target] === e + 1 && ents.seatGen[target] === ents.gen[e]) continue;
      this.candidates.push(target);
    }
    this.candidates.sort((a, b) => ents.pid[a]! - ents.pid[b]! || a - b);
  }
}

/** What a blow of a wield's moves is multiplied by: a perfect cut by its own factor, a sweep by its quick or its perfect one. */
function wieldPower(c: CreatureGroundActions, act: number, power: number): number {
  const m = c.wield!, perfect = (power & POWER_PERFECT) !== 0;
  if (act === ACT_SWING) return (perfect && m.string[(power & POWER_STEP) - 1]?.perfect) || 1;
  if (act !== ACT_RELOAD || !m.sweep) return 1;
  return (power & POWER_FULL) === 0 ? m.sweep.quick : perfect ? m.sweep.perfect : 1;
}

const crescentBlows = new WeakMap<Crescent, CreatureAttackDef>();

/** A crescent's blow as an attack, for the contact every creature's blow goes through. It has no clip and no socket. */
function crescentBlow(c: Crescent): CreatureAttackDef {
  let made = crescentBlows.get(c);
  if (!made) {
    const ticks = Math.ceil((c.reach / c.speed) * TICK_RATE) + 1;
    made = { name: "Crescent", clip: "", socket: "", radius: c.radius, reach: c.reach, damage: c.damage, type: c.type, ticks, lands: 1, through: ticks - 1, stamina: 0, ...(c.knockback === undefined ? {} : { knockback: c.knockback }) };
    crescentBlows.set(c, made);
  }
  return made;
}

/**
 * Sends wielder `e` to recovery `kind` of its moves (RECOVER_ in shared/sim/wield.ts) and stops its act. It is written
 * to the store, so a rider's client takes it as a correction. Struck out of an act whose sword is past the top of its
 * flight, it keeps the side the sword was coming down on.
 */
export function recover(world: ServerWorld, e: number, kind: number): void {
  const ents = world.ents, m = actionsOf(world.reg, ents.kind[e]!, ents.hold[e]!)?.wield, act = ents.act[e];
  const move = act === ACT_SWING ? m?.string[(ents.creaturePower[e]! & POWER_STEP) - 1] : act === ACT_RELOAD ? m?.sweep?.cut : act === ACT_EQUIP ? m?.toss : undefined;
  const flight = move?.timing.regrip;
  if (flight && flight.turns & 1 && ents.actTicks[e]! * 2 >= flight.from + flight.to) ents.creatureSide[e] = ents.creatureSide[e]! ^ 1;
  ents.act[e] = ACT_COOL;
  ents.actTicks[e] = 0;
  ents.creaturePower[e] = kind;
  ents.pose(e, world.tick);
}

/**
 * What a cut of a wield's moves does to the body it struck, besides its damage and its push. Its `lift` throws the
 * body upward, by the `share` of it that the push took. Its `stagger` reels a wielder with moves. A blow that a guard
 * stopped its share of does not come here (server/host.ts). A wielder with moves is never thrown upward: off the ground
 * its act would stop, and its reel or its guard with it.
 */
export function landCut(world: ServerWorld, target: number, attack: CreatureAttackDef, share: number): void {
  const ents = world.ents, { lift = 0, stagger } = attack as Partial<WieldCut>;
  const wielder = !!actionsOf(world.reg, ents.kind[target]!, ents.hold[target]!)?.wield;
  if (lift > 0 && !wielder && ents.seat[target] === 0 && !world.reg.vehicle[ents.kind[target]!]) {
    ents.vy[target] = Math.fround(ents.vy[target]! + lift * share);
    // A body's step stops what stands on the ground, so it is taken off it.
    ents.flags[target] = ents.flags[target]! & ~F_GROUNDED;
  }
  if (stagger && wielder) recover(world, target, RECOVER_REEL);
}

/** Metres a second each body of a clash is pushed back from the other. */
const CLASH_PUSH = 5;
/** Metres from a clash within which it is heard and seen. */
const CLASH_HEARD = 120;

/** Tells each session within CLASH_HEARD of `point` that two blades clashed there. */
export function tellClash(game: GameServer, point: Point): void {
  for (const c of game.clients) {
    if (!c?.active || c.closed || c.ent < 0 || Math.hypot(c.body.x - point[0], c.body.y - point[1], c.body.z - point[2]) > CLASH_HEARD) continue;
    const w = game.begin(S_EVENT);
    w.u8(EVENT_CLASH);
    w.f32(point[0]);
    w.f32(point[1]);
    w.f32(point[2]);
    game.endOwn(c);
  }
}

/**
 * The least distance between the segments `a` at `i` and `b` at `j`, each six numbers (its ends), and the middle of the
 * nearest points into `mid`.
 */
function segmentGap(a: Float64Array, i: number, b: Float64Array, j: number, mid: [number, number, number]): number {
  const px = a[i]!, py = a[i + 1]!, pz = a[i + 2]!, ux = a[i + 3]! - px, uy = a[i + 4]! - py, uz = a[i + 5]! - pz;
  const qx = b[j]!, qy = b[j + 1]!, qz = b[j + 2]!, vx = b[j + 3]! - qx, vy = b[j + 4]! - qy, vz = b[j + 5]! - qz;
  const wx = px - qx, wy = py - qy, wz = pz - qz;
  const aa = ux * ux + uy * uy + uz * uz, bb = ux * vx + uy * vy + uz * vz, cc = vx * vx + vy * vy + vz * vz;
  const dd = ux * wx + uy * wy + uz * wz, ee = vx * wx + vy * wy + vz * wz, den = aa * cc - bb * bb;
  const clamp = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t);
  let s = aa > 1e-12 && den > 1e-12 ? clamp((bb * ee - cc * dd) / den) : 0;
  let t = cc > 1e-12 ? clamp((bb * s + ee) / cc) : 0;
  s = aa > 1e-12 ? clamp((bb * t - dd) / aa) : 0;
  const ax = px + ux * s, ay = py + uy * s, az = pz + uz * s, bx = qx + vx * t, by = qy + vy * t, bz = qz + vz * t;
  mid[0] = (ax + bx) / 2;
  mid[1] = (ay + by) / 2;
  mid[2] = (az + bz) / 2;
  return Math.hypot(ax - bx, ay - by, az - bz);
}
