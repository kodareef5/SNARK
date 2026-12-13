// A mount's shots in time and in space, worked out alike on the server and the client. A firing mount sends one row
// ("fires since tick T"); each side finds every shot's tick from it with `shotTick`, so no shot is ever sent. Times are
// in sixteenths of a tick, so a rate multiplier needs no float that two engines might round apart.

/** The low, medium and high distances before server tuning, in metres. */
export const MOUNT_RANGES = [20, 53, 81] as const;

/** Sixteenths of a tick: the unit of a shot's time. */
export const SHOT_UNITS = 16;
/** A fire-rate multiplier is told in 256ths. */
export const RATE_UNITS = 256;

/** A rate multiplier as told: whole 256ths, 1 to 65535. */
export function rateUnits(rate: number): number {
  return Math.max(1, Math.min(65535, Math.round(rate * RATE_UNITS)));
}

/** Sixteenths of a tick between shots, for a kind's period in ticks and a rate in 256ths. At least one tick. */
export function periodUnits(period: number, rate: number): number {
  return Math.max(SHOT_UNITS, Math.round((period * SHOT_UNITS * RATE_UNITS) / rate));
}

/** The tick of shot `k` (0 the first) of a mount that began firing at `began` sixteenths, every `period` sixteenths. */
export function shotTick(began: number, k: number, period: number): number {
  return Math.floor((began + k * period) / SHOT_UNITS);
}

/** The first shot due at or after `tick`: its number. */
export function shotAt(began: number, tick: number, period: number): number {
  const k = Math.ceil((tick * SHOT_UNITS - began) / period);
  return k > 0 ? k : 0;
}

/** Places the muzzle along the barrel from its pitch joint to the aim point. Returns metres left to the point. */
export function aimMount(x: number, y: number, z: number, ahead: number, point: ArrayLike<number>, muzzle: number[] | Float64Array, direction: number[]): number {
  const dx = point[0]! - x, dy = point[1]! - y, dz = point[2]! - z;
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
  direction[0] = length > 0 ? dx / length : 0;
  direction[1] = length > 0 ? dy / length : 0;
  direction[2] = length > 0 ? dz / length : 1;
  muzzle[0] = x + direction[0]! * ahead;
  muzzle[1] = y + direction[1]! * ahead;
  muzzle[2] = z + direction[2]! * ahead;
  return length - ahead;
}

/** Longest lead, in seconds: past it the round is aimed where the target is. */
export const LEAD_MOST = 3;

/**
 * Where to aim a round of `speed` metres a second from `o` to meet a target now at `p` going at `v`, into `out`: the
 * nearest time the two meet, by the closed form, held to LEAD_MOST seconds. With no meeting it aims at `p`. Returns the
 * seconds of lead taken.
 */
export function lead(o: ArrayLike<number>, p: ArrayLike<number>, v: ArrayLike<number>, speed: number, out: Float64Array | number[]): number {
  const rx = p[0]! - o[0]!, ry = p[1]! - o[1]!, rz = p[2]! - o[2]!;
  const vx = v[0]!, vy = v[1]!, vz = v[2]!;
  const a = vx * vx + vy * vy + vz * vz - speed * speed;
  const b = 2 * (rx * vx + ry * vy + rz * vz);
  const c = rx * rx + ry * ry + rz * rz;
  let t = 0;
  if (Math.abs(a) < 1e-9) t = b < 0 ? -c / b : 0;
  else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const root = Math.sqrt(disc);
      const t1 = (-b - root) / (2 * a), t2 = (-b + root) / (2 * a);
      const lo = Math.min(t1, t2), hi = Math.max(t1, t2);
      t = lo > 0 ? lo : hi > 0 ? hi : 0;
    }
  }
  if (!(t > 0)) t = 0;
  if (t > LEAD_MOST) t = LEAD_MOST;
  out[0] = p[0]! + vx * t;
  out[1] = p[1]! + vy * t;
  out[2] = p[2]! + vz * t;
  return t;
}

/** A mount's state, as two bits of its row. */
export const MOUNT_IDLE = 0;
export const MOUNT_HOLDING = 1;
export const MOUNT_FIRING = 2;
export const MOUNT_EMPTY = 3;
