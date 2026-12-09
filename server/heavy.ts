// Things too heavy to carry (ItemDef.heavy), as the greatsword. Each lies in the world as its prop and is never in an
// inventory, a box, a body or a trade. A survivor drags one by a drag point with the use key; so does a ridden creature
// with its mouth, unless it is small. Dragged, it is a tow bar: the point taken follows the hand or the mouth, the tip
// trails on the ground behind, and the ground gives its height and pitch. A creature turns its head to the side the blade
// lay on when it took it and keeps that side; the point follows its turned jaws, and the blade trails out to that side
// clear of its body and legs. It goes through nothing built and no ground: where it would, it is let go. Let go, it is a
// loose body (shared/sim/loose.ts) that falls and settles, its yaw kept, and it lies on a flat face. It is saved with the
// world and never goes.
//
// A drag is one kind of hold. The other is a lift: a ridden creature whose species wields the item (SpeciesDef.wields)
// takes it in its jaws by the grip instead of dragging it, and fights with it. It keeps it when its rider gets off, and
// lets it fall on E from a rider, on its death or knock-out, and when it leaves the world. While it holds it, its hold is
// HOLD_WIELD, and its attacks are the wield's (planning/workstreams/greatsword.md). It lifts by the mouth point nearest the
// grip's centre; by another, it drags.
//
// Its place is its grip's centre, and its yaw and pitch the way its length points, as any body's: nothing new travels.
// Dragged or lifted, its seat is its holder and its cue has CUE_HELD, as a creature in arms has (server/carry.ts). A client
// draws it in a late file (client/core/heavy-late.ts): lifted, at the holder's grip as its pose has it; dragged in a mouth,
// from the jaws as its pose has them, its head turned to the side the tip is on.

import { poseCreatureOn } from "../shared/anim/creature.ts";
import { AnimState, CUE_HELD, bodySeed } from "../shared/anim/pose.ts";
import { CARRY_DRAG, CARRY_LET_GO, RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_OK, SESSION_ALIVE, TEXT_NOTICE } from "../shared/net/protocol.ts";
import { chunkCx, chunkCz } from "../shared/coords.ts";
import { TAU, detCos, detSin } from "../shared/math/scalar.ts";
import { youngScale } from "../shared/sim/breeding.ts";
import { MF_NO_SPRINT, MODE_WALK } from "../shared/sim/character.ts";
import { HOLD_WIELD } from "../shared/sim/creature-actions.ts";
// The acts of a wield's moves, held before any creature lifts one. Their poses come with wieldNow.
import "../shared/sim/wield-late.ts";
import { wieldNow } from "../shared/anim/wielded.ts";
import { STANCE_PRONE } from "../shared/sim/stance.ts";
import { F_ALIVE, F_HELD, F_PROP } from "../shared/sim/entities.ts";
import { HAND_HEIGHT, HAND_REACH, LOOK_PAD, MOUTH_REACH, SIDE_PAD, SIDE_SWING, beside, besideWay, dragBody, dragRest, dragsBySize, handAt, heavyFrame, heldOf, heldRest, heldWorld, liftPoint, mouthAt, mouthIn, mouthToward, nearest, nearestDrag, pitchOf, rayHeavy, yawOf, type Towed } from "../shared/sim/heavy.ts";
import { ACT_NONE } from "../shared/sim/weapon.ts";
import { LooseBody } from "../shared/sim/loose.ts";
import { capsuleFree, groundUnder } from "../shared/world/collide.ts";
import type { Client, GameServer } from "./game.ts";
import { reachBarredTo } from "./place.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { saved } from "./saved.ts";
import type { ServerWorld } from "./world.ts";

/** What a dragger's speed is multiplied by: a survivor's, and a creature's by its size class (shared/sim/loot.ts BODY_SIZES). */
export const DRAG_SPEED = 0.35;
export const DRAG_SPEED_BY_SIZE: readonly number[] = [0, 0.5, 0.65, 0.8];
/** A dragger that moves farther than this in a tick was set elsewhere, and lets go. */
const TELEPORT = 4;
/** Metres a tick, past what the dragger moved, that the point taken closes on the hand or the mouth: a grab does not snap. */
const FOLLOW = 0.12;
/** Metres the tip may ride up onto what is built before the drag is let go. */
const RAISE = 1.2;
/** Metres along its length from the point taken over which it is not tested against the world: the dragger's own reach. */
const NEAR = 0.6;
/** The most seconds one falls before it is laid where it is. */
const MOST_SECONDS = 20;

/** The kinds of hold: dragged by a hand or a mouth, and lifted in a creature's jaws by one that wields it. */
export const HOW_DRAG = 0;
export const HOW_LIFT = 1;

/** Its pitch, and whether it lay at rest when saved: one saved in the air falls again as it loads. */
const POSE = part(() => ({ pitch: 0, resting: true }));

saved({
  name: "heavy pose",
  has: (rec) => rec.part(POSE) !== undefined,
  write(rec, w) {
    const p = rec.part(POSE)!;
    w.svarint(p.pitch);
    w.bool(p.resting);
  },
  read(rec, r) {
    const p = rec.own(POSE);
    p.pitch = r.svarint();
    p.resting = r.bool();
  },
});

export interface HeavyContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  /** Gives a prop's record its body (Death.place). */
  place(rec: EntityRecord): void;
  /** Recomputes a dragger's speed. */
  refresh(rec: EntityRecord): void;
  /** Whether the session has a creature in its arms (server/carry.ts). */
  arms(c: Client): boolean;
}

