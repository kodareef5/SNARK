// A body on foot that a session drives meets each vehicle as its snapshots show it: a fixed solid at the position and
// attitude the view carries (shared/net/view.ts), never the server's unrounded pose. The server meets it so right after
// the body's step and the page predicting the body after its own, so both meet the same solid to the bit and a vehicle
// that stands costs no correction. What a vehicle does in its own step is the server's sweep (server/vehicle-contacts.ts),
// which the page learns of from the next snapshot.
import { TICK_RATE } from "../coords.ts";
import { len3 } from "../math/scalar.ts";
import type { Registry } from "../content/registry.ts";
import { CAPSULE_EXTENT, VehiclePairQueries } from "../world/vehicle-pair.ts";
import { vehicleSolidRadius } from "../world/vehicle-shapes.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { Body, MODE_GHOST, MODE_NONE, MODE_SWIM, MODE_WALK, breachImpact, breachLimb, stepOut, stanceHeight, type MoveParams } from "./character.ts";
import { unpackVehicleSteering } from "./vehicle-body.ts";
import { dynamicState, DynamicScratch, resolveDynamicContact, type DynamicBody, type DynamicResult, type DynamicState } from "./vehicle-dynamic.ts";
import { unpackVehicleQuaternion } from "./vehicle-presentation.ts";

/**
 * Metres the body is met early, past the vehicle's hull: more than the view's rounding of a pose (1/512 m an axis, and
 * its attitude to 1/32767), so the server's sweep of a vehicle that stands finds the body clear of its true hull.
 */
export const FOOT_SKIN = 0.01;

const wider = (a: Uint32Array): Uint32Array => { const b = new Uint32Array(a.length * 2); b.set(a); return b; };
const widerFloat = (a: Float64Array): Float64Array => { const b = new Float64Array(a.length * 2); b.set(a); return b; };

/**
 * Vehicles round a body, in ascending entity index, the order both ends meet them in: where each stands in metres, as
 * the view rounds it (`dequantX(quantX(x))`), and its pose and attitude words as the view packs them.
 */
export class FootVehicles {
  count = 0;
  kind: Uint32Array = new Uint32Array(16);
  x: Float64Array = new Float64Array(16);
  y: Float64Array = new Float64Array(16);
  z: Float64Array = new Float64Array(16);
  gearDown: Uint32Array = new Uint32Array(16);
  pose: Uint32Array = new Uint32Array(16);
  attitudeA: Uint32Array = new Uint32Array(16);
  attitudeB: Uint32Array = new Uint32Array(16);

  push(kind: number, x: number, y: number, z: number, pose: number, attitudeA: number, attitudeB: number, gear = 1): void {
    const n = this.count;
    if (n === this.kind.length) {
      this.kind = wider(this.kind); this.x = widerFloat(this.x); this.y = widerFloat(this.y); this.z = widerFloat(this.z);
      this.gearDown = wider(this.gearDown); this.pose = wider(this.pose); this.attitudeA = wider(this.attitudeA); this.attitudeB = wider(this.attitudeB);
    }
    this.kind[n] = kind; this.x[n] = x; this.y[n] = y; this.z[n] = z;
    this.gearDown[n] = gear === 0 ? 0 : 1; this.pose[n] = pose; this.attitudeA[n] = attitudeA; this.attitudeB[n] = attitudeB;
    this.count = n + 1;
  }
}

const body = (response: DynamicBody["response"]): DynamicBody => ({ prior: dynamicState(), state: dynamicState(), spec: null, mass: 1, response });
function upright(s: DynamicState, x: number, y: number, z: number): void {
  s.x = x; s.y = y; s.z = z; s.qx = s.qy = s.qz = 0; s.qw = 1;
  s.pitchRate = s.yawRate = s.rollRate = 0; s.yaw = s.pitch = s.roll = 0; s.payloadMass = s.flooding = s.steering = 0;
}

export class FootContacts {
  /** Takes content a server's settings have changed while it runs. */
  retable(reg: Registry): void {
    this.reg = reg;
  }

