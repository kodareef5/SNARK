// HUD view model as plain data. A place is told as its latitude and longitude and drawn at its share of the map's picture
// (shared/world/coords.ts). The model is one object, and each widget of the HUD owns a slice of its fields (hud/widgets.ts).

import { CUE_DEAD, CUE_MATING_SHIFT } from "../../shared/anim/pose.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { handleIndex } from "../../shared/ids.ts";
import { MAX_VIEW } from "../../shared/net/view.ts";
import { STAGES, WANT_CUDDLE, WANT_FOOD, WANT_NONE, WANT_WALK, growthStep, maturity, stageOf, youngScale } from "../../shared/sim/breeding.ts";
import { sortU32 } from "../../shared/sort.ts";
import { HIT_NONE, castWorld, lookDirection, rayBox, rayHit } from "../../shared/world/ray.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { Camera } from "./render/camera.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import { CombatModel } from "./feedback.ts";
import type { ActionModel } from "./hud/action.ts";
import type { FeedModel } from "./hud/air-feed.ts";
import type { BuffsModel } from "./hud/buffs.ts";
import type { CompassModel } from "./hud/compass.ts";
import type { CrosshairModel } from "./hud/crosshair.ts";
import type { DotsModel } from "./hud/dots.ts";
import { LED, type EeModel } from "./led-load.ts";
import type { FallenModel } from "./hud/fallen.ts";
import type { FighterModel } from "./hud/fighter.ts";
import type { HotbarModel } from "./hud/hotbar.ts";
import type { JetModel } from "./hud/jet.ts";
import type { LevelModel } from "./hud/level.ts";
import type { MarksModel } from "./hud/marks.ts";
import type { MinimapModel } from "./hud/minimap.ts";
import type { PromptModel } from "./hud/prompt.ts";
import { formatReadout, type ReadoutModel } from "./hud/readout.ts";
import type { RestartModel } from "./hud/restart.ts";
import type { SightModel } from "./hud/sight.ts";
import type { SkateModel } from "./dash-load.ts";
import type { StateModel } from "./hud/state.ts";
import type { TracksModel } from "./hud/tracks.ts";
import type { VehicleModel } from "./hud/vehicle.ts";
import type { VitalsModel } from "./hud/vitals.ts";
import type { VoiceModel } from "./hud/voice.ts";
import { HudFill } from "./hud/widget.ts";
import { HUD_WIDGETS } from "./hud/widgets.ts";
import type { ClientSession, RemoteSample } from "./session.ts";
import { SPEECH_FADE } from "./speech.ts";
import { paintRelief } from "./tactical.ts";

export { ACTION_DRAW, ACTION_NONE, ACTION_RELOAD, fillAction } from "./hud/action.ts";
export { fillBuffs } from "./hud/buffs.ts";
export { fillHotbar, type HotbarCell } from "./hud/hotbar.ts";
export { MAX_MARKERS, MINIMAP_SIZE, type Marker, type MarkerKind } from "./hud/minimap.ts";
export { headingOf } from "./hud/state.ts";
export type { VehicleTelemetry } from "./hud/vehicle.ts";
export type { Vital } from "./hud/vitals.ts";

/** Metres from the eye that a look reaches, as on the server (server/overhead.ts LOOK_RANGE), and from the camera to a heart shown. Chosen. */
export const OVER_RANGE = 30;
/** The most hearts drawn. The nearest are kept. */
export const MAX_HEARTS = 24;
/** Rays a frame casts to find whether a heart is behind the world. The nearest hearts are tried first. */
export const HEART_RAYS = 40;
/** The most lines shown over heads, the nearest kept, and how far from the camera one shows. Chosen; chat carries 60 m. */
export const MAX_BUBBLES = 6;
export const SPEECH_RANGE = 30;

/** What a bar over a creature shows. */
export const BAR_HEALTH = 0;
export const BAR_FOOD = 1;
export const BAR_TORPOR = 2;
export const BAR_TAMING = 3;

/** How the creature looked at stands to the viewer. */
export const OWNER_WILD = 0;
export const OWNER_TRIBE = 1;
export const OWNER_OTHER = 2;

