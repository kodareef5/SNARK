// Things meeting water, found on this client from what it already has: the bodies it samples, its own predicted body,
// the corpses it draws, its shots and the steps its creatures take. Nothing is sent for it. Each hit goes into one ring
// with a serial; what draws or plays it (rings on the water, spray, sound) keeps its own reader, so a frame that draws
// no water loses none. Speeds come from the difference of sampled positions: remote bodies carry no velocity.

import { AnimState, CUE_DEAD, PITCH_STEPS } from "../../shared/anim/pose.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { handleGen } from "../../shared/ids.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import { youngScale } from "../../shared/sim/breeding.ts";
import { Body, MODE_SWIM, breachLimb } from "../../shared/sim/character.ts";
import { isWheelVehicle } from "../../shared/sim/vehicle.ts";
import { vehicleRotation, type VehicleFrame } from "../../shared/sim/vehicle-frame.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import { washDepth } from "./render/swash.ts";
import type { Corpse } from "./ragdoll.ts";
import type { OwnBody } from "./render/scene.ts";
import type { RemoteSample } from "./session.ts";
import { strideOf } from "./stride.ts";

/**
 * plunge: a body falls in. slap: a hull lands flat or fast across the water. step: a foot in shallow water. skim: a low,
 * fast touch, a flyer or a body skipping. shot: a round crossing the surface.
 */
export type WaterHitKind = "plunge" | "slap" | "step" | "skim" | "shot" | "breach";
const KIND_CODE: Record<WaterHitKind, number> = { plunge: 1, slap: 2, step: 3, skim: 4, shot: 5, breach: 6 };

/** One thing meeting water. Lengths in metres, speeds in metres a second, all in the world. */
export class WaterHit {
  /** Its place in the ring, counted from 1. */
  serial = 0;
  kind: WaterHitKind = "plunge";
  /** Where it met the surface; `y` is the surface, `level`. */
  x = 0;
  y = 0;
  z = 0;
  level = 0;
  /** When, in the frame's scene milliseconds (AppFrame.sceneMs), and the tick of the clock its body was seen by. */
  at = 0;
  tick = 0;
  /** Its size L: a body's radius, a hull's half width, or a foot's or a round's own. */
  size = 0;
  /** How fast it went down into the water, and across it, and the unit way across (0, 0 when it hardly moved). */
  speed = 0;
  across = 0;
  dx = 0;
  dz = 0;
  /** A car's long axis toward the lower end, half-length in half-widths, and share reaching that end. */
  contactYaw = 0;
  contactAspect = 1;
  contactLead = 0;
  breachEntry = false;
  /** The body's entity id and its registry kind; -1 and the ammo's kind for a shot. */
  id = -1;
  body = -1;
  /** From the id, the kind of hit and the whole tick, as every reader of it takes its random numbers. */
  seed = 0;
}

/** Hits kept: a reader that falls further behind than this loses the oldest. */
export const WATER_HITS = 128;

/** A hit's seed, FNV-1a over its kind and whole tick from its body's id, as details.ts seeds an occasion. */
export function waterHitSeed(id: number, kind: WaterHitKind, tick: number): number {
  const t = Math.floor(tick) >>> 0;
  let h = Math.imul(id, 2654435761) >>> 0;
  h = Math.imul(h ^ KIND_CODE[kind], 0x01000193);
  h = Math.imul(h ^ (t & 0xffff), 0x01000193);
  h = Math.imul(h ^ (t >>> 16), 0x01000193);
  return h >>> 0;
}

/** The hits of the last WATER_HITS, each written over in turn. AppFrame.waterHits; the scene and the render Frame hold it too. */
export class WaterHitRing {
  readonly slots: readonly WaterHit[] = Array.from({ length: WATER_HITS }, () => new WaterHit());
  /** The serial of the newest hit, 0 before the first. */
  newest = 0;

  /** The serial of the oldest hit still kept. */
  get oldest(): number {
    return Math.max(1, this.newest - WATER_HITS + 1);
  }

  /** The hit of `serial`, or null where it is not made yet or was written over. */
  get(serial: number): WaterHit | null {
    return serial >= this.oldest && serial <= this.newest ? this.slots[serial % WATER_HITS]! : null;
  }

  /** A reader that reads what is made from now on. */
  reader(): WaterHitReader {
    return new WaterHitReader(this);
  }

