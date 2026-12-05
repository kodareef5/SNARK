// Playing as a tame through its soul ball (planning/workstreams/play-as-tame.md). A full ball of a playable species may be
// thrown to play (CMD_PLAY): the tame comes out as any loosed tame does, and as the catch ends its thrower's session drives
// it while the survivor's body stands apart (Client.apart), stepped as an idle player's. Play ends when either body is
// knocked out, the tame dies, the session lets go with E or goes quiet, or anything makes the pair no longer one tribe's.
// Within the ball's reach, R throws the survivor's empty ball back at the tame: the strike keeps it and ends play.
//
// Nothing of it is saved: a server stopped mid-play loads the tame in the world and the ball empty.

import { TAU } from "../shared/math/scalar.ts";
import { YAW_UNITS } from "../shared/coords.ts";
import type { BitReader } from "../shared/net/codec.ts";
import {
  CMD_CHAT, CMD_CLOCK, CMD_CLOSE, CMD_CORPSE, CMD_FAR, CMD_PLAY, OWN_PLAY, PLAY_LOOSE, PLAY_PLAY, RESULT_DENIED, RESULT_INVALID,
  RESULT_OK, SESSION_ALIVE,
} from "../shared/net/protocol.ts";
import { BALL_RELEASE, BALL_TICKS, recallReach } from "../shared/sim/balls.ts";
import { BTN_PRIMARY, BTN_RELOAD, MODE_WALK, stanceEye } from "../shared/sim/character.ts";
import { F_ALIVE, F_HELD } from "../shared/sim/entities.ts";
import { V_FOOD, V_HEALTH, V_TORPOR } from "../shared/sim/vitals.ts";
import { HIT_NONE, castWorld, rayHit } from "../shared/world/ray.ts";
import type { Balls } from "./balls.ts";
import type { Client, GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { EyeSource } from "./remote-eye.ts";
import type { Rules } from "./settings/rules.ts";
import type { Survival } from "./survival.ts";
import type { Tribes } from "./tribes.ts";
import type { ServerWorld } from "./world.ts";

/** Ticks from the ball leaving the hand to the catch, when control passes. */
export const PLAY_PASS_TICKS = BALL_TICKS - BALL_RELEASE;
/** Ticks without a change of input or a command that end play. */
export const PLAY_IDLE_TICKS = 2 * 60 * 30;
/** Ticks between the tame's shares being looked at again for OWN_PLAY: five a second. */
const SHARES_EVERY = 6;
/** Metres round the tame an event is told to its player, as round a body. */
const SEEN = 150;

export const PLAY_REFUSED_CHILLED = "You are still ball chilled: a tame played now would come out sick.";
export const PLAY_REFUSED_FEET = "Stand on your own feet to play as it.";

export interface PlayContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly items: Items;
  readonly balls: Balls;
  readonly survival: Survival;
  readonly tribes: Tribes;
  readonly rules: Rules;
  /** Whether the body `e` is held in arms or jaws, or sits. */
  held(e: number): boolean;
  /** The hotbar slot of what `rec` holds, or -1. */
  heldSlot(rec: EntityRecord): number;
  notice(pid: number, text: string): void;
  /** Whoever sits in the steering seat of `e`, if anyone, takes its reins. */
  reins(e: number): void;
}

/** A tame out of its ball whose thrower takes it as the catch ends. */
interface Pending {
  readonly c: Client;
  readonly pid: number;
  readonly e: number;
  readonly gen: number;
  readonly at: number;
}

/** A session playing a tame. */
interface Playing {
  readonly pid: number;
  readonly e: number;
  readonly gen: number;
  readonly name: string;
  /** The tick its body's throw back began, or 0. */
  recall: number;
  /** OWN_PLAY's packed shares, and the tick they were read. */
  shares: number;
  readAt: number;
  /** The tick play began: a press that tick was meant for the body, not for a recall. */
  readonly began: number;
}

export class Play {
  private readonly ctx: PlayContext;
  /** Sessions whose next throw of a playable ball plays it. */
  private readonly armed = new Set<Client>();
  private readonly pending: Pending[] = [];
  private readonly playing = new Map<Client, Playing>();
  /** For the tests: plays begun, and ended by why. */
  readonly stats = { started: 0, recalled: 0, ended: new Map<string, number>() };

