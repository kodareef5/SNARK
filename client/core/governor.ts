// The governor keeps the frame steady under the tier the player chose, on a phone that warms or on any machine that
// meets a scene heavier than it can draw, taking first what a player notices least for what it buys on a phone, whose GPU
// is bound by triangles (D423). It reads only what every browser gives: each frame's interval, our code's time, whether
// the frame took uploads, and what the frame asked of the card, counted at the iPhone's measured costs. The app draws the
// tier it returns, and the shell only passes it the numbers.
//
// The rule: frames are taken in windows of two seconds. A window misses when its frames come slower than 60 a second, or
// than the display's own rate once that is known, and our code took under three quarters of them. Two missed windows in
// a row take a step down, which must take a share off the frame's interval. A GPU that is slow and a display that shows
// only whole intervals, or runs at half rate to save power, look alike: frames steady at 33.3 ms. So where a window's
// frames all came at one whole number of the display's intervals, two or more, a step that did not move them is followed
// by the next, until they come faster, which says the GPU was slow, or every step is spent, which says the display paces
// them: then every step is undone, and that interval is the display's until a window comes faster. The display's
// interval is the shortest it has given. Where frames were not paced so, a step that bought nothing is passed for the
// next at once; if that buys nothing either, both are undone and passed over for a while, and the governor rests. A
// step back up is tried only after a long while with no missed window, or sooner where the frame has asked far less of
// the card than after the step for some seconds together; a try that misses is undone at once, and that level waits
// twice as long the next time. Nothing counts in the first seconds after a join, a lost context, a tier the player
// chose, or a long gap.

import type { Camera } from "./render/camera.ts";
import { nearer, type Tier } from "./assets/tiers.ts";

/** The frame the governor holds, in ms: 60 a second. */
export const TARGET_MS = 1000 / 60;
/** A window whose frames are this much slower than the target, on the mean of its middle eight tenths, has missed: one frame in forty a whole interval late, or each a little. */
const MISS = 1.025;
/** Our code's share of a frame from which the frame is ours and not the GPU's (D246). */
const OURS = 0.75;
/** Frames whose middle eight tenths lie within this share of their mean, and their mean within it of a whole number of the display's intervals, came at that number. */
const PACED = 0.05;
/** A window this much faster than the display's rate as found says the display can go faster. */
const FASTER = 0.85;
const WINDOW_MS = 2000;
/** Missed windows in a row before a step down. */
const MISSES = 2;
/** A window with fewer of its frames usable than this says nothing. */
const USABLE = 0.5;
/** A gap this long is a hidden page, a stall or a collection, never the scene's frame: nothing counts for SETTLE_MS after. */
const STALL_MS = 250;
const SETTLE_MS = 3000;
/** After a join, a lost context or a tier the player chose, everything is still arriving. */
export const JOIN_MS = 15000;
/** After a step, the frames that size the canvas again or fetch other levels are left out. */
const STEP_SETTLE_MS = 1000;
/**
 * A step down must take this share off the frame, or leave it within the target. Where frames were not paced, one that
 * does not is passed for the next; after USELESS steps that bought nothing they are undone and passed over for
 * PASSED_MS, and the governor rests REST_MS, doubled each time.
 */
const GAIN = 0.03;
const USELESS = 2;
/**
 * A step is judged by a window that ends within this long of it: three seconds, as a rule. One that comes later was held
 * up by uploads or a stall, and the player is somewhere else by then, so it says nothing of the step, which stands.
 * Without this a step taken at 21 ms in the desert was judged 13 s later over a city at 27 ms, and called useless.
 */
const JUDGE_MS = 8000;
/**
 * Nor does a window whose frames asked this much more of the GPU than those before the step (workMs): the scene grew
 * heavier under the step, so a frame no shorter does not say the step bought nothing. A player who flies into a city is
 * in such a window most of the time.
 */
const HEAVIER = 1.1;
const PASSED_MS = 960000;
const REST_MS = 60000;
const REST_MOST = 960000;
/**
 * The wait with no missed window before a level above is tried, doubled each time a try fails. A phone warms for ten
 * minutes and more (the iPhone's soaks, D349), and a try while it warms only finds it warmer.
 */
const WAIT_MS = 600000;
const WAIT_MOST = 2400000;
/**
 * The same on a desktop, which draws the light target and no phone does: it does not warm for ten minutes, and its scene
 * changes in less. Ten minutes held a desktop a level down for the length of a game while it had frames to spare.
 */
