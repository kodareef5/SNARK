// What the view from the sky draws over its picture (planning/workstreams/uplink.md, View): the minimap's own marks put
// through the camera (hud/minimap.ts fillMarkers), the tribe's pins, the creatures the last search found, the dishes'
// reach as rings, a hot dot on each body too small to see in heat, the drone feed's tracking boxes at the close rungs (hud/tracks.ts), a scale and north. The
// fill reads the frame; the build reads only the model, so a test can fill it by hand. Loaded late, with the screen.

import { latLonText, latOf, lonOf, xOfU, zOfV } from "../../../shared/world/coords.ts";
import { CUE_DEAD } from "../../../shared/anim/pose.ts";
import { handleIndex } from "../../../shared/ids.ts";
import { UPLINK_LINKED } from "../../../shared/net/uplink.ts";
import type { AppFrame } from "../frame.ts";
import { foundOf } from "../found.ts";
import type { HudModel } from "../hud.ts";
import { MARKER_STYLE, MARKER_TINT, type MarkerKind } from "../hud/minimap.ts";
import { buildTracks, trackBodies, type TracksModel } from "../hud/tracks.ts";
import { PIN_TINT } from "../pins.ts";
import { kindHeat } from "../render/characters.ts";
import { HEAT_COLD, HEAT_HOT, HEAT_WARM, OPTIC_HEAT } from "../render/packet.ts";
import { satEye } from "../render/sat-eye.ts";
import { SKY_BANDS, SKY_LOOKS, SKY_PAN, surfaceAt, type SkyView } from "../sky-view.ts";
import { uplinkOf } from "../uplink.ts";
import { IMAGE_ARROW, arrowSheet, placeArrow } from "./arrow.ts";
import { K_IMAGE, K_PANEL, textWidth, type UiFrame } from "./nodes.ts";
import { LENS_RING, S_CROSS, S_FEED, S_FEED_RIGHT, S_FEED_SMALL_LEFT, S_FRAME, S_MARK_SELF, S_TRACK_NOTE, addStyles } from "./style.ts";

/** The most marks drawn, a pin's label counted as one; the most tracking boxes, and the most rings. */
export const SKY_MARKS_MOST = 256;
export const SKY_TRACKS_MOST = 8;
export const SKY_RINGS_MOST = 8;

export const KEY_SKY = SKY_BANDS[0].from;
/** The held surface over the picture that takes the pointer. */
export const KEY_SKY_SURFACE = KEY_SKY;
/** The readout's lines, the scale's words and the help line. */
export const KEY_SKY_WORDS = KEY_SKY + 1;
const KEY_SKY_SCALE = KEY_SKY + 10;
const KEY_SKY_NORTH = KEY_SKY + 14;
/** The buttons down the right: zoom in, out, look, back to the wearer, close. */
export const KEY_SKY_BUTTON = KEY_SKY + 20;
/** Each dish's ring, then its middle. */
const KEY_SKY_RING = KEY_SKY + 30;
/** The pins' menu. */
export const KEY_SKY_MENU = KEY_SKY + 50;
/** A pin dragged, where it would go. */
export const KEY_SKY_GHOST = KEY_SKY + 90;
/** A strike's aim: its ring, its middle and its words. */
const KEY_SKY_AIM = KEY_SKY + 92;
const KEY_SKY_MARK = KEY_SKY + 100;
const KEY_SKY_TRACK = KEY_SKY + 400;

/** A dish's reach, in each of its states: linked in the signal's ink, the rest grey. */
const RING_LINKED = 0x7fe6d4, RING_IDLE = 0x9aa6ad;
/** A strike's aim while it is chosen, and once armed. */
const AIM_INK = 0xffb04a, ARMED_INK = 0xff4a3a;
/** A found creature's mark, and the one picked in the tracker. */
export const FOUND_INK = 0xff6ad5, PICKED_INK = 0xffffff;
/** A body's heat dot, by render/packet.ts HEAT_: cold-blooded, warm, hot. */
const DOT_INK = [0, 0xff8a3d, 0xfff1c4, 0xffffff];
/** A body under this many pixels across gets a heat dot. */
const DOT_UNDER = 4;
/** The reader's arrow and a pin's mark, units a side. */
const ARROW = 22;
export const PIN_SIDE = 11;

