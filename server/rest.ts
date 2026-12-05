// A survivor walks or climbs to the bedding before sitting or lying down in place, or to a desk's chair to sit at it.
import { Pose, sampleClip, type Clip } from "../shared/anim/clip.ts";
import { SEATED_HIPS } from "../shared/anim/desk.ts";
import { CHAINS, EMOTE_NUMBER } from "../shared/anim/emotes.ts";
import { B_FOOT_L, B_FOOT_R, B_HEAD, B_HIPS, B_TOE_L, B_TOE_R, HUMAN, HUMAN_BONES } from "../shared/anim/human.ts";
import { EMOTE_START_SHIFT, WALK_STRIDE } from "../shared/anim/pose.ts";
import { Solved, solve } from "../shared/anim/skeleton.ts";
import type { StructureDef } from "../shared/content/defs.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { TAU } from "../shared/math/scalar.ts";
import {
  CMD_CHAT, CMD_CRAFT, CMD_CRAFT_AT, CMD_CRAFT_BLUEPRINT, CMD_DROP, CMD_EYE, CMD_FAR, CMD_ION, CMD_LEARN, CMD_MAP_ZOOM, CMD_MARK, CMD_MOVE,
  CMD_NAME, CMD_PIN, CMD_REMAKE, CMD_SEARCH, CMD_SELECT, CMD_SPEND, CMD_STRUCT, CMD_TAKE, CMD_TEXT,
  RESULT_BUSY, RESULT_DENIED, RESULT_INVALID, RESULT_OBSTRUCTED, RESULT_OK,
} from "../shared/net/protocol.ts";
import { BTN_JUMP, BTN_MELEE, BTN_PRIMARY, MF_DOWN, MF_OUT, STANCE_STAND } from "../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED } from "../shared/sim/entities.ts";
import { groundUnder, stepOnto } from "../shared/world/collide.ts";
import type { Emotes } from "./emote.ts";
import type { Client } from "./game.ts";
import type { EntityRecord, Records } from "./records.ts";
import { Seating, type Point } from "./seating.ts";
import type { ServerWorld } from "./world.ts";

const WALK = EMOTE_NUMBER.get("bed_walk")!, UP = EMOTE_NUMBER.get("bed_climb")!, DOWN = EMOTE_NUMBER.get("bed_descend")!;
/** At a desk: what the hands do, and how long one keeps on before the next or before resting again. */
const DESK_HOLDS = { idle: "desk_idle", type: "desk_type", mouse: "desk_mouse" } as const;
export type DeskWork = "type" | "mouse";
const DESK_DWELL = TICK_RATE, DESK_REST = 2 * TICK_RATE;
const TYPED = new Set([CMD_CRAFT, CMD_CRAFT_AT, CMD_CRAFT_BLUEPRINT, CMD_TEXT, CMD_CHAT, CMD_NAME, CMD_SEARCH, CMD_LEARN, CMD_REMAKE]);
const POINTED = new Set([CMD_MOVE, CMD_TAKE, CMD_DROP, CMD_SELECT, CMD_SPEND, CMD_PIN, CMD_MAP_ZOOM, CMD_MARK, CMD_EYE, CMD_ION, CMD_FAR, CMD_STRUCT]);

/** What the hands of one at a desk do for command `op`: crafting and words are typed, the rest is the mouse's. */
export function deskWork(op: number): DeskWork | null {
  return TYPED.has(op) ? "type" : POINTED.has(op) ? "mouse" : null;
}
/** How far out from the chair a place to stand up is looked for, and in what steps. */
const STAND_REACH = 1.2, STAND_STEP = .1;
const distance = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
const facing = (dx: number, dz: number): number => Math.round(Math.atan2(dx, dz) * 65536 / TAU) & 65535;

