// A soul ball's show (planning/workstreams/soul-show.md): the ball thrown from the hand, opening short of the tame with
// a pop, its light stream running while the tame digitizes into it or forms out of it, snapping shut (a keep turning
// its latch ring shut with a click, a loose leaving the eye on the tame as it lands) and flying back to be caught. The
// server keeps or looses in one tick and no ball is ever in the world: all of this is drawn from the thrower's drawn
// act, whose tick is the show's clock, so hand and ball agree, and from EVENT_BALL, which gives the outcome and the
// place. No event by a little after the ball opens is a refusal: it blinks dull and comes back.

import { smooth } from "../../shared/anim/pose.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { handleGen, handleIndex } from "../../shared/ids.ts";
import { EVENT_BALL } from "../../shared/net/protocol.ts";
import { BALL_CATCH, BALL_HIGH, BALL_OPEN, BALL_OPENED, BALL_RELEASE, BALL_SHORT, BALL_SHUT, BALL_SHUT_DONE, BALL_TICKS, KEEP_REACH, LOOSE_REACH } from "../../shared/sim/balls.ts";
import { POSE_BALL } from "../../shared/sim/weapon.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { HIT_NONE, castWorld, rayHit } from "../../shared/world/ray.ts";
import type { Assets } from "./assets/assets.ts";
import type { Tier } from "./assets/tiers.ts";
import type { Details } from "./details/details.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import type { Camera } from "./render/camera.ts";
import { BALL_NOTES, DIGIT_EDGES, ballNote, type Characters } from "./render/characters.ts";
import { DIGIT_TINT } from "./render/digitize.ts";
import type { FireLights } from "./render/fire-lights.ts";
import type { FramePacket } from "./render/packet.ts";
import { soulPop, soulPopLight } from "./render/soul-pop.ts";
import { SHOWS_MOST, SoulStream } from "./render/soul-stream.ts";
import type { RemoteSample } from "./session.ts";

/** Shows at once, the nearest first. */
export const SHOWS = SHOWS_MOST;
/** The moments of a show that are heard (SoulShow.heard): it pops open, its stream begins, it snaps shut, it is caught. */
export const BALL_POP = 0, BALL_STREAM = 1, BALL_SHUTS = 2, BALL_CAUGHT = 3;
/** Milliseconds an event waits for its thrower's show to begin, after which it is shown where it is with no flight. */
export const EVENT_WAIT_MS = 1000;
/** Ticks past BALL_OPEN with no event after which the click was refused. */
export const REFUSE_AFTER = 4;
/** The share the ball swells by as it opens, and the ticks it takes. */
export const SWELL = 0.3;
const SWELL_TICKS = 1.5;
/** The flight's bow upward, as a share of its length. */
const ARC = 0.12;
/** Ticks the flight takes to steer from its guess to where the event puts the ball. */
const STEER_TICKS = 3;
/** Turns the ball makes about the up axis flying out and flying back. */
const SPIN_OUT = 1.5, SPIN_BACK = 1;
/** Metres over a survivor's feet its eye is, which the guess looks from. */
const EYE = 1.62;
/** The least metres from its thrower a ball opens at. */
const NEAREST = 0.8;
/** Milliseconds a show runs on with its thrower not drawn before it is given up. */
const LOST_MS = 1500;
/** Ticks a refused ball blinks for, and the ticks of each blink. */
const BLINK_TICKS = 6, BLINK_EACH = 1.5;
/** Metres from the eye within which a flying ball draws no trail: from the thrower's eye it would fill the view. */
const TRAIL_NEAR = 1.5;
/** The latch ring's mesh (tools/pack/balls.ts, assets/source/core/items/soul-ball). */
export const BALL_LATCH = "core:soul_ball/latch";
/** The latch's turn open, in radians; the ticks it springs open in and clicks shut in; how far past shut it goes, and when. */
export const LATCH_OPEN = Math.PI / 2;
const LATCH_SPRING = 1.5;
export const LATCH_TICKS = 3;
const LATCH_OVER = 0.12, LATCH_PAST = 0.55;
/** Metres from the eye within which a flying ball has no glint at its lens. */
const GLINT_NEAR = 0.6;
/** Within a hand length the shell and fingers use the same depth buffer. */
const HAND_LENGTH = 0.2;
/** The share a ball is drawn larger by while it is away from the hand, so it is seen, and the ticks it takes to grow and shrink. */
export const AWAY = 0.25;
const AWAY_TICKS = 2;
/** Metres off that a ball's meshes are kept as if at while none flies, so they are on the card when one does. */
const PRELOAD = 30;
/** Events kept waiting at once. */
const WAITING = 8;
/** Times its size nearer the eye than its middle a ball's pop and its light are: inside it, the ball hid its flash and stayed black. */
const FLARE_NEAR = 1.5;

/** Bodies left out of the remote bodies at once (HiddenBodies), and the most milliseconds each is: twelve ticks. */
const HIDDEN_MOST = 8;
export const HIDDEN_MS = (12 * 1000) / TICK_RATE;

/**
 * Remote bodies left out of the frame a moment, as a tame loosed from a soul ball is until the ball opens on it: each
 * from when it was first left out for HIDDEN_MS at the most, then drawn again.
 */