const DESK_WAIT_MS = 120000;
/** A frame that has asked this share or less of what it asked after a step, for LIGHT_WAIT_MS together, is a lighter scene, and the level above is tried. */
const LIGHTER = 0.7;
const LIGHT_WAIT_MS = 10000;
/** A try that held is undone by a step down within this long, which counts as the try failing. */
const PROBATION_MS = 60000;
/**
 * A leaves step is passed by where the triangles crowns near could still give were under this share of a frame's work,
 * and the far city's steps (its levels nearer, the view) where the far city's triangles and its blocks' were.
 */
const CROWNS = 0.1;
const CITY = 0.1;
/**
 * Where a light target is drawn, the governor first gives the frame room with the scene's own share a side (`share`),
 * which costs no program, target or level made again: a twentieth less after a window with more than SHARE_LATE of its
 * frames late, down to SHARE_LEAST, and only then a level. A twentieth back after SHARE_WAIT_MS at the tier with none
 * late, then one each SHARE_STEP_MS. A frame is late two fifths past the frame held (LATE). A rise undone within SHARE_PROBE_MS
 * doubles the wait, up to SHARE_WAIT_MOST. The ladder's own scene steps come on top of it.
 */
const SHARE_STEP = 0.05;
export const SHARE_LEAST = 0.8;
const SHARE_STEP_MS = 4000;
const SHARE_LATE = 0.05;
/**
 * Not 1.25: at 60 a second that is 20.83 ms, exactly five intervals of a 240 Hz display and three of a 144 Hz one, so a
 * frame one display interval late fell on either side of the line by rounding, and a frame that slipped once in twenty
 * read as a stutter. 1.4 (23.3 ms) lies between whole intervals of every common display and still takes a frame a whole
 * 60 Hz interval late.
 */
const LATE = 1.4;
/** A window with no more than this share of its frames late is calm, for the share's step back up: one frame in a hundred and twenty is not a stutter. */
const CALM = 0.01;
const TURN_MS = 1500;
const SHARE_WAIT_MS = 10000;
const SHARE_WAIT_MOST = 160000;
const SHARE_PROBE_MS = 8000;

/**
 * What the iPhone's GPU spends at full clock, in ms (D349, D423): a drawn triangle, as the elder oaks took 6.5 ms a
 * million past what it held; a triangle into a 1,024 and a 2,048 shadow map; and a draw, drawn or cast, as 2,000 of its
 * ladder's own triangles, which took 2.9 ms a million, since 1,024 draws more broke the ladder where 2 M of them did.
 */
export const PHONE_MS = { triangle: 6.5e-6, cast1024: 1.8e-6, cast2048: 3.8e-6, draw: 5.8e-3 } as const;

/** What a frame asks of the card, in ms of the iPhone's GPU at full clock: its triangles, its draws and what it casts into maps `size` texels a side. */
export function workMs(triangles: number, draws: number, cast: number, castDraws: number, size: number): number {
  return PHONE_MS.triangle * triangles + PHONE_MS.draw * (draws + castDraws) + (size > 1024 ? PHONE_MS.cast2048 : PHONE_MS.cast1024) * cast;
}

/** What a step changes. Steps add up: a level is every step before it. */
interface Knobs {
  levels?: number;
  leaves?: number;
  everyOther?: boolean;
  scale?: number;
  ratio?: number;
  farReach?: number;
  city?: number;
  view?: number;
  fewerCascades?: number;
  details?: number;
  bodies?: number;
  own?: boolean;
  /** Screens on props: their clips' frames a second, no clip decoded, the most drawn. */
  screenFps?: number;
  stills?: boolean;
  screenCount?: number;
  /** Prints on garments drawn as their swatches. */
  swatches?: boolean;
  /** The view from the sky: no shadow at its closest rungs, and the least ground its picture may hold. */
  eyeShadow?: false;
  eyeLeast?: number;
}

/**
 * What a screen step can take, as a bit each (Governor.frame `screens`): clips' frames uploaded, clips decoded, more than
 * the nearest 8 screens drawn, and any screen drawn. A step whose bit no frame of a window showed is passed by.
 */
