// The view from the sky (planning/workstreams/uplink.md, View): the engine's own camera straight down over a centre, its
// picture `ground` metres of ground high (render/sat-eye.ts). This is its state for each session, the frame's part that
// moves it and closes it, and where the camera goes. It comes late, with its screen (sky-late.ts); the first frame holds
// only its stand-ins (sky-load.ts), which this file fills on import.
//
// On a Tek helmet the view follows its wearer, who may walk. Past SKY_PAN of ground it may be dragged away and comes back
// on a key; at SKY_PAN or less it stays on the wearer, as the server sends bodies only round the body. A desk's far eye
// (the desk's terminal) opens it with an EyeLink, which says where the server holds the eye.

import { CHUNK_SIZE, chunkAt } from "../../shared/coords.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import type { Centre } from "./map-want.ts";
import type { Camera } from "./render/camera.ts";
import { daylight } from "./render/laser.ts";
import { DOWN, satEye } from "./render/sat-eye.ts";
import type { ClientSession } from "./session.ts";
import { SKY_CODE, askSky, type SkySight } from "./sky-load.ts";
import { uplinkOf } from "./uplink.ts";
import { VISOR_ROWS, lookFrame, type ViewRow } from "./visor.ts";

/** Metres of ground in the picture's height: where it opens, the least, and a notch of the wheel's step. */
export const SKY_FIRST = 200;
export const SKY_LEAST = 40;
export const SKY_STEP = 1.15;
/** Over this much ground the helmet's view may leave its wearer: the server's square of bodies is 448 m a side. */
export const SKY_PAN = 448;
/** Milliseconds the zoom takes to come most of the way to a notch, and the centre back to the wearer. */
export const SKY_EASE_MS = 120;
export const SKY_BACK_MS = 220;
/** Under this many metres of `height / zoom` the scene's statics and near trees are wanted round the view's centre. */
export const SKY_STATICS = 1500;
/** A centre moved this share of the picture's height in one frame is a jump: the governor counts no frames for a while. */
export const SKY_JUMP = 0.5;
/** The looks V turns: plain, night and heat, the visor's own. */
export const SKY_LOOKS: readonly ViewRow[] = VISOR_ROWS.slice(0, 3);
export { SKY_BANDS, type SkySight } from "./sky-load.ts";

/** A desk's far eye (CMD_EYE): the desk's terminal gives one to `openSky`. */
export interface EyeLink {
  /** Asks the server for the eye over (x, z) with `ground` metres in the picture; 0 for the ground closes it. */
  send(x: number, z: number, ground: number): void;
  /** Where the server holds the eye now, or null while it holds none. */
  held(): { readonly x: number; readonly z: number } | null;
}

/** What a session keeps of its view from the sky. */
export class SkyView {
  /** Asked to open, by the visor's SAT row or a desk, and not yet open. */
  asked = false;
  open = false;
  /** How many times it has opened: the screen starts afresh on a new one. */
  opened = 0;
  /** Opened from a desk, with its far eye; null on a helmet. */
  link: EyeLink | null = null;
  /** The middle of the picture on the ground, the ground it holds now and the ground the wheel asked for. */
  x = 0;
  z = 0;
  ground = SKY_FIRST;
  want = SKY_FIRST;
  /** The middle follows the wearer. */
  follow = true;
  /** The look, a row of SKY_LOOKS. */
  look = 0;
  /** A place the zoom keeps under the pointer: its shares of the picture (-1 for none) and where it is on the ground. */
  anchorU = -1;
  anchorV = -1;
  anchorX = 0;
  anchorZ = 0;
  /** Why it last closed, for whoever opened it: "" when it was closed by hand. */
  why = "";
  /** Grain over the picture, 0 to 1, as a desk's eye waits for its signal. */
  noise = 0;
  /** The frame it was last placed in, which the late screen reads its camera, bodies and world from; null while shut. */
  frame: AppFrame | null = null;

  /** Whether the middle may leave the wearer now: from a desk, or past SKY_PAN of ground. */
  get free(): boolean {
    return this.link !== null || this.ground > SKY_PAN;
  }
}

const views = new WeakMap<ClientSession, SkyView>();

/** The session's view from the sky. */
export function skyOf(s: ClientSession): SkyView {
  let v = views.get(s);
  if (!v) views.set(s, (v = new SkyView()));
  return v;
}

/** Asks for the view: from the helmet with no `link`, or from a desk with its far eye. Its screen's code is fetched. */
export function openSky(s: ClientSession, link: EyeLink | null = null): void {
  const v = skyOf(s);
  v.asked = true;
  v.link = link;
  askSky().catch(() => {});
}

