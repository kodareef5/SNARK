// Turrets on the client, after the first frame (mounts-load.ts asks for this file). The server tells rows, never shots:
// "mount M fires at E since T" (shared/net/mounts.ts). Each frame this finds the shots whose ticks the remote bodies are
// shown at have reached (shared/sim/mount.ts shotTick), and draws each: its flash, its tracer from the muzzle to the
// target's middle ended by the world, and the target's body snapping back. Heads turn toward what they fire on at their
// kind's rate and back to rest when idle (render/passes/mounts.ts draws them). The three nearest are heard shot by shot,
// the rest as one loop (sound/mounts.ts); a mount's power coming and going after it is first seen, its head taking a
// new target and its lens charging are heard too. A placement or an explicit selection can show its reach.
// A row whose structure has not come yet waits for it; a mount whose structure is gone, or farther than the server tells
// rows, is forgotten, as the server forgets what it told. It is the emitter of SOURCE_MOUNT (emitters.ts): a round a head
// fires leaves the drawn muzzle, and one seen to leave turns the head to the way it was told, which kicks back. A bullet
// is a muzzle flash on the drawn head, a streak (tracer.ts) and a strike where it ends; a Tek lens gathers a glow over
// the ticks before each bolt after the first, which the rows tell a period ahead, and the glow peaks as the bolt leaves.

import { TURN_AT_ONCE } from "../../shared/content/tuning.ts";
import type { ItemDef } from "../../shared/content/kinds/items.ts";
import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import type { MountFacet, StructureDef } from "../../shared/content/kinds/structures.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { handleGen, handleIndex } from "../../shared/ids.ts";
import { aimPoint } from "../../shared/anim/aim-point.ts";
import { AnimState, bodySeed } from "../../shared/anim/pose.ts";
import { youngScale } from "../../shared/sim/breeding.ts";
import { MOUNT_RANGES, MOUNT_EMPTY, MOUNT_FIRING, MOUNT_HOLDING, MOUNT_IDLE, SHOT_UNITS, aimMount, lead, periodUnits, shotAt, shotTick } from "../../shared/sim/mount.ts";
import { MAX_VIEW } from "../../shared/net/view.ts";
import { SURFACE_AIR, SURFACE_BODY } from "../../shared/net/rockets.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { ChunkTable } from "../../shared/world/structures.ts";
import { SOURCE_MOUNT, type Emitter, type ShotSource } from "./emitters.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import { MOUNTS_CODE, MOUNTS_NEAR, type MountsApp } from "./mounts-load.ts";
import { ROW_NUMBERS, takeRows } from "./mounts-told.ts";
import { rangeGuide } from "./range-guide.ts";
import { MountPass, pivotOf } from "./render/passes/mounts.ts";
import type { Scene } from "./render/scene.ts";
import { FLASH_MS, STRIKE_SHELL, type ShotLines, type Tracer } from "./shots.ts";
import { TRACER_MS, crossMs, streak, streakWide } from "./tracer.ts";
import type { Camera } from "./render/camera.ts";
import type { Characters } from "./render/characters.ts";
import type { FramePacket } from "./render/packet.ts";
import type { Shots } from "./shots.ts";
import type { ClientSession, RemoteSample } from "./session.ts";
import { MountSounds, type MountsHeard } from "./sound/mounts.ts";
import type { Sounds } from "./sound/sounds.ts";

/** A flash's length past its round's own, by the root of the rounds a shot spends; its share across; and its shrink over its life, as a held gun's (shots.ts). */
const MOUNT_FLASH = 1.5;
const FLASH_WIDE = 0.6;
const FLASH_SHRINK = 0.45;
/** Metres across the tracer mesh is, and a turret's streak as modelled; a shot of many rounds is this much wider. */
const TRACER_WIDE = 0.025;
const HEAVY_WIDE = 1.6;
/** Ticks a Tek lens gathers its glow before a bolt, metres across the glow at its full, and seconds a glow whose bolt never comes takes to fade. */
export const CHARGE_TICKS = 18;
export const CHARGE_MOST = 0.42;
const CHARGE_FADE = 0.2;
const span = [0, 0];

/** A mount's shot as its ring keeps it: its line, its turret, round and shot's seed, its flash, and the strike still to tell. */
export interface MountLine extends Tracer {
  born: number;
  far: number;
  ref: number;
  ammo: number;
  rounds: number;
  seed: number;
  /** Its flash's metres along and across and its roll; its streak's metres across as modelled. */
  long: number;
  wide: number;
  roll: number;
  thick: number;
  /** When its strike is told, 0 once it is or for none; what it met (OnStrike), and the way out of it. */
  strike: number;
  surface: number;
  hit: number;
  nx: number;
  ny: number;
  nz: number;
}

/** A record for the ring, made once and used again. */
export const newLine = (): MountLine => ({ x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, length: 0, until: 0, born: 0, far: 0, ref: -1, ammo: 0, rounds: 1, seed: 0, long: 0, wide: 0, roll: 0, thick: 0, strike: 0, surface: SURFACE_AIR, hit: -1, nx: 0, ny: 1, nz: 0 });

/**
 * Mounts' shots, kept apart from the players': the first `count`, each a flash on its head's muzzle along the barrel
 * while it lives and a streak across its line; and the Tek lenses charging this frame.
 */
