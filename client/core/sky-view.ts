// The view from the sky (planning/workstreams/uplink.md, View): the engine's own camera straight down over a centre, its
// picture `ground` metres of ground high (render/sat-eye.ts). This is the part of it the first frame holds: the state
// each session keeps, the frame's part that moves it and closes it, where the camera goes, and the stand-in in SCREENS.
// The screen itself, its marks, picking and the pins' menu come late (sky-late.ts), as a device's panel does.
//
// On a Tek helmet the view follows its wearer, who may walk. Past SKY_PAN of ground it may be dragged away and comes back
// on a key; at SKY_PAN or less it stays on the wearer, as the server sends bodies only round the body. A desk's far eye
// (the desk's terminal) opens it with an EyeLink, which says where the server holds the eye.

import { chunkAt } from "../../shared/coords.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import type { Camera } from "./render/camera.ts";
import { daylight } from "./render/laser.ts";
import { DOWN, satEye } from "./render/sat-eye.ts";
import type { ClientSession } from "./session.ts";
import type { Screen, ScreenCtx } from "./ui/screen.ts";
import { uplinkOf } from "./uplink.ts";
import { VISOR_ROWS, lookFrame, type Visor, type ViewRow } from "./visor.ts";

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
/** The view's node keys, which its stand-in declares too. */
export const SKY_BANDS = [{ from: 52000, count: 1000 }] as const;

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

/** The most ground the picture may hold: the whole map, a tenth over. */
export function skyMost(hf: Heightfield, aspect: number): number {
  return Math.max(hf.sizeZ, hf.sizeX / Math.max(aspect, 1e-3)) * 1.1;
}

/** What the view's part reads of the sight: the visor, and the worn helmet's optic while it works. */
export interface SkySight {
  readonly visor: Visor;
  readonly visorOptic: unknown;
}

/**
 * A part of the app's frame, after the sight and before the camera is placed: it opens the view when the visor's SAT row is
 * chosen, closes it when the helmet, the signal or the body on foot is lost, eases its zoom, keeps it on its wearer, puts
 * its look on the picture and tells the governor of its jumps (`pause`).
 */
export class SkyPart implements FramePart {
  private row = "";
  private was = false;
  private lastX = 0;
  private lastZ = 0;
  private sent = -Infinity;
  private sentX = 0;
  private sentZ = 0;
  private sentGround = 0;

  private readonly sight: SkySight;
  private readonly pause: () => void;

  constructor(sight: SkySight, pause: () => void) {
    this.sight = sight;
    this.pause = pause;
  }

  step(f: AppFrame): void {
    const s = f.session, v = skyOf(s), visor = this.sight.visor, signal = uplinkOf(s).signal;
    // Choosing SAT asks for the view; losing the signal on that row takes the visor back to its first.
    if (visor.id === "sat" && this.row !== "sat" && visor.up && signal && !v.open) openSky(s);
    if (visor.id === "sat" && !signal && !v.open) visor.row = 0;
    this.row = visor.id;
    if (v.open && !v.link) {
      const why = !f.alive ? "dead" : !signal ? "no signal" : this.sight.visorOptic === null ? "no helmet" : s.driving >= 0 || f.passenger ? "seated" : "";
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

/** The screen's code, once it has come (sky-late.ts). */
export const SKY_CODE: { screen: (() => Screen) | null } = { screen: null };

let asked: Promise<unknown> | null = null;

/** The screen's code, fetched once. A fetch that fails may be asked again. */
export function askSky(): Promise<unknown> {
  return (asked ??= import("./sky-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

/** The view's place in SCREENS until its code has come, when its own screen takes the place. */
export class SkyWaiting implements Screen {
  readonly name = "sky";
  readonly layer = "modal";
  readonly bands = SKY_BANDS;

  isOpen(): boolean {
    return false;
  }

  close(): void {}

  build(): void {}

  absorb(c: ScreenCtx): void {
    const make = SKY_CODE.screen;
    if (make) (c.screens as Screen[])[c.screens.indexOf(this)] = make();
  }
}