/** One taken: by a survivor's hand, or by the mouth of the creature a session rides. */
interface Hold {
  readonly how: number;
  /** The session that took it. A lift outlasts its rider, and is not its. */
  readonly c: Client;
  /** The dragger: its entity, generation and record, a survivor's or a creature's. */
  readonly body: number;
  readonly gen: number;
  readonly by: number;
  readonly mounted: boolean;
  /** What is held: its entity, generation, record and item. */
  readonly e: number;
  readonly egen: number;
  readonly pid: number;
  readonly item: number;
  /** The drag point taken, in its own frame. */
  readonly at: readonly [number, number, number];
  /** A mouth's drag: the side of its body the blade trails on, 1 its left and -1 its right. 0 for a hand's. */
  readonly side: number;
  /** A mouth's drag: the least angle out its blade might trail at a tick ago (besideWay), or -1 before its first. */
  least: number;
  /** The dragger where it stood a tick ago, and a mouth's turned jaws (Heavy.jawAt) where they were. */
  x: number;
  y: number;
  z: number;
  jx: number;
  jy: number;
  jz: number;
  /** The point taken and the tip's centre, in the world. */
  gx: number;
  gy: number;
  gz: number;
  tx: number;
  ty: number;
  tz: number;
}

interface Falling {
  readonly e: number;
  readonly gen: number;
  readonly pid: number;
  readonly item: number;
  readonly body: LooseBody;
}

export class Heavy {
  readonly ctx: HeavyContext;
  /**
   * Taken, lifted of those, laid down, let go because something was in the way, and falls come to rest. Then ticks of a
   * mouth's drag: on which the least angle the blade may trail at jumped by more than a tick swings it, and on which the
   * blade was further than that from where it may trail.
   */
  readonly stats = { taken: 0, lifted: 0, laid: 0, snagged: 0, rested: 0, sideFlips: 0, swingCapped: 0 };
  /** By the held thing's entity; a drag by the session that holds it, and a lift by its creature's record. */
  private readonly holds = new Map<number, Hold>();
  private readonly of = new Map<Client, Hold>();
  private readonly lifts = new Map<number, Hold>();
  /** Per creature kind, the held item in its model space in its held idle (heldIn). */
  private readonly rests = new Map<number, Float64Array | null>();
  /** By creature pid, the tick its wield's secondary is ready again, kept while its item is down: a drop does not end the wait. */
  private readonly waits = new Map<number, number>();
  private readonly posed = new AnimState();
  private readonly held = new Float64Array(12);
  /** By the dragger's record: what its speed is multiplied by. */
  private readonly slowed = new Map<number, number>();
  private readonly falling: Falling[] = [];
  private readonly walk: Hold[] = [];
  /** Per creature kind, its mouth in its model space at rest. */
  private readonly mouths = new Map<number, Float64Array>();
  /** Per creature kind, item and side, where its turned jaws hold what it drags (dragRest); and its body to keep clear of. */
  private readonly jaws = new Map<number, Float64Array>();
  private readonly bodies = new Map<number, Float64Array>();
  private readonly way = new Float64Array(2);
  private readonly jaw = new Float64Array(3);
  private readonly towed: Towed = { gx: 0, gy: 0, gz: 0, tx: 0, ty: 0, tz: 0 };
  private readonly frame = new Float64Array(9);
  private readonly at = new Float64Array(3);
  private readonly axis = new Float64Array(3);

  constructor(ctx: HeavyContext) {
    this.ctx = ctx;
  }

  /** Whether entity `e` is a heavy thing's body. */
  is(e: number): boolean {
    const ents = this.ctx.world.ents;
    return e >= 0 && e < ents.cap && (ents.flags[e]! & (F_ALIVE | F_PROP)) === (F_ALIVE | F_PROP) && this.ctx.world.reg.heavyItem[ents.kind[e]!] !== 0;
  }

  /** Whether the session drags one. */
  holding(c: Client): boolean {
    return this.of.has(c);
  }

  /** The heavy thing creature `e` holds in its jaws, or -1. */
  liftedBy(e: number): number {
    const ents = this.ctx.world.ents;
    const hold = e >= 0 && e < ents.cap ? this.lifts.get(ents.pid[e]!) : undefined;
    return hold && hold.body === e && ents.gen[e] === hold.gen ? hold.e : -1;
  }

  /** Whether creature `e` has a heavy thing in its mouth: lifted in its jaws, or dragged by them. */
  mouthFull(e: number): boolean {
    return this.liftedBy(e) >= 0 || this.slowed.has(this.ctx.world.ents.pid[e]!);
  }

  /** What the speed of record `rec` is multiplied by while it drags: 1 when it drags nothing. */
  speedOf(rec: EntityRecord): number {
    return this.slowed.get(rec.pid) ?? 1;
  }

  /** The movement flags record `rec` takes while it drags: no sprint. */
  flagsOf(rec: EntityRecord): number {
    return this.slowed.has(rec.pid) ? MF_NO_SPRINT : 0;
  }

  /** Whether record `rec` drags one: a survivor then has nothing else in its hands. */
  handFull(rec: EntityRecord): boolean {
    return this.slowed.has(rec.pid);
  }

  /** Where the use ray meets entity `e` along its length: its distance, Infinity for a miss, or -1 if `e` is no heavy thing. */
  meets(e: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
    if (!this.is(e)) return -1;
    const { world } = this.ctx;
    const ents = world.ents;
    const facet = world.reg.heavy[world.reg.heavyItem[ents.kind[e]!]!]!;
    return rayHeavy(facet, ents.x[e]!, ents.y[e]!, ents.z[e]!, (ents.yaw[e]! / 65536) * TAU, (ents.pitch[e]! / 65536) * TAU, ox, oy, oz, dx, dy, dz, LOOK_PAD);
  }