/** Marks over creatures, from the view and from what the server says of the one looked at. Places are fractions of the screen. */
export class OverheadModel {
  /** The entity looked at, its index and generation, or -1: what N marks through a sight (D1082). */
  lookedId = -1;
  lookedGen = 0;
  /** Metres to it. */
  lookedFar = 0;
  /** A creature is looked at, and its mark stands at (u, v). `heart` is the heart drawn over it, or -1. */
  look = false;
  u = 0;
  v = 0;
  heart = -1;
  /** An OWNER_ value. */
  owner = OWNER_WILD;
  /** Its name or species, then its level, age and state. */
  title = "";
  line = "";
  /** The tribe sees its watch order here. Others see the tribe's name. */
  tribe = "";
  /** The first barCount are shown, each a BAR_ kind and its share. */
  readonly bars: { kind: number; fraction: number }[] = [];
  barCount = 0;
  /** Below the bars: how well a taming goes, how far a mating is. */
  note = "";
  /** The first heartCount are shown, nearest first. `step` is the pair's mating step, or 0 for a heart that shows no progress. */
  readonly hearts: { u: number; v: number; far: number; step: number }[] = [];
  heartCount = 0;
  /** Hearts in range and on screen left out this frame, past MAX_HEARTS or past the rays a frame casts. */
  dropped = 0;
  /** Rays cast this frame, for measurement. */
  rays = 0;
  /**
   * The first bubbleCount are lines said aloud, each over the body that said it, nearest first: its words, how far, how
   * faded (1 whole), and whether its body is the one looked at, so it stands over that mark.
   */
  readonly bubbles: { u: number; v: number; far: number; text: string; alpha: number; looked: boolean }[] = [];
  bubbleCount = 0;
}

/** Where the renderer posed each creature's marks this frame (client/core/render/characters.ts). */
export interface Heads {
  overhead(id: number, out: number[]): boolean;
}

/**
 * Every widget's slice of the model, on one object: `hud.prompt` is the prompt widget's field. A widget added to the
 * list has its fields here once the model is made; to have them typed here too, add its model to this line.
 */
export interface HudModel extends ActionModel, BuffsModel, CompassModel, CrosshairModel, DotsModel, EeModel, FallenModel, FeedModel, FighterModel, HotbarModel, JetModel, LevelModel, MarksModel, MinimapModel, PromptModel, ReadoutModel, RestartModel, SightModel, SkateModel, StateModel, TracksModel, VehicleModel, VitalsModel, VoiceModel {}

export class HudModel {
  /** Hit marks and marks over creatures have models and builds of their own (feedback.ts, ui/tame.ts). */
  readonly combat = new CombatModel();
  readonly overhead = new OverheadModel();

  constructor() {
    const fields = this as unknown as Record<string, unknown>;
    for (const widget of HUD_WIDGETS) {
      const slice = widget.make?.() as Record<string, unknown> | undefined;
      for (const name in slice) {
        if (name in fields) throw new Error(`two HUD widgets have a field named ${name}: ${widget.name} is the second`);
        fields[name] = slice[name];
      }
    }
  }

  formatReadout(): void {
    formatReadout(this);
  }
}

const VIEW_FLAG_PLAYER = 4;
const VIEW_FLAG_PROP = 8;

/** Runs every widget's fill, in the list's order. Nothing is filled before the world has come. */
export function fillHud(model: HudModel, c: HudFill): void {
  if (!c.session.world) return;
  for (let i = 0; i < HUD_WIDGETS.length; i++) HUD_WIDGETS[i]!.fill?.(model, c);
}

const alone = new HudFill();

/** Fills the model from a session alone, as a test or a tool does. `scale` is screen pixels to a unit of the interface. */
export function updateHud(model: HudModel, session: ClientSession, remote: RemoteSample, fps: number, scale = 1, nowMs?: number): void {
  alone.session = session;
  alone.remote = remote;
  alone.fps = fps;
  alone.scale = scale;
  alone.nowMs = nowMs;
  fillHud(model, alone);
}

const over = { at: [0, 0, 0], screen: [0, 0, 0], dir: [0, 0, 0], keys: new Uint32Array(MAX_VIEW) };
const pct = (v: number): string => `${Math.round(v * 100)}%`;

/** Scale of remote body `i` relative to its kind. Below 1 for a young one. */
function sizeOf(reg: Registry, remote: RemoteSample, i: number): number {
  return remote.grown[i] !== 0 && (remote.flags[i]! & VIEW_FLAG_PROP) === 0 ? youngScale(reg.birthScale[remote.kind[i]!]!, remote.span[i]!, remote.grown[i]!, remote.tick) : 1;
}

