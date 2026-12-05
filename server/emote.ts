// Survivors' emotes (shared/anim/emotes.ts): what each plays and since when, sent as its emote word beside its pose
// (EntityStore.emote, AnimState.packEmote). A body plays an emote standing or crouched on the ground, its hands free; a
// whole-body one ends as it moves, any ends as it swims, falls, rides, carries or attacks, a one-shot at its clip's end,
// a loop with a time when that is up. A pair begins only when both ask: one asks with the other as its target (an
// invite, told to the other), and the other answers with the pair's other side (or the same) within INVITE_TICKS. The
// two are then stood `apart` metres face to face about the point between them and begin on one tick, and each keeps
// facing the other until it ends; either moving ends both. Joining a dance plays it from the same first tick as the
// one joined, so they are in step.

import { CHAINS, EMOTES, EMOTE_FADE, EMOTE_NUMBER, emoteOf, type ChainFamily, type EmoteDef } from "../shared/anim/emotes.ts";
import { Rng } from "../shared/rng.ts";
import { REACT_FALL, REACT_RISE, reactKind } from "../shared/anim/reactions.ts";
import { AnimState, CUE_DOWN, CUE_OUT, CUE_DEAD, EMOTE_LEAD, EMOTE_PARTNER, EMOTE_SOLO } from "../shared/anim/pose.ts";
import { TAU, detAtan2 } from "../shared/math/scalar.ts";
import type { BitReader } from "../shared/net/codec.ts";
import { RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_OK, TEXT_NOTICE } from "../shared/net/protocol.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_MELEE, BTN_PRIMARY, BTN_PRONE, BTN_RELOAD, BTN_SECONDARY, MODE_WALK, STANCE_PRONE } from "../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED, F_PLAYER } from "../shared/sim/entities.ts";
import { ACT_NONE, HOLD_CARRY } from "../shared/sim/weapon.ts";
import { groundUnder } from "../shared/world/collide.ts";
import type { Client, GameServer } from "./game.ts";
import { placeFree, shellBetween } from "./place.ts";
import type { ServerWorld } from "./world.ts";

/** CMD_EMOTE's ops: play an emote (an invite, with a target and a pair), stop the one playing, join another's. */
export const EMOTE_PLAY = 0;
export const EMOTE_STOP = 1;
export const EMOTE_JOIN = 2;
/** An answer to an invite must come within 8 seconds, from within INVITE_RANGE metres. */
const INVITE_TICKS = 240;
const INVITE_RANGE = 4;
/** A dance is joined from within 15 metres. */
const JOIN_RANGE = 15;
/** Ticks between one survivor's emotes. */
const EMOTE_GAP = 10;

interface Playing {
  e: number;
  gen: number;
  n: number;
  /** The full first tick, and the last (Infinity for a loop with no time). */
  start: number;
  end: number;
  /** A pair's other body and the yaw it holds facing it, or -1. */
  partner: number;
  yaw: number;
  next?: number;
  leaving?: boolean;
}

export interface EmoteContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly rootChanged: (e: number) => void;
}

export class Emotes {
  readonly ctx: EmoteContext;
  played = 0;
  paired = 0;
  private readonly playing = new Map<number, Playing>();
  /** The step's own list of what plays, walked while some are stopped: filled anew at each walk. */
  private readonly walk: Playing[] = [];
  /** Bodies that are not survivors but may emote: Cast's people (server/cast/stage.ts), by entity index. */
  readonly people = new Set<number>();
  /** Invites by the body invited: from whom, which emote, until when. */
  private readonly invites = new Map<number, { from: number; gen: number; n: number; until: number }>();
  private readonly lastAt = new Map<number, number>();
  private readonly st = new AnimState();

  private readonly rng: Rng;
  private readonly bags = new Map<number, { gen: number; families: Map<ChainFamily, number[]> }>();

  constructor(ctx: EmoteContext, seed: number) {
    this.ctx = ctx;
    this.rng = new Rng(seed);
  }

  /** The emote entity `e` is playing (its number), or 0. */
  playingOf(e: number): number {
    return this.playing.get(e)?.n ?? 0;
  }

  chainOf(e: number): ChainFamily | null {
    return emoteOf(this.playingOf(e))?.chain?.family ?? null;
  }

  rooted(e: number): boolean {
    const def = emoteOf(this.playingOf(e));
    return !!(def?.chain || def?.bedTravel);
  }

  /** Bed travel lasts until the survivor reaches the next foothold. */
  travel(e: number, n: number, yaw: number, frame = 0): boolean {
    const def = emoteOf(n), world = this.ctx.world;
    if (this.playing.has(e) || !def?.bedTravel || !world.anim.emotes[n] || !this.free(e, def)) return false;
    this.begin(e, n, world.tick - frame, EMOTE_SOLO, -1, yaw);
    world.ents.yaw[e] = yaw;
    this.ctx.rootChanged(e);
    return true;
  }