  /**
   * Lays one of heavy item `item` on the ground with its grip at (x, z), pointing along `yaw` (65536ths of a turn),
   * no lower than `floor`. It falls the last half metre and settles. Its entity, or -1 with no room.
   */
  spawn(item: number, x: number, z: number, floor: number, yaw: number): number {
    const { world, records } = this.ctx;
    const reg = world.reg;
    const facet = reg.heavy[item];
    if (!facet) return -1;
    // Over the highest ground along its length, and clear of anything built there.
    const { from, to, radius: r } = facet.capsule;
    const a = (yaw / 65536) * TAU, sx = detSin(a), sz = detCos(a);
    const steps = Math.ceil((to - from) / 0.3);
    let top = floor;
    for (let k = 0; k <= steps; k++) {
      const along = from + ((to - from) * k) / steps;
      top = Math.max(top, groundUnder(world.hf, x + sx * along, z + sz * along, r));
    }
    const y = top + r + 0.5;
    for (let k = 0; k <= steps; k++) {
      const along = from + ((to - from) * k) / steps;
      if (!capsuleFree(world, x + sx * along, y - r, z + sz * along, r, 2 * r)) return -1;
    }
    const rec = records.create(reg.heavyProp[item]!);
    rec.x = x;
    rec.y = y;
    rec.z = z;
    rec.yaw = yaw;
    const p = rec.own(POSE);
    p.pitch = 0;
    p.resting = false;
    records.dirty.add(rec.pid);
    this.ctx.place(rec);
    const e = records.entOf.get(rec.pid);
    if (e === undefined) {
      records.delete(rec.pid);
      return -1;
    }
    this.lie(e, rec);
    this.fall(e);
    return e;
  }

  /** After a load: each lies as it was saved, and one saved in the air falls. */
  restore(): void {
    const { world, records } = this.ctx;
    for (const rec of records.byPid.values()) {
      if (world.reg.heavyItem[rec.kind] === 0) continue;
      const e = records.entOf.get(rec.pid);
      if (e === undefined) continue;
      this.lie(e, rec);
      if (rec.part(POSE)?.resting === false) this.fall(e);
    }
  }

  /** The use key on foot on entity `e`. A RESULT code, or -1 if `e` is no heavy thing. */
  use(c: Client, e: number): number {
    return this.is(e) ? this.grab(c, e, true) : -1;
  }

  /**
   * The use key of a session that rides or drives a creature: its mount takes the heavy thing whose drag point is nearest
   * its mouth, within reach. A RESULT code; -1 where none is in reach, or the mount is too small, and the key gets it off.
   */
  useMounted(c: Client): number {
    const { world } = this.ctx;
    const ents = world.ents, reg = world.reg, dims = world.dims;
    const body = c.drive;
    if (body < 0 || c.ent < 0 || reg.defs[ents.kind[body]!]?.type !== "species" || !dragsBySize(reg, ents.kind[body]!)) return -1;
    const mouth = this.at;
    const reach = MOUTH_REACH * this.size(body);
    const cx = chunkCx(dims, ents.chunk[body]!), cz = chunkCz(dims, ents.chunk[body]!);
    let best = -1;
    let near = reach;
    for (let z = Math.max(0, cz - 1); z <= Math.min(dims.chunksZ - 1, cz + 1); z++) {
      for (let x = Math.max(0, cx - 1); x <= Math.min(dims.chunksX - 1, cx + 1); x++) {
        for (let i = ents.chunkHead[z * dims.chunksX + x]!; i >= 0; i = ents.next[i]!) {
          if (!this.is(i) || (ents.flags[i]! & F_HELD) !== 0) continue;
          this.frameOf(i);
          this.anchor(body, true, ents.x[i]!, ents.z[i]!, mouth);
          if (nearestDrag(reg.heavy[reg.heavyItem[ents.kind[i]!]!]!.mouth, this.frame, ents.x[i]!, ents.y[i]!, ents.z[i]!, mouth[0]!, mouth[1]!, mouth[2]!, true) >= 0 && nearest.far <= near) {
            near = nearest.far;
            best = i;
          }
        }
      }
    }
    return best >= 0 ? this.grab(c, best, true) : -1;
  }

  /** CMD_CARRY's own actions, CARRY_DRAG and CARRY_LET_GO: a RESULT code, or -1 for any other action. */
  command(c: Client, action: number, e: number): number {
    if (action === CARRY_DRAG) return this.is(e) ? this.grab(c, e, false) : RESULT_INVALID;
    if (action === CARRY_LET_GO) return this.letGo(c) ? RESULT_OK : RESULT_INVALID;
    return -1;
  }

