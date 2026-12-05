// The view from the sky of one seated at a desk (CMD_EYE): an eye straight above a place anywhere on the map, while the
// tribe has signal at the desk and its dish lets the survivor look (the uplink module's `uplink.view`). It is an eye
// source (server/remote-eye.ts) that looks down, so what it is sent of strangers is held to the sky rule
// (server/may-see.ts): what stands in the open, no names.
//
// A close eye (a picture 400 m high or less, off past 448 m) brings bodies and rows at its centre once that centre has
// stayed in one chunk half a second; a wide one, or one over the body's own square, only moves the far feed and field
// rows. The body's own chunks stay current throughout. A jump goes once in two seconds; between, the centre pans toward
// the place asked, a chunk in six ticks at most. The eye is dropped the tick anything that let it open no longer holds,
// and never comes back by itself.

import { CHUNK_SIZE, STRUCT_UNITS, chunkAt, chunkCx, chunkCz } from "../shared/coords.ts";
import type { BitReader } from "../shared/net/codec.ts";
import {
  EYE_ACQUIRING, EYE_ASKED, EYE_BODIES_OFF, EYE_BODIES_ON, EYE_CLOSED, EYE_HARMED, EYE_LEAST, EYE_LIMIT, EYE_LIVE, EYE_REFUSED,
  EYE_SEAT, EYE_SIGNAL, EYE_TRIBE, EYE_WIDE, writeEye, type EyeState,
} from "../shared/net/eye.ts";
import { CMD_EYE, OWN_EYE, RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_FULL, RESULT_INVALID, RESULT_OK, RESULT_RATE, SESSION_ALIVE, TEXT_NOTICE } from "../shared/net/protocol.ts";
import { V_HEALTH } from "../shared/sim/vitals.ts";
import type { EventData } from "./api/module.ts";
import type { Coverage } from "./coverage.ts";
import type { Client, GameServer } from "./game.ts";
import type { SkySight } from "./may-see.ts";
import type { Records } from "./records.ts";
import type { EyeSource } from "./remote-eye.ts";
import type { ServerWorld } from "./world.ts";

/** Ticks between jumps; ticks a pan takes over a chunk at most; ticks the centre stays in a chunk before bodies come there. */
export const EYE_JUMP_TICKS = 60;
export const EYE_PAN_TICKS = 6;
export const EYE_STILL_TICKS = 15;
/**
 * Ticks a foreign tribe's eyes are sent a base, in all, before its tribe is told; ticks before that base is told again; and
 * ticks between looks for who is watched.
 */
export const EYE_WATCHED_TICKS = 30 * 30;
export const EYE_NOTICE_TICKS = 10 * 60 * 30;
const WATCH_EVERY = 15;
/** Metres the centre moves before the client is told again where it is. */
const TELL_MOVE = 4;
/** Metres over a point an event is asked about the sky from: clear of the ground it lies on. */
const EVENT_UP = 0.2;
/** Health a tick may lose to rounding and still count as unharmed. */
const UNHARMED = 1e-6;
/** What the uplink module answers when it says nothing: its rows' defaults. */
const DEFAULT_MOST = 16;

export interface SkyEyeContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly coverage: Coverage;
  readonly sky: SkySight;
  /** Holds a chunk awake within the gazes' cap, and lets it go (server/gaze.ts). */
  hold(chunk: number): boolean;
  letGo(chunk: number): void;
  /** Writes a line to a tribe's log. */
  log(team: number, text: string): void;
}

/** One session's eye. */
interface Eye {
  readonly pid: number;
  readonly team: number;
  readonly desk: number;
  deskX: number;
  deskZ: number;
  /** Where it is asked to look, and the centre as it moves there. */
  tx: number;
  tz: number;
  x: number;
  z: number;
  f: number;
  /** Bodies at the eye are wanted: the picture is close (with hysteresis). */
  close: boolean;
  jumpAt: number;
  /** The centre's chunk, and the tick it came into it. */
  chunk: number;
  cameAt: number;
  /** The chunk bodies and rows are sent round, or undefined; and the place it was taken at. */
  held: number | undefined;
  hx: number;
  hz: number;
  health: number;
  /** What the module said at the last ask. */
  ask: EventData;
  /** The chunks it holds awake, round `wokeAt` (-1 for none). */
  woke: number[];
  wokeAt: number;
}

/** How long one tribe's eyes have been sent one base: ticks in all, and the tick it was last sent. */
interface Watch {
  ticks: number;
  last: number;
}