interface Step {
  to: Point;
  motion: number;
  overBed: boolean;
}
/** A desk's chair: where one sitting's feet are, where they stood before sitting, and where they stand up to. */
interface Chair {
  seat: Point;
  front: Point;
  stand: Point;
  /** The hold playing, since when, and what the commands last asked for, when. */
  held: number;
  heldAt: number;
  want: DeskWork | null;
  wantAt: number;
}
interface Occupant {
  client: Client;
  bed: EntityRecord;
  ref: number;
  kind: number;
  gen: number;
  family: "edge" | "rest" | "desk";
  chair?: Chair;
  yaw: number;
  ladderYaw: number;
  route: Step[];
  back: Step[];
  leaving: boolean;
  atBed: boolean;
  ladderFoot?: Point;
  rung: number;
  motion: number;
  motionAt: number;
  reverseAt?: number;
  last: Point;
}

type Allowed = (rec: EntityRecord, ref: number, bed: EntityRecord) => boolean;

export class BedRest {
  private readonly sleepers = new Map<number, Occupant>();
  private readonly beds = new Set<number>();
  private readonly pose = new Pose(HUMAN_BONES);
  private readonly solved = new Solved(HUMAN_BONES);
  private readonly seating: Seating;

  private readonly world: ServerWorld;
  private readonly emotes: Emotes;
  private readonly records: Records;
  private readonly allowed: Allowed;
  private readonly rungs = new Map<Clip, Float64Array>();
  private readonly slides = new Map<Clip, Float64Array>();

  constructor(world: ServerWorld, emotes: Emotes, records: Records, allowed: Allowed) {
    this.world = world;
    this.emotes = emotes;
    this.records = records;
    this.allowed = allowed;
    this.seating = new Seating(world, records);
  }