export class HiddenBodies {
  private readonly ids = new Int32Array(HIDDEN_MOST).fill(-1);
  private readonly since = new Float64Array(HIDDEN_MOST);

  /** Leaves body `id` out from `now`, in milliseconds, unless it is already; its time runs from its first. */
  hide(id: number, now: number): void {
    let free = -1;
    for (let k = 0; k < HIDDEN_MOST; k++) {
      if (this.ids[k] === id) return;
      if (free < 0 && (this.ids[k]! < 0 || now - this.since[k]! > 4 * HIDDEN_MS)) free = k;
    }
    if (free < 0) return;
    this.ids[free] = id;
    this.since[free] = now;
  }

  /** Draws body `id` again. */
  show(id: number): void {
    for (let k = 0; k < HIDDEN_MOST; k++) if (this.ids[k] === id) this.ids[k] = -1;
  }

  /** Whether body `id` is left out at `now`. */
  has(id: number, now: number): boolean {
    for (let k = 0; k < HIDDEN_MOST; k++) if (this.ids[k] === id) return now - this.since[k]! < HIDDEN_MS;
    return false;
  }
}

/** An EVENT_BALL as it waits for its show: who threw, what came of it, the tame and its feet, and when it came. */
class Told {
  used = false;
  at = 0;
  keep = false;
  thrower = 0;
  tame = 0;
  kind = 0;
  x = 0;
  y = 0;
  z = 0;
  radius = 0;
  height = 0;
}

/** One ball's show. Places are in the world. */
export class Show {
  live = false;
  /** The thrower's id, -1 for none, and the low byte of its act's first tick. */
  thrower = -1;
  start = 0;
  /** The act's tick it is drawn at, and the frame and ms its thrower was last noted in. */
  tick = 0;
  seenFrame = 0;
  seenMs = 0;
  /** Whether it flies from a hand: one with no thrower drawn opens where the tame is. */
  flies = true;
  /** What the event told: kept or loosed, the tame's id (-1 for none), kind, feet and size, and the tick it came at. */
  told = false;
  keep = false;
  tame = -1;
  kind = 0;
  readonly feet = new Float64Array(3);
  radius = 0;
  height = 0;
  toldAt = 0;
  /** The tick it popped open at, -1 before; whether it has shut; whether no event came. */
  pop = -1;
  shut = false;
  refused = false;
  /** Whether its stream has been heard to begin, and its catch. */
  streamed = false;
  caught = false;
  refusedAt = 0;
  /** The kept tame's still copy (Characters.keepGhost), -1 for none, and its body's place in this frame's digits, -1 for none. */
  ghost = -1;
  digit = -1;
  /** The ball thrown and the ball held now, by content index. */
  out = 0;
  back = 0;
  seed = 0;
  /** The thrower's feet, eye, look and palm as last drawn, and the palm as it let go. */
  readonly base = new Float64Array(3);
  readonly look = new Float64Array(3);
  readonly palm = new Float64Array(3);
  readonly from = new Float64Array(3);
  /** Where it flies to before the event, whether that is worked out, and where the event puts it. */
  readonly guess = new Float64Array(3);
  guessed = false;
  readonly real = new Float64Array(3);
  /** As drawn this frame: whether it is, its middle, its lens, the unit way it faces, the way it flies at what speed, its size. */
  shown = false;
  readonly at = new Float64Array(3);
  readonly lens = new Float64Array(3);
  readonly face = new Float64Array(3);
  readonly way = new Float64Array(3);
  speed = 0;
  scale = 1;
  /** The latch ring's turn from shut, in radians (latchTurn). */
  latch = 0;
  /** Metres from the camera, which orders the shows. */
  far = 0;
}

const note = ballNote();
const spot = new Float64Array(3);
const ahead = new Float64Array(3);

export class SoulShow implements FramePart {
  /** The shows; those not `live` are free. */
  readonly shows: Show[] = Array.from({ length: SHOWS }, () => new Show());
  /** Their light streams and trails, as cards, which the scene writes with its details. */
  readonly stream = new SoulStream();
  /** Tames loosed, which the scene leaves out until their balls open. */
  readonly hidden = new HiddenBodies();
  /** Told each moment a ball is heard at (BALL_POP and the rest), kept or loosed, and where (the sounds' ball/ cues). */
  heard: ((moment: number, keep: boolean, x: number, y: number, z: number) => void) | null = null;
  reg: Registry;
  private readonly waiting: Told[] = Array.from({ length: WAITING }, () => new Told());
  /** The bodies digitizing this frame (Characters.digits): ghosts by their place, loosed tames by id. */
  private readonly digits = { count: 0, ids: new Int32Array(2 * SHOWS), amount: new Float32Array(2 * SHOWS), ball: new Float64Array(6 * SHOWS), edges: new Int32Array(2 * SHOWS), edge: new Float64Array(2 * SHOWS * DIGIT_EDGES * 3) };
  /** A show's points on its body's front, from the camera, for its stream. */
  private readonly edge = new Float64Array(DIGIT_EDGES * 3);
  /** The live shows this frame, nearest first, and how many. */
  private readonly order = new Int32Array(SHOWS);
  private ordered = 0;
  private assets: Assets | null = null;
  /** Per content index, a ball's mesh as it lies, which the show flies; -1 for none. The empty ball and the full. */
  private meshOf = new Int32Array(0);
  /** The latch ring turned over the flying ball, -1 for none. */
  private latch = -1;
  private empty = 0;
  private filled = 0;
  private frame = 0;
  private lastMs = -1;
  /** Whether the pops and the light are shown (passes.ts "souls"). */
  private lit = true;
  /** Whether a show flies the ball of body `id` (Characters.ballFlown). */
  private readonly flown = (id: number): boolean => this.showOf(id) !== null;

