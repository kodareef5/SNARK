// Which parts of its map a page wants, from where it looks: the body and where it heads, the camera, a sight's focus, the
// map screen while it is open and the view from the sky. Each kind is wanted within its reach of a centre: overviews and tops within the view,
// statics and their buildings within the statics reach (the far city's, nearer on a phone), and ground within the larger
// of that and the fine window's reach, as far as its budget, but always within the fine window's. A part held is kept
// until it is a sector past its reach from every centre, so a body on a border does not ask for a part and let it go by
// turns (client/core/mapload.ts). What a focus or the map screen wanted stays wanted WANT_HOLD ms after it goes or moves
// on, so a scope lowered and raised again, or a map panned away and back, finds its parts held.

import { CHUNK_SIZE, SECTOR_CHUNKS } from "../../shared/coords.ts";
import { xOfU, zOfV, type MapExtent } from "../../shared/world/coords.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { OVERVIEW_CHUNKS, squareOf, type MapHead, type MapPart } from "../../shared/world/mapfile.ts";
import type { App } from "./app.ts";
import { forTouch, tierOf, type Tier } from "./assets/tiers.ts";
import { satEye } from "./render/sat-eye.ts";
import { WINDOW, WINDOW_MOVE } from "./render/terrain.ts";
import { SKY_STATICS, skyOf } from "./sky-view.ts";

/**
 * Metres round the body whose sectors' road parts are held: as far as the terrain window, which alone draws them, reaches
 * from where it is filled round the body. Its ground is wanted as far.
 */
export const ROAD_REACH = ((WINDOW - 1) * TERRAIN_CELL) / 2 + WINDOW_MOVE;
/** Metres round the body whose statics a touch-first device holds: its detailed levels end at 1,400 m. */
export const PHONE_STATICS = 1536;
/** Metres past a reach that a part held is kept: one sector. */
export const KEEP_PAST = SECTOR_CHUNKS * CHUNK_SIZE;
/** Metres round a sight's focus whose statics are wanted, for the chunks the server sends along its cone. */
export const FOCUS_STATICS = SECTOR_CHUNKS * CHUNK_SIZE;

/**
 * Milliseconds a part a sight's focus or the map screen wanted stays wanted once that has gone or moved on. A scope is
 * lowered to reload, run or look about and raised again within a few seconds, and a map is closed and opened, or panned
 * away and back, as soon: each time cost its ground, overviews and statics again, and the ground pages its budget had
 * pushed out. Held 5 s, that costs nothing; a focus's parts are at most nine pages of ground and its statics.
 */
export const WANT_HOLD = 5000;

/** Metres from a centre each kind of part is wanted within. */
export interface Reach {
  readonly overview: number;
  readonly ground: number;
  readonly statics: number;
  readonly tops: number;
}

/** A place the page wants its map round, and how far. */
export interface Centre {
  readonly x: number;
  readonly z: number;
  readonly reach: Reach;
  /** A sight's focus or the map screen: it goes and comes back, and what it wanted is held meanwhile (WANT_HOLD). */
  readonly passing?: boolean;
}

/** What the page looks from besides the body: the tier's reaches, the camera, a sight's focus, the map screen open. */
export interface WantFrom {
  /** Metres to the end of the view, and round the body whose statics are held. */
  readonly view: number;
  readonly statics: number;
  /** Bytes of statics held at most: past it those kept beyond their reach go, farthest first. */
  readonly budget?: number;
  /** Bytes of ground pages held at most, as `budget` is for statics; those round the body, the camera and a focus are kept past it. */
  readonly ground?: number;
  readonly camera?: { readonly x: number; readonly z: number } | null;
  readonly focus?: { readonly x: number; readonly z: number } | null;
  /** The map screen's middle and half its window's diagonal, in metres. */
  readonly screen?: { readonly x: number; readonly z: number; readonly half: number } | null;
  /** The view from the sky's middle, half its picture's diagonal in metres, and whether it is close enough for statics (skyWant). */
  readonly eye?: { readonly x: number; readonly z: number; readonly half: number; readonly statics: boolean } | null;
}

/** The reaches round the body, or round the camera, for a view of `view` m and statics held to `statics` m. */
export const bodyReach = (view: number, statics: number): Reach => ({ overview: view, ground: Math.max(ROAD_REACH, statics), statics, tops: view });

