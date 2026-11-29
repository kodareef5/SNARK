// Turrets on the client, after the first frame (mounts-load.ts asks for this file). The server tells rows, never shots:
// "mount M fires at E since T" (shared/net/mounts.ts). Each frame this finds the shots whose ticks the remote bodies are
// shown at have reached (shared/sim/mount.ts shotTick), and draws each: its flash, its tracer from the muzzle to the
// target's middle ended by the world, and the target's body snapping back. Heads turn toward what they fire on at their
// kind's rate and back to rest when idle (render/passes/mounts.ts draws them). The three nearest are heard shot by shot,
// the rest as one loop (sound/mounts.ts). The reach of the turret looked at, or of one held to be set down, is shown.
// A row whose structure has not come yet waits for it; a mount whose structure is gone, or farther than the server tells
// rows, is forgotten, as the server forgets what it told.

import { TURN_AT_ONCE } from "../../shared/content/tuning.ts";
import type { ItemDef } from "../../shared/content/kinds/items.ts";
import type { MountFacet, StructureDef } from "../../shared/content/kinds/structures.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { handleGen, handleIndex } from "../../shared/ids.ts";
import { aimPoint } from "../../shared/anim/aim-point.ts";
import { AnimState, bodySeed } from "../../shared/anim/pose.ts";
import { youngScale } from "../../shared/sim/breeding.ts";
import { MOUNT_EMPTY, MOUNT_FIRING, MOUNT_HOLDING, MOUNT_IDLE, SHOT_UNITS, aimMount, lead, periodUnits, shotAt, shotTick } from "../../shared/sim/mount.ts";
import { MAX_VIEW } from "../../shared/net/view.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import { MOUNTS_CODE, MOUNTS_NEAR, type MountsApp } from "./mounts-load.ts";
import { ROW_NUMBERS, takeRows } from "./mounts-told.ts";
import { MountPass, pivotOf } from "./render/passes/mounts.ts";
import type { Scene } from "./render/scene.ts";
import { FLASH_MS, type ShotLines, type Tracer } from "./shots.ts";
import { TRACER_MS, streak } from "./tracer.ts";
import type { Camera } from "./render/camera.ts";
import type { Characters } from "./render/characters.ts";
import type { FramePacket } from "./render/packet.ts";
import type { Shots } from "./shots.ts";
import type { ClientSession, RemoteSample } from "./session.ts";
import { MountSounds, type MountsHeard } from "./sound/mounts.ts";
import type { Sounds } from "./sound/sounds.ts";

/** Metres long a mount's muzzle flash is, a rifle round's, and its share of that across. */
const MOUNT_FLASH = 0.34;
const MOUNT_FLASH_WIDE = 0.6;
const span = [0, 0];

/** Mounts' streaks, kept apart from the players': the first `count`, each flashing at its start along its line. */
export class MountLines implements ShotLines {
  readonly ring: (Tracer & { born: number; far: number })[] = [];
  count = 0;

  draw(ch: Characters, p: FramePacket, cam: Camera, tracer: number, flash: number, now: number): void {
    for (let i = 0; i < this.count; i++) {
      const t = this.ring[i]!, x = t.x - cam.x, y = t.y - cam.y, z = t.z - cam.z, age = now - t.born;
      if (age < FLASH_MS && flash >= 0 && !ch.loose(p, flash, x, y, z, t.dx, t.dy, t.dz, MOUNT_FLASH, MOUNT_FLASH * MOUNT_FLASH_WIDE)) return;
      if (!streak(t.length, age, span)) continue;
      const tail = span[0]!;
      if (!ch.loose(p, tracer, x + t.dx * tail, y + t.dy * tail, z + t.dz * tail, t.dx, t.dy, t.dz, span[1]! - tail)) return;
    }
  }
}

/** The mounts' lines a scene's shots draw, made the first time they are asked for. */
export function linesOf(shots: Shots): MountLines {
  return (shots.mountLines ??= new MountLines()) as MountLines;
}

/** Tracers of mounts' shots kept at once, by tier: low poly, medium, high, ultra. */
export const MOUNT_LINES = { lowpoly: 8, medium: 16, high: 24, ultra: 32 } as const;
/** The reach shown for a turret: its medium range (server/mounts.ts MOUNT_RANGES), which the client is not told. */
export const SHOWN_REACH = 53;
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
  /** Its head's aim as drawn (render/passes/mounts.ts HeadAim). */
  yaw = 0;
  pitch = 0;
  /** The rows not yet past, oldest first: the first is in force at the tick shown once its `from` is reached. */
  readonly rows: MountRow[] = [];
  /** A row seen before power returned cannot start a new burst. */
  suspended: MountRow | null = null;
  online = false;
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

/** Per kind, what its mount fires: whether a flying round (told as rockets are), and how hard its round rocks a body. */
interface Fires {
  speed: number;
  strength: number;
}