  /** Lies down on a bed ("rest"), sits on its edge ("edge"), or sits at a desk's chair ("desk"), `bed` the record of its box. */
  enter(c: Client, ref: number, bed: EntityRecord, family: "rest" | "edge" | "desk"): number {
    const { world } = this, ents = world.ents, e = c.ent;
    if (this.beds.has(ref) || this.sleepers.has(e)) return RESULT_BUSY;
    if (family === "desk") return this.sitAt(c, ref, bed);
    const t = world.structs.chunks[ref >>> 16]!, i = ref & 65535, kind = t.kind[i]!;
    const def = world.reg.defs[kind] as StructureDef, rest = def.rest, ladder = def.restLadder;
    const sit = family === "edge", hold = world.anim.emotes[CHAINS[family].holds[0]!];
    if (!rest || !hold || !world.anim.emotes[CHAINS[family].enter] || !world.anim.emotes[CHAINS[family].exit] ||
        (sit && !def.sitEdge) || (ladder && (!world.anim.emotes[UP] || !world.anim.emotes[DOWN]))) return RESULT_INVALID;
    if (ents.stance[e] !== STANCE_STAND || (ents.mflags[e]! & (MF_DOWN | MF_OUT)) || c.drive >= 0) return RESULT_DENIED;
    sampleClip(hold, 0, this.pose);
    solve(HUMAN, this.pose, this.solved);
    const p = this.solved.pos;
    const fx = (p[B_FOOT_L * 3]! + p[B_FOOT_R * 3]!) / 2, fz = (p[B_FOOT_L * 3 + 2]! + p[B_FOOT_R * 3 + 2]!) / 2;
    const hx = p[B_HEAD * 3]!, hz = p[B_HEAD * 3 + 2]!;
    const mx = sit ? p[B_HIPS * 3]! : (hx + fx) / 2, mz = sit ? p[B_HIPS * 3 + 2]! : (hz + fz) / 2;
    const turn = t.yaw[i]! * TAU / 65536, co = Math.cos(turn), si = Math.sin(turn);
    const here = { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]! }, bx = t.x[i]!, by = t.y[i]!, bz = t.z[i]!;
    const local = (x: number, y: number, z: number): Point => ({ x: bx + co * x + si * z, y: by + y, z: bz - si * x + co * z });
    const side = (here.x - bx) * co - (here.z - bz) * si < 0 ? -1 : 1;
    const move = world.reg.move[c.kind]!, base = by - def.half[1];
    for (const sign of ladder ? [1] : [side, -side]) {
      const exit = local(sign * (def.half[0] + move.radius + .12), -def.half[1], ladder?.foot[2] ?? 0);
      const support = stepOnto(world, exit.x, exit.z, base - .42, base + .35, move.radius, move.height, move.slopeCos);
      exit.y = Math.max(groundUnder(world.hf, exit.x, exit.z, move.radius), Number.isFinite(support) ? support : -Infinity);
      if (Math.abs(exit.y - base) > .42 || !this.clear(c, exit)) continue;
      const rad = turn + (sit ? sign * Math.PI / 2 : -Math.atan2(hx - fx, hz - fz));
      const anchor = local(rest[0] + (sit ? sign * def.sitEdge! : 0), rest[1], rest[2]);
      anchor.x -= Math.cos(rad) * mx + Math.sin(rad) * mz;
      anchor.z += Math.sin(rad) * mx - Math.cos(rad) * mz;
      if (sit) anchor.y = exit.y;
      const bedSteps: Step[] = [];
      const on = (to: Point, motion = WALK) => bedSteps.push({ to, motion, overBed: true });
      if (ladder) {
        on(local(...ladder.foot));
        on(local(...ladder.top), UP);
        on(local(rest[0], rest[1], ladder.top[2]));
      } else if (!sit) on(local(sign * def.half[0], rest[1], 0));
      on(anchor);
      const onBed = !sit && Math.abs(here.y - anchor.y) < .10 && Math.hypot(here.x - anchor.x, here.z - anchor.z) < def.half[0];
      let route = onBed ? [{ to: anchor, motion: WALK, overBed: true }] : [{ to: exit, motion: WALK, overBed: false }, ...bedSteps];
      const back = bedSteps.map((step, k) => ({ to: k ? bedSteps[k - 1]!.to : exit, motion: step.motion === UP ? DOWN : WALK, overBed: true })).reverse();
      if (!onBed && ladder && !this.open(c, here, route, ref)) {
        const near = (here.x - bx) * si + (here.z - bz) * co < 0 ? -1 : 1;
        const end = near * (def.half[2] + move.radius + .12), across = def.half[0] + move.radius + .12;
        route = [
          { to: local(side * across, -def.half[1], end), motion: WALK, overBed: false },
          { to: local(across, -def.half[1], end), motion: WALK, overBed: false }, ...route,
        ];
      }
      if (!this.open(c, here, route, ref) || !this.open(c, anchor, back, ref)) continue;
      if (!this.emotes.travel(e, WALK, ents.yaw[e]!)) return RESULT_DENIED;
      this.beds.add(ref);
      this.sleepers.set(e, { client: c, ref, bed, kind, gen: ents.gen[e]!, family, route, back, atBed: false, leaving: false, motion: WALK, motionAt: world.tick,
        ladderFoot: ladder ? local(...ladder.foot) : undefined, rung: ladder?.spacing ?? 0, yaw: Math.round(rad * 65536 / TAU) & 65535, ladderYaw: (t.yaw[i]! - 16384) & 65535, last: here });
      return RESULT_OK;
    }
    return RESULT_OBSTRUCTED;
  }

  /** Walks to the desk's chair, beside it, and sits facing the desk. */
  private sitAt(c: Client, ref: number, box: EntityRecord): number {
    const { world } = this, ents = world.ents, e = c.ent, phases = CHAINS.desk;
    const t = world.structs.chunks[ref >>> 16]!, i = ref & 65535, kind = t.kind[i]!;
    const def = world.reg.defs[kind] as StructureDef, seat = def.seat;
    if (!seat || !world.anim.emotes[phases.enter] || !world.anim.emotes[phases.exit] || !world.anim.emotes[phases.holds[0]!]) return RESULT_INVALID;
    if (ents.stance[e] !== STANCE_STAND || (ents.mflags[e]! & (MF_DOWN | MF_OUT)) || c.drive >= 0) return RESULT_DENIED;
    const turn = t.yaw[i]! * TAU / 65536, co = Math.cos(turn), si = Math.sin(turn);
    const bx = t.x[i]!, by = t.y[i]!, bz = t.z[i]!, base = by - def.half[1];
    const local = (x: number, y: number, z: number): Point => ({ x: bx + co * x + si * z, y: by + y, z: bz - si * x + co * z });
    const here = { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]! };
    // One sitting faces the desk's -Z: their model's +X is its -X, their +Z its -Z.
    const rootX = seat.at[0] + SEATED_HIPS[0], rootZ = seat.at[2] + SEATED_HIPS[2];
    // Before sitting they stand half the way the hips go back ahead of where their feet end, clear of the desk's edge.
    const enter = world.anim.emotes[phases.enter]!, ahead = rootZ + (this.hipsBack(enter, enter.frames - 1) - this.hipsBack(enter, 0)) / 2;
    const seatAt = local(rootX, -def.half[1], rootZ), front = local(rootX, -def.half[1], ahead);
    seatAt.y = front.y = base;
    const yaw = facing(-si, -co), move = world.reg.move[c.kind]!;
    const side = (here.x - bx) * co - (here.z - bz) * si < seat.at[0] ? -1 : 1;
    for (const sign of [side, -side]) {
      const x = seat.at[0] + sign * (seat.side + move.radius + .12);
      for (let z = seat.at[2]; z <= seat.at[2] + STAND_REACH; z += STAND_STEP) {
        const stand = local(x, -def.half[1], z);
        stand.y = base;
        if (!this.floor(c, stand) || Math.abs(stand.y - base) > .42 || !this.clear(c, stand)) continue;
        const beside = local(x, -def.half[1], ahead);
        beside.y = base;
        const chair: Step[] = [{ to: stand, motion: WALK, overBed: false }, { to: beside, motion: WALK, overBed: true }, { to: front, motion: WALK, overBed: true }];
        const back: Step[] = [{ to: beside, motion: WALK, overBed: true }, { to: stand, motion: WALK, overBed: true }];
        // Straight there, or round the desk: along it to the stand's line first, or out past its end and along.
        const lx = (here.x - bx) * co - (here.z - bz) * si, lz = (here.x - bx) * si + (here.z - bz) * co;
        const end = (lx < 0 ? -1 : 1) * (def.half[0] + move.radius + .12), y = -def.half[1];
        const ways = [[], [local(lx, y, z)], [local(end, y, lz), local(end, y, z)]];
        const route = ways.map(w => [...w.map(to => ({ to, motion: WALK, overBed: false })), ...chair]).find(r => this.open(c, here, r, ref));
        if (!route) break;
        if (!this.emotes.travel(e, WALK, ents.yaw[e]!)) return RESULT_DENIED;
        this.beds.add(ref);
        this.sleepers.set(e, { client: c, ref, bed: box, kind, gen: ents.gen[e]!, family: "desk", route, back, atBed: false, leaving: false, motion: WALK,
          motionAt: world.tick, rung: 0, yaw, ladderYaw: 0, last: here,
          chair: { seat: seatAt, front, stand, held: 0, heldAt: world.tick, want: null, wantAt: world.tick } });
        return RESULT_OK;
      }
    }
    return RESULT_OBSTRUCTED;
  }

  /** The desk `c` sits at or is on the way to, or -1. */
  deskOf(c: Client): number {
    const p = this.sleepers.get(c.ent);
    return p?.family === "desk" && p.client === c ? p.ref : -1;
  }

  /** The desk `c` sits at now, in its chair, or -1. */
  seatedAt(c: Client): number {
    const p = this.sleepers.get(c.ent);
    return p?.family === "desk" && p.client === c && p.atBed ? p.ref : -1;
  }

  /** A command of one sitting at a desk: their hands type or move the mouse a while. */
  deskActivity(c: Client, work: DeskWork): void {
    const p = this.sleepers.get(c.ent);
    if (p?.family !== "desk" || p.client !== c || !p.chair) return;
    p.chair.want = work;
    p.chair.wantAt = this.world.tick;
  }

  /** Where entity `e` would stand if it got up now: beside its desk's chair, or null if it sits at none. */
  standOf(e: number): Point | null {
    const p = this.sleepers.get(e);
    return p?.chair && this.world.ents.gen[e] === p.gen && this.inside(p) ? p.chair.stand : null;
  }

  /** Whether a desk's sitter is past where they stand beside its chair: in it, or between it and the desk. */
  private inside(p: Occupant): boolean {
    return p.atBed || (p.leaving ? p.route.length > 0 : p.route.length < 3);
  }

  /** One hurt at a desk is put on their feet beside it at once. */
  harmed(pid: number): void {
    for (const [e, p] of this.sleepers) if (p.client.pid === pid && p.chair) this.release(e, p);
  }

  step(): void {
    const { world, emotes } = this, ents = world.ents;
    for (const [e, p] of this.sleepers) {
      if (p.chair) {
        if (!this.desk(e, p, p.chair)) this.release(e, p);
        continue;
      }
      const c = p.client, rec = this.records.byPid.get(c.pid);
      const same = ents.gen[e] === p.gen && c.ent === e;
      const active = same && !c.closed && c.drive < 0 && (ents.flags[e]! & F_ALIVE) && !(ents.mflags[e]! & (MF_DOWN | MF_OUT));
      const t = world.structs.chunks[p.ref >>> 16];
      const supported = p.bed.at === p.ref && t?.kind[p.ref & 65535] === p.kind &&
        Math.hypot(ents.x[e]! - p.last.x, ents.y[e]! - p.last.y, ents.z[e]! - p.last.z) < .18;
      const n = emotes.playingOf(e), phases = CHAINS[p.family];
      if (active && supported && rec && this.allowed(rec, p.ref, p.bed)) {
        if (!p.atBed && (n === p.motion || (!n && p.motion === UP))) {
          const interrupted = !n || c.heldX || c.heldZ || (c.heldButtons & (BTN_JUMP | BTN_MELEE | BTN_PRIMARY));
          if (interrupted && !p.leaving && p.motion === UP && p.ladderFoot) {
            const cycle = world.anim.emotes[UP]!.frames;
            p.reverseAt = cycle - 1 - (world.tick - p.motionAt) % cycle;
            p.route = [{ to: p.ladderFoot, motion: DOWN, overBed: true }, p.back[p.back.length - 1]!];
            p.leaving = true;
          }
          if ((!interrupted || p.leaving) && this.advance(e, p)) continue;
        } else if (p.atBed && emotes.chainOf(e) === p.family && (ents.flags[e]! & F_GROUNDED)) {
          const start = ents.emote[e]! >>> EMOTE_START_SHIFT;
          if (n !== phases.exit || ((world.tick - start) & 65535) < world.anim.emotes[n]!.frames - 1) continue;
          p.atBed = false;
          p.leaving = true;
          p.route = p.back;
          emotes.stop(e);
          if (this.advance(e, p)) continue;
        }
      }
      this.beds.delete(p.ref);
      this.sleepers.delete(e);
      if (same && (emotes.chainOf(e) === p.family || n === p.motion)) emotes.stop(e);
    }
  }

  /** One tick of a desk's sitter. Returns false when they are to be let go. */
  private desk(e: number, p: Occupant, chair: Chair): boolean {
    const { world, emotes } = this, ents = world.ents, c = p.client, tick = world.tick, phases = CHAINS.desk;
    const same = ents.gen[e] === p.gen && c.ent === e;
    const active = same && !c.closed && c.drive < 0 && (ents.flags[e]! & F_ALIVE) && !(ents.mflags[e]! & (MF_DOWN | MF_OUT));
    const t = world.structs.chunks[p.ref >>> 16];
    const standing = p.bed.at === p.ref && t?.kind[p.ref & 65535] === p.kind;
    const moved = Math.hypot(ents.x[e]! - p.last.x, ents.y[e]! - p.last.y, ents.z[e]! - p.last.z) >= .18;
    // Its box shut: while walking there, they stop; once sat, they get up.
    const open = c.open === p.bed.pid;
    if (!active || !standing || moved) return false;
    const n = emotes.playingOf(e);
    if (!p.atBed) {
      if (!open || n !== p.motion) return false;
      if (c.heldX || c.heldZ || (c.heldButtons & (BTN_JUMP | BTN_MELEE | BTN_PRIMARY))) return false;
      if (p.route.length) return this.advance(e, p);
      if (!this.turn(e, p.yaw)) return true;
      emotes.stop(e);
      if (!emotes.beginChain(e, "desk", p.yaw, DESK_HOLDS.idle)) return false;
      p.atBed = true;
      chair.held = 0;
      return true;
    }
    if (p.leaving) {
      // Walking off beside the chair once up.
      if (n !== p.motion) return false;
      return p.route.length ? this.advance(e, p) : false;
    }
    if (emotes.chainOf(e) !== "desk") return false;
    if (!open) emotes.exitChain(e);
    const start = ents.emote[e]! >>> EMOTE_START_SHIFT, frame = (tick - start) & 65535, clip = world.anim.emotes[n]!;
    if (n === phases.enter) return this.slide(e, p, chair, this.slideOf(clip, false)[Math.min(frame, clip.frames - 1)]!);
    if (n === phases.exit) {
      if (frame < clip.frames - 1) return this.slide(e, p, chair, this.slideOf(clip, true)[frame]!);
      if (!this.slide(e, p, chair, 0)) return false;
      emotes.stop(e);
      p.leaving = true;
      p.route = p.back;
      return this.advance(e, p);
    }
    // A hold: what the hands do follows the commands, each kept a while.
    if (n !== chair.held) {
      chair.held = n;
      chair.heldAt = tick;
    }
    if (tick - chair.heldAt < DESK_DWELL) return true;
    const want = chair.want && tick - chair.wantAt < DESK_REST ? chair.want : "idle";
    if (EMOTE_NUMBER.get(DESK_HOLDS[want]) !== n) emotes.hold(e, DESK_HOLDS[want]);
    return true;
  }

  /** Puts a sitter's feet `u` of the way from where they stood before the chair to where they sit. */
  private slide(e: number, p: Occupant, chair: Chair, u: number): boolean {
    const a = chair.front, b = chair.seat;
    const point = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u };
    if (Math.hypot(point.x - p.last.x, point.z - p.last.z) > 1e-6) {
      this.world.ents.setPosition(e, point.x, point.y, point.z);
      p.last = point;
    }
    return true;
  }

  /** Lets one go: a desk's sitter, still alive, stands beside its chair. */
  private release(e: number, p: Occupant): void {
    const { world, emotes } = this, ents = world.ents;
    this.beds.delete(p.ref);
    this.sleepers.delete(e);
    if (ents.gen[e] !== p.gen) return;
    const n = emotes.playingOf(e);
    if (emotes.chainOf(e) === p.family || n === p.motion) emotes.stop(e);
    if (!p.chair || !this.inside(p) || !(ents.flags[e]! & F_ALIVE) || Math.hypot(ents.x[e]! - p.last.x, ents.z[e]! - p.last.z) >= .18) return;
    const s = p.chair.stand;
    if (Math.hypot(ents.x[e]! - s.x, ents.z[e]! - s.z) < .01) return;
    ents.setPosition(e, s.x, s.y, s.z);
    ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
    world.history.discontinuity(e);
  }

  /** How far back of the feet the hips of a clip are at `frame`. */
  private hipsBack(clip: Clip, frame: number): number {
    sampleClip(clip, frame, this.pose);
    solve(HUMAN, this.pose, this.solved);
    return -this.solved.pos[B_HIPS * 3 + 2]!;
  }

  /**
   * Per frame of a chair take, how far the feet are from where one stood before the chair (0) to where they sit (1): they
   * slide as the hips go back, so the hips land on the seat and the body stands clear of the desk.
   */
  private slideOf(clip: Clip, rising: boolean): Float64Array {
    const cached = this.slides.get(clip);
    if (cached) return cached;
    const out = new Float64Array(clip.frames), first = this.hipsBack(clip, 0), last = this.hipsBack(clip, clip.frames - 1);
    const standing = rising ? last : first, sitting = rising ? first : last;
    for (let f = 0; f < clip.frames; f++) out[f] = Math.max(0, Math.min(1, (this.hipsBack(clip, f) - standing) / (sitting - standing)));
    this.slides.set(clip, out);
    return out;
  }

  private advance(e: number, p: Occupant): boolean {
    const { world, emotes } = this, ents = world.ents;
    const step = p.route[0];
    if (!step) {
      if (p.leaving) return false;
      if (!this.turn(e, p.yaw)) return true;
      emotes.stop(e);
      p.atBed = emotes.beginChain(e, p.family, p.yaw);
      return p.atBed;
    }
    const a = p.last, b = step.to, d = distance(a, b);
    if (d < .001) { p.route.shift(); return true; }
    const yaw = step.motion === WALK ? facing(b.x - a.x, b.z - a.z) : p.ladderYaw;
    if (step.motion !== WALK && !this.turn(e, yaw)) return true;
    if (emotes.playingOf(e) !== step.motion) {
      emotes.stop(e);
      if (!emotes.travel(e, step.motion, ents.yaw[e]!, p.reverseAt)) return false;
      p.motionAt = world.tick - (p.reverseAt ?? 0);
      p.reverseAt = undefined;
      p.motion = step.motion;
    }
    if (step.motion === WALK && !this.turn(e, yaw)) return true;
    const clip = world.anim.emotes[step.motion]!;
    const frame = world.tick - p.motionAt;
    const u = Math.min(1, step.motion === WALK ? WALK_STRIDE / (clip.frames * d)
      : p.rung * this.rungSteps(clip, step.motion)[frame % clip.frames]! / Math.abs(b.y - a.y));
    const point = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u };
    if (!step.overBed && !this.floor(p.client, point)) return false;
    if (!this.clear(p.client, point, step.overBed ? p.ref : -1)) return false;
    ents.setPosition(e, point.x, point.y, point.z);
    p.last = point;
    if (u === 1) p.route.shift();
    return true;
  }

  /** The three-cycle ladder take descends onto six planted toes. One footfall spans one modeled rung. */
  private rungSteps(clip: Clip, motion: number): Float64Array {
    const cached = this.rungs.get(clip);
    if (cached) return cached;
    const ds = new Float64Array(clip.frames), sign = motion === UP ? 1 : -1;
    let l = 0, r = 0, sum = 0;
    for (let f = -1; f < clip.frames; f++) {
      sampleClip(clip, (f + clip.frames) % clip.frames, this.pose);
      solve(HUMAN, this.pose, this.solved);
      const left = this.solved.pos[B_TOE_L * 3 + 1]!, right = this.solved.pos[B_TOE_R * 3 + 1]!;
      if (f >= 0) sum += ds[f] = Math.max(0, sign * (l - left), sign * (r - right));
      l = left;
      r = right;
    }
    for (let f = 0; f < ds.length; f++) ds[f] = ds[f]! * 6 / sum;
    this.rungs.set(clip, ds);
    return ds;
  }

  private turn(e: number, yaw: number): boolean {
    const ents = this.world.ents, current = ents.yaw[e]!;
    const delta = ((yaw - current + 32768) & 65535) - 32768;
    ents.yaw[e] = (current + Math.max(-3277, Math.min(3277, delta))) & 65535;
    return Math.abs(delta) <= 3277;
  }

  private open(c: Client, start: Point, route: Step[], bed: number): boolean {
    for (const { to, overBed } of route) {
      const steps = Math.ceil(distance(start, to) / .1);
      for (let k = 1; k <= steps; k++) {
        const u = k / steps;
        const p = { x: start.x + (to.x - start.x) * u, y: start.y + (to.y - start.y) * u, z: start.z + (to.z - start.z) * u };
        if (!overBed && !this.floor(c, p)) return false;
        if (!this.clear(c, p, overBed ? bed : -1)) return false;
      }
      start = to;
    }
    return true;
  }

  private floor(c: Client, p: Point): boolean {
    const { world } = this, move = world.reg.move[c.kind]!;
    const support = stepOnto(world, p.x, p.z, p.y - .42, p.y + .42, move.radius, move.height, move.slopeCos);
    const y = Math.max(groundUnder(world.hf, p.x, p.z, move.radius), Number.isFinite(support) ? support : -Infinity);
    if (Math.abs(y - p.y) > .42) return false;
    p.y = y;
    return true;
  }

  private clear(c: Client, p: Point, bed = -1): boolean {
    const { world } = this, move = world.reg.move[c.kind]!;
    return this.seating.free(p, c.pid, [c.pid], 0, undefined, -1, bed) && !world.unloaded?.meets(p.x, p.y, p.z, move.radius, move.height);
  }
}
