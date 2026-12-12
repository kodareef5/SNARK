// Where a frame's GPU time goes. Where the browser has timer queries (EXT_disjoint_timer_query_webgl2) the clock times
// the whole frame, which `?bench=1` reports, or each pass the shell marks (client/shell/gl.ts), which `?bench=1&passes=1`
// reports; `?off=` turns effects off for a before and after in a real scene. On an Apple GPU through ANGLE a query
// between passes ends Metal's render pass, which a frame does not otherwise do, so what an effect costs is read off the
// whole frame. There a query also counts the time of whatever runs on the card beside the frame's own work: a frame of
// many passes, or one the card starts while the last is still drawing, reads long (a frame with the light target, by
// half again to twice). `?sync=1` times the frame on the page's clock instead, each frame waiting for the card to finish
// it, and `?ab=` draws every other frame with other effects off, so a before and after is read frame by frame in one run.

import type { Tier } from "./assets/tiers.ts";
import { FIRE_BLAZE } from "./render/fire-light.ts";
import { HAND_NEAR } from "./render/hand.ts";
import { ORB_SEEN } from "./render/orb-light.ts";
import { DETAIL, DETAIL_FLOATS, DRAW_DETAILS, DRAW_FIELD, DRAW_FIRE, DRAW_SPLASH, DRAW_WATER, FIRES_AT, FIRE_LIGHTS, FRAME, ROOF_AT, WATER_HIT_COUNT, WATER_MARK_COUNT, type FramePacket } from "./render/packet.ts";
import { withoutGlass } from "./render/vehicle-glass.ts";

/**
 * A frame's passes in the order the shell draws them: first the textures the card makes (texgen), the dome at the start
 * of the far see-through step, and the finish (render/post.ts), where a frame has one; then a stat sheet's figure on its
 * own stage (client/shell/figure-target.ts), where one is open. "memory check" draws
 * nothing: it is the out-of-memory check (memory-check.ts), timed apart because it can block. Uploads are timed in three
 * parts: "uploads" is assets' meshes and textures, "ground uploads" the terrain, roads, streets and pieces' states, and
 * "buffer uploads" the instance buffers and what else the frame's draws read.
 */
export const PASSES = ["making", "memory check", "uploads", "ground uploads", "buffer uploads", "casters", "near", "far", "dome", "far see-through", "near see-through", "body", "finish", "figure"] as const;
export const [PASS_MAKING, PASS_CHECK, PASS_UPLOADS, PASS_GROUND_UPLOADS, PASS_BUFFER_UPLOADS, PASS_CASTERS, PASS_NEAR, PASS_FAR, PASS_DOME, PASS_FAR_SEE, PASS_NEAR_SEE, PASS_BODY, PASS_FINISH, PASS_FIGURE] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
/** The pass each of the frame's steps (packet.ts STEP_) begins. */
export const PASS_OF_STEP: readonly number[] = [PASS_NEAR, PASS_FAR, PASS_FAR_SEE, PASS_NEAR_SEE, PASS_BODY];

/**
 * The page's own time in each pass of the last frame drawn, while the debug bar reads it (gl.ts fills it). By PASSES:
 * where each pass first began, in ms from the draw's start (NaN where it did not run), and its ms in all. Then when the
 * draw began and ended on the page's clock.
 */
export interface PassCpu {
  readonly start: Float64Array;
  readonly ms: Float64Array;
  began: number;
  ended: number;
}

const TIME_ELAPSED = 0x88bf;
const GPU_DISJOINT = 0x8fbb;
const QUERY_RESULT = 0x8866;
const QUERY_RESULT_AVAILABLE = 0x8867;
const READ_FRAMEBUFFER = 0x8ca8;
const READ_FRAMEBUFFER_BINDING = 0x8caa;
/** Frames whose results may be awaited at once. Older ones are given up. */
const WAITING_MOST = 8;