export class MountLines implements ShotLines {
  readonly ring: MountLine[] = [];
  count = 0;
  /** Metres a pixel is wide a metre from the eye, in the frame drawn. */
  pixel = 0;
  /** Who places the heads' muzzles, the lenses charging this frame, and by kind the mesh a lens charges as (-1 for none). */
  late: MountsLate | null = null;
  readonly charging: Mount[] = [];
  chargeOf: Int32Array = new Int32Array(0);
  private readonly m3 = [0, 0, 0];
  private readonly a3 = [0, 0, 0];

  draw(ch: Characters, p: FramePacket, cam: Camera, tracer: number, flash: number, now: number): void {
    const late = this.late, m3 = this.m3, a3 = this.a3;
    for (let i = 0; i < this.count; i++) {
      const t = this.ring[i]!, age = now - t.born;
      if (age < FLASH_MS && flash >= 0) {
        // On the head as it is drawn now, kicking back; where the shot left once the head is not drawn.
        if (!late?.muzzleAt(t.ref, m3, a3)) {
          m3[0] = t.x;
          m3[1] = t.y;
          m3[2] = t.z;
          a3[0] = t.dx;
          a3[1] = t.dy;
          a3[2] = t.dz;
        }
        const k = 1 - FLASH_SHRINK * Math.min(1, age / FLASH_MS);
        if (!ch.loose(p, flash, m3[0]! - cam.x, m3[1]! - cam.y, m3[2]! - cam.z, a3[0]!, a3[1]!, a3[2]!, t.long * k, t.wide * k, 0, t.roll)) return;
      }
      if (tracer < 0 || !streak(t.length, age, span)) continue;
      const tail = span[0]!, long = span[1]! - tail;
      const x = t.x + t.dx * tail - cam.x, y = t.y + t.dy * tail - cam.y, z = t.z + t.dz * tail - cam.z;
      const hx = x + t.dx * long, hy = y + t.dy * long, hz = z + t.dz * long;
      const wide = streakWide(t.thick, Math.sqrt(Math.min(x * x + y * y + z * z, hx * hx + hy * hy + hz * hz)), this.pixel) / TRACER_WIDE;
      if (!ch.loose(p, tracer, x, y, z, t.dx, t.dy, t.dz, long, wide)) return;
    }
    if (!late) return;
    for (const m of this.charging) {
      const mesh = this.chargeOf[m.kind] ?? -1;
      if (mesh < 0) continue;
      late.muzzleOf(m, m3, a3);
      // Centred on the lens, turning slowly.
      const size = CHARGE_MOST * m.charge, back = size * 0.5;
      if (!ch.loose(p, mesh, m3[0]! - a3[0]! * back - cam.x, m3[1]! - a3[1]! * back - cam.y, m3[2]! - a3[2]! * back - cam.z, a3[0]!, a3[1]!, a3[2]!, size, size, 0, now * 0.004 + m.ref)) return;
    }
  }
}

/** The mounts' lines a scene's shots draw, made the first time they are asked for. */
export function linesOf(shots: Shots): MountLines {
  return (shots.mountLines ??= new MountLines()) as MountLines;
}

/** Tracers of mounts' shots kept at once, by tier: low poly, medium, high, ultra. */
export const MOUNT_LINES = { lowpoly: 8, medium: 16, high: 24, ultra: 32 } as const;
/** Radians a gun droops when its turret is empty. */
export const EMPTY_DROOP = -0.35;
/**
 * Ticks back from the one shown that a row's shots are still drawn: a row comes up to a fifth of a second after its
 * firing began (the server's rows wait their turn), and a frame after a long gap does not draw all it missed.
 */
export const DRAWN_BACK = 8;
/** Rows a mount keeps that have not yet come into force at the tick shown. */
const ROWS_KEPT = 4;
/** Seconds a row may wait for its structure before it is dropped. */
const WAIT_SECONDS = 10;
/** Radians within which a head is at rest. */
const AT_REST = 0.002;
/** Milliseconds a head holds the way a round it was seen to fire was told. */
export const HOLD_MS = 250;
/** Metres a head kicks back along its barrel for a bullet, times the root of the rounds a shot spends, and for a bolt. */
export const KICK_BULLET = 0.03;
export const KICK_BOLT = 0.1;
/** Milliseconds a kick takes to come back, for a bullet and a bolt. */
export const KICK_BULLET_MS = 120;
export const KICK_BOLT_MS = 300;
/** The remote bodies' table: twice MAX_VIEW, a power of two. */
const SLOT_BITS = 12;
const SLOTS = 1 << SLOT_BITS;

/**
 * One row as told: the tick it holds from, its state, its target's handle, for firing its start and period in sixteenths,
 * and the number of its next shot to draw.
 */
export interface MountRow {
  from: number;
  state: number;
  target: number;
  began: number;
  period: number;
  next: number;
}