export const SCREENS_UPLOADING = 1, SCREENS_DECODING = 2, SCREENS_MANY = 4, SCREENS_DRAWN = 8;
/** The same for the prints on garments (render/prints.ts): any print drawn. */
export const PRINTS_DRAWN = 16;
/** The same for the view from the sky (sky-view.ts): the scene drawn from its eye. */
export const EYE_DRAWN = 32;
/** Effects or water that the last detail step can reduce. */
export const DETAILS_DRAWN = 64;
/** The least ground in the sky view's picture once its closest rung is raised, metres: two blocks, where it casts no shadow. */
export const EYE_RAISED = 160;
/** The screens a step keeps. */
export const SCREENS_NEAREST = 8;

/**
 * The steps. Screens on props go first, whatever they buy: their clips' frames fewer, their clips stilled, the nearest
 * eight, none; then prints on clothes as their swatches; then the sky view's shadow and its closest rung; each is passed by
 * where no frame drew what it takes. Then what a player notices least for what it buys on a phone first (tools/bench/governor.ts counts each in the
 * soaks' scenes and the woods, and with a built map in its downtown). Levels give first: the tier's error loosened,
 * where at the phone's view most triangles of bodies, vehicles, pieces and rocks are under a pixel; half again takes 10
 * to 17% of a frame's triangles, twice 19 to 27%. Downtown, where the far city is most of a frame and levels find little
 * to take, its levels drawn 70% as far take 7 to 27% of it, the lattice changing a pixel in a hundred where it comes
 * nearer and the mass taking the lattice's place nearer; it is passed by where the far city draws little (CITY). The view
 * to 4 km follows, a step only on high and ultra off a touch-first device: from the air over downtown Miami it takes the
 * city's blocks past 4 km and the ground and sea under them, the city ending in the haze nearer; from the street it takes
 * next to nothing, and like the far city's step it is passed by where the far city and its blocks draw little. Crowns
 * follow levels too, but where the frame's budget binds they take back what the rest gives, and there the leaves steps
 * give, each passed by where crowns near could give little (CROWNS). The farther cascade every other frame takes a sixth
 * to a quarter of what is cast. Then far trees, levels looser again, a cascade fewer and bodies' own levels, and only
 * then pixels, which a phone bound by triangles buys least with: the screen's own. Then what a fight shows, last. No step
 * takes the sun's shadows, which would change the light of the whole picture where a step may cost only detail; and
 * shadows less far is no step: a nearer cascade's finer texels ask finer casters, and it cast more. Before
 * all of these a desktop gives back what it was given beyond a phone: first the pixels a tier draws past the screen's
 * own, which none does now, then the scene's pixels in three steps, which the finish takes up to the canvas
 * (render/post.ts): at a laptop's canvas a desktop's frame is bound by its pixels, not its triangles
 * (planning/workstreams/pixels.md). Where the light target is drawn the pixel steps near the end are of the scene too.
 * No step takes the light target away: without it a frame on an M5 is 1 to 2 ms dearer and draws the canvas's own
 * pixels, and its first frames drew programs no warm draw had met (frame-review-1). A touch-first device draws no light
 * target, so none of these is a step of a phone's.
 */
export const STEPS: readonly { readonly name: string; readonly knobs: Knobs; readonly screens?: number }[] = [
  // Screens on props are given up before anything else, whatever they buy: a picture on a billboard matters least.
  { name: "screens: clips at 10 frames a second", knobs: { screenFps: 10 }, screens: SCREENS_UPLOADING },
  { name: "screens: stills only", knobs: { stills: true }, screens: SCREENS_DECODING },
  { name: "screens: the nearest 8", knobs: { screenCount: SCREENS_NEAREST }, screens: SCREENS_MANY },
  { name: "screens: off", knobs: { screenCount: 0 }, screens: SCREENS_DRAWN },
  // Then prints on clothes, which as swatches read no picture and upload none.
  { name: "prints: swatches", knobs: { swatches: true }, screens: PRINTS_DRAWN },
  // Then the view from the sky's own: its one shadow, and its closest rung, which draws the most of the near store.
  { name: "the sky view: no shadow", knobs: { eyeShadow: false }, screens: EYE_DRAWN },
  { name: "the sky view: its closest rung raised", knobs: { eyeLeast: EYE_RAISED }, screens: EYE_DRAWN },
  { name: "no more pixels than the screen's own", knobs: { own: true } },
  { name: "the scene at 90% a side", knobs: { scale: 0.9 } },
  { name: "the scene at 80% a side", knobs: { scale: 0.8 } },
  { name: "the scene at 70% a side", knobs: { scale: 0.7 } },
  { name: "levels: half again the error", knobs: { levels: 1.5 } },
  { name: "the far city's levels to 70% as far", knobs: { city: 0.7 } },
  { name: "the view to 4 km", knobs: { view: 4000 } },
  { name: "leaves: the frame's triangles to 75%", knobs: { leaves: 0.75 } },
  { name: "the farther cascade every other frame", knobs: { everyOther: true } },
  { name: "levels: twice the error", knobs: { levels: 2 } },
  { name: "far trees, rocks and bushes to 70% as far", knobs: { farReach: 0.7 } },
  { name: "leaves: the frame's triangles to 50%", knobs: { leaves: 0.5 } },
  { name: "levels: three times the error", knobs: { levels: 3 } },
  { name: "one cascade fewer", knobs: { fewerCascades: 1 } },
  { name: "bodies a level coarser", knobs: { bodies: 2 } },
  { name: "85% of the pixels a side", knobs: { ratio: 0.85 } },
  { name: "70% of the pixels a side", knobs: { ratio: 0.7 } },
  { name: "small details: half the pool, of each burst and of the fill", knobs: { details: 0.5 } },
];

