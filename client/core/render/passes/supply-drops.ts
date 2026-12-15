// The sender picks the machine. Its cargo picks the beacon, tally and class mark.
import type { Registry } from "../../../../shared/content/registry.ts";
import { TICK_RATE } from "../../../../shared/coords.ts";
import { nearestColour } from "../../../../shared/pack/palette.ts";
import { MARKS, POSE_COMING, POSE_FLYING, POSE_GONE, POSE_LANDED, newPose, supplyPose, type SupplyRow } from "../../../../shared/sim/supply.ts";
import type { EyeColor } from "../../../../shared/world/tide-eye.ts";
import type { Assets } from "../../assets/assets.ts";
import type { Details } from "../../details/details.ts";
import type { SupplyView } from "../../supply.ts";
import { aftershock } from "../drop-aftershock.ts";
import { keystone } from "../drop-keystone.ts";
import { dropBone, ease, lidTravel, type DropDraw, type DropMotion } from "../drop-motion.ts";
import { starbloom } from "../drop-starbloom.ts";
import type { FireLights } from "../fire-lights.ts";
import { BONE_FLOATS, DRAW_EMISSIVE, DRAW_PLAIN, DRAW_SKINNED, MAX_BONES, TRANSIENT_BUFFER } from "../packet.ts";
import type { Frame, Pass } from "../pass.ts";
import { SupplyBeacons } from "../supply-beacon.ts";
import { dropTint, lampBeat, packEffect } from "../supply-light.ts";
import { TRAIL_SECONDS } from "../supply-sky.ts";
import { CAPSULE_REACH, HOOP_RATE, JET_REACH, SHAFTS_MOST, TRAIL_MOST, TRAIL_REACH, WASH_EVERY, WASH_HEIGHT, alongBone, jetLength, uprightBone } from "../supply.ts";

const designs = { blue: keystone, red: aftershock, green: starbloom };
const colors = { blue: 0x13ceff, red: 0xff2336, green: 0x23ff84 };
const prefix = "core:supply_capsule/";

export class SupplyDrops implements Pass, DropDraw {
  view: SupplyView | null = null;
  readonly kind: number;
  readonly beacons = new SupplyBeacons();
  private readonly meshes = new Map<string, number>();
  private readonly marks: Int32Array;
  private readonly pose = newPose();
  private readonly prior = newPose();
  private readonly motion: DropMotion = { time: 0, leave: -1, landAge: 0, legs: 0, thrust: 0, open: 0, far: 0, seed: 0 };
  private readonly rows = new Float32Array(BONE_FLOATS);
  private readonly tints = new Map<number, number>();
  private readonly wash = new Map<number, number>();
  private readonly state = new Map<number, number>();
  private readonly lights = new Float32Array(SHAFTS_MOST * 7);
  private lightEnd = 0;
  private f!: Frame;
  private dye = 0;
  private heading = 0;
  private family: EyeColor = "blue";
  private tier = 0;
  private power = 1;
  private over = 0;
  private motor = 0;
  private casts = 0;

  private readonly palette: Uint8Array;
  private readonly details: Details;

  constructor(reg: Registry, assets: Assets, palette: Uint8Array, details: Details) {
    this.palette = palette;
    this.details = details;
    assets.manifest.meshes.forEach((mesh, i) => {
      if (mesh.id.startsWith(prefix)) this.meshes.set(mesh.id.slice(prefix.length), i);
    });
    this.marks = Int32Array.from(MARKS, mark => this.meshes.get("mark_" + mark) ?? -1);
    this.kind = this.meshes.has("keystone_frame") ? (reg.index.get("core:supply_capsule") ?? -1) : -1;
  }

  draw(f: Frame): void {
    this.lightEnd = 0;
    const view = this.view;
    if (!view) return;
    view.capsules = view.shafts = 0;
    view.modelled = this.kind >= 0;
    if (!view.list) return;
    this.f = f;
    const cam = f.cam, list = view.list, pose = this.pose;
    if (this.state.size > list.rows.length + 8) {
      this.state.clear();
      this.wash.clear();
    }
    for (const row of list.rows) {
      supplyPose(row, view.tick, TICK_RATE, pose);
      if (pose.state === POSE_GONE || pose.state === POSE_COMING) continue;
      const tier = list.tiers[row.tier], count = tier?.count ?? 1;
      this.tier = tier?.rgb ?? 0xffffff;
      this.family = f.world.tideEyes?.[row.eye]?.color ?? "blue";
      const x = pose.x - cam.x, y = pose.y - cam.y, z = pose.z - cam.z;
      const far = Math.hypot(x, y, z);
      let lamp = 2.2;
      if (view.modelled) {
        if (pose.state === POSE_FLYING && (far < TRAIL_REACH || y < -.01 * far) && far < cam.far * .9) {
          this.trail(row, view.tick, x, y, z, far, count);
        }
        if (far < CAPSULE_REACH && cam.boxVisible(x-2, y-3.5, z-2, x+2, y+3.6, z+2)) {
          this.casts = f.casting.on && far < 80 ? f.casting.castBox(x-2, y-.2, z-2, x+2, y+3.4, z+2) : 0;
          lamp = this.machine(row, view.tick, far, count, list.classes[row.cls]?.mark ?? 0);
          view.capsules++;
        }
      }
      if (pose.shaft > 0 && view.shafts < SHAFTS_MOST &&
        this.beacons.add(f, x, y + lamp, z, pose.shaftHeight, pose.shaft, this.tier, row.ringed)) view.shafts++;
    }
    f.put.effect.fill(0);
  }