/** Shuts the view, saying why ("" by hand). */
export function closeSky(s: ClientSession, why = ""): void {
  const v = skyOf(s);
  if (v.open && v.link) v.link.send(v.x, v.z, 0);
  v.asked = v.open = false;
  v.why = why;
  v.anchorU = -1;
}

/** The surface seen from above at (x, z): the ground, or water over it. */
export function surfaceAt(hf: Heightfield, x: number, z: number): number {
  return Math.max(hf.heightAt(x, z), hf.waterAt(x, z));
}

/** Places `cam` straight down over the view's middle, north up, for a picture `aspect` wide. */
export function placeSky(cam: Camera, v: SkyView, hf: Heightfield, aspect: number): void {
  const e = satEye(v.ground, aspect);
  cam.x = v.x;
  cam.z = v.z;
  cam.y = surfaceAt(hf, v.x, v.z) + e.height;
  cam.yaw = 0;
  cam.pitch = DOWN;
  cam.roll = 0;
  cam.fovY = e.fovY;
  cam.zoom = e.zoom;
  cam.aspect = aspect;
  cam.nearLimit = Infinity;
}

/**
 * The place on the ground under (u, v) of the picture (0 to 1, v down), into `out` x, y, z: the camera's ray met with the
 * surface under the eye, then with the surface where that lands, twice. Marks are put on the same surface (`surfaceAt`),
 * so a mark picked is the mark drawn.
 */
export function pickSky(cam: Camera, hf: Heightfield, u: number, v: number, out: number[] | Float64Array): void {
  const d = scratch;
  cam.ray(u, v, d);
  const dy = Math.min(-1e-3, d[1]!);
  let y = surfaceAt(hf, cam.x, cam.z), x = cam.x, z = cam.z;
  for (let k = 0; k < 3; k++) {
    const t = (cam.y - y) / -dy;
    x = cam.x + d[0]! * t;
    z = cam.z + d[2]! * t;
    if (k < 2) y = surfaceAt(hf, x, z);
  }
  out[0] = x;
  out[1] = y;
  out[2] = z;
}

const scratch = [0, 0, 0];
const picked = [0, 0, 0];

/** The open view's centre and reach for the map's pages (map-want.ts), or null while it is shut. */
export function skyWant(s: ClientSession, aspect: number): Centre | null {
  const v = skyOf(s);
  if (!v.open) return null;
  return skyCentre(v.x, v.z, v.ground, aspect);
}

/** The map pages a sky picture needs, including its corners and the next chunk. */
export function skyCentre(x: number, z: number, ground: number, aspect: number): Centre {
  // Its picture and a chunk round it: overviews and tops at every height, ground and statics only once it is close
  // enough to draw them.
  const e = satEye(ground, aspect), r = (ground * Math.hypot(1, aspect)) / 2 + CHUNK_SIZE, near = e.height / e.zoom < SKY_STATICS ? r : 0;
  return { x, z, reach: { overview: r, ground: near, statics: near, tops: r }, passing: true };
}

/** The most ground the picture may hold: the whole map, a tenth over. */
export function skyMost(hf: Heightfield, aspect: number): number {
  return Math.max(hf.sizeZ, hf.sizeX / Math.max(aspect, 1e-3)) * 1.1;
}

/**
 * A part of the app's frame, after the sight and before the camera is placed: it opens the view when the visor's SAT row is
 * chosen, closes it when the helmet, the signal or the body on foot is lost, eases its zoom, keeps it on its wearer, puts
 * its look on the picture and tells the governor of its jumps (`pause`).
 */
export class SkyMover implements FramePart {
  private row = "";
  /** The SAT row was raised before the code came (sky-load.ts SkyPart). */
  private asked: boolean;
  private was = false;
  private lastX = 0;
  private lastZ = 0;
  private sent = -Infinity;
  private sentX = 0;
  private sentZ = 0;
  private sentGround = 0;

  private readonly sight: SkySight;
  private readonly pause: () => void;

  constructor(sight: SkySight, pause: () => void, asked = false) {
    this.sight = sight;
    this.pause = pause;
    this.asked = asked;
  }