  /** The farthest any vehicle's solid reaches from its origin. */
  readonly reach: number;
  private reg: Registry;
  private readonly pair: VehiclePairQueries;
  private readonly vehicle = body("fixed");
  private readonly walker = body("protected");
  private readonly scratch = new DynamicScratch();
  private readonly result: DynamicResult = { signedClosingSpeed: 0, pointSpeedA: 0, pointSpeedB: 0, impulse: 0, deltaSpeedA: 0, deltaSpeedB: 0, unresolved: false };
  /** Index of the hull that took this step's breach impact. */
  struck = -1;
  private readonly fromLimb = new Float64Array(4);
  private readonly toLimb = new Float64Array(4);
  private readonly q = new Float64Array(4);

  private readonly world: CollisionWorld;

  constructor(world: CollisionWorld, reg: Registry) {
    this.reg = reg;
    this.world = world;
    this.pair = new VehiclePairQueries(world);
    let reach = 0;
    for (const def of reg.vehicle) if (def) reach = Math.max(reach, vehicleSolidRadius(def));
    this.reach = reach;
  }

  /**
   * Meets `b`, stepped this tick from `before` with `p`, with the vehicles listed: each stops what of its motion goes into
   * it, as a protected body is stopped (shared/sim/vehicle-dynamic.ts), and is not moved by it. Whether it met any.
   */
  meet(before: Body, b: Body, p: MoveParams, list: FootVehicles): boolean {
    this.struck = -1;
    if (list.count === 0 || b.mode === MODE_GHOST || b.mode === MODE_NONE) return false;
    if (p.breach && ((before.mode === MODE_WALK && !before.grounded) || b.mode === MODE_WALK)) {
      return this.meetBreach(before, b, p, list);
    }
    const w = this.walker, from = w.prior, to = w.state, r = p.radius, h = stanceHeight(p, b.stance);
    upright(from, before.x, before.y, before.z);
    from.vx = before.vx; from.vy = before.vy; from.vz = before.vz;
    upright(to, b.x, b.y, b.z);
    to.vx = b.vx; to.vy = b.vy; to.vz = b.vz;
    // A body moved farther than a step can is placed, not walking: what it was placed among is the server's to settle.
    if (len3(to.x - from.x, to.y - from.y, to.z - from.z) > r * 8 + .05) return false;
    const v = this.vehicle;
    let met = false;
    for (let i = 0; i < list.count; i++) {
      const def = this.reg.vehicle[list.kind[i]!];
      if (!def) continue;
      const x = list.x[i]!, y = list.y[i]!, z = list.z[i]!;
      const reach = vehicleSolidRadius(def) + (r + FOOT_SKIN) * CAPSULE_EXTENT + .05;
      if (x + reach < Math.min(from.x, to.x) || x - reach > Math.max(from.x, to.x) || z + reach < Math.min(from.z, to.z) || z - reach > Math.max(from.z, to.z) ||
          y + reach < Math.min(from.y, to.y) || y - reach > Math.max(from.y, to.y) + h) continue;
      this.placeVehicle(list, i);
      const s = v.state;
      this.pair.configure(v, w, def, undefined, r, h, FOOT_SKIN);
      const hit = this.pair.sweep();
      if (!hit) continue;
      resolveDynamicContact(v, w, hit, this.pair, this.scratch, this.result);
      // Where the way back from the vehicle goes into the ground, as under a part above its head, it stays where it began
      // the tick if it was clear there.
      if (this.pair.overlap(v, w) && !this.pair.geometry(s, from)) { to.x = from.x; to.y = from.y; to.z = from.z; }
      met = true;
    }
    if (!met) return false;
    // A vehicle never sets a body across a shell it may not cross: it keeps where its own step left it.
    const fs = this.world.fields;
    if (fs && fs.bars(before.x, before.y, before.z, to.x, to.y, to.z, r, h)) return false;
    b.x = Math.fround(to.x); b.y = Math.fround(to.y); b.z = Math.fround(to.z);
    b.vx = Math.fround(to.vx); b.vy = Math.fround(to.vy); b.vz = Math.fround(to.vz);
    if (b.vy > .01) b.grounded = false;
    return true;
  }