  push(kind: WaterHitKind, x: number, z: number, level: number, at: number, tick: number, size: number, speed: number, vx: number, vz: number, id: number, body: number): WaterHit {
    const h = this.slots[++this.newest % WATER_HITS]!, across = Math.hypot(vx, vz);
    h.serial = this.newest;
    h.kind = kind;
    h.x = x;
    h.y = h.level = level;
    h.z = z;
    h.at = at;
    h.tick = tick;
    h.size = size;
    h.speed = speed;
    h.across = across;
    h.dx = across > 0.1 ? vx / across : 0;
    h.dz = across > 0.1 ? vz / across : 0;
    h.contactYaw = 0;
    h.contactAspect = 1;
    h.contactLead = 0;
    h.breachEntry = false;
    h.id = id;
    h.body = body;
    h.seed = waterHitSeed(id, kind, tick);
    return h;
  }
}

/** One consumer's place in the ring. A hit it is handed is good until WATER_HITS more are made; copy what is kept longer. */
export class WaterHitReader {
  readonly ring: WaterHitRing;
  /** The serial last read, and how many were written over before they were read. */
  read: number;
  lost = 0;

  constructor(ring: WaterHitRing) {
    this.ring = ring;
    this.read = ring.newest;
  }

  /** The next hit not yet read, oldest first, or null when none is new. */
  next(): WaterHit | null {
    const ring = this.ring;
    if (this.read >= ring.newest) return null;
    const oldest = ring.oldest;
    if (this.read < oldest - 1) {
      this.lost += oldest - 1 - this.read;
      this.read = oldest - 1;
    }
    return ring.slots[++this.read % WATER_HITS]!;
  }
}

/** Bodies further from the eye than this are not followed. */
const REACH = 150;
/** Metres of water under a hit at the least. */
const MIN_DEPTH = 0.05;
/** A body gone down at this speed or more plunges, unless it goes across at SKIM_RATIO times that; then it skims, if fast. */
const PLUNGE_SPEED = 1.5;
const SKIM_RATIO = 4;
const SKIM_SPEED = 4;
/** A hull meets the water at HULL_SPEED or more: below HULL_PLUNGE, or going across at SLAP_RATIO times as fast, it slaps. */
const HULL_SPEED = 1.5;
const HULL_PLUNGE = 4;
const SLAP_RATIO = 1.5;
/** Metres over the surface a body must come up to meet it again, after a hit or when first seen. */
const REARM = 0.1;
/** Seconds between samples a velocity is taken across at the least. */
const SPAN = 0.05;
/** A body unseen this long, or gone further in a frame than at SNAP_SPEED plus SNAP_SLACK, is followed afresh. */
const GAP = 0.5;
const SNAP_SPEED = 60;
const SNAP_SLACK = 0.25;
/** Metres of water over the surface the surface may move by in a frame, a body going from one water to another. */
const LEVEL_JUMP = 0.15;
/** Seconds a body the server said died is held for its corpse to take it over. */
const HOLD = 2;
/** A survivor wades with its feet between these many metres under the surface: deeper, its steps make no spray. */
const WADE_LEAST = 0.02;
const WADE_MOST = 0.6;
/** The size of a foot, a creature's foot as a share of its radius, and of a round. */
const FOOT = 0.12;
const CREATURE_FOOT = 0.3;
const ROUND = 0.04;
/** A remote body flag: a prop, which does nothing (occasions.ts). */
const PROP = 8;
/** The clocks a body is seen by: the remote bodies' sampled tick, or the own body's predicted one. */
const REMOTE = 0;
const OWN = 1;

class Track {
  id = 0;
  gen = 0;
  clock = REMOTE;
  /** Seconds, and the place and surface, when last seen. */
  t = 0;
  x = 0;
  y = 0;
  z = 0;
  level = 0;
  /** The chassis forward axis at the last sample for interpolating first contact. */
  frontX = 0;
  frontY = 0;
  frontZ = 1;
  /** Two older samples: the velocity is taken from `old` to now, at least SPAN back. */
  oldT = 0;
  oldX = 0;
  oldY = 0;
  oldZ = 0;
  midT = 0;
  midX = 0;
  midY = 0;
  midZ = 0;
  /** It has been clear of the water since its last hit, and may meet it again. */
  armed = false;
  swimming = false;
  airborne = false;
  yaw = 0;
  pitch = 0;
  /** Ground covered since its last stride. */
  stride = 0;
  /** The frame it was last seen in, and the second the server said it died, or -1. */
  seen = 0;
  died = -1;
}

