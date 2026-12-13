// The pilot presses the rider's keys. Only the normal player step moves the tame and spends its stamina.
import { TICK_RATE } from "../shared/coords.ts";
import { CreatureCraft, SEEK } from "../shared/flight/creature.ts";
import { flyTo, landing, type Landing } from "../shared/flight/creature-route.ts";
import { BTN_JUMP, MODE_WALK, STAMINA_UNITS, type MoveParams } from "../shared/sim/character.ts";
import { F_GROUNDED } from "../shared/sim/entities.ts";
import type { Flight, Flown } from "./flight.ts";
import type { Client, LedKeys } from "./game.ts";
import type { Lead } from "./led.ts";
import type { ServerWorld } from "./world.ts";

type Unsafe = (ax: number, az: number, x: number, z: number, escape: boolean) => boolean;
type State = "flying" | "landed" | "abandon" | "blocked";
type Leg = Landing & { last: boolean };
const STALL = 15 * TICK_RATE, CHECK = TICK_RATE / 2, RESERVE = 4;
const RECHARGE = 0.9, MAX_LEG = 350, MIN_LEG = 36;
const spot = (): Landing => ({ land: false, x: 0, y: 0, z: 0 });

// A dry centre alone can be a ridge or the top of a wall. Allow room for drift and for the rider's exit.
function broad(w: ServerWorld, x: number, z: number, p: MoveParams, out: Landing): boolean {
  const margin = p.radius + 2;
  if (x < margin || x > w.hf.sizeX - margin || z < margin || z > w.hf.sizeZ - margin) return false;
  if (!landing(w, x, z, 0, p.radius, p.height, out).land) return false;
  const edge = spot();
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    landing(w, x + Math.sin(a) * margin, z + Math.cos(a) * margin, 0, p.radius, p.height, edge);
    if (!edge.land || Math.abs(out.y - edge.y) > 0.7) return false;
  }
  return true;
}

export class LedFlyer {
  private readonly world: ServerWorld;
  private readonly flight: Flight;
  private readonly e: number;
  private readonly unsafe: Unsafe;
  private pilot: Flown | null = null;
  private leg: Leg | null = null;
  private gx = NaN;
  private gz = NaN;
  private gy = NaN;
  private urgent = false;
  private leaving = false;
  private next = 0;
  private best = Infinity;
  private since = 0;
  private resting = 0;

  constructor(world: ServerWorld, flight: Flight, e: number, unsafe: Unsafe) {
    this.world = world;
    this.flight = flight;
    this.e = e;
    this.unsafe = unsafe;
  }

  stop(): void {
    if (this.pilot && this.flight.get(this.e) === this.pilot) this.flight.stop(this.e);
    this.pilot = null;
  }

  stepped(c: Client): void {
    const f = this.pilot;
    if (f && c.drive === this.e && f.lastTick === this.world.tick - 1) this.flight.stepped(f, c.body);
  }

  private pick(l: Lead, p: MoveParams, range: number): Leg | null {
    const { world, e, unsafe, leaving } = this, { ents } = world;
    const x = ents.x[e]!, z = ents.z[e]!, dx = l.gx - x, dz = l.gz - z;
    const d = Math.hypot(dx, dz), reach = leaving ? 0 : Math.min(d, range);
    const tx = x + dx * reach / (d || 1), tz = z + dz * reach / (d || 1);
    const last = !leaving && reach === d, escape = l.urgent || unsafe(x, z, x, z, false);
    const at = spot();
    let best: Leg | null = null, price = Infinity;
    const tryAt = (px: number, pz: number, end: boolean) => {
      if (Math.hypot(px - x, pz - z) > range || unsafe(px, pz, px, pz, false) || unsafe(x, z, px, pz, escape)) return;
      const offset = Math.hypot(tx - px, tz - pz);
      if (offset >= price + 24 || !broad(world, px, pz, p, at)) return;
      if (end && !l.atHeight(at.y)) return;
      const roof = at.y > world.hf.heightAt(px, pz) + 2;
      const score = offset - (roof && !end ? 24 : 0);
      if (score < price) {
        price = score;
        best = { ...at, last: end };
      }
    };
    tryAt(tx, tz, last);
    if (last && best) return best;
    for (const radius of [6, 12, 18, 24, 36, 48, 72, 108, 162]) {
      if (price <= radius - (last ? 0 : 24) || radius > (leaving ? range : 48)) break;
      for (let k = 0; k < 12; k++) {
        const a = k * Math.PI / 6;
        tryAt(tx + Math.cos(a) * radius, tz + Math.sin(a) * radius, last);
      }
    }
    // A hunter across the straight route or open water may require a shorter leg to one side.
    if (!leaving && !best && reach > MIN_LEG) {
      const heading = Math.atan2(dx, dz);
      for (const scale of [0.75, 0.5, 0.25]) for (const side of [0, -0.6, 0.6, -1, 1]) {
        const step = reach * scale;
        tryAt(x + Math.sin(heading + side) * step, z + Math.cos(heading + side) * step, false);
      }
    }
    return best;
  }