  /**
   * Takes entity `e` to drag it: by the hand of the session's survivor, or by the mouth of the creature it rides. `seen`
   * is true when the use key's own ray found it, so nothing stands between. A RESULT code.
   */
  grab(c: Client, e: number, seen: boolean): number {
    const { world, records, game } = this.ctx;
    const ents = world.ents;
    const reg = world.reg;
    const me = records.byPid.get(c.pid);
    if (!me || me.dead || me.out || c.state !== SESSION_ALIVE || c.ent < 0) return RESULT_DENIED;
    if (this.of.has(c)) return RESULT_BUSY;
    if (!this.is(e)) return RESULT_INVALID;
    if ((ents.flags[e]! & F_HELD) !== 0 || this.holds.has(e)) return RESULT_BUSY;
    const item = reg.heavyItem[ents.kind[e]!]!;
    const facet = reg.heavy[item]!;
    const mounted = c.drive >= 0;
    const body = mounted ? c.drive : c.ent;
    const by = records.byPid.get(ents.pid[body]!);
    if (!by || by.dead || by.out || (ents.flags[body]! & F_ALIVE) === 0 || ents.mode[body] !== MODE_WALK) return RESULT_DENIED;
    if (mounted) {
      if (reg.defs[ents.kind[body]!]?.type !== "species" || reg.vehicle[ents.kind[body]!]) return RESULT_DENIED;
      if (!dragsBySize(reg, ents.kind[body]!)) {
        game.sendText(c, TEXT_NOTICE, `The ${reg.ids[ents.kind[body]!]!.split(":")[1]} is too small to drag the ${this.label(item)}.`);
        return RESULT_DENIED;
      }
    } else if (ents.seat[body] !== 0 || ents.stance[body] === STANCE_PRONE || this.ctx.arms(c)) return RESULT_DENIED;
    // The drag point nearest the hand or the mouth, within its reach. A hand takes only its own points. A mount that
    // wields it takes its grip when the grip is in reach and not much farther than the nearest point (nearestDrag).
    const hand = this.at;
    const points = mounted ? facet.mouth : facet.hand, reach = mounted ? MOUTH_REACH * this.size(body) : HAND_REACH;
    const grip = mounted && reg.wield[ents.kind[body]!]?.item === item ? liftPoint(facet) : -1;
    this.anchor(body, mounted, ents.x[e]!, ents.z[e]!, hand);
    this.frameOf(e);
    const best = nearestDrag(points, this.frame, ents.x[e]!, ents.y[e]!, ents.z[e]!, hand[0]!, hand[1]!, hand[2]!, mounted, grip, reach);
    if (best < 0 || nearest.far > reach) return RESULT_FAR;
    // A mount that wields it lifts it in its jaws by the grip, and drags it by any other point. One that lifts drags nothing.
    if (mounted && this.lifts.has(by.pid)) return RESULT_BUSY;
    if (best === grip) return this.lift(c, e, body, by, item);
    const point = points[best]!;
    const g = this.point(e, point);
    const gx = g[0]!, gy = g[1]!, gz = g[2]!;
    // A hand does not reach through a wall to it, nor round one to a point the eye never found.
    if (!mounted && reachBarredTo(world, body, ents.x[body]!, ents.y[body]! + HAND_HEIGHT, ents.z[body]!, gx, gy, gz)) return RESULT_DENIED;
    if (!seen && !mounted && !this.clearBetween(ents.x[body]!, ents.y[body]! + HAND_HEIGHT, ents.z[body]!, gx, gy, gz)) return RESULT_DENIED;
    const f = this.frame;
    const tx = ents.x[e]! + f[6]! * facet.capsule.to, tz = ents.z[e]! + f[8]! * facet.capsule.to;
    const side = mounted ? this.sideOf(body, tx, tz) : 0, jaw = this.jaw;
    if (mounted) this.jawAt(body, item, side, jaw);
    const hold: Hold = {
      how: HOW_DRAG,
      c,
      body,
      gen: ents.gen[body]!,
      by: by.pid,
      mounted,
      e,
      egen: ents.gen[e]!,
      pid: ents.pid[e]!,
      item,
      at: point,
      side,
      least: -1,
      x: ents.x[body]!,
      y: ents.y[body]!,
      z: ents.z[body]!,
      jx: jaw[0]!,
      jy: jaw[1]!,
      jz: jaw[2]!,
      gx,
      gy,
      gz,
      tx,
      ty: ents.y[e]! + f[7]! * facet.capsule.to,
      tz,
    };
    this.holds.set(e, hold);
    this.of.set(c, hold);
    ents.flags[e] = ents.flags[e]! | F_HELD;
    ents.setSeat(e, body);
    ents.cue[e] = ents.cue[e]! | CUE_HELD;
    world.history.cued(e);
    this.slowed.set(by.pid, mounted ? (DRAG_SPEED_BY_SIZE[reg.bodySize[ents.kind[body]!]!] ?? 1) : DRAG_SPEED);
    this.ctx.refresh(by);
    if (by !== me) this.ctx.refresh(me);
    this.stats.taken++;
    return RESULT_OK;
  }

  /** Lets go of what the session drags, or what the creature it rides holds in its jaws, where it is. False if neither holds one. */
  letGo(c: Client): boolean {
    const hold = this.of.get(c) ?? (c.drive >= 0 && this.liftedBy(c.drive) >= 0 ? this.lifts.get(this.ctx.world.ents.pid[c.drive]!) : undefined);
    if (!hold) return false;
    this.end(hold, true);
    return true;
  }

  /**
   * Lets go of what record `pid` drags or holds, as dragger or mount, and of the heavy thing `pid` if it is held: for a body
   * about to leave the world. A lift is not its rider's to lose.
   */
  release(pid: number): void {
    for (const hold of [...this.holds.values()]) if (hold.by === pid || (hold.how === HOW_DRAG && hold.c.pid === pid) || hold.pid === pid) this.end(hold, true);
  }

  /** Lets go of everything held, for a server that stops. */
  releaseAll(): void {
    for (const hold of [...this.holds.values()]) this.end(hold, true);
  }

  /** Each tick, after riders move with their mounts: every hold follows its dragger. */
  step(tick: number): void {
    if (this.holds.size === 0) return;
    const holds = this.walk;
    holds.length = 0;
    for (const hold of this.holds.values()) holds.push(hold);
    for (const hold of holds) {
      if (!this.whole(hold)) this.end(hold, false);
      else if (hold.how === HOW_LIFT) {
        if (this.keeps(hold)) this.carry(hold, tick, false);
        else this.end(hold, true);
      } else if (!this.fit(hold)) this.end(hold, true);
      else if (hold.how === HOW_DRAG && !this.tow(hold, tick)) {
        this.stats.snagged++;
        this.end(hold, true);
      }
    }
    holds.length = 0;
  }

  /** In the physics lane: each let go falls until it rests. */
  settle(): void {
    if (this.falling.length === 0) return;
    const { world, records } = this.ctx;
    const ents = world.ents;
    let kept = 0;
    for (const f of this.falling) {
      // Taken up again, or gone.
      if ((ents.flags[f.e]! & (F_ALIVE | F_HELD)) !== F_ALIVE || ents.gen[f.e] !== f.gen || records.entOf.get(f.pid) !== f.e) continue;
      const moving = f.body.step(world);
      this.show(f);
      if (!moving || f.body.age > MOST_SECONDS) {
        this.rest(f);
        continue;
      }
      this.falling[kept++] = f;
    }
    this.falling.length = kept;
  }

  /** In the air now. */
  get fallingCount(): number {
    return this.falling.length;
  }