/** A mount the client was told of, or whose head is still turning back to rest. */
export class Mount {
  /** Its kind, or -1 while its structure has not come. */
  kind = -1;
  facet: MountFacet | null = null;
  /** Its pivot, and the way it faces at rest, in radians. */
  x = 0;
  y = 0;
  z = 0;
  rest = 0;
  /** Its head's aim as drawn (render/passes/mounts.ts HeadAim), and its kick back along the barrel in metres. */
  yaw = 0;
  pitch = 0;
  kick = 0;
  /** Its lens's glow before a bolt, 0 to 1. */
  charge = 0;
  /** When it last fired, and until when it holds a told aim, in ms. */
  firedMs = -Infinity;
  holdMs = -Infinity;
  /** Metres from its pivot up to its pitch joint, and from that joint out to its muzzle. */
  up = 0;
  ahead = 0;
  /** The chunk's table and shape it was stood from: one changed may hold another structure under the ref. */
  table: ChunkTable | null = null;
  shape = -1;
  /** The rows not yet past, oldest first: the first is in force at the tick shown once its `from` is reached. */
  readonly rows: MountRow[] = [];
  /** A row seen before power returned cannot start a new burst. */
  suspended: MountRow | null = null;
  online = false;
  /** Whether its power was looked at once, so only a change is heard; the target its head is on, or -1 for none. */
  seen = false;
  aimed = -1;
  /** When it was first told, in ms, while it waits for its structure; the fire-rate multiplier last told, in 256ths. */
  toldMs = 0;
  rate = 256;
  readonly ref: number;

  constructor(ref: number) {
    this.ref = ref;
  }

  /** The row in force at `tick`, or null for none yet. */
  at(tick: number): MountRow | null {
    let row: MountRow | null = null;
    for (const r of this.rows) if (r.from <= tick) row = r;
    return row;
  }
}

/** Per kind, what its mount fires: whether a flying round (told as rockets are), how hard its round rocks a body, and its kick. */
interface Fires {
  /** Its round, the rounds a shot spends, and the flash's metres along. */
  round: number;
  rounds: number;
  flash: number;
  speed: number;
  strength: number;
  kick: number;
  kickMs: number;
}

const wrap = (a: number): number => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
/** Metres a head is kicked back `ms` after it fired: all at once, coming back on a square. */
const kickAt = (fires: Fires, ms: number): number => (ms >= 0 && ms < fires.kickMs ? fires.kick * (1 - ms / fires.kickMs) ** 2 : 0);
const stepAngle = (delta: number, most: number): number => Math.min(most, Math.max(-most, delta));

export class MountsLate implements FramePart, MountsHeard, Emitter {
  /** The mounts told of, by structure ref: also the pass's aims. */
  readonly mounts = new Map<number, Mount>();
  /** This frame's shots, bolts seen to leave and the mounts firing, for the sounds (sound/mounts.ts MountsHeard). */
  readonly shots: number[] = [];
  readonly bolts: number[] = [];
  readonly firing: number[] = [];
  /** This frame's mounts holding on the player's own body, and those of them firing at it, for the music. */
  readonly threat = { aimed: 0, firing: 0 };
  /** This frame's power changes, heads that took a new target and lenses charging, for the sounds too. */
  readonly powered: number[] = [];
  readonly servos: number[] = [];
  readonly charging: number[] = [];
  /** Every shot drawn, as ref and tick, while a test keeps a list here. */
  log: number[] | null = null;
  readonly sounds: MountSounds;
  private readonly app: MountsApp;
  private session: ClientSession | null = null;
  private reg: Registry | null = null;
  private facets: (MountFacet | null)[] = [];
  private fires: (Fires | null)[] = [];
  private readonly passes = new WeakMap<Scene, MountPass>();
  /** The rows read this frame, ROW_NUMBERS each (mounts-told.ts). */
  private readonly rowsTold: number[] = [];
  private heard: Sounds | null = null;
  private emitting: Shots | null = null;
  private charged: unknown = null;
  private world: AppFrame["world"] | null = null;
  private shown = 0;
  private lastMs = -1;
  /** The remote bodies by entity index: an open table of keys and their places in the sample. */
  private readonly keys = new Int32Array(SLOTS).fill(-1);
  private readonly slots = new Int32Array(SLOTS);
  private readonly p3 = [0, 0, 0];
  private readonly muzzle = [0, 0, 0];
  private readonly t3 = [0, 0, 0];
  private readonly st = new AnimState();
  private readonly velocity = [0, 0, 0];
  private readonly d3 = [0, 0, 0];
  private target = -1;
  private aimYaw = 0;
  private aimPitch = 0;
  /** The squared metres from the eye of the shot last given a place in the ring. */
  private far = 0;

  constructor(app: MountsApp) {
    this.app = app;
    this.sounds = new MountSounds(this);
  }

  ownerOf(ref: number): string {
    const k = this.mounts.get(ref)?.kind ?? -1;
    return k >= 0 ? this.reg!.ids[k]! : "core:turret_auto";
  }

