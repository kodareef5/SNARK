// What each screen on a prop shows (render/screens.ts finds them): its type's state from OWN_SCREEN, worked out for each
// screen at its own place in its channel, and the pictures it needs. Pictures are layers of one array on the card, the
// least lately used given up first. Images and clips' posters are fetched and decoded in the page (FaceHost); at most
// two clips play at once, for the nearest screens that show one, and the rest show their posters. Nothing is fetched
// until a screen is in reach, and no clip until the map's art has come. A miss is asked for again later, and a picture
// that stalls or is no longer wanted frees its place. Every rule is here; the page's elements are behind FaceHost
// (client/shell/screen-faces.ts).

import { SEATED_HIPS } from "../../../shared/anim/desk.ts";
import { emoteOf } from "../../../shared/anim/emotes.ts";
import { EMOTE_ID_BITS } from "../../../shared/anim/pose.ts";
import type { SeatFacet } from "../../../shared/content/kinds/structures.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { COLOUR_PARTS, SCREENS, trackColour, type Channel, type Clip } from "../../../shared/video/clip.ts";
import { SOURCE_CHANNEL, channelKey, sourceKey, sourceMode } from "../../../shared/video/source.ts";
import { faceAspect, type ScreenFace } from "../../../shared/video/face.ts";
import { channelAtOffset, heldFor, roundMs, type Timed } from "../../../shared/video/programme.ts";
import { NO_CHANNEL, NO_CLIP, SCREEN_FILL, SCREEN_ONCE, manifestPath, type ScreenState } from "../../../shared/video/screen.ts";
import { SCREENS_DECODING, SCREENS_DRAWN, SCREENS_MANY, SCREENS_NEAREST, SCREENS_UPLOADING } from "../governor.ts";
import { FACE_HIGH, FACE_LEVELS, FACE_WIDE, MAX_FACES, MAX_FACE_UPLOADS, type FramePacket } from "../render/packet.ts";
import { pictureCrop } from "../render/picture-crop.ts";
import { PictureLayers, PictureLoads } from "../render/picture-layers.ts";
import { faceLevel, type FaceList, type FaceShow } from "../render/screens.ts";
import type { OwnBody } from "../render/scene.ts";
import type { RemoteSample } from "../session.ts";
import type { VideoLike } from "./player.ts";
import { DRIFT_SEEK, WAIT_FOR_ART, base64Bytes, mustSeek, syncRate } from "./sync.ts";

/** The page, as the screens on props need it. */
export interface FaceHost {
  json(path: string): Promise<unknown>;
  /** An image from our own server, decoded away from the page's thread at `width` by `height`, whatever its own size. */
  image(path: string, width: number, height: number): Promise<unknown>;
  /** Stops fetching the picture at `path`, which is no longer wanted. */
  drop?(path: string): void;
  /** A new element: muted, inline, fetching nothing, hidden in the page. */
  video(): VideoLike;
  /** Whether the page is shown. */
  visible(): boolean;
}

/** Milliseconds a change of picture takes. */
export const WIPE_MS = 1200;
/** Pictures put on the card a frame: one, since a picture and its levels took 0.2 to 0.35 ms of an RTX 4070. */
export const PICTURES_A_FRAME = 1;
/** Pictures fetched at once, and seconds after which one that has not come is given up and its place freed. */
export const MAX_LOADS = 3;
export const LOAD_GIVES_UP = 15;
/** Seconds after which a picture or clip that failed is asked for again. */
export const FAILED_WAIT = 30;
/** Seconds after a missed manifest before it is asked for again, doubled after each miss up to the most. */
export const MANIFEST_RETRY = 2;
export const MANIFEST_RETRY_MOST = 60;
/** The most clips played at once for these screens. */
export const MAX_VIDEOS = 2;
/**
 * The level of its picture past which a screen gets no clip: one seen smaller shows its poster. A clip's frame is put in
 * its layer with as few levels as the screen reads, VIDEO_LEVELS at most: each level made is a draw on the card.
 */
export const VIDEO_LOD = 2;
export const VIDEO_LEVELS = 3;
/** How much nearer a screen counts while it has an element, so two screens about as near do not take it in turns. */
export const HOLD_MARGIN = 1.25;
/** Seconds with no screen drawn after which the pictures' array is let go. */
export const IDLE_AFTER = 30;
/** HAVE_CURRENT_DATA: the element has a frame to show. */
const HAVE_FRAME = 2;