  /** A named hold is a manual selection. Otherwise draw each available take once. */
  beginChain(e: number, family: ChainFamily, yaw = this.ctx.world.ents.yaw[e]!, hold?: string): boolean {
    const world = this.ctx.world, { enter, holds, exit } = CHAINS[family];
    if (this.playing.has(e) || !world.anim.emotes[enter] || !world.anim.emotes[exit] || !this.free(e, emoteOf(enter)!)) return false;
    const choices = holds.filter(n => world.anim.emotes[n]);
    if (!choices.length) return false;
    let take = hold ? EMOTE_NUMBER.get(hold) : undefined;
    if (hold !== undefined) {
      if (!take || !choices.includes(take)) return false;
    } else if (choices.length === 1) take = choices[0]!;
    else {
      const gen = world.ents.gen[e]!;
      let bag = this.bags.get(e);
      if (!bag || bag.gen !== gen) this.bags.set(e, bag = { gen, families: new Map() });
      const available = bag.families.get(family) ?? choices;
      take = available.splice(this.rng.int(available.length), 1)[0]!;
      if (available.length) bag.families.set(family, available);
      else bag.families.delete(family);
      if (!bag.families.size) this.bags.delete(e);
    }
    const p = this.begin(e, enter, world.tick, EMOTE_SOLO, -1, yaw);
    p.next = take!;
    world.ents.yaw[e] = yaw;
    this.ctx.rootChanged(e);
    return true;
  }

  /** During entry, finish reaching the matched pose before standing up. */
  exitChain(e: number): boolean {
    const p = this.playing.get(e), chain = p && emoteOf(p.n)?.chain;
    if (!p || !chain) return false;
    p.leaving = true;
    const tick = this.ctx.world.tick;
    if (chain.phase === "hold" && tick >= p.start + EMOTE_FADE) {
      const phases = CHAINS[chain.family];
      this.begin(e, phases.exit, tick, phases.holds.indexOf(p.n) + 1, -1, p.yaw);
    }
    return true;
  }

  /** Changes a chain's hold to another of its holds, faded from the one it leaves. */
  hold(e: number, id: string): boolean {
    const p = this.playing.get(e), chain = p && emoteOf(p.n)?.chain, n = EMOTE_NUMBER.get(id) ?? 0;
    if (!p || !chain || chain.phase !== "hold" || p.leaving || p.n === n) return false;
    const holds = CHAINS[chain.family].holds;
    if (!holds.includes(n) || !this.ctx.world.anim.emotes[n]) return false;
    // Its role names the hold it fades from, as an exit's does.
    this.begin(e, n, this.ctx.world.tick, holds.indexOf(p.n) + 1, -1, p.yaw);
    return true;
  }

  /** Who has invited `e` to a pair and to which emote, or null. */
  inviteOf(e: number): { from: number; n: number } | null {
    const i = this.invites.get(e);
    return i && i.until > this.ctx.world.tick ? { from: i.from, n: i.n } : null;
  }

  /** CMD_EMOTE: op 2 bits, the emote's number u16, and the target entity plus one (0 for none) as a varint. */
  command(c: Client, r: BitReader): number {
    const op = r.bits(2);
    const n = r.u16();
    const target = r.varint() - 1;
    if (r.overflow || c.ent < 0) return RESULT_INVALID;
    return this.request(c.ent, op, n, target);
  }