/**
 * `base` with `knobs`, for a screen of `dpr` device pixels a CSS pixel. Where the light target is drawn, the pixels a
 * side are the scene's, which the finish takes up to the canvas; elsewhere the canvas's, which the browser stretches.
 */
function governed(base: Tier, knobs: Knobs, dpr: number): Tier {
  const s = base.shadows;
  const ratio = base.pixelRatio > 0 ? Math.min(dpr, base.pixelRatio) : dpr;
  const far = knobs.farReach ?? 1, cascades = Math.max(1, s.cascades - (knobs.fewerCascades ?? 0));
  const post = !base.post ? null : knobs.scale || knobs.ratio ? { ...base.post, scale: (knobs.scale ?? 1) * (knobs.ratio ?? 1) } : base.post;
  return {
    ...base,
    threshold: base.threshold * (knobs.levels ?? 1),
    pixelRatio: knobs.ratio && ratio > 1 && !post ? Math.max(1, Math.round(ratio * knobs.ratio * 100) / 100) : base.pixelRatio,
    fewest: knobs.own && base.fewest > ratio ? 0 : base.fewest,
    viewDistance: knobs.view ? Math.min(base.viewDistance, knobs.view) : base.viewDistance,
    reach: { ...base.reach, trees: base.reach.trees * far, rocks: base.reach.rocks * far, bushes: base.reach.bushes * far },
    city: knobs.city ? { levels: nearer(base.city.levels, knobs.city) } : base.city,
    shadows: s.cascades === 0 || !base.lit ? s : { ...s, everyOther: s.everyOther || (knobs.everyOther === true && s.cascades > 1), cascades, ...(cascades < s.cascades ? { base: s.cascades } : {}) },
    budget: { ...base.budget, triangles: base.budget.triangles * (knobs.leaves ?? 1) },
    details: knobs.details ? { ...base.details, pool: Math.round(base.details.pool * knobs.details), share: base.details.share * knobs.details, fill: base.details.fill * knobs.details } : base.details,
    waterMarks: Math.min(base.waterMarks, knobs.details ? 0 : knobs.bodies ? 3 : knobs.levels ? 6 : base.waterMarks),
    waterHits: knobs.details ? 0 : base.waterHits,
    // Two at most, not none, so the step compiles no program anew.
    splashMeshes: knobs.details ? Math.min(2, base.splashMeshes) : base.splashMeshes,
    reflectionHz: Math.min(base.reflectionHz, knobs.details ? 0 : knobs.bodies ? 1 : knobs.levels ? 2 : base.reflectionHz),
    bodyError: base.bodyError * (knobs.bodies ?? 1),
    post,
    // Stills only decodes no clip for the ball either: it shows its poster.
    orb: knobs.stills ? { ...base.orb, video: false } : base.orb,
    screens: knobs.screenFps || knobs.stills || knobs.screenCount !== undefined ? { ...base.screens, fps: Math.min(base.screens.fps, knobs.screenFps ?? Infinity), video: knobs.stills ? 0 : base.screens.video, count: Math.min(base.screens.count, knobs.screenCount ?? Infinity) } : base.screens,
    prints: knobs.swatches && base.prints.layers > 0 ? { ...base.prints, swatches: true } : base.prints,
    ...(knobs.eyeShadow === false && base.shadows.cascades > 0 && base.lit ? { eyeShadow: false as const } : {}),
    ...(knobs.eyeLeast ? { eyeLeast: knobs.eyeLeast } : {}),
  };
}