/** An item of the library as the faces need it. */
export interface FaceItem {
  readonly id: string;
  readonly file: string;
  readonly poster: string;
  readonly pictureKey: string;
  readonly aspect: number;
  readonly seconds: number;
  readonly image: boolean;
  readonly track: Uint8Array;
}

/** The manifest as the faces read it: its items by their number, the channels, and each channel's round in ms. */
export interface FaceLibrary {
  readonly items: readonly (FaceItem | null)[];
  readonly channels: readonly Channel[];
  readonly timed: ReadonlyMap<string, Timed>;
  readonly index: ReadonlyMap<string, number>;
  readonly byKey: ReadonlyMap<number, number>;
  readonly rounds: readonly number[];
}

/** The library of a manifest, or null where it is not one. An item that cannot be shown keeps its number as null. */
export function readLibrary(json: unknown): FaceLibrary | null {
  const m = json as { clips?: unknown; channels?: unknown } | null;
  if (!m || !Array.isArray(m.clips)) return null;
  const timed = new Map<string, Timed>(), index = new Map<string, number>();
  const items = m.clips.map((c: Partial<Clip> | null, i: number): FaceItem | null => {
    const image = c?.kind === "image";
    if (!c || typeof c.id !== "string" || typeof c.poster !== "string" || typeof c.file !== "string" || !(Number(c.width) > 0) || !(Number(c.height) > 0) || (!image && !(Number(c.seconds) > 0))) return null;
    timed.set(c.id, { id: c.id, seconds: image ? 0 : Number(c.seconds), image });
    index.set(c.id, i);
    return { id: c.id, file: c.file, poster: c.poster, pictureKey: "i" + (image ? c.file : c.poster), aspect: Number(c.width) / Number(c.height), seconds: image ? 0 : Number(c.seconds), image, track: base64Bytes(typeof c.colours === "string" ? c.colours : "") };
  });
  const channels = Array.isArray(m.channels) ? (m.channels as Channel[]).filter((c) => c && typeof c.name === "string" && Array.isArray(c.items) && Number.isFinite(c.epoch)) : [];
  const byKey = new Map<number, number>();
  channels.forEach((c, i) => {
    const key = channelKey(c.name);
    byKey.set(key, byKey.has(key) ? -1 : i);
  });
  return { items, channels, timed, index, byKey, rounds: channels.map((c) => roundMs(c, timed)) };
}

