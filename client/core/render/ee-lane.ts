// Sir. EE's route as its own player sees it in the world: a lane on the ground for a walk, an arc for a flight in the
// suit, and a pin where it ends. The server's points are drawn whole. The stretch it has not found yet is dashed.
import type { EeGuide, EePoint } from "../../../shared/net/ee.ts";
import type { Camera } from "./camera.ts";
import { LANE_ARC, LANE_BEAM, LANE_CHEVRON, LANE_DASH, LANE_DASHES, LANE_PIN, LANE_PULSE, LANE_RIBBON, LANE_RING } from "./lane-light.ts";
import { DETAIL, DETAIL_LANE } from "./packet.ts";
import { LATE } from "./programs.ts";
import { VehicleCards } from "./vehicle-cards.ts";

const COLOURS = { walking: 0xffffea54, flying: 0xffff78be, driving: 0xff55caff, riding: 0xff97ed88,
  teleporting: 0xfff277f1, diving: 0xfffeaa4f };

/** The cards a lane may take on a wide screen and on a small one, and those of them kept for the dashes, the rings, the pin and its beam. */
const CARDS = 208, SMALL_CARDS = 96, KEPT = 20;
/** Metres of the route past which nothing is drawn, and metres from the eye past which the pin is not. */
const REACH = 260, PIN_REACH = 320;
/** The lane begins this far ahead of the feet and shows whole this much farther on. */
const AHEAD = 1, FADE_IN = 1.8;
/** How far the lane floats over what it lies on, and how much more for each metre from the eye. */
const LIFT = 0.07, LIFT_FAR = 0.004;
/** A corner is rounded from this far before it at most, in this many pieces. */
const ROUND = 1.6, BEND = 5;
/** A waypoint this near the feet is behind them, and so is one whose next stretch the feet are on, within this. */
const PASSED = 0.9, ON_WAY = 3;
/** Metres a second the chevrons, the dashes and an arc's pulse run, and the beats a second of a ring. */
const FLOW = 2.6, DASH_FLOW = 1.2, PULSE_FLOW = 16, BEAT = 0.7;
/** A flight shorter than this over the ground is drawn as a walk. */
const HOP_LEAST = 6;
/** The dashes go this far toward a destination with no known way. */
const DASH_REACH = 70;
/** A destination this far from the eye has no beam over it, and one this much farther has it whole. */
const BEAM_FROM = 14, BEAM_OVER = 30;

interface Ground { heightAt(x: number, z: number): number }

let asked: Promise<unknown> | null = null, again = 0;

/** Fetches the lane's light with the other late beams'. A failed fetch is tried again after five seconds. */
function light(now: number): void {
  if (asked || now < again) return;
  asked = import("./beam-light.ts").catch(() => { asked = null; again = now + 5; });
}

const smooth = (t: number): number => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

/** Whether the feet are past the waypoint `p`, whose next is `q`. The server sends its way now and then, not every step. */
export function passed(feet: EePoint, p: EePoint, q?: EePoint): boolean {
  const dx = feet.x - p.x, dz = feet.z - p.z;
  if (dx * dx + dz * dz < PASSED * PASSED && Math.abs(feet.y - p.y) < 2.5) return true;
  if (!q) return false;
  const ux = q.x - p.x, uz = q.z - p.z, t = Math.min(1, (dx * ux + dz * uz) / (ux * ux + uz * uz || 1));
  if (t <= 0 || Math.abs(feet.y - (p.y + (q.y - p.y) * t)) > 2.5) return false;
  return Math.hypot(dx - ux * t, dz - uz * t) < ON_WAY;
}

/** `run`'s points with each corner rounded, four floats a point: where it is and the metres to it from the first. */
function rounded(run: readonly EePoint[], way: number[]): void {
  way.length = 0;
  let along = 0;
  const put = (x: number, y: number, z: number): void => {
    const n = way.length;
    if (n > 0) {
      const d = Math.hypot(x - way[n - 4]!, y - way[n - 3]!, z - way[n - 2]!);
      if (!(d >= 0.02)) return;
      along += d;
    }
    way.push(x, y, z, along);
  };
  const last = run.length - 1;
  put(run[0]!.x, run[0]!.y, run[0]!.z);
  for (let i = 1; i < last; i++) {
    const a = run[i - 1]!, b = run[i]!, c = run[i + 1]!;
    const la = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), lc = Math.hypot(c.x - b.x, c.y - b.y, c.z - b.z);
    const r = Math.min(ROUND, 0.45 * la, 0.45 * lc);
    if (!(r > 0.05)) { put(b.x, b.y, b.z); continue; }
    const ta = r / la, tc = r / lc;
    for (let j = 0; j <= BEND; j++) {
      const t = j / BEND, u = 1 - t, wa = u * u * ta, wc = t * t * tc;
      put(b.x + (a.x - b.x) * wa + (c.x - b.x) * wc, b.y + (a.y - b.y) * wa + (c.y - b.y) * wc, b.z + (a.z - b.z) * wa + (c.z - b.z) * wc);
    }
  }
  put(run[last]!.x, run[last]!.y, run[last]!.z);
}