  constructor(reg: Registry) {
    this.reg = reg;
  }

  /** Finds the balls' meshes among the scene's assets. */
  bind(assets: Assets): void {
    this.assets = assets;
    const reg = this.reg;
    this.meshOf = Int32Array.from(reg.defs, (d, i) => (d && reg.holdPose[i] === POSE_BALL ? assets.table.find(`${d.id}/dropped`) : -1));
    this.latch = assets.table.find(BALL_LATCH);
    this.empty = Math.max(0, reg.defs.findIndex((d, i) => !!d && reg.holdPose[i] === POSE_BALL && !this.full(i)));
    this.filled = Math.max(0, reg.defs.findIndex((d, i) => !!d && reg.holdPose[i] === POSE_BALL && this.full(i)));
  }

  /** The events of soul balls this frame, kept until their shows take them. The feedback empties the events later. */
  step(f: AppFrame): void {
    for (const ev of f.session.events) {
      if (ev.kind !== EVENT_BALL) continue;
      let w = this.waiting.find((t) => !t.used);
      // With none free the oldest gives way.
      if (!w) w = this.waiting.reduce((a, b) => (b.at < a.at ? b : a));
      w.used = true;
      w.at = f.sceneMs;
      w.keep = ev.kill;
      w.thrower = ev.thrower ?? 0;
      w.tame = ev.tame ?? 0;
      w.kind = ev.item;
      w.x = ev.x;
      w.y = ev.y;
      w.z = ev.z;
      w.radius = ev.far;
      w.height = ev.vy;
      if (!w.keep && w.tame && this.reg.vehicle[w.kind]) this.hidden.hide(handleIndex(w.tame), w.at);
    }
  }

  /**
   * After every body is posed: the shows begun, moved on and ended from the bodies' notes, the events matched to them,
   * each ball drawn where its show has it, the pops burst into `details` (null for none), and the kept tames' copies
   * drawn digitizing. Tames loosed are left out of the bodies (`hidden`) until their ball opens. `now` is in ms.
   */
  pose(ch: Characters, p: FramePacket, cam: Camera, remote: RemoteSample | null, world: CollisionWorld, details: Details | null, now: number, eyeBody: number): void {
    const hidden = this.hidden;
    const dt = this.lastMs < 0 ? 0 : (Math.max(0, Math.min(250, now - this.lastMs)) * TICK_RATE) / 1000;
    this.lastMs = now;
    this.frame++;
    this.lit = details !== null;
    ch.ballFlown = this.flown;
    for (let k = 0; k < BALL_NOTES; k++) if (ch.ballNoteAt(k, note)) this.noted(ch, hidden, cam, now);
    for (const s of this.shows) {
      if (!s.live || s.seenFrame === this.frame) continue;
      if (s.flies && now - s.seenMs > LOST_MS) this.end(s, ch, hidden);
      else s.tick += dt;
    }
    this.match(ch, cam, hidden, now);
    this.preload();
    const d = this.digits;
    d.count = 0;
    let shows = 0;
    for (const s of this.shows) {
      if (!s.live) continue;
      if (s.tick >= (s.flies ? BALL_TICKS : BALL_SHUT_DONE)) {
        this.end(s, ch, hidden);
        continue;
      }
      if (s.flies && s.tick >= BALL_RELEASE && !s.guessed) this.aim(s, remote, world);
      this.place(s);
      s.far = Math.hypot(s.at[0]! - cam.x, s.at[1]! - cam.y, s.at[2]! - cam.z);
      this.moments(s, details, hidden, now, cam);
      s.digit = -1;
      if (s.told && s.pop >= 0) this.digitize(s);
      this.order[shows++] = this.shows.indexOf(s);
    }
    // The nearest first, for the cards' room and the bones.
    for (let i = 1; i < shows; i++) for (let j = i; j > 0 && this.shows[this.order[j]!]!.far < this.shows[this.order[j - 1]!]!.far; j--) {
      const t = this.order[j]!;
      this.order[j] = this.order[j - 1]!;
      this.order[j - 1] = t;
    }
    this.ordered = shows;
    ch.digits = d.count > 0 ? d : null;
    for (let i = 0; i < shows; i++) {
      const s = this.shows[this.order[i]!]!;
      // A copy is drawn whole until its ball opens, then digitizing until it is gone.
      if (s.ghost >= 0 && s.digit >= 0 && d.amount[s.digit]! >= 1) {
        ch.dropGhost(s.ghost);
        s.ghost = -1;
      }
      if (s.ghost >= 0) ch.poseGhost(p, s.ghost, s.digit + 1);
      if (s.shown) this.drawBall(ch, p, cam, s, eyeBody);
    }
  }