/** The ring style: its colour is a node's tint (style.ts LENS_RING). */
export const S_SKY_RING = addStyles([{ fill: 0xffffffff, ink: 0, font: 13, align: 0, shadow: false, lens: LENS_RING }]);

export interface SkyMark {
  /** A minimap marker's kind, a pin of the tribe's, the reader's arrow, a body's heat dot, or a creature a search found. */
  kind: MarkerKind | "dot" | "found";
  /** Its middle, in the interface's units. */
  x: number;
  y: number;
  tint: number;
  /** A pin's id, -1 for anything else; its label. */
  pin: number;
  label: string;
}

export interface SkyRing {
  x: number;
  y: number;
  r: number;
  linked: boolean;
}

/** What the view draws over its picture: filled from the frame (fillSky) or by hand. */
export class SkyModel {
  readonly marks: SkyMark[] = [];
  alarmHalf = 5;
  count = 0;
  /** The nodes the marks take: one each, and one more for a label. */
  used = 0;
  readonly rings: SkyRing[] = [];
  ringCount = 0;
  readonly tracks: TracksModel = { tracks: [], trackCount: 0, trackLock: -1, trackHealth: -1, trackTribe: "", trackNow: 0, trackSignal: 1, trackMarkedAt: -Infinity };
  /** Ground in the picture's height, metres; the look (a row of SKY_LOOKS); whether it follows the wearer, may leave it, is a desk's. */
  ground = 200;
  look = 0;
  follow = true;
  free = false;
  desk = false;
  /** The reader's heading, degrees clockwise from north, and where the middle is, in words. */
  heading = 0;
  place = "";
  /** A pin dragged: where it would go (units), -1 for none, and its colour. */
  ghostX = -1;
  ghostY = 0;
  ghostTint = 0xffffff;
  /** Played by a finger. */
  touch = false;
  /** Units the words and buttons keep clear of the left, the top and the right, where a desk's terminal frames the view. */
  insetL = 0;
  insetT = 0;
  insetR = 0;
  insetB = 0;
  /** The found creature picked in a tracker, by its handle, or -1. */
  picked = -1;
  /** A strike's aim on the ground, with its radius in metres, or null; whether it is armed to fire. */
  aim: { x: number; z: number; r: number; armed: boolean } | null = null;
  /** The aim on the picture as filled, in units: its middle and radius; -1 for none. */
  aimX = -1;
  aimY = 0;
  aimR = 0;

  /** The next mark, or null when the view has all it draws. */
  add(kind: SkyMark["kind"], x: number, y: number, tint: number, pin = -1, label = ""): SkyMark | null {
    if (this.used >= SKY_MARKS_MOST) return null;
    if (this.used + 2 > SKY_MARKS_MOST) label = "";
    this.used += label !== "" ? 2 : 1;
    const m = (this.marks[this.count++] ??= { kind, x: 0, y: 0, tint: 0, pin: -1, label: "" });
    m.kind = kind;
    m.x = x;
    m.y = y;
    m.tint = tint;
    m.pin = pin;
    m.label = label;
    return m;
  }

  ring(x: number, y: number, r: number, linked: boolean): void {
    if (this.ringCount >= SKY_RINGS_MOST) return;
    const g = (this.rings[this.ringCount++] ??= { x: 0, y: 0, r: 0, linked: false });
    g.x = x;
    g.y = y;
    g.r = r;
    g.linked = linked;
  }

  /** Empties the marks and rings. */
  clear(): void {
    this.count = this.used = this.ringCount = 0;
  }
}

const at = [0, 0, 0];
const VIEW_FLAG_PLAYER = 4;
const VIEW_FLAG_PROP = 8;