export class EeLane extends VehicleCards {
  constructor() { super(CARDS); }

  guide?: EeGuide;
  feet?: EePoint;
  /** The ground, so that the lane lies on it between the server's points. */
  ground: Ground | null = null;
  time = 0;
  small = false;

  private eye!: Camera;
  private most = CARDS;
  private colour = 0;
  private readonly run: EePoint[] = [];
  private readonly way: number[] = [];
  private readonly marks: number[] = [];

  build(cam: Camera): void {
    this.begin();
    const route = this.guide?.route, feet = this.feet;
    if (!route || this.guide?.view !== "all" || !feet) return;
    if (!LATE.wyvern) return light(this.time);
    this.eye = cam;
    this.most = this.small ? SMALL_CARDS : CARDS;
    this.colour = COLOURS[route.mode];
    const path = route.path, run = this.run;
    let k = 0;
    while (k < path.length && passed(feet, path[k]!, path[k + 1])) k++;
    // Metres along the route from the feet, and the point they are counted to.
    let s = 0, at = feet;
    run.length = 0;
    run.push(feet);
    for (; k < path.length && s < REACH; k++) {
      const to = path[k]!;
      if (route.mode === "diving" || (route.mode === "flying" && Math.hypot(to.x - at.x, to.z - at.z) > HOP_LEAST)) {
        s = this.ribbon(s);
        // A landing at the destination has the pin's ring.
        if (s < REACH) s = this.arc(at, to, s, route.mode === "flying", Math.hypot(to.x - route.destination.x, to.z - route.destination.z) > 2);
        run.length = 0;
      }
      run.push(to);
      at = to;
    }
    s = this.ribbon(s);
    if (route.uncertain && s < REACH) this.dashes(at, route.destination, s);
    this.pin(route.destination);
  }

  /** Lays the walked stretch through `run` from `s` metres along the route. The metres it ends at, or REACH where it was cut short. */
  private ribbon(s: number): number {
    const run = this.run, way = this.way, marks = this.marks, cam = this.eye;
    if (run.length < 2) return s;
    rounded(run, way);
    const points = way.length / 4, total = way[way.length - 1]!, first = s === 0 ? AHEAD : 0;
    if (!(total > first)) return s + total;
    // Where the cards meet: closer together near the feet, where the ground's shape and a bend show.
    marks.length = 0;
    const room = this.most - KEPT - this.count;
    if (room < 1) return REACH;
    for (let u = first; marks.length <= room; ) {
      marks.push(u);
      if (u >= total || s + u >= REACH) break;
      u = Math.min(total, u + (s + u < 30 ? 0.8 : s + u < 90 ? 1.6 : 3.2) * (this.small ? 1.5 : 1));
    }
    const last = marks[marks.length - 1]!, cut = last < total - 1e-3, fade = cut ? Math.min(15, (last - first) / 2) : 0;
    const flow = (this.time * FLOW) % LANE_CHEVRON, near = this.small ? 0.26 : 0.22, wide = this.small ? 0.0038 : 0.003;
    let j = 0, ax = 0, ay = 0, az = 0, before = 0, shown = 0;
    for (let m = 0; m < marks.length; m++) {
      const u = marks[m]!;
      while (j + 2 < points && way[4 * j + 7]! < u) j++;
      const o = 4 * j, span = way[o + 7]! - way[o + 3]!, t = span > 0 ? Math.min(1, Math.max(0, (u - way[o + 3]!) / span)) : 0;
      const x = way[o]! + (way[o + 4]! - way[o]!) * t, z = way[o + 2]! + (way[o + 6]! - way[o + 2]!) * t;
      const bx = x - cam.x, bz = z - cam.z, by = this.height(x, way[o + 1]! + (way[o + 5]! - way[o + 1]!) * t, z, bx, bz);
      const show = (s === 0 ? smooth((u - first) / FADE_IN) : 1) * (cut ? smooth((last - u) / fade) : 1);
      if (m > 0) this.strip(ax, ay, az, bx, by, bz, LANE_RIBBON, shown, show, s + (before + u) / 2 - flow, near, wide, true);
      ax = bx; ay = by; az = bz; before = u; shown = show;
    }
    return cut ? REACH : s + total;
  }