/** A share from 0 to 1 a screen's ref hashes to, the same on every client: how far ahead in its channel it is. */
export function refShare(ref: number): number {
  let h = Math.imul((ref >>> 0) ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** The wall time (ms) a type's channel is at on the world's `tick`, from its epoch as a wall time and as a tick. */
export const channelWall = (channelEpoch: number, epochTick: number, tick: number): number => channelEpoch + ((tick - epochTick) / TICK_RATE) * 1000;

/** What one screen shows, kept while its type's state and its item hold. */
interface Showing {
  type: number;
  tuned: number;
  source: number;
  key: number;
  item: number;
  /** When its item began on it and when it ends: wall ms in a channel, ticks while every screen plays one item. */
  from: number;
  until: number;
  before: number;
  changed: number;
  seen: number;
  /** It shows IN_USE_CLIP for someone at its desk. */
  busy: boolean;
}

/** What a screen shows: its item's number in the library or -1 for none, the seconds into it, and the one before. */
export interface Shown {
  item: number;
  seconds: number;
  before: number;
  wipe: number;
}

/**
 * What every screen of each type shows, by its ref: each type's state worked out once a change, each screen's item
 * once an item. A screen first seen shows its item at once; one whose item changes wipes from the one before.
 */
/** What a desk's laptop shows while someone sits at it: the Parcel Weather console (assets/source/core/screens). */
export const IN_USE_CLIP = "b4d8bad22f319a0e";

export class Programme {
  /** Tuned sets share the channel's stream. Every other screen has its own. */
  streamRef = 0;
  private readonly shows = new Map<number, Showing>();
  private readonly keys = new Float64Array(SCREENS.length);
  private readonly was: ScreenState[] = [];
  private library: FaceLibrary | null = null;
  private frame = 0;

  /** At the start of a frame: each type's state, a new key for each that has changed. */
  begin(states: readonly ScreenState[], library: FaceLibrary | null): void {
    this.frame++;
    const fresh = library !== this.library;
    this.library = library;
    for (let i = 0; i < SCREENS.length; i++) {
      const s = states[i], w = (this.was[i] ??= { manifest: "", show: 0, flags: 0, clip: NO_CLIP, start: 0, next: NO_CLIP, scene: -1, channel: NO_CHANNEL, epoch: 0, wall: 0 });
      const once = s ? s.flags & SCREEN_ONCE : 0;
      if (fresh || !s || s.manifest !== w.manifest || once !== (w.flags & SCREEN_ONCE) || s.channel !== w.channel || s.epoch !== w.epoch || s.wall !== w.wall || (once !== 0 && (s.clip !== w.clip || s.start !== w.start))) {
        this.keys[i]!++;
        if (s) Object.assign(w, s);
        else w.manifest = "";
      }
    }
    // Screens not seen for a while are forgotten.
    if (this.frame % 600 === 0) for (const ref of this.shows.keys()) if (this.frame - this.shows.get(ref)!.seen > 600) this.shows.delete(ref);
  }

  /**
   * What screen `ref` of type `type` (its place in SCREENS) shows on `tick`, `now` ms of the page's clock, into `out`. A
   * desk someone sits at (`busy`) shows IN_USE_CLIP where the library has it, and its programme again once they get up.
   */
  at(ref: number, type: number, states: readonly ScreenState[], tick: number, now: number, out: Shown, busy = false, source = 0): Shown {
    const s = states[type], lib = this.library, key = this.keys[type]!;
    let sh = this.shows.get(ref);
    const first = !sh;
    sh ??= { type, tuned: -1, source: 0, key: -1, item: -1, from: 0, until: -Infinity, before: -1, changed: -Infinity, seen: 0, busy: false };
    sh.seen = this.frame;
    const use = busy && lib ? (lib.index.get(IN_USE_CLIP) ?? -1) : -1;
    if (sh.type !== type || sh.source !== source || (sh.busy && use < 0)) sh.key = -1;
    if (sh.key !== key) {
      const index = sourceMode(source) === SOURCE_CHANNEL ? (lib?.byKey.get(sourceKey(source)) ?? -1) : -1;
      sh.tuned = index >= 0 && lib!.channels[index]!.type === SCREENS[type] ? index : -1;
      sh.type = type;
      sh.source = source;
    }
    sh.busy = use >= 0;
    let item = sh.item, from = sh.from, until = sh.until, time = 0;
    const picked = sh.tuned, tuned = picked >= 0;
    this.streamRef = tuned ? -2 - picked : ref;
    const once = !tuned && !!s && (s.flags & SCREEN_ONCE) !== 0;
    const index = tuned ? picked : s?.channel ?? NO_CHANNEL;
    const channel = lib?.channels[index] ?? null;
    if (use >= 0) {
      item = use;
      from = 0;
      until = Infinity;
    } else if (!s || !lib || (!once && !channel)) {
      item = -1;
      until = Infinity;
    } else if (once) {
      time = tick;
      if (sh.key !== key) {
        item = s.clip !== NO_CLIP && lib.items[s.clip] ? s.clip : -1;
        from = s.start;
        until = Infinity;
      }
    } else {
      time = tuned ? channelWall(0, s.wall, tick) : channelWall(channel!.epoch, s.epoch, tick);
      if (sh.key !== key || time < from || time >= until) {
        const p = channelAtOffset(channel!, lib.timed, time, tuned ? 0 : refShare(ref) * lib.rounds[index]!);
        const at = p ? (lib.index.get(p.clip) ?? -1) : -1, it = at >= 0 ? lib.items[at] : null;
        item = it ? at : -1;
        from = p ? p.start : time;
        until = p && it ? p.start + heldFor(lib.timed.get(it.id)!, channel) * 1000 : Infinity;
      }
    }
    sh.key = key;
    if (item !== sh.item) {
      sh.before = first ? -1 : sh.item;
      sh.changed = first ? -Infinity : now;
      sh.item = item;
    }
    sh.from = from;
    sh.until = until;
    if (first) this.shows.set(ref, sh);
    out.item = item;
    out.before = sh.before;
    out.wipe = Math.min(1, Math.max(0, (now - sh.changed) / WIPE_MS));
    out.seconds = item < 0 || use >= 0 ? 0 : once ? (time - from) / TICK_RATE : (time - from) / 1000;
    return out;
  }
}

/** The layers of the pictures' array (render/picture-layers.ts), a layer waiting for its picture kept LOAD_GIVES_UP. */
export class FaceLayers extends PictureLayers {
  constructor() {
    super(LOAD_GIVES_UP * 1000);
  }
}

/** A clip's element: which screen and file it plays, and what of it the card holds. */
interface Slot {
  readonly el: VideoLike;
  ref: number;
  /** The file it holds, "" for none. */
  file: string;
  /** The file whose frame its layer holds, "" for none. */
  shown: string;
  fresh: boolean;
  layerFrame: number;
  layer: number;
  uploadedAt: number;
  uploadedTime: number;
  starting: boolean;
  loads: number;
  /** Whether it was given a screen this frame. */
  wanted: boolean;
}

/** What the screens on props are told each frame. */
export interface FaceView {
  readonly states: readonly ScreenState[];
  /** The render clock, in world ticks, and the page's clock, in ms. */
  readonly tick: number;
  readonly now: number;
  /** The client's option "Video on screens". */
  readonly option: boolean;
  /** Radians a pixel of the view spans. */
  readonly pixel: number;
  /** The tier's (tiers.ts `screens`): how many are drawn, the layers, the clips played at once and their frames a second. */
  readonly count: number;
  readonly layers: number;
  readonly video: number;
  readonly fps: number;
  /** No map art is coming or waiting this frame (assets/residency.ts). */
  readonly artIdle: boolean;
  /** Each kind's desk chair, and the bodies seen this frame: a desk's laptop shows that it is in use while someone sits there. */
  readonly seats?: readonly (SeatFacet | null)[];
  readonly remote?: RemoteSample | null;
  readonly own?: OwnBody | null;
}

/** How near a body's feet are to where a desk's chair seats one, in metres, to count as sitting there. */
const SEAT_NEAR = 0.3;
const sitting = (emote: number): boolean => emoteOf(emote)?.chain?.family === "desk";

/** Per face of `list`, 1 where its kind has a chair and one of `feet` (x, z pairs) is where it seats one, else 0. */
export function seatsTaken(list: FaceList, seats: readonly (SeatFacet | null)[], feet: readonly number[], out: Uint8Array): void {
  out.fill(0);
  if (feet.length === 0) return;
  for (let i = 0; i < list.count; i++) {
    const seat = seats[list.kind[i]!];
    if (!seat) continue;
    // Where the feet of one sitting are, in the desk's frame and then the world's.
    const lx = seat.at[0] + SEATED_HIPS[0], lz = seat.at[2] + SEATED_HIPS[2], s = Math.sin(list.yaw[i]!), c = Math.cos(list.yaw[i]!);
    const x = list.x[i]! + lx * c + lz * s, z = list.z[i]! - lx * s + lz * c;
    for (let k = 0; k < feet.length; k += 2) if (Math.hypot(feet[k]! - x, feet[k + 1]! - z) < SEAT_NEAR) out[i] = 1;
  }
}

/** The feet, x and z, of the bodies `v` saw at a desk's chain, into `out`. */
function sitters(v: FaceView, out: number[]): number[] {
  out.length = 0;
  const r = v.remote, own = v.own;
  if (r) for (let k = 0; k < r.count; k++) if (sitting(r.emote[k]! & ((1 << EMOTE_ID_BITS) - 1))) out.push(r.x[k]!, r.z[k]!);
  if (own && sitting(own.state.emote)) out.push(own.x, own.z);
  return out;
}

/** The video key of slot `k`: its layer holds that element's frames. */
const videoKey = (k: number): string => `v${k}`;

export class FaceScreens {
  /** What the screens took this frame, as the governor's SCREENS_ bits: what each of its screen steps could take. */
  mask = 0;
  /** The feet of the bodies at a desk this frame, and per face of the list 1 while someone sits at its desk. */
  private readonly feet: number[] = [];
  private readonly busy = new Uint8Array(MAX_FACES);
  /** Whether a screen is in reach, so that the page's side is wanted. */
  wanted = false;
  readonly layers = new FaceLayers();
  /** The pictures asked of the page and come from it, for the layers. */
  private readonly loads = new PictureLoads<unknown>(this.layers, MAX_LOADS, FAILED_WAIT * 1000);
  readonly programme = new Programme();
  /** Per face of the list this frame, what it shows. */
  readonly shows: FaceShow[] = [];
  private host: FaceHost | null = null;
  /** The manifest wanted, the one asked for and when, and when it may be asked again after a miss. */
  private manifestId = "";
  private manifestSince = 0;
  private asking = "";
  private askedAt = -Infinity;
  private retryAt = -Infinity;
  private retryMs = MANIFEST_RETRY * 1000;
  private library: FaceLibrary | null = null;
  private readonly slots: Slot[] = [];
  /** Clips that failed, and the page's clock (ms) until which they are not asked for again. */
  private readonly failed = new Map<string, number>();
  private frame = 0;
  private now = 0;
  private lastDrawn = -Infinity;
  /** Whether the map's art has let a clip start (WAIT_FOR_ART), and when a clip was first wanted, in ms, or -1. */
  private settled = false;
  private wantedAt = -1;
  private readonly shown: Shown = { item: -1, seconds: 0, before: -1, wipe: 1 };
  /** What each face of the list shows this frame (Shown), by its place. */
  private readonly stream = new Float64Array(MAX_FACES);
  private readonly item = new Int32Array(MAX_FACES);
  private readonly seconds = new Float64Array(MAX_FACES);
  private readonly before = new Int32Array(MAX_FACES);
  private readonly wipe = new Float64Array(MAX_FACES);
  /** The level each face's picture is read at, for those showing a clip. */
  private readonly lod = new Float64Array(MAX_FACES);
  /** The faces chosen to play their clips this frame, by their place in the list, how near each counts, and its slot. */
  private readonly pick = new Int32Array(MAX_VIDEOS);
  private readonly pickNear = new Float64Array(MAX_VIDEOS);
  private readonly pickSlot = new Int32Array(MAX_VIDEOS);
  private readonly crop = new Float64Array(4);
  private readonly colour = [0, 0, 0];

  constructor() {
    for (let i = 0; i < MAX_FACES; i++) this.shows.push({ layer: -1, before: -1, wipe: 1, crop: new Float64Array(4), cropBefore: new Float64Array(4), mean: 0, meanBefore: 0, top: 0, topBefore: 0 });
  }

  /** The page's side, once it has come. */
  attach(host: FaceHost | null): void {
    this.host = host;
    this.loads.host = host;
  }

  /** The library, for a test. */
  get held(): FaceLibrary | null {
    return this.library;
  }

  /**
   * One frame: what each of the first `v.count` faces of `list` shows, into `shows`, the clips played for the nearest,
   * and the pictures for the card put in `p`. `faces` gives each kind's face.
   */
  step(list: FaceList, faces: readonly (ScreenFace | null)[], v: FaceView, p: FramePacket): void {
    this.frame++;
    this.now = v.now;
    this.wanted = list.count > 0;
    seatsTaken(list, v.seats ?? [], sitters(v, this.feet), this.busy);
    const host = this.host, drawn = Math.min(list.count, v.count);
    const visible = host ? host.visible() : false;
    this.mask = (list.count > 0 ? SCREENS_DRAWN : 0) | (list.seen > SCREENS_NEAREST ? SCREENS_MANY : 0);
    if (drawn > 0) this.lastDrawn = v.now;
    // The array is let go a while after the last screen was drawn, and made again at the tier's size.
    const layers = v.now - this.lastDrawn < IDLE_AFTER * 1000 ? v.layers : 0;
    if (layers !== this.layers.size) {
      this.layers.resize(layers);
      this.loads.clear();
      for (const slot of this.slots) slot.shown = "";
    }
    p.faceLayers = layers;
    this.loads.sweep(this.frame, v.now);
    let id = this.manifestId;
    if (list.count > 0) {
      id = "";
      for (let i = 1; i < v.states.length && !id; i++) id = v.states[i]?.manifest ?? "";
    }
    if (id !== this.manifestId) {
      this.manifestId = id;
      this.manifestSince = v.now;
      this.library = null;
      this.retryAt = -Infinity;
      this.retryMs = MANIFEST_RETRY * 1000;
      this.failed.clear();
      this.loads.forget();
    }
    if (host && id && list.count > 0 && !this.library && v.now >= this.retryAt && (this.asking !== id || v.now - this.askedAt > LOAD_GIVES_UP * 1000)) this.fetchManifest(host, id, v.now);
    const lib = this.library;
    this.programme.begin(v.states, lib);
    // The nearest screens showing a clip are chosen for the elements, as many as the tier plays; one that has an
    // element counts as nearer than it is, so two screens about as near do not take it in turns.
    const videos = v.option && visible && host ? Math.min(MAX_VIDEOS, v.video) : 0;
    let picked = 0;
    for (let i = 0; i < list.count; i++) {
      const shown = this.programme.at(list.ref[i]!, list.type[i]!, v.states, v.tick, v.now, this.shown, this.busy[i] === 1, list.source[i]!);
      this.stream[i] = this.programme.streamRef;
      this.item[i] = shown.item;
      this.seconds[i] = shown.seconds;
      this.before[i] = shown.before;
      this.wipe[i] = shown.wipe;
      const it = shown.item >= 0 && lib ? lib.items[shown.item] : null;
      if (!it || it.image || this.dead(it.file)) continue;
      if (v.option && visible) this.mask |= SCREENS_DECODING | SCREENS_UPLOADING;
      const face = faces[list.kind[i]!]!;
      pictureCrop(it.aspect, faceAspect(face), this.fills(v.states, list.type[i]!), this.crop);
      this.lod[i] = faceLevel(face, this.crop, list.distance[i]! * v.pixel);
      if (i >= drawn || videos === 0 || this.lod[i]! > VIDEO_LOD) continue;
      const near = list.distance[i]! / (this.slotOf(this.stream[i]!, it.file) >= 0 ? HOLD_MARGIN : 1);
      if (this.stream[i]! < 0) {
        let shared = false;
        for (let j = 0; j < picked; j++) if (this.stream[this.pick[j]!] === this.stream[i]) shared = true;
        if (shared) continue;
      }
      let at = picked;
      while (at > 0 && this.pickNear[at - 1]! > near) at--;
      if (at >= videos) continue;
      for (let n = Math.min(picked, videos - 1); n > at; n--) {
        this.pick[n] = this.pick[n - 1]!;
        this.pickNear[n] = this.pickNear[n - 1]!;
      }
      this.pick[at] = i;
      this.pickNear[at] = near;
      picked = Math.min(picked + 1, videos);
    }
    // A map's art comes before its clips: none starts until the art has stopped coming or a clip has waited long enough.
    if (picked > 0 && this.wantedAt < 0) this.wantedAt = v.now;
    if (picked > 0) this.settled ||= v.artIdle || v.now - this.wantedAt >= WAIT_FOR_ART;
    if (!this.settled) picked = 0;
    this.give(picked, lib!);
    // While a new manifest comes, the clips are paused, not let go: an item the edit left alone goes on.
    this.rest(!lib && !!id && v.now - this.manifestSince <= LOAD_GIVES_UP * 1000);
    // Pictures come since the last frame go to the card, as many as a frame takes.
    p.faceUploads = 0;
    for (let c = p.faceUploads < PICTURES_A_FRAME ? this.loads.next() : null; c; c = p.faceUploads < PICTURES_A_FRAME ? this.loads.next() : null) this.upload(p, c.layer, c.source, false, FACE_WIDE, FACE_HIGH, FACE_LEVELS);
    for (let i = 0; i < drawn; i++) this.show(list, i, faces[list.kind[i]!]!, v, p);
  }

  /** Whether type `type`'s pictures fill their faces (SCREEN_FILL) or fit them whole. */
  private fills(states: readonly ScreenState[], type: number): boolean {
    const s = states[type];
    return !s || (s.flags & SCREEN_FILL) !== 0;
  }

  /** Whether `file` failed lately and is not asked for again yet. */
  private dead(file: string): boolean {
    const until = this.failed.get(file);
    return until !== undefined && this.now < until;
  }

  /** `file` failed: it is not asked for again for FAILED_WAIT. */
  private fail(file: string): void {
    this.failed.set(file, this.now + FAILED_WAIT * 1000);
  }

  /** The slot playing `file` for screen `ref`, or -1. */
  private slotOf(ref: number, file: string): number {
    for (let k = 0; k < this.slots.length; k++) if (this.slots[k]!.ref === ref && this.slots[k]!.file === file) return k;
    return -1;
  }

  /** The chosen screens get their elements: those that have one keep it, then the rest take the free ones, and each plays. */
  private give(picked: number, lib: FaceLibrary): void {
    for (const slot of this.slots) slot.wanted = false;
    for (let n = 0; n < picked; n++) {
      const i = this.pick[n]!, k = this.slotOf(this.stream[i]!, lib.items[this.item[i]!]!.file);
      this.pickSlot[n] = k;
      if (k >= 0) this.slots[k]!.wanted = true;
    }
    for (let n = 0; n < picked; n++) {
      const i = this.pick[n]!, it = lib.items[this.item[i]!]!;
      let k = this.pickSlot[n]!;
      if (k < 0) {
        k = this.slots.findIndex((s) => !s.wanted && !s.file);
        if (k < 0) k = this.slots.findIndex((s) => !s.wanted);
        if (k < 0 && this.slots.length < MAX_VIDEOS && this.host) {
          this.slots.push({ el: this.host.video(), ref: -1, file: "", shown: "", fresh: false, layerFrame: -1, layer: -1, uploadedAt: -Infinity, uploadedTime: -1, starting: false, loads: 0, wanted: false });
          k = this.slots.length - 1;
        }
        if (k < 0) continue;
        this.load(this.slots[k]!, this.stream[i]!, it);
      }
      this.slots[k]!.wanted = true;
      this.play(this.slots[k]!, it, this.seconds[i]!);
    }
  }

  /** What face `i` shows: its picture's layer, asked for where the card has none, and the one before while it wipes. */
  private show(list: FaceList, i: number, face: ScreenFace, v: FaceView, p: FramePacket): void {
    const out = this.shows[i]!, lib = this.library, aspect = faceAspect(face), item = this.item[i]!, before = this.before[i]!;
    const it = item >= 0 && lib ? lib.items[item] : null, fill = this.fills(v.states, list.type[i]!);
    out.layer = it ? this.layerOf(this.stream[i]!, it, this.lod[i]!, v, p) : -1;
    out.top = out.layer >= 0 ? this.layers.top[out.layer]! : 0;
    out.mean = it ? this.meanOf(it, this.seconds[i]!) : 0;
    pictureCrop(it ? it.aspect : 1, aspect, fill, out.crop);
    out.wipe = this.wipe[i]!;
    // The picture before is shown where the card still holds it, and its mean colour where it does not; dark where there was none.
    const was = out.wipe < 1 && before >= 0 && lib ? lib.items[before] : null;
    out.before = was ? this.resident(was.pictureKey) : -1;
    out.topBefore = out.before >= 0 ? this.layers.top[out.before]! : 0;
    out.meanBefore = was ? this.meanOf(was, was.seconds) : 0;
    pictureCrop(was ? was.aspect : 1, aspect, fill, out.cropBefore);
  }

  /** The layer item `it` of screen `ref` shows: its clip's frames where an element plays it for it, else its picture. */
  private layerOf(ref: number, it: FaceItem, lod: number, v: FaceView, p: FramePacket): number {
    if (!it.image) {
      const k = this.slotOf(ref, it.file), slot = k >= 0 ? this.slots[k]! : null;
      if (slot && slot.wanted) {
        if (slot.layerFrame === this.frame) return slot.layer;
        const key = videoKey(k);
        let layer = this.layers.find(key, this.frame);
        if (layer < 0) layer = this.layers.take(key, this.frame, v.now);
        if (layer >= 0) this.videoFrame(slot, layer, lod, v, p);
        slot.layerFrame = this.frame;
        slot.layer = slot.shown === it.file && this.layers.holds(layer) ? layer : this.picture(it, v.now);
        return slot.layer;
      }
    }
    return this.picture(it, v.now);
  }

  /** Puts slot `slot`'s frame in `layer` where it is new and the frames a second allow. */
  private videoFrame(slot: Slot, layer: number, lod: number, v: FaceView, p: FramePacket): void {
    const el = slot.el;
    if (el.readyState < HAVE_FRAME || el.videoWidth <= 0 || v.fps <= 0 || p.faceUploads >= MAX_FACE_UPLOADS) return;
    const moved = slot.fresh || (!el.requestVideoFrameCallback && el.currentTime !== slot.uploadedTime);
    if (!moved || v.now - slot.uploadedAt < 1000 / v.fps - 2) return;
    this.upload(p, layer, el, true, el.videoWidth, el.videoHeight, slot.ref < 0 ? VIDEO_LEVELS : Math.min(VIDEO_LEVELS, Math.max(1, 1 + Math.ceil(lod))));
    slot.shown = slot.file;
    slot.fresh = false;
    slot.uploadedAt = v.now;
    slot.uploadedTime = el.currentTime;
  }

  /** The layer holding this picture key, or -1. */
  private resident(key: string): number {
    const k = this.layers.find(key, this.frame);
    return this.layers.holds(k) ? k : -1;
  }

  /** The layer holding the item’s still or poster. A missing picture is requested once. */
  private picture(it: FaceItem, now: number): number {
    return this.loads.want(it.pictureKey, it.image ? it.file : it.poster, FACE_WIDE, FACE_HIGH, this.frame, now);
  }

  private upload(p: FramePacket, layer: number, source: unknown, video: boolean, width: number, height: number, made: number): void {
    const n = p.faceUploads++;
    p.faceMade[n] = made;
    p.faceLayer[n] = layer;
    p.faceSource[n] = source;
    p.faceVideo[n] = video ? 1 : 0;
    p.faceWidth[n] = width;
    p.faceHeight[n] = height;
    this.layers.filled(layer, made - 1);
  }

  /** An item's mean colour at `seconds`, as sRGB bytes in a word. */
  private meanOf(it: FaceItem, seconds: number): number {
    const c = this.colour;
    if (it.track.length < 3 * COLOUR_PARTS) return 0;
    trackColour(it.track, seconds, 0, c);
    return (Math.round(c[0]! * 255) | (Math.round(c[1]! * 255) << 8) | (Math.round(c[2]! * 255) << 16) | (255 << 24)) >>> 0;
  }

  /** Asks for manifest `id`; a miss waits MANIFEST_RETRY, twice as long after each miss to MANIFEST_RETRY_MOST. */
  private fetchManifest(host: FaceHost, id: string, now: number): void {
    this.asking = id;
    this.askedAt = now;
    const miss = (): void => {
      if (this.asking === id) this.asking = "";
      if (this.manifestId !== id || this.library) return;
      this.retryAt = this.now + this.retryMs;
      this.retryMs = Math.min(this.retryMs * 2, MANIFEST_RETRY_MOST * 1000);
    };
    host.json(manifestPath(id)).then((json) => {
      const lib = readLibrary(json);
      if (!lib) return miss();
      if (this.asking === id) this.asking = "";
      if (this.manifestId !== id || this.library) return;
      this.library = lib;
      this.retryMs = MANIFEST_RETRY * 1000;
    }, miss);
  }

  /** Plays the clip of `it` in `slot`, `seconds` into it. */
  private play(slot: Slot, it: FaceItem, seconds: number): void {
    const el = slot.el;
    if (el.error) {
      this.fail(it.file);
      return;
    }
    // Before its start it waits on its first frame; past its end it holds its last.
    if (seconds < 0 || seconds >= it.seconds) {
      if (!el.paused) el.pause();
      const hold = seconds < 0 ? 0 : it.seconds;
      if (el.readyState >= 1 && !el.seeking && Math.abs(el.currentTime - hold) > DRIFT_SEEK) el.currentTime = hold;
      return;
    }
    // Chosen to play, it may buffer ahead.
    if (el.preload !== "auto") el.preload = "auto";
    if (el.readyState >= 1 && !el.seeking) {
      const drift = seconds - el.currentTime;
      if (mustSeek(drift)) {
        if (el.fastSeek) el.fastSeek(seconds);
        else el.currentTime = seconds;
      } else el.playbackRate = syncRate(drift);
    }
    if (el.paused && !slot.starting) {
      slot.starting = true;
      const file = it.file;
      el.play().then(() => void (slot.starting = false), (e: { name?: string } | null) => {
        slot.starting = false;
        if (e?.name !== "AbortError") this.fail(file);
      });
    }
  }

  /** Loads `it`'s file into `slot` for screen `ref`, fetching no more than its size and first frame until it plays. */
  private load(slot: Slot, ref: number, it: FaceItem): void {
    const el = slot.el;
    slot.ref = ref;
    slot.file = it.file;
    slot.shown = "";
    slot.fresh = false;
    slot.uploadedAt = -Infinity;
    slot.uploadedTime = -1;
    slot.starting = false;
    el.preload = "metadata";
    el.src = it.file;
    const loads = ++slot.loads;
    const frame = (): void => {
      if (slot.loads !== loads) return;
      slot.fresh = true;
      el.requestVideoFrameCallback?.(frame);
    };
    el.requestVideoFrameCallback?.(frame);
  }

  /** Every slot not given a screen is paused and, unless it is to `keep` its stream, lets it go, so nothing goes on downloading. */
  private rest(keep: boolean): void {
    for (const slot of this.slots) {
      if (slot.wanted) continue;
      if (!slot.el.paused) slot.el.pause();
      if (!slot.file || keep) continue;
      slot.file = slot.shown = "";
      slot.ref = -1;
      slot.loads++;
      slot.el.preload = "none";
      slot.el.removeAttribute("src");
      slot.el.load();
    }
  }

  /** How many elements hold a stream, for a test and the gates. */
  get decoding(): number {
    let n = 0;
    for (const slot of this.slots) if (slot.file) n++;
    return n;
  }
}