/** What a body seen is doing, for its steps: a survivor on its feet, its stance. */
interface Gait {
  walker: boolean;
  grounded: boolean;
  swimming: boolean;
  stance: number;
  yaw: number;
  pitch: number;
}
const NO_GAIT: Gait = { walker: false, grounded: false, swimming: false, stance: 0, yaw: 0, pitch: 0 };

/** Whether feet at height `feet` are under water at (x, z) as the beach's wash leaves it (render/swash.ts). */
function washed(hf: Heightfield, x: number, z: number, level: number, feet: number, sceneMs: number, dist: number): boolean {
  return hf.heightAt(x, z) + washDepth(hf, x, z, level, sceneMs / 1000, dist) - feet >= WADE_LEAST;
}

/**
 * A creature's foot came down at (x, z), its body's feet at height `feet` (details.ts, from the occasion `step`): a step
 * hit if the foot is in water no deeper than half its legs, and on a beach only while the wash covers it. `size` is the
 * body's scale, `across` its speed and `yaw` its way; `dist` is metres from the eye, which the wash fades with.
 */
export function footInWater(ring: WaterHitRing, hf: Heightfield, reg: Registry, id: number, kind: number, x: number, z: number, feet: number, size: number, across: number, yaw: number, tick: number, sceneMs: number, dist = 0): void {
  const level = hf.waterAt(x, z), under = level - feet;
  if (!Number.isFinite(level) || under < WADE_LEAST || under > reg.bodyHeight[kind]! * size * 0.5 || level - hf.heightAt(x, z) <= MIN_DEPTH) return;
  if (!washed(hf, x, z, level, feet, sceneMs, dist)) return;
  ring.push("step", x, z, level, sceneMs, tick, Math.max(FOOT, reg.bodyRadius[kind]! * size * CREATURE_FOOT), across * 0.5, across * Math.sin(yaw), across * Math.cos(yaw), id, kind);
}

/** A level car wets its floor together. Half a width of tilt puts the splash at the lower bumper. */
function roadLead(forwardY: number, halfLength: number, halfWidth: number): number {
  return Math.max(-1, Math.min(1, -2 * forwardY * halfLength / halfWidth));
}

export class WaterHits implements FramePart {
  readonly ring: WaterHitRing;
  /** The server's SplashSensitivity: the speeds that make a hit are divided by it. */
  sensitivity = 1;
  private readonly tracks = new Map<number, Track>();
  private readonly spare: Track[] = [];
  private readonly st = new AnimState();
  private readonly shark = new Body();
  private readonly nose = new Float64Array(4);
  private readonly tail = new Float64Array(4);
  private readonly carPose: VehicleFrame = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  private readonly carRotation = new Float64Array(4);
  private readonly carFront = new Float64Array(3);
  private readonly gait: Gait = { ...NO_GAIT };
  private frameNo = 0;
  private reg: Registry | null = null;
  private survivor = -1;
  private hf: Heightfield | null = null;
  private eyeX = 0;
  private eyeY = 0;
  private eyeZ = 0;
  private sceneMs = 0;
  private tick = 0;

  constructor(ring: WaterHitRing) {
    this.ring = ring;
  }

  /** Its turn in the app's frame, between "absorb" and "build". */
  step(f: AppFrame): void {
    const body = f.body, follow = f.alive && !f.car && !f.passenger && !body.attachment;
    // Corpses are stepped inside Scene.build, after this row, so these are as the last frame drew them.
    this.frame(f.reg, f.world.hf, f.remote, follow ? body : null, f.alive && !f.car ? body.id : -1, f.scene.characters.fallen, f.cam.x, f.cam.y, f.cam.z, f.sceneMs);
  }

