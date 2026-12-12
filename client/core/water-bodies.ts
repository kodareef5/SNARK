// What meets water, found each frame from the bodies the client samples, its own predicted body, the corpses it draws
// and its shots (water-hits.ts holds the ring each hit goes into). It comes with the effects (effects-late.ts): until
// then nothing meets the water.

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
import type { Corpse } from "./ragdoll-load.ts";
import type { OwnBody } from "./render/scene.ts";
import type { RemoteSample } from "./session.ts";
import { strideOf } from "./stride.ts";
import { FOOT, MIN_DEPTH, WADE_LEAST, washed, type WaterHitKind, type WaterHitRing } from "./water-hits.ts";

/** Bodies further from the eye than this are not followed. */
const REACH = 150;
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
/** A survivor's feet deeper than this many metres under the surface make no spray. */
const WADE_MOST = 0.6;
/** The size of a round. */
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
  column = -1;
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
  private anim = -1;
  private cue = -1;
  private water: Heightfield["water"] = null;
  private sea = NaN;
  private column = 0;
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
    if (this.water !== hf.water || this.sea !== hf.seaLevel) {
      this.water = hf.water;
      this.sea = hf.seaLevel;
      this.column++;
    }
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
      // Only a breacher's wake reads its pitch. A wielder's look bits hold its wield word.
      g.yaw = own.yaw; g.pitch = reg.tamedMove[own.kind]?.breach ? st.pitch : 0;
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
        const x = remote.x[i]!, y = remote.y[i]!, z = remote.z[i]!;
        if (this.distant(x, y, z)) continue;
        const kind = remote.kind[i]!;
        let g = NO_GAIT;
        if (kind === this.survivor || reg.tamedMove[kind]?.breach) {
          // Only gait and pitch matter here. They do not need emotes, riders or a seat lookup.
          const anim = remote.anim[i]!, cue = remote.cue[i]!;
          if (this.anim !== anim || this.cue !== cue) {
            st.unpack(anim, cue);
            this.anim = anim;
            this.cue = cue;
          }
          g = this.gait;
          g.walker = kind === this.survivor;
          g.grounded = st.grounded;
          g.swimming = st.mode === MODE_SWIM;
          g.stance = st.stance;
          g.yaw = remote.yaw[i]!; g.pitch = Number.isFinite(remote.tilt[i]) ? remote.tilt[i]! : st.pitch;
        }
        const scale = remote.grown[i] !== 0 ? youngScale(reg.birthScale[kind]!, remote.span[i]!, remote.grown[i]!, tick) : 1;
        this.follow(id, remote.gen[i]!, REMOTE, tick, kind, x, y, z, scale, g, remote, i);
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
    if (!hf || -vy <= 0 || this.distant(x, y, z)) return;
    const level = hf.waterAt(x, z);
    // A shell that holds the water out there leaves no surface to cross.
    if (!Number.isFinite(level) || level - hf.heightAt(x, z) <= MIN_DEPTH || hf.waterTop(x, level - MIN_DEPTH, z) < level) return;
    this.ring.push("shot", x, z, level, this.sceneMs, this.tick, ROUND, -vy, vx, vz, -1, ammo);
  };

  /** Every body is followed afresh. */
  clear(): void {
    for (const id of [...this.tracks.keys()]) this.drop(id);
  }

  private distant(x: number, y: number, z: number): boolean {
    return (x - this.eyeX) ** 2 + (y - this.eyeY) ** 2 + (z - this.eyeZ) ** 2 > REACH * REACH;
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
    if (!sample && this.distant(x, y, z)) return;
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
    let s = this.tracks.get(id);
    // A streamed water page replaces the map. A moving bumper and a live vacuum still need their own probes.
    const level = !road && s && s.column === this.column && x === s.x && z === s.z ? s.level : hf.waterAt(probeX, probeZ);
    const dry = hf.dry;
    if (!Number.isFinite(level) || (dry?.dry && dry.waterTop(probeX, y, probeZ, level, hf.dryTick) < level)) return;
    const t = tick / TICK_RATE;
    if (!s || s.gen !== gen || s.clock !== clock) {
      if (s) this.drop(id);
      s = this.spare.pop() ?? new Track();
      this.tracks.set(id, s);
      s.id = id;
      s.gen = gen;
      s.clock = clock;
      s.stride = 0;
      s.column = road ? -1 : this.column;
      this.rebase(s, t, x, y, z, level, g);
      return;
    }
    s.seen = this.frameNo;
    s.died = -1;
    const dt = t - s.t;
    // Its clock stood still: nothing new of it.
    if (dt === 0) return;
    s.column = road ? -1 : this.column;
    const moved2 = (x - s.x) ** 2 + (y - s.y) ** 2 + (z - s.z) ** 2;
    if (dt < 0 || dt > GAP || moved2 > (SNAP_SPEED * dt + SNAP_SLACK) ** 2) {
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
    if (g.walker) this.wade(s, g, kind, x, y, z, level, tick, vx, vz);
    s.swimming = g.swimming; s.airborne = !g.swimming && !g.grounded;
    s.yaw = g.yaw; s.pitch = g.pitch;
    s.t = t;
    s.x = x;
    s.y = y;
    s.z = z;
    s.level = level;
  }

  /** A survivor on its feet: a step hit at each stride it covers with its feet in shallow water. */
  private wade(s: Track, g: Gait, kind: number, x: number, y: number, z: number, level: number, tick: number, vx: number, vz: number): void {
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
    this.ring.push("step", x, z, level, this.sceneMs, tick, FOOT, Math.hypot(vx, vz) * 0.5, vx, vz, s.id, kind);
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
