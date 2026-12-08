// The posing of a stat sheet's figure (figure-load.ts). The survivor, or the open tame, is a body of its own added before
// the crowd: it stands idle on level ground with an id kept for it, dressed as the sheet's subject is, and the view goes
// round it as the sheet turns it. It is lit by the frame's sky at a fixed noon, its key light coming from beside the view,
// with none of the world's shadows, haze, fires, roof or wet street, so it looks the same by day, by night and indoors.
// Its draws follow the world's (FramePacket.figure), and the shell draws them into a picture of their own
// (client/shell/figure-target.ts). A phone asks for a still: drawn until its art has come and a picture of it has been
// read back, then not again until it changes.

import { AnimState, bodySeed } from "../../../shared/anim/pose.ts";
import { LOOK_BEARD_LENGTH, LOOK_BYTES, LOOK_HAIR_LENGTH } from "../../../shared/anim/look.ts";
import { lengthAt } from "../../../shared/people/hair.ts";
import { youngScale } from "../../../shared/sim/breeding.ts";
import { GEAR_COUNT, GEAR_HELD, GEAR_WORN, WORN_FIELDS, WORN_LENGTH } from "../../../shared/sim/entities.ts";
import { ARMOR_SLOTS, WARDROBE_SLOTS } from "../../../shared/sim/items.ts";
import { FIGURE_SURVIVOR, type FigureAsk } from "../ui/nodes.ts";
import { FIGURE, type FigureCode } from "../figure-load.ts";
import type { ClientSession, RemoteSample } from "../session.ts";
import { Camera } from "./camera.ts";
import type { DrawFn } from "./characters.ts";
import { CAST_AT, FRAME, FRAME_FLOATS, FRAME_SECTIONS, MADE_AT, PASS_NEAR, TRANSIENT_BUFFER, type FigureDraw, type FramePacket } from "./packet.ts";
import { postFrame } from "./post.ts";
import { indexOfId, type Scene } from "./scene.ts";
import { flatLight, skyFrame, theSky } from "./sky.ts";

/** The survivor's figure's id, and the tames' from one past it by kind: ids no entity has. */
export const FIGURE_ID = 0x4ff00000;
/** The hour whose sky lights the figure. */
export const FIGURE_HOUR = 12;
/** Draws kept for the figure from the start of each frame, so that a crowded frame cannot leave it out. */
export const FIGURE_DRAWS = 64;
/** The figure's view: its height in radians, and how far it looks down. */
const FOV = 0.45;
const PITCH = -0.12;
/** How far round from facing the viewer the figure stands at turn 0: the survivor nearly square on, a tame half in profile. */
const SURVIVOR_AROUND = 0.35;
const TAME_AROUND = 0.9;
/** The way the key light comes from, in the view's terms: back toward the eye, up, and from the left. */
const KEY_BACK = 0.6, KEY_UP = 0.75, KEY_LEFT = 0.45;
/** Frames a still is drawn for at most while its art comes, before it settles on what it has. */
const MOST_POSED = 240;
/** The largest picture side, in pixels. */
const MOST_SIDE = 1024;
const NEAR = 1 << PASS_NEAR;
const MADE_FLOATS = FRAME_SECTIONS.find((s) => s.name === "made")!.floats;

function freshImage(): FigureDraw["image"] {
  return { width: 0, height: 0, data: new Uint8ClampedArray(0), version: 0, stamp: -1, smooth: true };
}

/** A scene's figure: whom it shows, dressed how, and how far its still has come. */
class Stage {
  private readonly scene: Scene;
  private readonly st = new AnimState();
  private readonly look = new Uint8Array(LOOK_BYTES);
  private readonly gear = new Uint16Array(GEAR_COUNT);
  private readonly colors = new Uint8Array(6);
  private readonly wardrobe = new Uint32Array(WORN_LENGTH);
  private readonly dyes = new Uint32Array(ARMOR_SLOTS);
  private readonly cam = new Camera();
  private kind = -1;
  private id = FIGURE_ID;
  /** Whom it shows: -1 for the survivor, else the tame's entity id. */
  private who = -1;
  private size = 1;
  private tick = 0;
  private human = false;
  private dressed = false;
  private hasLook = false;
  /** Draws kept this frame, given back at the flush. */
  held = 0;
  /** It is posed this frame, and its draws are to be made. */
  posing = false;
  /** Every draw made so far this frame is at the level it wants, with its materials. */
  private ready = false;
  private short = 0;
  private posed = 0;
  /** What the still shows, and the stamp of the first picture drawn of it whole; -1 until one is. */
  private sig = -1;
  private readyAt = -1;
  private settled = false;
  /** Whom `draw`'s picture is of, as `who`. */
  private subject = Number.NaN;
  private packet: FramePacket | null = null;
  draw: FigureDraw = Stage.drawOf(freshImage());

