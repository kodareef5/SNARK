// Fields' shells (shared/sim/fields.ts), as the session's table has them at the tick the world is drawn at: one draw a
// shell (../field-shell.ts), the nearest whole as the tier says and the rest as a rim, MOST_DRAWN at the most, listed
// far to near so each veils what is behind it. A shell rises and falls by the Tek phase wall's dissolve about the tick
// its change takes effect, and blinks while its pool is nearly spent. The two nearest are written into the frame block
// (fFields) where they meet the ground (../field-line.ts). Two struck shells in view can ripple. The visible dry
// shells nearest the eye, as many as the tier fogs by, the water's level and its colour are written into fDry
// (../dry-path.ts), whether their shells are drawn or not.

import { TICK_RATE } from "../../../../shared/coords.ts";
import { FIELD_DRY, FIELD_HIDDEN } from "../../../../shared/sim/field-flags.ts";
import { FIELD_LEAD, FIELD_MOST, FIELD_UP, type Fields } from "../../../../shared/sim/fields.ts";
import type { MapWater } from "../../../../shared/world/water.ts";
import type { Assets } from "../../assets/assets.ts";
import { STRIKE_FLOATS, type FieldsSeen } from "../../fields-seen.ts";
import { srgbToLinear } from "../color-space.ts";
import { DRY_BREAKS, DRY_COUNT, DRY_INSIDE, DRY_LEVEL, DRY_LIGHT, DRY_SHELLS, DRY_SHOWN } from "../dry-path.ts";
import { FieldCharge } from "../field-charge.ts";
import { LOOK_RIM, LOOK_SHELL, LOOK_TEK, PHASE_SECONDS, STRIKE_STEP, SHELL_DRY, SHELL_FRIENDLY, SHELL_INSIDE, SHELL_WHOLE, putCanopy, putShell, strikeLife } from "../field-shell.ts";
import { BONE_FLOATS, DRAW_BLEND, DRAW_FIELD, DRAW_PLAIN, DRY_AT, DRY_LANES, DRY_MOST, FIELD_LANES, FIELDS_AT, TRANSIENT_BUFFER, type FramePacket } from "../packet.ts";
import { skyShown } from "../surface.ts";
import type { Frame } from "../pass.ts";
import type { FieldPass } from "../scene.ts";

/** Shells a frame draws at the most, and metres past which none is. */
export const MOST_DRAWN = 8;
export const FIELD_REACH = 2048;
/** The fields' clock comes round in this many seconds, a whole number of the sweep's turns. */
const CLOCK_TURN = (200 * Math.PI) / 1.7;
/** How strongly a shell of each look meets the ground: Tek's, the orb's rim, the orb's shell. */
const LINE_OF_LOOK = [1, 0, 0.6];
/** The light an orb's look takes by day, when the orb casts none, after exposure. */
const DAY_TINT = [0.42, 0.5, 0.58];

interface DryShell {
  x: number;
  y: number;
  z: number;
  r: number;
  gap: number;
  visible: boolean;
  centre: number;
  level: number;
}

/** A lake the shell reaches from the bank. Test the closest point of each candidate square. */
function shoreLevel(w: MapWater, x: number, y: number, z: number, r: number): number {
  const { cell, box, surface } = w;
  for (let b = 1; b < surface.length; b++) {
    const level = surface[b]!, reach = r * r - Math.max(0, y - level) ** 2;
    if (reach <= 0) continue;
    const o = 4 * b;
    const x0 = Math.max(box[o]!, Math.floor((x - r) / cell) * cell), x1 = Math.min(box[o + 2]!, x + r);
    if (x0 >= x1) continue;
    const z0 = Math.max(box[o + 1]!, Math.floor((z - r) / cell) * cell), z1 = Math.min(box[o + 3]!, z + r);
    for (let j = z0; j < z1; j += cell) {
      const left = reach - Math.max(0, j - z, z - j - cell) ** 2;
      if (left <= 0) continue;
      for (let i = x0; i < x1; i += cell) {
        if (Math.max(0, i - x, x - i - cell) ** 2 < left && w.bodyAt(i, j) === b) return level;
      }
    }
  }
  return -Infinity;
}