type Query = object | null;
export interface QueryGl {
  getExtension(name: string): unknown;
  getParameter(name: number): unknown;
  isContextLost(): boolean;
  createQuery(): Query;
  deleteQuery(q: Query): void;
  beginQuery(target: number, q: Query): void;
  endQuery(target: number): void;
  getQueryParameter(q: Query, name: number): unknown;
  bindFramebuffer(target: number, framebuffer: unknown): void;
  readPixels(x: number, y: number, width: number, height: number, format: number, type: number, out: Uint8Array): void;
}

export class PassClock {
  /** Whether this browser times the GPU. */
  readonly on: boolean;
  private readonly gl: QueryGl;
  /** Each pass timed by itself, or the frame as one. */
  private readonly each: boolean;
  /**
   * The page's clock in ms where the frame is timed whole on it, from its first mark until a pixel of the canvas comes
   * back: the read waits for everything the canvas's last pass depends on, which is the frame's every pass where it ends
   * on the canvas, as a frame does. Passes are not timed so: one drawn into a target of the shell's would not be waited for.
   */
  private readonly sync: (() => number) | null;
  private open = false;
  private began = 0;
  private frame: { pass: number; q: Query }[] = [];
  private readonly waiting: { pass: number; q: Query }[][] = [];
  private readonly clocked: number[][] = [];
  private readonly pixel = new Uint8Array(4);

  constructor(gl: QueryGl, each: boolean, sync: (() => number) | null = null) {
    this.gl = gl;
    this.each = each && !sync;
    this.sync = sync;
    this.on = sync !== null || gl.getExtension("EXT_disjoint_timer_query_webgl2") !== null;
  }

  /** Pass `pass` begins. Without `each` only the frame's first mark opens a query. */
  mark(pass: number): void {
    const gl = this.gl;
    if (!this.on || gl.isContextLost() || (this.open && !this.each)) return;
    if (this.sync) return void ([this.open, this.began] = [true, this.sync()]);
    if (this.open) gl.endQuery(TIME_ELAPSED);
    const q = gl.createQuery();
    gl.beginQuery(TIME_ELAPSED, q);
    this.frame.push({ pass, q });
    this.open = true;
  }

  /** The frame's draws are done. */
  end(): void {
    if (!this.open) return;
    this.open = false;
    if (this.gl.isContextLost()) return void (this.frame = []);
    if (this.sync) {
      const gl = this.gl, read = gl.getParameter(READ_FRAMEBUFFER_BINDING);
      gl.bindFramebuffer(READ_FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, 0x1908, 0x1401, this.pixel);
      gl.bindFramebuffer(READ_FRAMEBUFFER, read);
      return void this.clocked.push([this.sync() - this.began]);
    }
    this.gl.endQuery(TIME_ELAPSED);
    this.waiting.push(this.frame);
    this.frame = [];
    while (this.waiting.length > WAITING_MOST) this.forget(this.waiting.shift()!);
  }

  /** The frames whose times have come back, oldest first: ms by pass, or one number for the frame. A disjoint frame is left out. */
  take(): number[][] {
    const gl = this.gl;
    const out: number[][] = [];
    if (this.sync) return this.clocked.splice(0);
    if (!this.on) return out;
    // A lost context took the queries with it.
    if (gl.isContextLost()) return (this.reset(), out);
    const disjoint = Boolean(gl.getParameter(GPU_DISJOINT));
    while (this.waiting.length > 0 && gl.getQueryParameter(this.waiting[0]!.at(-1)!.q, QUERY_RESULT_AVAILABLE)) {
      const frame = this.waiting.shift()!;
      const ms: number[] = this.each ? PASSES.map(() => 0) : [0];
      for (const { pass, q } of frame) ms[this.each ? pass : 0] = ms[this.each ? pass : 0]! + Number(gl.getQueryParameter(q, QUERY_RESULT)) / 1e6;
      this.forget(frame);
      if (!disjoint) out.push(ms);
    }
    return out;
  }