/** What a session was last told of its eye, and a serial that changes with it. */
interface Told {
  serial: number;
  readonly state: EyeState;
}

export class SkyEyes {
  private readonly ctx: SkyEyeContext;
  private readonly eyes = new Map<Client, Eye>();
  private readonly told = new WeakMap<Client, Told>();
  /** Where each session's last eye was and when it last jumped, so closing and opening again is no quicker jump. */
  private readonly left = new WeakMap<Client, { at: number; x: number; z: number }>();
  /** By base gid, the tick its tribe was last told a far eye watched it. */
  private readonly noticed = new Map<number, number>();
  /** By the watching tribe, then by base gid, how long its eyes have been sent the base. */
  private readonly watching = new Map<number, Map<number, Watch>>();
  private most = DEFAULT_MOST;
  /** Eyes by tribe, made again each tick. */
  private readonly counts = new Map<number, number>();
  /** The desk a session's survivor sits at, a structure's ref, or -1 (server/rest.ts seatedAt); the host sets it. */
  operating: (c: Client) => number = () => -1;
  /** For the bench and the tests: asks of the module, jumps, pans clamped, eyes dropped. */
  readonly stats = { asks: 0, jumps: 0, rated: 0, dropped: 0 };

  readonly source: EyeSource = {
    name: "sky",
    chunk: (c) => this.eyes.get(c)?.held,
    eye: (c) => {
      const e = this.eyes.get(c)!;
      const x = e.held === undefined ? e.x : e.hx, z = e.held === undefined ? e.z : e.hz;
      return { x, y: this.ctx.world.hf.heightAt(x, z) + 2, z, yaw: 0, pitch: -Math.PI / 2 };
    },
    input: () => false,
    keepBody: true,
    sky: true,
    feeds: true,
    details: false,
    named: (c) => this.eyes.get(c)?.ask.names === true,
    reach: (c) => this.reach(c),
    sees: (c, x, y, z) => this.sees(c, x, y, z),
  };

  constructor(ctx: SkyEyeContext) {
    this.ctx = ctx;
    const { game } = ctx;
    game.handle(CMD_EYE, (c, r) => this.command(c, r));
    game.sessions.onPresence.on((c) => void (c.closed && this.close(c, EYE_SEAT)));
    game.sessions.onRelink.on((c) => this.close(c, EYE_SEAT));
    game.sessions.onExit.on((c) => this.close(c, EYE_SEAT));
    game.sessions.onBodyGone.on((c) => this.close(c, EYE_SEAT));
    game.own.add<number>({
      kind: OWN_EYE,
      unsent: 0,
      version: (c) => this.told.get(c)?.serial ?? 0,
      write: (w, c) => writeEye(w, this.told.get(c)!.state),
    });
  }

  /** The eyes open now. */
  get count(): number {
    return this.eyes.size;
  }

  /** `c`'s eye as it was last told, closed where it has none. */
  stateOf(c: Client): Readonly<EyeState> {
    return this.told.get(c)?.state ?? { state: EYE_CLOSED, x: 0, z: 0, f: 0, why: EYE_ASKED };
  }

  /** The record `pid`'s survivor was harmed: its eye goes. */
  harmed(pid: number): void {
    for (const c of this.eyes.keys()) if (c.pid === pid) this.close(c, EYE_HARMED);
  }

  /** CMD_EYE. Never throws: what cannot be read or done is a result. */
  private command(c: Client, r: BitReader): number {
    const x = r.f32(), z = r.f32(), f = r.u16();
    if (r.overflow) return RESULT_INVALID;
    if (f === 0) {
      this.close(c, EYE_ASKED);
      return RESULT_OK;
    }
    const hf = this.ctx.world.hf;
    if (!Number.isFinite(x) || !Number.isFinite(z) || x < 0 || z < 0 || x >= hf.sizeX || z >= hf.sizeZ) return RESULT_INVALID;
    const was = this.eyes.get(c);
    if (was) {
      was.f = Math.max(EYE_LEAST, f);
      if (Math.hypot(x - was.x, z - was.z) <= CHUNK_SIZE) {
        [was.tx, was.tz] = [x, z];
        return RESULT_OK;
      }
      const tick = this.ctx.world.tick;
      if (tick - was.jumpAt < EYE_JUMP_TICKS) {
        // Too soon to jump: the centre pans there.
        [was.tx, was.tz] = [x, z];
        this.stats.rated++;
        return RESULT_RATE;
      }
      this.jump(was, x, z, tick);
      return RESULT_OK;
    }
    return this.open(c, x, z, Math.max(EYE_LEAST, f));
  }