  // A lift's own steps.

  /** Creature `body`, record `by`, ridden by session `c`, takes heavy thing `e` of item `item` in its jaws. A RESULT code. */
  private lift(c: Client, e: number, body: number, by: EntityRecord, item: number): number {
    const { world } = this.ctx;
    const ents = world.ents;
    if (this.lifts.has(by.pid)) return RESULT_BUSY;
    if (!this.restOf(ents.kind[body]!)) return RESULT_DENIED;
    const hold: Hold = {
      how: HOW_LIFT, c, body, gen: ents.gen[body]!, by: by.pid, mounted: true,
      e, egen: ents.gen[e]!, pid: ents.pid[e]!, item, at: [0, 0, 0], side: 0, least: -1,
      x: ents.x[body]!, y: ents.y[body]!, z: ents.z[body]!, jx: 0, jy: 0, jz: 0, gx: 0, gy: 0, gz: 0, tx: 0, ty: 0, tz: 0,
    };
    this.holds.set(e, hold);
    this.lifts.set(by.pid, hold);
    ents.flags[e] = ents.flags[e]! | F_HELD;
    ents.setSeat(e, body);
    ents.cue[e] = ents.cue[e]! | CUE_HELD;
    world.history.cued(e);
    // A bite under way stops: its attacks are the wield's from here, with what is left of a wait it had when it last let go.
    this.still(body);
    const wait = (this.waits.get(by.pid) ?? 0) - world.tick;
    this.waits.delete(by.pid);
    if (wait > 0) ents.creatureCooldown[body] = wait;
    ents.hold[body] = HOLD_WIELD;
    // A wielder with moves takes it blade out the side it lies on.
    const to = world.reg.heavy[item]!.capsule.to, yaw = (ents.yaw[e]! / 65536) * TAU;
    if (world.reg.wield[ents.kind[body]!]?.actions.wield && this.sideOf(body, ents.x[e]! + detSin(yaw) * to, ents.z[e]! + detCos(yaw) * to) < 0) ents.creatureSide[body] = 1;
    ents.pose(body, world.tick);
    this.carry(hold, world.tick, false);
    this.stats.taken++;
    this.stats.lifted++;
    return RESULT_OK;
  }

  /** Whether the creature that lifted it still holds it: alive, awake, the same body, and still wielding. */
  private keeps(hold: Hold): boolean {
    const { world, records } = this.ctx;
    const ents = world.ents;
    const by = records.byPid.get(hold.by), body = hold.body;
    if (!by || by.dead || by.out) return false;
    return (ents.flags[body]! & F_ALIVE) !== 0 && ents.gen[body] === hold.gen && ents.pid[body] === hold.by && ents.hold[body] === HOLD_WIELD;
  }

  /**
   * Sets what is lifted where its creature holds it: by its held idle, which is near enough for whom it is sent to and
   * where it is saved, or with `posed` where its pose has it this tick, as it is let fall.
   */
  private carry(hold: Hold, tick: number, posed: boolean): void {
    const { world } = this.ctx;
    const ents = world.ents;
    const body = hold.body, kind = ents.kind[body]!, m = this.held;
    const yaw = (ents.yaw[body]! / 65536) * TAU, size = this.size(body);
    if (posed && this.posedGrip(body, m)) heldWorld(m, size, ents.x[body]!, ents.y[body]!, ents.z[body]!, yaw, m);
    else {
      const rest = this.restOf(kind);
      if (!rest) return;
      heldWorld(rest, size, ents.x[body]!, ents.y[body]!, ents.z[body]!, yaw, m);
    }
    ents.yaw[hold.e] = yawOf(m[9]!, m[11]!);
    ents.pitch[hold.e] = pitchOf(m[10]!);
    ents.setPosition(hold.e, m[0]!, m[1]!, m[2]!);
    ents.pose(hold.e, tick);
    const rec = this.ctx.records.byPid.get(hold.pid);
    if (rec) this.keep(hold.e, rec, false);
  }

  /** The held item in creature `body`'s model space as its pose has it this tick, into `out`. False without its rig. */
  private posedGrip(body: number, out: Float64Array): boolean {
    const { world } = this.ctx;
    const ents = world.ents, kind = ents.kind[body]!;
    const anim = world.anims[kind], wield = world.reg.wield[kind];
    const h = anim && wield ? heldOf(anim, wield.def) : null;
    if (!anim || !h) return false;
    const st = this.posed;
    st.unpack(ents.anim[body]!, ents.cue[body]!);
    st.seed = bodySeed(body);
    poseCreatureOn(anim, st, world.tick, world, ents.x[body]!, ents.y[body]!, ents.z[body]!, (ents.yaw[body]! / 65536) * TAU, this.size(body));
    // Out the side its blade is on, or in the air where a re-grip or a toss has it.
    wieldNow(anim, st, world.tick, anim.rig.solved, h, out);
    return true;
  }

  /**
   * A lift ends: what was lifted is set where the creature's pose holds it, to fall from there, and the creature's
   * attacks are its own again, any sword blow under way stopped.
   */
  private unlift(hold: Hold, fall: boolean): void {
    const ents = this.ctx.world.ents, body = hold.body;
    if (this.lifts.get(hold.by) === hold) this.lifts.delete(hold.by);
    if ((ents.flags[body]! & F_ALIVE) === 0 || ents.gen[body] !== hold.gen || ents.pid[body] !== hold.by) return;
    if (fall && this.whole(hold)) this.carry(hold, this.ctx.world.tick, true);
    if (ents.hold[body] !== HOLD_WIELD) return;
    ents.hold[body] = 0;
    const tick = this.ctx.world.tick;
    for (const [pid, until] of this.waits) if (until <= tick) this.waits.delete(pid);
    if (ents.creatureCooldown[body]! > 0) this.waits.set(hold.by, tick + ents.creatureCooldown[body]!);
    this.still(body);
    ents.pose(body, tick);
  }