const same = (a: Tier, b: Tier): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * A tier's levels: the tier, then each step that changes something on it, with its name and whether it is a leaves
 * step or the far city's (its levels nearer, or the view). One list a tier and screen.
 */
type Level = { name: string; tier: Tier; leaves: boolean; city: boolean; details: boolean; screens: number };
const ladders = new Map<Tier, Map<number, Level[]>>();
export function ladder(base: Tier, dpr: number): readonly Level[] {
  const mine = ladders.get(base) ?? ladders.set(base, new Map()).get(base)!;
  let out = mine.get(dpr);
  if (out) return out;
  out = [{ name: "the tier", tier: base, leaves: false, city: false, details: false, screens: 0 }];
  let knobs: Knobs = {};
  for (const step of STEPS) {
    knobs = { ...knobs, ...step.knobs };
    const tier = governed(base, knobs, dpr);
    if (!same(tier, out.at(-1)!.tier)) out.push({ name: step.name, tier, leaves: step.knobs.leaves !== undefined, city: step.knobs.city !== undefined || step.knobs.view !== undefined, details: step.knobs.details !== undefined, screens: step.screens ?? 0 });
  }
  mine.set(dpr, out);
  return out;
}

/** The mean of the middle eight tenths of `sorted`, which a single hitch does not move and a mix of 16.7 and 33.3 ms frames does. */
export function middleMean(sorted: readonly number[]): number {
  if (sorted.length === 0) return 0;
  const cut = Math.floor(sorted.length / 10);
  let sum = 0;
  for (let i = cut; i < sorted.length - cut; i++) sum += sorted[i]!;
  return sum / (sorted.length - 2 * cut);
}

/** What the governor did, for the device report and the frame numbers. */
export interface GovernorStep {
  /** ms on the clock it was told. */
  at: number;
  level: number;
  name: string;
  why: string;
}

export class Governor {
  /** The level drawn: 0 for the tier, n for its first n steps. */
  level = 0;
  /** Set to hold a level and never move it, as the bench and the pages that pin pictures do. Null to govern. */
  held: number | null = null;
  /** Everything it did, the last 64, and how many moves it has made in all. */
  readonly steps: GovernorStep[] = [];
  moved = 0;
  /** The interval the display was found to give frames at however light the frame, ms; 0 while none is known. */
  paced = 0;
  /** The frame it holds, ms: the pacer's interval (pacer.ts), never shorter than TARGET_MS. */
  target = TARGET_MS;
  /** Whether it may give room by the scene's share (SHARE_STEP) where a light target is drawn; the app turns it on. */
  shares = false;
  /** The sustained share of the scene per side, before the adjustment for a fast turn. */
  share = 1;
  private shareOn = false;
  private turnUntil = 0;
  private turnAt = -Infinity;
  private yaw = 0;
  private pitch = 0;
  private shareAt = 0;
  private shareWait = SHARE_WAIT_MS;
  private shareRose = -Infinity;
  private late = 0;
  /** The shortest interval a window of steady frames has come at, ms: the display's own, until it shows a shorter. */
  display = TARGET_MS;

  private base: Tier | null = null;
  /** Whether the tier draws the light target, which only a desktop's does. */
  private desk = false;
  private dpr = 1;
  private top = 0;
  private quietUntil = 0;
  private windowAt = -1;
  private readonly intervals: number[] = [];
  private readonly ours: number[] = [];
  private work = 0;
  /**
   * The most crowns near could still give in a frame of the window and the most the far city drew, in the units of
   * `work`, and the last window's shares of its work.
   */
  private crowns = 0;
  private crownShare = 0;
  private city = 0;
  private cityShare = 0;
  /** What the screens drew in the window, as SCREENS_ bits, and in the last window. */
  private screens = 0;
  private screensSeen = 0;
  private counted = 0;
  private misses = 0;
  private steadySince = 0;
  private restUntil = 0;
  private rest = REST_MS;
  /**
   * A step down awaiting its window, with the frame before it, the level it left, how many steps bought nothing,
   * whether the frames before it came at whole intervals, when it was taken and what the frames before it asked of the GPU; a try up, with the level it left and its windows that held; a try that
   * held, while a step down undoes it.
   */
  private down: { before: number; from: number; tried: number; paced: boolean; at: number; work: number } | null = null;
  private trying: { from: number; windows: number } | null = null;
  private probation: { level: number; until: number } | null = null;
  /** For each level: how many tries of the level above it failed, the frame's work when it was stepped down to, and the share of the frame the step left. */
  private fails: number[] = [];
  private workAt: number[] = [];
  /** Until when each level is passed over, having bought nothing; and since when the frame has been lighter, or -1. */
  private passed: number[] = [];
  private lightSince = -1;

