// A vehicle's pose, ride and drive as the view packs them for those who watch it (shared/net/view.ts). The page reads
// them in its first frame; the step that writes them is vehicle-body.ts.
import { TAU, clamp } from "../math/scalar.ts";

// Remote presentation: one active bit, three signed 10-bit angles, plus a separate 16-bit wheel angle.
const ANGLE = 511 / (TAU / 4);
const angle = (n: number): number => Math.round(clamp(n, -TAU / 4, TAU / 4) * ANGLE) & 1023;
const unpack = (n: number): number => ((n & 512) ? (n & 1023) - 1024 : n & 1023) / ANGLE;
export function packVehiclePose(pitch: number, roll: number, steering: number): number { return (0x80000000 | angle(pitch) | (angle(roll) << 10) | (angle(steering) << 20)) >>> 0; }
export const unpackVehiclePitch = (n: number): number => unpack(n);
export const unpackVehicleRoll = (n: number): number => unpack(n >>> 10);
export const unpackVehicleSteering = (n: number): number => unpack(n >>> 20);
export const quantVehicleWheel = (n: number): number => Math.round(n * 65536 / TAU) & 65535;
export const unpackVehicleWheel = (n: number): number => n * TAU / 65536;

/** Wheel support plane, chassis heave and ground contact, separate from body roll/pitch. */
export function packVehicleRide(pitch: number, roll: number, offset: number, grounded = true): number {
  const heave = Math.round(clamp(offset, -0.5, 0.5) * 1022) & 1023;
  return (angle(pitch) | (angle(roll) << 10) | (heave << 20) | (grounded ? 0x40000000 : 0)) >>> 0;
}
export const unpackVehicleGroundPitch = (n: number): number => unpack(n);
export const unpackVehicleGroundRoll = (n: number): number => unpack(n >>> 10);
export const unpackVehicleRideOffset = (n: number): number => { const v = (n >>> 20) & 1023; return (v & 512 ? v - 1024 : v) / 1022; };
export const vehicleRideGrounded = (n: number): boolean => (n & 0x40000000) !== 0;
/** Observer engine state is presentation data; the driver's prediction receives the full mechanical Body. */
export function packVehicleDrive(gear: number, rpm: number, shifting: boolean, lightMode = 0, missingPanels = 0): number {
  return ((Math.round(clamp(gear, -1, 12)) + 1) | (Math.round(clamp(rpm, 0, 32767)) << 4) | (shifting ? 1 << 19 : 0) | ((lightMode & 3) << 20) | (missingPanels << 22)) >>> 0;
}
export const unpackVehicleGear = (n: number): number => (n & 15) - 1;
export const unpackVehicleRpm = (n: number): number => (n >>> 4) & 32767;
export const unpackVehicleMissingPanels = (n: number): number => n >>> 22;
export const unpackVehicleLightMode = (n: number): number => (n >>> 20) & 3;
export const vehicleShifting = (n: number): boolean => (n & (1 << 19)) !== 0;