  /** The height of the lane at (x, z), from the eye: over the route's own height or the ground, whichever is higher. */
  private height(x: number, y: number, z: number, bx: number, bz: number): number {
    const g = this.ground?.heightAt(x, z), on = (g !== undefined && g > y ? g : y) - this.eye.y;
    return on + LIFT + LIFT_FAR * Math.hypot(bx, on, bz);
  }

  /** A flight from `a` to `b`, or a dive with no rise, from `s` metres along the route, with a ring where it `lands`. The metres it ends at. */
  private arc(a: EePoint, b: EePoint, s: number, flown: boolean, lands: boolean): number {
    const cam = this.eye, across = Math.hypot(b.x - a.x, b.z - a.z), drop = Math.max(0, a.y - b.y);
    // A body already high over its landing comes straight down to it.
    const rise = flown ? Math.min(22, Math.max(0.8, 0.16 * across)) * Math.max(0, 1 - drop / (0.5 * across + 1)) : 0;
    const n = Math.max(8, Math.min(this.small ? 22 : 44, Math.ceil(Math.hypot(across, b.y - a.y, 2 * rise) / 1.3)));
    const flow = (this.time * PULSE_FLOW) % LANE_PULSE;
    let ax = a.x - cam.x, ay = a.y + LIFT - cam.y, az = a.z - cam.z, u = 0, shown = s === 0 ? 0 : 1;
    for (let i = 1; i <= n; i++) {
      const t = i / n, bx = a.x + (b.x - a.x) * t - cam.x, bz = a.z + (b.z - a.z) * t - cam.z;
      const by = a.y + (b.y - a.y) * t + 4 * rise * t * (1 - t) + LIFT - cam.y;
      // From the feet it leaves the ground a little ahead of them, as the walked lane does.
      const d = Math.hypot(bx - ax, by - ay, bz - az), show = s === 0 ? smooth((u + d - 0.6) / 2.4) : 1;
      if (show > 0) this.strip(ax, ay, az, bx, by, bz, LANE_ARC, shown, show, s + u + d / 2 - flow, 0.3, 0.006, false);
      ax = bx; ay = by; az = bz; u += d; shown = show;
    }
    if (flown && lands) this.ring(b, 1.5);
    return s + u;
  }