  /**
   * One frame. `own` is the viewer's own body where it is followed from its prediction, else null; `skip` is the id left
   * out of `remote` because `own` is that body (its echo), or -1. A vehicle the viewer drives is followed in `remote`,
   * where it is sampled at its predicted pose. Hits are pushed into the ring at `sceneMs`.
   */
  frame(reg: Registry, hf: Heightfield, remote: RemoteSample | null, own: OwnBody | null, skip: number, corpses: readonly Corpse[], ex: number, ey: number, ez: number, sceneMs: number): void {
    if (reg !== this.reg) {
      this.reg = reg;
      this.survivor = reg.index.get("core:survivor") ?? -1;
      this.clear();
    }
    this.hf = hf;
    this.eyeX = ex;
    this.eyeY = ey;
    this.eyeZ = ez;
    this.sceneMs = sceneMs;
    const frame = ++this.frameNo;
    if (own) {
      const g = this.gait, st = own.state;
      g.walker = own.kind === this.survivor;
      g.grounded = st.grounded;
      g.swimming = st.mode === MODE_SWIM;
      g.stance = st.stance;
      g.yaw = own.yaw; g.pitch = st.pitch;
      this.tick = own.tick;
      this.follow(own.id, own.generation ?? 0, OWN, own.tick, own.kind, own.x, own.y, own.z, 1, g);
    }
    if (remote) {
      const st = this.st, tick = remote.tick;
      if (!own) this.tick = tick;
      for (let i = 0; i < remote.count; i++) {
        const id = remote.id[i]!;
        if (id === skip || (remote.flags[i]! & PROP) !== 0) continue;
        if (remote.seat[i] !== 0) {
          this.drop(id);
          continue;
        }
        if ((remote.cue[i]! & CUE_DEAD) !== 0) {
          const s = this.tracks.get(id);
          if (s && s.gen === remote.gen[i]) {
            if (s.died < 0) s.died = tick / TICK_RATE;
            if (tick / TICK_RATE - s.died < HOLD) s.seen = frame;
          }
          continue;
        }
        const kind = remote.kind[i]!;
        let g = NO_GAIT;
        if (kind === this.survivor || reg.tamedMove[kind]?.breach) {
          remote.pose(st, i);
          g = this.gait;
          g.walker = kind === this.survivor;
          g.grounded = st.grounded;
          g.swimming = st.mode === MODE_SWIM;
          g.stance = st.stance;
          g.yaw = remote.yaw[i]!; g.pitch = st.pitch;
        }
        const scale = remote.grown[i] !== 0 ? youngScale(reg.birthScale[kind]!, remote.span[i]!, remote.grown[i]!, tick) : 1;
        this.follow(id, remote.gen[i]!, REMOTE, tick, kind, remote.x[i]!, remote.y[i]!, remote.z[i]!, scale, g, remote, i);
      }
      for (const c of corpses) {
        // One come upon dead, or still being laid to rest, is no splash.
        if (!c.watched || c.settling) continue;
        this.follow(c.id, handleGen(c.handle), REMOTE, tick, c.kind, c.x, c.y, c.z, c.size, NO_GAIT);
      }
    }
    for (const [id, s] of this.tracks) if (s.seen !== frame) this.drop(id);
  }

  /** A round of `ammo` going at (vx, vy, vz) crossed the surface at (x, y, z) (shots.ts). */
  readonly shot = (x: number, y: number, z: number, vx: number, vy: number, vz: number, ammo: number): void => {
    const hf = this.hf;
    if (!hf || -vy <= 0 || (x - this.eyeX) ** 2 + (y - this.eyeY) ** 2 + (z - this.eyeZ) ** 2 > REACH * REACH) return;
    const level = hf.waterAt(x, z);
    if (!Number.isFinite(level) || level - hf.heightAt(x, z) <= MIN_DEPTH) return;
    this.ring.push("shot", x, z, level, this.sceneMs, this.tick, ROUND, -vy, vx, vz, -1, ammo);
  };

  /** Every body is followed afresh. */
  clear(): void {
    for (const id of [...this.tracks.keys()]) this.drop(id);
  }

  private drop(id: number): void {
    const s = this.tracks.get(id);
    if (!s) return;
    this.tracks.delete(id);
    this.spare.push(s);
  }

  private roadForward(r: RemoteSample, i: number): void {
    const p = this.carPose;
    p.yaw = r.yaw[i]!; p.pitch = r.vehiclePitch[i]!; p.roll = r.vehicleRoll[i]!;
    p.qx = r.vehicleQx[i]!; p.qy = r.vehicleQy[i]!; p.qz = r.vehicleQz[i]!; p.qw = r.vehicleQw[i]!;
    if (!(p.qx || p.qy || p.qz || p.qw)) p.qx = undefined;
    vehicleRotation(p, this.carRotation);
    quatRotate(this.carRotation, 0, 0, 0, 1, this.carFront, 0);
  }