  private placeVehicle(list: FootVehicles, i: number): void {
    const v = this.vehicle, s = v.state, q = this.q;
    upright(s, list.x[i]!, list.y[i]!, list.z[i]!);
    unpackVehicleQuaternion(list.attitudeA[i]!, list.attitudeB[i]!, q);
    s.qx = q[0]!; s.qy = q[1]!; s.qz = q[2]!; s.qw = q[3]!;
    s.steering = unpackVehicleSteering(list.pose[i]!); s.gear = list.gearDown[i]!;
    s.vx = s.vy = s.vz = 0;
    Object.assign(v.prior, s);
  }

  private meetBreach(before: Body, b: Body, p: MoveParams, list: FootVehicles): boolean {
    const w = this.walker, a = this.fromLimb, c = this.toLimb;
    let first = Infinity, closing = 0, nx = 0, ny = 0, nz = 0, x = 0, y = 0, z = 0, vehicle = -1;
    for (let limb = -1; limb < 2; limb++) {
      let radius = p.radius, height = p.height;
      if (limb < 0) {
        upright(w.prior, before.x, before.y, before.z);
        upright(w.state, b.x, b.y, b.z);
      } else {
        breachLimb(before, p, limb, a); breachLimb(b, p, limb, c);
        radius = c[3]!; height = 2 * radius;
        upright(w.prior, a[0]!, a[1]! - radius, a[2]!);
        upright(w.state, c[0]!, c[1]! - radius, c[2]!);
      }
      const dx = (w.state.x - w.prior.x) * TICK_RATE, dy = (w.state.y - w.prior.y) * TICK_RATE, dz = (w.state.z - w.prior.z) * TICK_RATE;
      for (let i = 0; i < list.count; i++) {
        const def = this.reg.vehicle[list.kind[i]!];
        if (!def) continue;
        const extent = vehicleSolidRadius(def) + (radius + FOOT_SKIN) * CAPSULE_EXTENT + .05;
        const fx = list.x[i]!, fy = list.y[i]!, fz = list.z[i]!;
        if (fx + extent < Math.min(w.prior.x, w.state.x) || fx - extent > Math.max(w.prior.x, w.state.x) ||
            fz + extent < Math.min(w.prior.z, w.state.z) || fz - extent > Math.max(w.prior.z, w.state.z) ||
            fy + extent < Math.min(w.prior.y, w.state.y) || fy - extent > Math.max(w.prior.y, w.state.y) + height) continue;
        this.placeVehicle(list, i);
        this.pair.configure(this.vehicle, w, def, undefined, radius, height, FOOT_SKIN);
        const hit = this.pair.sweep();
        if (!hit || hit.t > first + .001) continue;
        const speed = -(dx * hit.nx + dy * hit.ny + dz * hit.nz);
        if (speed <= 0 || (hit.t >= first && speed <= closing)) continue;
        first = hit.t; closing = speed; vehicle = i;
        nx = hit.nx; ny = hit.ny; nz = hit.nz;
        x = hit.x; y = hit.y; z = hit.z;
      }
    }
    if (vehicle < 0) return false;
    const t = Math.max(0, first - .001);
    b.x = Math.fround(before.x + (b.x - before.x) * t);
    b.y = Math.fround(before.y + (b.y - before.y) * t);
    b.z = Math.fround(before.z + (b.z - before.z) * t);
    b.tilt = Math.round(before.tilt + (b.tilt - before.tilt) * t);
    b.yaw = (before.yaw + Math.round((((b.yaw - before.yaw + 32768) & 65535) - 32768) * t)) & 65535;
    if (b.mode === MODE_SWIM) {
      b.vx = stepOut.entryVx; b.vy = stepOut.entryVy; b.vz = stepOut.entryVz;
      b.rollWait = stepOut.entryRollWait; b.regenWait = stepOut.entryRegenWait;
      stepOut.breachFlop = false;
    }
    const into = Math.min(0, b.vx * nx + b.vy * ny + b.vz * nz);
    b.vx = Math.fround(b.vx - nx * into);
    b.vy = Math.fround(b.vy - ny * into);
    b.vz = Math.fround(b.vz - nz * into);
    b.mode = MODE_WALK;
    b.grounded = ny > .7 && b.vy <= .15;
    stepOut.waterEntrySpeed = 0;
    if (closing >= p.breach!.raw.hitSpeed && before.rollWait === 0 && closing > stepOut.breachHit) {
      breachImpact(b, p, closing, nx, ny, nz, x, y, z);
      this.struck = vehicle;
    }
    return true;
  }

}
