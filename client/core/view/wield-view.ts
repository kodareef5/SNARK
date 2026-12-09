// The rider's view while its mount holds its sword (planning/workstreams/greatsword.md). Each cut sweeps a plane that
// passes near the plain riding view's eye, so from there its arc is a beam. This view stands higher and looks further
// down, so the planes of the cuts are seen from 20 to 25 degrees off, and the finisher's bite and what stands ahead show
// over the mount's head. Moves lean it further: the finisher swings it round to the side the blade comes down away from,
// the second attack, a blow all round, stands it back until its whole circle is in frame, and the crescent of a perfect
// sweep takes it forward after the crescent and back in. Looking up raises it less than the look does, so the arcs stay
// seen from above. All of it comes in over half a second as the sword is lifted and goes as it is dropped. The director
// calls it through a slot (place.ts MOUNT_VIEW). It comes with the sword's late code.
//
// The leaves of a tree whose crown stands between this view and the mount are thinned (near-store.ts `inTheWay`), so
// the mount shows through: the more, the nearer the line runs to the crown's middle.
//
// It also hands a pad's motors what the mount's own moves do that shakes nothing (view/shake.ts Shake.feel and hum):
// a low hum rising through a wind-up, a clash, a reel or a throw, a block or a parry, and the catch of a toss. Every
// shake of the view is felt as well, so a cut that lands and the finisher's bite need nothing here.

import type { WieldMoves } from "../../../shared/content/defs.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { HOLD_WIELD } from "../../../shared/sim/creature-actions.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_RELOAD, ACT_SWING } from "../../../shared/sim/weapon.ts";
import { GUARD_BLOCKED, GUARD_PARRIED, POWER_HEIGHT_SHIFT, POWER_PERFECT, POWER_STEP, RECOVER_RECOIL, RECOVER_REEL, RECOVER_THROWN } from "../../../shared/sim/wield.ts";
import type { AssetTable } from "../assets/table.ts";
import type { AppFrame } from "../frame.ts";
import type { Camera } from "../render/camera.ts";
import type { ChunkBatch } from "../render/passes/near-store.ts";
import type { Director } from "./director.ts";
import { MOUNT_VIEW } from "./place.ts";
import type { Shake } from "./shake.ts";

/**
 * The view while the sword is held: how many times the mount's own distance it stands back, metres higher, and radians
 * it looks further down. The finisher swings it `turn` radians round; the second attack stands it back `wide` times
 * further. A perfect sweep's crescent takes it in from `wide`, `near` times nearer and `lower` of the way down to the
 * plain view's height, and forward after the crescent, `ahead` metres and `chase` of the way the crescent has flown, but
 * no more than `lead` of its distance, so the mount stays in front of it; and it narrows by `zoom`. That is from `early`
 * ticks before the crescent leaves to `late` ticks after it breaks. Above the
 * level it rises by `rise` of what the look rises. Milliseconds the view takes to come in or go, the leans to come in,
 * the crescent's to come in, and each to settle back after.
 */
export const WIELD_VIEW = { back: 1.1, up: 4, down: 0.3, turn: 0.35, wide: 1.6, near: 0.8, lower: 0.5, lead: 0.45, ahead: 4, chase: 0.8, zoom: 0.2, early: 4, late: 6, rise: 0.6, ms: 500, leanMs: 350, followMs: 150, settleMs: 800 };

/** How hard each moment is felt, 0 to 1, by RECOVER_ and by GUARD_; a toss's catch; and the hum's least and most. */
const RECOVERED: Record<number, number> = { [RECOVER_RECOIL]: 0.8, [RECOVER_REEL]: 0.9, [RECOVER_THROWN]: 1 };
const GUARDED: Record<number, number> = { [GUARD_BLOCKED]: 0.45, [GUARD_PARRIED]: 0.7 };
const CAUGHT = 0.2, HUM_LOW = 0.1, HUM_HIGH = 0.45;

/**
 * The mount ridden last frame and its move then: its act, the tick it began, its power and its ticks. How far each
 * lean is in, 0 to 1, and the way the finisher swings the view: 1 to the right, -1 to the left.
 */
const was = { mount: -1, act: 0, start: 0, power: 0, ticks: 0, swing: 0, wide: 0, follow: 0, flown: 0, way: 1 };

/** The share the view narrows by after a crescent, which the sword's late code applies as it sets the view's width. */
export const FOLLOW = { zoom: 0 };

