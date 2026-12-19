// A Parasaur's watch as the wire carries it (EVENT_SENTRY): the server writes one scan, the client reads it back.
import type { BitReader, BitWriter } from "../net/codec.ts";
import { MAX_NAME_BYTES, SENTRY_TARGETS } from "../net/protocol.ts";

export interface Sensed {
  x: number;
  y: number;
  z: number;
  /** A SENSED_ value. */
  kind: number;
  /** Told by a sentry whose species `tells`, else 0 and "". */
  species: number;
  level: number;
  name: string;
}

export interface SentryScan {
  /** The sentry's entity handle. */
  sentry: number;
  radius: number;
  /** A SENTRY_ value. */
  mode: number;
  tells: boolean;
  targets: Sensed[];
}

/** Writes a scan after its event kind. Targets past SENTRY_TARGETS are left out. */
export function writeSentryScan(w: BitWriter, s: SentryScan): void {
  w.u32(s.sentry);
  w.f32(s.radius);
  w.u8(s.mode);
  w.bool(s.tells);
  const n = Math.min(SENTRY_TARGETS, s.targets.length);
  w.u8(n);
  for (let i = 0; i < n; i++) {
    const t = s.targets[i]!;
    w.f32(t.x); w.f32(t.y); w.f32(t.z);
    w.bits(t.kind, 2);
    if (!s.tells) continue;
    w.u16(t.species);
    w.u16(t.level);
    w.string(t.name);
  }
}

/** Reads a scan after its event kind, or null where it is malformed. */
export function readSentryScan(r: BitReader): SentryScan | null {
  const sentry = r.u32(), radius = r.f32(), mode = r.u8(), tells = r.bool(), n = r.u8();
  if (!sentry || !(radius > 0 && radius <= 1000) || mode > 2 || n > SENTRY_TARGETS) return null;
  const targets: Sensed[] = [];
  for (let i = 0; i < n; i++) {
    const x = r.f32(), y = r.f32(), z = r.f32(), kind = r.bits(2);
    const species = tells ? r.u16() : 0, level = tells ? r.u16() : 0, name = tells ? r.string(MAX_NAME_BYTES) : "";
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    targets.push({ x, y, z, kind, species, level, name });
  }
  return r.overflow ? null : { sentry, radius, mode, tells, targets };
}

/** What a tame's watch is told as, in 2 bits: 0 where it cannot stand watch, else 1 plus its SENTRY_ mode. */
export function watchOf(def: { readonly type: string; readonly sentry?: unknown } | null | undefined, team: number, sentry: number): number {
  return def?.type === "species" && def.sentry && team !== 0 ? 1 + Math.min(2, sentry) : 0;
}