  /** The light streams, trails and blinks of the shows, nearest first, into `stream`, from the camera. */
  cards(stream: SoulStream, cam: Camera): void {
    for (let i = 0; i < this.ordered; i++) {
      const s = this.shows[this.order[i]!]!;
      if (!s.live || !s.shown) continue;
      const x = s.at[0]! - cam.x, y = s.at[1]! - cam.y, z = s.at[2]! - cam.z;
      if (s.speed > 0 && s.far > TRAIL_NEAR) stream.trail(x, y, z, s.way[0]!, s.way[1]!, s.way[2]!, s.speed, s.seed);
      // A glint at its lens while it flies, so it is seen against the ground.
      if (s.flies && !s.refused && (s.tick < BALL_OPEN || s.tick >= BALL_SHUT_DONE) && s.far > GLINT_NEAR) stream.glint(s.lens[0]! - cam.x, s.lens[1]! - cam.y, s.lens[2]! - cam.z, this.full(s.tick < BALL_SHUT ? s.out : s.back));
      if (s.refused && s.tick - s.refusedAt < BLINK_TICKS && Math.floor((s.tick - s.refusedAt) / BLINK_EACH) % 2 === 0) stream.blink(x, y, z, 0.7);
      if (!s.told || s.pop < 0 || s.refused) continue;
      // The stream rises from two ticks after the pop, however late that was, and dies by the shut.
      const from = s.pop + (BALL_OPENED - BALL_OPEN);
      if (from >= BALL_SHUT || s.tick <= from) continue;
      const tick = BALL_OPENED + ((s.tick - from) * (BALL_SHUT - BALL_OPENED)) / (BALL_SHUT - from);
      const d = this.digits, edges = s.digit >= 0 ? d.edges[s.digit]! : 0;
      for (let j = 0; j < edges; j++) {
        const o = (s.digit * DIGIT_EDGES + j) * 3;
        this.edge[j * 3] = d.edge[o]! - cam.x;
        this.edge[j * 3 + 1] = d.edge[o + 1]! - cam.y;
        this.edge[j * 3 + 2] = d.edge[o + 2]! - cam.z;
      }
      stream.add(s.feet[0]! - cam.x, s.feet[1]! - cam.y, s.feet[2]! - cam.z, s.radius, s.height, s.lens[0]! - cam.x, s.lens[1]! - cam.y, s.lens[2]! - cam.z, tick, s.seed, !s.keep, this.edge, edges);
    }
  }

  /** The pops' sudden light, from the camera, on a tier that lights its fires. */
  light(lights: FireLights, tier: Tier, cam: Camera): void {
    if (!this.lit) return;
    for (const s of this.shows) {
      if (!s.live || !s.told || s.pop < 0) continue;
      const k = 1 - flareShare(s), x = (s.at[0]! - cam.x) * k, y = (s.at[1]! - cam.y) * k, z = (s.at[2]! - cam.z) * k;
      soulPopLight(lights, tier, x, y, z, (s.tick - s.pop) / TICK_RATE);
      if (s.shut && s.keep) soulPopLight(lights, tier, x, y, z, (s.tick - BALL_SHUT) / TICK_RATE, true);
    }
  }

  /** The live show thrown by `id`, which flies, or null. */
  showOf(id: number): Show | null {
    for (const s of this.shows) if (s.live && s.flies && s.thrower === id) return s;
    return null;
  }

  /** The body `note` names holds a ball, or did: its show begun, moved on to its drawn tick, or ended. */
  private noted(ch: Characters, hidden: HiddenBodies, cam: Camera, now: number): void {
    let s = this.showOf(note.id);
    // Its act is over, or it holds something else, or this is a new act.
    if (s && (!note.ball || note.tick < 0 || note.start !== s.start)) {
      this.end(s, ch, hidden);
      s = null;
    }
    if (!note.ball || note.tick < 0 || (!s && note.tick >= BALL_CATCH)) return;
    const fresh = !s;
    if (!s) s = this.begin(note.id, note.start, Math.hypot(note.feet[0]! - cam.x, note.feet[1]! - cam.y, note.feet[2]! - cam.z), ch, hidden);
    if (!s) return;
    const previous = s.tick;
    s.tick = note.tick;
    s.seenFrame = this.frame;
    s.seenMs = now;
    for (let a = 0; a < 3; a++) {
      s.base[a] = note.feet[a]!;
      s.look[a] = note.look[a]!;
      s.palm[a] = note.palm[a]!;
    }
    // A show first seen after the release flies from where the hand is then.
    if (s.tick < BALL_RELEASE || fresh) {
      s.from.set(s.palm);
      s.out = note.item;
    } else if (previous < BALL_RELEASE) {
      // Two drawn frames can straddle release while the hand is still moving.
      const u = (BALL_RELEASE - previous) / (s.tick - previous);
      for (let a = 0; a < 3; a++) s.from[a] = s.from[a]! + (s.palm[a]! - s.from[a]!) * u;
    }
    s.back = note.item;
  }

