// Use only a pad pair the survivor marked safe. The module owns discovery, access and the charge.
import { TICK_RATE } from "../shared/coords.ts";
import { RESULT_OK } from "../shared/net/protocol.ts";
import { F_GROUNDED } from "../shared/sim/entities.ts";
import { castWorld, HIT_STRUCTURE } from "../shared/world/ray.ts";
import type { Devices, PadTrip } from "./devices.ts";
import type { Client } from "./game.ts";
import type { Lead } from "./led.ts";
import type { RideContext } from "./led-rides.ts";

type Pad = NonNullable<ReturnType<Devices["pad"]>>;
interface Spot { x: number; z: number }
export interface KnownPad {
  pid: number;
  team: number;
  tribe: boolean;
  here: boolean;
  name: string;
  ready: boolean;
  metres?: number;
}

const distance = (a: Spot, b: Spot) => Math.hypot(b.x - a.x, b.z - a.z);

export function knownPads(ctx: RideContext, c: Client): KnownPad[] {
  const me = ctx.records.byPid.get(c.pid);
  if (!me || c.ent < 0 || c.closed || me.dead || me.out) return [];
  const pads = [...ctx.devices.pads(me)], engine = ctx.teleports();
  const here = pads.find(p => engine.stands(c.ent, p.pid));
  return pads.map(p => {
    const metres = here && distance(here, p);
    return {
      pid: p.pid, team: p.team, name: p.name || "Large teleporter", here: p === here,
      tribe: ctx.world.trust.sameTribe(p.team, me.team), ready: p.ready && !engine.busy(p.pid),
      metres: metres === undefined ? undefined : metres < 1000 ? Math.round(metres) : Math.round(metres / 100) * 100,
    };
  });
}

// Estimate the time spent exposed on each walking leg. The walker still proves the actual route.
function cost(ctx: RideContext, c: Client, a: Spot, b: Spot, fly: boolean, seconds: number): number {
  if (ctx.unsafe(c, a.x, a.z, b.x, b.z, false)) return Infinity;
  const d = distance(a, b);
  if (fly || d < 1) return seconds;
  const { world } = ctx, { hf } = world;
  const steps = Math.min(48, Math.ceil(d / 4));
  const dx = (b.x - a.x) / d, dz = (b.z - a.z) / d, y = hf.heightAt(a.x, a.z);
  let last = y;
  for (let i = 1; i <= steps; i++) {
    const x = a.x + dx * i * d / steps, z = a.z + dz * i * d / steps;
    const h = hf.heightAt(x, z);
    if (hf.waterAt(x, z) > h + 0.5 || Math.abs(h - last) > d / steps) return seconds + 30;
    last = h;
  }
  return seconds + (castWorld(world, a.x, y + 1, a.z, dx, 0, dz, Math.min(160, d), true) === HIT_STRUCTURE ? 18 : 0);
}

/** The most a way by the pads may take when the straight way is blocked: this many times the straight way's time, and these seconds more. */
const DETOUR_MOST = 4, DETOUR_SPARE = 120;

export function choosePads(ctx: RideContext, l: Lead, direct: number, flying: boolean, blocked: boolean): LedTeleport | null {
  const { c, e } = l, { ents, reg } = ctx.world, policy = ctx.policy(c);
  if (!policy.teleport || policy.pads.length < 2 || !ctx.free(c) || !(ents.flags[e]! & F_GROUNDED) || ctx.teleports().travelling(c.pid)) return null;
  const me = ctx.records.byPid.get(c.pid);
  if (!me) return null;
  const start = { x: ents.x[e]!, z: ents.z[e]! }, end = { x: l.gx, z: l.gz };
  const speed = reg.tamedMove[ents.kind[e]!]!.walkSpeed;
  const ways = [];
  for (const mark of policy.pads) {
    const p = ctx.devices.pad(me, mark.pid);
    if (!p?.ready || p.team !== mark.team || ctx.teleports().busy(p.pid) || ctx.unsafe(c, p.x, p.z, p.x, p.z, false)) continue;
    const from = ctx.teleports().stands(e, p.pid) ? 0 : cost(ctx, c, start, p, false, distance(start, p) / speed);
    const to = cost(ctx, c, p, end, false, distance(p, end) / speed);
    ways.push({ p, from, to });
  }
  // A way that is blocked, or has a threat on it, may still be had by the pads, but not at any price. A threat across
  // the last 465 m home once sent a survivor in a flying suit to a pad two kilometres the other way, by a route counted
  // at 23 minutes: longer under that threat than the leg it was meant to spare him.
  const limit = direct * DETOUR_MOST + DETOUR_SPARE;
  let best = blocked ? limit : Math.min(limit, cost(ctx, c, start, end, flying, direct));
  let pair: [Pad, Pad] | null = null;
  for (const a of ways) for (const b of ways) {
    if (a === b || l.failedPads.size && l.failedPads.has(a.p.pid + "/" + b.p.pid)) continue;
    const via = a.from + b.to + a.p.chargeTicks / TICK_RATE + 1;
    if (via >= best) continue;
    pair = [a.p, b.p];
    best = via;
  }
  return pair && new LedTeleport(ctx, l, pair[0], pair[1], best);
}