  /**
   * Stops creature `body`'s act and clears its side, power and waits. They are the blade's while it wields and its own
   * otherwise, and nothing counts a wait down in a creature with no attacks of its own.
   */
  private still(body: number): void {
    const ents = this.ctx.world.ents;
    ents.act[body] = ACT_NONE;
    ents.actTicks[body] = 0;
    ents.creatureSide[body] = 0;
    ents.creaturePower[body] = 0;
    ents.creatureCooldown[body] = 0;
    ents.creaturePrimaryCooldown[body] = 0;
  }

  /** Per creature kind, the held item in its model space in its held idle; null where it wields nothing or has no rig. */
  private restOf(kind: number): Float64Array | null {
    let m = this.rests.get(kind);
    if (m === undefined) {
      const { world } = this.ctx;
      const anim = world.anims[kind], wield = world.reg.wield[kind];
      const h = anim && wield ? heldOf(anim, wield.def) : null;
      m = anim && h ? heldRest(anim, h, new Float64Array(12)) : null;
      this.rests.set(kind, m);
    }
    return m;
  }

  // The hold's own steps.

  /** The held thing is still the one taken, and there. */
  private whole(hold: Hold): boolean {
    const ents = this.ctx.world.ents;
    return (ents.flags[hold.e]! & F_ALIVE) !== 0 && ents.gen[hold.e] === hold.egen && ents.pid[hold.e] === hold.pid && this.ctx.records.entOf.get(hold.pid) === hold.e;
  }

  /** Whether the dragger may go on: connected, alive and awake, on its feet, mounted as it was, and where it was a tick ago. */
  private fit(hold: Hold): boolean {
    const { world, records } = this.ctx;
    const ents = world.ents;
    const c = hold.c;
    const me = records.byPid.get(c.pid);
    const by = records.byPid.get(hold.by);
    if (!me || !by || me.dead || me.out || by.dead || by.out || !c.active || c.closed || c.state !== SESSION_ALIVE) return false;
    const body = hold.body;
    if ((ents.flags[body]! & F_ALIVE) === 0 || ents.gen[body] !== hold.gen || ents.pid[body] !== hold.by || ents.mode[body] !== MODE_WALK) return false;
    if (hold.mounted ? c.drive !== body : c.ent !== body || c.drive >= 0 || ents.seat[body] !== 0 || ents.stance[body] === STANCE_PRONE || this.ctx.arms(c)) return false;
    return Math.hypot(ents.x[body]! - hold.x, ents.y[body]! - hold.y, ents.z[body]! - hold.z) <= TELEPORT;
  }

  /**
   * Drags it a tick as a tow bar. The point taken moves toward the hand or the mouth; the tip is pulled after it along
   * its length and set on the ground where it comes, raised onto anything built it meets. False where its length would
   * pass through something.
   */
  private tow(hold: Hold, tick: number): boolean {
    const { world } = this.ctx;
    const ents = world.ents;
    const facet = world.reg.heavy[hold.item]!;
    const r = facet.capsule.radius;
    const body = hold.body;
    // As far as the dragger went this tick, and a little more to close what lay between at the grab. A mouth's dragger is
    // measured at its jaws, which swing wide of its feet as it turns.
    const h = this.at;
    let most: number;
    if (hold.side !== 0) {
      this.jawAt(body, hold.item, hold.side, h);
      most = FOLLOW + Math.hypot(h[0]! - hold.jx, h[1]! - hold.jy, h[2]! - hold.jz);
      hold.jx = h[0]!;
      hold.jy = h[1]!;
      hold.jz = h[2]!;
    } else {
      most = FOLLOW + Math.hypot(ents.x[body]! - hold.x, ents.y[body]! - hold.y, ents.z[body]! - hold.z);
      this.anchor(body, false, hold.tx, hold.tz, h);
    }
    hold.x = ents.x[body]!;
    hold.y = ents.y[body]!;
    hold.z = ents.z[body]!;
    let mx = h[0]! - hold.gx, my = h[1]! - hold.gy, mz = h[2]! - hold.gz;
    const move = Math.hypot(mx, my, mz);
    if (move > most) {
      mx *= most / move;
      my *= most / move;
      mz *= most / move;
    }
    const gx = hold.gx + mx, gy = hold.gy + my, gz = hold.gz + mz;
    // The tip's way from the point taken, across the ground, is the way it trailed.
    let dx = hold.tx - gx, dz = hold.tz - gz;
    const flat = Math.hypot(dx, dz);
    if (flat < 1e-6) return false;
    dx /= flat;
    dz /= flat;
    // A mouth's blade is kept beside its dragger's body, on its side.
    if (hold.side !== 0) {
      const kind = ents.kind[body]!, way = this.way;
      const towed = this.towed;
      towed.gx = gx;
      towed.gy = gy;
      towed.gz = gz;
      towed.tx = hold.tx;
      towed.ty = hold.ty;
      towed.tz = hold.tz;
      besideWay(dx, dz, towed, flat, ents.x[body]!, ents.y[body]!, ents.z[body]!, (ents.yaw[body]! / 65536) * TAU, hold.side, this.bodyOf(kind), this.size(body), r + SIDE_PAD * world.reg.bodyRadius[kind]! * this.size(body), Math.min(move, most), way);
      dx = way[0]!;
      dz = way[1]!;
      if (hold.least >= 0 && Math.abs(beside.least - hold.least) > SIDE_SWING) this.stats.sideFlips++;
      if (beside.capped) this.stats.swingCapped++;
      hold.least = beside.least;
    }
    const length = facet.capsule.to - hold.at[2];
    // Twice: where the tip lands sets its height, and its height how far out it lands.
    let ty = hold.ty, tx = 0, tz = 0;
    for (let k = 0; k < 2; k++) {
      const rise = ty - gy;
      if (Math.abs(rise) >= length) return false;
      const out = Math.sqrt(length * length - rise * rise);
      tx = gx + dx * out;
      tz = gz + dz * out;
      ty = groundUnder(world.hf, tx, tz, r) + r;
    }
    // Where the ground rises between, as over a crest, the tip is held up until its length clears it.
    const steps = this.samples(length);
    let lift = 0;
    for (let k = 0; k <= steps; k++) {
      const t = (NEAR + ((length - NEAR) * k) / steps) / length;
      const need = groundUnder(world.hf, gx + (tx - gx) * t, gz + (tz - gz) * t, r) + r - (gy + (ty - gy) * t);
      if (need > lift * t) lift = need / t;
    }
    // Then onto what is built, a little at a time; RAISE over that it is caught on it.
    const ground = ty + lift;
    let free = false;
    for (lift = 0; lift <= RAISE + 1e-9 && !free; lift += r) {
      ty = ground + lift;
      const rise = ty - gy;
      if (Math.abs(rise) >= length) break;
      const out = Math.sqrt(length * length - rise * rise);
      tx = gx + dx * out;
      tz = gz + dz * out;
      free = this.clear(gx, gy, gz, tx, ty, tz, r, length);
    }
    if (!free) return false;
    hold.gx = gx;
    hold.gy = gy;
    hold.gz = gz;
    hold.tx = tx;
    hold.ty = ty;
    hold.tz = tz;
    const ax = (tx - gx) / length, ay = (ty - gy) / length, az = (tz - gz) / length;
    ents.yaw[hold.e] = yawOf(ax, az);
    ents.pitch[hold.e] = pitchOf(ay);
    // The grip's centre is the point taken less its offset in the frame the yaw and pitch now give.
    this.frameOf(hold.e);
    const f = this.frame, p = hold.at;
    ents.setPosition(hold.e, gx - f[0]! * p[0] - f[3]! * p[1] - f[6]! * p[2], gy - f[1]! * p[0] - f[4]! * p[1] - f[7]! * p[2], gz - f[2]! * p[0] - f[5]! * p[1] - f[8]! * p[2]);
    ents.pose(hold.e, tick);
    // A prop's record is not kept up by the store: a save while it is dragged has it fall again where it was.
    const rec = this.ctx.records.byPid.get(hold.pid);
    if (rec) this.keep(hold.e, rec, false);
    return true;
  }