  /** A new show of thrower `id` (-1 for none) `far` metres off: a free one, or the farthest if this is nearer. */
  private begin(id: number, start: number, far: number, ch: Characters, hidden: HiddenBodies): Show | null {
    let s: Show | null = null;
    for (const t of this.shows) {
      if (!t.live) { s = t; break; }
      if (t.far > far && (!s || t.far > s.far)) s = t;
    }
    if (!s) return null;
    if (s.live) this.end(s, ch, hidden);
    s.live = true;
    s.thrower = id;
    s.start = start;
    s.flies = id >= 0;
    s.told = s.shut = s.refused = s.guessed = s.shown = s.streamed = s.caught = false;
    s.pop = -1;
    s.ghost = s.digit = -1;
    s.tame = -1;
    s.speed = 0;
    s.far = far;
    s.seed = (Math.imul(id + 2, 0x9e3779b1) ^ Math.imul(start + 1, 0x85ebca6b)) >>> 0;
    return s;
  }

  /** The events waiting, each given to its thrower's show, or shown where its tame is where none will come. */
  private match(ch: Characters, cam: Camera, hidden: HiddenBodies, now: number): void {
    for (const w of this.waiting) {
      if (!w.used) continue;
      const id = w.thrower === 0 ? -1 : handleIndex(w.thrower);
      const s = id >= 0 ? this.showOf(id) : null;
      // A show that gave up waiting takes an event that comes before its ball shuts: a slow link, not a refusal.
      if (s && !s.told && (!s.refused || s.tick < BALL_SHUT)) {
        this.join(s, w, ch, hidden, now);
        continue;
      }
      // A thrower drawn may yet begin its act, as an onlooker draws it later than the server; one refused and shut will not.
      if (id >= 0 && now - w.at < EVENT_WAIT_MS && (s ? s.told : ch.ballNote(id, note))) continue;
      const base = s ? s.base : null;
      const still = this.begin(-1, 0, Math.hypot(w.x - cam.x, w.y - cam.y, w.z - cam.z), ch, hidden);
      if (!still) {
        w.used = false;
        continue;
      }
      still.tick = still.toldAt = BALL_OPEN;
      still.seenFrame = this.frame;
      still.seenMs = now;
      still.out = w.keep ? this.empty : this.filled;
      still.back = w.keep ? this.filled : this.empty;
      still.base[0] = base ? base[0]! : cam.x;
      still.base[1] = base ? base[1]! : cam.y;
      still.base[2] = base ? base[2]! : cam.z;
      this.join(still, w, ch, hidden, now);
    }
  }

  /** Show `s` is told what came of it by `w`, which is used up. */
  private join(s: Show, w: Told, ch: Characters, hidden: HiddenBodies, now: number): void {
    w.used = false;
    s.told = true;
    s.refused = false;
    s.toldAt = s.tick;
    s.keep = w.keep;
    s.kind = w.kind;
    s.tame = w.tame === 0 ? -1 : handleIndex(w.tame);
    s.feet[0] = w.x;
    s.feet[1] = w.y;
    s.feet[2] = w.z;
    s.radius = w.radius;
    s.height = w.height;
    // A kept tame is drawn as its still copy from now, and its body, which the snapshot soon drops, not again.
    if (s.keep && s.tame >= 0) s.ghost = ch.keepGhost(s.tame, s.kind, w.x, w.y, w.z, handleGen(w.tame));
    if (s.tame >= 0) hidden.hide(s.tame, now);
    const vehicle = this.reg.vehicle[s.kind];
    const radius = vehicle ? this.vehicleReach(vehicle.spec, s.base, s.feet, ch.vehicleYaw(s.tame, s.kind, handleGen(w.tame))) : s.radius;
    openAt(s.base, s.feet, radius, s.height, s.real);
    if (!s.guessed) {
      s.guess.set(s.real);
      s.guessed = true;
    }
  }

  /** Where the ball flies before its event: what the thrower looks at within its ball's reach, or that reach. */
  private aim(s: Show, remote: RemoteSample | null, world: CollisionWorld): void {
    s.guessed = true;
    const reach = this.full(s.out) ? LOOSE_REACH : KEEP_REACH;
    const ex = s.base[0]!, ey = s.base[1]! + EYE, ez = s.base[2]!, lx = s.look[0]!, ly = s.look[1]!, lz = s.look[2]!;
    let best = castWorld(world, ex, ey, ez, lx, ly, lz, reach) === HIT_NONE ? reach : rayHit.t;
    let body = -1;
    const flat = lx * lx + lz * lz;
    for (let i = 0; remote && flat > 1e-6 && i < remote.count; i++) {
      const kind = remote.kind[i]!, r = this.reg.bodyRadius[kind] ?? 0, h = this.reg.bodyHeight[kind] ?? 0;
      if (remote.id[i] === s.thrower || !(r > 0)) continue;
      const bx = remote.x[i]!, by = remote.y[i]!, bz = remote.z[i]!;
      // Where the look passes nearest the body's upright axis, if that is within it.
      const t = ((bx - ex) * lx + (bz - ez) * lz) / flat;
      if (t < 0 || t > best || Math.hypot(ex + lx * t - bx, ez + lz * t - bz) > r) continue;
      const py = ey + ly * t;
      if (py < by - 0.2 || py > by + h + 0.2) continue;
      best = t;
      body = i;
    }
    if (body >= 0) {
      const kind = remote!.kind[body]!;
      spot[0] = remote!.x[body]!;
      spot[1] = remote!.y[body]!;
      spot[2] = remote!.z[body]!;
      const vehicle = this.reg.vehicle[kind];
      const radius = vehicle ? this.vehicleReach(vehicle.spec, s.base, spot, remote!.yaw[body]!) : this.reg.bodyRadius[kind]!;
      openAt(s.base, spot, radius, this.reg.bodyHeight[kind]!, s.guess);
      return;
    }
    const t = Math.max(NEAREST, best - BALL_SHORT);
    s.guess[0] = ex + lx * t;
    s.guess[1] = ey + ly * t;
    s.guess[2] = ez + lz * t;
  }