/** Row `i`'s dissolve at `tick`: 0 standing whole, up to 1 all gone; -1 where nothing of it is drawn. */
export function phaseOf(t: Fields, i: number, tick: number): number {
  const up = t.state[i] === FIELD_UP, wasUp = t.wasState[i] === FIELD_UP;
  // The dissolve runs from the change's news, FIELD_LEAD before it takes effect.
  const u = (tick - (t.since[i]! - FIELD_LEAD)) / (PHASE_SECONDS * TICK_RATE);
  if (up && !wasUp) return u <= 0 ? -1 : u >= 1 ? 0 : 1 - u;
  if (!up && wasUp) return u <= 0 ? 0 : u >= 1 ? -1 : u;
  return t.stateAt(i, tick) === FIELD_UP ? 0 : -1;
}

/** How a shell whose pool is in `stage` eighths shows at `now` ms: 1, or a stutter once it is nearly spent. */
export function blinkOf(stage: number, now: number): number {
  if (stage > 1) return 1;
  const t = (now % 700) / 700, dip = t < 0.08 || (t > 0.16 && t < 0.22) ? 0.25 : 1;
  return stage === 0 ? 0.8 * dip : dip;
}

export class FieldShells implements FieldPass {
  seen: FieldsSeen | null = null;
  orbLight: Float64Array | null = null;
  deep: ArrayLike<number> | null = null;
  /** What the last frame drew: shells whole, shells as a rim, and draws. */
  whole = 0;
  rims = 0;
  draws = 0;
  /** The mesh, or -1 while the pack has none. */
  private readonly mesh: number;
  private readonly canopy: number;
  /** Visible rows by distance to the surface. Each row keeps its signed distance, radius and dissolve. */
  private n = 0;
  private readonly rows = new Int32Array(MOST_DRAWN);
  private readonly radius = new Float64Array(FIELD_MOST);
  private readonly gap = new Float64Array(FIELD_MOST);
  private readonly phase = new Float64Array(FIELD_MOST);
  private readonly strikeSets = new Uint8Array(MOST_DRAWN);
  private readonly tint = new Float64Array(3);
  /** Active dry shells in table order, and the nearest by signed distance. */
  private readonly drySources: DryShell[] = [];
  private readonly waterline = new Float64Array(FIELD_MOST);
  private readonly dryRows: DryShell[] = [];
  private dryCount = 0;
  private shoreMap: MapWater | null = null;
  private sea = NaN;
  private eyeX = NaN;
  private eyeZ = NaN;
  private here = -Infinity;
  private readonly water = new Float64Array(3);
  /** Draws kept for this frame's shells (Draws.hold). */
  private held = 0;
  private readonly charge = new FieldCharge();

  constructor(assets: Assets) {
    this.canopy = assets.table.find("core:tek_canopy");
    this.mesh = assets.table.find("core:field_shell");
  }