  /** Body `id` of `kind` is at (x, y, z) at `tick` of its `clock`; `scale` is its size as drawn. */
  private follow(id: number, gen: number, clock: number, tick: number, kind: number, x: number, y: number, z: number, scale: number, g: Gait, sample?: RemoteSample, index = 0): void {
    const hf = this.hf!;
    if ((x - this.eyeX) ** 2 + (y - this.eyeY) ** 2 + (z - this.eyeZ) ** 2 > REACH * REACH) return;
    const reg = this.reg!, vehicle = reg.vehicle[kind];
    const road = sample && vehicle && isWheelVehicle(vehicle) && vehicle.frame !== "skateboard" ? vehicle.spec : null;
    let probeX = x, probeZ = z, aspect = 1;
    if (road) {
      this.roadForward(sample!, index);
      const fy = this.carFront[1]!;
      aspect = Math.min(3, Math.max(1, road.halfLength / road.halfWidth));
      const arm = road.halfWidth * aspect * roadLead(fy, road.halfLength, road.halfWidth);
      probeX += this.carFront[0]! * arm; probeZ += this.carFront[2]! * arm;
      y -= Math.abs(fy) * road.halfLength;
    }
    const level = hf.waterAt(probeX, probeZ);
    // No water here at all: nothing to meet.
    if (!Number.isFinite(level)) return;
    const t = tick / TICK_RATE;
    let s = this.tracks.get(id);
    if (!s || s.gen !== gen || s.clock !== clock) {
      if (s) this.drop(id);
      s = this.spare.pop() ?? new Track();
      this.tracks.set(id, s);
      s.id = id;
      s.gen = gen;
      s.clock = clock;
      s.stride = 0;
      this.rebase(s, t, x, y, z, level, g);
      return;
    }
    s.seen = this.frameNo;
    s.died = -1;
    const dt = t - s.t;
    // Its clock stood still: nothing new of it.
    if (dt === 0) return;
    const moved = Math.hypot(x - s.x, y - s.y, z - s.z);
    if (dt < 0 || dt > GAP || moved > SNAP_SPEED * dt + SNAP_SLACK) {
      this.rebase(s, t, x, y, z, level, g);
      return;
    }
    // The velocity from a sample at least SPAN old.
    if (t - s.midT >= SPAN) {
      s.oldT = s.midT; s.oldX = s.midX; s.oldY = s.midY; s.oldZ = s.midZ;
      s.midT = t; s.midX = x; s.midY = y; s.midZ = z;
    }
    const span = t - s.oldT;
    const vx = (x - s.oldX) / span, vy = (y - s.oldY) / span, vz = (z - s.oldZ) / span;
    const swimmer = g !== NO_GAIT && reg.tamedMove[kind]?.breach;
    if (swimmer) {
      const launch = s.swimming && !g.swimming && !g.grounded && vy > 0;
      const entry = s.airborne && g.swimming && vy < 0;
      if ((launch || entry) && Math.abs(level - s.level) < LEVEL_JUMP) {
        const p = reg.tamedMove[kind]!, yaw = launch ? g.yaw : s.yaw;
        const pitch = (launch ? g.pitch : s.pitch) * Math.PI / (2 * PITCH_STEPS);
        const up = Math.sin(pitch), flat = Math.cos(pitch);
        const ax = Math.sin(yaw) * flat, az = Math.cos(yaw) * flat;
        const speed = Math.hypot(vx, vy, vz);
        const clean = (vx * ax + vy * up + vz * az) >= speed * swimmer.cleanDot;
        const nose = (p.endFront ?? p.radius) * scale;
        const body = this.shark, front = this.nose, rear = this.tail;
        body.yaw = Math.round(yaw * 65536 / (2 * Math.PI)); body.tilt = Math.round(pitch * 65536 / (2 * Math.PI));
        breachLimb(body, p, 0, front); breachLimb(body, p, 1, rear);
        const height = front[1]! - rear[1]!;
        const along = launch && Math.abs(height) > .01 ? Math.max(0, Math.min(1, ((level - y) / scale - rear[1]!) / height)) : clean ? 1 : .5;
        const px = x + scale * (rear[0]! + along * (front[0]! - rear[0]!));
        const pz = z + scale * (rear[2]! + along * (front[2]! - rear[2]!));
        if (level - hf.heightAt(px, pz) > MIN_DEPTH) {
          const h = this.ring.push(launch ? "breach" : clean ? "plunge" : "slap", px, pz, level, this.sceneMs, tick, p.radius * scale, Math.abs(vy), vx, vz, id, kind);
          h.contactYaw = yaw;
          h.contactAspect = Math.max(1, nose * flat / h.size);
          h.contactLead = clean ? flat : 0;
          h.breachEntry = entry;
        }
      }
    } else if (s.armed && s.y > s.level && y <= level && Math.abs(level - s.level) < LEVEL_JUMP) {
      const k = (s.y - s.level) / (s.y - s.level - (y - level));
      let px = s.x + (x - s.x) * k, pz = s.z + (z - s.z) * k;
      const down = -vy, across = Math.hypot(vx, vz);
      let hit: WaterHitKind | null = null;
      if (vehicle?.movement === "boat") {
        // A hull that rocks or bobs where it floats meets the water slowly: only a landing counts.
        if (down * this.sensitivity >= HULL_SPEED) hit = down < HULL_PLUNGE || across >= SLAP_RATIO * down ? "slap" : "plunge";
      } else if (down * this.sensitivity >= PLUNGE_SPEED && across < SKIM_RATIO * down) hit = "plunge";
      else if (across * this.sensitivity >= SKIM_SPEED && down > 0) hit = "skim";
      let yaw = 0, lead = 0;
      if (hit && road) {
        const fx = s.frontX + k * (this.carFront[0]! - s.frontX);
        const fy = s.frontY + k * (this.carFront[1]! - s.frontY);
        const fz = s.frontZ + k * (this.carFront[2]! - s.frontZ);
        const end = roadLead(fy, road.halfLength, road.halfWidth);
        const arm = road.halfWidth * aspect * end;
        px += fx * arm; pz += fz * arm;
        const forward = fy > 0 ? -1 : 1;
        yaw = Math.atan2(forward * fx, forward * fz);
        lead = Math.min(1, Math.abs(end) * Math.hypot(fx, fz));
      }
      if (hit && level - hf.heightAt(px, pz) > MIN_DEPTH) {
        const size = vehicle ? vehicle.spec.halfWidth : Math.max(0.05, reg.bodyRadius[kind]! * scale);
        const h = this.ring.push(hit, px, pz, level, this.sceneMs, tick, size, down, vx, vz, id, kind);
        h.contactYaw = yaw;
        h.contactAspect = aspect;
        h.contactLead = lead;
        s.armed = false;
      }
    }
    if (road) {
      s.frontX = this.carFront[0]!; s.frontY = this.carFront[1]!; s.frontZ = this.carFront[2]!;
    }
    if (y > level + REARM) s.armed = true;
    if (g.walker) this.wade(s, g, kind, x, y, z, level, tick, Math.hypot(vx, vz), vx, vz);
    s.swimming = g.swimming; s.airborne = !g.swimming && !g.grounded;
    s.yaw = g.yaw; s.pitch = g.pitch;
    s.t = t;
    s.x = x;
    s.y = y;
    s.z = z;
    s.level = level;
  }

