// Ground contacts come from the same bodies and surfaces already sampled for the scene.
import { AnimState, SPEED_STEP } from "../../shared/anim/pose.ts";
import { handleGen, handleIndex, makeHandle } from "../../shared/ids.ts";
import { madeBy } from "../../shared/net/made.ts";
import { MADE_METAL } from "../../shared/net/rockets.ts";
import { MAX_VIEW } from "../../shared/net/view.ts";
import type { DetailEntry } from "../../shared/pack/details.ts";
import { survivorKind } from "../../shared/sim/blockers.ts";
import { MODE_WALK, STANCE_STAND } from "../../shared/sim/character.ts";
import { GRIND } from "../../shared/sim/skate-state.ts";
import { isSkateboard, isWheelVehicle, type WheelVehicleDefinition } from "../../shared/sim/vehicle.ts";
import { WRECK } from "../../shared/world/breaking.ts";
import { grindAt } from "../../shared/world/grind.ts";
import { castWorld, HIT_NONE, HIT_STRUCTURE, rayHit } from "../../shared/world/ray.ts";
import { GROUND_BUILT, GROUND_GRASS, GROUND_SAND, GROUND_WATER, groundAt } from "./details/ground.ts";
import type { AppFrame } from "./frame.ts";
import type { Impacts } from "./impacts-late.ts";
import { STRIDE } from "./stride.ts";
import { WIELD } from "./wield-hooks.ts";

const RUN = 3.5, RANGE = 35, MOTION_MS = 100, PUFFS = 8;

export class ContactDetails {
  private readonly feet = new AnimState();
  private readonly handle = new Uint32Array(MAX_VIEW + 1);
  private readonly seen = new Uint32Array(MAX_VIEW + 1);
  private readonly x = new Float32Array(MAX_VIEW + 1);
  private readonly z = new Float32Array(MAX_VIEW + 1);
  private readonly ground = new Uint8Array(MAX_VIEW + 1);
  private readonly stride = new Float32Array(MAX_VIEW + 1);
  private readonly right = new Uint8Array(MAX_VIEW + 1);
  private readonly step?: DetailEntry;
  private readonly land?: DetailEntry;
  private readonly wheelDust: number;
  private readonly smoke: number;
  private readonly sparks: number;
  private last = -Infinity;
  private sample = 0;
  private puffs = 0;

  constructor(f: AppFrame) {
    const cues = f.pack.header.details?.sheets.find(s => s.owner === "core:survivor")?.cues;
    this.step = cues?.step?.effects[0];
    this.land = cues?.land?.effects[0];
    this.wheelDust = f.scene.details.effectOf("core:details/scuff");
    this.smoke = f.scene.details.effectOf("core:details/blast_smoke");
    this.sparks = f.scene.details.effectOf("core:details/blast_sparks");
  }

  frame(f: AppFrame, impacts: Impacts, loaded: boolean): void {
    const s = f.session, r = f.remote, me = handleIndex(s.ownHandle);
    for (let i = 0; i < s.events.length; i++) {
      const e = s.events[i]!;
      if (!e.melee || !e.struck || e.blown || f.reg.breakFamily[e.struck] === WRECK) continue;
      const dx = f.cam.x - e.x, dy = f.cam.y - e.y, dz = f.cam.z - e.z;
      const length = Math.hypot(dx, dy, dz) || 1;
      impacts.melee(e.struck, e.x, e.y, e.z, dx / length, dy / length, dz / length, f.sceneMs, true);
    }
    WIELD.impacts = impacts;
    for (let i = 0; i < s.impacts.length; i++) {
      const h = s.impacts[i]!;
      // A wielded blade's blow is thrown by its own code, as the blade is drawn to land.
      if (h.x === undefined || WIELD.taken?.has(h)) continue;
      let x = f.bx, y = f.by, z = f.bz;
      if (h.id !== me || h.generation !== handleGen(s.ownHandle)) {
        let j = 0;
        while (j < r.count && (r.id[j] !== h.id || r.gen[j] !== h.generation)) j++;
        if (j === r.count) continue;
        x = r.x[j]!; y = r.y[j]!; z = r.z[j]!;
      }
      const near = Math.hypot(x - f.bx, y - f.by, z - f.bz) < 3;
      impacts.melee(0, x + h.x, y + h.y!, z + h.z!, -h.dx, -h.dy, -h.dz, f.sceneMs, near);
    }

    if (f.sceneMs >= this.last && f.sceneMs - this.last < MOTION_MS) return;
    if (Math.abs(f.sceneMs - this.last) > 300) this.sample++;
    this.last = f.sceneMs;
    this.sample++;
    this.puffs = loaded ? 2 : PUFFS;
    const tier = f.scene.assets.tier.name, feet = (tier === "high" || tier === "ultra") && !!this.step;
    const b = s.own;
    if (feet && f.alive && s.driving < 0 && !b.seat && b.mode === MODE_WALK && survivorKind(f.reg, s.bodyKind)) {
      this.walk(f, MAX_VIEW, s.ownHandle, f.bx, f.by, f.bz, f.lookYaw, b.grounded, b.stance === STANCE_STAND && Math.hypot(b.vx, b.vz) >= RUN);
    }
    for (let i = 0; i < r.count; i++) {
      const kind = r.kind[i]!, v = f.reg.vehicle[kind];
      if (!v && (!feet || loaded || r.id[i] === me || r.seat[i] || !survivorKind(f.reg, kind))) continue;
      const x = r.x[i]!, y = r.y[i]!, z = r.z[i]!;
      if ((x - f.cam.x) ** 2 + (y - f.cam.y) ** 2 + (z - f.cam.z) ** 2 > RANGE * RANGE) continue;
      if (v) {
        if (this.puffs && r.vehicleGrounded[i] && isWheelVehicle(v) && ((r.id[i]! + this.sample) & 1) === 0) this.wheels(f, i, v);
      } else {
        const st = this.feet;
        st.unpack(r.anim[i]!, r.cue[i]!);
        if (st.mode === MODE_WALK && !st.dead && !st.out && !st.held)
          this.walk(f, i, makeHandle(r.id[i]!, r.gen[i]!), x, y, z, r.yaw[i]!, st.grounded, st.stance === STANCE_STAND && st.speed * SPEED_STEP >= RUN);
      }
    }
  }