  /** The owner stopped timing before the remaining queries came back. */
  dispose(): void {
    if (this.open && !this.sync && !this.gl.isContextLost()) this.gl.endQuery(TIME_ELAPSED);
    this.forget(this.frame);
    for (const pending of this.waiting) this.forget(pending);
    this.clocked.length = 0;
    this.reset();
  }

  private reset(): void {
    this.open = false;
    this.frame = [];
    this.waiting.length = 0;
  }

  private forget(frame: { q: Query }[]): void {
    if (!this.gl.isContextLost()) for (const { q } of frame) this.gl.deleteQuery(q);
  }
}

/** Frames a `?bench=1` run measures, once the scene has had nothing on its way for STILL frames, or after SETTLE_MS whatever. */
export const BENCH_FRAMES = 900;
/** The bench's view turns once round in the time 900 frames take at 60 a second (App.autopilot). */
export const BENCH_TURN_MS = 15000;

/**
 * Effects `?off=` names, comma separated, for a before and after. "band" draws the near nodes in the hand-over without
 * its discard, "layers" draws hurt and dead bodies with the plain surface program, in the draws they have, "light"
 * draws a tier with a light target without it, each shader toning and grading onto the canvas, "bloom" finishes it with
 * no bloom (render/post.ts), "contact" holds no body's contact (render/contact.ts), and "facades" draws no facade's part
 * or mark, as before their atlases come (facade.ts). "hide"
 * draws what the frame finds wholly hidden (render/hide.ts), and "order" draws an opaque step's draws by what they bind
 * alone and its ground first, as they went before they went nearest first (render/scene.ts order). "edges" draws walls
 * with no worn edges, "road" the ground with no wear on asphalt and sand, and "walks" none on a walk (world-surfaces.ts). "nearmesh" draws the
 * near city's pieces as instances, none as a chunk's mesh (render/nearcity.ts). "roofs" takes no light down under what
 * stands overhead (render/roof.ts) and leaves the light from the ground as the sky's table has it; "bounce" leaves that
 * light alone. "moon" draws no cascades by night, as before the moon cast through them (render/sky.ts `castLight`), and
 * "lamp" lights by every street lamp's cards alone, the nearest's too, with no lamp's map drawn (render/lamp.ts).
 * "glass" draws a vehicle's panes solid, as they were before they were seen through (render/vehicle-glass.ts).
 * "pools" draws the lamps' pool cards with no body's shadow in them (render/lamp.ts `poolShade`). "streets" draws the
 * ground's street and walk edges from its 2 m samples, stepped, as before they were drawn from the streets' lines
 * (render/streets.ts). "kerbs" draws the bent kerbs with none of their wear (render/bend.ts `bentWear`). "weather" draws
 * the walls with none of their weathering (world-surfaces.ts `weathered`), its masks made as ever. "bursts" draws nothing
 * that burns (render/blasts.ts): no rocket's flame, smoke or glow, no blast's fire, and none of what a blast or a
 * launcher threw up among the small details. "fires" draws no fire that stands (render/fires.ts): no wreck's or lit
 * hearth's flames, smoke or embers; "firelight" lights nothing by fire (render/fire-lights.ts), and "mirage" leaves the air over it still (render/mirage.ts). An orb's light comes off in its parts: "orbglow" draws no halo
 * (render/passes/orb.ts), "orbmirror" shows no ball in what mirrors, "orblight" draws the lit programs without its
 * light, the ground's too, and "orbshade" without the shadow the ball casts (render/orb-light.ts `orbMirror`, `orbSees`,
 * `orbShade`). "wakes" draws the sea with none of its local marks (render/water-trails.ts), which are still kept.
 * "splash" throws up no water from what meets it (render/splashes.ts): no sheet, spray, drop or mist of a hit, a hull's
 * bow or a rooster tail. "splashmesh" draws no hit's crown, column or bow sheet as a mesh (render/splash-meshes.ts),
 * and its particles' crown and column are thrown up whole in their place. "farlook" draws the far range with every
 * detail of the near (render/programs.ts looksFar), and "farhalf" never at half a side (render/scene.ts farHalf).
 * "arcs" draws no light along a wielded blade's path (render/sword-arcs.ts).
 */