  /** The tier to draw this frame: `base` as the player chose it, governed if `on`. A new base starts again from it. */
  tier(base: Tier, on: boolean, dpr: number, now: number): Tier {
    const levels = ladder(base, dpr);
    if (base !== this.base || dpr !== this.dpr) {
      if (this.level > 0) this.move(now, 0, "a tier chosen");
      [this.base, this.dpr, this.top] = [base, dpr, levels.length - 1];
      this.desk = base.post !== null;
      this.reset(now);
    }
    if (this.held !== null) return levels[Math.min(this.held, this.top)]!.tier;
    this.shareOn = on && this.shares && base.post !== null;
    if (!this.shareOn) this.share = 1;
    if (!on && this.level > 0) this.move(now, 0, "turned off");
    return levels[on ? this.level : 0]!.tier;
  }

  /** A fast pan can spend fewer pixels while frames run late. The camera and the mesh levels stay untouched. */
  turnShare(now: number, cam: Pick<Camera, "yaw" | "pitch" | "zoom" | "windowed" | "fovY">, auto: boolean): number {
    if (!auto || !this.shareOn || this.held !== null || cam.zoom > 1 || cam.windowed) {
      this.turnAt = -Infinity;
      return this.share;
    }
    const dt = now - this.turnAt, yaw = cam.yaw - this.yaw, pitch = cam.pitch - this.pitch;
    this.yaw = cam.yaw;
    this.pitch = cam.pitch;
    this.turnAt = now;
    if (now >= this.turnUntil || dt <= 0 || dt > 80 || (yaw === 0 && pitch === 0)) return this.share;
    const step = Math.hypot(2 * Math.sin(yaw / 2) * Math.cos(cam.pitch), pitch);
    if (step > 0.45) return this.share;
    // Ramp from full to 75% per side between 1.5 and 2 screen heights per second.
    const speed = 1000 * step / (cam.fovY * dt);
    return Math.min(this.share, Math.max(0.75, 1.75 - 0.5 * speed));
  }

  /** The name of the step the level last took, or "" at the tier. */
  get name(): string {
    return this.base && this.level > 0 ? ladder(this.base, this.dpr)[this.level]!.name : "";
  }

  /** Nothing counts for `ms` from `now`: a lost context and the uploads that follow it. */
  pause(now: number, ms = JOIN_MS): void {
    this.turnUntil = 0;
    this.quietUntil = Math.max(this.quietUntil, now + ms);
    this.clear();
  }

  /**
   * A frame drawn at `now`, `interval` ms after the one before, our code's `ours` ms of it, `busy` if it took asset
   * uploads, `work` what it asked of the card (workMs), `crowns` the part of that crowns near took that they could still
   * give (render/budget.ts), `city` the part the far city's triangles and its blocks' took, and `screens` what the
   * screens on props drew, as SCREENS_ bits.
   */
  frame(now: number, interval: number, ours: number, busy: boolean, work: number, crowns = 0, city = 0, screens = 0): void {
    if (this.held !== null || this.base === null) return;
    if (interval > STALL_MS) return this.pause(now, SETTLE_MS);
    if (now < this.quietUntil) return;
    if (this.windowAt < 0) this.windowAt = now;
    this.counted++;
    if (!busy && interval > 0) {
      if (interval > this.target * LATE) {
        this.late++;
        if (this.shareOn) this.turnUntil = now + TURN_MS;
      }
      this.intervals.push(interval);
      this.ours.push(ours);
      this.work = Math.max(this.work, work);
      this.crowns = Math.max(this.crowns, crowns);
      this.city = Math.max(this.city, city);
    }
    this.screens |= screens;
    if (now - this.windowAt >= WINDOW_MS) this.window(now);
  }