const smooth = (t: number): number => t * t * (3 - 2 * t);
const toward = (now: number, on: boolean, dt: number, inMs: number, outMs: number): number => (on ? Math.min(1, now + dt / inMs) : Math.max(0, now - dt / outMs));

/** What the mount's own move does this frame that a pad feels and the view does not shake for. */
function feel(shake: Shake, m: WieldMoves, act: number, fresh: boolean, power: number, ticks: number): void {
  const step = power & POWER_STEP, height = (power >> POWER_HEIGHT_SHIFT) & 3;
  if (act === ACT_COOL && fresh) shake.feel(RECOVERED[step] ?? 0);
  // A blow on a guard begins its ticks again with what it came to.
  if (act === ACT_HOLD && (fresh || height !== ((was.power >> POWER_HEIGHT_SHIFT) & 3)) && ticks < 2) shake.feel(GUARDED[height] ?? 0);
  const caught = m.toss?.timing.regrip?.to ?? -1;
  if (act === ACT_EQUIP && ticks >= caught && (fresh || was.ticks < caught)) shake.feel(CAUGHT);
  if (act === ACT_DRAW && m.sweep) shake.hum = Math.max(shake.hum, HUM_LOW + (HUM_HIGH - HUM_LOW) * Math.min(1, ticks / m.sweep.wind.timing.frames));
}

/**
 * The ticks of a perfect sweep the view follows its crescent through, its first and its end; the tick it leaves, the
 * metres it flies a tick and the metres it flies. Null where it throws none.
 */
function followed(m: WieldMoves | undefined): [number, number, number, number, number] | null {
  const c = m?.sweep?.crescent;
  return c ? [c.at - WIELD_VIEW.early, c.at + Math.ceil((c.reach * TICK_RATE) / c.speed) + WIELD_VIEW.late, c.at, c.speed / TICK_RATE, c.reach] : null;
}

/** A point in the world a view must see, and metres round it. NaN for none. */
export interface SeenThrough {
  x: number;
  y: number;
  z: number;
  round: number;
}
/** The middle of the mount while the view is raised. */
const through: SeenThrough = { x: Number.NaN, y: 0, z: 0, round: 0 };
/** A tree's crown, from its mesh's top down this share of its height, and as wide as this share of its reach. */
const CROWN_FROM = 0.45, CROWN_SIDE = 0.9;
/** The share of a crown's leaves left where the line runs through its middle. */
const THIN = 0.12;

/**
 * Into `out` and `share`, the instances of `b` from `first` on, `count` of them, of tree `mesh` drawn `size` times its
 * size, whose crowns stand between the eye `cam` and `through`, and the share of each one's leaves drawn. An
 * instance stands at (ox, oy, oz) from the eye with its place in `b` added.
 */
export function crownsInTheWay(table: Pick<AssetTable, "high" | "side">, cam: Pick<Camera, "x" | "y" | "z">, through: SeenThrough, b: Pick<ChunkBatch, "minX" | "maxX" | "minZ" | "maxZ" | "places">, first: number, count: number, mesh: number, size: number, ox: number, oy: number, oz: number, out: Int32Array, share: Float32Array): number {
  if (Number.isNaN(through.x)) return 0;
  const tx = through.x - cam.x, ty = through.y - cam.y, tz = through.z - cam.z, top = table.high[mesh]! * size, side = table.side[mesh]! * size * CROWN_SIDE;
  // A chunk wholly to one side of the line's box is passed over.
  const pad = side + through.round;
  if (b.minX - cam.x > Math.max(0, tx) + pad || b.maxX - cam.x < Math.min(0, tx) - pad || b.minZ - cam.z > Math.max(0, tz) + pad || b.maxZ - cam.z < Math.min(0, tz) - pad) return 0;
  const places = b.places, flat = tx * tx + tz * tz;
  let n = 0;
  for (let i = first; i < first + count && n < out.length; i++) {
    const px = ox + places[i * 5]!, py = oy + places[i * 5 + 1]!, pz = oz + places[i * 5 + 2]!;
    // The part of the line at the crown's heights.
    const low = py + top * (1 - CROWN_FROM), high = py + top;
    let t0 = 0, t1 = 1;
    if (Math.abs(ty) < 1e-6) {
      if (low > 0 || high < 0) continue;
    } else {
      const a = low / ty, c = high / ty;
      t0 = Math.max(0, Math.min(a, c));
      t1 = Math.min(1, Math.max(a, c));
      if (t0 >= t1) continue;
    }
    // The nearest that part comes to the crown's middle, across the ground, and how wide the line is there.
    const u = flat > 1e-9 ? Math.max(t0, Math.min(t1, (px * tx + pz * tz) / flat)) : t0;
    const d = Math.hypot(px - u * tx, pz - u * tz), reach = side + through.round * u;
    if (d >= reach) continue;
    out[n] = i;
    share[n] = THIN + (1 - THIN) * smooth(Math.max(0, d / reach - 0.5) * 2);
    n++;
  }
  return n;
}

