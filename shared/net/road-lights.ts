import type { BitReader, BitWriter } from "./codec.ts";

export const ROAD_LIGHTS_MOST = 8;
export const ROAD_LIGHTS_EVERY = 6;
export const ROAD_LIGHTS_REACH = 500;
const ANGLE = 256 / (2 * Math.PI);

export interface RoadLightRow {
  handle: number;
  kind: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  reverse: boolean;
}

/** Coordinates in sixteenths of a metre and one byte per angle leave eight cars under 160 bytes. */
export function writeRoadLight(w: BitWriter, handle: number, kind: number, x: number, y: number, z: number, yaw: number, pitch: number, roll: number, reverse: boolean): void {
  w.u32(handle);
  w.u16(kind);
  w.sbits(Math.round(x * 16), 24);
  w.sbits(Math.round(y * 16), 24);
  w.sbits(Math.round(z * 16), 24);
  w.u8(Math.round(yaw * ANGLE));
  w.u8(Math.round(pitch * ANGLE));
  w.u8(Math.round(roll * ANGLE));
  w.bool(reverse);
}

export function readRoadLight(r: BitReader, out: RoadLightRow): void {
  out.handle = r.u32();
  out.kind = r.u16();
  out.x = r.sbits(24) / 16;
  out.y = r.sbits(24) / 16;
  out.z = r.sbits(24) / 16;
  out.yaw = r.sbits(8) / ANGLE;
  out.pitch = r.sbits(8) / ANGLE;
  out.roll = r.sbits(8) / ANGLE;
  out.reverse = r.bool();
}