const wrap = (a: number): number => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
const stepAngle = (delta: number, most: number): number => Math.min(most, Math.max(-most, delta));

export class MountsLate implements FramePart, MountsHeard {
  /** The mounts told of, by structure ref: also the pass's aims. */
  readonly mounts = new Map<number, Mount>();
  /** This frame's shots and the mounts firing, for the sounds (sound/mounts.ts MountsHeard). */
  readonly shots: number[] = [];
  readonly firing: number[] = [];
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
      return { speed: reg.ammoSpeed[round]!, strength: Math.min(1, (gun.weapon.power ?? 1) / 6) };
    });
  }

  /** The scene's pass, made once for each scene. */
  passOf(scene: Scene, reg: Registry): MountPass {
    let pass = this.passes.get(scene);
    if (!pass || pass.reg !== reg) {
      this.passes.set(scene, (pass = new MountPass(reg, scene.assets)));
      pass.aims = this.mounts;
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
    const dt = this.lastMs < 0 ? 0 : Math.min(0.1, Math.max(0, (now - this.lastMs) / 1000));
    this.lastMs = now;
    this.sounds.now = now;
    this.take(s, Math.floor(s.shown), now);
    this.index(f.remote);
    this.shots.length = this.firing.length = 0;
    this.turn(f, dt, now);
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
      aimPoint(reg, null, kind, this.st, f.session.shown, f.world, f.bx, f.by, f.bz, 0, 1, f.world.hf.waterAt(f.bx, f.bz), t);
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
    aimPoint(reg, f.scene.characters.anims[kind] ?? null, kind, st, tick, f.world, x, r.y[j]!, z, (r.yaw[j]! * 65536) / (Math.PI * 2), size, f.world.hf.waterAt(x, z), t);
    this.target = j;
    return true;
  }

  /** Finds each mount's structure, forgets the gone and the far, turns each head, and draws the shots now due. */
  private turn(f: AppFrame, dt: number, now: number): void {
    const s = f.session, world = f.world, shown = Math.floor(s.shown), bx = s.own.x, bz = s.own.z;
    for (const [ref, m] of this.mounts) {
      const t = world.structs.chunks[Math.floor(ref / 65536)], slot = ref & 65535;
      const kind = t && slot < t.high ? t.kind[slot]! : 0;
      if (m.kind < 0) {
        const facet = this.facets[kind];
        if (!facet || !t) {
          if (now - m.toldMs > WAIT_SECONDS * 1000) this.mounts.delete(ref);
          continue;
        }
        this.stand(m, kind, facet, t.x[slot]!, t.y[slot]!, t.z[slot]!, (t.yaw[slot]! / 65536) * Math.PI * 2, shown);
      } else if (kind !== m.kind) {
        this.mounts.delete(ref);
        continue;
      }
      if (Math.hypot(m.x - bx, m.z - bz) > MOUNTS_NEAR) {
        this.mounts.delete(ref);
        continue;
      }
      const online = t?.mountOnline?.has(slot) === true;
      if (m.online && !online) m.suspended = m.at(shown);
      m.online = online;
      this.fire(f, m, shown, now, online);
      while (m.rows.length > 1 && m.rows[1]!.from <= shown) m.rows.shift();
      const row = m.at(shown), state = row && row !== m.suspended ? row.state : MOUNT_IDLE, facet = m.facet!;
      const most = facet.turn >= TURN_AT_ONCE ? Math.PI : facet.turn * dt;
      let yaw = m.rest, pitch = 0;
      if (online && state === MOUNT_EMPTY) {
        yaw = m.yaw;
        pitch = EMPTY_DROOP;
      } else if (online && (state === MOUNT_HOLDING || state === MOUNT_FIRING)) {
        if (this.middle(f, row!.target)) {
          const t3 = this.t3, up = facet.muzzle[1] - facet.pivot[1];
          const speed = this.fires[m.kind]!.speed;
          if (speed > 0) this.lead(f, m, up, speed);
          const dx = t3[0]! - m.x, dz = t3[2]! - m.z, flat = Math.hypot(dx, dz);
          yaw = flat > 1e-6 ? Math.atan2(dx, dz) : m.yaw;
          pitch = Math.atan2(t3[1]! - (m.y + up), flat);
          if (state === MOUNT_FIRING && speed <= 0) this.firing.push(ref, m.x, m.y, m.z);
        }
      }
      m.yaw = wrap(m.yaw + stepAngle(wrap(yaw - m.yaw), most));
      m.pitch += stepAngle(pitch - m.pitch, most);
      // A row still to come keeps it: one that begins firing past the tick shown is drawn when that tick is reached.
      const waiting = m.rows.length > (row ? 1 : 0);
      if (state === MOUNT_IDLE && (!row || row.state === MOUNT_IDLE) && !waiting && Math.abs(wrap(m.yaw - m.rest)) < AT_REST && Math.abs(m.pitch) < AT_REST) this.mounts.delete(ref);
    }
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

  private stand(m: Mount, kind: number, facet: MountFacet, x: number, y: number, z: number, yaw: number, shown: number): void {
    m.kind = kind;
    m.facet = facet;
    pivotOf(facet, x, y, z, yaw, this.p3);
    [m.x, m.y, m.z] = this.p3 as [number, number, number];
    m.rest = m.yaw = wrap(yaw);
    m.pitch = 0;
    for (const r of m.rows) r.period = periodUnits(facet.period, m.rate);
    for (const r of m.rows) if (r.next < 0) r.next = shotAt(r.began, Math.max(r.from, shown - DRAWN_BACK), r.period);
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
    const facet = m.facet!, up = facet.muzzle[1] - facet.pivot[1], ahead = Math.hypot(facet.muzzle[0] - facet.pivot[0], facet.muzzle[2] - facet.pivot[2]);
    if (!this.middle(f, r.target)) return;
    const d = this.d3, muzzle = this.muzzle;
    const length = aimMount(m.x, m.y + up, m.z, ahead, this.t3, muzzle, d);
    if (length <= 0) return;
    const mx = muzzle[0]!, my = muzzle[1]!, mz = muzzle[2]!;
    this.shots.push(m.ref, mx, my, mz);
    const shots = f.scene.shots;
    if (!shots) return;
    const at = this.slot(f, mx, my, mz);
    if (at < 0) return;
    const reach = Math.min(length, shots.castTracer(f.world as CollisionWorld, mx, my, mz, d, false, null, now, m.ref));
    this.line(f, at, mx, my, mz, d, reach, now);
    if (reach < length - 0.5) return;
    const ch = f.scene.characters, target = this.target, remote = f.remote;
    if (target === -2) ch.impact(f.session.bodyKind, handleIndex(f.session.ownHandle), f.body.yaw, -1, d[0]!, d[1]!, d[2]!, fires.strength);
    else if (target >= 0) ch.impact(remote.kind[target]!, remote.id[target]!, remote.yaw[target]!, -1, d[0]!, d[1]!, d[2]!, fires.strength);
  }

  /** The place in the mounts' ring for a shot from (x, y, z), the nearest the eye being kept; -1 where it is not kept. */
  private slot(f: AppFrame, x: number, y: number, z: number): number {
    const shots = linesOf(f.scene.shots!), ring = shots.ring, cam = f.cam;
    const far = (x - cam.x) ** 2 + (y - cam.y) ** 2 + (z - cam.z) ** 2;
    this.far = far;
    if (shots.count < MOUNT_LINES[f.scene.assets.tier.name]) {
      if (shots.count === ring.length) ring.push({ x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, length: 0, until: 0, born: 0, far: 0 });
      return shots.count++;
    }
    let at = -1, worst = far;
    for (let i = 0; i < shots.count; i++) if (ring[i]!.far > worst) {
      worst = ring[i]!.far;
      at = i;
    }
    return at;
  }

  /** A shot's flash at (x, y, z) and its tracer `length` metres along `d`, at place `at` of the mounts' ring. */
  private line(f: AppFrame, at: number, x: number, y: number, z: number, d: readonly number[], length: number, now: number): void {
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
  }

  /** The mounts' tracers and flashes that are over leave the ring. */
  private lines(f: AppFrame, now: number): void {
    const shots = f.scene.shots;
    if (!shots) return;
    const lines = linesOf(shots), ring = lines.ring;
    for (let i = lines.count - 1; i >= 0; i--) {
      const t = ring[i]!;
      if (now < t.until || now - t.born < FLASH_MS) continue;
      const last = --lines.count;
      ring[i] = ring[last]!;
      ring[last] = t;
    }
  }

  /** The reach of the turret looked at, or of a turret piece held where it would stand. */
  private reach(f: AppFrame, pass: MountPass): void {
    const g = pass.range, aimed = this.app.prompts.aimed, structs = f.world.structs, ghost = f.scene.ghost;
    g.r = 0;
    const t = aimed >= 0 ? structs.chunks[Math.floor(aimed / 65536)] : undefined, slot = aimed & 65535;
    const kind = t && slot < t.high ? t.kind[slot]! : 0, facet = this.facets[kind];
    if (t && facet) pivotOf(facet, t.x[slot]!, t.y[slot]!, t.z[slot]!, (t.yaw[slot]! / 65536) * Math.PI * 2, this.p3);
    else if (this.facets[ghost.kind]) pivotOf(this.facets[ghost.kind]!, ghost.x, ghost.y, ghost.z, (ghost.yaw / 65536) * Math.PI * 2, this.p3);
    else return;
    [g.x, g.y, g.z] = this.p3 as [number, number, number];
    g.r = SHOWN_REACH;
  }
}

MOUNTS_CODE.part = (app) => new MountsLate(app);
