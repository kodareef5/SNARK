// A body rounded as the entity columns keep it, so a practice step without a host matches the game's.
import type { Body } from "../../shared/sim/character.ts";


const f32 = new Float32Array(1), u8 = new Uint8Array(1), u16 = new Uint16Array(1), u32 = new Uint32Array(1), i32 = new Int32Array(1);
const F = (v: number): number => ((f32[0] = v), f32[0]!);
const U8 = (v: number): number => ((u8[0] = v), u8[0]!);
const U16 = (v: number): number => ((u16[0] = v), u16[0]!);

/** The body as the entity columns keep it (shared/sim/entities.ts storeBody, then loadBody): each field in its column's type. */
export function stored(b: Body): void {
  b.x = F(b.x); b.y = F(b.y); b.z = F(b.z);
  b.vx = F(b.vx); b.vy = F(b.vy); b.vz = F(b.vz);
  b.mode = U8(b.mode); b.stance = U8(b.stance);
  b.stamina = ((i32[0] = b.stamina), i32[0]!);
  b.mflags = U8(b.mflags);
  b.react = ((u32[0] = b.react), u32[0]!);
  b.reactTicks = U8(b.reactTicks);
  b.yaw = U16(b.yaw);
  b.act = U8(b.act); b.actTicks = U8(b.actTicks); b.rounds = U8(b.rounds); b.bloom = U8(b.bloom); b.kick = U8(b.kick);
  b.jetSpent = U16(b.jetSpent); b.jetThrust = U8(b.jetThrust); b.jetKeys = U8(b.jetKeys); b.jetJumpTap = U8(b.jetJumpTap);
  b.jetRecovery = U8(b.jetRecovery); b.jetArmed = U8(b.jetArmed); b.jetCharge = U8(b.jetCharge); b.jetCoast = U8(b.jetCoast);
  b.regenWait = U16(b.regenWait); b.rollWait = U16(b.rollWait); b.glide = U8(b.glide); b.glideKeys = U8(b.glideKeys);
  b.creatureMode = U8(b.creatureMode); b.creatureCooldown = U16(b.creatureCooldown); b.creaturePrimaryCooldown = U16(b.creaturePrimaryCooldown);
  b.creaturePower = U8(b.creaturePower); b.creatureSide = U8(b.creatureSide);
}

/** A body's fields of number or true-false, by name: what the parity check compares. */