  /** A survivor on its feet: a step hit at each stride it covers with its feet in shallow water. */
  private wade(s: Track, g: Gait, kind: number, x: number, y: number, z: number, level: number, tick: number, across: number, vx: number, vz: number): void {
    if (!g.grounded || g.swimming) {
      s.stride = 0;
      return;
    }
    const covered = Math.hypot(x - s.x, z - s.z);
    // A jump, a teleport or a respawn is no stride.
    s.stride += covered < 3 ? covered : 0;
    const stride = strideOf(g.stance);
    if (s.stride < stride) return;
    s.stride -= stride;
    const under = level - y, hf = this.hf!;
    if (under < WADE_LEAST || under > WADE_MOST || level - hf.heightAt(x, z) <= MIN_DEPTH) return;
    // On a beach, only while the wash covers the feet.
    if (!washed(hf, x, z, level, y, this.sceneMs, Math.hypot(x - this.eyeX, y - this.eyeY, z - this.eyeZ))) return;
    this.ring.push("step", x, z, level, this.sceneMs, tick, FOOT, across * 0.5, vx, vz, s.id, kind);
  }

  private rebase(s: Track, t: number, x: number, y: number, z: number, level: number, g: Gait): void {
    s.swimming = g.swimming; s.airborne = !g.swimming && !g.grounded;
    s.yaw = g.yaw; s.pitch = g.pitch;
    s.seen = this.frameNo;
    s.died = -1;
    s.t = s.oldT = s.midT = t;
    s.x = s.oldX = s.midX = x;
    s.y = s.oldY = s.midY = y;
    s.z = s.oldZ = s.midZ = z;
    s.level = level;
    // A body first seen in the water, or in the air over it, meets it only once it has been seen clear of it.
    s.armed = false;
  }
}