export class LedTeleport implements PadTrip {
  readonly from: number;
  readonly to: number;
  readonly goal: Spot;
  readonly seconds: number;
  private readonly a: Pad;
  private readonly b: Pad;
  private readonly ctx: RideContext;
  private readonly l: Lead;
  private readonly y: number;
  private readonly fly: boolean;
  private readonly reach: number;
  private queued = -1;

  constructor(ctx: RideContext, l: Lead, a: Pad, b: Pad, seconds: number) {
    this.seconds = seconds;
    this.ctx = ctx;
    this.l = l;
    this.a = a;
    this.b = b;
    this.from = a.pid;
    this.to = b.pid;
    this.goal = { x: l.gx, z: l.gz };
    this.y = l.gy;
    this.reach = l.reach;
    this.fly = l.fly;
  }

  approach(): void {
    const l = this.l;
    l.gx = this.a.x;
    l.gy = NaN;
    l.gz = this.a.z;
    l.fly = false;
    l.reach = 1.5;
  }

  valid(): boolean {
    const { l, ctx } = this, { c, e } = l, { ents } = ctx.world;
    if (l.pad !== this || c.led !== l.keys || !ctx.free(c) || c.ent !== e || ents.gen[e] !== l.gen || c.closed) return false;
    const policy = ctx.policy(c);
    if (!policy.teleport) return false;
    for (const p of [this.a, this.b]) {
      const d = ctx.devices.byId.get(p.pid);
      if (!d || d.ref !== p.ref || d.team !== p.team || !policy.pads.some(m => m.pid === p.pid && m.team === d.team) ||
          ctx.unsafe(c, p.x, p.z, p.x, p.z, false)) return false;
    }
    if (ctx.unsafe(c, this.b.x, this.b.z, this.goal.x, this.goal.z, false)) return false;
    return this.queued < 0 ? !ctx.unsafe(c, ents.x[e]!, ents.z[e]!, this.a.x, this.a.z, false) : ctx.teleports().stands(e, this.from);
  }

  turn(): "walk" | "wait" | "done" | "retry" {
    const { l, ctx } = this, { c, e } = l, { tick, ents } = ctx.world, engine = ctx.teleports();
    if (this.queued >= 0) {
      if (tick > this.queued && !engine.travelling(c.pid)) return engine.stands(e, this.to) ? "done" : "retry";
      return this.valid() ? "wait" : "retry";
    }
    if (engine.stands(e, this.from) && (ents.flags[e]! & F_GROUNDED)) {
      if (!this.valid() || engine.travelling(c.pid)) return "retry";
      this.queued = tick;
      return ctx.build.padTrip(c, this.a.ref, this) === RESULT_OK ? "wait" : "retry";
    }
    if ((tick + e) % TICK_RATE === 0) {
      const me = ctx.records.byPid.get(c.pid);
      if (!me || !this.valid() || engine.busy(this.from) || engine.busy(this.to) ||
          !ctx.devices.pad(me, this.from)?.ready || !ctx.devices.pad(me, this.to)?.ready) return "retry";
    }
    return "walk";
  }

  restore(): void {
    const { l } = this;
    l.pad = null;
    if (this.queued >= 0) this.ctx.teleports().cancelSolo(l.c.pid, this.from, this.to);
    l.gx = this.goal.x;
    l.gy = this.y;
    l.gz = this.goal.z;
    l.fly = this.fly;
    l.reach = this.reach;
  }
}