  update(f: Frame): void {
    const frame = f.packet.frame;
    frame.fill(0, FIELDS_AT, FIELDS_AT + FIELD_LANES * 4);
    frame.fill(0, DRY_AT, DRY_AT + DRY_LANES * 4);
    this.n = 0;
    this.held = 0;
    const seen = this.seen, t = seen?.table;
    if (!seen || !t) return;
    this.charge.begin(t);
    if (t.rows === 0) return;
    const tick = seen.tick, cam = f.cam, hf = f.world.hf;
    // Water pages replace the map when their squares change.
    if (this.shoreMap !== hf.water || this.sea !== hf.seaLevel) {
      this.shoreMap = hf.water;
      this.sea = hf.seaLevel;
      this.eyeX = NaN;
      this.drySources.length = 0;
    }
    let count = 0, resort = false;
    for (let i = 0; i < FIELD_MOST; i++) {
      if (t.used[i] === 0) continue;
      const flags = t.flagsAt(i, tick), amount = (flags & FIELD_HIDDEN) === 0 ? phaseOf(t, i, tick) : -1;
      if (!(flags & FIELD_HIDDEN) && t.look[i] === LOOK_TEK) this.charge.select(cam, t, i, tick);
      const dry = (flags & FIELD_DRY) !== 0 && t.stateAt(i, tick) === FIELD_UP;
      if (!dry && amount < 0) continue;
      const r = t.radiusAt(i, tick), x = t.x[i]!, y = t.y[i]!, z = t.z[i]!;
      if (!(r > 0)) continue;
      const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
      const distance = Math.hypot(dx, dy, dz) - r, near = distance <= FIELD_REACH;
      const visible = near && (distance <= 0 || cam.boxVisible(dx - r, dy - r, dz - r, dx + r, dy + r, dz + r));
      // A scheduled change can take effect between frames without a new field message.
      this.waterline[i] = -Infinity;
      if (dry) {
        let s = this.drySources[count];
        if (!s || s.x !== x || s.y !== y || s.z !== z) {
          s = this.drySources[count] = { x, y, z, r: 0, gap: Infinity, visible: false, centre: hf.waterAt(x, z), level: -Infinity };
        }
        if (s.r !== r || near !== (s.gap <= FIELD_REACH)) {
          s.level = s.centre;
          if (y - r >= s.level) s.level = hf.water && near ? shoreLevel(hf.water, x, y, z, r) : -Infinity;
          s.r = r;
          resort = true;
        }
        // A turn can reveal a lake behind the nearest shells without changing their distances.
        if (s.gap !== distance || s.visible !== visible) resort = true;
        s.visible = visible;
        s.gap = distance;
        this.waterline[i] = s.level;
        count++;
      }
      if (amount < 0 || !visible) continue;
      const gap = Math.abs(distance);
      let k = this.n;
      while (k > 0 && Math.abs(this.gap[this.rows[k - 1]!]!) > gap) k--;
      if (k === MOST_DRAWN) continue;
      if (this.n < MOST_DRAWN) this.n++;
      for (let j = this.n - 1; j > k; j--) this.rows[j] = this.rows[j - 1]!;
      this.rows[k] = i;
      this.gap[i] = distance;
      this.radius[i] = r;
      this.phase[i] = amount;
    }
    if (count > 0) this.dry(f, count, resort || count !== this.dryCount);
    this.dryCount = count;
    frame[FIELDS_AT + 10] = (f.now / 1000) % CLOCK_TURN;
    for (let k = 0; k < 2 && k < this.n; k++) this.lanes(frame, t, seen, k, tick, f.now, cam.x, cam.y, cam.z);
    // A full frame keeps room for the shells, each of which may be drawn near and far: a dome left out lets a raider walk into it unseen.
    this.held = 2 * this.n;
    f.put.hold(this.held);
  }

  canopies(f: Frame, bones: Uint16Array, count: number): void {
    const mesh = this.canopy;
    if (mesh < 0) return;
    const { packet: p, put, cam, assets } = f;
    p.frame[FIELDS_AT + 10] = (f.now / 1000) % CLOCK_TURN;
    put.effect.fill(0);
    put.glow[0] = .048; put.glow[1] = .46; put.glow[2] = 1.38; put.glow[3] = 0;
    const m = p.bones;
    for (let i = 0; i < count; i++) {
      if (p.transientCount >= p.transientIds.length || p.drawCount + put.doubled + 2 > put.limit) break;
      const at = bones[i]! * BONE_FLOATS;
      const cx = m[at+3]! + m[at+1]!*3.3, cy = m[at+7]! + m[at+5]!*3.3, cz = m[at+11]! + m[at+9]!*3.3;
      const r = 1.24, passes = cam.passes(cx-r, cy-r, cz-r, cx+r, cy+r, cz+r);
      if (!passes) continue;
      const first = p.transientCount++;
      assets.want(mesh, 0, Math.max(1, Math.hypot(cx, cy, cz) - r));
      putCanopy(p.transient, first, m, at);
      p.transientIds[first] = 0;
      const from = p.drawCount;
      put.draw(mesh, 0, TRANSIENT_BUFFER, first, 1, 0, 0, 0, DRAW_FIELD | DRAW_BLEND | DRAW_PLAIN, passes);
      put.boxRows(from, p.drawCount, cx-r, cy-r, cz-r, cx+r, cy+r, cz+r);
    }
    put.glow.fill(0);
  }