  /** What a session playing is told beyond its own body: events round the tame. */
  readonly source: EyeSource = {
    name: "play",
    chunk: () => undefined,
    eye: (c) => {
      const ents = this.ctx.world.ents, e = this.playing.get(c)?.e ?? c.ent;
      return { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]!, yaw: 0, pitch: 0 };
    },
    input: () => false,
    keepBody: false,
    details: true,
    sees: (c, x, _y, z) => {
      const p = this.playing.get(c);
      if (!p) return false;
      const ents = this.ctx.world.ents, dx = ents.x[p.e]! - x, dz = ents.z[p.e]! - z;
      return dx * dx + dz * dz <= SEEN * SEEN;
    },
  };

  constructor(ctx: PlayContext) {
    this.ctx = ctx;
    const { game, balls } = ctx;
    game.handle(CMD_PLAY, (c, r) => this.command(c, r));
    game.sessions.onRelink.on((c) => {
      this.armed.delete(c);
      this.end(c, "relink");
    });
    game.sessions.onExit.on((c) => {
      this.armed.delete(c);
      this.end(c, "exit");
    });
    game.sessions.onBodyGone.on((c) => this.end(c, "body"));
    game.players.onApartFire.on((c) => this.strike(c));
    game.players.recalls = (c) => this.mayRecall(c);
    // Away, a session talks, keeps time and shuts what it had open; what acts on a body or an inventory waits.
    game.players.allows.on((c, op) => !this.playing.has(c) || op === CMD_CHAT || op === CMD_CLOCK || op === CMD_CLOSE || op === CMD_FAR || op === CMD_PLAY || op === CMD_CORPSE);
    balls.playedBy = (e) => {
      const c = this.playerOf(e);
      return c ? `${c.name} is playing as it.` : null;
    };
    balls.looseCheck = (c, me, rec) => this.looseCheck(c, me, rec);
    balls.onLoosed.on((me, rec, e) => this.loosed(me, rec, e));
    game.own.add<number>({
      kind: OWN_PLAY,
      unsent: 0,
      version: (c) => this.playing.get(c)?.shares ?? 0,
      write: (w, c) => {
        const p = this.playing.get(c);
        w.bool(p !== undefined);
        if (!p) return;
        const s = p.shares - 1;
        w.bits(Math.floor(s / (1024 * 1024)), 10);
        w.bits(Math.floor(s / 1024) % 1024, 10);
        w.bits(s % 1024, 10);
      },
    });
  }

  /** Whether `c` plays a tame now. */
  plays(c: Client): boolean {
    return this.playing.has(c);
  }

  /** Whether `c`'s next throw of a playable ball plays it. */
  isArmed(c: Client): boolean {
    return this.armed.has(c);
  }

  /** The session playing the body `e`, or null. */
  playerOf(e: number): Client | null {
    if (this.playing.size === 0) return null;
    for (const [c, p] of this.playing) if (p.e === e && c.drive === e) return c;
    return null;
  }

  /** The survivor record of the session playing the tame of record `tame`, or null. */
  playerRecOf(tame: EntityRecord): EntityRecord | null {
    if (this.playing.size === 0) return null;
    for (const [c, p] of this.playing) if (p.pid === tame.pid && c.drive === p.e) return this.ctx.records.byPid.get(c.pid) ?? null;
    return null;
  }

  /** Starts play of the body `e` that `c` already drives apart, as a throw would: for tests and the console. */
  adopt(c: Client, e: number): void {
    const ents = this.ctx.world.ents, rec = this.ctx.records.byPid.get(ents.pid[e]!);
    if (c.drive !== e || !c.apart || !rec) return;
    const play: Playing = { pid: rec.pid, e, gen: ents.gen[e]!, name: rec.name !== "" ? rec.name : "It", recall: 0, shares: 0, readAt: 0, began: this.ctx.world.tick };
    this.playing.set(c, play);
    this.ctx.game.eyes.claim(c, this.source);
    this.read(play, this.ctx.world.tick);
  }

  /** E while playing: back in the body, the tame left where it stands. */
  letGo(c: Client): boolean {
    if (!this.playing.has(c)) return false;
    this.end(c, "use");
    return true;
  }

  private command(c: Client, r: BitReader): number {
    const mode = r.u8();
    if (r.overflow || (mode !== PLAY_LOOSE && mode !== PLAY_PLAY)) return RESULT_INVALID;
    if (mode === PLAY_LOOSE) {
      this.armed.delete(c);
      return RESULT_OK;
    }
    if (!this.ctx.rules.on("SoulBallPlay") || c.ent < 0) return RESULT_DENIED;
    this.armed.add(c);
    return RESULT_OK;
  }

  private playable(rec: EntityRecord): boolean {
    const def = this.ctx.world.reg.defs[rec.kind];
    return def?.type === "species" && def.playable === true;
  }

  /** Why an armed throw of the ball holding `rec` may not go, or "": the loose itself checks the rest. */
  private looseCheck(c: Client, me: EntityRecord, rec: EntityRecord): string {
    if (!this.armed.has(c) || !this.playable(rec) || !this.ctx.rules.on("SoulBallPlay")) return "";
    if (this.ctx.balls.chilled(me)) return PLAY_REFUSED_CHILLED;
    const ents = this.ctx.world.ents;
    if (c.ent < 0 || c.drive >= 0 || ents.mode[c.ent] !== MODE_WALK || this.ctx.held(c.ent)) return PLAY_REFUSED_FEET;
    return "";
  }

  private loosed(me: EntityRecord, rec: EntityRecord, e: number): void {
    if (!this.playable(rec) || !this.ctx.rules.on("SoulBallPlay")) return;
    for (const c of this.ctx.game.clients) {
      if (!c?.active || c.pid !== me.pid || !this.armed.has(c)) continue;
      this.pending.push({ c, pid: rec.pid, e, gen: this.ctx.world.ents.gen[e]!, at: this.ctx.world.tick + PLAY_PASS_TICKS });
      return;
    }
  }

  /** Once a tick, after the balls: control passes to what was thrown, play ends where it should, a recall goes on. */
  step(tick: number): void {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i]!;
      if (tick < p.at) continue;
      this.pending.splice(i, 1);
      this.begin(p);
    }
    if (this.playing.size === 0) return;
    for (const [c, p] of this.playing) {
      const why = this.over(c, p, tick);
      if (why !== "") {
        this.end(c, why);
        continue;
      }
      if (tick - p.readAt >= SHARES_EVERY) this.read(p, tick);
      if (p.recall === 0 && tick > p.began && (c.pressed & BTN_RELOAD) !== 0) this.recall(c, p);
      else if (p.recall !== 0 && tick - p.recall > BALL_TICKS) p.recall = 0;
    }
  }

  private begin(p: Pending): void {
    const { world, game, records, balls } = this.ctx;
    const ents = world.ents, c = p.c;
    const me = records.byPid.get(c.pid), rec = records.byPid.get(p.pid);
    if (!me || !rec) return;
    const name = rec.name !== "" ? rec.name : "It";
    const fit = c.active && !c.closed && c.state === SESSION_ALIVE && c.ent >= 0 && c.drive < 0 && !me.out && !me.dead &&
      !game.players.isDown(c.ent) && !this.ctx.held(c.ent) && game.eyes.holder(c) === null &&
      ents.gen[p.e] === p.gen && ents.pid[p.e] === p.pid && (ents.flags[p.e]! & (F_ALIVE | F_HELD)) === F_ALIVE && !this.ctx.held(p.e) &&
      this.ctx.tribes.may(me, rec.team);
    // What a ball would refuse (another's, ridden, carried, knocked out) is what play refuses too.
    const why = fit ? balls.refusal(me, p.e, 0) : "";
    if (!fit || why !== "" || !game.take(c, p.e, true)) {
      this.ctx.notice(me.pid, `${name} did not come to you${why !== "" ? `: ${why[0]!.toLowerCase()}${why.slice(1)}` : "."}`);
      return;
    }
    this.adopt(c, p.e);
    this.armed.delete(c);
    this.stats.started++;
  }

  /** Why play ends this tick, or "". */
  private over(c: Client, p: Playing, tick: number): string {
    const { world, records, rules } = this.ctx;
    const ents = world.ents;
    if (c.drive !== p.e || ents.gen[p.e] !== p.gen) return (ents.flags[p.e]! & F_ALIVE) === 0 || ents.gen[p.e] !== p.gen ? "died" : "taken";
    const me = records.byPid.get(c.pid), rec = records.byPid.get(p.pid);
    if (!rec || rec.dead) return "died";
    if (!me || me.dead || c.ent < 0 || c.closed || c.state !== SESSION_ALIVE) return "body";
    if (me.out) return "out";
    if (this.ctx.held(c.ent)) return "held";
    if (this.ctx.held(p.e)) return "tame-held";
    if (rec.out) return "tame-out";
    if (!this.ctx.tribes.may(me, rec.team)) return "tribe";
    if (!rules.on("SoulBallPlay")) return "rule";
    if (tick - c.activeAt > PLAY_IDLE_TICKS) return "idle";
    return "";
  }

  private read(p: Playing, tick: number): void {
    const rec = this.ctx.records.byPid.get(p.pid);
    if (!rec?.vitals) return;
    const share = (i: number): number => {
      const most = rec.vitals!.max[i]! / 1e6;
      return most > 0 ? Math.round(Math.max(0, Math.min(1, this.ctx.survival.value(rec, i) / most)) * 1000) : 0;
    };
    p.shares = 1 + (share(V_HEALTH) * 1024 + share(V_FOOD)) * 1024 + share(V_TORPOR);
    p.readAt = tick;
  }

  /** Play ends: the session is back in its body, the tame left in the world on its orders. */
  private end(c: Client, why: string): void {
    const p = this.playing.get(c);
    for (let i = this.pending.length - 1; i >= 0; i--) if (this.pending[i]!.c === c) this.pending.splice(i, 1);
    if (!p) return;
    this.playing.delete(c);
    const { game, records } = this.ctx;
    if (c.drive === p.e) game.release(c);
    // A tribe mate in its saddle takes the reins (server/riding.ts).
    this.ctx.reins(p.e);
    game.eyes.release(c, this.source);
    this.stats.ended.set(why, (this.stats.ended.get(why) ?? 0) + 1);
    const me = records.byPid.get(c.pid);
    if (!me) return;
    const words = why === "died" ? `${p.name} died.` : why === "tame-out" ? `${p.name} was knocked out.` : why === "idle" ? `You stood idle, and ${p.name} went back to its own mind.`
      : why === "tribe" ? `${p.name} is no longer your tribe's.` : why === "held" ? "Something has hold of you." : why === "tame-held" ? `Something has hold of ${p.name}.` : "";
    if (words !== "") this.ctx.notice(me.pid, words);
  }

  /** R while playing within the ball's reach: the body turns and throws its empty ball back at the tame. */
  /** Whether R now would recall the tame `c` plays: its body holds an empty ball with the tame in reach and sight. */
  mayRecall(c: Client): boolean {
    const p = this.playing.get(c);
    if (!p || p.recall !== 0 || this.ctx.world.tick <= p.began || c.ent < 0) return false;
    const me = this.ctx.records.byPid.get(c.pid);
    const slot = me ? this.ctx.heldSlot(me) : -1;
    return slot >= 0 && this.ctx.world.reg.ballFull[this.ctx.items.inv(me!).item[slot]!] !== 0 && this.reaches(c.ent, p.e);
  }

  private recall(c: Client, p: Playing): void {
    const { world, game } = this.ctx;
    const ents = world.ents;
    if (!this.mayRecall(c)) return;
    const b = c.ent, dx = ents.x[p.e]! - ents.x[b]!, dz = ents.z[p.e]! - ents.z[b]!;
    const eye = ents.y[b]! + stanceEye(world.reg.move[ents.kind[b]!]!, ents.stance[b]!);
    const mid = ents.y[p.e]! + world.reg.bodyHeight[ents.kind[p.e]!]! / 2;
    ents.yaw[b] = Math.round((Math.atan2(dx, dz) / TAU) * YAW_UNITS) & (YAW_UNITS - 1);
    ents.pitch[b] = Math.round((Math.atan2(mid - eye, Math.hypot(dx, dz)) / TAU) * YAW_UNITS);
    game.players.apartPress.set(c, BTN_PRIMARY);
    p.recall = world.tick;
  }

  /** Whether the tame `e` is within the ball's reach of the body `b`'s eye, with nothing built or grown between. */
  private reaches(b: number, e: number): boolean {
    const { world } = this.ctx;
    const ents = world.ents, reg = world.reg;
    const ex = ents.x[b]!, ey = ents.y[b]! + stanceEye(reg.move[ents.kind[b]!]!, ents.stance[b]!), ez = ents.z[b]!;
    const tx = ents.x[e]!, ty = ents.y[e]! + reg.bodyHeight[ents.kind[e]!]! / 2, tz = ents.z[e]!;
    const dx = tx - ex, dy = ty - ey, dz = tz - ez, d = Math.hypot(dx, dy, dz);
    const r = reg.bodyRadius[ents.kind[e]!]!;
    const def = reg.defs[ents.kind[e]!];
    if (d - r > recallReach(def?.type === "species" && def.aquatic === true)) return false;
    if (d < 1e-3) return true;
    const hit = castWorld(world, ex, ey, ez, dx / d, dy / d, dz / d, Math.max(0, d - r));
    return hit === HIT_NONE || rayHit.t >= d - r;
  }

  /** The body's throw back struck: the tame is kept if it is still in reach, and play ends with it. */
  private strike(c: Client): void {
    const p = this.playing.get(c);
    if (!p || p.recall === 0) return;
    p.recall = 0;
    const { records, balls, items, world } = this.ctx;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0) return;
    const slot = this.ctx.heldSlot(me);
    if (slot < 0 || world.reg.ballFull[items.inv(me).item[slot]!] === 0) return;
    if (!this.reaches(c.ent, p.e)) {
      this.ctx.notice(me.pid, `${p.name} was out of reach.`);
      return;
    }
    const why = balls.keepIn(me, slot, p.e, c, () => this.end(c, "recalled"));
    if (why !== "") this.ctx.notice(me.pid, why);
    else this.stats.recalled++;
  }
}