  /** Whether its length from NEAR past the point taken to the tip, `length` on, passes through no ground and nothing built. */
  private clear(gx: number, gy: number, gz: number, tx: number, ty: number, tz: number, r: number, length: number): boolean {
    const world = this.ctx.world;
    const steps = this.samples(length);
    for (let k = 0; k <= steps; k++) {
      const t = (NEAR + ((length - NEAR) * k) / steps) / length;
      if (!capsuleFree(world, gx + (tx - gx) * t, gy + (ty - gy) * t - r, gz + (tz - gz) * t, r, 2 * r)) return false;
    }
    return true;
  }

  /** How many spans its length past NEAR is tested in: none longer than 0.3 m. */
  private samples(length: number): number {
    return Math.max(1, Math.ceil((length - NEAR) / 0.3));
  }

  /** Ends a hold. With `fall`, what was held falls from where it is. */
  private end(hold: Hold, fall: boolean): void {
    const { world, records } = this.ctx;
    const ents = world.ents;
    this.holds.delete(hold.e);
    if (this.of.get(hold.c) === hold) this.of.delete(hold.c);
    this.slowed.delete(hold.by);
    if (hold.how === HOW_LIFT) this.unlift(hold, fall);
    if (this.whole(hold)) {
      const e = hold.e;
      ents.flags[e] = ents.flags[e]! & ~F_HELD;
      ents.setSeat(e, -1);
      ents.cue[e] = ents.cue[e]! & ~CUE_HELD;
      world.history.cued(e);
      const rec = records.byPid.get(hold.pid);
      if (rec) this.keep(e, rec, false);
      if (fall) this.fall(e);
      this.stats.laid++;
    }
    const by = records.byPid.get(hold.by);
    if (by && records.entOf.has(by.pid)) this.ctx.refresh(by);
  }

  /**
   * Where the hand or the mouth of dragger `body` takes a thing at (towardX, towardZ), into `out`. A hand is at its side
   * toward it. The mouth of a creature whose wield has moves is on the side of its body nearer it (mouthToward).
   */
  private anchor(body: number, mounted: boolean, towardX: number, towardZ: number, out: Float64Array): void {
    const { world } = this.ctx;
    const ents = world.ents, kind = ents.kind[body]!;
    if (mounted) mouthToward(this.mouthOf(kind), world.reg.wield[kind]?.actions.wield !== undefined, this.size(body), ents.x[body]!, ents.y[body]!, ents.z[body]!, ents.yaw[body]!, towardX, towardZ, out);
    else handAt(ents.x[body]!, ents.y[body]!, ents.z[body]!, world.reg.bodyRadius[ents.kind[body]!]!, ents.yaw[body]!, towardX, towardZ, out);
  }

  /** The side of creature `body` a point at (x, z) is on: 1 its left, -1 its right. */
  private sideOf(body: number, x: number, z: number): number {
    const ents = this.ctx.world.ents;
    const a = (ents.yaw[body]! / 65536) * TAU;
    return (x - ents.x[body]!) * detCos(a) - (z - ents.z[body]!) * detSin(a) >= 0 ? 1 : -1;
  }

  /** Where creature `body`'s turned jaws hold heavy item `item` it drags on `side`, in the world, into `out`. */
  private jawAt(body: number, item: number, side: number, out: Float64Array): void {
    const { world } = this.ctx;
    const ents = world.ents, kind = ents.kind[body]!;
    const key = (kind * 65536 + item) * 2 + (side > 0 ? 1 : 0);
    let m = this.jaws.get(key);
    if (!m) {
      m = new Float64Array(3);
      dragRest(world.anims[kind], world.reg, kind, item, side, m);
      this.jaws.set(key, m);
    }
    mouthIn(m, this.size(body), ents.x[body]!, ents.y[body]!, ents.z[body]!, ents.yaw[body]!, out);
  }