  /** Dashes straight from `a` toward `b`, where no way is known yet, from `s` metres along the route. */
  private dashes(a: EePoint, b: EePoint, s: number): void {
    const cam = this.eye, length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), first = s === 0 ? AHEAD : 0;
    const reach = Math.min(length, first + DASH_REACH, REACH - s), n = Math.min(this.small ? 8 : 14, this.most - 2 - this.count, Math.ceil((reach - first) / 5));
    if (!(reach - first > 2) || n < 1) return;
    const flow = (this.time * DASH_FLOW) % LANE_DASHES;
    let ax = 0, ay = 0, az = 0, before = 0, shown = 0;
    for (let i = 0; i <= n; i++) {
      const u = first + (reach - first) * i / n, t = u / length, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      const bx = x - cam.x, bz = z - cam.z, by = this.height(x, a.y + (b.y - a.y) * t, z, bx, bz);
      const show = 0.85 * (s === 0 ? smooth((u - first) / FADE_IN) : 1) * (reach < length ? smooth((reach - u) / (0.4 * (reach - first))) : 1);
      if (i > 0) this.strip(ax, ay, az, bx, by, bz, LANE_DASH, shown, show, s + (before + u) / 2 - flow, 0.12, 0.0022, true);
      ax = bx; ay = by; az = bz; before = u; shown = show;
    }
  }

  /** A ring flat on the ground at `p`, `size` metres from its middle to its side. Far off it is kept large enough to see. */
  private ring(p: EePoint, size: number): void {
    const cam = this.eye, x = p.x - cam.x, z = p.z - cam.z, y = this.height(p.x, p.y, p.z, x, z) + 0.02;
    const half = Math.max(size, 0.02 * Math.hypot(x, y, z));
    this.card(x, y, z, 0, 0, half, half, 0, 0, LANE_RING, 1, 1, (this.time * BEAT) % 1);
  }

  /** The destination: a ring on the ground and a pin over it, turned to the eye about its upright. Far off a beam stands over it. */
  private pin(p: EePoint): void {
    const cam = this.eye, x = p.x - cam.x, z = p.z - cam.z, y = this.height(p.x, p.y, p.z, x, z), far = Math.hypot(x, y, z);
    if (!(far <= PIN_REACH)) return;
    this.ring(p, 1.25);
    const high = Math.max(2.8, 0.05 * far), wide = Math.max(0.36, 0.0065 * far), level = Math.hypot(x, z);
    const sx = level > 1e-6 ? z / level : 1, sz = level > 1e-6 ? -x / level : 0, beam = 0.85 * smooth((far - BEAM_FROM) / BEAM_OVER);
    if (beam > 0) {
      const tall = Math.max(16, 0.14 * far), broad = Math.max(0.45, 0.009 * far);
      this.card(x, y + tall / 2, z, 0, tall / 2, 0, sx * broad, 0, sz * broad, LANE_BEAM, beam, beam, 0);
    }
    const bob = 0.035 * high * Math.sin(this.time * 2.4);
    this.card(x, y + high / 2 + bob, z, 0, high / 2, 0, sx * wide, 0, sz * wide, LANE_PIN, 1, 1, 0);
  }

  /**
   * One card from (ax, ay, az) to (bx, by, bz), from the eye: turned to the eye, or with `lies` flat on the ground near
   * the eye, where its pattern reads as paint, and turned to the eye far off, where a flat card would be too thin to see.
   */
  private strip(ax: number, ay: number, az: number, bx: number, by: number, bz: number, style: number, from: number, to: number,
    floor: number, near: number, wide: number, lies: boolean): void {
    const mx = (ax + bx) / 2, my = (ay + by) / 2, mz = (az + bz) / 2, hx = (bx - ax) / 2, hy = (by - ay) / 2, hz = (bz - az) / 2;
    // A card turned to the eye is slimmer close to it, where its full width would fill the view.
    const far = Math.hypot(mx, my, mz), half = Math.max(lies ? near : Math.min(near, 0.04 + 0.026 * far), wide * far), level = Math.hypot(hx, hz);
    let wx = hy * mz - hz * my, wy = hz * mx - hx * mz, wz = hx * my - hy * mx, length = Math.hypot(wx, wy, wz);
    const turned = length > 1e-9, k = lies && level > 1e-6 ? (turned ? smooth((far - 12) / 28) : 0) : 1;
    if (!turned && k === 1) return;
    if (turned) { wx /= length; wy /= length; wz /= length; }
    if (k < 1) {
      let fx = hz / level, fz = -hx / level;
      if (fx * wx + fz * wz < 0) { fx = -fx; fz = -fz; }
      wx = fx + (wx - fx) * k; wy *= k; wz = fz + (wz - fz) * k;
      length = Math.hypot(wx, wy, wz) || 1;
      wx /= length; wy /= length; wz /= length;
    }
    this.card(mx, my, mz, hx, hy, hz, wx * half, wy * half, wz * half, style, from, to, floor);
  }

  /** A card by its middle, half its length and half its width, how much shows at its start and its end, and its floor value. */
  private card(mx: number, my: number, mz: number, hx: number, hy: number, hz: number, wx: number, wy: number, wz: number,
    style: number, from: number, to: number, floor: number): void {
    if (this.count >= this.most || !Number.isFinite(mx + my + mz + hx + hy + hz + wx + wy + wz)) return;
    const i = this.next(), f = this.cards, along = i + DETAIL.along, across = i + DETAIL.across;
    f[i] = mx; f[i + 1] = my; f[i + 2] = mz;
    f[along] = hx; f[along + 1] = hy; f[along + 2] = hz;
    f[across] = wx; f[across + 1] = wy; f[across + 2] = wz;
    f[i + DETAIL.floor] = floor;
    this.words[i + DETAIL.colourA] = this.colour;
    this.words[i + DETAIL.colourB] = (Math.round(255 * to) << 8) | Math.round(255 * from);
    this.words[i + DETAIL.misc] = ((style << 24) | (255 << 16) | (DETAIL_LANE << 8)) >>> 0;
  }
}