  /** A newly released car faces the throw; a parked one meets the ball at its nearer side or end. */
  private vehicleReach(hull: { halfWidth: number; halfLength: number }, base: Float64Array, feet: Float64Array, yaw?: number): number {
    if (yaw === undefined) return hull.halfLength;
    const dx = feet[0]! - base[0]!, dz = feet[2]! - base[2]!;
    const angle = Math.atan2(dx, dz) - yaw;
    return Math.min(hull.halfWidth / Math.abs(Math.sin(angle)), hull.halfLength / Math.abs(Math.cos(angle)));
  }

  /** Whether `item` is a full ball, which looses. */
  private full(item: number): boolean {
    return this.reg.defs[item]?.id.endsWith("_full") ?? false;
  }

  /** Where the ball opens at tick `t`: its guess, steered to where the event puts it once that comes. */
  private target(s: Show, t: number, out: Float64Array): void {
    let w = 0;
    if (s.told) {
      const steer = s.toldAt < BALL_OPEN ? Math.max(1, Math.min(STEER_TICKS, BALL_OPEN - s.toldAt)) : 2;
      w = s.toldAt <= BALL_RELEASE ? 1 : smooth((t - s.toldAt) / steer);
    }
    for (let a = 0; a < 3; a++) out[a] = s.guess[a]! + (s.real[a]! - s.guess[a]!) * w;
  }

  /** Where ball `s` is at tick `t`, into `out`: in the hand (false), flying out, open at its place, or flying back. */
  private ballAt(s: Show, t: number, out: Float64Array): boolean {
    if (t < (s.flies ? BALL_RELEASE : BALL_OPEN) || t >= (s.flies ? BALL_CATCH : BALL_SHUT_DONE)) return false;
    if (t >= BALL_SHUT_DONE) {
      // Back from its place to the palm drawn now, in it at BALL_CATCH.
      this.target(s, BALL_SHUT_DONE, out);
      const u = (t - BALL_SHUT_DONE) / (BALL_CATCH - BALL_SHUT_DONE), e = u * u * (3 - 2 * u);
      arc(out, s.palm, e, out);
      return true;
    }
    this.target(s, t, out);
    if (t >= BALL_OPEN || !s.flies) return true;
    const u = (t - BALL_RELEASE) / (BALL_OPEN - BALL_RELEASE), e = 1 - (1 - u) * (1 - u);
    arc(s.from, out, e, out);
    return true;
  }

  /** Where ball `s` is drawn this frame, which way it faces and flies, and its size. */
  private place(s: Show): void {
    const t = s.tick;
    s.shown = this.ballAt(s, t, s.at);
    s.speed = 0;
    if (!s.shown) return;
    const flying = s.flies && (t < BALL_OPEN || t >= BALL_SHUT_DONE);
    if (flying && this.ballAt(s, t + 0.25, ahead)) {
      for (let a = 0; a < 3; a++) s.way[a] = ahead[a]! - s.at[a]!;
      const l = Math.hypot(s.way[0]!, s.way[1]!, s.way[2]!);
      if (l > 1e-6) {
        for (let a = 0; a < 3; a++) s.way[a]! /= l;
        s.speed = (l * TICK_RATE) / 0.25;
      }
    }
    // It faces the body, turning about the up axis as it flies there and back, its lens on the body by the time it opens.
    let fx = s.feet[0]! - s.at[0]!, fz = s.feet[2]! - s.at[2]!;
    if (!s.told) {
      fx = s.guess[0]! - s.base[0]!;
      fz = s.guess[2]! - s.base[2]!;
    }
    let l = Math.hypot(fx, fz);
    if (l < 1e-6) {
      fx = s.look[0]!;
      fz = s.look[2]!;
      l = Math.hypot(fx, fz);
    }
    if (l < 1e-6) {
      fx = 0;
      fz = l = 1;
    }
    fx /= l;
    fz /= l;
    const turn = !s.flies ? 0 : t < BALL_OPEN ? SPIN_OUT * (1 - (t - BALL_RELEASE) / (BALL_OPEN - BALL_RELEASE)) : t >= BALL_SHUT_DONE ? -SPIN_BACK * ((t - BALL_SHUT_DONE) / (BALL_CATCH - BALL_SHUT_DONE)) : 0;
    const c = Math.cos(turn * 2 * Math.PI), sn = Math.sin(turn * 2 * Math.PI);
    s.face[0] = fx * c + fz * sn;
    s.face[1] = 0;
    s.face[2] = fz * c - fx * sn;
    // It swells a little as it opens, and settles as it shuts.
    const swell = s.pop < 0 ? 0 : t < BALL_SHUT ? smooth((t - s.pop) / SWELL_TICKS) : 1 - smooth((t - BALL_SHUT) / (BALL_SHUT_DONE - BALL_SHUT));
    // Larger while away from the hand, growing as it leaves and shrinking as it comes back.
    const away = !s.flies ? 1 : t < BALL_SHUT_DONE ? smooth((t - BALL_RELEASE) / AWAY_TICKS) : 1 - smooth((t - (BALL_CATCH - AWAY_TICKS)) / AWAY_TICKS);
    s.scale = (1 + AWAY * away) * (1 + SWELL * swell);
    const mesh = this.meshOf[t < BALL_SHUT ? s.out : s.back] ?? -1, m = mesh >= 0 ? this.assets?.manifest.meshes[mesh] : undefined;
    const reach = (m ? Math.max(m.half[2], m.half[0]) : 0.06) * s.scale;
    for (let a = 0; a < 3; a++) s.lens[a] = s.at[a]! + s.face[a]! * reach;
  }

