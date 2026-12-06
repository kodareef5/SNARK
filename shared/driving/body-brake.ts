import { TICK_RATE } from "../coords.ts";
import { ASPHALT } from "../world/vehicle-surface.ts";
import { COMPACT_SIZE, type CarSize, type CarState, type Keys } from "./drive.ts";
import { surfaceAt } from "./plan.ts";
import type { DrivingWorld, Mover } from "./world.ts";

type Sight = {builtAt(x: number, z: number): boolean};

function crosses(curve: number, dx: number, dz: number, other: Mover, fx: number, fz: number,
  ahead: number, speed: number, size: CarSize): boolean {
  let across = dx*fz - dz*fx, drift = other.vx*fz - other.vz*fx;
  const inside = curve !== 0 && Math.sign(across) === Math.sign(curve);
  if (ahead < (inside ? -2*(size.halfLength+other.r) : -size.halfLength)) return false;
  const time = Math.min(1.5, Math.max(0, ahead+2*(size.halfLength+other.r))/Math.max(speed,.5));
  if (curve !== 0) {
    const radius = 1/curve, along = dx*fx + dz*fz, offset = across-radius;
    const distance = Math.hypot(along,offset), sign = -Math.sign(radius);
    drift = sign*((other.vx*fx+other.vz*fz)*along + drift*offset)/distance;
    across = sign*(distance-Math.abs(radius));
  }
  const later = across+drift*time, width = size.halfWidth+other.r+.3+.08*speed;
  return !(Math.min(across,later) >= width || Math.max(across,later) <= -width);
}

function backsInto(car: CarState, size: CarSize, stop: number, other: Mover, pad: number,
  steering: Int16Array, driven: number): boolean {
  const lock = Math.tan(size.maxSteer)/size.wheelbase;
  let lo = Number.isNaN(driven) ? Infinity : driven, hi = Number.isNaN(driven) ? -Infinity : driven;
  for (const s of steering) {
    lo = Math.min(lo,-s/127*lock);
    hi = Math.max(hi,-s/127*lock);
  }
  const half = size.wheelbase/2, steps = Math.ceil(stop/.1);
  const arcs = hi-lo > 8/127*lock ? 5 : 1;
  const rx = car.x-Math.sin(car.yaw)*half, rz=car.z-Math.cos(car.yaw)*half;
  for (let j=0; j<arcs; j++) {
    const curve = arcs>1 ? lo+(hi-lo)*j/(arcs-1) : (lo+hi)/2;
    let initial = Infinity;
    for (let i=0; i<=steps; i++) {
      const go=-Math.min(stop,i*.1), yaw=car.yaw+curve*go;
      const ax=Math.abs(curve)<1e-6 ? rx+Math.sin(car.yaw)*go : rx-(Math.cos(yaw)-Math.cos(car.yaw))/curve;
      const az=Math.abs(curve)<1e-6 ? rz+Math.cos(car.yaw)*go : rz+(Math.sin(yaw)-Math.sin(car.yaw))/curve;
      const fx=Math.sin(yaw), fz=Math.cos(yaw), dx=other.x-ax-fx*half, dz=other.z-az-fz*half;
      const x=Math.max(0,Math.abs(dx*fx+dz*fz)-size.halfLength);
      const z=Math.max(0,Math.abs(dx*fz-dz*fx)-size.halfWidth-pad);
      const distance=x*x+z*z;
      if (!i) initial=distance;
      if (distance<=other.r*other.r && distance<initial-1e-6) return true;
    }
  }
  return false;
}

/** The ordinary driver's existing body brake follows the current and commanded curves. */
export class BodyBrake {
  private readonly steering = new Int16Array(Math.ceil(.9*TICK_RATE));
  private index = 0;
  private x = NaN;
  private z = NaN;
  private yaw = NaN;
  private curve = 0;

  apply(w: DrivingWorld, sight: Sight | undefined, car: CarState, keys: Keys): void {
    this.index=(this.index+1)%this.steering.length;
    this.steering[this.index]=keys.moveX;
    const along=car.along ?? car.speed, speed=Math.abs(along);
    const dir=speed>=.5 ? Math.sign(along) : Math.sign(keys.moveZ);
    if (!dir || keys.done || !w.movers || !Number.isFinite(car.x+car.z+car.yaw+along)) return;
    const size=car.size ?? COMPACT_SIZE, brake=7*Math.min(1,surfaceAt(w,car.x,car.z).grip/ASPHALT.grip);
    const stop=speed*speed/(2*brake)+speed*.1+1.5, reach=stop+size.halfLength+24;
    if (!Number.isFinite(reach) || brake<=0) return;
    const fx=Math.sin(car.yaw)*dir, fz=Math.cos(car.yaw)*dir, moved=Math.hypot(car.x-this.x,car.z-this.z);
    if (!(moved<.3)) {
      const delta=car.yaw-this.yaw;
      if (moved<5) this.curve=(delta-2*Math.PI*Math.round(delta/(2*Math.PI)))/moved*Math.sign(along);
      this.x=car.x; this.z=car.z; this.yaw=car.yaw;
    }
    const steer=keys.moveX/127, held=brake/Math.max(speed*speed,1e-6);
    const target=Math.abs(steer)>.02 ? -Math.sign(steer)*Math.tan(Math.abs(steer)*size.maxSteer)/size.wheelbase : 0;
    const moving=dir>0 && speed>=.5, curve=moving ? Math.max(-held,Math.min(held,target)) : 0;
    for (const other of w.movers(car.x,car.z,reach,car.self ?? -1)) {
      if (other.car || !Number.isFinite(other.x+other.z+other.vx+other.vz+other.r)) continue;
      const dx=other.x-car.x, dz=other.z-car.z, distance=Math.hypot(dx,dz);
      if (distance>reach) continue;
      const toward=Math.max(0,-(other.vx*fx+other.vz*fz))*(speed/brake+.1);
      const ahead=dx*fx+dz*fz-size.halfLength-other.r;
      if (ahead-toward>stop) continue;
      if (dir<0 && Math.hypot(other.vx,other.vz)<.3) {
        if (!backsInto(car,size,stop,other,Math.max(.33,.3+.08*speed),this.steering,speed>=.05 ? this.curve : NaN)) continue;
      } else if (!crosses(curve,dx,dz,other,fx,fz,ahead,speed,size)
        && !(moving && crosses(this.curve,dx,dz,other,fx,fz,ahead,speed,size))) continue;
      if (sight) {
        const steps=Math.floor(distance/2);
        let blocked=false;
        for (let i=1;i<steps && !blocked;i++) blocked=sight.builtAt(car.x+dx*i/steps,car.z+dz*i/steps);
        if (blocked) continue;
      }
      keys.moveZ=speed>=.5 ? -dir*127 : 0;
      keys.handbrake=speed<.5;
      keys.want=0;
      return;
    }
  }
}