  private window(now: number): void {
    const usable = this.intervals.length >= this.counted * USABLE && this.intervals.length > 0;
    const sorted = this.intervals.sort((a, b) => a - b);
    const frame = middleMean(sorted);
    const n = sorted.length;
    const steady = n > 0 && sorted[Math.floor(n * 0.9)]! - sorted[Math.floor(n * 0.1)]! < frame * PACED;
    const ours = middleMean(this.ours.sort((a, b) => a - b));
    const work = this.work, late = n > 0 ? this.late / n : 0;
    if (this.work > 0) [this.crownShare, this.cityShare] = [this.crowns / this.work, this.city / this.work];
    this.screensSeen = this.screens;
    this.clear();
    if (!usable) return;
    if (steady) this.display = Math.min(this.display, frame);
    const whole = Math.round(frame / this.display);
    const paced = steady && whole >= 2 && Math.abs(frame / this.display - whole) < PACED;
    if (this.paced > 0 && frame < this.paced * FASTER) this.paced = 0;
    const slow = frame > Math.max(this.target, this.paced) * MISS;
    // Where the share gives room, late frames are a miss though the mean is not: a frame in ten at 25 ms on a 16.7 ms
    // pace is the stutter the share and the steps are for.
    const miss = (slow || (this.shareOn && late > SHARE_LATE)) && ours < OURS * frame;
    if (this.shareOn && !this.down && !this.trying && this.byShare(now, miss, late <= CALM)) return;

    if (this.down) {
      const { before, from, tried, paced: was, at, work: asked } = this.down;
      this.down = null;
      if (now - at <= JUDGE_MS && work <= asked * HEAVIER && slow && frame > before * (1 - GAIN)) {
        // A step this card does not need may stand before one it does; and frames at whole intervals move only once
        // the GPU fits in fewer of them, so from those every level is tried.
        // A screen step that bought nothing does not count as one: screens go first whatever they buy.
        const to = this.below(now);
        if (to >= 0 && (was || tried < USELESS)) {
          // The next step is judged against the frame as it is now where that is the slower: the scene may have grown
          // heavier under this one, and what the next buys is what it takes off that.
          this.down = { before: Math.max(before, frame), from, tried: tried + (this.screenStep(to) ? 0 : 1), paced: was, at: now, work };
          return this.move(now, to, was ? `frames stayed at ${Math.round(frame)} ms` : `the step before left the frame at ${Math.round(frame)} ms, from ${Math.round(before)}`);
        }
        if (was) {
          this.paced = before;
          return this.move(now, from, `frames stayed at ${Math.round(frame)} ms at every level: the display's rate`);
        }
        for (let l = from + 1; l <= this.level; l++) this.passed[l] = now + PASSED_MS;
        // While a step below has not been tried, the next misses take it at once: on a GPU that pixels bind, eight steps
        // that draw fewer triangles stand between the scene's pixels and the canvas's, and a rest after each pair kept the
        // frame slow for a quarter of an hour. The rest comes when every step has been passed over.
        const left = this.below(now, from) >= 0;
        this.move(now, from, `the steps left the frame at ${Math.round(frame)} ms, from ${Math.round(before)}: ${left ? "they are passed over" : "the GPU is not what is slow"}`);
        if (left) return;
        this.restUntil = now + this.rest;
        this.rest = Math.min(this.rest * 2, REST_MOST);
        return;
      }
      // The levels passed on the way bought nothing by themselves, and a lighter scene goes back up through them as through this one.
      for (let l = from + 1; l <= this.level; l++) this.workAt[l] = work;
    }
    if (this.trying) {
      const { from } = this.trying;
      if (miss) {
        this.fails[from] = (this.fails[from] ?? 0) + 1;
        this.trying = null;
        return this.move(now, from, `the try missed at ${Math.round(frame)} ms`);
      }
      if (++this.trying.windows >= MISSES) {
        this.trying = null;
        this.probation = { level: from, until: now + PROBATION_MS };
      }
      return;
    }

    if (miss) {
      this.steadySince = now;
      this.lightSince = -1;
      const to = this.below(now);
      if (++this.misses < MISSES || to < 0 || now < this.restUntil) return;
      if (this.probation && this.probation.level === to && now < this.probation.until) this.fails[to] = (this.fails[to] ?? 0) + 1;
      this.probation = null;
      this.down = { before: frame, from: this.level, tried: this.screenStep(to) ? 0 : 1, paced, at: now, work };
      return this.move(now, to, `${Math.round(frame)} ms a frame${paced ? `, ${whole} display intervals` : ""}`);
    }
    this.misses = 0;
    if (slow || this.level === 0) return;
    const waited = now - this.steadySince;
    const backoff = 2 ** (this.fails[this.level] ?? 0);
    const wait = Math.min((this.desk ? DESK_WAIT_MS : WAIT_MS) * backoff, WAIT_MOST);
    if (work > (this.workAt[this.level] ?? 0) * LIGHTER) this.lightSince = -1;
    else if (this.lightSince < 0) this.lightSince = now;
    const lighter = this.lightSince >= 0 && now - this.lightSince >= LIGHT_WAIT_MS * backoff;
    if (waited >= wait || lighter) {
      this.trying = { from: this.level, windows: 0 };
      this.move(now, this.above(), lighter && waited < wait ? "a lighter scene" : `${Math.round(waited / 1000)} s with no missed frame`);
    }
  }