  /** What a survivor asks: play `n` (at `target` for a pair), stop, or join `target`'s dance. */
  request(e: number, op: number, n: number, target = -1): number {
    const world = this.ctx.world, ents = world.ents;
    if (op === EMOTE_STOP) {
      if (this.playingOf(e) === EMOTE_NUMBER.get("bed_descend")) return RESULT_OK;
      if (!this.exitChain(e)) this.stop(e);
      return RESULT_OK;
    }
    if (this.rooted(e)) return RESULT_BUSY;
    const tick = world.tick;
    if ((this.lastAt.get(e) ?? -Infinity) + EMOTE_GAP > tick) return RESULT_BUSY;
    if (op === EMOTE_JOIN) {
      const leader = this.playing.get(target);
      const def = leader ? emoteOf(leader.n) : null;
      if (!leader || !def?.group) return RESULT_INVALID;
      if (this.distance(e, target) > JOIN_RANGE) return RESULT_FAR;
      if (!this.free(e, def)) return RESULT_DENIED;
      this.lastAt.set(e, tick);
      this.begin(e, leader.n, leader.start, EMOTE_SOLO, -1, 0);
      return RESULT_OK;
    }
    const def = emoteOf(n);
    if (!def || !def.name || !this.ctx.world.anim.emotes[n]) return RESULT_INVALID;
    if (!this.free(e, def)) return RESULT_DENIED;
    this.lastAt.set(e, tick);
    if (!def.pair) {
      this.begin(e, n, tick, EMOTE_SOLO, -1, 0);
      return RESULT_OK;
    }
    // A pair: an answer to an invite begins it; anything else is an invite.
    if (target < 0 || target === e || (ents.flags[target]! & (F_ALIVE | F_PLAYER)) !== (F_ALIVE | F_PLAYER)) return RESULT_INVALID;
    if (this.distance(e, target) > INVITE_RANGE) return RESULT_FAR;
    if (this.rooted(target)) return RESULT_DENIED;
    const asked = this.invites.get(e);
    if (asked && asked.from === target && asked.until > tick && ents.gen[target] === asked.gen) {
      const theirs = emoteOf(asked.n)!;
      if (n === asked.n || theirs.pair?.with === def.id) {
        this.invites.delete(e);
        return this.pair(target, asked.n, e) ? RESULT_OK : RESULT_DENIED;
      }
    }
    if (!this.free(target, def)) return RESULT_DENIED;
    this.invites.set(target, { from: e, gen: ents.gen[e]!, n, until: tick + INVITE_TICKS });
    const them = this.clientOf(target), me = this.clientOf(e);
    if (them) this.ctx.game.sendText(them, TEXT_NOTICE, `${me?.name || "Someone"} would like a ${def.name.toLowerCase()} with you: emote ${EMOTES[EMOTE_NUMBER.get(def.pair.with)! - 1]!.id} back to them to join in`);
    return RESULT_OK;
  }

  /** An engine cue plays one cycle on a free body, for a repair or a teleport. */
  cue(e: number, n: number): boolean {
    const def = emoteOf(n);
    if (this.playing.has(e) || !def || def.loop || def.chain || !this.ctx.world.anim.emotes[n] || !this.free(e, def)) return false;
    this.begin(e, n, this.ctx.world.tick, EMOTE_SOLO, -1, 0);
    return true;
  }

  /** Ends what `e` plays, and its partner's. */
  stop(e: number): void {
    const p = this.playing.get(e);
    if (!p) return;
    this.playing.delete(e);
    if (this.ctx.world.ents.gen[e] === p.gen) {
      this.ctx.world.ents.emote[e] = 0;
      if (emoteOf(p.n)?.chain || emoteOf(p.n)?.bedTravel) this.ctx.rootChanged(e);
    }
    if (p.partner >= 0 && this.playing.get(p.partner)?.partner === e) this.stop(p.partner);
  }

  /** Each tick, after movement: ends what may no longer play, and holds a pair facing each other. */
  step(): void {
    const world = this.ctx.world, ents = world.ents, tick = world.tick;
    for (const [to, i] of this.invites) if (i.until <= tick) this.invites.delete(to);
    const playing = this.walk;
    playing.length = 0;
    for (const p of this.playing.values()) playing.push(p);
    for (let k = 0, n = playing.length; k < n; k++) {
      const p = playing[k]!;
      const e = p.e;
      const def = emoteOf(p.n)!;
      if (ents.gen[e] !== p.gen || !this.free(e, def, true)) {
        this.stop(e);
        continue;
      }
      if (def.chain) {
        const c = this.clientOf(e);
        if (p.leaving || (c && (c.heldX || c.heldZ || c.heldButtons & (BTN_JUMP | BTN_PRONE | BTN_CROUCH | BTN_PRIMARY | BTN_MELEE | BTN_SECONDARY | BTN_RELOAD)))) this.exitChain(e);
        ents.yaw[e] = p.yaw;
        if (!p.leaving && def.chain.phase === "hold" && tick - p.start >= 60_000) {
          p.start += 30_000;
          this.tell(e, p.n, p.start, EMOTE_SOLO);
        }
        if (tick >= p.end && def.chain.phase === "enter") {
          const next = p.leaving ? CHAINS[def.chain.family].exit : p.next!;
          this.begin(e, next, p.end, EMOTE_SOLO, -1, p.yaw);
        } else if (tick >= p.end) this.stop(e);
        continue;
      }
      if (tick > p.end) {
        this.stop(e);
        continue;
      }
      if (p.partner >= 0 && ents.yaw[e] !== p.yaw) ents.yaw[e] = p.yaw;
    }
    playing.length = 0;
  }

  // --- Within -------------------------------------------------------------------------------------------------------