/** The scene the finder was handed to. */
let hooked: AppFrame["scene"] | null = null;

export function wieldLean(_d: Director, f: AppFrame, view: Director["mount"]): void {
  const s = f.session, o = s.own, wields = s.mountHold === HOLD_WIELD, dt = Math.max(0, Math.min(100, f.dt)), v = WIELD_VIEW;
  const moves = wields ? f.reg.wield[s.bodyKind]?.actions.wield : undefined, shake = f.scene.fx?.blasts.shake;
  const start = s.simTick - o.actTicks, fresh = o.act !== was.act || start !== was.start;
  if (moves && shake) feel(shake, moves, o.act, fresh, o.creaturePower, o.actTicks);
  // A new mount's view is its own at once: the switch to it eases the camera (viewpoint.ts).
  if (s.driving !== was.mount) {
    view.wield = wields ? 1 : 0;
    was.swing = was.wide = was.follow = 0;
  }
  // The finisher swings the view away from the side its blade starts on, which the re-grip changes halfway through.
  const finishing = !!moves && o.act === ACT_SWING && moves.string.length > 1 && (o.creaturePower & POWER_STEP) === moves.string.length;
  if (finishing && fresh) was.way = o.creatureSide ? -1 : 1;
  // A perfect sweep's crescent: from just before it leaves the view goes after it, and does not stand back again.
  const flight = o.act === ACT_RELOAD && (o.creaturePower & POWER_PERFECT) !== 0 ? followed(moves) : null;
  const following = !!flight && o.actTicks >= flight[0] && o.actTicks < flight[1];
  was.swing = toward(was.swing, finishing, dt, v.leanMs, v.settleMs);
  was.wide = toward(was.wide, !!moves && (o.act === ACT_DRAW || o.act === ACT_RELOAD) && !(flight && o.actTicks >= flight[0]), dt, v.leanMs, v.settleMs);
  was.follow = toward(was.follow, following, dt, v.followMs, v.settleMs);
  // Where the crescent is, by the tick the mount is drawn at, so the view goes after it smoothly.
  if (following) was.flown = Math.max(0, Math.min(flight[4], (o.actTicks + Math.max(0, Math.min(1, s.tickClock - s.simTick)) - flight[2]) * flight[3]));
  view.wield = toward(view.wield, wields, dt, v.ms, v.ms);
  was.mount = s.driving;
  was.act = o.act;
  was.start = start;
  was.power = o.creaturePower;
  was.ticks = o.actTicks;
  const k = smooth(view.wield);
  // The leaves between the view and the mount are thinned while the view is raised.
  if (hooked !== f.scene) {
    hooked = f.scene;
    f.scene.inTheWay = (b, first, count, mesh, size, ox, oy, oz, out, share) => crownsInTheWay(f.scene.assets.table, f.cam, through, b, first, count, mesh, size, ox, oy, oz, out, share);
  }
  through.x = k > 0.05 ? f.bx : Number.NaN;
  through.y = f.by + (f.reg.bodyHeight[s.bodyKind] ?? 2) * 0.6;
  through.z = f.bz;
  through.round = f.reg.bodyRadius[s.bodyKind] ?? 1;
  FOLLOW.zoom = 0;
  if (k <= 0) return;
  const follow = smooth(was.follow);
  FOLLOW.zoom = v.zoom * k * follow;
  view.boom *= (1 + (v.back - 1) * k) * (1 + (v.wide - 1) * k * smooth(was.wide) * (1 - follow)) * (1 - (1 - v.near) * k * follow);
  view.up += v.up * k * (1 - v.lower * follow);
  // By the look as the rider moves it, so a blow's kick of the view still lifts it whole.
  view.down = k * (v.down + (1 - v.rise) * Math.max(0, f.controls.pitch));
  view.turn = v.turn * k * smooth(was.swing) * was.way;
  view.forward += k * follow * Math.min(v.ahead + v.chase * was.flown, v.lead * view.boom);
}

MOUNT_VIEW.lean = wieldLean;