  private machine(row: SupplyRow, tick: number, far: number, count: number, mark: number): number {
    const pose = this.pose, s = this.motion;
    s.time = (tick - row.land) / TICK_RATE;
    s.leave = row.left && tick >= row.left ? (tick - row.left) / TICK_RATE : -1;
    s.landAge = s.time - Math.max(0, s.leave);
    s.open = lidTravel(s.time, s.leave, row.opened, ((row.openedAt ?? row.land) - row.land) / TICK_RATE);
    s.seed = row.look;
    s.far = far;
    s.legs = pose.legs;
    s.thrust = pose.thrust;
    this.heading = row.look * Math.PI / 128;
    this.over = pose.y - row.y;
    this.motor = 0;
    let dye = this.tints.get(this.tier);
    if (dye === undefined) {
      dye = nearestColour(this.palette, this.tier >> 16, (this.tier >> 8) & 255, this.tier & 255);
      this.tints.set(this.tier, dye);
    }
    this.dye = dye;
    const pulse = Math.exp(-6 * Math.abs(s.time)) + Math.exp(-5 * Math.abs(s.leave - 1.5));
    this.power = .89 + .09 * Math.sin(s.time * 2.4 + s.seed) + .42 * s.thrust + pulse + .22 * s.open;
    const lamp = designs[this.family](s, this);
    const ready = ease(.35, 1.7, s.landAge) * (1 - ease(0, 1, s.leave));
    if (ready > .01) {
      const bands = Math.min(7, count);
      this.power = .68 + .7 * lampBeat(s.time, bands);
      if (far < 70) {
        for (let i = 0; i < bands; i++) this.part("tally", 0, lamp + (.026 + .052 * i) * ready, 0, 0, 0, 0, ready);
      }
      dropBone(this.rows, this.heading, 0, lamp + (.065 + bands * .052) * ready, 0, 0, 0, 0, 1.3 * ready);
      this.submit(this.marks[mark] ?? this.marks[0]!, false, 1.3);
      if (row.ringed) this.part("orbit", 0, lamp + .28 * ready, 0, s.time * HOOP_RATE, .29, 0, .8 * ready);
    }
    if (far < JET_REACH) this.washGround(row, tick, pulse, lamp);
    return lamp;
  }

  part(name: string, x: number, y: number, z: number, yaw = 0, pitch = 0, roll = 0, sx = 1, sy = sx, sz = sx): void {
    dropBone(this.rows, this.heading, x, y, z, yaw, pitch, roll, sx, sy, sz);
    const e = this.f.put.effect;
    e[0] = this.motion.time;
    e[1] = colors[this.family];
    e[2] = this.power;
    // Flat vaults share the signal program. A negative fourth value selects metal and glass or a tier light.
    e[3] = this.f.packet.tier.lit ? this.tier : name === "tally" ? -2 : -1;
    this.submit(this.meshes.get(name) ?? -1, !this.f.packet.tier.lit, Math.max(sx, sy, sz));
  }

  halo(x: number, y: number, z: number, radius: number, power: number): void {
    if (this.motion.far > 44) return;
    const a = Math.cos(this.heading), b = Math.sin(this.heading), cam = this.f.cam;
    this.beacons.halo(this.pose.x - cam.x + a*x + b*z, this.pose.y - cam.y + y,
      this.pose.z - cam.z + a*z - b*x, radius, colors[this.family], power * this.power);
  }

  jet(x: number, y: number, z: number, width = 1): void {
    const s = this.motion;
    if (s.thrust <= .01 || s.far >= JET_REACH) return;
    this.halo(x, y - .1, z, .61 * width, .61 * s.thrust);
    const size = jetLength(s.thrust, s.time, this.motor++, this.over + y);
    const e = this.f.put.effect, a = Math.cos(this.heading), b = Math.sin(this.heading);
    e[0] = s.time;
    e[1] = colors[this.family];
    e[2] = s.thrust;
    e[3] = packEffect(1, false, s.seed);
    uprightBone(this.rows, 0, a*x + b*z, y, a*z - b*x, width * (1 + .5 * s.thrust), size);
    this.submit(this.meshes.get("jet") ?? -1, true, size);
  }