  /** A new eye over (x, z), if `c` may have one. */
  private open(c: Client, x: number, z: number, f: number): number {
    const { world, records, coverage, game } = this.ctx;
    const holder = game.eyes.holder(c);
    if (holder && holder !== this.source) return RESULT_BUSY;
    const rec = records.byPid.get(c.pid);
    const desk = this.operating(c);
    if (!rec || !this.alive(c) || desk < 0) return RESULT_DENIED;
    const at = this.deskAt(desk);
    if (!at) return RESULT_DENIED;
    const team = rec.team;
    const dish = coverage.linkOf(team, at.x, at.z);
    if (dish === 0) return RESULT_FAR;
    const ask = this.ask(c, team, dish, at.x, at.z);
    const why = this.ctx.coverage.ask("view", ask);
    if (why !== "") {
      game.sendText(c, TEXT_NOTICE, why);
      return RESULT_DENIED;
    }
    this.most = typeof ask.most === "number" ? ask.most : DEFAULT_MOST;
    if (this.eyes.size >= this.most || this.teamEyes(team) >= coverage.reaching(team)) return RESULT_FULL;
    const tick = world.tick;
    // Too soon after the last eye's jump: this one opens where that one was and pans there.
    const was = this.left.get(c);
    const soon = was !== undefined && tick - was.at < EYE_JUMP_TICKS && Math.hypot(x - was.x, z - was.z) > CHUNK_SIZE;
    const ox = soon ? was.x : x, oz = soon ? was.z : z;
    const chunk = chunkAt(world.dims, ox, oz);
    const e: Eye = {
      pid: c.pid, team, desk, deskX: at.x, deskZ: at.z, tx: x, tz: z, x: ox, z: oz, f, close: f <= EYE_BODIES_ON, jumpAt: soon ? was.at : tick,
      chunk, cameAt: tick, held: undefined, hx: ox, hz: oz, health: rec.vitals?.at(V_HEALTH, tick) ?? 0, ask, woke: [], wokeAt: -1,
    };
    if (game.eyes.claim(c, this.source) !== null) return RESULT_BUSY;
    this.eyes.set(c, e);
    this.stats.jumps++;
    this.tell(c, e);
    if (!soon) return RESULT_OK;
    this.stats.rated++;
    return RESULT_RATE;
  }

  private jump(e: Eye, x: number, z: number, tick: number): void {
    [e.tx, e.tz, e.x, e.z] = [x, z, x, z];
    e.jumpAt = tick;
    e.chunk = chunkAt(this.ctx.world.dims, x, z);
    e.cameAt = tick;
    e.held = undefined;
    this.stats.jumps++;
  }

  /** Whether `c`'s survivor is in the world, alive and on its feet. */
  private alive(c: Client): boolean {
    const rec = this.ctx.records.byPid.get(c.pid);
    return c.active && !c.closed && c.state === SESSION_ALIVE && c.ent >= 0 && !!rec && !rec.out && !rec.dead && !this.ctx.game.players.isDown(c.ent);
  }

  /** Where the desk at `ref` stands, or null once it is gone. */
  private deskAt(ref: number): { x: number; z: number } | null {
    const t = this.ctx.world.structs.chunks[Math.floor(ref / 65536)], slot = ref & 0xffff;
    return t && slot < t.high && t.kind[slot] !== 0 ? { x: t.x[slot]!, z: t.z[slot]! } : null;
  }

  /** What the dish's module is asked of whether `c` may look through it; it writes its answers into it. */
  private ask(c: Client, team: number, dish: number, x: number, z: number): EventData {
    this.stats.asks++;
    return { pid: c.pid, device: dish, team, x, z, helmet: false };
  }

  private teamEyes(team: number): number {
    let n = 0;
    for (const e of this.eyes.values()) if (e.team === team) n++;
    return n;
  }