  draw(f: Frame): void {
    this.whole = this.rims = this.draws = 0;
    if (this.seen?.table) this.charge.draw(f, this.seen);
    f.put.release(this.held);
    this.held = 0;
    const seen = this.seen, t = seen?.table;
    if (!seen || !t || this.n === 0 || this.mesh < 0) return;
    const p = f.packet, cam = f.cam, put = f.put, tick = seen.tick, mesh = this.mesh;
    const errors = f.assets.table.error[mesh]!;
    this.tints();
    put.effect.fill(0);
    // The nearest in view, then drawn far to near.
    const whole = f.tier.fields.whole;
    let sets = 0;
    this.strikeSets.fill(0);
    for (let k = 0; k < this.n && k < whole && sets < 2; k++) {
      const i = this.rows[k]!;
      if (seen.strikeUntil[i]! > f.now && this.strikes(p.frame, t, seen, i, sets, f.now)) this.strikeSets[k] = ++sets;
    }
    for (let c = this.n - 1; c >= 0; c--) {
      const i = this.rows[c]!;
      if (p.transientCount >= p.transientIds.length || p.drawCount + put.doubled + 2 > put.limit) break;
      const r = this.radius[i]!, look = t.look[i]!;
      const x = t.x[i]! - cam.x, y = t.y[i]! - cam.y, z = t.z[i]! - cam.z;
      const inside = this.gap[i]! < 0;
      const isWhole = c < whole;
      const dry = this.waterline[i] !== -Infinity;
      const flags = (inside ? SHELL_INSIDE : 0) | (seen.standing?.passes(i, tick) ? SHELL_FRIENDLY : 0) | (isWhole ? SHELL_WHOLE : 0) | (dry ? SHELL_DRY : 0);
      const first = p.transientCount++;
      putShell(p.transient, first, x, y, z, r, flags, this.strikeSets[c]!, look, blinkOf(t.stage[i]!, f.now), this.phase[i]!);
      p.transientIds[first] = 0;
      const near = Math.max(1, Math.abs(this.gap[i]!)) / r;
      const level = f.assets.choose(errors, near, -1);
      f.assets.want(mesh, level, near);
      const tinted = look === LOOK_RIM || look === LOOK_SHELL;
      for (let ch = 0; ch < 3; ch++) put.glow[ch] = tinted ? this.tint[ch]! : 0;
      put.glow[3] = dry ? this.waterline[i]! - cam.y : 0;
      const from = p.drawCount;
      put.draw(mesh, level, TRANSIENT_BUFFER, first, 1, 0, 0, 0, DRAW_FIELD | DRAW_BLEND | DRAW_PLAIN, cam.passes(x - r, y - r, z - r, x + r, y + r, z + r));
      put.boxRows(from, p.drawCount, x - r, y - r, z - r, x + r, y + r, z + r);
      if (p.drawCount === from) continue;
      this.draws += p.drawCount - from;
      if (isWhole) this.whole++;
      else this.rims++;
    }
    put.glow.fill(0);
  }

  /** The ground contact of the kth nearest shell. */
  private lanes(frame: Float32Array, t: Fields, seen: FieldsSeen, k: number, tick: number, now: number, ex: number, ey: number, ez: number): void {
    const i = this.rows[k]!, r = this.radius[i]!, at = FIELDS_AT + k * 4;
    const cx = t.x[i]!, cy = t.y[i]!, cz = t.z[i]!;
    frame[at] = cx - ex;
    frame[at + 1] = cy - ey;
    frame[at + 2] = cz - ez;
    frame[at + 3] = r;
    // Its sign is whether the eye's body passes it.
    const line = (1 - this.phase[i]!) * blinkOf(t.stage[i]!, now) * (LINE_OF_LOOK[t.look[i]!] ?? 1);
    frame[FIELDS_AT + 8 + k] = seen.standing?.passes(i, tick) ? line : -line;
  }