  private walk(f: AppFrame, row: number, handle: number, x: number, y: number, z: number, yaw: number, down: boolean, run: boolean): void {
    const distance = Math.hypot(x - this.x[row]!, z - this.z[row]!);
    let entry: DetailEntry | undefined, offset = 0;
    if (this.seen[row] !== this.sample - 1 || this.handle[row] !== handle || distance > 3 || !down) this.stride[row] = 0;
    else if (!this.ground[row]) entry = this.land;
    else if (run) {
      this.stride[row] = this.stride[row]! + distance;
      if (this.stride[row]! >= STRIDE) {
        this.stride[row] = this.stride[row]! % STRIDE;
        this.right[row] = this.right[row]! ^ 1;
        offset = this.right[row] ? .13 : -.13;
        entry = this.step;
      }
    } else this.stride[row] = 0;
    this.x[row] = x; this.z[row] = z; this.ground[row] = +down; this.seen[row] = this.sample; this.handle[row] = handle;
    if (!entry || !this.puffs) return;
    x += offset * Math.cos(yaw); z -= offset * Math.sin(yaw);
    const ground = groundAt(f.world.hf, x, y, z);
    if (entry.on && !entry.on.includes(ground)) return;
    const seed = (this.sample ^ handle) >>> 0, range = entry.count;
    const n = range ? range[0] + seed % (range[1] - range[0] + 1) : -1;
    this.puffs--;
    f.scene.details.burst(entry.effect, x, y + .025, z, 0, 1, 0, seed, 1, n);
  }

  private wheels(f: AppFrame, i: number, vehicle: WheelVehicleDefinition): void {
    const r = f.remote, x = r.x[i]!, y = r.y[i]!, z = r.z[i]!, yaw = r.yaw[i]!;
    const sn = Math.sin(yaw), cs = Math.cos(yaw), seed = r.id[i]! ^ this.sample;
    if (isSkateboard(vehicle)) {
      if (r.vehicleGear[i] !== GRIND) return;
      const edge = grindAt(f.world, x, y, z, sn, cs, .4, 0, false);
      const def = edge && f.reg.defs[edge.kind];
      if (edge && def?.type === "structure" && madeBy(def.material) === MADE_METAL) {
        this.puffs--;
        f.scene.details.burst(this.sparks, edge.x, edge.y + .02, edge.z, -edge.dx * .8, .6, -edge.dz * .8, seed, .075, 2, -1, edge.y, Infinity, .2, .35);
      }
      return;
    }
    if (r.tyreSpeed[i]! < 3) return;
    const spec = vehicle.spec, rear = spec.axles?.at(-1), along = rear?.z ?? -spec.wheelbase / 2;
    const side = ((seed & 2) ? .5 : -.5) * (rear?.track ?? spec.track);
    const wx = x + along * sn + side * cs, wz = z + along * cs - side * sn;
    const top = y + Math.max(.8, spec.wheelRadius + Math.abs(along * Math.sin(r.vehicleGroundPitch[i]!)));
    const hit = castWorld(f.world, wx, top, wz, 0, -1, 0, top - y + spec.maxDrop + .3, true);
    if (hit === HIT_NONE) return;
    const floor = top - rayHit.t, ground = hit === HIT_STRUCTURE ? GROUND_BUILT : groundAt(f.world.hf, wx, floor, wz);
    if (ground === GROUND_WATER) return;
    if (ground === GROUND_GRASS || ground === GROUND_SAND) {
      this.puffs--;
      f.scene.details.burst(this.wheelDust, wx, floor + .04, wz, -sn * .8, .6, -cs * .8, seed, 1.25, 3, -1, floor);
    } else if (r.tyreSlip[i]! > 2.5) {
      this.puffs--;
      f.scene.details.burst(this.smoke, wx, floor + .05, wz, 0, 1, 0, seed, .08, 2, 0x817d79, floor, Infinity, .12, .45);
    }
  }
}