  /** Why `c`'s eye may not stay open, or -1 where it may. */
  private refused(c: Client, e: Eye, tick: number): number {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec || !this.alive(c) || this.operating(c) !== e.desk) return EYE_SEAT;
    const at = this.deskAt(e.desk);
    if (!at) return EYE_SEAT;
    if (rec.team !== e.team) return EYE_TRIBE;
    const health = rec.vitals?.at(V_HEALTH, tick) ?? 0;
    if (health < e.health - UNHARMED) return EYE_HARMED;
    e.health = health;
    [e.deskX, e.deskZ] = [at.x, at.z];
    const dish = this.ctx.coverage.linkOf(e.team, at.x, at.z);
    if (dish === 0) return EYE_SIGNAL;
    e.ask = this.ask(c, e.team, dish, at.x, at.z);
    if (this.ctx.coverage.ask("view", e.ask) !== "") return EYE_REFUSED;
    if (typeof e.ask.most === "number") this.most = e.ask.most;
    return -1;
  }

  step(tick: number): void {
    if (this.eyes.size === 0) return;
    for (const [c, e] of this.eyes) {
      const why = this.refused(c, e, tick);
      if (why >= 0) this.close(c, why);
    }
    this.limit();
    const dims = this.ctx.world.dims;
    for (const [c, e] of this.eyes) {
      // The centre pans toward where it was asked, a chunk in EYE_PAN_TICKS at most.
      const dx = e.tx - e.x, dz = e.tz - e.z, d = Math.hypot(dx, dz), most = CHUNK_SIZE / EYE_PAN_TICKS;
      if (d > 0) {
        const k = Math.min(1, most / d);
        [e.x, e.z] = [e.x + dx * k, e.z + dz * k];
      }
      const chunk = chunkAt(dims, e.x, e.z);
      if (chunk !== e.chunk) [e.chunk, e.cameAt] = [chunk, tick];
      if (e.close && e.f > EYE_BODIES_OFF) e.close = false;
      else if (!e.close && e.f <= EYE_BODIES_ON) e.close = true;
      const home = Math.abs(chunkCx(dims, chunk) - chunkCx(dims, c.chunk)) <= 1 && Math.abs(chunkCz(dims, chunk) - chunkCz(dims, c.chunk)) <= 1;
      if (!e.close || home) e.held = undefined;
      else if (tick - e.cameAt >= EYE_STILL_TICKS && e.held !== chunk) [e.held, e.hx, e.hz] = [chunk, e.x, e.z];
      this.wake(e, e.ask.wakes !== false ? e.held : undefined);
      this.tell(c, e);
    }
    if (tick % WATCH_EVERY === 0) this.watched(tick);
  }

  /** Past the server's count, or a tribe's dishes, the newest eyes go. */
  private limit(): void {
    if (this.eyes.size > this.most) {
      const list = [...this.eyes.keys()];
      for (let i = list.length - 1; i >= 0 && this.eyes.size > this.most; i--) this.close(list[i]!, EYE_LIMIT);
    }
    const counts = this.counts;
    counts.clear();
    for (const e of this.eyes.values()) counts.set(e.team, (counts.get(e.team) ?? 0) + 1);
    for (const [team, n] of counts) {
      let over = n - this.ctx.coverage.reaching(team);
      if (over <= 0) continue;
      for (const c of [...this.eyes.keys()].reverse()) {
        if (over === 0) break;
        if (this.eyes.get(c)!.team !== team) continue;
        this.close(c, EYE_LIMIT);
        over--;
      }
    }
  }

  /** Holds the 3x3 chunks round `chunk` awake for `e`, and lets go of those it held before. */
  private wake(e: Eye, chunk: number | undefined): void {
    const want = chunk ?? -1;
    if (e.wokeAt === want) return;
    for (const k of e.woke) this.ctx.letGo(k);
    e.woke.length = 0;
    e.wokeAt = want;
    if (chunk === undefined) return;
    const dims = this.ctx.world.dims, cx = chunkCx(dims, chunk), cz = chunkCz(dims, chunk);
    for (let z = Math.max(0, cz - 1); z <= Math.min(dims.chunksZ - 1, cz + 1); z++) {
      for (let x = Math.max(0, cx - 1); x <= Math.min(dims.chunksX - 1, cx + 1); x++) {
        const k = z * dims.chunksX + x;
        if (this.ctx.hold(k)) e.woke.push(k);
      }
    }
  }

  /**
   * Each base of another tribe in the square an eye is sent bodies and rows from counts the ticks since the last look
   * toward its tribe being told. A tribe's eyes count once, a jump away does not start the count again, and a base unsent
   * for EYE_WATCHED_TICKS starts it again. Told at EYE_WATCHED_TICKS, once in EYE_NOTICE_TICKS a base.
   */
  private watched(tick: number): void {
    const { world, game } = this.ctx, dims = world.dims, r = Math.max(game.opts.entityRadius, game.opts.structRadius);
    for (const e of this.eyes.values()) {
      if (e.held === undefined || e.ask.notice === false) continue;
      let mine = this.watching.get(e.team);
      if (!mine) this.watching.set(e.team, (mine = new Map()));
      const cx = chunkCx(dims, e.held), cz = chunkCz(dims, e.held);
      for (let z = Math.max(0, cz - r); z <= Math.min(dims.chunksZ - 1, cz + r); z++) {
        for (let x = Math.max(0, cx - r); x <= Math.min(dims.chunksX - 1, cx + r); x++) {
          for (const f of world.structs.frames.listed(z * dims.chunksX + x)) {
            if (f.team === 0 || world.trust.maySeeInside(e.team, f.team)) continue;
            let w = mine.get(f.gid);
            if (w?.last === tick) continue;
            if (!w || tick - w.last > EYE_WATCHED_TICKS) mine.set(f.gid, (w = { ticks: 0, last: tick }));
            w.ticks += WATCH_EVERY;
            w.last = tick;
            if (w.ticks < EYE_WATCHED_TICKS) continue;
            w.ticks = 0;
            const told = this.noticed.get(f.gid);
            if (told !== undefined && tick - told < EYE_NOTICE_TICKS) continue;
            this.noticed.set(f.gid, tick);
            this.ctx.log(f.team, `A far eye watched your base at ${Math.round(f.ox / STRUCT_UNITS)}, ${Math.round(f.oz / STRUCT_UNITS)} from the sky.`);
          }
        }
      }
    }
    // What no eye was sent lately is forgotten.
    for (const [team, mine] of this.watching) {
      for (const [gid, w] of mine) if (tick - w.last > EYE_WATCHED_TICKS) mine.delete(gid);
      if (mine.size === 0) this.watching.delete(team);
    }
    for (const [gid, told] of this.noticed) if (tick - told >= EYE_NOTICE_TICKS) this.noticed.delete(gid);
  }

  /** Whether an event at (x, y, z) shows to `c`'s eye: inside the square its bodies are sent from, under open sky. */
  private sees(c: Client, x: number, y: number, z: number): boolean {
    const e = this.eyes.get(c);
    if (!e || e.held === undefined) return false;
    const dims = this.ctx.world.dims, r = this.ctx.game.opts.entityRadius;
    const at = chunkAt(dims, x, z);
    if (Math.abs(chunkCx(dims, at) - chunkCx(dims, e.held)) > r || Math.abs(chunkCz(dims, at) - chunkCz(dims, e.held)) > r) return false;
    return this.ctx.sky.skyOpenAt(x, y + EVENT_UP, z);
  }

  /** Metres each way from the eye it looks at: its bodies' square, or the picture's height where that is more (a wide aspect). */
  private reach(c: Client): number {
    const e = this.eyes.get(c);
    return e ? Math.max(e.f, (this.ctx.game.opts.entityRadius + 0.5) * CHUNK_SIZE) : 0;
  }

  /** The eye's state for its client, told again where it changed. */
  private tell(c: Client, e: Eye | null, why = EYE_ASKED): void {
    let t = this.told.get(c);
    if (!t) this.told.set(c, (t = { serial: 0, state: { state: EYE_CLOSED, x: 0, z: 0, f: 0, why: EYE_ASKED } }));
    const s = t.state;
    const state = !e ? EYE_CLOSED : !e.close ? EYE_WIDE : e.held !== undefined || this.nearBody(c, e) ? EYE_LIVE : EYE_ACQUIRING;
    if (state === EYE_CLOSED) {
      if (s.state === EYE_CLOSED && s.why === why) return;
      [s.state, s.why] = [state, why];
    } else {
      const moved = Math.hypot(e!.x - s.x, e!.z - s.z) >= TELL_MOVE || (e!.x === e!.tx && e!.z === e!.tz && (s.x !== e!.x || s.z !== e!.z));
      if (s.state === state && s.f === e!.f && !moved) return;
      [s.state, s.x, s.z, s.f] = [state, e!.x, e!.z, e!.f];
    }
    t.serial++;
  }

  private nearBody(c: Client, e: Eye): boolean {
    const dims = this.ctx.world.dims, at = chunkAt(dims, e.x, e.z);
    return e.close && Math.abs(chunkCx(dims, at) - chunkCx(dims, c.chunk)) <= 1 && Math.abs(chunkCz(dims, at) - chunkCz(dims, c.chunk)) <= 1;
  }

  /** `c`'s eye goes home, for `why`. */
  close(c: Client, why: number): void {
    const e = this.eyes.get(c);
    if (!e) return;
    this.eyes.delete(c);
    this.left.set(c, { at: e.jumpAt, x: e.x, z: e.z });
    this.wake(e, undefined);
    this.ctx.game.eyes.release(c, this.source);
    if (why !== EYE_ASKED) this.stats.dropped++;
    this.tell(c, null, why);
  }
}