  /** A volley can evict a shell's last live strike before its expiry. */
  private strikes(frame: Float32Array, t: Fields, seen: FieldsSeen, i: number, set: number, now: number): boolean {
    const cx = t.x[i]!, cy = t.y[i]!, cz = t.z[i]!;
    const s = seen.strikes, total = Math.min(seen.struck, s.length / STRIKE_FLOATS);
    const first = FIELDS_AT + 12 + set * 16;
    let lane = first;
    for (let n = 1; n <= total && lane < first + 16; n++) {
      const o = ((seen.struck - n) % (s.length / STRIKE_FLOATS)) * STRIKE_FLOATS;
      if (s[o + 3] !== i) continue;
      const age = (now - s[o + 4]!) / 1000, strength = s[o + 5]!;
      if (age < 0 || age >= strikeLife(strength)) continue;
      const dx = s[o]! - cx, dy = s[o + 1]! - cy, dz = s[o + 2]! - cz, l = Math.hypot(dx, dy, dz);
      if (!(l > 0)) continue;
      frame[lane] = dx / l;
      frame[lane + 1] = dy / l;
      frame[lane + 2] = dz / l;
      frame[lane + 3] = STRIKE_STEP * strength + age;
      lane += 4;
    }
    return lane > first;
  }

  /**
   * fDry: the standing dry shells, those the eye is inside first and then by how far the eye is from the shell, as many
   * as the tier holds, within FIELD_REACH; the level of the water at the eye, or over the nearest dry shell where the
   * eye has none; whether the eye is inside any of them, hidden or not; whether one held crosses the level; and the
   * water's fog colour, as the scene fogs under water.
   */
  private dry(f: Frame, count: number, resort: boolean): void {
    const frame = f.packet.frame, cam = f.cam, hf = f.world.hf, rows = this.dryRows;
    if (resort) {
      rows.length = 0;
      for (let i = 0; i < count; i++) {
        const s = this.drySources[i]!;
        if (!s.visible || s.level === -Infinity) continue;
        let k = rows.length;
        while (k > 0 && rows[k - 1]!.gap > s.gap) k--;
        if (k === DRY_MOST) continue;
        for (let j = Math.min(rows.length, DRY_MOST - 1); j > k; j--) rows[j] = rows[j - 1]!;
        rows[k] = s;
      }
    }
    if (rows.length === 0) return;
    if (this.eyeX !== cam.x || this.eyeZ !== cam.z) {
      this.eyeX = cam.x;
      this.eyeZ = cam.z;
      this.here = hf.waterAt(cam.x, cam.z);
    }
    const here = this.here, nearest = rows[0]!, inside = nearest.gap < 0;
    // On a dry bank the sea datum can be far below the lake, even just outside the shell.
    const bank = here < nearest.level && (inside || cam.y >= nearest.level) && here <= hf.heightAt(cam.x, cam.z);
    const level = (here === -Infinity || bank ? nearest.level : here) - cam.y;
    frame[DRY_LEVEL] = level;
    frame[DRY_INSIDE] = inside ? 1 : 0;
    const most = Math.min(rows.length, f.tier.fields.dry);
    for (let k = 0; k < most; k++) {
      const s = rows[k]!, o = DRY_SHELLS + 4 * k;
      frame[DRY_COUNT] = k + 1;
      frame[o] = s.x - cam.x;
      frame[o + 1] = s.y - cam.y;
      frame[o + 2] = s.z - cam.z;
      frame[o + 3] = s.r;
      if (Math.abs(s.y - s.level) < s.r) frame[DRY_BREAKS] = 1;
    }
    this.waterColour(f.packet);
  }

  /** The water's fog colour as light after exposure, and as shown: the scene's under water (scene.ts `deepColor`). */
  private waterColour(p: FramePacket): void {
    const deep = this.deep, water = this.water;
    if (!deep) return;
    for (let c = 0; c < 3; c++) {
      water[c] = deep[c]! * p.light;
      p.frame[DRY_LIGHT + c] = srgbToLinear(water[c]!);
    }
    skyShown(p, water, p.frame.subarray(DRY_SHOWN, DRY_SHOWN + 3));
  }

  /** The light an orb's look takes: the hue of what the nearest orb casts by night, else the day's. */
  private tints(): void {
    const shown = this.orbLight, tint = this.tint;
    const bright = shown ? Math.max(shown[0]!, shown[1]!, shown[2]!) : 0;
    for (let c = 0; c < 3; c++) tint[c] = bright > 0.001 ? (shown![c]! / bright) * (0.6 + 0.4 * Math.min(1, 4 * bright)) : DAY_TINT[c]!;
  }
}