/**
 * Fills `m` from the frame the view was last placed in, for an interface `W` by `H` units: the marks the minimap holds
 * (`hud.markers`), the pins, heat dots, rings and tracking boxes, each put through the camera onto the surface as picking
 * finds it (sky-view.ts pickSky).
 */
export function fillSky(m: SkyModel, v: SkyView, f: AppFrame, hud: HudModel, W: number, H: number): void {
  const s = f.session, cam = f.cam, hf = f.world.hf, reg = f.reg, remote = f.remote;
  m.clear();
  m.ground = v.ground;
  m.look = v.look;
  m.follow = v.follow;
  m.free = v.free;
  m.desk = v.link !== null;
  m.heading = hud.dial.heading;
  m.alarmHalf = hud.alarmHalf;
  m.place = latLonText(latOf(hf.dims, v.z), lonOf(hf.dims, v.x));
  /** (x, z) on the screen into `at`, in units; false off it by more than `pad` units. */
  const put = (x: number, z: number, pad = 8): boolean => {
    if (!cam.project(x, surfaceAt(hf, x, z), z, at)) return false;
    at[0] = at[0]! * W;
    at[1] = at[1]! * H;
    return at[0] >= -pad && at[0] <= W + pad && at[1] >= -pad && at[1] <= H + pad;
  };
  if (s.mapLocation && put(f.bx, f.bz)) m.add("self", at[0]!, at[1]!, -1);
  for (const p of s.pins) if (put(p.x, p.z)) m.add("pin", at[0]!, at[1]!, PIN_TINT[p.kind] ?? 0xffffff, p.id, p.label);
  for (const r of foundOf(s).creatures) if (put(r.x, r.z)) m.add("found", at[0]!, at[1]!, r.handle === m.picked ? PICKED_INK : FOUND_INK, -1, `${r.level}`);
  const heat = SKY_LOOKS[v.look]!.optic === OPTIC_HEAT;
  for (const k of hud.markers) {
    if (k.kind === "self" || k.kind === "pin" || k.kind === "dropPip" || (heat && k.kind === "creature")) continue;
    if (put(xOfU(hf, k.u), zOfV(hf, k.v)) && !m.add(k.kind, at[0]!, at[1]!, (k.tint ?? -1) >= 0 ? k.tint! : MARKER_TINT[k.kind] ?? -1)) break;
  }
  if (heat) {
    // A body too small to see is a hot dot where it stands, as hot as its kind, so heat finds it from high up.
    const perUnit = (v.ground / H) * Math.max(1, cam.y - f.by) / Math.max(1, satEye(v.ground, f.aspect).height);
    const own = handleIndex(s.ownHandle);
    for (let i = 0; i < remote.count && m.used < SKY_MARKS_MOST; i++) {
      if ((remote.flags[i]! & VIEW_FLAG_PROP) !== 0 || (remote.cue[i]! & CUE_DEAD) !== 0 || remote.id[i] === own) continue;
      const kind = remote.kind[i]!, hot = kindHeat(reg, kind);
      if (hot !== HEAT_COLD && hot !== HEAT_WARM && hot !== HEAT_HOT) continue;
      if ((reg.bodyRadius[kind]! * 2) / perUnit >= DOT_UNDER) continue;
      if (put(remote.x[i]!, remote.z[i]!)) m.add("dot", at[0]!, at[1]!, DOT_INK[(remote.flags[i]! & VIEW_FLAG_PLAYER) !== 0 ? HEAT_HOT : hot]!);
    }
  }
  m.aimX = -1;
  const aim = m.aim;
  if (aim && cam.project(aim.x, surfaceAt(hf, aim.x, aim.z), aim.z, at)) {
    const x = at[0]! * W, y = at[1]! * H;
    if (cam.project(aim.x - aim.r, surfaceAt(hf, aim.x, aim.z), aim.z, at)) [m.aimX, m.aimY, m.aimR] = [x, y, Math.max(6, Math.abs(at[0]! * W - x))];
  }
  for (const d of uplinkOf(s).dishes) {
    if (!cam.project(d.x, surfaceAt(hf, d.x, d.z), d.z, at)) continue;
    const x = at[0]! * W, y = at[1]! * H;
    if (!cam.project(d.x - d.reach, surfaceAt(hf, d.x, d.z), d.z, at)) continue;
    const r = Math.abs(at[0]! * W - x);
    if (r >= 3 && x + r > 0 && x - r < W && y + r > 0 && y - r < H) m.ring(x, y, r, d.state === UPLINK_LINKED);
  }
  // Boxes come on where the server sends bodies: the picture no wider than its square.
  m.tracks.trackCount = 0;
  if (v.ground <= SKY_PAN) {
    trackBodies(m.tracks, cam, f.world, reg, remote, handleIndex(s.ownHandle), s.driving, s.tribe.team, f.nowMs, f.scene.characters, cam.y - f.by + 300, SKY_TRACKS_MOST);
    for (let k = 0; k < m.tracks.trackCount; k++) {
      const t = m.tracks.tracks[k]!;
      t.line = `LV ${remote.level[t.index]}`;
    }
    m.tracks.trackLock = -1;
    m.tracks.trackNow = f.nowMs;
  }
}