  /**
   * Gives the frame room by the scene's share before any level: a twentieth less where the window was `pressed`, while
   * the share is above SHARE_LEAST; a twentieth more where it was `calm` at the tier, once the wait is out. Whether it
   * moved the share, or held it for a level step to wait on.
   */
  private byShare(now: number, pressed: boolean, calm: boolean): boolean {
    if (pressed) {
      if (this.share <= SHARE_LEAST + 1e-6) return false;
      if (now - this.shareRose <= SHARE_PROBE_MS) this.shareWait = Math.min(this.shareWait * 2, SHARE_WAIT_MOST);
      this.share = Math.max(SHARE_LEAST, Math.round((this.share - SHARE_STEP) * 20) / 20);
      this.shareAt = now + this.shareWait;
      this.misses = 0;
      return true;
    }
    if (!calm || this.level !== 0 || this.share >= 1 || now < this.shareAt) return false;
    this.share = Math.min(1, Math.round((this.share + SHARE_STEP) * 20) / 20);
    this.shareRose = now;
    this.shareAt = now + SHARE_STEP_MS;
    return true;
  }

  /** The level a try up goes to: the one above, past any screen step where the screens would draw nothing it takes. */
  private above(): number {
    const levels = ladder(this.base!, this.dpr);
    let to = this.level - 1;
    while (to > 0 && levels[to]!.screens !== 0 && (this.screensSeen & levels[to]!.screens) === 0) to--;
    return to;
  }

  /**
   * The next level down from `from`, the level held if not given, that is not passed over, nor a leaves step where crowns near could give little, nor the far
   * city's where it drew little, nor a screen step where the screens drew nothing it takes, or -1.
   */
  private below(now: number, from = this.level): number {
    const levels = ladder(this.base!, this.dpr);
    for (let to = from + 1; to <= this.top; to++) {
      const l = levels[to]!;
      if (l.details && (this.screensSeen & DETAILS_DRAWN) === 0) continue;
      if ((this.passed[to] ?? 0) <= now && (!l.leaves || this.crownShare >= CROWNS) && (!l.city || this.cityShare >= CITY) && (l.screens === 0 || (this.screensSeen & l.screens) !== 0)) return to;
    }
    return -1;
  }

  private screenStep(level: number): boolean {
    return ladder(this.base!, this.dpr)[level]!.screens !== 0;
  }

  private move(now: number, level: number, why: string): void {
    const was = this.level;
    this.level = level;
    this.moved++;
    if (this.steps.push({ at: Math.round(now), level, name: level > was ? ladder(this.base!, this.dpr)[level]!.name : `back from ${ladder(this.base!, this.dpr)[was]!.name}`, why }) > 64) this.steps.shift();
    this.quietUntil = Math.max(this.quietUntil, now + STEP_SETTLE_MS);
    this.steadySince = now;
    this.misses = 0;
    this.clear();
  }

  private reset(now: number): void {
    [this.fails, this.workAt, this.passed, this.lightSince] = [[], [], [], -1];
    [this.down, this.trying, this.probation] = [null, null, null];
    [this.rest, this.restUntil, this.misses] = [REST_MS, 0, 0];
    [this.share, this.shareAt, this.shareWait, this.shareRose] = [1, 0, SHARE_WAIT_MS, -Infinity];
    this.pause(now, JOIN_MS);
    this.steadySince = now;
  }

  private clear(): void {
    this.windowAt = -1;
    this.intervals.length = this.ours.length = 0;
    this.counted = 0;
    this.work = this.crowns = this.city = this.screens = this.late = 0;
  }
}