  constructor(scene: Scene) {
    this.scene = scene;
  }

  private static drawOf(image: FigureDraw["image"]): FigureDraw {
    return { from: 0, to: 0, width: 0, height: 0, triangles: 0, viewProj: new Float32Array(16), frame: new Float32Array(FRAME_FLOATS), sun: new Float32Array(3), light: 0, stamp: 0, image, copyMs: 0 };
  }

  /** The wardrobe and the armour's dyes of the body being added, which is the figure's alone. */
  private readonly wardrobeOf = (_id: number, out: Uint32Array): boolean => {
    if (!this.dressed) return false;
    out.set(this.wardrobe);
    return true;
  };
  private readonly dyeOf = (_id: number, slot: number): number => this.dyes[slot] ?? 0;

  /** Makes the draws of a part of the figure, and notes whether it is drawn as it will be once its art has come. */
  private readonly drawFn: DrawFn = (mesh, lod, first, count, flags, layer, standIn, hide, made) => {
    const p = this.packet!, put = this.scene.put, assets = this.scene.assets, n = p.drawCount;
    put.draw(mesh, lod, TRANSIENT_BUFFER, first, count, standIn, 0, 0, flags, NEAR, 0, layer, lod, 1, hide, made);
    // With its materials, or flat where its level or the tier has none.
    const whole = put.ready || assets.tier.texture === 0 || assets.table.sections[mesh]![lod]?.length === 0;
    if (p.drawCount === n || !whole) this.ready = false;
    for (let d = n; d < p.drawCount; d++) if (p.drawLod[d] !== lod) this.ready = false;
  };

  /** Dresses the figure as the ask's subject is now; false where there is none to show. */
  private dress(session: ClientSession, remote: RemoteSample | null, ask: FigureAsk): boolean {
    const ch = this.scene.characters;
    this.gear.fill(0);
    this.colors.fill(0);
    this.dyes.fill(0);
    this.dressed = this.hasLook = false;
    this.size = 1;
    if (ask.subject === FIGURE_SURVIVOR) {
      const kind = session.ownKind, inv = session.inventory;
      if (!ch.has(kind)) return false;
      this.kind = kind;
      this.id = FIGURE_ID;
      this.who = -1;
      this.tick = session.tickClock;
      const look = session.ownLook;
      if (look) {
        // Its hair and beard as grown by now, as its own body is drawn (view/own-body.ts).
        this.look.set(look);
        this.look[LOOK_HAIR_LENGTH] = lengthAt(look[LOOK_HAIR_LENGTH]!, session.ownHairFrom, this.tick, session.hairRate);
        this.look[LOOK_BEARD_LENGTH] = lengthAt(look[LOOK_BEARD_LENGTH]!, session.ownHairFrom, this.tick, session.hairRate);
        this.hasLook = true;
      }
      // What it wears, as its inventory has it now; what it holds is left out.
      if (inv && inv.hotbar >= 0) {
        for (let k = 0; k < ARMOR_SLOTS; k++) this.gear[GEAR_WORN + k] = inv.item[inv.armor + k]!;
        if (inv.dye) for (let k = 0; k < ARMOR_SLOTS; k++) this.dyes[k] = inv.dyeOf(inv.armor + k);
        for (let k = 0; k < WARDROBE_SLOTS; k++) {
          const s = inv.wardrobe + k, item = inv.item[s]!;
          this.wardrobe[k * WORN_FIELDS] = item;
          this.wardrobe[k * WORN_FIELDS + 1] = item === 0 ? 0 : inv.editionOf(s);
          this.wardrobe[k * WORN_FIELDS + 2] = item === 0 ? 0 : inv.dyeOf(s);
          if (item !== 0) this.dressed = true;
        }
      }
    } else {
      // The tame whose box is open.
      const id = session.subject?.id ?? -1, i = remote && id >= 0 ? indexOfId(remote, id) : -1;
      if (i < 0 || !ch.has(remote!.kind[i]!)) return false;
      const r = remote!, kind = r.kind[i]!;
      this.kind = kind;
      this.who = id;
      this.id = FIGURE_ID + 1 + kind;
      this.tick = r.tick;
      for (let k = 0; k < 6; k++) this.colors[k] = r.colors[i * 6 + k]!;
      // Its saddle and what else it wears; not what it carries.
      for (let k = 0; k < GEAR_COUNT; k++) this.gear[k] = r.gear[i * GEAR_COUNT + k]!;
      this.gear[GEAR_HELD] = 0;
      if (r.grown[i]) this.size = youngScale(this.scene.birthScale[kind]!, r.span[i]!, r.grown[i]!, r.tick);
    }
    this.human = ch.human(this.kind);
    return true;
  }