/** Metres round the body whose statics `tier` holds: its far city's reach, and on a touch-first device no more than PHONE_STATICS. */
export const staticsReach = (tier: Tier, touchFirst: boolean): number => (touchFirst ? Math.min(PHONE_STATICS, tier.reach.city) : tier.reach.city);

/** Bytes of statics a tier holds at most, and a touch-first device on any tier. */
export const STATICS_BUDGET: Readonly<Record<Tier["name"] | "touch", number>> = { lowpoly: 30e6, medium: 30e6, high: 40e6, ultra: 40e6, touch: 14e6 };

/** Bytes of ground pages a tier holds at most, and a touch-first device on any tier. */
export const GROUND_BUDGET: Readonly<Record<Tier["name"] | "touch", number>> = { lowpoly: 14e6, medium: 14e6, high: 17e6, ultra: 22e6, touch: 10e6 };

/** What a tier wants with nothing else to look from. */
export function tierWant(tier: Tier, touchFirst = false): WantFrom {
  const name = touchFirst ? "touch" : tier.name;
  return { view: tier.viewDistance, statics: staticsReach(tier, touchFirst), budget: STATICS_BUDGET[name], ground: GROUND_BUDGET[name] };
}

/** The centres the page wants its map round: the body and where it will be, then whatever else `from` names. */
export function centresOf(body: { readonly x: number; readonly z: number }, ahead: { readonly x: number; readonly z: number }, from: WantFrom): Centre[] {
  const near = bodyReach(from.view, from.statics);
  const out: Centre[] = [{ x: body.x, z: body.z, reach: near }];
  if (ahead.x !== body.x || ahead.z !== body.z) out.push({ x: ahead.x, z: ahead.z, reach: near });
  if (from.camera) out.push({ x: from.camera.x, z: from.camera.z, reach: near });
  // The fine window is drawn round a focus (render/scene.ts), and the server sends rows along the sight's cone. Its ground
  // waits for the overviews it lies in, which are within as far.
  if (from.focus) out.push({ x: from.focus.x, z: from.focus.z, reach: { overview: ROAD_REACH, ground: ROAD_REACH, statics: FOCUS_STATICS, tops: 0 }, passing: true });
  if (from.screen) out.push({ x: from.screen.x, z: from.screen.z, reach: { overview: from.screen.half, ground: 0, statics: 0, tops: 0 }, passing: true });
  // The view from the sky wants its picture and a chunk round it: overviews and tops at every height, ground and statics
  // only once it is close enough to draw them.
  if (from.eye) {
    const r = from.eye.half + CHUNK_SIZE, near = from.eye.statics ? r : 0;
    out.push({ x: from.eye.x, z: from.eye.z, reach: { overview: r, ground: near, statics: near, tops: r }, passing: true });
  }
  return out;
}

/** A part's square in metres, for each part the wanted set is made of: overviews, ground, statics, buildings and tops. */
export class PartBoxes {
  readonly parts: readonly MapPart[];
  /** x0, z0, x1, z1 of each part's square, in the order of `parts`. */
  private readonly box: Float64Array;

  constructor(head: MapHead) {
    this.parts = head.parts.filter((p) => p.kind === "overview" || p.kind === "ground" || p.kind === "statics" || p.kind === "buildings" || p.kind === "tops");
    this.box = new Float64Array(this.parts.length * 4);
    this.parts.forEach((p, k) => {
      const sq = squareOf(head.dims, p.kind === "overview" || p.kind === "tops" ? OVERVIEW_CHUNKS : SECTOR_CHUNKS, p.col, p.row)!;
      this.box.set([sq.cx0 * CHUNK_SIZE, sq.cz0 * CHUNK_SIZE, sq.cx1 * CHUNK_SIZE, sq.cz1 * CHUNK_SIZE], k * 4);
    });
  }

  /** Metres from (x, z) to the square of the `k`-th part. */
  off(k: number, x: number, z: number): number {
    const b = this.box;
    return Math.hypot(Math.max(b[k * 4]! - x, x - b[k * 4 + 2]!, 0), Math.max(b[k * 4 + 1]! - z, z - b[k * 4 + 3]!, 0));
  }
}

/** How far a kind of part is wanted. */
const reachOf = (p: MapPart, r: Reach): number => (p.kind === "overview" ? r.overview : p.kind === "ground" ? r.ground : p.kind === "tops" ? r.tops : r.statics);