  private kinds(reg: Registry): void {
    if (reg === this.reg) return;
    this.reg = reg;
    this.facets = reg.defs.map((d) => (d?.type === "structure" ? ((d as StructureDef).mount ?? null) : null));
    // A head already followed turns at its kind's new rate.
    for (const m of this.mounts.values()) if (m.facet && this.facets[m.kind]) m.facet = this.facets[m.kind]!;
    this.fires = this.facets.map((m) => {
      const gun = m ? (reg.defs[reg.index.get(m.weapon) ?? 0] as ItemDef | null) : null;
      if (!m || !gun?.weapon) return null;
      const round = reg.index.get(gun.weapon.ammo?.[0] ?? m.ammo) ?? 0;
      const speed = reg.ammoSpeed[round]!;
      return { round, rounds: m.rounds, flash: reg.ammoFlash[round]! * MOUNT_FLASH * Math.sqrt(m.rounds), speed, strength: Math.min(1, (gun.weapon.power ?? 1) / 6), kick: speed > 0 ? KICK_BOLT : KICK_BULLET * Math.sqrt(m.rounds), kickMs: speed > 0 ? KICK_BOLT_MS : KICK_BULLET_MS };
    });
  }

  /** The scene's pass, made once for each scene. */
  passOf(scene: Scene, reg: Registry): MountPass {
    let pass = this.passes.get(scene);
    if (!pass || pass.reg !== reg) {
      this.passes.set(scene, (pass = new MountPass(reg, scene.assets)));
      pass.aims = this.mounts;
      pass.drawnNear = (chunk) => scene.drawnNear(chunk);
      scene.mountPass = pass;
    }
    return pass;
  }

  step(f: AppFrame): void {
    const s = f.session, now = f.sceneMs;
    if (s !== this.session) {
      this.session = s;
      this.mounts.clear();
    }
    this.kinds(f.reg);
    this.world = f.world;
    this.shown = Math.floor(s.shown);
    const shots = f.scene.shots;
    if (shots && shots !== this.emitting) {
      this.emitting = shots;
      shots.emitFrom(SOURCE_MOUNT, this);
    }
    const lines = shots ? linesOf(shots) : null;
    if (lines) {
      lines.late = this;
      lines.pixel = (2 * Math.tan(f.cam.fovY / 2)) / (f.height || 720);
      lines.charging.length = 0;
      if (lines.chargeOf.length !== this.fires.length || this.charged !== f.scene.assets) {
        // A Tek lens charges as its bolt's own flash.
        const bind = f.scene.assets.bind, reg = f.reg;
        this.charged = f.scene.assets;
        lines.chargeOf = Int32Array.from(this.fires, (k) => (k && k.speed > 0 && bind ? bind.own(reg.ids[k.round]!, "flash") : -1));
      }
    }
    const dt = this.lastMs < 0 ? 0 : Math.min(0.1, Math.max(0, (now - this.lastMs) / 1000));
    this.lastMs = now;
    this.sounds.now = now;
    this.take(s, this.shown, now);
    this.index(f.remote);
    this.shots.length = this.bolts.length = this.firing.length = this.powered.length = this.servos.length = this.charging.length = 0;
    this.threat.aimed = this.threat.firing = 0;
    this.turn(f, dt, now, lines);
    const pass = this.passOf(f.scene, f.reg);
    this.lines(f, now);
    this.reach(f, pass);
    const sounds = this.app.sounds;
    if (sounds && sounds !== this.heard) {
      this.heard = sounds;
      sounds.producers.push(this.sounds);
    }
  }

  /** The rows told since the last frame, each to its mount. */
  take(s: ClientSession, shown: number, now: number): void {
    const rows = takeRows(s, this.rowsTold);
    for (let i = 0; i < rows.length; i += ROW_NUMBERS) {
      const tick = rows[i]!, rate = rows[i + 1]!, ref = rows[i + 2]!, state = rows[i + 3]!, target = rows[i + 4]!, since = rows[i + 5]!;
      let m = this.mounts.get(ref);
      if (!m) {
        // An idle row for a mount not drawn changes nothing.
        if (state === MOUNT_IDLE) continue;
        this.mounts.set(ref, (m = new Mount(ref)));
        m.toldMs = now;
      }
      const began = tick * SHOT_UNITS - since;
      const last = m.rows[m.rows.length - 1];
      let from = state === MOUNT_FIRING ? Math.min(tick, Math.floor(began / SHOT_UNITS)) : tick;
      if (last && from < last.from) from = last.from;
      const facet = this.facets[m.kind] ?? null;
      const period = facet ? periodUnits(facet.period, rate) : 0;
      m.rows.push({ from, state, target, began, period, next: period > 0 ? shotAt(began, Math.max(from, shown - DRAWN_BACK), period) : -1 });
      m.rate = rate;
      if (m.rows.length > ROWS_KEPT) m.rows.shift();
    }
    rows.length = 0;
  }

  /** Where each remote body is in the sample, by its entity index. */
  private index(r: RemoteSample): void {
    const keys = this.keys;
    keys.fill(-1);
    for (let j = 0; j < r.count && j < MAX_VIEW; j++) {
      const e = r.id[j]!;
      let h = Math.imul(e, 0x9e3779b1) >>> (32 - SLOT_BITS);
      while (keys[h] !== -1) h = (h + 1) & (SLOTS - 1);
      keys[h] = e;
      this.slots[h] = j;
    }
  }

  /** The place in the sample of the body of entity index `e`, or -1. */
  private find(e: number): number {
    const keys = this.keys;
    for (let h = Math.imul(e, 0x9e3779b1) >>> (32 - SLOT_BITS); keys[h] !== -1; h = (h + 1) & (SLOTS - 1)) if (keys[h] === e) return this.slots[h]!;
    return -1;
  }