export const EFFECTS = ["shadows", "haze", "clouds", "water", "farblocks", "farnodes", "farcity", "band", "layers", "light", "bloom", "contact", "facades", "hide", "order", "edges", "lamps", "wires", "road", "walks", "nearmesh", "reflections", "roofs", "bounce", "moon", "lamp", "glass", "pools", "headlights", "streets", "kerbs", "weather", "bursts", "fires", "firelight", "mirage", "orbglow", "orbmirror", "orblight", "orbshade", "taps", "cascades", "wakes", "splash", "splashmesh", "souls", "farlook", "farhalf", "arcs"] as const;
export type Effect = (typeof EFFECTS)[number];

export function effectsOff(text: string | null): ReadonlySet<Effect> {
  return new Set(EFFECTS.filter((e) => (text ?? "").split(",").includes(e)));
}

const copies = new Map<Tier, Map<string, Tier>>();

/** The tier with the effects that live in it off, one copy a tier and set, since the renderer keeps programs by the tier. */
export function tierWithout(tier: Tier, off: ReadonlySet<Effect>): Tier {
  if (off.size === 0) return tier;
  const key = [...off].join();
  const mine = copies.get(tier) ?? copies.set(tier, new Map()).get(tier)!;
  let copy = mine.get(key);
  if (!copy) {
    copy = { ...tier };
    if (off.has("headlights")) copy = { ...copy, roadLightCars: 0 };
    if (off.has("reflections")) copy = { ...copy, reflectionHz: 0 };
    if (off.has("shadows")) copy = { ...copy, shadows: { ...copy.shadows, cascades: 0 } };
    if (off.has("clouds")) copy = { ...copy, clouds: 0 };
    if (off.has("farblocks")) copy = { ...copy, reach: { ...copy.reach, bases: 0 } };
    if (off.has("farnodes")) copy = { ...copy, reach: { ...copy.reach, trees: 0, rocks: 0, bushes: 0 } };
    if (off.has("farcity")) copy = { ...copy, reach: { ...copy.reach, city: 0 } };
    if (off.has("farlook")) copy = { ...copy, farLook: false };
    if (off.has("farhalf")) copy = { ...copy, farHalf: false };
    if (off.has("light")) copy = { ...copy, post: null };
    if (off.has("bloom") && copy.post) copy = { ...copy, post: { ...copy.post, bloom: 0 } };
    if (off.has("mirage") && copy.post) copy = { ...copy, post: { ...copy.post, mirage: false } };
    if (off.has("orblight")) copy = { ...copy, orb: { ...copy.orb, light: false, ground: false } };
    if (off.has("orbshade")) copy = { ...copy, shadows: { ...copy.shadows, orb: false } };
    // Not an effect off: the sun's shadows read with 4 taps, as medium reads them, to measure what 9 cost.
    if (off.has("taps")) copy = { ...copy, shadows: { ...copy.shadows, taps: 4 } };
    // The sun's shadows from the top-down far map alone: the cascades reach half a metre, so nothing is drawn into them.
    if (off.has("cascades")) copy = { ...copy, shadows: { ...copy.shadows, distance: 0.6, lamp: false } };
    if (off.has("splashmesh")) copy = { ...copy, splashMeshes: 0 };
    mine.set(key, copy);
  }
  return copy;
}

/** The effects that live in how the scene builds a frame: what is hidden left out, the opaque draws nearest first, and the near city's meshes. */
export function sceneWithout(scene: { hide: boolean; nearFirst: boolean; nearMesh: boolean; bursts?: boolean; burning?: boolean; splashing?: boolean; souls?: boolean }, off: ReadonlySet<Effect>): void {
  scene.hide = !off.has("hide");
  scene.nearFirst = !off.has("order");
  scene.nearMesh = !off.has("nearmesh");
  if (scene.bursts !== undefined) scene.bursts = !off.has("bursts");
  if (scene.burning !== undefined) scene.burning = !off.has("fires");
  if (scene.splashing !== undefined) scene.splashing = !off.has("splash");
  if (scene.souls !== undefined) scene.souls = !off.has("souls");
}