  private trail(row: SupplyRow, tick: number, x: number, y: number, z: number, far: number, count: number): void {
    const pose = this.pose, old = this.prior;
    supplyPose(row, Math.max(row.release, tick - TRAIL_SECONDS * TICK_RATE * .2), TICK_RATE, old);
    const dx = old.x - pose.x, dy = old.y - pose.y, dz = old.z - pose.z, went = Math.hypot(dx, dy, dz);
    if (went < .01) return;
    const e = this.f.put.effect;
    e[0] = tick / TICK_RATE;
    e[1] = this.tier;
    e[2] = Math.min(1, (tick-row.release)/(.5*TICK_RATE)) * (1 - Math.max(0, (pose.along-.93)/.07));
    e[3] = packEffect(count, row.ringed, row.look);
    const wide = Math.max(.8, far * .0016) / .11, long = Math.min(TRAIL_MOST, pose.speed * .3);
    alongBone(this.rows, 0, x, y, z, dx/went, dy/went, dz/went, wide, long);
    this.submit(this.meshes.get("jet") ?? -1, true, long, true);
  }

  private washGround(row: SupplyRow, tick: number, pulse: number, lamp: number): void {
    const s = this.motion, cam = this.f.cam;
    if (s.thrust > .01 && this.over < WASH_HEIGHT && tick - (this.wash.get(row.id) ?? -Infinity) > WASH_EVERY*TICK_RATE) {
      this.wash.set(row.id, tick);
      this.details.groundDust(row.id, row.x, row.y, row.z, tick, 1.2 + 1.6 * (1 - this.over/WASH_HEIGHT), 3, 6);
    }
    const was = this.state.get(row.id);
    if (was !== undefined && was !== POSE_LANDED && this.pose.state === POSE_LANDED && this.pose.since < .5) {
      this.details.groundDust(row.id + 65536, row.x, row.y, row.z, tick, this.family === "red" ? 3.6 : 2.6, 22, 30);
    }
    this.state.set(row.id, this.pose.state);
    if (s.far > 55) return;
    const x = row.x - cam.x, y = row.y - cam.y, z = row.z - cam.z;
    const rgb = colors[this.family];
    const wave = s.leave < 0 ? s.time : s.leave - 1.26;
    if (wave >= 0 && wave < .84) {
      const spread = ease(0, .9, wave);
      const inward = this.family === "green" && s.leave > 0;
      this.beacons.ripple(x, y+.055, z, .8 + (inward ? 1-spread : spread) * (this.family === "red" ? 5 : 3.4), rgb, 1-spread);
    }
    if (this.lightEnd + 7 > this.lights.length) return;
    const l = this.lights, i = this.lightEnd;
    l[i] = x;
    const emitter = this.family === "red" ? lamp - .73 : this.family === "green" ? lamp - .65 : .62;
    l[i+1] = y + this.over + (s.thrust > .1 ? -.15 : emitter);
    l[i+2] = z;
    l[i+3] = 2.2 + .4 * Math.sin(s.time*2.4+s.seed) + .9*s.open + 6*s.thrust + 12*pulse;
    dropTint(rgb, this.tint);
    l[i+4] = this.tint[0]!;
    l[i+5] = this.tint[1]!;
    l[i+6] = this.tint[2]!;
    this.lightEnd += 7;
  }

  private readonly tint = new Float32Array(3);

  light(lights: FireLights): void {
    const l = this.lights;
    for (let i = 0; i < this.lightEnd; i += 7) {
      lights.add(l[i]!, l[i+1]!, l[i+2]!, l[i+3]!, l[i+4]!, l[i+5]!, l[i+6]!, .47, 0, 0, true);
    }
  }

  private submit(mesh: number, glow: boolean, scale: number, relative = false): void {
    const f = this.f, p = f.packet, cam = f.cam, b = this.rows;
    if (mesh < 0 || scale < .001 || p.transientCount >= p.transientIds.length ||
      p.drawCount + f.put.doubled >= f.put.limit || p.boneCount >= Math.min(p.tier.bones, MAX_BONES)) return;
    if (!relative) {
      b[3]! += this.pose.x - cam.x;
      b[7]! += this.pose.y - cam.y;
      b[11]! += this.pose.z - cam.z;
    }
    const x = b[3]!, y = b[7]!, z = b[11]!, radius = (f.assets.table.radius[mesh]! + .2) * scale;
    const dist = Math.max(1, Math.hypot(x,y,z) - radius) / Math.max(1, scale);
    const level = f.assets.choose(f.assets.table.error[mesh]!, dist, -1);
    f.assets.wantTextured(mesh, level, dist);
    const bone = p.boneCount++, first = p.transientCount++;
    p.bones.set(b, bone * BONE_FLOATS);
    f.transient.setSkinned(first, bone, this.dye);
    p.transientIds[first] = 0;
    const flags = DRAW_PLAIN | DRAW_SKINNED | (glow ? DRAW_EMISSIVE : 0);
    const before = p.drawCount;
    f.put.draw(mesh, level, TRANSIENT_BUFFER, first, 1, 0, 0, 0, flags,
      cam.passes(x-radius, y-radius, z-radius, x+radius, y+radius, z+radius));
    if (this.casts && !glow && p.drawCount > before) {
      f.casting.cast(mesh, p.drawLod[before]!, TRANSIENT_BUFFER, first, 1, 0, 0, 0, flags, this.casts);
    }
  }
}