/** Writes where remote body `i` shows its marks: where it was drawn, or over its body's height where it was not posed. */
function headOf(reg: Registry, remote: RemoteSample, i: number, heads: Heads, out: number[]): void {
  if (heads.overhead(remote.id[i]!, out)) return;
  out[0] = remote.x[i]!;
  out[1] = remote.y[i]! + reg.bodyHeight[remote.kind[i]!]! * sizeOf(reg, remote, i) + 0.15;
  out[2] = remote.z[i]!;
}

function addBar(m: OverheadModel, kind: number, fraction: number): void {
  if (fraction < 0) return;
  const b = (m.bars[m.barCount++] ??= { kind, fraction });
  b.kind = kind;
  b.fraction = Math.max(0, Math.min(1, fraction));
}

/** What the mark over remote body `i` says to this viewer. */
function describe(m: OverheadModel, session: ClientSession, remote: RemoteSample, i: number): void {
  const reg = session.registry;
  const id = reg.ids[remote.kind[i]!] ?? "";
  const species = id.slice(id.indexOf(":") + 1).replace(/_/g, " ");
  const named = remote.name[i] !== "";
  const team = session.tribe.team;
  m.owner = remote.team[i] === 0 ? OWNER_WILD : team !== 0 && remote.team[i] === team ? OWNER_TRIBE : OWNER_OTHER;
  m.title = named ? remote.name[i]! : species.charAt(0).toUpperCase() + species.slice(1);
  const vehicle = reg.vehicle[remote.kind[i]!];
  m.line = vehicle ? `vehicle  ${vehicle.seats.length} seats` : `${named ? `${species}  ` : ""}level ${remote.level[i]}`;
  // How far a young one has grown shows to its tribe, and on one nobody has claimed.
  if (remote.grown[i] !== 0 && m.owner !== OWNER_OTHER) {
    const tick = Math.floor(remote.tick);
    m.line += `  ${STAGES[stageOf(growthStep(remote.span[i]!, remote.grown[i]!, tick))]} ${pct(maturity(remote.span[i]!, remote.grown[i]!, tick))}`;
  }
  m.tribe = "";
  m.note = "";
  m.barCount = 0;
  const told = session.looked;
  if (!told || told.id !== remote.id[i]) return;
  if (m.owner === OWNER_OTHER && told.tribe !== "") m.tribe = `of ${told.tribe}`;
  if (m.owner === OWNER_TRIBE && told.orders && told.orders.watch > 1) m.tribe = "On watch";
  addBar(m, BAR_HEALTH, told.health);
  if (vehicle) return;
  addBar(m, BAR_FOOD, told.food);
  addBar(m, BAR_TORPOR, told.torpor);
  addBar(m, BAR_TAMING, told.taming);
  if (told.care && told.care.imprint > 0) m.line += `  imprint ${pct(told.care.imprint)}`;
  if (told.te >= 0) m.note = `${pct(told.te)} effective`;
  else if (told.mating >= 0) m.note = `mating ${pct(told.mating)}`;
  else if (told.care) m.note = careText(reg, told.care, remote.tick);
}

/** What a want of care asks for: "a cuddle", "a walk", or the food's name. */
export function wantWords(reg: Registry, want: number, item: number): string {
  if (want === WANT_CUDDLE) return "a cuddle";
  if (want === WANT_WALK) return "a walk";
  const def = want === WANT_FOOD ? reg.defs[item] : null;
  if (!def) return "care";
  return "label" in def && def.label ? def.label : def.id.slice(def.id.indexOf(":") + 1).replaceAll("_", " ");
}

/**
 * A young creature's want as its mark says it at server tick `tick`: "Wants care in 3:12:05 (a cuddle)" until it is due,
 * then "Wants a cuddle now", how far a walk has gone, or that imprinting is being lost. "" for no want.
 */
export function careText(reg: Registry, care: { want: number; wantItem: number; careAt: number; late: boolean; walked: number }, tick: number): string {
  if (care.want === WANT_NONE) return "";
  const what = wantWords(reg, care.want, care.wantItem);
  const left = Math.ceil((care.careAt - tick) / TICK_RATE);
  if (left > 0) {
    const two = (n: number): string => String(n).padStart(2, "0");
    return `Wants care in ${Math.floor(left / 3600)}:${two(Math.floor(left / 60) % 60)}:${two(left % 60)} (${what})`;
  }
  if (care.want === WANT_WALK) return `Wants a walk: ${pct(care.walked)} done`;
  return care.late ? `Wants ${what}, losing imprint` : `Wants ${what} now`;
}