  turn(l: Lead, keys: LedKeys, land: boolean): State {
    const { world, e, flight } = this, { ents, tick } = world;
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    const down = ents.mode[e] === MODE_WALK && !!(ents.flags[e]! & F_GROUNDED);
    const settled = down && Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) < 0.45;
    if (land && !this.leaving) {
      this.leaving = true;
      this.leg = null;
      this.next = tick;
    }
    if (settled && this.leaving && !this.unsafe(x, z, x, z, false)) return "abandon";
    if (!this.pilot && !flight.get(e)) this.pilot = flight.fly(e, "creature", true);
    const f = this.pilot;
    if (!f || flight.get(e) !== f || !(f.craft instanceof CreatureCraft)) return settled ? "blocked" : "flying";
    const { p, rate, cruise, env } = f.craft;
    const stamina = ents.stamina[e]!, full = ents.staminaMax[e]! * STAMINA_UNITS;
    const seconds = rate ? stamina / (rate * TICK_RATE) : Infinity;
    const speed = cruise * ents.speedQ[e]! / 1000;
    if (this.gx !== l.gx || this.gz !== l.gz || !Object.is(this.gy, l.gy) || this.urgent !== l.urgent) {
      this.gx = l.gx;
      this.gz = l.gz;
      this.gy = l.gy;
      this.urgent = l.urgent;
      this.leg = null;
      this.resting = 0;
    }
    const leg = this.leg;
    if (leg) {
      const left = Math.hypot(leg.x - x, leg.y - y, leg.z - z);
      if (left < this.best - 1) {
        this.best = left;
        this.since = tick;
      }
      if (tick - this.since > STALL) {
        if (settled) return "blocked";
        this.leaving = true;
        this.leg = null;
      } else if (tick >= this.next) {
        this.next = tick + CHECK;
        const now = spot(), escape = l.urgent || this.unsafe(x, z, x, z, false);
        if (this.unsafe(x, z, leg.x, leg.z, escape) || this.unsafe(leg.x, leg.z, leg.x, leg.z, false) ||
            !broad(world, leg.x, leg.z, p, now) || Math.abs(leg.y - now.y) > 0.5) this.leg = null;
        if (!this.leaving && !down && left > 12 && seconds < RESERVE + left / speed) {
          this.leaving = true;
          this.leg = null;
        }
      }
      const over = Math.hypot(leg.x - x, leg.z - z) < 1.2 && Math.abs(leg.y - y) < 3 && Math.hypot(ents.vx[e]!, ents.vz[e]!) < 1;
      if (this.leg && (f.pilot.done || over)) {
        // A pilot may let go just above the surface. Wait for the physical touchdown.
        if (!settled) return "flying";
        if (this.leaving) return "abandon";
        if (leg.last && left < 4 && l.atHeight(y)) return "landed";
        this.leg = null;
        this.resting = tick;
      }
    }
    if (!this.leg) {
      if (this.leaving && tick < this.next && !leg) return "flying";
      if (this.resting && down && !this.leaving && !l.urgent && !this.unsafe(x, z, x, z, false) && stamina < full * RECHARGE) {
        const wait = env.wait + full / Math.max(1, env.regen) + 3 * TICK_RATE;
        return tick - this.resting < wait ? "flying" : "blocked";
      }
      this.resting = 0;
      const range = Math.min(MAX_LEG, Math.max(0, seconds - RESERVE) * speed * 0.65);
      if (!this.leaving && seconds >= 7 && range >= MIN_LEG) this.leg = this.pick(l, p, range);
      if (!this.leg) {
        if (settled) return "blocked";
        this.leaving = true;
        this.leg = this.pick(l, p, Math.max(6, Math.min(170, (seconds - 1) * speed * 0.6)));
      }
      if (!this.leg) {
        this.next = tick + CHECK;
        return "flying";
      }
      flyTo(f.course, world, x, y, z, this.leg.x, this.leg.z, 2, p.radius, p.height);
      this.best = Infinity;
      this.since = tick;
      this.next = tick + CHECK;
      f.pilot.only = down ? SEEK : -1;
      return "flying";
    }
    // On the ground the cheapest one-second manoeuvre can be to hold forever. Take off facing the first gate.
    f.pilot.only = down ? SEEK : -1;
    if (f.lastTick === tick - 1) {
      keys.moveX = f.moveX;
      keys.moveZ = f.moveZ;
      keys.yaw = f.yaw;
      keys.pitch = f.pitch;
      keys.buttons = f.buttons;
      if (down && Math.abs(((f.yaw - ents.yaw[e]! + 32768) & 65535) - 32768) > 1800) keys.buttons &= ~BTN_JUMP;
    }
    return "flying";
  }
}