  /** Whether `e` may play `def` now: alive, on the ground, not swimming, riding, carrying or acting; still, unless it may move. */
  private free(e: number, def: EmoteDef, playing = false): boolean {
    const ents = this.ctx.world.ents;
    if ((ents.flags[e]! & (F_ALIVE | F_GROUNDED)) !== (F_ALIVE | F_GROUNDED)) return false;
    if ((ents.flags[e]! & F_PLAYER) === 0 && !this.people.has(e)) return false;
    if (ents.mode[e] !== MODE_WALK || ents.seat[e] !== 0 || ents.stance[e] === STANCE_PRONE || ents.hold[e] === HOLD_CARRY) return false;
    if (ents.act[e] !== ACT_NONE || (ents.cue[e]! & (CUE_DOWN | CUE_DEAD | CUE_OUT)) !== 0) return false;
    const react = reactKind(ents.react[e]!);
    if (react === REACT_FALL || react === REACT_RISE) return false;
    if (!def.moving && !(playing && def.chain)) {
      const speed = Math.sqrt(ents.vx[e]! * ents.vx[e]! + ents.vz[e]! * ents.vz[e]!);
      if (speed > (playing ? 0.6 : 0.3)) return false;
    }
    return true;
  }

  private begin(e: number, n: number, start: number, role: number, partner: number, yaw: number): Playing {
    const ents = this.ctx.world.ents;
    const def = emoteOf(n)!;
    const clip = this.ctx.world.anim.emotes[n]!;
    const end = def.loop ? (def.seconds > 0 ? start + def.seconds * 30 : Infinity) : start + clip.frames;
    const p = { e, gen: ents.gen[e]!, n, start, end, partner, yaw };
    this.playing.set(e, p);
    this.tell(e, n, start, role);
    this.played++;
    return p;
  }

  /** A long rest advances its 16-bit stamp before the clock wraps. */
  private tell(e: number, n: number, start: number, role: number): void {
    const st = this.st;
    st.emote = n;
    st.emoteStart = start & 0xffff;
    st.emoteRole = role;
    st.emoteMirror = false;
    this.ctx.world.ents.emote[e] = st.packEmote();
    this.ctx.world.history.emoted(e);
  }

  /** Stands the two face to face about the point between them, `apart` metres, and begins both on one tick. */
  private pair(a: number, n: number, b: number): boolean {
    const world = this.ctx.world, ents = world.ents;
    const def = emoteOf(n)!;
    const other = EMOTE_NUMBER.get(def.pair!.with) ?? n;
    const [ax, az, bx, bz] = [ents.x[a]!, ents.z[a]!, ents.x[b]!, ents.z[b]!];
    let dx = bx - ax, dz = bz - az;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < 1e-3) (dx = 0), (dz = 1);
    else (dx /= d), (dz /= d);
    const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
    const half = def.pair!.apart / 2;
    const spots: [number, number, number][] = [[a, mx - dx * half, mz - dz * half], [b, mx + dx * half, mz + dz * half]];
    for (const [e, x, z] of spots) {
      const p = world.reg.move[ents.kind[e]!]!;
      const y = groundUnder(world.hf, x, z, p.radius);
      if (!placeFree(world, x, y, z, p.radius, p.height) || shellBetween(world, ents.x[e]!, ents.y[e]!, ents.z[e]!, x, y, z, p.radius, p.height, ents.team[e]!)) return false;
    }
    for (const [e, x, z] of spots) {
      const p = world.reg.move[ents.kind[e]!]!;
      ents.setPosition(e, x, groundUnder(world.hf, x, z, p.radius), z);
      world.history.discontinuity(e);
      ents.vx[e] = ents.vz[e] = 0;
    }
    // Each faces the other: a body's +Z is (sin yaw, cos yaw).
    const units = (rad: number): number => Math.round((rad / TAU) * 65536) & 0xffff;
    const yawA = units(detAtan2(dx, dz)), yawB = units(detAtan2(-dx, -dz));
    ents.yaw[a] = yawA;
    ents.yaw[b] = yawB;
    const start = world.tick + 1;
    this.begin(a, n, start, EMOTE_LEAD, b, yawA);
    this.begin(b, other, start, EMOTE_PARTNER, a, yawB);
    this.paired++;
    return true;
  }

  private distance(a: number, b: number): number {
    const ents = this.ctx.world.ents;
    const dx = ents.x[a]! - ents.x[b]!, dz = ents.z[a]! - ents.z[b]!;
    return Math.sqrt(dx * dx + dz * dz);
  }

  private clientOf(e: number): Client | null {
    for (const c of this.ctx.game.clients) if (c && c.ent === e) return c;
    return null;
  }
}