/**
 * Fills the marks over creatures. `eye` is the height of the eye over the body, or -1 for a viewer that looks at nothing:
 * dead, unconscious or spectating. `yaw` and `pitch` are the aim in radians. The look is the ray the server casts for it, so
 * it stops at the world and at the first body. A heart shows over each creature of a mating pair in range, unless the
 * world is between it and the camera, with its progress only over the viewer's own tribe's.
 */
export function fillOverhead(m: OverheadModel, session: ClientSession, remote: RemoteSample, cam: Camera, heads: Heads, eye: number, yaw: number, pitch: number, reach = OVER_RANGE): void {
  m.look = false;
  m.lookedId = -1;
  m.heart = -1;
  m.heartCount = 0;
  m.dropped = 0;
  m.rays = 0;
  const world: CollisionWorld | null = session.world;
  if (!world) return;
  const reg = session.registry;
  const at = over.at;
  const screen = over.screen;
  const d = over.dir;
  const own = handleIndex(session.ownHandle);
  let looked = -1;
  if (eye >= 0) {
    lookDirection(Math.round((yaw / (2 * Math.PI)) * 65536) & 0xffff, Math.round((pitch / (Math.PI / 2)) * 16384), d);
    const ox = session.own.x;
    const oy = session.own.y + eye;
    const oz = session.own.z;
    // Through a sight a look reaches as far as its gaze, as the server's does (server/overhead.ts, D1082).
    let best = castWorld(world, ox, oy, oz, d[0]!, d[1]!, d[2]!, reach) === HIT_NONE ? reach : rayHit.t;
    for (let i = 0; i < remote.count; i++) {
      if ((remote.flags[i]! & VIEW_FLAG_PROP) !== 0 || remote.id[i] === own || remote.id[i] === session.driving) continue;
      const kind = remote.kind[i]!;
      const size = sizeOf(reg, remote, i);
      const r = reg.bodyRadius[kind]! * size;
      const t = rayBox(ox, oy, oz, d[0]!, d[1]!, d[2]!, remote.x[i]! - r, remote.y[i]!, remote.z[i]! - r, remote.x[i]! + r, remote.y[i]! + reg.bodyHeight[kind]! * size, remote.z[i]! + r);
      if (t < best) {
        best = t;
        looked = i;
      }
    }
    if (looked >= 0 && ((remote.flags[looked]! & VIEW_FLAG_PLAYER) !== 0 || (remote.cue[looked]! & CUE_DEAD) !== 0)) looked = -1;
    if (looked >= 0) {
      m.lookedId = remote.id[looked]!;
      m.lookedGen = remote.gen[looked]!;
      m.lookedFar = best;
      describe(m, session, remote, looked);
      headOf(reg, remote, looked, heads, at);
      const front = cam.project(at[0]!, at[1]!, at[2]!, screen);
      m.look = true;
      m.u = front ? screen[0]! : 0.5;
      m.v = front ? screen[1]! : 0.5;
    }
  }

  // Hearts, nearest first. A survivor never mates: on one the bits say other things (shared/anim/pose.ts CUE_DOWN).
  const keys = over.keys;
  let n = 0;
  for (let i = 0; i < remote.count; i++) {
    if (((remote.cue[i]! >>> CUE_MATING_SHIFT) & 7) === 0 || (remote.flags[i]! & VIEW_FLAG_PROP) !== 0 || (remote.cue[i]! & CUE_DEAD) !== 0 || remote.kind[i] === session.ownKind) continue;
    const dx = remote.x[i]! - cam.x;
    const dy = remote.y[i]! - cam.y;
    const dz = remote.z[i]! - cam.z;
    const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (far <= OVER_RANGE + 2) keys[n++] = Math.min(Math.floor(far * 256), 0xffff) * MAX_VIEW + i;
  }
  sortU32(keys, n);
  const team = session.tribe.team;
  for (let k = 0; k < n; k++) {
    const i = keys[k]! % MAX_VIEW;
    headOf(reg, remote, i, heads, at);
    const dx = at[0]! - cam.x;
    const dy = at[1]! - cam.y;
    const dz = at[2]! - cam.z;
    const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (far > OVER_RANGE || !cam.project(at[0]!, at[1]!, at[2]!, screen) || screen[0]! < 0 || screen[0]! > 1 || screen[1]! < 0 || screen[1]! > 1) continue;
    if (m.heartCount >= MAX_HEARTS || m.rays >= HEART_RAYS) {
      m.dropped++;
      continue;
    }
    m.rays++;
    if (far > 0.05 && castWorld(world, cam.x, cam.y, cam.z, dx / far, dy / far, dz / far, far - 0.05) !== HIT_NONE) continue;
    if (i === looked) m.heart = m.heartCount;
    const h = (m.hearts[m.heartCount++] ??= { u: 0, v: 0, far: 0, step: 0 });
    h.u = screen[0]!;
    h.v = screen[1]!;
    h.far = far;
    h.step = team !== 0 && remote.team[i] === team ? (remote.cue[i]! >>> CUE_MATING_SHIFT) & 7 : 0;
  }
}