/** Metres a scale bar stands for: 1, 2 or 5 of a power of ten, about a fifth of `across` metres. */
export function scaleMetres(across: number): number {
  const want = across / 5, p = 10 ** Math.floor(Math.log10(Math.max(want, 1e-3)));
  return want >= 5 * p ? 5 * p : want >= 2 * p ? 2 * p : p;
}

/** Metres in words, a kilometre and over as km. */
export function metresWords(m: number): string {
  return m >= 1000 ? `${(m / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })} KM` : `${Math.round(m)} M`;
}

/** The view's picture's marks, rings, boxes, scale, north and readout, into `f` `W` by `H` units. */
export function buildSky(f: UiFrame, m: SkyModel, W: number, H: number): void {
  for (let i = 0; i < m.ringCount; i++) {
    const g = m.rings[i]!;
    const ring = f.add(KEY_SKY_RING + i, K_PANEL, g.x - g.r, g.y - g.r, g.r * 2, g.r * 2, S_SKY_RING);
    ring.tint = g.linked ? RING_LINKED : RING_IDLE;
    ring.alpha = 0.85;
    const mid = f.add(KEY_SKY_RING + SKY_RINGS_MOST + i, K_PANEL, g.x - 3, g.y - 3, 6, 6, S_MARK_SELF);
    mid.tint = ring.tint;
    mid.round = true;
  }
  if (m.tracks.trackCount > 0) buildTracks(f, m.tracks, W, H, [], KEY_SKY_TRACK);
  // The most important mark is drawn last, so it is on top.
  let k = KEY_SKY_MARK, labels = 0;
  for (let i = m.count - 1; i >= 0; i--) {
    const mk = m.marks[i]!;
    if (mk.kind === "self") {
      f.images[IMAGE_ARROW] ??= arrowSheet();
      placeArrow(f.add(k++, K_IMAGE, mk.x - ARROW / 2, mk.y - ARROW / 2, ARROW, ARROW, S_FRAME), m.heading);
      continue;
    }
    const side = mk.kind === "alarm" ? 2 * (m.alarmHalf + 1)
      : mk.kind === "pin" ? PIN_SIDE : mk.kind === "dot" ? 4 : mk.kind === "creature" ? 5 : mk.kind === "found" ? 9 : 7;
    const n = f.add(k++, K_PANEL, mk.x - side / 2, mk.y - side / 2, side, side, mk.kind === "pin" || mk.kind === "dot" || mk.kind === "found" ? S_MARK_SELF : MARKER_STYLE[mk.kind]);
    n.tint = mk.tint;
    n.round = mk.kind !== "pin" && mk.kind !== "found";
    if (mk.label !== "") {
      labels++;
      const w = textWidth(mk.label, S_TRACK_NOTE) + 4;
      f.text(KEY_SKY_MARK + SKY_MARKS_MOST - labels, mk.x + side / 2 + 3, mk.y - 7, w, S_TRACK_NOTE, mk.label);
    }
  }
  if (m.ghostX >= 0) {
    const g = f.add(KEY_SKY_GHOST, K_PANEL, m.ghostX - PIN_SIDE / 2, m.ghostY - PIN_SIDE / 2, PIN_SIDE, PIN_SIDE, S_MARK_SELF);
    g.tint = m.ghostTint;
    g.alpha = 0.55;
    const ring = f.add(KEY_SKY_GHOST + 1, K_PANEL, m.ghostX - 10, m.ghostY - 10, 20, 20, S_SKY_RING);
    ring.tint = 0xffffff;
  }
  if (m.aimX >= 0 && m.aim) {
    const ink = m.aim.armed ? ARMED_INK : AIM_INK, r = m.aimR;
    const ring = f.add(KEY_SKY_AIM, K_PANEL, m.aimX - r, m.aimY - r, r * 2, r * 2, S_SKY_RING);
    ring.tint = ink;
    f.add(KEY_SKY_AIM + 1, K_PANEL, m.aimX - 8, m.aimY - 1, 16, 2, S_CROSS).tint = ink;
    f.add(KEY_SKY_AIM + 2, K_PANEL, m.aimX - 1, m.aimY - 8, 2, 16, S_CROSS).tint = ink;
    // Its words right of the ring, or left where they would pass the view's edge.
    const words = `${m.aim.armed ? "ARMED" : "AIM"} ${Math.round(m.aim.r)} M`, w = textWidth(words, S_TRACK_NOTE) + 4;
    const wx = m.aimX + r + 4 + w > W - f.right - m.insetR - 8 ? m.aimX - r - 4 - w : m.aimX + r + 4;
    f.text(KEY_SKY_AIM + 3, wx, m.aimY - 7, w, S_TRACK_NOTE, words);
  }
  // North, and a bar of a round number of metres at the foot.
  const left = f.left + m.insetL + 16, foot = H - f.bottom - m.insetB - 30, top = f.top + m.insetT, right = f.right + m.insetR;
  f.text(KEY_SKY_NORTH, W - right - 92, top + 14, 24, S_FEED, "N");
  f.add(KEY_SKY_NORTH + 1, K_PANEL, W - right - 85.5, top + 32, 2, 12, S_CROSS).tint = 0xe9f3f7;
  const across = (m.ground * W) / H, metres = scaleMetres(across), bar = (metres / across) * W;
  f.add(KEY_SKY_SCALE, K_PANEL, left, foot, bar, 2, S_CROSS).tint = 0xe9f3f7;
  f.add(KEY_SKY_SCALE + 1, K_PANEL, left, foot - 5, 2, 7, S_CROSS).tint = 0xe9f3f7;
  f.add(KEY_SKY_SCALE + 2, K_PANEL, left + bar - 2, foot - 5, 2, 7, S_CROSS).tint = 0xe9f3f7;
  f.text(KEY_SKY_WORDS, left, foot - 20, bar + 80, S_FEED_SMALL_LEFT, metresWords(metres));
  const look = SKY_LOOKS[m.look]!.label;
  f.text(KEY_SKY_WORDS + 1, left, top + 12, 360, S_FEED, `SAT  ${look}  ${metresWords(m.ground)}`);
  f.text(KEY_SKY_WORDS + 2, left, top + 30, 360, S_FEED_SMALL_LEFT, `${m.place}  ${m.desk ? "DESK" : m.follow ? "ON YOU" : "FREE"}`);
  // A desk's terminal says its own keys.
  if (m.desk) return;
  const help = m.touch ? "PINCH ZOOM · DRAG PAN · HOLD FOR PINS" : `WHEEL ZOOM · ${m.free ? "DRAG PAN · " : ""}RIGHT CLICK PINS · V LOOK${m.follow ? "" : " · H BACK"} · ESC`;
  f.text(KEY_SKY_WORDS + 3, W - right - 16 - textWidth(help, S_FEED_RIGHT), foot - 20, textWidth(help, S_FEED_RIGHT) + 2, S_FEED_RIGHT, help).alpha = 0.8;
}
