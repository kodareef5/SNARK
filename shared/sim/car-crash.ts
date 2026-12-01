// One contact a road car's driver can feel, in world metres and metres per second.
import type { VehicleContact } from "./vehicle.ts";

export interface CarCrash {
  x: number; y: number; z: number;
  nx: number; ny: number; nz: number;
  speed: number;
}

export const CRASH_SPEED = 5;
export const HEAVY_CRASH = 18;
export const GLASS_CRASH = 25;
export const CRASH_REARM = 6;

export function recordCarCrash(step: { crash?: CarCrash }, hit: VehicleContact, speed: number, x: number, y: number, z: number): void {
  if (speed <= (hit.ny > .4 ? 12 : CRASH_SPEED) || speed <= (step.crash?.speed ?? 0)) return;
  step.crash = { x: hit.x ?? x, y: hit.y ?? y, z: hit.z ?? z, nx: hit.nx, ny: hit.ny, nz: hit.nz, speed };
}