  step(f: AppFrame): void {
    const s = f.session, v = skyOf(s), visor = this.sight.visor, u = uplinkOf(s), signal = u.signal && u.helmet;
    // Choosing SAT asks for the view; losing the signal on that row takes the visor back to its first.
    if (visor.id === "sat" && (this.row !== "sat" || this.asked) && (visor.up || this.asked) && signal && !v.open && !v.asked) openSky(s);
    this.asked = false;
    if (visor.id === "sat" && !signal && !v.open) visor.row = 0;
    this.row = visor.id;
    if (v.open && !v.link) {
      const why = !f.alive ? "dead" : !u.signal ? "no signal" : !u.helmet ? "no link" : this.sight.visorOptic === null ? "no helmet" : s.driving >= 0 || f.passenger ? "seated" : "";
      if (why !== "") closeSky(s, why);
    }
    if (v.open !== this.was) {
      this.was = v.open;
      this.pause();
      if (!v.open) {
        if (visor.id === "sat") visor.row = 0;
        v.frame = null;
        f.scene.focusX = f.scene.focusZ = NaN;
        s.focusNodes(-1);
        return;
      }
      v.x = this.lastX = f.bx;
      v.z = this.lastZ = f.bz;
      // A desk's eye is asked for afresh each time the view opens.
      [this.sent, this.sentGround] = [-Infinity, 0];
    }
    if (!v.open) return;
    const hf = f.world.hf, tier = f.scene.assets.tier;
    v.want = Math.min(skyMost(hf, f.aspect), Math.max(SKY_LEAST, tier.eyeLeast ?? 0, v.want));
    const was = v.ground, k = 1 - Math.exp(-Math.max(0, Math.min(100, f.dt)) / SKY_EASE_MS);
    v.ground = Math.abs(v.want / was - 1) < 1e-3 ? v.want : Math.exp(Math.log(was) + (Math.log(v.want) - Math.log(was)) * k);
    if (!v.free) v.follow = true;
    const held = v.link?.held() ?? null;
    if (v.follow) {
      // Back on the wearer, or on where the server holds a desk's eye, over a moment; then with it.
      const to = v.link ? held : { x: f.bx, z: f.bz };
      if (to) {
        const back = 1 - Math.exp(-Math.max(0, Math.min(100, f.dt)) / SKY_BACK_MS), off = Math.hypot(to.x - v.x, to.z - v.z);
        if (off < 1 || off > v.ground * 8) { v.x = to.x; v.z = to.z; }
        else { v.x += (to.x - v.x) * back; v.z += (to.z - v.z) * back; }
      }
      v.anchorU = -1;
    } else if (v.anchorU >= 0 && was !== v.ground) {
      // The place the wheel was turned over stays under the pointer: set from the flat picture, then put right on the ground.
      const cam = f.cam;
      v.x = v.anchorX + (v.anchorU - 0.5) * f.aspect * v.ground;
      v.z = v.anchorZ - (0.5 - v.anchorV) * v.ground;
      for (let i = 0; i < 2; i++) {
        placeSky(cam, v, hf, f.aspect);
        pickSky(cam, hf, v.anchorU, v.anchorV, picked);
        v.x += v.anchorX - picked[0]!;
        v.z += v.anchorZ - picked[2]!;
      }
    }
    if (v.ground === v.want) v.anchorU = -1;
    v.x = Math.min(hf.sizeX, Math.max(0, v.x));
    v.z = Math.min(hf.sizeZ, Math.max(0, v.z));
    if (Math.hypot(v.x - this.lastX, v.z - this.lastZ) > v.ground * SKY_JUMP) this.pause();
    this.lastX = v.x;
    this.lastZ = v.z;
    if (v.link) this.tell(v, f.nowMs);
    lookFrame(f.scene.optic, SKY_LOOKS[v.look]!.optic, daylight(f.sky.hour));
    f.scene.optic.grain += v.noise * NOISE_GRAIN;
    // The scene's fine ground and the near trees come round the middle while the picture is close enough to show them.
    const e = satEye(v.ground, f.aspect), close = e.height / e.zoom < SKY_STATICS;
    f.scene.focusX = close ? v.x : NaN;
    f.scene.focusZ = close ? v.z : NaN;
    s.focusNodes(close && s.world ? chunkAt(s.world.dims, v.x, v.z) : -1);
    v.frame = f;
  }

  /** A desk's eye is told where the view is, as it moves a tenth of its picture or zooms, at most five times a second. */
  private tell(v: SkyView, now: number): void {
    const moved = Math.hypot(v.x - this.sentX, v.z - this.sentZ) > v.ground * 0.1 || Math.abs(v.ground / this.sentGround - 1) > 0.1;
    if (!moved || now - this.sent < 200) return;
    [this.sent, this.sentX, this.sentZ, this.sentGround] = [now, v.x, v.z, v.ground];
    v.link!.send(v.x, v.z, v.ground);
  }
}

/** The most grain a desk's eye waiting for its signal lays over the picture. */
const NOISE_GRAIN = 0.35;

SKY_CODE.part = (sight, pause, asked) => new SkyMover(sight, pause, asked);
SKY_CODE.open = (s) => skyOf(s).open;
SKY_CODE.place = (f) => placeSky(f.cam, skyOf(f.session), f.world.hf, f.aspect);
SKY_CODE.want = skyWant;