  /** A number for all the still shows, which changes when any of it does. */
  private signature(ask: FigureAsk, w: number, h: number, tier: string): number {
    let x = 0x811c9dc5;
    const mix = (v: number): void => {
      x = Math.imul(x ^ (v | 0), 0x01000193);
    };
    mix(this.who);
    mix(this.kind);
    mix(Math.round(this.size * 1000));
    mix(w);
    mix(h);
    mix(Math.round(ask.turn * 4096));
    for (let q = 0; q < tier.length; q++) mix(tier.charCodeAt(q));
    if (this.hasLook) for (const v of this.look) mix(v);
    for (const v of this.gear) mix(v);
    for (const v of this.colors) mix(v);
    if (this.dressed) for (const v of this.wardrobe) mix(v);
    for (const v of this.dyes) mix(v);
    return x >>> 0;
  }

  begin(p: FramePacket): void {
    p.figure = null;
    this.posing = false;
    if (!this.scene.figure) return;
    this.scene.put.hold(FIGURE_DRAWS);
    this.held = FIGURE_DRAWS;
  }

  pose(p: FramePacket, remote: RemoteSample | null): void {
    const ask = this.scene.figure, session = FIGURE.session;
    if (!ask || !session || !this.dress(session, remote, ask)) return;
    const w = Math.max(16, Math.min(MOST_SIDE, Math.round(ask.w * FIGURE.scale))), h = Math.max(16, Math.min(MOST_SIDE, Math.round(ask.h * FIGURE.scale)));
    // Another subject starts from no picture, so the last one's is not shown as its.
    if (this.who !== this.subject) {
      this.subject = this.who;
      this.draw = Stage.drawOf(freshImage());
    }
    const f = this.draw;
    const sig = this.signature(ask, w, h, p.tier.name);
    if (sig !== this.sig) {
      this.sig = sig;
      this.settled = false;
      this.readyAt = -1;
      this.posed = 0;
    }
    if (this.readyAt >= 0 && f.image.stamp >= this.readyAt) this.settled = true;
    f.width = w;
    f.height = h;
    f.from = f.to = 0;
    p.figure = f;
    if (ask.still && this.settled) return;
    const eye = this.frame(p, ask, w / h);
    const ch = this.scene.characters;
    const camX = p.camX, camY = p.camY, camZ = p.camZ;
    const wardrobe = ch.wardrobe, armorDye = ch.armorDye, sweep = ch.sweep, groundWorld = ch.groundWorld, shadows = ch.shadows;
    // The body stands at the world's origin, on no ground, out of every shadow, and dressed as the stage says.
    p.camX = eye[0]!;
    p.camY = eye[1]!;
    p.camZ = eye[2]!;
    ch.wardrobe = this.wardrobeOf;
    ch.armorDye = this.dyeOf;
    ch.sweep = null;
    ch.groundWorld = null;
    ch.shadows = null;
    ch.turntable = this.human;
    this.st.unpack(0);
    this.st.seed = bodySeed(this.id);
    const from = ch.queued, short = ch.faces.short;
    this.posing = ch.add(p, this.kind, -eye[0]!, -eye[1]!, -eye[2]!, 0, this.st, this.tick, this.hasLook ? this.look : null, 0, this.colors, 0, this.gear, 0, this.id, false, false, this.size);
    ch.figure(from);
    this.short = ch.faces.short - short;
    p.camX = camX;
    p.camY = camY;
    p.camZ = camZ;
    ch.wardrobe = wardrobe;
    ch.armorDye = armorDye;
    ch.sweep = sweep;
    ch.groundWorld = groundWorld;
    ch.shadows = shadows;
    if (this.posing) f.stamp++;
  }