  /** The middle of the body `handle` names as drawn, into `t3`; false where it is not drawn. */
  private middle(f: AppFrame, handle: number): boolean {
    const r = f.remote, e = handleIndex(handle), reg = f.reg, t = this.t3;
    if (handle !== 0 && handle === f.session.ownHandle && f.alive) {
      const b = f.session.own, kind = f.session.bodyKind;
      this.st.mode = b.mode;
      this.st.stance = b.stance;
      aimPoint(reg, null, kind, this.st, f.session.shown, f.world, f.bx, f.by, f.bz, 0, 1, f.world.hf.waterTop(f.bx, f.by, f.bz), t);
      this.target = -2;
      return true;
    }
    const j = handle === 0 ? -1 : this.find(e);
    if (j < 0 || r.gen[j] !== handleGen(handle)) return false;
    // Where the server aims: by stance, above water, a creature's trunk as posed (shared/anim/aim-point.ts).
    const kind = r.kind[j]!, st = this.st, tick = f.session.shown, x = r.x[j]!, z = r.z[j]!;
    st.unpack(r.anim[j]!, r.cue[j]!);
    st.seed = bodySeed(e);
    const size = r.grown[j] !== 0 ? youngScale(reg.birthScale[kind]!, r.span[j]!, r.grown[j]!, tick) : 1;
    aimPoint(reg, f.scene.characters.anims[kind] ?? null, kind, st, tick, f.world, x, r.y[j]!, z, (r.yaw[j]! * 65536) / (Math.PI * 2), size, f.world.hf.waterTop(x, r.y[j]!, z), t);
    this.target = j;
    return true;
  }

  /** Finds each mount's structure, forgets the gone and the far, turns each head, and draws the shots now due. */
  private turn(f: AppFrame, dt: number, now: number, lines: MountLines | null): void {
    const s = f.session, shown = Math.floor(s.shown), bx = s.own.x, bz = s.own.z;
    for (const [ref, m] of this.mounts) {
      const t = this.tableOf(ref), slot = ref & 65535, stood = this.standing(m, t, slot, shown);
      if (stood < 0 || (stood === 0 && now - m.toldMs > WAIT_SECONDS * 1000)) this.mounts.delete(ref);
      if (stood <= 0) continue;
      if (Math.hypot(m.x - bx, m.z - bz) > MOUNTS_NEAR) {
        this.mounts.delete(ref);
        continue;
      }
      const online = t!.mountOnline?.has(slot) === true;
      if (m.online && !online) m.suspended = m.at(shown);
      // A turret first seen is silent, on or off: only a change of its power is heard.
      if (m.seen && online !== m.online) this.powered.push(ref, m.x, m.y, m.z, online ? 1 : 0);
      m.seen = true;
      m.online = online;
      const row = m.at(shown), state = row && row !== m.suspended ? row.state : MOUNT_IDLE, facet = m.facet!, fires = this.fires[m.kind]!;
      const most = facet.turn >= TURN_AT_ONCE ? Math.PI : facet.turn * dt;
      const aimed = m.aimed;
      let yaw = m.rest, pitch = 0;
      if (online && state === MOUNT_EMPTY) {
        yaw = m.yaw;
        pitch = EMPTY_DROOP;
        m.aimed = -1;
      } else if (online && (state === MOUNT_HOLDING || state === MOUNT_FIRING)) {
        // A target not drawn this frame leaves the head's target as it was, so a flicker is not heard.
        if (this.middle(f, row!.target)) {
          if (fires.speed > 0) this.lead(f, m, m.up, fires.speed);
          this.toward(m);
          yaw = this.aimYaw;
          pitch = this.aimPitch;
          m.aimed = row!.target;
          if (state === MOUNT_FIRING && fires.speed <= 0) this.firing.push(ref, m.x, m.y, m.z);
          if (this.target === -2) {
            this.threat.aimed++;
            if (state === MOUNT_FIRING) this.threat.firing++;
          }
        }
      } else m.aimed = -1;
      // A head that takes a new target or goes back to rest whirs once; one drooping empty or losing its power does not.
      if (online && state !== MOUNT_EMPTY && m.aimed !== aimed) this.servos.push(ref, m.x, m.y, m.z);
      // A told aim is held a moment, so the head drawn is where the round left.
      if (now >= m.holdMs) {
        m.yaw = wrap(m.yaw + stepAngle(wrap(yaw - m.yaw), most));
        m.pitch += stepAngle(pitch - m.pitch, most);
      }
      m.kick = kickAt(fires, now - m.firedMs);
      if (fires.speed > 0) this.charge(m, f.session.renderClock, online, dt, lines);
      this.fire(f, m, shown, now, online);
      while (m.rows.length > 1 && m.rows[1]!.from <= shown) m.rows.shift();
      // A row still to come keeps it: one that begins firing past the tick shown is drawn when that tick is reached.
      const waiting = m.rows.length > (m.at(shown) ? 1 : 0);
      const still = now >= m.holdMs && m.kick === 0 && m.charge === 0 && Math.abs(wrap(m.yaw - m.rest)) < AT_REST && Math.abs(m.pitch) < AT_REST;
      if (state === MOUNT_IDLE && (!row || row.state === MOUNT_IDLE) && !waiting && still) this.mounts.delete(ref);
    }
  }