/** The effects that live in a built frame: the haze, the ball in what mirrors, bodies' contact, what stands overhead, the facades, the edges and the road's wear in its block, the sea's detail, the hand-over's discard, bodies' layers and vehicles' glass in its draws. */
export function packetWithout(p: FramePacket, off: ReadonlySet<Effect>): void {
  if (off.has("haze")) p.frame[FRAME.haze] = 0;
  if (off.has("contact")) p.frame.fill(0, FRAME.contact, FRAME.eyes);
  if (off.has("roofs")) p.frame[ROOF_AT + 3] = 0;
  if (off.has("bounce")) p.frame[ROOF_AT + 3] = Math.min(1, p.frame[ROOF_AT + 3]!);
  if (off.has("facades")) p.frame[FRAME.facade + 1] = 0;
  if (off.has("orbmirror")) p.frame.fill(0, ORB_SEEN, ORB_SEEN + 4);
  if (off.has("firelight")) p.frame.fill(0, FIRES_AT, FIRES_AT + 8 * FIRE_LIGHTS);
  // With no marks or hits the sea's draw takes the program without the wakes' loops; both go on, so the next frame has them.
  if (off.has("wakes")) p.frame[WATER_MARK_COUNT] = p.frame[WATER_HIT_COUNT] = 0;
  p.frame[FRAME.edgesOff] = (off.has("edges") ? 1 : 0) + (off.has("weather") ? 2 : 0);
  p.frame[FRAME.roadOff] = (off.has("road") ? 1 : 0) + (off.has("walks") ? 2 : 0) + (off.has("streets") ? 4 : 0) + (off.has("kerbs") ? 8 : 0);
  const bursts = off.has("bursts"), fires = off.has("fires"), splash = off.has("splash");
  // A blast's particles, and a hit's water, are drawn as nothing: cards of no size, in the draws they are in.
  for (let n = 0; (bursts || splash) && n < p.detailOwn; n++) if ((bursts && p.detailTag[n] === 1) || (splash && p.detailTag[n] === 2)) p.details.fill(0, n * DETAIL_FLOATS + DETAIL.along, n * DETAIL_FLOATS + DETAIL.floor);
  for (let d = 0; d < p.drawCount; d++) {
    // Fire's draws and the draw of the rockets' smoke are of none; a fire that stands is the fires', water thrown up the splashes'.
    // A field's shell has fire's bit and is neither (packet.ts DRAW_FIELD).
    const thrown = (p.drawFlags[d]! & DRAW_SPLASH) === DRAW_SPLASH, shell = (p.drawFlags[d]! & DRAW_FIELD) === DRAW_FIELD;
    const fire = (p.drawFlags[d]! & DRAW_FIRE) !== 0 && !thrown && !shell;
    const standing = fire && p.drawEffect[d * 4] === FIRE_BLAZE;
    if (bursts && ((fire && !standing) || ((p.drawFlags[d]! & DRAW_DETAILS) !== 0 && p.burstCount > 0 && p.drawFirst[d] === p.burstFirst))) p.drawInstances[d] = 0;
    if (fires && standing) p.drawInstances[d] = 0;
    if (splash && thrown) p.drawInstances[d] = 0;
    if (off.has("water")) p.drawFlags[d] = p.drawFlags[d]! & ~DRAW_WATER;
    if (off.has("band") && p.drawHand[d] === HAND_NEAR) p.drawHand[d] = 0;
    if (off.has("layers")) p.drawLayer[d] = 0;
    if (off.has("glass")) withoutGlass(p, d);
  }
}
