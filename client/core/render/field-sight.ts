// What a client sees of its session's fields (../fields-seen.ts), and the hand-over of the fields' look to the scene
// and the program table. It comes with the fields' code (fields-late.ts), so a map with none never fetches it.
//
// A round stops where the server stops it: the shared table's ray at the tick the world is drawn at, which is the tick
// the server judges a shot at. The ray is asked as for a shooter no shell lets through, and a shell the own body passes
// is walked through by asking again past it. Each shell a round, a blast or another's told shot ends on is struck: the
// pass ripples it and the sounds ring it.

import { FIELD_HIDDEN } from "../../../shared/sim/field-flags.ts";
import { FIELD_MOST, FIELD_UP, type FieldStanding, type Fields } from "../../../shared/sim/fields.ts";
import type { ClientFields } from "../fields-late.ts";
import { FIELDS_SEEN, STRIKE_FLOATS, type FieldsSeen } from "../fields-seen.ts";
import type { ClientSession } from "../session.ts";
import { FIELD_FRAGMENT, FIELD_VERTEX } from "./field-shell.ts";
import { FieldShells } from "./passes/fields.ts";
import { LATE } from "./programs.ts";
import { Scene } from "./scene.ts";

/** Strikes kept, the newest. */
export const STRIKES = 32;
/** How far a told end may lie off a shell and still be its, in metres. */
export const TOLD_NEAR = 0.05;
/** How hard a blast strikes a shell, and how far off its middle may be and still strike it, past its reach. */
export const BLAST_STRENGTH = 2;
const BLAST_NEAR = 1;
/** Shells a round may pass through before its way is given up. */
const PASSES = 8;
/** Metres past a shell passed at which the ray is asked again. */
const PAST = 0.01;

export class FieldSight implements FieldsSeen {
  table: Fields | null = null;
  standing: FieldStanding | null = null;
  tick = 0;
  readonly strikes = new Float64Array(STRIKES * STRIKE_FLOATS);
  struck = 0;

  frame(s: ClientSession, _now: number): void {
    const fields = s.fields as ClientFields | null;
    this.table = fields?.table ?? null;
    this.standing = fields?.standing ?? null;
    this.tick = s.shown;
  }

  stop(x: number, y: number, z: number, dx: number, dy: number, dz: number, maxT: number, mine: boolean): number {
    const t = this.table;
    if (!t || t.rows === 0) return Infinity;
    let from = 0;
    for (let k = 0; k < PASSES && from < maxT; k++) {
      const hit = t.ray(0, x + dx * from, y + dy * from, z + dz * from, dx, dy, dz, maxT - from, this.tick);
      if (hit === Infinity) return Infinity;
      if (!mine || !this.standing || !this.standing.passes(t.hit, this.tick)) return from + hit;
      from += hit + PAST;
    }
    return Infinity;
  }

  ended(x: number, y: number, z: number, now: number): void {
    const t = this.table;
    if (!t || t.rows === 0) return;
    for (let i = 0; i < FIELD_MOST; i++) {
      if (!this.shows(t, i)) continue;
      const d = Math.hypot(x - t.x[i]!, y - t.y[i]!, z - t.z[i]!);
      if (Math.abs(d - t.radiusAt(i, this.tick)) <= TOLD_NEAR) this.strike(i, x, y, z, now, 1);
    }
  }

  blast(x: number, y: number, z: number, reach: number, now: number): void {
    const t = this.table;
    if (!t || t.rows === 0) return;
    for (let i = 0; i < FIELD_MOST; i++) {
      if (!this.shows(t, i)) continue;
      const cx = t.x[i]!, cy = t.y[i]!, cz = t.z[i]!, r = t.radiusAt(i, this.tick);
      const d = Math.hypot(x - cx, y - cy, z - cz);
      if (!(d > 0) || Math.abs(d - r) > Math.min(reach, 3) + BLAST_NEAR) continue;
      const k = r / d;
      this.strike(i, cx + (x - cx) * k, cy + (y - cy) * k, cz + (z - cz) * k, now, BLAST_STRENGTH);
    }
  }

  /** Whether row `i` stands as a shell that is drawn. */
  private shows(t: Fields, i: number): boolean {
    return t.used[i] !== 0 && t.stateAt(i, this.tick) === FIELD_UP && (t.flagsAt(i, this.tick) & FIELD_HIDDEN) === 0;
  }

  private strike(row: number, x: number, y: number, z: number, now: number, strength: number): void {
    const o = (this.struck++ % STRIKES) * STRIKE_FLOATS, s = this.strikes;
    s[o] = x;
    s[o + 1] = y;
    s[o + 2] = z;
    s[o + 3] = row;
    s[o + 4] = now;
    s[o + 5] = strength;
  }
}

const sights = new WeakMap<ClientSession, FieldSight>();

FIELDS_SEEN.of = (s) => {
  if (!s.fields) return null;
  let sight = sights.get(s);
  if (!sight) sights.set(s, (sight = new FieldSight()));
  return sight;
};
Scene.fields = (assets) => new FieldShells(assets);
LATE.field = { vertex: FIELD_VERTEX, fragment: FIELD_FRAGMENT };