/**
 * What the passing centres last wanted or kept of each part, in the order of a PartBoxes' parts: until when it is held,
 * and its metres from the centre that wanted it, Infinity for one only kept.
 */
export class Lingering {
  readonly until: Float64Array;
  readonly least: Float64Array;

  constructor(boxes: PartBoxes) {
    this.until = new Float64Array(boxes.parts.length).fill(-Infinity);
    this.least = new Float64Array(boxes.parts.length).fill(Infinity);
  }
}

/** The parts wanted, by the fewest metres from a centre that wants them, and those held that are kept. */
export class Wanted {
  readonly parts = new Map<MapPart, number>();
  readonly kept = new Set<MapPart>();
  /** Of `parts`, those only a passing centre that has gone or moved on wants, by their metres from it. */
  readonly held = new Map<MapPart, number>();

  /**
   * Made again for `centres`, and `also` wanted wherever they are. With `linger`, at `now` ms: what a passing centre
   * wanted or kept within the last WANT_HOLD is wanted or kept as it was, and with `note` what they want now is noted.
   */
  look(boxes: PartBoxes, centres: readonly Centre[], also: ReadonlySet<MapPart> = NONE, linger?: Lingering, now = 0, note = true): this {
    this.parts.clear();
    this.kept.clear();
    this.held.clear();
    boxes.parts.forEach((p, k) => {
      let least = Infinity, keep = false, pass = Infinity, passes = false;
      for (const c of centres) {
        const r = reachOf(p, c.reach);
        if (r <= 0) continue;
        const off = boxes.off(k, c.x, c.z);
        if (off <= r && off < least) least = off;
        if (off <= r + KEEP_PAST) keep = true;
        if (!c.passing) continue;
        if (off <= r && off < pass) pass = off;
        if (off <= r + KEEP_PAST) passes = true;
      }
      if (linger && passes && note) {
        linger.until[k] = now + WANT_HOLD;
        linger.least[k] = pass;
      } else if (linger && !passes && now < linger.until[k]!) {
        keep = true;
        const was = linger.least[k]!;
        if (was < least) this.held.set(p, (least = was));
      }
      if (also.has(p)) {
        least = Math.min(least, boxes.off(k, centres[0]!.x, centres[0]!.z));
        keep = true;
      }
      if (least < Infinity) this.parts.set(p, least);
      if (keep || least < Infinity) this.kept.add(p);
    });
    return this;
  }
}

const NONE: ReadonlySet<MapPart> = new Set();

/** The map screen's middle and half its window's diagonal in metres, for a window of the chart from (u0, v0) across (du, dv). */
export function screenOf(view: { readonly u0: number; readonly v0: number; readonly du: number; readonly dv: number }, m: MapExtent): { x: number; z: number; half: number } {
  return { x: xOfU(m, view.u0 + view.du / 2), z: zOfV(m, view.v0 + view.dv / 2), half: Math.hypot(view.du * m.sizeX, view.dv * m.sizeZ) / 2 };
}

/** The view from the sky's centre for the wanted set, or null while it is shut. */
export function skyWant(app: App): WantFrom["eye"] {
  const v = skyOf(app.session);
  if (!v.open) return null;
  const e = satEye(v.ground, app.cam.aspect), half = (v.ground * Math.hypot(1, app.cam.aspect)) / 2;
  return { x: v.x, z: v.z, half, statics: e.height / e.zoom < SKY_STATICS };
}

/** What the game's page looks from: its tier, its camera once there is a scene, a sight's focus, the map screen open, and the view from the sky. */
export function pageWant(app: App): WantFrom {
  const scene = app.scene, hf = app.session.world?.hf;
  const tier = scene?.assets.tier ?? forTouch(tierOf(app.ui.settings.tier), app.ui.settings.touchFirst);
  const chart = app.hud.chart, view = chart?.full.view;
  const open = hf && view && app.ui.opened("map");
  return {
    ...tierWant(tier, app.ui.settings.touchFirst),
    camera: scene ? { x: app.cam.x, z: app.cam.z } : null,
    focus: scene && !Number.isNaN(scene.focusX) ? { x: scene.focusX, z: scene.focusZ } : null,
    screen: open ? screenOf(view, hf) : null,
    eye: skyWant(app),
  };
}