  /**
   * The figure's view and light for a picture `aspect` wide to its height: the view round the body at the ask's turn,
   * framed on its bounds, and the frame block lit at FIGURE_HOUR with the key light from beside the view. Returns the
   * eye, from the body's feet.
   */
  private frame(p: FramePacket, ask: FigureAsk, aspect: number): Float64Array {
    const f = this.draw, cam = this.cam, assets = this.scene.assets, size = this.size;
    let bottom: number, top: number, half: number;
    const mesh = this.scene.characters.meshOf(this.kind);
    if (mesh >= 0) {
      bottom = assets.table.low[mesh]! * size;
      top = assets.table.high[mesh]! * size;
      half = assets.table.reach[mesh]! * size;
    } else {
      // A survivor's height, and room for a hat and for its arms.
      const tall = FIGURE.session?.registry.bodyHeight[this.kind] || 1.8;
      bottom = -0.04 * tall;
      top = 1.08 * tall;
      half = 0.3 * tall;
    }
    const t = Math.tan(FOV / 2), k = t * aspect, high = (top - bottom) / 2, middle = (top + bottom) / 2;
    // Far enough that its height fits with its nearest reach at the plane that fits, and its width at any turn: a point
    // `half` out is in view at every turn from sqrt(1 + k²) / k of `half` away.
    const distance = Math.max((high / t) * 1.04 + half, ((half * Math.sqrt(1 + k * k)) / k) * 1.04);
    const around = (this.who < 0 ? SURVIVOR_AROUND : TAME_AROUND) - ask.turn * 2 * Math.PI;
    cam.yaw = Math.PI + around;
    cam.pitch = PITCH;
    cam.fovY = FOV;
    cam.aspect = aspect;
    const reach = Math.max(high, half) * 2;
    cam.near = Math.max(0.05, distance - reach);
    cam.far = distance + reach;
    cam.update();
    f.viewProj.set(cam.viewProj);
    const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw), sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
    const fx = sy * cp, fy = sp, fz = cy * cp;
    const eye = EYE;
    eye[0] = -distance * fx;
    eye[1] = middle - distance * fy;
    eye[2] = -distance * fz;
    // The key light: back toward the eye, up, and from the view's left (the view's right is (-cos yaw, 0, sin yaw)).
    let lx = -fx * KEY_BACK + cy * KEY_LEFT, ly = -fy * KEY_BACK + KEY_UP, lz = -fz * KEY_BACK - sy * KEY_LEFT;
    const l = Math.hypot(lx, ly, lz);
    lx /= l; ly /= l; lz /= l;
    const block = f.frame, world = p.frame;
    block.fill(0);
    // What the world's frame says of its made materials and its finish switches; the rest is a clear room's.
    block.set(world.subarray(MADE_AT, MADE_AT + MADE_FLOATS), MADE_AT);
    block.set(world.subarray(FRAME.facade, FRAME.facade + 4), FRAME.facade);
    block[FRAME.handFrom] = world[FRAME.handFrom]!;
    block[FRAME.handTo] = world[FRAME.handTo]!;
    if (p.tier.lit) {
      skyFrame(FIGURE_HOUR, theSky(), block);
      postFrame(block, p.tier, FIGURE_HOUR, f.height, 1);
    }
    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? lx : k === 1 ? ly : lz;
      block[FRAME.sun + k] = v;
      block[FRAME.moon + k] = -v;
      block[CAST_AT + k] = v;
    }
    const flat = Math.hypot(lx, lz) || 1;
    block[FRAME.look] = lx / flat;
    block[FRAME.look + 1] = lz / flat;
    block[FRAME.eyeHeight] = 2;
    block[FRAME.ends] = 1e6;
    block[FRAME.ends + 1] = 2e6;
    if (!p.lit) block[FRAME.exposure] = 0;
    f.light = flatLight(FIGURE_HOUR, f.sun);
    f.sun[0] = lx;
    f.sun[1] = ly;
    f.sun[2] = lz;
    return eye;
  }

  flush(p: FramePacket): void {
    const put = this.scene.put, f = p.figure;
    if (this.held) put.release(this.held);
    this.held = 0;
    if (!f || !this.posing) return;
    // The world's draws are made and in order: all the room left is the figure's.
    put.held = put.kept = put.doubled = 0;
    const from = p.drawCount, triangles = p.triangles, skipped = p.skipped;
    this.packet = p;
    this.ready = true;
    this.scene.characters.flushFigure(p, this.scene.transient, this.drawFn);
    f.from = from;
    f.to = p.drawCount;
    f.triangles = p.triangles - triangles;
    p.triangles = triangles;
    p.drawPass.fill(PASS_NEAR, from, f.to);
    if (p.skipped !== skipped || f.to === from || this.short > 0) this.ready = false;
    if ((this.ready || ++this.posed >= MOST_POSED) && this.readyAt < 0) this.readyAt = f.stamp;
  }

  close(p: FramePacket): void {
    const f = p.figure;
    if (f && f.to > f.from) p.drawCount = f.from;
  }
}

const EYE = new Float64Array(3);
const stages = new WeakMap<Scene, Stage>();
const stageOf = (scene: Scene): Stage => stages.get(scene) ?? stages.set(scene, new Stage(scene)).get(scene)!;

export const FIGURE_CODE: FigureCode = {
  begin: (scene, p) => stageOf(scene).begin(p),
  pose: (scene, p, remote) => stageOf(scene).pose(p, remote),
  flush: (scene, p) => stageOf(scene).flush(p),
  close: (scene, p) => stageOf(scene).close(p),
};

FIGURE.code = FIGURE_CODE;