  /** The moments of show `s` this frame: its pop, its shut and its refusal, and its loosed tame shown at the pop. */
  private moments(s: Show, details: Details | null, hidden: HiddenBodies, now: number, cam: Camera): void {
    const t = s.tick, k = flareShare(s);
    const px = s.at[0]! + (cam.x - s.at[0]!) * k, py = s.at[1]! + (cam.y - s.at[1]!) * k, pz = s.at[2]! + (cam.z - s.at[2]!) * k;
    if (!s.told && !s.refused && s.flies && t >= BALL_OPEN + REFUSE_AFTER) {
      s.refused = true;
      s.refusedAt = t;
    }
    if (s.told && s.pop < 0 && t >= BALL_OPEN) {
      s.pop = Math.max(BALL_OPEN, Math.min(t, s.toldAt));
      if (!s.keep && s.tame >= 0) hidden.show(s.tame);
      if (details) soulPop(details, px, py, pz, s.seed);
      this.heard?.(BALL_POP, s.keep, s.at[0]!, s.at[1]!, s.at[2]!);
    }
    if (s.told && s.pop >= 0 && !s.streamed && t >= BALL_OPENED && t < BALL_SHUT) {
      s.streamed = true;
      this.heard?.(BALL_STREAM, s.keep, s.at[0]!, s.at[1]!, s.at[2]!);
    }
    if (s.told && s.pop >= 0 && !s.shut && t >= BALL_SHUT) {
      s.shut = true;
      if (details) soulPop(details, px, py, pz, s.seed ^ 0x5bd1e995, 1, true, !s.keep);
      this.heard?.(BALL_SHUTS, s.keep, s.at[0]!, s.at[1]!, s.at[2]!);
    }
    // Kept, loosed or refused, a thrown ball comes back into the palm.
    if (s.flies && !s.caught && t >= BALL_CATCH) {
      s.caught = true;
      this.heard?.(BALL_CAUGHT, s.keep, s.palm[0]!, s.palm[1]!, s.palm[2]!);
    }
    // Until its ball opens a loosed tame is not drawn.
    if (s.told && !s.keep && s.pop < 0 && s.tame >= 0) hidden.hide(s.tame, now);
  }

  /** Show `s`'s body into the frame's digits: a kept tame's copy going from the pop, a loosed tame forming after it. */
  private digitize(s: Show): void {
    const d = this.digits, k = d.count;
    if (s.keep ? s.ghost < 0 : s.tame < 0) return;
    s.digit = k;
    const end = BALL_SHUT - 2, wash = s.pop + (BALL_OPENED - BALL_OPEN), t = s.tick;
    const run = Math.min(1, Math.max(0, (t - wash) / Math.max(1e-3, end - wash)));
    d.ids[k] = s.keep ? 0 : s.tame;
    d.amount[k] = s.keep ? (t < wash ? (DIGIT_TINT * (t - s.pop)) / (wash - s.pop) : DIGIT_TINT + (1 - DIGIT_TINT) * run) : 1 - run;
    for (let a = 0; a < 3; a++) d.ball[k * 3 + a] = s.at[a]!;
    d.count = k + 1;
  }