  /** The yaw and pitch from the pitch joint of `m` to `t3`, into `aimYaw` and `aimPitch`. */
  private toward(m: Mount): void {
    const t3 = this.t3, dx = t3[0]! - m.x, dz = t3[2]! - m.z, flat = Math.hypot(dx, dz);
    this.aimYaw = flat > 1e-6 ? Math.atan2(dx, dz) : m.yaw;
    this.aimPitch = Math.atan2(t3[1]! - (m.y + m.up), flat);
  }

  /** The table of the chunk a structure ref is in. */
  private tableOf(ref: number): ChunkTable | undefined {
    return this.world?.structs.chunks[Math.floor(ref / 65536)] ?? undefined;
  }

  /**
   * Stands `m` on its structure: 1 where it stands, 0 while its structure has not come, -1 where it is gone. A changed
   * chunk is looked at again: a structure under the ref placed elsewhere, or of another kind, is stood afresh.
   */
  private standing(m: Mount, t: ChunkTable | undefined, slot: number, shown: number): number {
    if (m.kind >= 0 && t === m.table && t!.shape === m.shape) return 1;
    const kind = t && slot < t.high ? t.kind[slot]! : 0, facet = this.facets[kind];
    if (!t || !facet) return m.kind < 0 ? 0 : -1;
    const yaw = (t.yaw[slot]! / 65536) * Math.PI * 2, p = this.p3;
    pivotOf(facet, t.x[slot]!, t.y[slot]!, t.z[slot]!, yaw, p);
    if (kind !== m.kind || p[0] !== m.x || p[1] !== m.y || p[2] !== m.z || wrap(yaw) !== m.rest) this.stand(m, kind, facet, yaw, shown);
    m.table = t;
    m.shape = t.shape;
    return 1;
  }

  /** Leads a flying round with the sampled body motion, from the same pitch joint as the server. */
  private lead(f: AppFrame, m: Mount, up: number, speed: number): void {
    const v = this.velocity;
    if (this.target === -2) {
      const b = f.session.own;
      v[0] = b.vx; v[1] = b.vy; v[2] = b.vz;
    } else {
      const motion = f.remote.velocity ??= new Float32Array(MAX_VIEW * 3);
      const i = this.target * 3;
      v[0] = motion[i]!; v[1] = motion[i + 1]!; v[2] = motion[i + 2]!;
    }
    this.p3[0] = m.x; this.p3[1] = m.y + up; this.p3[2] = m.z;
    lead(this.p3, this.t3, v, speed, this.t3);
  }

  /** Stands `m` as a mount of `kind` at the pivot in `p3`, facing `yaw` at rest. */
  private stand(m: Mount, kind: number, facet: MountFacet, yaw: number, shown: number): void {
    m.kind = kind;
    m.facet = facet;
    [m.x, m.y, m.z] = this.p3 as [number, number, number];
    m.up = facet.muzzle[1] - facet.pivot[1];
    m.ahead = Math.hypot(facet.muzzle[0] - facet.pivot[0], facet.muzzle[2] - facet.pivot[2]);
    m.rest = m.yaw = wrap(yaw);
    m.pitch = m.kick = 0;
    m.firedMs = m.holdMs = -Infinity;
    for (const r of m.rows) r.period = periodUnits(facet.period, m.rate);
    for (const r of m.rows) if (r.next < 0) r.next = shotAt(r.began, Math.max(r.from, shown - DRAWN_BACK), r.period);
  }

  /**
   * The muzzle of the head of `m` as drawn, into `out`, and its barrel's way into `axis`: the gun bone of MountPass.pose,
   * its kick taken back along the barrel. From the pitch joint as aimMount (shared/sim/mount.ts) lays the server's.
   */
  muzzleOf(m: Mount, out: Float64Array | number[], axis?: Float64Array | number[]): void {
    const cp = Math.cos(m.pitch), sp = Math.sin(m.pitch), s = Math.sin(m.yaw), c = Math.cos(m.yaw), a = m.ahead - m.kick;
    out[0] = m.x + a * s * cp;
    out[1] = m.y + m.up + a * sp;
    out[2] = m.z + a * c * cp;
    if (!axis) return;
    axis[0] = s * cp;
    axis[1] = sp;
    axis[2] = c * cp;
  }

  /** The drawn muzzle of the turret `source.id` names; false while its structure has not come, or its head is parked. */
  firedFrom(source: ShotSource, which: number, out: Float64Array | number[], axis?: Float64Array | number[]): boolean {
    return which === HELD_MUZZLE && this.muzzleAt(source.id, out, axis);
  }

  /** The drawn muzzle of the turret of structure `ref`, as `firedFrom` gives it. */
  muzzleAt(ref: number, out: Float64Array | number[], axis?: Float64Array | number[]): boolean {
    const m = this.mounts.get(ref), t = this.tableOf(ref);
    if (!m || m.kind < 0 || t !== m.table || t!.shape !== m.shape || t!.mountOnline?.has(ref & 65535) !== true) return false;
    this.muzzleOf(m, out, axis);
    return true;
  }