/**
 * Fills the lines said aloud over the heads that said them, after fillOverhead, and lets go of lines whose time is up. A
 * line shows within SPEECH_RANGE of the camera, on screen and not behind the world. Over the viewer's own body it shows
 * only where `ownShown`, as when the camera is behind it. A companion's line is kept apart (speech.ts COMPANION).
 */
export function fillSpeech(m: OverheadModel, session: ClientSession, remote: RemoteSample, cam: Camera, heads: Heads, ownShown: boolean): void {
  m.bubbleCount = 0;
  const speech = session.speech;
  const world: CollisionWorld | null = session.world;
  if (speech.size === 0 || !world) return;
  const tick = session.tickClock;
  for (const [id, s] of speech) if ((tick - s.at) / TICK_RATE >= s.seconds) speech.delete(id);
  const reg = session.registry;
  const own = handleIndex(session.ownHandle);
  const keys = over.keys;
  let n = 0;
  for (let i = 0; i < remote.count; i++) {
    const s = speech.get(remote.id[i]!);
    if (!s || s.gen !== remote.gen[i] || (remote.id[i] === own && !ownShown)) continue;
    const dx = remote.x[i]! - cam.x;
    const dy = remote.y[i]! - cam.y;
    const dz = remote.z[i]! - cam.z;
    const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (far <= SPEECH_RANGE + 2) keys[n++] = Math.min(Math.floor(far * 256), 0xffff) * MAX_VIEW + i;
  }
  sortU32(keys, n);
  const at = over.at;
  const screen = over.screen;
  for (let k = 0; k < n && m.bubbleCount < MAX_BUBBLES; k++) {
    const i = keys[k]! % MAX_VIEW;
    headOf(reg, remote, i, heads, at);
    const dx = at[0]! - cam.x;
    const dy = at[1]! - cam.y;
    const dz = at[2]! - cam.z;
    const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (far > SPEECH_RANGE || !cam.project(at[0]!, at[1]!, at[2]!, screen) || screen[0]! < 0 || screen[0]! > 1 || screen[1]! < 0 || screen[1]! > 1) continue;
    if (far > 0.05 && castWorld(world, cam.x, cam.y, cam.z, dx / far, dy / far, dz / far, far - 0.05) !== HIT_NONE) continue;
    const s = speech.get(remote.id[i]!)!;
    const b = (m.bubbles[m.bubbleCount++] ??= { u: 0, v: 0, far: 0, text: "", alpha: 1, looked: false });
    b.u = screen[0]!;
    b.v = screen[1]!;
    b.far = far;
    b.text = s.text;
    b.alpha = Math.max(0, Math.min(1, (s.seconds - (tick - s.at) / TICK_RATE) / SPEECH_FADE));
    b.looked = m.look && m.lookedId === remote.id[i];
  }
  // A companion's line stands over him, once his code has come.
  LED.speech?.(m, session, cam);
}

/** A top-down RGBA picture of the whole terrain, north up, with relief shading: the one tile of the map's far zoom, the map at its middle. */
export function minimapImage(hf: Heightfield, palette: Uint8Array, size: number): Uint8ClampedArray {
  const out = new Uint32Array(size * size);
  paintRelief(hf, palette, 0, 0, 0, size, out);
  return new Uint8ClampedArray(out.buffer);
}