  /** The ball as it lies, flown as a rigid mesh: its middle at its place, though the mesh's origin is its base. */
  private drawBall(ch: Characters, p: FramePacket, cam: Camera, s: Show, eyeBody: number): void {
    const mesh = this.meshOf[s.tick < BALL_SHUT ? s.out : s.back] ?? -1, m = mesh >= 0 ? this.assets?.manifest.meshes[mesh] : undefined;
    if (!m) return;
    const dx = s.face[0]!, dz = s.face[2]!, k = s.scale;
    // As Characters.poseLoose lays it: right level and square to its way, up the way crossed with right.
    const rl = Math.hypot(dz, dx) || 1, rx = dz / rl, rz = -dx / rl;
    const ux = 0, uy = dz * rx - dx * rz, uz = 0;
    const cx = m.center[0], cy = m.center[1], cz = m.center[2];
    const x = s.at[0]! - (rx * cx + ux * cy + dx * cz) * k - cam.x;
    const y = s.at[1]! - uy * cy * k - cam.y;
    const z = s.at[2]! - (rz * cx + uz * cy + dz * cz) * k - cam.z;
    const near = s.flies && s.thrower === eyeBody && Math.hypot(s.at[0]! - s.palm[0]!, s.at[1]! - s.palm[1]!, s.at[2]! - s.palm[2]!) < HAND_LENGTH;
    ch.loose(p, mesh, x, y, z, dx, 0, dz, k, k, 0, 0, near);
    // The latch about the ball's middle, turned about its lens.
    s.latch = latchTurn(s.tick, s.told ? s.pop : -1, s.keep);
    if (this.latch >= 0 && this.assets?.known(this.latch)) ch.loose(p, this.latch, s.at[0]! - cam.x, s.at[1]! - cam.y, s.at[2]! - cam.z, dx, 0, dz, k, k, 0, s.latch, near);
  }

  /** The balls' meshes are asked for every frame, so each is on the card with its materials before a ball flies. */
  private preload(): void {
    const assets = this.assets;
    if (!assets) return;
    for (let i = 0; i <= this.meshOf.length; i++) {
      const mesh = i < this.meshOf.length ? this.meshOf[i]! : this.latch;
      if (mesh < 0 || !assets.known(mesh)) continue;
      assets.wantTextured(mesh, 0, PRELOAD);
      const held = assets.level(mesh, 0);
      if (held >= 0) assets.textured(mesh, held);
    }
  }

  /** Show `s` is over: its copy let go and its tame drawn again. */
  private end(s: Show, ch: Characters, hidden: HiddenBodies): void {
    if (s.ghost >= 0) ch.dropGhost(s.ghost);
    if (s.tame >= 0) hidden.show(s.tame);
    s.ghost = -1;
    s.live = false;
    s.shown = false;
  }
}

/**
 * Where a ball thrown from `base` at a body standing at `feet` of `radius` and `height` opens, into `out`: on the line
 * from one to the other, short of the body by its radius and BALL_SHORT, at BALL_HIGH of its height.
 */
export function openAt(base: Float64Array, feet: Float64Array, radius: number, height: number, out: Float64Array): void {
  let dx = feet[0]! - base[0]!, dz = feet[2]! - base[2]!;
  const d = Math.hypot(dx, dz);
  if (d > 1e-6) { dx /= d; dz /= d; } else { dx = 0; dz = 1; }
  const along = Math.max(Math.min(NEAREST, d / 2), d - radius - BALL_SHORT);
  out[0] = feet[0]! - dx * (d - along);
  out[1] = feet[1]! + BALL_HIGH * height;
  out[2] = feet[2]! - dz * (d - along);
}

/**
 * How far the latch ring is turned about the lens at the act's tick `t`, in radians, for a ball that popped open at
 * `pop` (-1 for not yet): shut, a quarter turn open from the pop, and on a `keep` turned back at BALL_SHUT, past shut and
 * settling, as it clicks. A release's stays open.
 */
export function latchTurn(t: number, pop: number, keep: boolean): number {
  if (pop < 0 || t < pop) return 0;
  const open = -LATCH_OPEN * smooth((t - pop) / LATCH_SPRING);
  if (!keep || t < BALL_SHUT) return open;
  const u = (t - BALL_SHUT) / LATCH_TICKS;
  if (u >= 1) return 0;
  // To a little past shut by LATCH_PAST of the turn's time, then back to shut.
  const back = u < LATCH_PAST ? (1 + LATCH_OVER) * smooth(u / LATCH_PAST) : 1 + LATCH_OVER * (1 - smooth((u - LATCH_PAST) / (1 - LATCH_PAST)));
  return -LATCH_OPEN * (1 - back);
}

/** The share of the way from ball `s` to the eye its pop and light are drawn at: FLARE_NEAR of its size, and half the way at most. */
function flareShare(s: Show): number {
  const reach = Math.hypot(s.lens[0]! - s.at[0]!, s.lens[1]! - s.at[1]!, s.lens[2]! - s.at[2]!);
  return s.far > 1e-6 ? Math.min(0.5, (FLARE_NEAR * reach) / s.far) : 0;
}

/** The point `e` of the way from `a` to `b`, bowed up by ARC of its length at its middle, into `out`. */
function arc(a: Float64Array, b: Float64Array, e: number, out: Float64Array): void {
  const length = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
  const x = a[0]! + (b[0]! - a[0]!) * e, y = a[1]! + (b[1]! - a[1]!) * e, z = a[2]! + (b[2]! - a[2]!) * e;
  out[0] = x;
  out[1] = y + 4 * ARC * length * e * (1 - e);
  out[2] = z;
}