  /**
   * The glow of the lens of `m` at the render clock `clock`, the tick a bolt told now left at: it grows over the
   * CHARGE_TICKS before each bolt of the row in force after its first, and is gone as the bolt leaves. One whose bolt will
   * not come, its row idle or its power gone, fades.
   */
  private charge(m: Mount, clock: number, online: boolean, dt: number, lines: MountLines | null): void {
    const r = online ? m.at(clock) : null;
    let want = -1;
    if (r && r !== m.suspended && r.state === MOUNT_FIRING && r.period > 0) {
      const k = shotAt(r.began, Math.ceil(clock), r.period);
      want = k > 0 ? Math.max(0, Math.min(1, 1 - (shotTick(r.began, k, r.period) - clock) / CHARGE_TICKS)) : 0;
    }
    m.charge = want >= 0 ? want : Math.max(0, m.charge - dt / CHARGE_FADE);
    if (!(m.charge > 0)) return;
    lines?.charging.push(m);
    const at = this.muzzle;
    this.muzzleOf(m, at);
    this.charging.push(m.ref, at[0]!, at[1]!, at[2]!, m.charge);
  }

  /**
   * A round of `source.id` seen to leave along (dx, dy, dz): its head turns that way at once, kicks and holds the aim, so
   * the muzzle drawn is the server's. A round that comes before its turret's row stands the mount.
   */
  fired(source: ShotSource, dx: number, dy: number, dz: number, nowMs: number): void {
    const ref = source.id;
    if (ref < 0 || !this.world) return;
    let m = this.mounts.get(ref);
    if (!m) {
      this.mounts.set(ref, (m = new Mount(ref)));
      m.toldMs = nowMs;
    }
    this.bolts.push(ref, source.x, source.y, source.z);
    const t = this.tableOf(ref), slot = ref & 65535, stood = this.standing(m, t, slot, this.shown);
    if (stood < 0) this.mounts.delete(ref);
    if (stood <= 0 || t!.mountOnline?.has(slot) !== true) return;
    const flat = Math.hypot(dx, dz);
    if (flat > 1e-6) m.yaw = Math.atan2(dx, dz);
    m.pitch = Math.atan2(dy, flat);
    m.holdMs = nowMs + HOLD_MS;
    m.firedMs = nowMs;
    m.kick = this.fires[m.kind]!.kick;
  }