  /** Per creature kind, its body as a dragged blade keeps clear of it (dragBody). */
  private bodyOf(kind: number): Float64Array {
    let b = this.bodies.get(kind);
    if (!b) this.bodies.set(kind, (b = dragBody(this.ctx.world.anims[kind])));
    return b;
  }

  /** A creature's size against a grown one of its kind. */
  private size(e: number): number {
    const { world } = this.ctx;
    const ents = world.ents;
    return ents.grown[e] !== 0 ? youngScale(world.reg.birthScale[ents.kind[e]!]!, ents.span[e]!, ents.grown[e]!, world.tick) : 1;
  }

  private mouthOf(kind: number): Float64Array {
    let m = this.mouths.get(kind);
    if (!m) {
      m = new Float64Array(3);
      mouthAt(this.ctx.world.anims[kind], this.ctx.world.reg, kind, m);
      this.mouths.set(kind, m);
    }
    return m;
  }

  /** Fills `frame` from entity `e`'s yaw and pitch. */
  private frameOf(e: number): void {
    const ents = this.ctx.world.ents;
    heavyFrame((ents.yaw[e]! / 65536) * TAU, (ents.pitch[e]! / 65536) * TAU, this.frame);
  }

  /** Point `p` of its own frame in the world, for entity `e` whose frame `frame` holds: into `axis`, which it returns. */
  private point(e: number, p: readonly [number, number, number]): Float64Array {
    const ents = this.ctx.world.ents;
    const f = this.frame, out = this.axis;
    out[0] = ents.x[e]! + f[0]! * p[0] + f[3]! * p[1] + f[6]! * p[2];
    out[1] = ents.y[e]! + f[1]! * p[0] + f[4]! * p[1] + f[7]! * p[2];
    out[2] = ents.z[e]! + f[2]! * p[0] + f[5]! * p[1] + f[8]! * p[2];
    return out;
  }

  private clearBetween(ox: number, oy: number, oz: number, tx: number, ty: number, tz: number): boolean {
    const world = this.ctx.world;
    const steps = Math.max(1, Math.ceil(Math.hypot(tx - ox, ty - oy, tz - oz) / 0.25));
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      if (!capsuleFree(world, ox + (tx - ox) * t, oy + (ty - oy) * t - 0.05, oz + (tz - oz) * t, 0.05, 0.1)) return false;
    }
    return true;
  }

  private label(item: number): string {
    const d = this.ctx.world.reg.defs[item];
    return d?.type === "item" ? (d.label ?? d.id) : "";
  }

  // Lying and falling.

  /** Entity `e` takes the pose its record keeps. */
  private lie(e: number, rec: EntityRecord): void {
    const ents = this.ctx.world.ents;
    ents.setPosition(e, rec.x, rec.y, rec.z);
    ents.yaw[e] = rec.yaw & 0xffff;
    ents.pitch[e] = rec.part(POSE)?.pitch ?? 0;
    ents.hold[e] = 0;
    ents.pose(e, this.ctx.world.tick);
  }

  /** Its record keeps entity `e`'s pose, at rest or not. */
  private keep(e: number, rec: EntityRecord, resting: boolean): void {
    const ents = this.ctx.world.ents;
    rec.x = ents.x[e]!;
    rec.y = ents.y[e]!;
    rec.z = ents.z[e]!;
    rec.yaw = ents.yaw[e]!;
    const p = rec.own(POSE);
    p.pitch = ents.pitch[e]!;
    p.resting = resting;
    this.ctx.records.dirty.add(rec.pid);
  }

  /** Entity `e` falls from its pose as a loose body. */
  private fall(e: number): void {
    const ents = this.ctx.world.ents;
    const item = this.ctx.world.reg.heavyItem[ents.kind[e]!]!;
    const facet = this.ctx.world.reg.heavy[item]!;
    const c = facet.capsule;
    const body = new LooseBody({ half: (c.to - c.from) / 2, radius: c.radius, mass: facet.mass });
    this.frameOf(e);
    const f = this.frame, mid = (c.from + c.to) / 2;
    body.throw(ents.x[e]! + f[6]! * mid, ents.y[e]! + f[7]! * mid, ents.z[e]! + f[8]! * mid, f[6]!, f[7]!, f[8]!, 0, 0, 0, 0, 0);
    // One taken and let go before its last fall was stepped falls anew from here.
    const fresh: Falling = { e, gen: ents.gen[e]!, pid: ents.pid[e]!, item, body };
    const was = this.falling.findIndex((g) => g.e === e);
    if (was >= 0) this.falling[was] = fresh;
    else this.falling.push(fresh);
  }

  /** Entity `f.e` where its body is: its grip's centre, and the way its length points. */
  private show(f: Falling): void {
    const ents = this.ctx.world.ents;
    const c = this.ctx.world.reg.heavy[f.item]!.capsule;
    const a = this.axis, b = f.body;
    b.axis(a);
    const mid = (c.from + c.to) / 2;
    // One pointing straight up or down keeps the yaw it had.
    if (a[0]! * a[0]! + a[2]! * a[2]! > 1e-6) ents.yaw[f.e] = yawOf(a[0]!, a[2]!);
    ents.pitch[f.e] = pitchOf(a[1]!);
    ents.setPosition(f.e, b.x - a[0]! * mid, b.y - a[1]! * mid, b.z - a[2]! * mid);
    ents.pose(f.e, this.ctx.world.tick);
  }

  /** At rest: its record keeps where it lies. */
  private rest(f: Falling): void {
    const rec = this.ctx.records.byPid.get(f.pid);
    if (rec) this.keep(f.e, rec, true);
    this.stats.rested++;
  }
}
