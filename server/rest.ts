// A survivor walks or climbs to the bedding before sitting or lying down in place.
import { Pose, sampleClip, type Clip } from "../shared/anim/clip.ts";
import { CHAINS, EMOTE_NUMBER } from "../shared/anim/emotes.ts";
import { B_FOOT_L, B_FOOT_R, B_HEAD, B_HIPS, B_TOE_L, B_TOE_R, HUMAN, HUMAN_BONES } from "../shared/anim/human.ts";
import { EMOTE_START_SHIFT, WALK_STRIDE } from "../shared/anim/pose.ts";
import { Solved, solve } from "../shared/anim/skeleton.ts";
import type { StructureDef } from "../shared/content/defs.ts";
import { TAU } from "../shared/math/scalar.ts";
import { RESULT_BUSY, RESULT_DENIED, RESULT_INVALID, RESULT_OBSTRUCTED, RESULT_OK } from "../shared/net/protocol.ts";
import { BTN_JUMP, BTN_MELEE, BTN_PRIMARY, MF_DOWN, MF_OUT, STANCE_STAND } from "../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED } from "../shared/sim/entities.ts";
import { groundUnder, stepOnto } from "../shared/world/collide.ts";
import type { Emotes } from "./emote.ts";
import type { Client } from "./game.ts";
import type { EntityRecord, Records } from "./records.ts";
import { Seating, type Point } from "./seating.ts";
import type { ServerWorld } from "./world.ts";

const WALK = EMOTE_NUMBER.get("bed_walk")!, UP = EMOTE_NUMBER.get("bed_climb")!, DOWN = EMOTE_NUMBER.get("bed_descend")!;
const distance = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
const facing = (dx: number, dz: number): number => Math.round(Math.atan2(dx, dz) * 65536 / TAU) & 65535;

interface Step {
  to: Point;
  motion: number;
  overBed: boolean;
}
interface Occupant {
  client: Client;
  bed: EntityRecord;
  ref: number;
  kind: number;
  gen: number;
  family: "edge" | "rest";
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

  constructor(world: ServerWorld, emotes: Emotes, records: Records, allowed: Allowed) {
    this.world = world;
    this.emotes = emotes;
    this.records = records;
    this.allowed = allowed;
    this.seating = new Seating(world, records);
  }

  enter(c: Client, ref: number, bed: EntityRecord, sit: boolean): number {
    const { world } = this, ents = world.ents, e = c.ent;
    if (this.beds.has(ref) || this.sleepers.has(e)) return RESULT_BUSY;
    const t = world.structs.chunks[ref >>> 16]!, i = ref & 65535, kind = t.kind[i]!;
    const def = world.reg.defs[kind] as StructureDef, rest = def.rest, ladder = def.restLadder;
    const family = sit ? "edge" : "rest", hold = world.anim.emotes[CHAINS[family].holds[0]!];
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

  step(): void {
    const { world, emotes } = this, ents = world.ents;
    for (const [e, p] of this.sleepers) {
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