  /** The shots of `m` whose ticks the shown tick has reached, each drawn once, none more than DRAWN_BACK ticks old. */
  private fire(f: AppFrame, m: Mount, shown: number, now: number, online: boolean): void {
    const rows = m.rows;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      if (r.state !== MOUNT_FIRING || !(r.period > 0)) continue;
      const last = i + 1 < rows.length ? Math.min(shown, rows[i + 1]!.from - 1) : shown;
      if (shotTick(r.began, r.next, r.period) < shown - DRAWN_BACK) r.next = shotAt(r.began, shown - DRAWN_BACK, r.period);
      for (; ; r.next++) {
        const tick = shotTick(r.began, r.next, r.period);
        if (tick > last) break;
        if (online && r !== m.suspended) this.shot(f, m, r, tick, now);
      }
    }
  }

  /** One shot of `m` at `tick`: heard, and unless its round flies (told as a rocket), its flash, tracer and blow drawn. */
  private shot(f: AppFrame, m: Mount, r: MountRow, tick: number, now: number): void {
    this.log?.push(m.ref, tick);
    const fires = this.fires[m.kind]!;
    if (fires.speed > 0) return;
    if (!this.middle(f, r.target)) return;
    // A head that turns at once is on what it shoots, though the row in force now aims it elsewhere or at rest.
    if (m.facet!.turn >= TURN_AT_ONCE) {
      this.toward(m);
      m.yaw = this.aimYaw;
      m.pitch = this.aimPitch;
    }
    m.firedMs = now;
    m.kick = fires.kick;
    // From the muzzle drawn, as the emitter gives it, to the target's middle.
    const d = this.d3, muzzle = this.muzzle;
    this.muzzleOf(m, muzzle);
    const length = aimMount(muzzle[0]!, muzzle[1]!, muzzle[2]!, 0, this.t3, muzzle, d);
    if (length <= 0) return;
    const mx = muzzle[0]!, my = muzzle[1]!, mz = muzzle[2]!;
    this.shots.push(m.ref, mx, my, mz);
    const shots = f.scene.shots;
    if (!shots) return;
    const at = this.slot(f, mx, my, mz);
    if (at < 0) return;
    const reach = Math.min(length, shots.castTracer(f.world as CollisionWorld, mx, my, mz, d, false, null, now, m.ref));
    const t = this.line(f, at, mx, my, mz, d, reach, now);
    t.ref = m.ref;
    t.ammo = fires.round;
    t.rounds = fires.rounds;
    // Every client rolls and stretches the flash alike, from the turret and the shot's number.
    const h = (t.seed = Math.imul(m.ref ^ Math.imul(r.next, 0x9e3779b1), 0x85ebca6b) >>> 0);
    t.roll = (h & 1023) * (Math.PI / 512);
    t.wide = fires.flash * FLASH_WIDE * (0.85 + ((h >>> 10) & 1023) * (0.3 / 1023));
    t.long = fires.flash * (0.8 + (h >>> 22) * (0.45 / 1023));
    t.thick = TRACER_WIDE * (fires.rounds > 1 ? HEAVY_WIDE : 1);
    const met = shots.met, body = reach >= length - 0.5, target = this.target, remote = f.remote;
    t.surface = body ? SURFACE_BODY : met.surface;
    if (t.surface === STRIKE_SHELL) shots.fieldsSeen?.ended(mx + t.dx * reach, my + t.dy * reach, mz + t.dz * reach, now);
    t.hit = body ? (target === -2 ? handleIndex(f.session.ownHandle) : target >= 0 ? remote.id[target]! : -1) : met.ref;
    t.nx = body ? -d[0]! : met.nx;
    t.ny = body ? -d[1]! : met.ny;
    t.nz = body ? -d[2]! : met.nz;
    t.strike = t.surface !== SURFACE_AIR && t.length > 0 ? now + crossMs(t.length) : 0;
    if (!body) return;
    const ch = f.scene.characters;
    if (target === -2) ch.impact(f.session.bodyKind, handleIndex(f.session.ownHandle), f.body.yaw, -1, d[0]!, d[1]!, d[2]!, fires.strength);
    else if (target >= 0) ch.impact(remote.kind[target]!, remote.id[target]!, remote.yaw[target]!, -1, d[0]!, d[1]!, d[2]!, fires.strength);
  }

  /** The place in the mounts' ring for a shot from (x, y, z), the nearest the eye being kept; -1 where it is not kept. */
  private slot(f: AppFrame, x: number, y: number, z: number): number {
    const shots = linesOf(f.scene.shots!), ring = shots.ring, cam = f.cam;
    const far = (x - cam.x) ** 2 + (y - cam.y) ** 2 + (z - cam.z) ** 2;
    this.far = far;
    if (shots.count < MOUNT_LINES[f.scene.assets.tier.name]) {
      if (shots.count === ring.length) ring.push(newLine());
      return shots.count++;
    }
    let at = -1, worst = far;
    for (let i = 0; i < shots.count; i++) if (ring[i]!.far > worst) {
      worst = ring[i]!.far;
      at = i;
    }
    // The shot that makes room tells its strike first.
    if (at >= 0) this.strike(f.scene.shots!, ring[at]!);
    return at;
  }

  /** A shot's flash at (x, y, z) and its tracer `length` metres along `d`, at place `at` of the mounts' ring. */
  private line(f: AppFrame, at: number, x: number, y: number, z: number, d: readonly number[], length: number, now: number): MountLine {
    const t = linesOf(f.scene.shots!).ring[at]!;
    t.x = x;
    t.y = y;
    t.z = z;
    t.dx = d[0]!;
    t.dy = d[1]!;
    t.dz = d[2]!;
    t.length = length;
    t.born = now;
    t.until = length > 0 ? now + TRACER_MS : now;
    t.far = this.far;
    return t;
  }

  /** The strike of `t` at its line's end, told once. */
  private strike(shots: Shots, t: MountLine): void {
    if (t.strike === 0) return;
    const l = t.length;
    shots.onStrike?.(t.x + t.dx * l, t.y + t.dy * l, t.z + t.dz * l, t.nx, t.ny, t.nz, t.surface, t.hit, t.ammo, t.strike);
    t.strike = 0;
  }

  /** The mounts' tracers and flashes that are over leave the ring. */
  private lines(f: AppFrame, now: number): void {
    const shots = f.scene.shots;
    if (!shots) return;
    const lines = linesOf(shots), ring = lines.ring;
    for (let i = lines.count - 1; i >= 0; i--) {
      const t = ring[i]!;
      // Its strike is told as its streak's head arrives.
      if (t.strike !== 0 && now >= t.strike) this.strike(shots, t);
      if (now < t.until || now - t.born < FLASH_MS) continue;
      this.strike(shots, t);
      const last = --lines.count;
      ring[i] = ring[last]!;
      ring[last] = t;
    }
  }

  /** Placement uses the default level. Only a selected device keeps its guide after the panel closes. */
  private reach(f: AppFrame, pass: MountPass): void {
    const g = pass.range, s = f.session, choice = rangeGuide(s), ghost = f.scene.ghost;
    const held = this.facets[ghost.kind];
    g.r = 0;
    if (held) {
      pivotOf(held, ghost.x, ghost.y, ghost.z, (ghost.yaw / 65536) * Math.PI * 2, this.p3);
      g.r = MOUNT_RANGES[1] * s.turretRangeMultiplier;
    } else if (choice) {
      const t = choice.table, slot = choice.ref & 65535, facet = this.facets[choice.kind];
      const x = t.x[slot]!, y = t.y[slot]!, z = t.z[slot]!;
      g.r = choice.radius;
      if (choice.level < 0) {
        g.x = x;
        g.y = y;
        g.z = z;
        return;
      }
      pivotOf(facet!, x, y, z, (t.yaw[slot]! / 65536) * Math.PI * 2, this.p3);
    } else return;
    [g.x, g.y, g.z] = this.p3 as [number, number, number];
  }
}

MOUNTS_CODE.part = (app) => new MountsLate(app);
